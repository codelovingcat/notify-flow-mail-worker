// This test starts a loopback-only Supabase REST prefix and injects a fake provider.
// Run with the disposable PostgreSQL/PostgREST services from the integration CI job.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { createClient } from '@supabase/supabase-js'

const restPort = Number(process.env.TEST_POSTGREST_PORT || 55440)
const proxy = createServer((incoming, outgoing) => {
  if (!incoming.url?.startsWith('/rest/v1/')) { outgoing.writeHead(404).end(); return }
  const target = request({hostname: '127.0.0.1', port: restPort, path: incoming.url.slice(8), method: incoming.method, headers: incoming.headers}, result => {
    outgoing.writeHead(result.statusCode || 502, result.headers)
    result.pipe(outgoing)
  })
  target.on('error', () => outgoing.writeHead(502).end())
  incoming.pipe(target)
})
proxy.listen(0, '127.0.0.1')
await once(proxy, 'listening')
try {
  const address = proxy.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  const header = Buffer.from(JSON.stringify({alg: 'HS256', typ: 'JWT'})).toString('base64url')
  const claims = Buffer.from(JSON.stringify({role: 'service_role', exp: Math.floor(Date.now()/1000) + 300})).toString('base64url')
  const signature = createHmac('sha256', 'disposable-orion-integration-test-secret-only').update(header + '.' + claims).digest('base64url')
  const key = [header, claims, signature].join('.')
  process.env.SUPABASE_URL = origin
  process.env.SUPABASE_SERVICE_ROLE_KEY = key
  const db = createClient(origin, key, {auth: {persistSession: false, autoRefreshToken: false}})
  const { createQueueWorker } = await import('../lib/queueWorker')
  const { AUTO_DELIVERY_KEY, readAutomaticDelivery } = await import('../lib/automaticDelivery')
  assert.equal(await readAutomaticDelivery(db),false)
  for (const enabled of [true,false]) {
    const saved=await db.from('email_settings').upsert({setting_key:AUTO_DELIVERY_KEY,setting_value:String(enabled),updated_at:new Date().toISOString()},{onConflict:'setting_key'})
    assert.ifError(saved.error)
    assert.equal(await readAutomaticDelivery(db),enabled)
  }
  const master=await db.from('email_settings').select('setting_value').eq('setting_key','enabled').single()
  assert.ifError(master.error)
  assert.equal(master.data?.setting_value,'true')

  const deliveries: string[] = []
  const worker = () => createQueueWorker(async payload => {
    assert.equal(payload.to[0].email, 'admin@example.invalid')
    assert.match(payload.htmlContent??'',/https:\/\/ttc-task-portal\.vercel\.app\/task\/view#access=[a-f0-9]{64}/)
    assert.ok(!payload.htmlContent?.includes('https://portal.example.invalid/?task='))
    assert.ok(payload.htmlContent?.includes('Portal integration &lt;task&gt;'))
    assert.ok(payload.htmlContent?.includes('teslim tarihiniz:'))
    assert.ok(payload.htmlContent?.includes('>Göreve git</a>'))
    assert.ok(!payload.htmlContent?.includes('Görevi görüntüle'))
    const id = 'fixture-' + (deliveries.length + 1)
    deliveries.push(id)
    return {messageId: id}
  })
  const result = await db.from('email_queue').select('id,template_code').in('template_code',['portal_task_assigned','portal_task_reminder']).eq('template_params->>task_id','20000000-0000-4000-8000-000000000001').order('id')
  assert.ifError(result.error)
  assert.deepEqual(result.data?.map(j => j.template_code), ['portal_task_assigned', 'portal_task_reminder'])
  for (const job of result.data!) {
    const attempts = await Promise.all([worker()(job.id), worker()(job.id)])
    assert.equal(attempts.reduce((total, run) => total + run.sent, 0), 1)
    assert.equal((await worker()(job.id)).sent, 0)
    const row = await db.from('email_queue').select('status,attempt_count,delivery_claim_token,brevo_message_id').eq('id',job.id).single()
    assert.ifError(row.error)
    assert.equal(row.data?.status,'sent')
    assert.equal(row.data?.attempt_count,1)
    assert.equal(row.data?.delivery_claim_token,null)
    const logs = await db.from('email_send_logs').select('event_type,event_data').eq('queue_id',job.id)
    assert.ifError(logs.error)
    assert.deepEqual(logs.data?.map(entry => [entry.event_type,entry.event_data.messageId]), [['sent',row.data?.brevo_message_id]])
  }
  assert.equal(deliveries.length,2)
  const sentId = result.data![0].id
  const fixture = await db.from('email_queue').insert([
    {recipient_email:'cleanup@example.invalid',template_code:'manual_compose',template_params:{subject:'test',html_content:'test'},priority:'low',idempotency_key:'cleanup-pending'},
    {recipient_email:'cleanup@example.invalid',template_code:'manual_compose',template_params:{subject:'test',html_content:'test'},priority:'low',idempotency_key:'cleanup-claimed',delivery_claim_token:'10000000-0000-4000-8000-000000000010',delivery_claimed_at:new Date().toISOString()},
  ]).select('id,idempotency_key')
  assert.ifError(fixture.error)
  const pendingId=fixture.data!.find(row=>row.idempotency_key==='cleanup-pending')!.id
  const claimedId=fixture.data!.find(row=>row.idempotency_key==='cleanup-claimed')!.id
  const cleared=await db.rpc('clear_mail_dashboard',{p_kind:'queue',p_ids:[sentId,pendingId,claimedId]})
  assert.ifError(cleared.error)
  assert.deepEqual(cleared.data,{affected:2,cancelled:1,skipped:1})
  const retained=await db.from('email_queue').select('id,status,idempotency_key,dashboard_hidden_at,delivery_claim_token').in('id',[sentId,pendingId,claimedId])
  assert.ifError(retained.error)
  assert.equal(retained.data?.length,3)
  assert.ok(retained.data?.find(row=>row.id===sentId)?.dashboard_hidden_at)
  assert.equal(retained.data?.find(row=>row.id===pendingId)?.status,'failed')
  assert.equal(retained.data?.find(row=>row.id===pendingId)?.idempotency_key,'cleanup-pending')
  assert.equal(retained.data?.find(row=>row.id===claimedId)?.dashboard_hidden_at,null)
  assert.ok(retained.data?.find(row=>row.id===claimedId)?.delivery_claim_token)
  const preservedLogs=await db.from('email_send_logs').select('id').eq('queue_id',sentId)
  assert.ifError(preservedLogs.error)
  assert.equal(preservedLogs.data?.length,1)
  assert.equal((await worker()(pendingId)).sent,0)
  const repeated=await db.rpc('clear_mail_dashboard',{p_kind:'queue',p_ids:[sentId,pendingId,claimedId]})
  assert.ifError(repeated.error)
  assert.deepEqual(repeated.data,{affected:0,cancelled:0,skipped:3})
  assert.equal(deliveries.length,2)
  const overdueRows=await db.from('email_queue').select('id,status,template_params').eq('template_code','portal_task_overdue')
  assert.ifError(overdueRows.error)
  const future=overdueRows.data!.find(r=>r.template_params.task_id==='20000000-0000-4000-8000-000000000001')!
  const overdue=overdueRows.data!.find(r=>r.template_params.task_id==='20000000-0000-4000-8000-000000000002')!
  const completed=overdueRows.data!.find(r=>r.template_params.task_id==='20000000-0000-4000-8000-000000000003')!
  assert.equal(completed.status,'failed')
  let overdueSends=0
  const overdueWorker=()=>createQueueWorker(async payload=>{
    overdueSends++
    assert.equal(payload.to[0].email,'admin@example.invalid')
    assert.ok(payload.subject?.includes('teslim tarihi geçti'))
    assert.ok(payload.htmlContent?.includes('Overdue &lt;task&gt;'))
    assert.match(payload.htmlContent??'',/https:\/\/ttc-task-portal\.vercel\.app\/task\/view#access=[a-f0-9]{64}/)
    assert.ok(!payload.htmlContent?.includes('https://portal.example.invalid/?task='))
    assert.ok(payload.htmlContent?.includes('>Göreve git</a>'))
    return {messageId:'fixture-overdue'}
  })
  assert.equal((await overdueWorker()(future.id)).sent,0)
  assert.equal((await overdueWorker()(completed.id)).sent,0)
  const concurrent=await Promise.all([overdueWorker()(overdue.id),overdueWorker()(overdue.id)])
  assert.equal(concurrent.reduce((total,result)=>total+result.sent,0),1)
  assert.equal((await overdueWorker()(overdue.id)).sent,0)
  assert.equal(overdueSends,1)
  const delivered=await db.from('email_queue').select('status,attempt_count,brevo_message_id').eq('id',overdue.id).single()
  assert.ifError(delivered.error)
  assert.deepEqual(delivered.data,{status:'sent',attempt_count:1,brevo_message_id:'fixture-overdue'})
  const overdueLogs=await db.from('email_send_logs').select('event_type').eq('queue_id',overdue.id)
  assert.ifError(overdueLogs.error)
  assert.deepEqual(overdueLogs.data,[{event_type:'sent'}])
  const logRows=await db.from('email_send_logs').select('id,queue_id,event_type,event_data').eq('queue_id',overdue.id)
  assert.ifError(logRows.error)
  const logId=logRows.data![0].id
  const hidden=await db.rpc('clear_mail_log_dashboard',{p_ids:[logId,logId]})
  assert.ifError(hidden.error)
  assert.deepEqual(hidden.data,{affected:1,cancelled:0,skipped:0})
  const audit=await db.from('email_send_logs').select('id,queue_id,event_type,event_data,dashboard_hidden_at').eq('id',logId).single()
  assert.ifError(audit.error)
  assert.ok(audit.data?.dashboard_hidden_at)
  assert.deepEqual(audit.data?.event_data,logRows.data![0].event_data)
  const repeatedLog=await db.rpc('clear_mail_log_dashboard',{p_ids:[logId]})
  assert.ifError(repeatedLog.error)
  assert.deepEqual(repeatedLog.data,{affected:0,cancelled:0,skipped:1})
  assert.equal((await overdueWorker()(overdue.id)).sent,0)
  console.log('Assignment, reminder and overdue notices delivered once each; log cleanup preserves audit and delivery deduplication.')
} finally {
  proxy.closeAllConnections()
  proxy.close()
}
