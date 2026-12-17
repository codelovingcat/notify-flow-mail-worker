import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {addScopedTaskLink} from '../lib/scopedTaskLink'
import type {ClaimedJob} from '../lib/queueProcessor'
test('direct task link changes only delivered CTA, hashes token and does not alter queue parameters',async()=>{
 const task='a0000000-0000-4000-8000-000000000001',url='https://portal.example.com/?task='+task
 const job={template_params:{portal_url:url,task_id:task}} as unknown as ClaimedJob
 let hash=''
 const html=await addScopedTaskLink(job,'<a href="'+url+'">Göreve git</a>',async value=>{hash=value;return true})
 const token=html.match(/#access=([a-f0-9]{64})/)?.[1]
 assert.ok(token);assert.match(html,/https:\/\/ttc-task-portal\.vercel\.app\/task\/view#access=/);assert.equal(createHash('sha256').update(token).digest('hex'),hash)
 assert.equal(job.template_params.portal_url,url);assert.notEqual(hash,token)
 await assert.rejects(addScopedTaskLink(job,'<a href="'+url+'">Göreve git</a>',async()=>false))
 await assert.rejects(addScopedTaskLink(job,'missing link',async()=>assert.fail()))
})
