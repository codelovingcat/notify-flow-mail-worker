import {escapeHtml} from '../../src/lib/templateEngine';
const tasks=new Set(['task_assigned','portal_task_assigned','portal_task_reminder','portal_task_overdue']);
const events=new Set(['event_staff_member','portal_ticket_confirmed']);
function validDay(v:unknown){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;const day=new Date(v+'T00:00:00Z');return Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===v?day:null;}
function legacyDay(v:unknown){const match=typeof v==='string'?/^(\d{2})\.(\d{2})\.(\d{4})(?: (?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(v.trim()):null;return match?validDay(match[3]+'-'+match[2]+'-'+match[1]):null;}
export function mailCalendarUrl(code:string,params:Record<string,unknown>):string|null{
 if(!tasks.has(code)&&!events.has(code))return null;
 const task=tasks.has(code),title=params[task?'task_name':'event_name'];
 if(typeof title!=='string'||!title.trim())return null;
 // Ticket confirmation requires the explicit actual event day. Do not infer it from preparation dates.
 const day=validDay(params.calendar_date)??(task?legacyDay(params.deadline):null);
 if(!day)return null;
 const next=new Date(day.getTime()+86400000),format=(d:Date)=>d.toISOString().slice(0,10).replace(/-/g,'');
 const url=new URL('https://calendar.google.com/calendar/render');url.searchParams.set('action','TEMPLATE');url.searchParams.set('text',(task?'Görev: ':'Etkinlik: ')+title.trim());url.searchParams.set('dates',format(day)+'/'+format(next));url.searchParams.set('ctz','Europe/Istanbul');
 // Keep this a date marker, not a fictional meeting duration.
 const time=typeof params[task?'deadline':'event_date']==='string'?String(params[task?'deadline':'event_date']).match(/ (\d{2}:\d{2})$/)?.[1]:undefined;
 if(time&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))url.searchParams.set('details',(task?'Teslim saati: ':'Etkinlik saati: ')+time+' (İstanbul)');
 return url.toString();
}
export function addMailCalendarLink(code:string,params:Record<string,unknown>,html:string):string{
 const url=mailCalendarUrl(code,params);if(!url||html.includes('data-ttc-calendar="true"'))return html;
 return html+'<p data-ttc-calendar="true" style="margin:20px 0"><a href="'+escapeHtml(url)+'" style="display:inline-block;padding:10px 16px;border:1px solid #2563eb;border-radius:8px;color:#2563eb;text-decoration:none">Google Takvim\'e ekle</a><br><small>Kaydetmeden önce tarihi ve hatırlatma ayarlarını kontrol edin.</small></p>';
}
