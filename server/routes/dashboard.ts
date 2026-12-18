import { Router, type Response } from 'express'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { RecipientSearchResult } from '../../src/lib/types'
import { deliveryState, safeDeliveryReason, isCancelledNotice, plannedDeliveryAt, REVIEW_AFTER_MS } from '../lib/deliveryState'
import { templateDisplayName, templateNamesFor } from '../lib/templateDisplayName'
import { isRetiredBrandSetting } from '../../src/lib/templateEngine'
import { payloadHash } from '../lib/manualIdempotency'

const publicKeys = ['sender_email', 'sender_name', 'sender_logo_url', 'sender_website', 'sender_address', 'daily_limit', 'retry_limit', 'enabled'] as const
const pagination = z.object({
  page: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().min(1).max(10000)).optional().transform(v => v ?? 1),
  limit: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().int().min(1).max(100)).optional().transform(v => v ?? 20),
  status: z.enum(['all', 'pending', 'sent', 'failed','review']).default('all'),
})
const webUrl = z.string().max(2048).refine(v => {
  if (!v) return true
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password }
  catch { return false }
})
const settingsValidators = {
  sender_email: z.string().trim().max(254).email(),
  sender_name: z.string().trim().min(1).max(200),
  sender_logo_url: webUrl,
  sender_website: webUrl,
  sender_address: z.string().max(500),
  daily_limit: z.string().regex(/^\d{1,6}$/),
  retry_limit: z.string().regex(/^(?:[1-9]|10)$/),
  enabled: z.enum(['true', 'false']),
}
function fail(res: Response, status: number, code: string, error: string) {
  res.status(status).json({ success: false, code, error })
}
function unavailable(res: Response) {
  fail(res, 503, 'DATABASE_UNAVAILABLE', 'Veritabanı işlemi tamamlanamadı.')
}
function invalid(res: Response) {
  fail(res, 400, 'INVALID_INPUT', 'Geçersiz istek.')
}
export function publicSettings(rows: {setting_key: string; setting_value: string | null}[]) {
  return Object.fromEntries(publicKeys.map(key => [key, rows.find(r => r.setting_key === key)?.setting_value ?? '']))
}
function safeError(value: unknown) {
  return value ? 'Gönderim hatası; sunucu kayıtlarını kontrol edin.' : null
}
const search = z.string().trim().min(2).max(80).regex(/^[\p{L}\p{N}\p{M} .@+_'\-]+$/u)

export function createDashboardRouter(db: SupabaseClient) {
  const router = Router()
  router.get('/settings', async (_req, res) => {
    try {
      const { data, error } = await db.from('email_settings').select('setting_key,setting_value').in('setting_key', [...publicKeys])
      if (error) return unavailable(res)
      const configured = await db.from('email_settings').select('setting_key').eq('setting_key', 'brevo_api_key').not('setting_value', 'is', null).neq('setting_value', '').maybeSingle()
      if (configured.error) return unavailable(res)
      res.json({ success: true, data: publicSettings(data ?? []), brevo_configured: !!configured.data, can_edit: res.locals.operator.role === 'admin' })
    } catch { unavailable(res) }
  })
  router.patch('/settings/:key', async (req, res) => {
    if (res.locals.operator.role !== 'admin') return fail(res, 403, 'FORBIDDEN', 'Ayarları yalnızca admin değiştirebilir.')
    const key = req.params.key
    if (!Object.prototype.hasOwnProperty.call(settingsValidators, key)) return invalid(res)
    const schema = settingsValidators[key as keyof typeof settingsValidators]
    if (typeof req.body?.value !== 'string' || /[\x00-\x1f\x7f]/.test(req.body.value)) return invalid(res)
    const parsed = schema.safeParse(req.body.value)
    if (!parsed.success) return invalid(res)
    if((key==='sender_logo_url'||key==='sender_website')&&isRetiredBrandSetting(key,parsed.data))return fail(res,400,'RETIRED_BRAND','Eski veya geçersiz marka URL’sini kaydedemezsiniz.')
    try {
      const { error } = await db.from('email_settings').upsert({ setting_key: key, setting_value: parsed.data, updated_at: new Date().toISOString() }, { onConflict: 'setting_key' })
      if (error) return unavailable(res)
      res.json({ success: true })
    } catch { unavailable(res) }
  })
  router.post('/settings/retired-brand/:key',async(req,res)=>{
    if(res.locals.operator.role!=='admin')return fail(res,403,'FORBIDDEN','Ayarları yalnızca admin değiştirebilir.')
    const key=req.params.key, expected=req.body?.expected
    if((key!=='sender_logo_url'&&key!=='sender_website')||typeof expected!=='string'||expected.length>2048||!isRetiredBrandSetting(key,expected))return invalid(res)
    try{
      const {data,error}=await db.from('email_settings').update({setting_value:'',updated_at:new Date().toISOString()}).eq('setting_key',key).eq('setting_value',expected).select('setting_key')
      if(error)return unavailable(res)
      if(data?.length!==1)return fail(res,409,'SETTINGS_CHANGED','Ayar değişmiş. Yenileyip tekrar kontrol edin.')
      res.json({success:true})
    }catch{unavailable(res)}
  })
  router.get('/stats', async (_req, res) => {
    const today = new Date()
    today.setUTCHours(0, 0, 0, 0)
    try {
      const counts = ['pending','sent','failed'].map(status => db.from('email_queue').select('id', { count: 'exact', head: true }).eq('status', status))
      const [pending, sent, failed, sentToday, last, limit] = await Promise.all([
        ...counts,
        db.from('email_queue').select('id', { count: 'exact', head: true }).eq('status','sent').gte('sent_at',today.toISOString()),
        db.from('email_queue').select('last_attempt_at').not('last_attempt_at','is',null).order('last_attempt_at',{ascending:false}).limit(1).maybeSingle(),
        db.from('email_settings').select('setting_value').eq('setting_key','daily_limit').maybeSingle(),
      ])
      if ([pending,sent,failed,sentToday,last,limit].some(result => result.error)) return unavailable(res)
      // Explicit casts because Promise.all contains count and single-row queries.
      const lastRow = last.data as {last_attempt_at?: string} | null
      const limitRow = limit.data as {setting_value?: string} | null
      const daily = Number(limitRow?.setting_value)
      if (!limitRow || !Number.isSafeInteger(daily) || daily < 0 || [pending,sent,failed,sentToday].some(x => x.count === null)) return unavailable(res)
      res.json({ success:true, data:{ total_pending:pending.count, total_sent:sent.count, total_failed:failed.count, sent_today:sentToday.count, daily_limit:daily, last_run_at:lastRow?.last_attempt_at ?? null } })
    } catch { unavailable(res) }
  })
  router.get('/queue', async (req, res) => {
    const parsed = pagination.safeParse(req.query)
    if (!parsed.success) return invalid(res)
    const { page, limit, status } = parsed.data
    try {
      let query = db.from('email_queue').select('id,recipient_email,recipient_name,template_code,priority,status,attempt_count,created_at,sent_at,error_message,delivery_claimed_at,next_attempt_at,last_attempt_at,brevo_message_id,scheduled_at,cancellation_reason', { count:'exact' }).is('dashboard_hidden_at',null)
      if (status === 'review') query = query.eq('status','pending').not('delivery_claimed_at','is',null).or('error_message.not.is.null,delivery_claimed_at.lte.'+new Date(Date.now()-REVIEW_AFTER_MS).toISOString())
      else if (status !== 'all') query = query.eq('status',status)
      const { data, count, error } = await query.order('created_at',{ascending:false}).order('id',{ascending:false}).range((page-1)*limit,page*limit-1)
      if (error || count === null) return unavailable(res)
      const names = await templateNamesFor(db, (data ?? []).map(row => row.template_code))
      res.json({ success:true, data:(data ?? []).map(({cancellation_reason,...row}) => ({ ...row, scheduled_at:plannedDeliveryAt(row), cancelled:isCancelledNotice(row.error_message,cancellation_reason), template_display_name:templateDisplayName(row.template_code, names.get(row.template_code)), delivery_state:deliveryState(row), error_message:safeDeliveryReason(row.error_message,cancellation_reason) })), total:count,page,limit })
    } catch { unavailable(res) }
  })
  router.get('/delivery-review', async (_req,res)=>{
    try{
      const {data,error}=await db.from('manual_mail_requests').select('operator_id,request_key,operation,state,created_at,updated_at,progress').neq('state','completed').order('updated_at',{ascending:false}).limit(100)
      if(error)return unavailable(res)
      res.json({success:true,data:(data??[]).map(row=>({reference:payloadHash([row.operator_id,row.request_key]).slice(0,16),operation:row.operation,state:row.state==='review'||Date.now()-Date.parse(row.updated_at)>=REVIEW_AFTER_MS?'review':'processing',created_at:row.created_at,updated_at:row.updated_at,progress:Array.isArray(row.progress)?row.progress.map(p=>({index:p.index,state:['in_flight','sent','failed','review'].includes(p.state)?p.state:'review',code:['PROVIDER_REJECTED','PROVIDER_OUTCOME_UNKNOWN'].includes(p.code)?p.code:undefined,messageId:typeof p.messageId==='string'?p.messageId:undefined,historyId:Number.isSafeInteger(p.historyId)?p.historyId:undefined})):[]}))})
    }catch{unavailable(res)}
  })
  router.get('/logs', async (req, res) => {
    try {
      const rawPage=req.query.page??'1'
      const page=typeof rawPage==='string'&&/^\d{1,6}$/.test(rawPage)?Number(rawPage):NaN
      if(!Number.isSafeInteger(page)||page<1||page>100000)return res.status(400).json({success:false,error:'Geçersiz sayfa'})
      const { data,error,count } = await db.from('email_send_logs').select('id,queue_id,recipient_email,template_code,event_type,event_data,created_at',{count:'exact'}).is('dashboard_hidden_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).range((page-1)*50,page*50-1)
      if (error || count===null) return unavailable(res)
      const names = await templateNamesFor(db, (data ?? []).map(row => row.template_code))
      const queueIds=[...new Set((data??[]).map(row=>row.queue_id).filter(id=>id!=null))]
      const recipients=new Map<number,{recipient_name:string|null;recipient_email:string}>()
      if(queueIds.length){const lookup=await db.from('email_queue').select('id,recipient_name,recipient_email').in('id',queueIds);if(!lookup.error)for(const q of lookup.data??[])recipients.set(q.id,q)}
      res.json({ success:true,total:count??0, data:(data ?? []).map(({event_data,...row}) => ({
        ...row, recipient_name:recipients.get(row.queue_id)?.recipient_email===row.recipient_email?recipients.get(row.queue_id)?.recipient_name??null:null, template_display_name:templateDisplayName(row.template_code, names.get(row.template_code)), event_data: { ...(row.event_type === 'failed' ? {error:safeDeliveryReason(event_data?.error,event_data?.cancellation_reason) ?? safeError(true), cancelled:isCancelledNotice(event_data?.error,event_data?.cancellation_reason)} : {}), ...(typeof event_data?.attempt === 'number' ? {attempt:event_data.attempt} : {}) },
      })) })
    } catch { unavailable(res) }
  })
  router.get('/recipients', async (req,res) => {
    const parsed = search.safeParse(req.query.q)
    if (!parsed.success) return invalid(res)
    // Separate structured filters: no raw PostgREST OR interpolation.
    const pattern = '%' + parsed.data.replace(/_/g,'\\_') + '%'
    try {
      const member = (field:string) => db.from('members').select('id,name,email,avatar,job_title').ilike(field,pattern).not('email','is',null).eq('is_active',true).limit(5)
      const speaker = (field:string) => db.from('speakers').select('id,full_name,email,image_url,title,company').ilike(field,pattern).not('email','is',null).limit(5)
      const [mn,me,sn,se] = await Promise.all([member('name'),member('email'),speaker('full_name'),speaker('email')])
      if ([mn,me,sn,se].some(x=>x.error)) return unavailable(res)
      const members = [...new Map([...(mn.data??[]),...(me.data??[])].map(m=>[m.id,m])).values()].slice(0,5)
      const speakers = [...new Map([...(sn.data??[]),...(se.data??[])].map(s=>[s.id,s])).values()].slice(0,5)
      const data: RecipientSearchResult[] = [
        ...members.filter(m=>typeof m.email==='string' && m.email.trim()).map(m=>({id:String(m.id),name:m.name,email:m.email,type:'member' as const,subtitle:m.job_title??'',avatar:m.avatar??null})),
        ...speakers.filter(s=>typeof s.email==='string' && s.email.trim()).map(s=>({id:String(s.id),name:s.full_name,email:s.email,type:'speaker' as const,subtitle:[s.title,s.company].filter(Boolean).join(' · '),avatar:s.image_url??null})),
      ]
      res.json({success:true,data})
    } catch { unavailable(res) }
  })
  return router
}
