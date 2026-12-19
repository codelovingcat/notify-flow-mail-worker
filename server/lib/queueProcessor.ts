import type { EmailQueueItem, EmailSettings, EmailTemplate, BrevoSendPayload, WorkerResult } from '../../src/lib/types'
import { renderQueueTemplate, TemplateContractError } from './templateContract'
import {addMailCalendarLink} from './mailCalendarLink'
import { wrapWithEmailLayout } from '../../src/lib/templateEngine'
import { BrevoError } from './brevo'
import {TaskLinkPreparationError} from './taskLinkPreparationError'
import {GuestTicketPreparationError} from './guestTicketMailLink'
import { blocksDelivery, brevoStatusText, type BrevoStatus } from '../../src/lib/brevoStatus'

export type ClaimedJob = EmailQueueItem & { delivery_claim_token: string; cc_emails?: unknown; next_attempt_at: string }
export type QueueOutcome = 'sent' | 'failed' | 'retry' | 'uncertain' | 'skipped'
export interface QueueStore {
  settings(): Promise<EmailSettings>
  candidates(limit: number, retryLimit: number, id?: number): Promise<EmailQueueItem[]>
  remainingQuota(limit: number): Promise<number>
  claim(item: EmailQueueItem, retryLimit: number): Promise<ClaimedJob | null>
  template(code: string): Promise<EmailTemplate | null>
  prepareTaskLink?(job: ClaimedJob, html: string): Promise<string>
  prepareGuestTicketLink?(job: ClaimedJob, html: string): Promise<string>
  finish(job: ClaimedJob, outcome: Exclude<QueueOutcome, 'skipped'>, reason?: string, messageId?: string): Promise<void>
  log(job: ClaimedJob, outcome: QueueOutcome, reason?: string, messageId?: string): Promise<void>
}
type Deliver = (payload: BrevoSendPayload, key: string) => Promise<{ messageId: string }>

