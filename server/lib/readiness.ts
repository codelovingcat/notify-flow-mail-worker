import { Router } from 'express'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { WorkerResult } from '../../src/lib/types'

export const QUEUE_INTERVAL_MS=15*60_000
export type SchedulerSource='internal'|'external'
export function schedulerMode(env:NodeJS.ProcessEnv){
  if(env.QUEUE_CRON_ENABLED==='true')return 'internal'
  if(env.QUEUE_EXTERNAL_CRON_ENABLED==='true')return 'external'
  return 'disabled'
}
export function schedulerConfigValid(env:NodeJS.ProcessEnv){
  for(const key of ['QUEUE_CRON_ENABLED','QUEUE_EXTERNAL_CRON_ENABLED'])if(env[key]!==undefined&&!['true','false'].includes(env[key]!))return false
  if(env.QUEUE_CRON_ENABLED==='true'&&env.QUEUE_EXTERNAL_CRON_ENABLED==='true')return false
  if(schedulerMode(env)==='external')return !!env.CRON_SECRET&&/^[A-Za-z0-9_-]{43,}$/.test(env.CRON_SECRET)&&!/^(replace|change|your|placeholder)/i.test(env.CRON_SECRET)
  return true
}
export function createReadinessProbe(db:SupabaseClient,timeoutMs=3500){
  return async()=>{
    const controller=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),timeoutMs)
    try{
      // Read only; HEAD requests validate table access and required schema, even on empty tables.
      const [queue,requests,templates,logs,history,settings]=await Promise.all([
        db.from('email_queue').select('id,delivery_claim_token,delivery_claimed_at,next_attempt_at,idempotency_key,cc_emails,dashboard_hidden_at,scheduled_at,cancellation_reason',{head:true}).limit(1).abortSignal(controller.signal),
        db.from('manual_mail_requests').select('operator_id,request_key,state,payload_hash,operation,progress,response,http_status,updated_at',{head:true}).limit(1).abortSignal(controller.signal),
        db.from('email_templates').select('id,template_code,is_active',{head:true}).limit(1).abortSignal(controller.signal),
        db.from('email_send_logs').select('id,queue_id,event_type,dashboard_hidden_at',{head:true}).limit(1).abortSignal(controller.signal),
        db.from('manual_emails').select('id,status,brevo_message_ids,dashboard_hidden_at',{head:true}).limit(1).abortSignal(controller.signal),
        db.from('email_settings').select('setting_key,setting_value').in('setting_key',['brevo_api_key','sender_email','sender_name','daily_limit','retry_limit','enabled']).abortSignal(controller.signal),
      ])
      if([queue,requests,templates,logs,history,settings].some(r=>r.error)||!settings.data)return false
      const v=Object.fromEntries(settings.data.map(row=>[row.setting_key,row.setting_value]))
      return typeof v.brevo_api_key==='string'&&v.brevo_api_key.trim().length>0&&typeof v.sender_email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.sender_email)&&typeof v.sender_name==='string'&&v.sender_name.trim().length>0&&typeof v.daily_limit==='string'&&/^\d+$/.test(v.daily_limit)&&Number.isSafeInteger(Number(v.daily_limit))&&typeof v.retry_limit==='string'&&/^\d+$/.test(v.retry_limit)&&Number(v.retry_limit)>=1&&Number(v.retry_limit)<=10&&['true','false'].includes(v.enabled)
    }catch{return false}finally{clearTimeout(timeout)}
  }
}
export function createSchedulerMonitor(run:()=>Promise<WorkerResult>,ready:()=>Promise<boolean>,now=Date.now){
  let running=false,lastStarted:number|null=null,lastCompleted:number|null=null,lastSuccess:number|null=null,lastOutcome:'ok'|'failed'|'not_ready'|null=null
  async function tick(source:SchedulerSource):Promise<WorkerResult>{
    if(running)return {success:false,sent:0,failed:0,skipped:1,message:'Scheduled run already active'}
    running=true;lastStarted=now()
    let result:WorkerResult
    try{
      if(!await ready()){lastOutcome='not_ready';result={success:false,sent:0,failed:0,skipped:0,message:'Queue not ready'}}
      else{result=await run();lastOutcome=result.success?'ok':'failed';if(result.success)lastSuccess=now()}
    }catch{lastOutcome='failed';result={success:false,sent:0,failed:0,skipped:0,message:'Scheduled run failed'}}
    finally{lastCompleted=now();running=false}
    // No payloads, recipient data, keys or provider response bodies.
    console.info('[scheduler]',source,lastOutcome)
    return result
  }
  function status(mode:string){
    const stale=lastCompleted===null||now()-lastCompleted>2*QUEUE_INTERVAL_MS+60_000
    return {mode,interval_seconds:QUEUE_INTERVAL_MS/1000,running,last_started_at:lastStarted===null?null:new Date(lastStarted).toISOString(),last_completed_at:lastCompleted===null?null:new Date(lastCompleted).toISOString(),last_success_at:lastSuccess===null?null:new Date(lastSuccess).toISOString(),last_outcome:lastOutcome,healthy:mode!=='disabled'&&!stale&&lastOutcome==='ok'}
  }
  return {tick,status}
}
export function createHealthRouter(probe:()=>Promise<boolean>,configValid:()=>boolean){
  const router=Router()
  router.get('/health',(_req,res)=>{res.set('Cache-Control','no-store').json({ok:true})})
  router.get('/ready',async(_req,res)=>{
    let ok=false
    try{ok=configValid()&&await probe()}catch{/* fail closed */}
    res.set('Cache-Control','no-store').status(ok?200:503).json({ok})
  })
  return router
}
