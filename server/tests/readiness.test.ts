import {test} from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {once} from 'node:events'
import type { SupabaseClient } from '@supabase/supabase-js'
import {createHealthRouter,createReadinessProbe,createSchedulerMonitor,schedulerMode,schedulerConfigValid,QUEUE_INTERVAL_MS} from '../lib/readiness'
test('liveness independent of readiness; failure never exposes secrets',async()=>{
 let ready=false
 const app=express();app.use(createHealthRouter(async()=>{if(!ready)throw Error('private-data');return true},()=>true))
 const server=app.listen(0,'127.0.0.1');await once(server,'listening')
 try{const addr=server.address();assert.ok(addr&&typeof addr!=='string');const root='http://127.0.0.1:'+addr.port
  assert.equal((await fetch(root+'/health')).status,200)
  const bad=await fetch(root+'/ready');assert.equal(bad.status,503);assert.deepEqual(await bad.json(),{ok:false})
  ready=true;assert.equal((await fetch(root+'/ready')).status,200)
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
test('readiness probes schema with read-only requests and rejects missing migration',async()=>{
 let missing=false;const tables:string[]=[]
 const db={from:(table:string)=>{tables.push(table);const chain={select:(columns:string)=>{
   if(table==='email_queue'){
     assert.ok(columns.split(',').includes('scheduled_at'))
     assert.ok(columns.split(',').includes('cancellation_reason'))
   }
   return chain
 },limit:()=>chain,in:()=>chain,abortSignal:async()=>({error:missing&&table==='manual_mail_requests'?{message:'missing table'}:null,data:table==='email_settings'?Object.entries({brevo_api_key:'fixture',sender_email:'test@example.invalid',sender_name:'Test',daily_limit:'300',retry_limit:'3',enabled:'false'}).map(([setting_key,setting_value])=>({setting_key,setting_value})):[]})};return chain}} as unknown as SupabaseClient
 const probe=createReadinessProbe(db);assert.equal(await probe(),true);assert.ok(tables.includes('email_queue'));missing=true;assert.equal(await probe(),false)
})
test('scheduler fails closed, records heartbeat and detects stale run',async()=>{
 let now=1000000,ready=false,sends=0
 const monitor=createSchedulerMonitor(async()=>{sends++;return {success:true,sent:0,failed:0,skipped:0,message:'empty'}},async()=>ready,()=>now)
 assert.equal(QUEUE_INTERVAL_MS,900_000);assert.equal(monitor.status('internal').interval_seconds,900)
 assert.equal(monitor.status('internal').healthy,false);assert.equal((await monitor.tick('internal')).success,false);assert.equal(sends,0)
 ready=true;assert.equal((await monitor.tick('internal')).success,true);assert.equal(sends,1);assert.equal(monitor.status('internal').healthy,true)
 now+=2*QUEUE_INTERVAL_MS+60_000;assert.equal(monitor.status('internal').healthy,true)
 now++;assert.equal(monitor.status('internal').healthy,false)
})
test('scheduler modes are opt-in and mutually exclusive',()=>{
 assert.equal(schedulerMode({}),'disabled')
 assert.equal(schedulerConfigValid({QUEUE_CRON_ENABLED:'true',QUEUE_EXTERNAL_CRON_ENABLED:'true'}),false)
 assert.equal(schedulerConfigValid({QUEUE_EXTERNAL_CRON_ENABLED:'true'}),false)
 assert.equal(schedulerConfigValid({QUEUE_EXTERNAL_CRON_ENABLED:'true',CRON_SECRET:'x'.repeat(48)}),true)
})