export function createQueueProcessor(store: QueueStore, deliver: Deliver, checkConnection?: (key: string) => Promise<BrevoStatus>) {
  async function settle(job: ClaimedJob, outcome: Exclude<QueueOutcome, 'skipped'>, reason?: string, messageId?: string): Promise<QueueOutcome> {
    try {
      await store.finish(job, outcome, reason, messageId)
    } catch {
      // A durable claim remains if the write failed. Never release or resend
      // after an ambiguous persistence or provider outcome.
      console.error('[queue] state persistence failed', job.id)
      return 'uncertain'
    }
    try { await store.log(job, outcome, reason, messageId) }
    catch { console.error('[queue] log persistence failed', job.id) }
    return outcome
  }

  async function process(item: EmailQueueItem, settings: EmailSettings, onAuthFailure: () => void): Promise<QueueOutcome> {
    const job = await store.claim(item, settings.retry_limit)
    if (!job) return 'skipped'
    let payload: BrevoSendPayload
    try {
      const template = await store.template(job.template_code)
      if (!template) return settle(job, 'failed', 'Active template not found')
      const cc = job.cc_emails ?? []
      if (!Array.isArray(cc) || cc.length > 20 || !cc.every(v => v && typeof v.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))) {
        return settle(job, 'failed', 'Invalid CC data')
      }
      const rendered = renderQueueTemplate(template, job.template_params)
      const scoped = !!store.prepareTaskLink && ['portal_task_assigned','portal_task_reminder','portal_task_overdue'].includes(job.template_code)
      if (scoped && (cc.length || template.brevo_template_id != null)) return settle(job, 'failed', 'Direct task links require a single recipient and local template')
      const guest=job.template_code==='portal_ticket_confirmed'&&job.template_params.guest_receipt==='true'
      if(guest&&(!store.prepareGuestTicketLink||cc.length||template.brevo_template_id!=null))return settle(job,'failed','Guest ticket mail requires protected local single-recipient delivery')
      const preparedHtml = guest ? await store.prepareGuestTicketLink!(job,rendered.html) : scoped ? await store.prepareTaskLink!(job, rendered.html) : rendered.html
      const html = template.brevo_template_id == null ? addMailCalendarLink(job.template_code,job.template_params,preparedHtml) : preparedHtml
      payload = {
        sender: { email: settings.sender_email, name: settings.sender_name },
        to: [{ email: job.recipient_email, name: job.recipient_name ?? undefined }],
        cc: cc.length ? cc.map(v => ({ email: v.email, name: typeof v.name === 'string' ? v.name : undefined })) : undefined,
        subject: rendered.subject,
        htmlContent: wrapWithEmailLayout(html, settings),
        templateId: template.brevo_template_id ?? undefined,
        params: template.brevo_template_id ? job.template_params : undefined,
      }
    } catch (err) {
      if (err instanceof TemplateContractError) return settle(job, 'failed', err.message)
      if (err instanceof TaskLinkPreparationError||err instanceof GuestTicketPreparationError) return settle(job,err.retryable&&job.attempt_count<settings.retry_limit?'retry':'failed',err.message)
      return settle(job, job.attempt_count < settings.retry_limit ? 'retry' : 'failed', 'Preparation failed before delivery')
    }
    let messageId: string
    try {
      const response = await deliver(payload, settings.brevo_api_key)
      if (!response.messageId) return settle(job, 'uncertain', 'Provider response lacks message ID; review required')
      messageId = response.messageId
    } catch (err) {
      // A timeout/network error or 5xx may occur after provider acceptance.
      // Keep the claim for reconciliation instead of blindly resending.
      if (!(err instanceof BrevoError) || err.statusCode < 400 || err.statusCode === 408 || err.statusCode >= 500) {
        return settle(job, 'uncertain', 'Provider outcome unknown; review required')
      }
      if (err.statusCode === 401) onAuthFailure()
      if (err.statusCode === 429 && job.attempt_count < settings.retry_limit) {
        return settle(job, 'retry', 'Provider rate limit')
      }
      return settle(job, 'failed', 'Provider rejected delivery (HTTP ' + err.statusCode + ')')
    }
    return settle(job, 'sent', undefined, messageId)
  }

  let running = false
  return async function run(id?: number, automaticAllowed?: () => Promise<boolean>): Promise<WorkerResult> {
    if (running) return { success: false, sent: 0, failed: 0, skipped: 1, message: 'Queue worker is already running' }
    running = true
    let sent = 0, failed = 0, skipped = 0, uncertain = 0
    try {
      if (automaticAllowed && !await automaticAllowed()) return { success:true,sent,failed,skipped,message:'Otomatik gönderim kapalı' }
      const settings = await store.settings()
      if (!settings.enabled) return { success: false, sent, failed, skipped, message: 'Mail sistemi devre dışı' }
      if (!Number.isSafeInteger(settings.daily_limit) || settings.daily_limit < 0 || !Number.isSafeInteger(settings.retry_limit) || settings.retry_limit < 1 || !settings.brevo_api_key) {
        throw new Error('Invalid settings')
      }
      // Sweep exhausted rows even if the daily quota is full.
      const quota = await store.remainingQuota(settings.daily_limit)
      const limit = Math.min(id === undefined ? 10 : 1, quota)
      const items = await store.candidates(Math.max(0, limit), settings.retry_limit, id)
      if (limit <= 0) return { success: false, sent, failed, skipped, message: 'Günlük limit doldu' }
      if (id !== undefined && !items.length) return { success: false, sent, failed, skipped: 1, message: 'Mail bulunamadı veya gönderime uygun değil' }
      if (items.length && checkConnection) {
        const check = await checkConnection(settings.brevo_api_key)
        if (blocksDelivery(check)) return { success: false, sent, failed, skipped: items.length, message: brevoStatusText[check] + ' Bu işlemde Brevo’ya ileti gönderilmedi.' }
      }
      let authFailed = false
      for (const [index, item] of items.entries()) {
        if (await store.remainingQuota(settings.daily_limit) <= 0) { skipped++; continue }
        // Recheck the persisted switch before claiming each new job. An already
        // claimed/in-flight delivery is settled normally, never abandoned.
        if (automaticAllowed && !await automaticAllowed()) {
          return {success:failed===0,sent,failed,skipped:skipped+items.length-index,message:'Otomatik gönderim durduruldu'}
        }
        const outcome = await process(item, settings, () => { authFailed = true })
        if (outcome === 'sent') sent++
        else if (outcome === 'skipped') skipped++
        else { failed++; if (outcome === 'uncertain') uncertain++ }
        if (authFailed) return { success: false, sent, failed, skipped: skipped + items.length - index - 1, message: brevoStatusText.auth_rejected }
      }
      return { success: failed === 0 && (id === undefined || sent === 1), sent, failed, skipped,
        message: items.length ? `Gönderilen: ${sent}, hata/tekrar: ${failed}, atlanan: ${skipped}, inceleme: ${uncertain}` : 'İşlenecek mail yok.' }
    } catch {
      console.error('[queue] processing failed')
      return { success: false, sent, failed, skipped, message: 'Kuyruk işlenemedi; sunucu ve veritabanı yapılandırmasını kontrol edin.' }
    } finally { running = false }
  }
}
