// Durable claim remains a lock even after its review deadline; expiry never authorizes resend.
export const REVIEW_AFTER_MS=5*60_000
export function deliveryState(row:{status:string;delivery_claimed_at?:string|null;attempt_count:number;next_attempt_at?:string|null;error_message?:string|null},now=Date.now()){
  if(row.status==='sent'||row.status==='failed') return row.status
  if(row.delivery_claimed_at) return row.error_message || now-Date.parse(row.delivery_claimed_at)>=REVIEW_AFTER_MS?'review':'processing'
  if(row.next_attempt_at && Date.parse(row.next_attempt_at)>now) return 'retry_wait'
  return 'pending'
}
const cancellationReasons:Record<string,string>={task_deleted:'Görev silindiği için gönderilmedi.',assignee_removed:'Görevin ataması kaldırıldığı için gönderilmedi.',assignee_changed:'Göreve atanan kişi değiştiği için gönderilmedi.',task_inactive:'Görev artık aktif durumda olmadığı için gönderilmedi.',deadline_changed:'Görevin teslim tarihi değiştiği için eski bildirim gönderilmedi.',recipient_inactive:'Alıcı artık aktif üye olmadığı için gönderilmedi.',recipient_email_missing:'Alıcının e-posta adresi olmadığı için gönderilmedi.',recipient_email_changed:'Alıcının e-posta adresi değiştiği için gönderilmedi.',reminder_expired:'Hatırlatma artık geçerli olmadığı için gönderilmedi.',notice_superseded_unknown:'Bildirim güncelliğini yitirdi; kesin neden kaydedilmedi.'}
export function isCancelledNotice(value:unknown,reason?:unknown){return value==='Portal notice superseded'||(value==='Task mail link not issued; verify active assignment and claimed recipient'&&typeof reason==='string'&&Object.prototype.hasOwnProperty.call(cancellationReasons,reason))}
export function plannedDeliveryAt(row:{scheduled_at?:string|null;next_attempt_at?:string|null;created_at:string;status:string;attempt_count:number;delivery_claimed_at?:string|null}){if(row.scheduled_at&&Number.isFinite(Date.parse(row.scheduled_at)))return row.scheduled_at;if(row.status==='pending'&&row.attempt_count===0&&!row.delivery_claimed_at){const a=Date.parse(row.created_at),b=Date.parse(row.next_attempt_at??'');if(Number.isFinite(a)&&Number.isFinite(b))return new Date(Math.max(a,b)).toISOString()}return null}
export function safeDeliveryReason(value:unknown,reason?:unknown){
  if(typeof value!=='string'||!value)return null
  if(isCancelledNotice(value,reason)&&typeof reason==='string'&&Object.prototype.hasOwnProperty.call(cancellationReasons,reason))return cancellationReasons[reason]
  const reasons:Record<string,string>={
    'Guest ticket mail URL or CTA invalid':'Etkinlik bileti mail bağlantısı veya şablon düğmesi geçersiz.',
    'Guest ticket mail migration missing':'Misafir bileti mail altyapısı henüz kurulmamış.',
    'Guest ticket mail capability not issued':'Bilet bağlantısı üretilemedi; kayıt iptal edilmiş veya süresi dolmuş olabilir.',
    'Guest ticket mail issuer unavailable':'Bilet bağlantısı servisine ulaşılamadı.',
    'Guest ticket mail requires protected local single-recipient delivery':'Misafir bilet maili yalnızca tek alıcılı yerel şablonla gönderilebilir.',
    'Provider rejected delivery (HTTP 401)':'Brevo gönderimi kabul etmedi (HTTP 401). Yönetici, Ayarlar’dan Brevo bağlantısını kontrol edebilir.',
    'Portal notice superseded':'Bildirim güncelliğini yitirdi; kesin iptal nedeni kaydedilmedi.',
    'Task mail link migration missing; install scoped link schema':'Güvenli görev bağlantısı için veritabanı migration’ı eksik.',
    'Task mail link not issued; verify active assignment and claimed recipient':'Güvenli görev bağlantısı üretilemedi; atama ve alıcıyı kontrol edin.',
    'Task mail link invalid; check queue portal URL':'Görev bağlantısının portal adresi geçersiz.',
    'Task mail template lacks the task CTA':'Mail şablonunda görev bağlantısı bulunamadı.',
    'Task mail link issuer unavailable; check database connection':'Görev bağlantısı servisine ulaşılamadı.',
    'Active template not found':'Aktif şablon bulunamadı.',
    'Invalid CC data':'CC alıcı bilgileri geçersiz.',
    'Preparation failed before delivery':'Gönderim öncesi hazırlık hatası.',
    'Provider rate limit':'Sağlayıcı hız sınırı; yeniden denenecek.',
    'Provider outcome unknown; review required':'Sağlayıcı sonucu belirsiz; tekrar göndermeden inceleyin.',
    'Provider response lacks message ID; review required':'Sağlayıcı onayı eksik; inceleme gerekiyor.',
    'Retry limit exhausted':'Maksimum deneme sayısı doldu.',
    'Template contract rejected: inactive':'Şablon etkin değil.',
    'Template contract rejected: missing_parameter':'Zorunlu şablon parametresi eksik veya geçersiz.',
    'Template contract rejected: invalid_template':'Şablon içeriği geçersiz.',
    'Template contract rejected: invalid_subject':'Şablon konusu geçersiz.',
  }
  if(Object.prototype.hasOwnProperty.call(reasons,value))return reasons[value]
  if(/^Provider rejected delivery \(HTTP 4\d\d\)$/.test(value))return 'Sağlayıcı gönderimi reddetti (HTTP '+value.slice(-4,-1)+').'
  return 'Gönderim hatası; sunucu kayıtlarını inceleyin.'
}
export function retryDelayMs(attempt:number){return Math.min(3600,60*2**Math.min(10,Math.max(0,attempt-1)))*1000}
