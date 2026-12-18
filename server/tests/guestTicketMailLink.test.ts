import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {addGuestTicketMailLink,GuestTicketPreparationError} from '../lib/guestTicketMailLink'
import type {ClaimedJob} from '../lib/queueProcessor'
test('guest mail links issue only hash and replace delivered CTA, never queue params',async()=>{
 const id='a0000000-0000-4000-8000-000000000001',url='https://portal.example.com/?ticket='+id
 const job={template_code:'portal_ticket_confirmed',template_params:{ticket_id:id,portal_url:url,guest_receipt:'true'}} as unknown as ClaimedJob
 let hash=''
 const html=await addGuestTicketMailLink(job,'<a href="'+url+'">Biletimi aç</a>',async h=>{hash=h;return true})
 const token=html.match(/#access=([a-f0-9]{64})/)?.[1];assert.ok(token);assert.match(html,/https:\/\/ttc-task-portal\.vercel\.app\/events\/ticket#access=/);assert.equal(createHash('sha256').update(token).digest('hex'),hash);assert.equal(job.template_params.portal_url,url);assert.notEqual(hash,token)
 await assert.rejects(addGuestTicketMailLink(job,'missing CTA',async()=>assert.fail()),e=>e instanceof GuestTicketPreparationError&&e.reason==='invalid')
 await assert.rejects(addGuestTicketMailLink(job,'<a href="'+url+'">Open</a>',async()=>false),e=>e instanceof GuestTicketPreparationError&&e.reason==='denied')
})
