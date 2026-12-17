import {randomBytes,createHash} from 'node:crypto'
import type {ClaimedJob} from './queueProcessor'
import {escapeHtml} from '../../src/lib/templateEngine'

export async function addScopedTaskLink(job:ClaimedJob,html:string,issue:(hash:string)=>Promise<boolean>):Promise<string>{
 const url=new URL(String(job.template_params.portal_url))
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.pathname!=='/'||url.searchParams.get('task')!==job.template_params.task_id)throw Error('Invalid task link')
 const old=escapeHtml(url.href)
 const double='href="'+old+'"',single="href='"+old+"'"
 if(!html.includes(double)&&!html.includes(single))throw Error('Task CTA missing')
 const token=randomBytes(32).toString('hex')
 const hash=createHash('sha256').update(token,'utf8').digest('hex')
 if(!await issue(hash))throw Error('Task access not issued')
 const link=escapeHtml('https://ttc-task-portal.vercel.app/task/view#access='+token)
 return html.replaceAll(double,'href="'+link+'"').replaceAll(single,"href='"+link+"'")
}
