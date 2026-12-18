import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabaseClient'
import { apiFetch } from '../lib/apiFetch'

export type MailSessionActions={onLogout:()=>Promise<void>;signingOut:boolean;logoutError:string}
export default function MailAuthGate({ children }: { children: (actions:MailSessionActions)=>ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [verifiedToken, setVerifiedToken] = useState('')
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [method,setMethod]=useState<'password'|'code'>('password')
  const [codeEmail,setCodeEmail]=useState('')
  const [code,setCode]=useState('')
  const [notice,setNotice]=useState('')
  const lock=useRef(false)
  const logoutLock=useRef(false)
  const [signingOut,setSigningOut]=useState(false)
  const [logoutError,setLogoutError]=useState('')
  const token = session?.access_token ?? ''

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setReady(true)
    })
    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!token) { setVerifiedToken(''); return }
    let active = true
    setError('')
    void apiFetch('/api/session').then(response => {
      if (!active) return
      if (response.ok) setVerifiedToken(token)
      else setError(response.status === 403 ? 'Mail operatörü yetkiniz yok.' : 'Oturum doğrulanamadı.')
    }).catch(() => { if (active) setError('Oturum doğrulanamadı.') })
    return () => { active = false }
  }, [token])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(lock.current)return
    lock.current=true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if(method==='code'){
        if(codeEmail){
          if(!/^\d{6}$/.test(code)){setError('Altı haneli kodu girin.');return}
          const {data,error}=await supabase.auth.verifyOtp({email:codeEmail,token:code,type:'email'})
          if(error||!data.session)setError('Kod geçersiz veya süresi dolmuş.')
        }else{
          const address=email.trim()
          const {error}=await supabase.auth.signInWithOtp({email:address,options:{shouldCreateUser:false}})
          if(error&&(error.status===429||(error.status??0)>=500)){setError('Giriş kodu gönderilemedi. Daha sonra tekrar deneyin.');return}
          setCodeEmail(address)
          setNotice('Adresiniz uygunsa giriş kodu gönderildi.')
        }
        return
      }
      const { error: authError } = await supabase.auth.signInWithPassword({ email, password })
      if (authError) setError('Giriş başarısız. Bilgilerinizi kontrol edin.')
    } catch { setError('Giriş yapılamadı.') }
    finally { lock.current=false;setBusy(false); setPassword('') }
  }

  async function logout() {
    if(logoutLock.current)return
    logoutLock.current=true
    setSigningOut(true);setLogoutError('')
    try {
      const {error}=await supabase.auth.signOut()
      if(error)throw error
      setVerifiedToken('')
    }catch{
      setLogoutError('Oturum kapatılamadı. Tekrar deneyin.')
    }finally{logoutLock.current=false;setSigningOut(false)}
  }

  if (token && verifiedToken === token) return <>{children({onLogout:logout,signingOut,logoutError})}</>
  return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center p-6">
      <section className="w-full max-w-sm rounded-xl bg-gray-900 p-6 space-y-4">
        <img src="/branding/ttc-logo.jpg" alt="TTC" className="w-40 mx-auto rounded-md object-contain"/><p className="text-sm text-indigo-300">Turkish Tech Community</p>
        <h1 className="text-xl font-semibold">E-posta Paneli</h1>
        {!ready ? <p>Oturum kontrol ediliyor…</p> : token ? (
          <><p>{error || 'Yetki kontrol ediliyor…'}</p><button disabled={signingOut} className="underline" onClick={() => void logout()}>{signingOut?'Çıkılıyor…':'Çıkış yap'}</button>{logoutError&&<p role="alert" className="text-red-400">{logoutError}</p>}</>
        ) : (
          <form onSubmit={login} className="space-y-4">
            <div className="flex gap-3"><button type="button" disabled={busy} aria-pressed={method==='password'} onClick={()=>{setMethod('password');setCodeEmail('');setCode('');setNotice('');setError('')}}>Şifreyle</button><button type="button" disabled={busy} aria-pressed={method==='code'} onClick={()=>{setMethod('code');setCodeEmail('');setCode('');setNotice('');setError('')}}>E-posta koduyla</button></div>
            <label className="block">E-posta<input required type="email" autoComplete="username" value={email} readOnly={!!codeEmail} disabled={busy} onChange={e => setEmail(e.target.value)} className="block w-full rounded bg-gray-800 p-2" /></label>
            {method==='password'&&<label className="block">Şifre<input required type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} className="block w-full rounded bg-gray-800 p-2" /></label>}
            {method==='code'&&codeEmail&&<><label className="block">Giriş kodu<input required pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,'').slice(0,6))} disabled={busy} className="block w-full rounded bg-gray-800 p-2"/></label><button type="button" disabled={busy} onClick={()=>{setCodeEmail('');setCode('');setNotice('');setError('')}}>Yeni kod iste</button></>}
            {notice&&<p role="status">{notice}</p>}
            {error && <p role="alert" className="text-red-400">{error}</p>}
            <button disabled={busy} className="w-full rounded bg-indigo-600 p-2 disabled:opacity-50">{busy ? 'İşlem sürüyor…' : method==='password'?'Giriş yap':codeEmail?'Kodu doğrula':'Giriş kodu gönder'}</button>
          </form>
        )}
      </section>
    </main>
  )
}
