export type QueueAction = 'sent'|'failed'|'scheduled'|'retry'|'review'|'processing'|'send'|'unavailable'
type Row={status:string;attempt_count:number;delivery_state?:string;delivery_claimed_at?:string|null;next_attempt_at?:string|null}
export function queueAction(row:Row,now=Date.now()):QueueAction {
 if(row.status==='sent')return 'sent'
 if(row.status==='failed')return 'failed'
 if(row.status!=='pending')return 'unavailable'
 if(row.delivery_state==='review')return 'review'
 if(row.delivery_claimed_at||row.delivery_state==='processing')return 'processing'
 const due=row.next_attempt_at?Date.parse(row.next_attempt_at):NaN
 if(!Number.isFinite(due))return 'unavailable'
 if(due>now)return row.attempt_count===0?'scheduled':'retry'
 if(row.delivery_state==='retry_wait')return row.attempt_count===0?'scheduled':'retry'
 return 'send'
}
export function remainingWait(date:string|null|undefined,now=Date.now()):string {
 const minutes=Math.max(0,Math.ceil((Date.parse(date??'')-now)/60000))
 if(!Number.isFinite(minutes))return '—'
 if(minutes===0)return 'Kontrol bekleniyor'
 const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60
 return [days?days+' gün':'',hours?hours+' sa':'',mins?mins+' dk':''].filter(Boolean).join(' ')
}

export function plannedTimeLabel(row:{status:string;cancelled?:boolean;estimated_at?:string|null}):string|null {
 if(row.status!=='sent'&&row.cancelled)return 'Gönderilmeyecek'
 return row.estimated_at?'Tahmini':null
}
