import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { api, command } from './api'
import { roleNames, useAuth, usePermission } from './Auth'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

type Member = { user_id: string; username: string; display_name: string; role: string; version: number }
type Account = { user_id: string; username: string; display_name: string; administrator: boolean }
const roleBadge: Record<string, 'default' | 'secondary' | 'outline'> = { ADMIN: 'default', REMOVED: 'outline' }
const roleGuide = [['관리자', '원천·멤버 관리'], ['작업자', '연결 제안·라벨링'], ['검수자', '작업과 연결 승인'], ['조회자', '읽기']]
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0].toUpperCase()).join('')
const Help = ({ id, children }: { id: string; children: ReactNode }) => <p id={id} className="text-xs text-muted-foreground">{children}</p>
const Field = ({ id, label, children }: { id: string; label: string; children: ReactNode }) =>
  <div className="grid gap-2 *:data-[slot=native-select-wrapper]:w-full"><Label htmlFor={id}>{label}</Label>{children}</div>
export default function AccessSettings({ project, close }: { project: string; close: () => void }) {
  const { user, reload } = useAuth(), { admin } = usePermission(project), client = useQueryClient()
  const [error, setError] = useState(''), [pending, setPending] = useState(false)
  const members = useQuery({ queryKey: ['members', project], enabled: !!project && admin, queryFn: () => api<Member[]>(`/projects/${encodeURIComponent(project)}/members`) })
  const users = useQuery({ queryKey: ['users'], enabled: user.administrator, queryFn: () => api<Account[]>('/admin/users') })
  async function run(action: () => Promise<unknown>, message: string) {
    setPending(true); setError('')
    try { await action(); toast.success(message); await client.invalidateQueries({ queryKey: ['members', project] }); await client.invalidateQueries({ queryKey: ['users'] }); await reload() }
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
  const tabs = [
    { value: 'members', label: '프로젝트 멤버', shown: admin && !!project, panel: <div className="grid gap-6">
      <ul className="divide-y rounded-lg border empty:hidden">
        {members.isPending
          ? [0, 1, 2].map(row => <li key={row} className="flex items-center gap-3 px-3 py-2.5"><Skeleton className="size-8 rounded-full" /><div className="grid flex-1 gap-1.5"><Skeleton className="h-4 w-24" /><Skeleton className="h-3 w-16" /></div></li>)
          : members.data?.map(m => <li key={m.user_id} className="flex items-center gap-3 px-3 py-2.5">
            <Avatar aria-hidden><AvatarFallback>{initials(m.display_name)}</AvatarFallback></Avatar>
            <div className="grid min-w-0 flex-1 gap-0.5"><span className="truncate text-sm font-medium">{m.display_name}</span><span className="truncate text-xs text-muted-foreground">{m.username}</span></div>
            <Badge variant={roleBadge[m.role] ?? 'secondary'}>{roleNames[m.role]}</Badge>
          </li>)}
      </ul>
      <form onSubmit={member} className="grid gap-4">
        <Field id="member-username" label="사용자명"><Input id="member-username" name="username" list="known-users" required maxLength={64} disabled={pending} /></Field>
        <datalist id="known-users">{users.data?.map(u => <option value={u.username} key={u.user_id} />)}</datalist>
        <Field id="member-role" label="역할">
          <NativeSelect id="member-role" name="role" disabled={pending} aria-describedby="member-role-help">
            <NativeSelectOption value="ANNOTATOR">작업자</NativeSelectOption><NativeSelectOption value="REVIEWER">검수자</NativeSelectOption><NativeSelectOption value="VIEWER">조회자</NativeSelectOption><NativeSelectOption value="ADMIN">관리자</NativeSelectOption><NativeSelectOption value="REMOVE">접근 해제</NativeSelectOption>
          </NativeSelect>
          <ul id="member-role-help" className="grid gap-1 text-xs text-muted-foreground">
            {roleGuide.map(([role, scope]) => <li key={role}><span className="font-medium text-foreground">{role}</span> {scope}</li>)}
          </ul>
        </Field>
        <Button type="submit" className="w-full" disabled={pending || members.isPending || !!members.error}>멤버 추가 / 권한 변경</Button>
      </form>
    </div> },
    { value: 'create', label: '사용자 만들기', shown: user.administrator, panel: <form onSubmit={create} className="grid gap-4">
      <Field id="create-username" label="사용자명">
        <Input id="create-username" name="username" required minLength={3} maxLength={64} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}" autoComplete="off" disabled={pending} aria-describedby="create-username-help" />
        <Help id="create-username-help">영문이나 숫자로 시작하는 3~64자입니다. 영문, 숫자, 마침표(.), 밑줄(_), 하이픈(-)을 쓸 수 있습니다.</Help>
      </Field>
      <Field id="create-display-name" label="표시 이름"><Input id="create-display-name" name="displayName" required maxLength={80} disabled={pending} /></Field>
      <Field id="create-password" label="초기 비밀번호">
        <Input id="create-password" name="password" type="password" required minLength={12} autoComplete="new-password" disabled={pending} aria-describedby="create-password-help" />
        <Help id="create-password-help">12자 이상 입력하세요.</Help>
      </Field>
      <Button type="submit" className="w-full" disabled={pending}>사용자 만들기</Button>
    </form> },
    { value: 'password', label: '내 비밀번호', shown: true, panel: <form onSubmit={password} className="grid gap-4">
      <p className="text-sm text-muted-foreground">변경하면 다른 기기를 포함한 기존 로그인 세션이 종료됩니다.</p>
      <Field id="current-password" label="현재 비밀번호"><Input id="current-password" type="password" name="currentPassword" required autoComplete="current-password" disabled={pending} /></Field>
      <Field id="new-password" label="새 비밀번호">
        <Input id="new-password" type="password" name="newPassword" minLength={12} required autoComplete="new-password" disabled={pending} aria-describedby="new-password-help" />
        <Help id="new-password-help">12자 이상 입력하세요.</Help>
      </Field>
      <Field id="confirm-password" label="새 비밀번호 확인"><Input id="confirm-password" type="password" name="confirmation" required autoComplete="new-password" disabled={pending} /></Field>
      <Button type="submit" className="w-full" disabled={pending}>비밀번호 변경</Button>
    </form> },
  ].filter(tab => tab.shown)
  return <Sheet open onOpenChange={open => { if (!open) close() }}>
    <SheetContent side="right" aria-modal="true" showCloseButton={false} onInteractOutside={event => event.preventDefault()} className="w-full gap-0 sm:max-w-lg">
      <SheetClose asChild><Button variant="ghost" size="icon-sm" aria-label="계정 설정 닫기" className="absolute top-3 right-3"><X /></Button></SheetClose>
      <SheetHeader className="pr-12">
        <SheetTitle>계정과 프로젝트 권한</SheetTitle>
        <SheetDescription>{user.displayName} · {user.username}</SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-4 pb-6">
        {failure && <Alert variant="destructive"><CircleAlert /><AlertDescription>{failure}</AlertDescription></Alert>}
        <Tabs defaultValue={tabs[0].value} onValueChange={() => setError('')} className="gap-4">
          <TabsList className="w-full">{tabs.map(tab => <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>)}</TabsList>
          {tabs.map(tab => <TabsContent key={tab.value} value={tab.value}>{tab.panel}</TabsContent>)}
        </Tabs>
      </div>
    </SheetContent>
  </Sheet>
}
