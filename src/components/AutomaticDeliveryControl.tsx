import { useEffect, useRef, useState } from 'react'
import { dashboardApi } from '../lib/dashboardApi'

type SchedulerStatus={mode:string;interval_seconds:number;enabled:boolean;mail_enabled:boolean;pending:number;old_pending:number;claimed:number;can_edit:boolean;running:boolean;healthy:boolean;last_completed_at:string|null;last_success_at:string|null;last_outcome:string|null}
export default function AutomaticDeliveryControl({onChange}:{onChange?:()=>void}){
  const [state,setState]=useState<SchedulerStatus|null>(null)
  const [saving,setSaving]=useState(false)
  const [confirm,setConfirm]=useState<SchedulerStatus|null>(null)
  const [error,setError]=useState('')
  const current=useRef<AbortController|null>(null)
  async function load(){
    current.current?.abort()
    const request=new AbortController();current.current=request
    try{
      const data=await dashboardApi<SchedulerStatus>('/api/scheduler/status',{signal:request.signal})
      if(!request.signal.aborted){setState(data);setError('')}
      return data
    }catch(err){
      if(!request.signal.aborted){setState(null);setError(err instanceof Error?err.message:'Durum alınamadı.')}
      return null
    }
  }
  useEffect(()=>{
    void load()
    const timer=window.setInterval(()=>{void load()},300_000)
    return ()=>{window.clearInterval(timer);current.current?.abort()}
  },[])
  async function change(enabled:boolean,expectedPending?:number,enableMaster=false){
    setSaving(true);setError('')
    try{
      await dashboardApi('/api/scheduler/status',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled,...(enabled?{expectedPending,confirmBacklog:true,enableMaster}:{})})})
      setConfirm(null)
      await load()
      onChange?.()
    }catch(err){setConfirm(null);await load();setError(err instanceof Error?err.message:'Ayar kaydedilemedi.')}
    finally{setSaving(false)}
  }
  const interval=state&&Number.isFinite(state.interval_seconds)&&state.interval_seconds>0?`${state.interval_seconds/60} dakika`:null
  const label=!state?'Durum alınamadı':!state.enabled?'Kapalı':!state.mail_enabled||state.mode==='disabled'?'Açık · altyapı kapalı':state.running?'Açık · çalışıyor':state.healthy?'Açık':'Açık · çalışma henüz doğrulanmadı'
  return <div className="flex flex-wrap items-center gap-2 text-xs">
    <span role="status" className={state?.enabled&&state.mail_enabled&&state.healthy?'text-emerald-300':'text-amber-300'}>Otomatik gönderim: {label}</span>
    {state?.can_edit && <button type="button" disabled={saving||!!confirm} onClick={async()=>{if(state.enabled){await change(false)}else{setSaving(true);try{const latest=await load();if(latest?.can_edit&&!latest.enabled){if(latest.mode==='disabled')setError('Zamanlayıcı yapılandırması geçersiz. Sunucu ayarlarını kontrol edin.');else setConfirm(latest)}}finally{setSaving(false)}}}} className="rounded-md border border-gray-600 px-2 py-1 text-white hover:bg-gray-700 disabled:opacity-40">
      {saving?'Kaydediliyor…':state.enabled?'Otomatik gönderimi kapat':'Otomatik gönderimi aç'}
    </button>}
    {state?.enabled&&state.mode==='external'&&!state.healthy&&<span className="text-gray-400">Harici zamanlayıcı tetiklemesi bekleniyor.</span>}
    {state?.enabled&&state.mode==='internal'&&!state.healthy&&<span className="text-gray-400">Zamanlayıcı kontrolü bekleniyor; sunucu uykuda veya erişilemiyor olabilir.</span>}
    {state&&!state.mail_enabled&&<span className="text-gray-400">Genel gönderim kapalı. Açarken iki ayarı birlikte etkinleştirebilirsin.</span>}
    {state&&!state.can_edit&&<span className="text-gray-400">Değişiklik için yönetici yetkisi gerekir.</span>}
    {state&&<span className="text-gray-400">Son otomatik kontrol: {state.last_completed_at?new Date(state.last_completed_at).toLocaleString('tr-TR'):'Henüz yok'}{interval&&state.mode!=='disabled'&&<> <span aria-hidden="true" className="mx-1 text-gray-600">/</span> {state.mode==='external'?'Hedef kontrol aralığı':'Otomatik kontrol aralığı'}: {interval}</>}</span>}
    {error&&<p role="alert" className="text-red-300">{error} <button type="button" className="underline" onClick={()=>void load()}>Yenile</button></p>}
    {confirm&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <section role="dialog" aria-modal="true" aria-label="Otomatik gönderimi aç" className="max-w-md rounded-xl bg-gray-900 border border-gray-700 p-5 space-y-3 text-sm">
        <h3 className="font-semibold text-white">Otomatik gönderimi aç?</h3>
        {!confirm.mail_enabled&&<p className="text-amber-300">Genel mail gönderimi de kapalı. Onay verirsen hem manuel gönderim hem otomatik gönderim etkinleştirilecek.</p>}
        <p>{confirm.pending} bekleyen kayıt (bunların {confirm.old_pending} tanesi 24 saatten eski). Gönderime uygun kayıtlar sonraki kuyruk kontrollerinde otomatik gönderilebilir.</p>
        <p>{confirm.claimed} işlemde veya incelemede olan kayıt otomatik olarak tekrar gönderilmeyecek.</p>
        <p className="text-gray-400">Eski kayıtları göndermek istemiyorsanız önce kuyruktan temizleyin. Manuel gönderim ayrı çalışır.</p>
        <div className="flex gap-2 justify-end">
          <button type="button" disabled={saving} onClick={()=>setConfirm(null)} className="rounded-lg px-3 py-2 bg-gray-700">İptal</button>
          <button type="button" disabled={saving} onClick={()=>void change(true,confirm.pending,!confirm.mail_enabled)} className="rounded-lg px-3 py-2 bg-emerald-700 text-white" >{confirm.mail_enabled?'Onayla ve aç':'İki ayarı da aç'}</button>
        </div>
      </section>
    </div>}
  </div>
}
