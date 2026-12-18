import {randomBytes,createHash} from 'node:crypto'
import type {ClaimedJob} from './queueProcessor'
import {escapeHtml} from '../../src/lib/templateEngine'
const reasons={invalid:'Guest ticket mail URL or CTA invalid',missing:'Guest ticket mail migration missing',denied:'Guest ticket mail capability not issued',unavailable:'Guest ticket mail issuer unavailable'} as const
export class GuestTicketPreparationError extends Error{
 constructor(readonly reason:keyof typeof reasons){super(reasons[reason]);this.name='GuestTicketPreparationError'}
 get retryable(){return this.reason==='unavailable'}
}
export async function addGuestTicketMailLink(job:ClaimedJob,html:string,issue:(hash:string)=>Promise<boolean>){
 const id=job.template_params.ticket_id
 let url:URL
 try{url=new URL(String(job.template_params.portal_url))}catch{throw new GuestTicketPreparationError('invalid')}
 if(job.template_code!=='portal_ticket_confirmed'||job.template_params.guest_receipt!=='true'||!id||!/^[0-9a-f-]{36}$/i.test(id)||url.protocol!=='https:'||url.port||url.username||url.password||url.href!==url.origin+'/?ticket='+id)throw new GuestTicketPreparationError('invalid')
 const old=escapeHtml(url.href),double='href="'+old+'"',single="href='"+old+"'"
 if(!html.includes(double)&&!html.includes(single))throw new GuestTicketPreparationError('invalid')
 const token=randomBytes(32).toString('hex'),hash=createHash('sha256').update(token,'utf8').digest('hex')
 if(!await issue(hash))throw new GuestTicketPreparationError('denied')
 const link=escapeHtml('https://ttc-task-portal.vercel.app/events/ticket#access='+token)
 return html.replaceAll(double,'href="'+link+'"').replaceAll(single,"href='"+link+"'")
}
