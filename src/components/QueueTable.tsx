import { queueAction, remainingWait, plannedTimeLabel } from '../lib/queueAction'
import { staticPreviewHtml } from '../lib/previewHtml'
import { apiFetch } from '../lib/apiFetch'
// Mail kuyruğu tablosu — filtreleme, sayfalama, otomatik yenileme

import { useState, useEffect, useCallback, useRef } from 'react'
import { useMailCleanup } from '../lib/useMailCleanup'
import { dashboardApi } from '../lib/dashboardApi'
import { EmailQueueItem, QueueTiming, StatusFilter } from '../lib/types'
import StatusBadge from './StatusBadge'
import PriorityBadge from './PriorityBadge'
import { ChevronLeft, ChevronRight, RefreshCw, Loader2, Inbox, AlertTriangle, Send, Check, Clock, AlertCircle, Trash2, Eye, X } from 'lucide-react'


interface QueueTableProps {
  refreshTrigger?: number
  onAttempt?: () => void
}

const PAGE_LIMIT = 20

function formatDate(dateStr: string | null): string {
  if (!dateStr) return '—'
  const d = new Date(dateStr)
  return d.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Istanbul',
  })
}

function PlannedTime({ item }: { item: QueueTiming & {cancelled?:boolean;status:string} }) {
  const label=plannedTimeLabel(item);
  return (
    <div className="tabular-nums">
      {formatDate(item.estimated_at ?? item.scheduled_at)}
      {label && (
        <span className={'block text-[11px] '+(item.cancelled?'text-gray-400':'text-sky-300')} title="Oluşturulma saatine 15 dakikalık kuyruk aralığı eklenir. Gönderim daha erken veya geç gerçekleşebilir.">
          {label}
        </span>
      )}
    </div>
  )
}

function QueueStatus({ item }: { item: QueueTiming & Pick<EmailQueueItem, 'status'> & { cancelled?: boolean } }) {
  if (item.delivery_state === 'review') {
    return (
      <div className="text-amber-300">
        <span className="text-xs font-medium">İnceleme gerekli</span>
        <p className="mt-1 text-[11px] leading-snug">Gönderim sonucu doğrulanamadı. Çift gönderimi önlemek için tekrar denenmeyecek.</p>
      </div>
    )
  }
  if (item.delivery_state === 'processing') return <span className="text-xs text-blue-300">İşleniyor</span>
  return <StatusBadge status={item.status} cancelled={item.cancelled} />
}

type QueueListItem = QueueTiming & { cancelled?:boolean; template_display_name?:string; delivery_claimed_at?:string|null; next_attempt_at?:string|null; brevo_message_id?:string|null } & Pick<EmailQueueItem, 'id'|'recipient_email'|'recipient_name'|'template_code'|'priority'|'status'|'attempt_count'|'created_at'|'sent_at'|'error_message'>

