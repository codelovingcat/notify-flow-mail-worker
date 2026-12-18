import {test} from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {once} from 'node:events'
import type {SupabaseClient} from '@supabase/supabase-js'
import {createSchedulerControlRouter} from '../routes/schedulerControl'
import {requireMailOperator} from '../lib/mailAuthorization'
import {AUTO_DELIVERY_KEY,panelSchedulerMode,parseAutomaticDelivery,readAutomaticDelivery} from '../lib/automaticDelivery'

test('standby timer is fail-closed; external mode stays exclusive',()=>{
  assert.equal(parseAutomaticDelivery(undefined),false)
  assert.equal(parseAutomaticDelivery('false'),false)
  assert.equal(parseAutomaticDelivery('true'),true)
  assert.throws(()=>parseAutomaticDelivery('unexpected'))
  assert.equal(panelSchedulerMode({QUEUE_CRON_ENABLED:'false',QUEUE_EXTERNAL_CRON_ENABLED:'false'}),'internal')
  assert.equal(panelSchedulerMode({QUEUE_CRON_ENABLED:'true',QUEUE_EXTERNAL_CRON_ENABLED:'true'}),'disabled')
  assert.equal(panelSchedulerMode({QUEUE_EXTERNAL_CRON_ENABLED:'true',CRON_SECRET:'x'.repeat(48)}),'external')
})
test('scheduler toggle is admin-only, checks backlog and infrastructure, and persists independently of manual sending',async()=>{
  let flag:string|undefined, writes=0, master='true', ready=true, pending=3, mode='internal', down=false, enabledAt:string|null=null, lastSuccess:string|null=null
  const db={from:(table:string)=>{
    let key='', old=false, claimed=false
    const result=()=>({data:[],error:down?{message:'private'}:null,count:claimed?1:old?2:pending})
    const chain={
      select:()=>chain,
      eq:(field:string,value:string)=>{if(field==='setting_key')key=value;return chain},
      is:()=>chain,lt:()=>{old=true;return chain},not:()=>{claimed=true;return chain},
      maybeSingle:async()=>({data:key===AUTO_DELIVERY_KEY?(flag===undefined?null:{setting_value:flag,updated_at:enabledAt}):{setting_value:master},error:down?{message:'private'}:null}),
      then:(resolve:(value:unknown)=>unknown)=>resolve(result()),
      upsert:async (rows:{setting_key:string;setting_value:string;updated_at:string}[])=>{
        const row=rows.find(r=>r.setting_key===AUTO_DELIVERY_KEY)!
        assert.equal(table,'email_settings');assert.equal(row.setting_key,AUTO_DELIVERY_KEY)
        if(down)return {error:{message:'private'}}
        flag=row.setting_value;enabledAt=row.updated_at;writes++;if(rows.some(r=>r.setting_key==='enabled'&&r.setting_value==='true'))master='true';return {error:null}
      },
    }
    return chain
  }} as unknown as SupabaseClient
  const monitor=()=>({mode,interval_seconds:900,running:false,last_completed_at:lastSuccess,last_success_at:lastSuccess,last_outcome:'ok',healthy:true})
  const app=express()
  app.use('/api',requireMailOperator(async token=>({id:token,app_metadata:{mail_role:token}})),express.json(),createSchedulerControlRouter(db,monitor,async()=>ready))
  const server=app.listen(0,'127.0.0.1');await once(server,'listening')
  try{
    const address=server.address();assert.ok(address&&typeof address!=='string')
    const url='http://127.0.0.1:'+address.port+'/api/scheduler/status'
    const get=(role?:string)=>fetch(url,{headers:role?{Authorization:'Bearer '+role}:{}})
    const patch=(role:string,body:unknown)=>fetch(url,{method:'PATCH',headers:{Authorization:'Bearer '+role,'Content-Type':'application/json'},body:JSON.stringify(body)})
    const enable={enabled:true,confirmBacklog:true,expectedPending:3}
    assert.equal((await get()).status,401)
    const initial=await (await get('operator')).json()
    assert.equal(initial.interval_seconds,900);assert.equal(initial.enabled,false);assert.equal(initial.can_edit,false);assert.equal(initial.pending,3);assert.equal(initial.old_pending,2)
    assert.equal((await patch('operator',enable)).status,403)
    assert.equal((await patch('admin',{enabled:'true'})).status,400)
    assert.equal((await patch('admin',{enabled:true})).status,409)
    pending=4;assert.equal((await patch('admin',enable)).status,409);pending=3
    master='false';assert.equal((await patch('admin',enable)).status,409);master='true'
    ready=false;assert.equal((await patch('admin',enable)).status,409);ready=true
    mode='disabled';assert.equal((await patch('admin',enable)).status,409);mode='internal'
    assert.equal(writes,0)
    assert.equal((await patch('admin',enable)).status,200)
    assert.equal(await readAutomaticDelivery(db),true)
    assert.equal((await (await get('admin')).json()).healthy,false)
    lastSuccess=new Date(Date.now()+1000).toISOString()
    assert.equal((await (await get('admin')).json()).healthy,true)
    ready=false
    assert.equal((await patch('admin',{enabled:false})).status,200)
    assert.equal(await readAutomaticDelivery(db),false);assert.equal(master,'true');assert.equal(writes,2)
    master='false';ready=true
    assert.equal((await patch('admin',enable)).status,409)
    assert.equal((await patch('admin',{...enable,enableMaster:true})).status,200)
    assert.equal(master,'true');assert.equal(flag,'true');assert.equal(writes,3)
    down=true;assert.equal((await get('admin')).status,503);await assert.rejects(readAutomaticDelivery(db))
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
