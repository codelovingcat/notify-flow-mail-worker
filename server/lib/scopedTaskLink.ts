import {randomBytes,createHash} from 'node:crypto'
import type {ClaimedJob} from './queueProcessor'
import {escapeHtml} from '../../src/lib/templateEngine'
import {TaskLinkPreparationError} from './taskLinkPreparationError'

export async function addScopedTaskLink(job:ClaimedJob,html:string,issue:(hash:string)=>Promise<boolean>):Promise<string>{
 let url:URL
 try{url=new URL(String(job.template_params.portal_url))}catch{throw new TaskLinkPreparationError('invalid_url')}
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.pathname!=='/'||url.searchParams.get('task')!==job.template_params.task_id)throw new TaskLinkPreparationError('invalid_url')
 const old=escapeHtml(url.href)
 const double='href="'+old+'"',single="href='"+old+"'"
 if(!html.includes(double)&&!html.includes(single))throw new TaskLinkPreparationError('missing_cta')
 const token=randomBytes(32).toString('hex')
 const hash=createHash('sha256').update(token,'utf8').digest('hex')
 if(!await issue(hash))throw new TaskLinkPreparationError('not_issued')
 const link=escapeHtml('https://ttc-task-portal.vercel.app/task/view#access='+token)
 return html.replaceAll(double,'href="'+link+'"').replaceAll(single,"href='"+link+"'")
}