export default function QueueTable({ refreshTrigger, onAttempt }: QueueTableProps) {
  const [items, setItems] = useState<QueueListItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sendingId, setSendingId] = useState<number | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  type QueueDetail = QueueTiming & {
    id: number
    status: EmailQueueItem['status']
    created_at: string
    sent_at: string | null
    cancelled?:boolean
    error_message: string | null
    recipient_email: string
    recipient_name: string | null
    template_display_name?: string
    subject: string
    brevo_message_id: string | null
    html_content: string
    task_preview_url?: string | null
  }

  const [selectedDetail, setSelectedDetail] = useState<QueueDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)


  const currentListRequest = useRef<AbortController | null>(null)
  useEffect(() => () => currentListRequest.current?.abort(), [])

  const fetchData = useCallback(async (p: number, status: StatusFilter) => {
    currentListRequest.current?.abort()
    const request = new AbortController()
    currentListRequest.current = request
    setLoading(true)
    setError(null)

    try {
      const result = await dashboardApi<{data:QueueListItem[];total:number}>(`/api/queue?page=${p}&limit=${PAGE_LIMIT}&status=${status}`, { signal: request.signal })
      if (request.signal.aborted) return
      setItems(result.data)
      setTotal(result.total)
    } catch (err) {
      if (request.signal.aborted) return
      setItems([])
      setTotal(0)
      setError(err instanceof Error ? err.message : 'Veri alınamadı')
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [])

  // Mail gönderme fonksiyonu
  const handleSendEmail = async (queueId: number) => {
    setSendingId(queueId)
    setSendError(null)

    try {
      const response = await apiFetch(`/api/queue/${queueId}/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error ?? 'Mail gönderilemedi')
      }


    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Bilinmeyen hata'
      setSendError(errorMsg)
      console.error('[QueueTable] Gönderim hatası:', errorMsg)
    } finally {
      setSendingId(null)
      if (onAttempt) onAttempt()
      else void fetchData(page, statusFilter)
    }
  }

  // Mail silme fonksiyonu
  const handleOpenDetail = async (queueId: number) => {
    setDetailLoading(true)
    setDetailError(null)
    try {
      const response = await apiFetch(`/api/queue/${queueId}/detail`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      })

      const payload = await response.json()

      if (!response.ok) {
        throw new Error(payload.error ?? 'Detay alınamadı')
      }

      setSelectedDetail(payload.data as QueueDetail)
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Bilinmeyen hata'
      setDetailError(errorMsg)
      console.error('[QueueTable] Detay hatası:', errorMsg)
      setSelectedDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }

  // İlk yükleme ve filtre/sayfa değişikliği
  useEffect(() => {
    void fetchData(page, statusFilter)
  }, [page, statusFilter, fetchData, refreshTrigger])

  // Her 5 dakikada otomatik yenile
  useEffect(() => {
    intervalRef.current = setInterval(() => {
      void fetchData(page, statusFilter)
    }, 300_000)

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [page, statusFilter, fetchData])

  const cleanup = useMailCleanup('queue',items.filter(item=>!item.delivery_claimed_at),`${page}:${statusFilter}`,()=>{if(onAttempt)onAttempt();else void fetchData(page,statusFilter)},statusFilter,loading)
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT))

  useEffect(()=>{if(!loading && page>totalPages)setPage(totalPages)},[page,totalPages,loading])

  const handleFilterChange = (f: StatusFilter) => {
    setStatusFilter(f)
    setPage(1)
  }

  const filterTabs: { key: StatusFilter; label: string; color: string }[] = [
    { key: 'all', label: 'Tümü', color: 'text-gray-300' },
    { key: 'pending', label: '⏳ Bekleyen', color: 'text-yellow-300' },
    { key: 'sent', label: '✅ Gönderilen', color: 'text-emerald-300' },
    { key: 'failed', label: '❌ Başarısız', color: 'text-red-300' },
    { key: 'review', label: 'İnceleme', color: 'text-amber-300' },
  ]

  return (
    <div className="bg-gray-800 border border-gray-700 rounded-2xl overflow-hidden">
      {/* Başlık + Filtreler */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-5 border-b border-gray-700">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-semibold text-white">Mail Kuyruğu</h2>
          <span className="text-xs bg-gray-700 text-gray-400 px-2.5 py-1 rounded-full">
            {total.toLocaleString('tr-TR')} kayıt
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Filtre sekmeleri */}
          <div className="flex flex-wrap min-w-0 items-center bg-gray-900 rounded-xl p-1 gap-0.5">
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => handleFilterChange(tab.key)}
                disabled={cleanup.busy}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  statusFilter === tab.key
                    ? 'bg-gray-700 text-white shadow'
                    : `${tab.color} hover:bg-gray-800`
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Manuel yenile */}
          <button
            onClick={() => fetchData(page, statusFilter)}
            disabled={loading}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-400 hover:text-white transition-colors disabled:opacity-50"
            title="Yenile"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Hata durumu */}
      {error && (
        <div className="flex items-center gap-2 m-4 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {detailError && !selectedDetail && <p role="alert" className="m-4 text-sm text-red-300">{detailError}</p>}
      {/* Gönderim hatası durumu */}
      {sendError && (
        <div className="flex items-center gap-2 m-4 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {sendError}
        </div>
      )}

      {cleanup.toolbar}
      {/* Tablo */}
      <div className="min-w-0">
        <table className="mail-records queue-records w-full text-sm" aria-label="Mail kuyruğu">
          <thead>
            <tr className="border-b border-gray-700 bg-gray-900/50">
              <th className="px-2 py-2">{cleanup.header}</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">Alıcı</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">Şablon</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">Öncelik</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">Durum</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">Deneme</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">Oluşturulma</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider" title="İleri tarihli gönderimlerde kayıtlı saat, diğerlerinde tahmini saat gösterilir.">Planlanan gönderim</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">Gönderim</th>
              <th className="text-left px-2 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider">İşlem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-700/50">
            {loading && items.length === 0 ? (
              // Skeleton satırlar
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className="animate-pulse">
                  <td className="px-2 py-2" />
                  <td className="px-2 py-2"><div className="w-36 h-4 bg-gray-700 rounded" /></td>
                  <td className="px-2 py-2"><div className="w-24 h-4 bg-gray-700 rounded" /></td>
                  <td className="px-2 py-2"><div className="w-28 h-4 bg-gray-700 rounded" /></td>
                  <td className="px-2 py-2"><div className="w-16 h-5 bg-gray-700 rounded-full" /></td>
                  <td className="px-2 py-2"><div className="w-20 h-5 bg-gray-700 rounded-full" /></td>
                  <td className="px-2 py-2"><div className="w-8 h-4 bg-gray-700 rounded" /></td>
                  <td className="px-2 py-2"><div className="w-24 h-4 bg-gray-700 rounded" /></td>
                  <td className="px-2 py-2"><div className="w-24 h-4 bg-gray-700 rounded" /></td>
                  <td className="px-2 py-2"><div className="w-16 h-8 bg-gray-700 rounded" /></td>
                </tr>
              ))
            ) : error ? null : items.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-16 text-center">
                  <div className="flex flex-col items-center gap-3 text-gray-500">
                    <Inbox className="w-10 h-10 opacity-40" />
                    <p className="text-sm">
                      {statusFilter === 'all' ? 'Kuyruk boş' : `'${statusFilter}' durumunda mail yok`}
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr
                  key={item.id}
                  className={`hover:bg-gray-700/30 transition-colors ${
                    item.status === 'failed' ? 'bg-red-500/5' : ''
                  }`}
                >
                  <td data-label="Seçim" className="px-2 py-2">{cleanup.checkbox(item.id)}</td>
                  <td data-label="Alıcı" className="px-2 py-2"><div className="min-w-0">{item.recipient_name && <div className="font-medium text-gray-200">{item.recipient_name}</div>}<div className="text-xs text-gray-400">{item.recipient_email}</div></div></td>
                  <td data-label="Şablon" className="px-2 py-2">
                    <span className="text-xs font-medium text-indigo-300 bg-indigo-500/10 px-2 py-1 rounded-lg">
                      {item.template_display_name || item.template_code.replace(/[_-]+/g, ' ')}
                    </span>
                  </td>
                  <td data-label="Öncelik" className="px-2 py-2">
                    <PriorityBadge priority={item.priority} />
                  </td>
                  <td data-label="Durum" className="px-2 py-2">
                    <div>
                      <QueueStatus item={item} />
                      {item.error_message && <p className={"mt-1 text-[11px] leading-snug "+(item.cancelled?"text-gray-400":"text-red-300")}>{item.error_message}</p>}
                    </div>
                  </td>
                  <td data-label="Deneme sayısı" className="px-2 py-2 text-center">
                    <span className={`text-sm font-medium ${
                      item.attempt_count > 0 ? 'text-orange-400' : 'text-gray-500'
                    }`}>
                      {item.attempt_count}
                      {item.last_attempt_at && <span className="block text-xs text-gray-400">{formatDate(item.last_attempt_at)}</span>}

                      {item.delivery_state === 'retry_wait' && item.attempt_count>0 && <span className="block text-gray-400 text-[11px]">Yeniden deneme: {formatDate(item.next_attempt_at ?? null)}</span>}
                    </span>
                  </td>
                  <td data-label="Oluşturulma" className="px-2 py-2 text-gray-400 text-[11px] tabular-nums">
                    {formatDate(item.created_at)}
                  </td>
                  <td data-label="Planlanan gönderim" className="px-2 py-2 text-gray-300 text-[11px] tabular-nums"><PlannedTime item={item} /></td>
                  <td data-label="Gönderim" className="px-2 py-2 text-gray-400 text-[11px] tabular-nums">{formatDate(item.sent_at)}</td>
                  <td data-label="İşlemler" className="px-2 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {queueAction(item)==='send' ? (
                        <button type="button" onClick={()=>void handleSendEmail(item.id)} disabled={sendingId!==null} title="Manuel gönder" aria-label="Manuel gönder" className="p-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white disabled:opacity-50">
                          {sendingId===item.id?<Loader2 className="w-4 h-4 animate-spin"/>:<Send className="w-4 h-4"/>}
                        </button>
                      ) : queueAction(item)==='sent' ? <span role="img" aria-label="Gönderildi" title="Gönderildi" className="text-emerald-400 p-1.5"><Check className="w-4 h-4"/></span>
                      : queueAction(item)==='failed' ? <span role="img" aria-label="Başarısız" title="Başarısız" className="text-red-400 p-1.5"><AlertCircle className="w-4 h-4"/></span>
                      : ['scheduled','retry'].includes(queueAction(item)) ? <span className="inline-flex items-center gap-1 text-xs text-amber-300" title={formatDate(item.next_attempt_at??null)}><Clock className="w-3.5 h-3.5 shrink-0"/>{remainingWait(item.next_attempt_at)}</span>
                      : <span className="text-xs text-gray-400">{queueAction(item)==='review'?'İnceleme':queueAction(item)==='processing'?'İşleniyor':'—'}</span>}
                      <button
                        onClick={() => handleOpenDetail(item.id)}
                        disabled={detailLoading}
                        className="p-1.5 rounded-lg text-xs text-gray-300 hover:bg-gray-700/40 hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Detay" aria-label="Mail detayını göster"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => void cleanup.clear('selected',item.id)}
                        disabled={!cleanup.admin || cleanup.busy || loading || !!item.delivery_claimed_at}
                        className="p-1.5 rounded-lg text-xs text-red-400 hover:bg-red-500/10 hover:text-red-300 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Sil" aria-label="Maili sil"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>

                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Sayfalama */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between px-5 py-4 border-t border-gray-700">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1 || loading || cleanup.busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-gray-400 hover:text-white hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            Önceki
          </button>

          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-400">
              <span className="text-white font-medium">{page}</span>
              <span className="mx-1">/</span>
              <span>{totalPages}</span>
            </span>
            <span className="text-xs text-gray-600 hidden sm:inline">
              ({total.toLocaleString('tr-TR')} kayıt)
            </span>
          </div>

          <button
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages || loading || cleanup.busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-gray-400 hover:text-white hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Sonraki
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Otomatik yenileme bilgisi */}
      <div className="px-5 py-2 border-t border-gray-700/50 bg-gray-900/30">
        <p className="text-xs text-gray-600">
          ⏱️ Kuyruk tablosu her 5 dakikada yenilenir (mail gönderimi değil)
        </p>
      </div>

      {/* Detail Modal */}
      {selectedDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="mail-detail w-full max-w-5xl max-h-[90dvh] overflow-y-auto bg-gray-900 border border-gray-700 rounded-2xl">
            <div className="flex items-center justify-between gap-3 p-4 border-b border-gray-700">
              <div className="flex items-center gap-2">
                <span className="text-white font-semibold">📧 Mail Detayı</span>
                {selectedDetail.template_display_name && <span className="text-xs text-gray-400">{selectedDetail.template_display_name}</span>}
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="w-8 h-8 rounded-xl bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-gray-800 border border-gray-700 rounded-xl p-3">
                  <div className="text-xs text-gray-400">Konu</div>
                  <div className="text-sm text-white font-medium break-words">{selectedDetail.subject}</div>
                </div>
                <div className="bg-gray-800 border border-gray-700 rounded-xl p-3">
                  <div className="text-xs text-gray-400">Oluşturulma</div>
                  <div className="text-xs text-gray-200">{formatDate(selectedDetail.created_at)}</div>
                  <div className="mt-2 text-xs text-gray-400">Planlanan gönderim</div><div className="text-xs text-gray-200"><PlannedTime item={selectedDetail} /></div>
                  <div className="mt-2 text-xs text-gray-400">Gerçekleşen gönderim</div><div className="text-xs text-gray-200">{formatDate(selectedDetail.sent_at)}</div>
                </div>
                <div className="bg-gray-800 border border-gray-700 rounded-xl p-3">
                  <div className="text-xs text-gray-400">Durum</div>
                  <QueueStatus item={selectedDetail} />
                  {selectedDetail.last_attempt_at && (
                    <p className="mt-2 text-xs text-gray-300">Son deneme {formatDate(selectedDetail.last_attempt_at)}</p>
                  )}
                  {selectedDetail.delivery_state === 'review' && (
                    <p className="mt-1 text-xs text-gray-300">Teslim durumunu Brevo kayıtlarından kontrol edin.</p>
                  )}
                </div>
              </div>

              <div className="bg-gray-800 border border-gray-700 rounded-xl p-3">
                <div className="text-xs text-gray-400">Alıcı</div>
                <div className="mt-2">
                  <div className="text-xs text-gray-200 font-mono">{selectedDetail.recipient_email}</div>
                  {selectedDetail.recipient_name && (
                    <div className="text-xs text-gray-400 mt-1">{selectedDetail.recipient_name}</div>
                  )}
                </div>

                {selectedDetail.brevo_message_id && <div className="mt-3">
                  <p className="text-xs text-gray-400">Brevo gönderim kimliği</p>
                  <p className="text-xs font-mono text-gray-200">{selectedDetail.brevo_message_id}</p>
                  <p className="text-xs text-gray-400">Brevo’nun isteği kabul ettiğinde verdiği takip numarası.</p>
                </div>}
                {selectedDetail.error_message && (
                  <div className="mt-3">
                    <div className="text-xs text-gray-300">{selectedDetail.cancelled?'Gönderilmeme nedeni':'Hata'}</div>
                    <div className="mt-1 text-xs text-red-200 break-words">{selectedDetail.error_message}</div>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-gray-400">— HTML Önizleme —</span>{selectedDetail.task_preview_url && <a href={selectedDetail.task_preview_url} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">Göreve git ↗</a>}</div>
                <p className="text-xs text-gray-400">Önizleme içindeki bağlantılar pasiftir. Görev bağlantısı varsa ayrı sekmede açılır; portal giriş ve yetki kontrolleri geçerlidir.</p>
                <iframe
                  title="Mail detay önizleme"
                  sandbox="" referrerPolicy="no-referrer"
                  className="w-full min-h-[420px] bg-white rounded-xl border border-gray-200"
                  srcDoc={staticPreviewHtml(selectedDetail.html_content)}
                />
              </div>

              {detailError && (
                <div className="text-sm text-red-400">{detailError}</div>
              )}
            </div>
          </div>
        </div>
      )}


    </div>
  )
}
