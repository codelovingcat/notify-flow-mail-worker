// Son gönderim logları paneli — email_send_logs tablosunu gösterir

import { useState, useEffect, useCallback, useRef } from 'react'
import { useMailCleanup } from '../lib/useMailCleanup'
import { dashboardApi } from '../lib/dashboardApi'
import { Activity, CheckCircle, XCircle, RefreshCw, Loader2, Trash2 } from 'lucide-react'

interface LogEntry {
  id: number
  queue_id: number
  recipient_email: string
  recipient_name?: string|null
  template_code: string
  template_display_name?: string
  event_type: string
  event_data: Record<string, unknown>
  created_at: string
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export default function LogsPanel() {
  const [reviews,setReviews] = useState<Array<{reference:string;operation:string;state:string;created_at:string;updated_at:string;progress:Array<{index:number;state:string;code?:string;messageId?:string;historyId?:number}>}>>([])
  const [reviewLoading, setReviewLoading] = useState(true)
  const [reviewError,setReviewError] = useState('')
  const [page,setPage]=useState(1)
  const [total,setTotal]=useState(0)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const logRequest=useRef<AbortController|null>(null)
  const fetchLogs=useCallback(async()=>{
    logRequest.current?.abort()
    const request=new AbortController();logRequest.current=request
    setLoading(true);setReviewLoading(true);setError(null);setReviewError('')
    await Promise.all([
      (async()=>{try{
        const {data,total}=await dashboardApi<{data:LogEntry[];total:number}>(`/api/logs?page=${page}`,{signal:request.signal})
        if(request.signal.aborted)return
        setLogs(data);setTotal(total)
        const last=Math.max(1,Math.ceil(total/50))
        if(page>last)setPage(last)
      }catch(err){if(!request.signal.aborted){setLogs([]);setTotal(0);setError(err instanceof Error?err.message:'Loglar yüklenemedi')}}
      finally{if(!request.signal.aborted)setLoading(false)}})(),
      (async()=>{try{
        const {data}=await dashboardApi<{data:typeof reviews}>('/api/delivery-review',{signal:request.signal})
        if(!request.signal.aborted)setReviews(data)
      }catch(err){if(!request.signal.aborted){setReviews([]);setReviewError(err instanceof Error?err.message:'İnceleme kayıtları alınamadı')}}
      finally{if(!request.signal.aborted)setReviewLoading(false)}})()
    ])
  },[page])
  useEffect(()=>{void fetchLogs();return()=>logRequest.current?.abort()},[fetchLogs])
  const cleanup=useMailCleanup('logs',logs.map(log=>({id:log.id,status:log.event_type})),String(page),()=>void fetchLogs(),'all',loading)

  return (
    <div className="bg-gray-800 border border-gray-700 rounded-2xl overflow-hidden">
      <div className="flex items-center justify-between p-5 border-b border-gray-700">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-green-500/20 text-green-400 rounded-lg flex items-center justify-center">
            <Activity className="w-4 h-4" />
          </div>
          <h2 className="text-base font-semibold text-white">Gönderim Logları</h2>
          <span className="text-xs bg-gray-700 text-gray-400 px-2.5 py-1 rounded-full">
            {total} kayıt
          </span>
        </div>
        <button
          onClick={fetchLogs}
          disabled={loading || reviewLoading}
          aria-label="Logları yenile"
          className="w-8 h-8 flex items-center justify-center rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-400 hover:text-white transition-colors"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
        </button>
      </div>

      {error && (
        <div className="m-4 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-sm">
          {error} <button type="button" className="underline" onClick={()=>void fetchLogs()}>Yeniden dene</button>
        </div>
      )}

      <section className="p-4 border-b border-gray-700 space-y-2">
        <h3 className="font-semibold text-amber-300">Belirsiz manuel işlem incelemesi</h3>
        <p className="text-xs text-gray-400">Bu bölüm yalnızca belirsiz manuel istekleri gösterir; aşağıdaki loglar kuyruk gönderimlerini de içerir. Belirsiz sonuçlar otomatik tekrar gönderilmez. Sağlayıcı geçmişini kontrol edin.</p>
        {reviewLoading ? <p role="status">İnceleme kayıtları yükleniyor…</p> : reviewError ? <p role="alert" className="text-red-400 text-sm">{reviewError}</p> : reviews.length===0 ? <p className="text-sm text-gray-400">İncelenecek kayıt yok.</p> : reviews.map(row=><div key={row.reference} className="bg-gray-900 p-3 rounded-lg text-xs space-y-1">
          <p>{row.operation==='send'?'Manuel gönderim':'Kuyruğa ekleme'} · {row.state==='review'?'İnceleme gerekli':'İşleniyor'} · {formatDate(row.updated_at)}</p>
          <p className="font-mono text-gray-400">Ref: {row.reference}</p>
          {row.progress.map(p=><p key={p.index}>Alıcı #{p.index+1}: {p.state} {p.code??''} {p.historyId?` · Geçmiş #${p.historyId}`:''} {p.messageId?` · ID: ${p.messageId}`:''}</p>)}
        </div>)}
      </section>
      {cleanup.toolbar}
      <div className="min-w-0">
        <table className="mail-records w-full text-sm" aria-label="Gönderim logları">
          <thead><tr className="bg-gray-900 text-gray-400 text-xs text-left"><th className="w-10">{cleanup.header}</th><th>Alıcı</th><th>Şablon</th><th>Sonuç</th><th>Gönderim / deneme tarihi</th><th className="w-16">İşlem</th></tr></thead>
          <tbody className="divide-y divide-gray-700">
            {loading?<tr><td colSpan={6} className="p-5 text-gray-400">Loglar yükleniyor…</td></tr>:error?null:logs.length===0?<tr><td colSpan={6} className="p-5 text-gray-400">Henüz log kaydı yok</td></tr>:logs.map(log=><tr key={log.id} className="hover:bg-gray-700/20">
              <td data-label="Seçim" className="py-2">{cleanup.checkbox(log.id)}</td>
              <td data-label="Alıcı" className="py-2 text-gray-200"><div>{log.recipient_name&&<p className="font-medium">{log.recipient_name}</p>}<p className="text-xs text-gray-400">{log.recipient_email}</p></div></td>
              <td data-label="Şablon" className="py-2 text-indigo-300">{log.template_display_name||log.template_code.replace(/[_-]+/g,' ')}</td>
              <td data-label="Sonuç" className="py-2">{log.event_type==='sent'?<span className="inline-flex gap-1 items-center text-emerald-400"><CheckCircle size={15}/>Gönderildi</span>:log.event_data.cancelled===true?<span className="text-gray-400">İptal edildi</span>:<span className="inline-flex gap-1 items-center text-red-400"><XCircle size={15}/>Başarısız</span>}{log.event_data.error!=null&&<p className={"text-xs "+(log.event_data.cancelled===true?"text-gray-400":"text-red-300")}>{String(log.event_data.error)}</p>}</td>
              <td data-label="Gönderim / deneme tarihi" className="py-2 text-xs text-gray-400">{formatDate(log.created_at)}</td>
              <td data-label="İşlem" className="py-2"><button type="button" aria-label="Logu sil" title="Logu sil" disabled={!cleanup.admin||cleanup.busy||loading} onClick={()=>void cleanup.clear('selected',log.id)} className="p-2 rounded text-red-400 hover:bg-red-500/10 disabled:opacity-40"><Trash2 size={16}/></button></td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between p-3 text-xs text-gray-400"><button disabled={page<=1||loading||cleanup.busy} onClick={()=>setPage(p=>p-1)}>Önceki</button><span>{page} / {Math.max(1,Math.ceil(total/50))}</span><button disabled={page>=Math.max(1,Math.ceil(total/50))||loading||cleanup.busy} onClick={()=>setPage(p=>p+1)}>Sonraki</button></div>
    </div>
  )
}
