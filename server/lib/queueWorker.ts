import { randomUUID } from 'node:crypto'
import { supabase } from './supabase'
import { loadEmailSettings } from './settingsLoader'
import { checkBrevoConnection } from './brevoConnection'
import { sendEmail } from './brevo'
import { createQueueProcessor, type QueueStore } from './queueProcessor'
import { isPortalTemplate } from './templateContract'
import { addScopedTaskLink } from './scopedTaskLink'
import {TaskLinkPreparationError} from './taskLinkPreparationError'
import {addGuestTicketMailLink,GuestTicketPreparationError} from './guestTicketMailLink'
import { retryDelayMs } from './deliveryState'
import type { EmailQueueItem, EmailTemplate } from '../../src/lib/types'

const store: QueueStore = {
  settings: () => loadEmailSettings(supabase),
  prepareTaskLink:async(job: import('./queueProcessor').ClaimedJob,html:string)=>addScopedTaskLink(job,html,async hash=>{
    const {data,error}=await supabase.rpc('issue_task_mail_link',{p_queue_id:job.id,p_claim:job.delivery_claim_token,p_hash:hash});
    if(error)throw new TaskLinkPreparationError(['PGRST202','42883','42P01'].includes(error.code??'')?'schema_missing':'issuer_unavailable');
    return data===true;
  }),
  prepareGuestTicketLink:async(job,html)=>addGuestTicketMailLink(job,html,async hash=>{const {data,error}=await supabase.rpc('issue_guest_ticket_mail_link',{p_queue_id:job.id,p_claim:job.delivery_claim_token,p_hash:hash});if(error)throw new GuestTicketPreparationError(['PGRST202','42883','42P01'].includes(error.code??'')?'missing':'unavailable');return data===true}),
  async candidates(limit, retryLimit, id) {
    const exhausted = await supabase.from('email_queue').update({status:'failed',error_message:'Retry limit exhausted',updated_at:new Date().toISOString()}).eq('status','pending').is('delivery_claim_token',null).is('dashboard_hidden_at',null).gte('attempt_count',retryLimit)
    if(exhausted.error) throw Error('Exhausted job transition failed')
    if(limit===0) return []
    let query = supabase.from('email_queue').select('*')
      .eq('status', 'pending').is('delivery_claim_token', null).is('dashboard_hidden_at',null)
      .lte('next_attempt_at', new Date().toISOString()).lt('attempt_count', retryLimit)
    if (id !== undefined) query = query.eq('id', id)
    const { data, error } = await query.order('priority', { ascending: false })
      .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(limit)
    if (error) throw new Error('Queue lookup failed')
    return (data ?? []) as EmailQueueItem[]
  },
  async remainingQuota(limit) {
    // Count today's accepted deliveries and outstanding durable claims.
    // This is a conservative queue limit, not a global provider quota across hosts.
    const today = new Date()
    today.setUTCHours(0, 0, 0, 0)
    const [sent, claimed] = await Promise.all([
      supabase.from('email_queue').select('id', { count: 'exact', head: true }).eq('status', 'sent').gte('sent_at', today.toISOString()),
      supabase.from('email_queue').select('id', { count: 'exact', head: true }).eq('status', 'pending').not('delivery_claim_token', 'is', null),
    ])
    if (sent.error || claimed.error || sent.count === null || claimed.count === null) throw new Error('Queue quota unavailable')
    return Math.max(0, limit - sent.count - claimed.count)
  },
  async claim(item, retryLimit) {
    if (isPortalTemplate(item.template_code)) {
      const { data, error } = await supabase.rpc('claim_portal_mail', {
        p_queue_id: item.id, p_attempt: item.attempt_count, p_retry_limit: retryLimit, p_token: randomUUID(),
      }).maybeSingle()
      if (error) throw new Error('Portal queue claim failed')
      return data as Awaited<ReturnType<QueueStore['claim']>>
    }
    const now = new Date().toISOString()
    const { data, error } = await supabase.from('email_queue').update({
      delivery_claim_token: randomUUID(), delivery_claimed_at: now,
      idempotency_key: (item as EmailQueueItem & {idempotency_key?:string|null}).idempotency_key ?? 'queue-row:'+item.id,
      attempt_count: item.attempt_count + 1, last_attempt_at: now, updated_at: now, error_message: null,
    }).eq('id', item.id).eq('status', 'pending').is('delivery_claim_token', null).is('dashboard_hidden_at',null)
      .eq('attempt_count', item.attempt_count).lt('attempt_count', retryLimit)
      .lte('next_attempt_at', now).select('*').maybeSingle()
    if (error) throw new Error('Queue claim failed')
    return data
  },
  async template(code) {
    const { data, error } = await supabase.from('email_templates').select('*')
      .eq('template_code', code).eq('is_active', true).maybeSingle()
    if (error) throw new Error('Template lookup failed')
    return data as EmailTemplate | null
  },
  async finish(job, outcome, reason, messageId) {
    const now = new Date()
    const update: Record<string, unknown> = { updated_at: now.toISOString(), error_message: reason ?? null }
    if (outcome !== 'uncertain') {
      update.delivery_claim_token = null
      update.delivery_claimed_at = null
      update.status = outcome === 'retry' ? 'pending' : outcome
    }
    if (outcome === 'retry') update.next_attempt_at = new Date(now.getTime() + retryDelayMs(job.attempt_count)).toISOString()
    if (outcome === 'sent') {
      update.sent_at = now.toISOString()
      update.brevo_message_id = messageId
    }
    const { data, error } = await supabase.from('email_queue').update(update)
      .eq('id', job.id).eq('status', 'pending').eq('delivery_claim_token', job.delivery_claim_token)
      .select('id,cancellation_reason').maybeSingle()
    if (error || !data) throw new Error('Claim state update failed')
    job.cancellation_reason=data.cancellation_reason??null
    if (outcome === 'sent' && ['birthday_personal', 'birthday_team'].includes(job.template_code)) {
      const person = job.template_params.birthday_person_id
      const year = Number(job.template_params.birthday_year)
      if (person && Number.isInteger(year)) {
        try {
          const { error: birthdayError } = await supabase.rpc('record_birthday_email_delivery', {
            p_queue_id: job.id, p_birthday_person_id: person, p_notification_year: year,
            p_channel: job.template_code === 'birthday_personal' ? 'personal' : 'team',
          })
          if (birthdayError) console.error('[queue] birthday delivery record failed', job.id)
        } catch { console.error('[queue] birthday delivery record failed', job.id) }
      }
    }
  },
  async log(job, outcome, reason, messageId) {
    const { error } = await supabase.from('email_send_logs').insert({
      queue_id: job.id, recipient_email: job.recipient_email, template_code: job.template_code,
      event_type: outcome === 'sent' ? 'sent' : 'failed',
      event_data: { attempt: job.attempt_count, outcome, ...(reason ? { error: reason } : {}), ...(job.cancellation_reason ? { cancellation_reason:job.cancellation_reason } : {}), ...(messageId ? { messageId } : {}) },
    })
    if (error) throw new Error('Queue log failed')
  },
}

export function createQueueWorker(deliver: typeof sendEmail, checkConnection?: typeof checkBrevoConnection) {
  return createQueueProcessor(store, deliver, checkConnection)
}

export const processEmailQueue = createQueueWorker(sendEmail, checkBrevoConnection)
