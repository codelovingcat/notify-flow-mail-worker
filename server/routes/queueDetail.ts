import { Router } from 'express'
import { z } from 'zod'
import { safeTaskPreviewLink } from '../../src/lib/taskPreviewLink'
import { templateDisplayName } from '../lib/templateDisplayName'

import { supabase } from '../lib/supabase'
import { safeDeliveryReason,isCancelledNotice,plannedDeliveryAt } from '../lib/deliveryState'
import { loadEmailSettings } from '../lib/settingsLoader'
import { renderQueueTemplate, TemplateContractError } from '../lib/templateContract'
import { wrapWithEmailLayout } from '../../src/lib/templateEngine'
import type { EmailQueueItem, EmailTemplate } from '../../src/lib/types'

const router = Router()

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

type QueueDetailResponse = {
  id: number
  status: EmailQueueItem['status']
  created_at: string
  sent_at: string | null
  scheduled_at: string | null
  cancelled: boolean
  brevo_message_id: string | null
  error_message: string | null
  recipient_email: string
  recipient_name: string | null
  template_display_name: string
  subject: string
  html_content: string
  task_preview_url: string | null
}

/**
 * Kuyruktaki belirli bir mailin detayını (render edilmiş html + subject) döndürür.
 * GET /api/queue/:id/detail
 */
router.get('/queue/:id/detail', async (req, res) => {
  const parsed = paramsSchema.safeParse({ id: req.params.id })
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Geçersiz ID' })
    return
  }

  const queueId = parsed.data.id

  try {
    // ── Ayarları yükle ──────────────────────────────────────
    let settings
    try {
      settings = await loadEmailSettings(supabase)
    } catch {
      res.status(500).json({
        success: false,
        error: 'Ayarlar yüklenemedi',
      })
      return
    }

    // ── Queue item'ını çek ────────────────────────────────
    const { data: queueItem, error: fetchError } = await supabase
      .from('email_queue')
      .select('*')
      .eq('id', queueId)
      .is('dashboard_hidden_at', null)
      .maybeSingle()

    if (fetchError) { res.status(503).json({success:false,code:'DATABASE_UNAVAILABLE',error:'Kuyruk okunamadı'}); return }
    if (!queueItem) {
      res.status(404).json({
        success: false,
        error: 'Mail kuyruk item bulunamadı',
      })
      return
    }

    const item = queueItem as EmailQueueItem

    // ── Template'i çek (aktif) ─────────────────────────────
    const { data: templateData, error: templateError } = await supabase
      .from('email_templates')
      .select('*')
      .eq('template_code', item.template_code)
      .eq('is_active', true)
      .maybeSingle()

    if (templateError) { res.status(503).json({success:false,code:'DATABASE_UNAVAILABLE',error:'Şablon okunamadı'}); return }
    if (!templateData) {
      const errMsg = `Template bulunamadı: '${item.template_code}'`
      res.status(404).json({ success: false, error: errMsg })
      return
    }

    const template = templateData as EmailTemplate

    // ── Render et ──────────────────────────────────────────
    const rendered = renderQueueTemplate(template, item.template_params)
    const wrappedHtml = wrapWithEmailLayout(rendered.html, settings)
    const renderedSubject = rendered.subject

    const response: QueueDetailResponse = {
      id: item.id,
      status: item.status,
      created_at: item.created_at,
      sent_at: item.sent_at,
      brevo_message_id: item.brevo_message_id,
      scheduled_at:plannedDeliveryAt(item),
      cancelled:isCancelledNotice(item.error_message,item.cancellation_reason),
      error_message: safeDeliveryReason(item.error_message,item.cancellation_reason),
      recipient_email: item.recipient_email,
      recipient_name: item.recipient_name,
      template_display_name: templateDisplayName(item.template_code, template.template_name),
      subject: renderedSubject,
      html_content: wrappedHtml,
      task_preview_url: ['portal_task_assigned','portal_task_reminder','portal_task_overdue'].includes(item.template_code)
        ? safeTaskPreviewLink(item.template_params.portal_url, process.env.PORTAL_PUBLIC_ORIGIN) : null,
    }

    res.status(200).json({ success: true, data: response })
  } catch (err) {
    if (err instanceof TemplateContractError) { res.status(422).json({success:false,error:'Şablon parametreleri eksik veya geçersiz'}); return }
    res.status(500).json({
      success: false,
      error: 'Sunucu hatası',
    })
  }
})

export { router as queueDetailRouter }

