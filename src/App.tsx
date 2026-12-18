// Mailer Dashboard — Ana Sayfa
// Brevo + Supabase Email Worker Dashboard

import { useState, useEffect, useCallback, useRef } from 'react'
import { TTC_LOGO_PATH } from './lib/templateEngine'
import { dashboardApi } from './lib/dashboardApi'
import { DashboardStats } from './lib/types'
import StatsCards from './components/StatsCards'
import ComposeForm from './components/ComposeForm'
import MailHistoryTable from './components/MailHistoryTable'

import QueueTable from './components/QueueTable'
import TriggerButton from './components/TriggerButton'
import LastRunInfo from './components/LastRunInfo'
import SettingsPanel from './components/SettingsPanel'
import TemplatesPanel from './components/TemplatesPanel'
import LogsPanel from './components/LogsPanel'
import {
  Mail,
  RefreshCw,
  LayoutDashboard,
  Settings,
  FileText,
  Activity,
  Loader2,
  LogOut,
} from 'lucide-react'

type ActiveTab = 'dashboard' | 'compose' | 'settings' | 'templates' | 'logs'

import type {MailSessionActions} from './components/MailAuthGate'

export default function App({onLogout,signingOut,logoutError}:MailSessionActions) {
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [statsLoading, setStatsLoading] = useState(true)
  const [statsError, setStatsError] = useState<string | null>(null)
  const [refreshTrigger, setRefreshTrigger] = useState(0)
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard')
  const [queueReceipt, setQueueReceipt] = useState<number[]>([])
  const [refreshing, setRefreshing] = useState(false)

  const statsRequest=useRef<AbortController|null>(null)
  const fetchStats = useCallback(async (quiet=false) => {
    statsRequest.current?.abort()
    const request=new AbortController();statsRequest.current=request
    if(!quiet)setStatsLoading(true)

    setStatsError(null)
    try {
      const result = await dashboardApi<{data:DashboardStats}>('/api/stats',{signal:request.signal})
      if(!request.signal.aborted)setStats(result.data)
    } catch (err) {
      if(request.signal.aborted)return
      setStats(null)
      setStatsError(err instanceof Error ? err.message : 'İstatistikler alınamadı')
    } finally {
      if(!request.signal.aborted)setStatsLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchStats()
    const timer=window.setInterval(()=>void fetchStats(true),300_000)
    return ()=>{window.clearInterval(timer);statsRequest.current?.abort()}
  }, [fetchStats])

  const handleRefresh = async () => {
    setRefreshing(true)
    await fetchStats()
    setRefreshTrigger((v) => v + 1)
    setTimeout(() => setRefreshing(false), 600)
  }

  const handleWorkerComplete = () => {
    void fetchStats()
    setRefreshTrigger((v) => v + 1)
  }

  const navItems: { key: ActiveTab; icon: React.ReactNode; label: string }[] = [
    { key: 'dashboard', icon: <LayoutDashboard className="w-4 h-4" />, label: 'Mail Kuyruğu' },
    { key: 'compose', icon: <Mail className="w-4 h-4" />, label: 'Mail Gönder' },
    { key: 'templates', icon: <FileText className="w-4 h-4" />, label: 'Şablonlar' },
    
    { key: 'logs', icon: <Activity className="w-4 h-4" />, label: 'Loglar' },
    { key: 'settings', icon: <Settings className="w-4 h-4" />, label: 'Ayarlar' },
  ]


  return (
    <div className="min-h-screen bg-gray-950 text-white">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-gray-900/95 backdrop-blur-sm border-b border-gray-800">
        <div className="w-full px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 py-3 min-h-16">
            {/* Logo + Başlık */}
            <div className="flex items-center gap-3">
              <img src={TTC_LOGO_PATH} alt="TTC" className="w-20 h-11 object-contain rounded-md bg-[#0b192c]"/>
              <div>
                <h1 className="text-sm font-bold text-white leading-tight">Turkish Tech Community</h1>
                <p className="text-xs text-gray-500 leading-tight">E-posta Paneli</p>
              </div>
            </div>

            {/* Sağ aksiyonlar */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleRefresh}
                disabled={refreshing || statsLoading}
                className="w-9 h-9 flex items-center justify-center rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white transition-colors disabled:opacity-50"
                title="Yenile"
              >
                {refreshing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
              </button>
              <TriggerButton onComplete={handleWorkerComplete} />
              <button type="button" disabled={signingOut} onClick={()=>void onLogout()} className="inline-flex items-center gap-2 rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-xs font-medium text-gray-200 hover:bg-gray-800 disabled:opacity-50"><LogOut className="h-4 w-4"/>{signingOut?'Çıkılıyor…':'Çıkış yap'}</button>
            </div>
          </div>
          {logoutError&&<p role="alert" className="pb-2 text-xs text-red-400">{logoutError}</p>}
        </div>
      </header>

      {/* Navigation */}
      <div className="bg-gray-900 border-b border-gray-800">
        <div className="w-full px-4 sm:px-6">
          <nav className="flex flex-wrap gap-0.5">
            {navItems.map((item) => (
              <button
                key={item.key}
                onClick={() => setActiveTab(item.key)}
                className={`flex items-center gap-1.5 px-2 sm:px-4 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === item.key
                    ? 'border-indigo-500 text-indigo-400'
                    : 'border-transparent text-gray-500 hover:text-gray-300 hover:border-gray-600'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Ana içerik */}
      <main className="w-full px-4 sm:px-6 py-6 space-y-6">
        {queueReceipt.length > 0 && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-emerald-950 p-3 text-sm text-emerald-200">
            <span>Kuyruğa eklendi. {queueReceipt.map(id => '#' + id).join(', ')}</span>
            {activeTab !== 'dashboard' && <button onClick={() => setActiveTab('dashboard')} className="underline">Kuyruğu görüntüle</button>}
            <button onClick={() => setQueueReceipt([])} className="ml-auto underline">Kapat</button>
          </div>
        )}
        {activeTab === 'dashboard' && (
          <>
            {/* İstatistik Kartları */}
            {statsError ? <div role="alert" className="text-red-400">{statsError}</div> : <StatsCards stats={stats} loading={statsLoading} />}

            {/* Son çalışma bilgisi */}
            <LastRunInfo stats={stats} loading={statsLoading} onChange={handleWorkerComplete} />

            {/* Mail Kuyruğu Tablosu */}
            <QueueTable refreshTrigger={refreshTrigger} onAttempt={handleWorkerComplete} />
          </>
        )}

        {activeTab === 'compose' && (
          <>
            <ComposeForm onQueued={ids => { setQueueReceipt(ids); handleWorkerComplete() }} />
            <div className="mt-6">
              <MailHistoryTable />
            </div>
          </>
        )}


        {activeTab === 'logs' && (
          <LogsPanel />
        )}

        {activeTab === 'templates' && (
          <TemplatesPanel />
        )}

        {activeTab === 'settings' && (
          <div className="w-full min-w-0 grid grid-cols-1 gap-6">
            <SettingsPanel />
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="w-full px-4 sm:px-6 py-6 border-t border-gray-800 mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-gray-600">
          <div className="flex items-center gap-4">
            <span>Turkish Tech Community</span>
            <span>•</span>
            <span>E-posta Paneli</span>
          </div>

        </div>
      </footer>
    </div>
  )
}
