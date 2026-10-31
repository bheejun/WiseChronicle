import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { api, command } from './api'
import { roleNames, useAuth, usePermission } from './Auth'

type Member = { user_id: string; username: string; display_name: string; role: string; version: number }
type Account = { user_id: string; username: string; display_name: string; administrator: boolean }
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
  return <div className="access-overlay"><section className="access-panel" role="dialog" aria-modal="true" aria-labelledby="access-title"><div className="detail-heading"><h2 id="access-title">계정과 프로젝트 권한</h2><button className="icon-button" onClick={close} aria-label="계정 설정 닫기"><X size={20} /></button></div><p>{user.displayName} · {user.username}</p>{(error || members.error || users.error) && <div className="error" role="alert">{error || members.error?.message || users.error?.message}</div>}{notice && <p className="notice" role="status">{notice}</p>}
    {admin && project && <section><h3>프로젝트 멤버</h3><p className="caption">관리자: 원천·멤버 관리 · 작업자: 연결 제안·라벨링 · 검수자: 작업과 연결 승인 · 조회자: 읽기</p><div className="member-list">{members.data?.map(m => <article key={m.user_id}><div><strong>{m.display_name}</strong><small>{m.username}</small></div><span>{roleNames[m.role]}</span></article>)}</div><form onSubmit={member}><label>사용자명<input name="username" list="known-users" required maxLength={64} disabled={pending} /></label><datalist id="known-users">{users.data?.map(u => <option value={u.username} key={u.user_id} />)}</datalist><label>역할<select name="role" disabled={pending}><option value="ANNOTATOR">작업자</option><option value="REVIEWER">검수자</option><option value="VIEWER">조회자</option><option value="ADMIN">관리자</option><option value="REMOVE">접근 해제</option></select></label><button className="primary" disabled={pending || members.isPending || !!members.error}>멤버 추가 / 권한 변경</button></form></section>}
    {user.administrator && <section><h3>사용자 만들기</h3><form onSubmit={create}><label>사용자명<input name="username" required minLength={3} maxLength={64} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}" autoComplete="off" disabled={pending} /></label><label>표시 이름<input name="displayName" required maxLength={80} disabled={pending} /></label><label>초기 비밀번호<input name="password" type="password" required minLength={12} autoComplete="new-password" disabled={pending} /></label><button className="secondary" disabled={pending}>사용자 만들기</button></form></section>}
    <section><h3>내 비밀번호 변경</h3><p className="caption">변경하면 다른 기기를 포함한 기존 로그인 세션이 종료됩니다.</p><form onSubmit={password}><label>현재 비밀번호<input type="password" name="currentPassword" required autoComplete="current-password" disabled={pending} /></label><label>새 비밀번호 · 12자 이상<input type="password" name="newPassword" minLength={12} required autoComplete="new-password" disabled={pending} /></label><label>새 비밀번호 확인<input type="password" name="confirmation" required autoComplete="new-password" disabled={pending} /></label><button className="secondary" disabled={pending}>비밀번호 변경</button></form></section></section></div>
}
