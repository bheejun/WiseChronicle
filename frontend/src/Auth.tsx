import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Layers3, LockKeyhole } from 'lucide-react'
import { api, ApiError, command, setCsrf } from './api'
// auth.css still styles App's topbar account controls (.account-actions, .account-name).
import './auth.css'
import './ui.css'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const loginShell = 'grid min-h-screen place-items-center bg-background p-6 font-sans text-foreground'

export type User = { id: string; username: string; displayName: string; administrator: boolean; memberships: Record<string, string> }
export const roleNames: Record<string, string> = { ADMIN: '관리자', ANNOTATOR: '작업자', REVIEWER: '검수자', VIEWER: '조회자', REMOVED: '접근 해제' }
type Identity = { user: User; reload: () => Promise<void>; logout: () => Promise<void> }
const AuthContext = createContext<Identity | null>(null)
export function useAuth() { const identity = useContext(AuthContext); if (!identity) throw Error('Login required'); return identity }
export function usePermission(project: string) {
  const { user } = useAuth(), role = user.memberships[project] || ''
  return { role, admin: role === 'ADMIN', write: ['ADMIN', 'ANNOTATOR', 'REVIEWER'].includes(role), review: ['ADMIN', 'REVIEWER'].includes(role) }
}
export default function Auth({ children }: { children: ReactNode }) {
  const client = useQueryClient(), [user, setUser] = useState<User>(), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const signature = useRef(''), inFlight = useRef(false)
  const clear = useCallback(() => { signature.current = ''; setUser(undefined); setCsrf(''); client.clear() }, [client])
  const reload = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      const identity = await api<{ user: User; csrf: string }>('/auth/me')
      const next = JSON.stringify(identity.user)
      if (signature.current !== next) { client.clear(); signature.current = next }
      setCsrf(identity.csrf); setUser(identity.user); setError('')
    } catch (e) { if (e instanceof ApiError && e.status === 401) clear(); else { clear(); setError((e as Error).message) } }
    finally { inFlight.current = false; setLoading(false) }
  }, [client, clear])
  useEffect(() => {
    void reload()
    const timer = window.setInterval(() => void reload(), 30000)
    const access = () => void reload()
    window.addEventListener('wc-session-expired', clear); window.addEventListener('wc-access-changed', access)
    return () => { clearInterval(timer); window.removeEventListener('wc-session-expired', clear); window.removeEventListener('wc-access-changed', access) }
  }, [reload, clear])
  async function logout() { await api('/auth/logout', command({})); clear() }
  if (loading) return <div data-ui="shadcn" className={loginShell}><p className="text-sm text-muted-foreground">로그인 상태를 확인하고 있습니다…</p></div>
  if (!user) return <Login ready={reload} error={error} />
  return <AuthContext.Provider value={{ user, reload, logout }}><div key={signature.current}>{children}</div></AuthContext.Provider>
}
function Login({ ready, error: initialError }: { ready: () => Promise<void>; error: string }) {
  const [pending, setPending] = useState(false), [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setPending(true); setError('')
    try {
      const token = await api<{ csrf: string }>('/auth/csrf'); setCsrf(token.csrf)
      await api('/auth/login', command({ username: form.get('username'), password: form.get('password') }))
      await ready()
    } catch (e) { setError((e as Error).message) } finally { setPending(false) }
  }
  return <main data-ui="shadcn" className={loginShell}>
    <Card className="w-full max-w-[440px] gap-0 rounded-2xl px-6 py-7 shadow-[0_18px_60px] shadow-primary/10 sm:p-10">
      <CardHeader className="gap-0 px-0">
        <div className="mb-10 flex items-center gap-2.5 text-[22px] font-bold text-primary"><Layers3 size={28} /> WiseChronicle</div>
        <span className="mb-3 text-[10px] font-bold tracking-[2px] text-muted-foreground">YOUR DATA, IN CONTEXT</span>
        <h1 className="my-3 text-2xl font-semibold tracking-tight sm:text-[27px]">기록을 함께 읽는 공간.</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">로그인하고 참여 중인 프로젝트를 이어가세요.</p>
      </CardHeader>
      <CardContent className="px-0">
        <form onSubmit={submit} className="my-6 grid gap-4">
          <Label className="grid gap-2 text-[13px]">사용자명<Input name="username" required autoComplete="username" autoFocus maxLength={64} disabled={pending} className="text-foreground" /></Label>
          <Label className="grid gap-2 text-[13px]">비밀번호<Input name="password" type="password" required autoComplete="current-password" disabled={pending} className="text-foreground" /></Label>
          {(error || initialError) && <Alert variant="destructive" className="border-destructive/20 bg-destructive-surface text-xs"><AlertDescription className="text-destructive">{error || initialError}</AlertDescription></Alert>}
          <Button disabled={pending} className="h-11 w-full"><LockKeyhole size={16} />{pending ? '확인 중…' : '로그인'}</Button>
        </form>
      </CardContent>
      <CardFooter className="px-0"><small className="text-xs text-muted-foreground">계정과 프로젝트 참여 권한은 관리자에게 요청하세요.</small></CardFooter>
    </Card>
  </main>
}
