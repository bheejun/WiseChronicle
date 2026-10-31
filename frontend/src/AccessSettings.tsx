import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { api, command } from './api'
import { roleNames, useAuth, usePermission } from './Auth'
import './ui.css'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

type Member = { user_id: string; username: string; display_name: string; role: string; version: number }
type Account = { user_id: string; username: string; display_name: string; administrator: boolean }
const fieldClass = 'grid gap-2 text-[13px] [&_[data-slot=native-select-wrapper]]:w-full'
const Section = ({ title, children }: { title: string; children: React.ReactNode }) =>
  <section className="grid gap-3 border-t py-6"><h3 className="text-sm font-semibold">{title}</h3>{children}</section>
const Caption = ({ children }: { children: string }) => <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>
export default function AccessSettings({ project, close }: { project: string; close: () => void }) {
  const { user, reload } = useAuth(), { admin } = usePermission(project), client = useQueryClient()
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [pending, setPending] = useState(false)
  const members = useQuery({ queryKey: ['members', project], enabled: !!project && admin, queryFn: () => api<Member[]>(`/projects/${encodeURIComponent(project)}/members`) })
  const users = useQuery({ queryKey: ['users'], enabled: user.administrator, queryFn: () => api<Account[]>('/admin/users') })
  async function run(action: () => Promise<unknown>, message: string) {
    setPending(true); setError(''); setNotice('')
    try { await action(); setNotice(message); await client.invalidateQueries({ queryKey: ['members', project] }); await client.invalidateQueries({ queryKey: ['users'] }); await reload() }
    catch (e) { setError((e as Error).message) } finally { setPending(false) }
  }
  async function member(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget), username = String(form.get('username')).toLowerCase(), existing = members.data?.find(m => m.username === username)
    await run(() => api(`/projects/${encodeURIComponent(project)}/members`, { ...command({ username, role: form.get('role') }), headers: { ...command({}).headers, 'If-Match': String(existing?.version || 0) } }), '프로젝트 권한을 변경했습니다.')
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget, form = new FormData(element)
    await run(async () => { await api('/admin/users', command({ username: form.get('username'), displayName: form.get('displayName'), password: form.get('password') })); element.reset() }, '사용자를 만들었습니다. 프로젝트 역할을 지정해 주세요.')
  }
  async function password(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget)
    if (form.get('newPassword') !== form.get('confirmation')) { setError('새 비밀번호가 일치하지 않습니다.'); return }
    await run(() => api('/auth/password', command({ currentPassword: form.get('currentPassword'), newPassword: form.get('newPassword') })), '비밀번호를 변경했습니다. 다시 로그인하세요.')
  }
  const failure = error || members.error?.message || users.error?.message
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent data-ui="shadcn" aria-modal="true" aria-describedby={undefined} showCloseButton={false}
      onInteractOutside={event => event.preventDefault()}
      className="top-0 right-0 left-auto h-full w-full max-w-[540px] translate-x-0 translate-y-0 content-start gap-0 overflow-y-auto rounded-none border-0 border-l p-5 font-sans text-foreground sm:max-w-[540px] sm:p-7">
      <div className="mb-5 flex items-center justify-between">
        <DialogTitle className="text-base">계정과 프로젝트 권한</DialogTitle>
        <DialogClose asChild><Button variant="ghost" size="icon-sm" aria-label="계정 설정 닫기"><X /></Button></DialogClose>
      </div>
      <p className="text-sm">{user.displayName} · {user.username}</p>
      {failure && <Alert variant="destructive" className="mt-4 border-destructive/20 bg-destructive-surface text-xs"><AlertDescription className="text-destructive">{failure}</AlertDescription></Alert>}
      {notice && <p role="status" className="mt-4 rounded-md border border-info/20 bg-info-surface px-4 py-3 text-xs text-info">{notice}</p>}
      {admin && project && <Section title="프로젝트 멤버">
        <Caption>관리자: 원천·멤버 관리 · 작업자: 연결 제안·라벨링 · 검수자: 작업과 연결 승인 · 조회자: 읽기</Caption>
        <div className="grid gap-2">{members.data?.map(m => <article key={m.user_id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5">
          <div><strong>{m.display_name}</strong><small className="mt-1 block text-xs text-muted-foreground">{m.username}</small></div>
          <span className="text-xs whitespace-nowrap">{roleNames[m.role]}</span></article>)}</div>
        <form onSubmit={member} className="my-2 grid gap-4">
          <Label className={fieldClass}>사용자명<Input name="username" list="known-users" required maxLength={64} disabled={pending} className="text-foreground" /></Label>
          <datalist id="known-users">{users.data?.map(u => <option value={u.username} key={u.user_id} />)}</datalist>
          <Label className={fieldClass}>역할<NativeSelect name="role" disabled={pending} className="text-foreground">
            <NativeSelectOption value="ANNOTATOR">작업자</NativeSelectOption><NativeSelectOption value="REVIEWER">검수자</NativeSelectOption><NativeSelectOption value="VIEWER">조회자</NativeSelectOption><NativeSelectOption value="ADMIN">관리자</NativeSelectOption><NativeSelectOption value="REMOVE">접근 해제</NativeSelectOption></NativeSelect></Label>
          <Button disabled={pending || members.isPending || !!members.error}>멤버 추가 / 권한 변경</Button>
        </form>
      </Section>}
      {user.administrator && <Section title="사용자 만들기">
        <form onSubmit={create} className="my-2 grid gap-4">
          <Label className={fieldClass}>사용자명<Input name="username" required minLength={3} maxLength={64} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}" autoComplete="off" disabled={pending} className="text-foreground" /></Label>
          <Label className={fieldClass}>표시 이름<Input name="displayName" required maxLength={80} disabled={pending} className="text-foreground" /></Label>
          <Label className={fieldClass}>초기 비밀번호<Input name="password" type="password" required minLength={12} autoComplete="new-password" disabled={pending} className="text-foreground" /></Label>
          <Button variant="outline" disabled={pending}>사용자 만들기</Button>
        </form>
      </Section>}
      <Section title="내 비밀번호 변경">
        <Caption>변경하면 다른 기기를 포함한 기존 로그인 세션이 종료됩니다.</Caption>
        <form onSubmit={password} className="my-2 grid gap-4">
          <Label className={fieldClass}>현재 비밀번호<Input type="password" name="currentPassword" required autoComplete="current-password" disabled={pending} className="text-foreground" /></Label>
          <Label className={fieldClass}>새 비밀번호 · 12자 이상<Input type="password" name="newPassword" minLength={12} required autoComplete="new-password" disabled={pending} className="text-foreground" /></Label>
          <Label className={fieldClass}>새 비밀번호 확인<Input type="password" name="confirmation" required autoComplete="new-password" disabled={pending} className="text-foreground" /></Label>
          <Button variant="outline" disabled={pending}>비밀번호 변경</Button>
        </form>
      </Section>
    </DialogContent>
  </Dialog>
}
