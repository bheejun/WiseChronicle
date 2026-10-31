import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowUpRight, Check, ChevronRight, Clock3, Database, FileText, GitBranch, Layers3, Plus, RefreshCw, Upload, X, Menu, AlertCircle, Link2 } from 'lucide-react'
import { api, command } from './api'
import MappingWorkbench from './MappingWorkbench'
import EntityWorkbench from './EntityWorkbench'
import { useAuth, usePermission, roleNames } from './Auth'
import AccessSettings from './AccessSettings'

type Project = { project_id: string; name: string; revision: number }
type Source = { source_id: string; name: string; type: string; config: Record<string, unknown> }
type Job = { job_id: string; source_id: string; source_type: string; status: string; accepted_count: number; error?: string }
type Event = {
  record_id: string; revision_id: string; event_type: string; origin: string; kind: string; recorded_at: string; observed_at: string
  time: { shape: string; at?: string; from?: string; to?: string; basis: string }
  source: { id: string; type: string }; payload: Record<string, unknown>
  provenance: { quality_flags: string[] }; project_revision?: number
}
type Page = { snapshot_id: string; items: Event[]; next_cursor: string }
type Tab = 'timeline' | 'sources' | 'journal' | 'mappings' | 'entities'
const label: Record<string, string> = { LOG_FILE: '로그 파일', CSV: 'CSV', POSTGRESQL: 'PostgreSQL', GIT: 'Git', PLATFORM: '플랫폼' }
const kind: Record<string, string> = { LOG_ENTRY: '로그', STATE_SNAPSHOT: '관측 상태', TIME_MARKER: '시각 정보', VCS_COMMIT: '커밋', PLATFORM_EVENT: '플랫폼 이벤트' }
const jobLabel: Record<string, string> = { PENDING: '대기', RUNNING: '수집 중', COMPLETED: '수집 완료', FAILED: '실패' }
const stamp = (date?: string) => date ? new Date(date).toLocaleString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '시각 미상'
function SourceIcon({ type, size = 18 }: { type: string; size?: number }) { return type === 'POSTGRESQL' ? <Database size={size} /> : type === 'GIT' ? <GitBranch size={size} /> : <FileText size={size} /> }

export default function App() {
  const client = useQueryClient()
  const [project, setProject] = useState('')
  const { user, logout } = useAuth()
  const { admin, role } = usePermission(project)
  const [accessOpen, setAccessOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('timeline')
  const [entitySelection, setEntitySelection] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<Event | null>(null)
  const [dialog, setDialog] = useState<'project' | 'source' | 'upload' | null>(null)
  const [mobileNav, setMobileNav] = useState(false)
  const [notice, setNotice] = useState('')
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api<Project[]>('/projects') })
  useEffect(() => { if (!project && projects.data?.length) setProject(projects.data[0].project_id) }, [project, projects.data])
  useEffect(() => { setFilter(''); setSelected(null); setEntitySelection('') }, [project])
  const base = `/projects/${project}`
  const sources = useQuery({ queryKey: ['sources', project], queryFn: () => api<Source[]>(base + '/sources'), enabled: !!project })
  const jobs = useQuery({ queryKey: ['jobs', project], queryFn: () => api<Job[]>(base + '/jobs'), enabled: !!project, refetchInterval: 4000 })
  const stats = useQuery({ queryKey: ['stats', project], queryFn: () => api<{ records: number; batches: number; quarantined: number }>(base + '/history-stats'), enabled: !!project, refetchInterval: 5000 })
  const timeline = useInfiniteQuery({
    queryKey: ['timeline', project, filter], enabled: !!project,
    initialPageParam: { snapshot: '', cursor: '' },
    queryFn: ({ pageParam }) => api<Page>(base + '/timeline?' + new URLSearchParams({ source: filter, snapshot: pageParam.snapshot, cursor: pageParam.cursor, limit: '100' })),
    getNextPageParam: page => page.next_cursor ? { snapshot: page.snapshot_id, cursor: page.next_cursor } : undefined,
  })
  const journal = useQuery({
    queryKey: ['journal', project], enabled: !!project && tab === 'journal', refetchInterval: 5000,
    queryFn: async () => {
      const [control, ingestion, mapping, annotation] = await Promise.all([api<Event[]>(base + '/platform-events'), api<Event[]>(base + '/collection-events'), api<Event[]>(base + '/mapping-events'), api<Event[]>(base + '/annotation-events')])
      return [...control, ...ingestion, ...mapping, ...annotation].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))
    },
  })
  const evidence = useQuery({
    queryKey: ['evidence', project, selected?.revision_id], enabled: !!selected && selected.origin !== 'PLATFORM',
    queryFn: () => api<Record<string, unknown>>(base + `/records/${selected!.revision_id}/evidence`),
  })
  const refresh = () => { void client.invalidateQueries(); setNotice('최신 수집 상태를 확인하고 있습니다.') }
  const collect = useMutation({
    mutationFn: ({ id, mode }: { id: string; mode: string }) => api<Job>(base + `/sources/${id}/collections`, command({ mode })),
    onSuccess: () => { setNotice('수집을 예약했습니다. 작업 목록에서 진행 상황을 확인하세요.'); void client.invalidateQueries({ queryKey: ['jobs', project] }) },
    onError: e => setNotice(e.message),
  })
  const current = projects.data?.find(p => p.project_id === project)
  const events = timeline.data?.pages.flatMap(page => page.items) || []
  const running = jobs.data?.filter(j => ['PENDING', 'RUNNING'].includes(j.status)).length || 0
  const error = projects.error || sources.error || stats.error || timeline.error
  return <div className="shell">
    <aside className={'sidebar ' + (mobileNav ? 'open' : '')}>
      <a className="brand" href="/" aria-label="WiseChronicle 홈"><span className="brand-icon"><Layers3 size={22} /></span><span>Wise<span className="brand-light">Chronicle</span><small>DATA HISTORY WORKSPACE</small></span></a>
      <div className="workspace-label">WORKSPACE</div>
      <div className="workspace-select"><span className="workspace-avatar">{current?.name.slice(0, 1) || 'W'}</span><select aria-label="프로젝트 선택" value={project} onChange={e => setProject(e.target.value)}><option value="">프로젝트 선택</option>{projects.data?.map(p => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}</select></div>
      <button className="new-project" onClick={() => setDialog('project')}><Plus size={14} /> 프로젝트 만들기</button>
      <nav>{([{ id: 'timeline', title: '이력 타임라인', icon: <Activity size={18} /> }, { id: 'sources', title: '데이터 원천', icon: <Database size={18} /> }, { id: 'mappings', title: '대상 매핑', icon: <Link2 size={18} /> }, { id: 'entities', title: '대상 타임라인 · 라벨', icon: <Layers3 size={18} /> }, { id: 'journal', title: '플랫폼 저널', icon: <Clock3 size={18} /> }] as const).map(item => <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => { setTab(item.id); setMobileNav(false); setSelected(null) }}>{item.icon}{item.title}{item.id === 'sources' && <span className="nav-count">{sources.data?.length || 0}</span>}</button>)}</nav>
      <div className="sidebar-note"><span className="tiny-dot" />기록에서 맥락으로<p>원본의 흔적을 연결하고<br />판단의 과정을 남깁니다.</p></div>
      <div className="sidebar-bottom"><span className="avatar">WC</span><div>{user.displayName}<small>{roleNames[role] || '프로젝트를 선택하세요'}</small></div></div>
    </aside>
    <div className="body">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label="메뉴 열기" onClick={() => setMobileNav(!mobileNav)}><Menu size={20} /></button><span>워크스페이스</span><ChevronRight size={14} /><strong>{current?.name || '시작하기'}</strong><span className="topbar-right"><span className="account-actions"><span className="account-name">{user.displayName}</span><button className="secondary" onClick={() => setAccessOpen(true)}>계정·권한</button><button className="text-button" onClick={() => void logout().catch(e => setNotice(e.message))}>로그아웃</button></span></span></header>
      <main>
        <div className="page-heading"><div className="eyebrow">YOUR DATA, IN CONTEXT</div><div className="heading-line"><div><h1>{tab === 'timeline' ? '흩어진 기록, 하나의 흐름.' : tab === 'sources' ? '데이터가 시작되는 곳.' : tab === 'mappings' ? '연결에는 근거가 필요합니다.' : tab === 'entities' ? '하나의 대상, 연결된 기록.' : '판단에도 이력이 있습니다.'}</h1><p>{tab === 'timeline' ? '여러 원천의 기록을 시간순으로 탐색하고 원본 근거를 확인하세요.' : tab === 'sources' ? '원천을 연결하고 보유한 이력을 가져오세요.' : tab === 'mappings' ? 'DB와 로그의 식별자를 연결하고 원본을 확인해 승인하세요.' : tab === 'entities' ? '승인된 연결로 이력을 모으고 근거를 남겨 라벨링하세요.' : '프로젝트 설정과 수집·연결·라벨 판단의 변경을 확인하세요.'}</p></div><div className="heading-actions"><button className="secondary" onClick={refresh}><RefreshCw size={15} />새로고침</button><button className="primary" disabled={!!project && !admin} onClick={() => setDialog(project ? 'source' : 'project')}><Plus size={16} />{project ? '원천 연결' : '프로젝트 만들기'}</button></div></div></div>
        {notice && <div className="notice" role="status">{notice}<button className="icon-button" onClick={() => setNotice('')} aria-label="알림 닫기"><X size={15} /></button></div>}
        {error && <div className="error" role="alert"><AlertCircle size={18} />{error.message}. 로컬 서비스가 실행 중인지 확인해 주세요.</div>}
        <section className="stats" aria-label="수집 현황">
          <Stat title="연결된 원천" value={sources.data?.length || 0} description="서로 다른 데이터의 시작점" icon={<Database size={18} />} />
          <Stat title="구성된 이력" value={stats.data?.records || 0} description="원본 근거를 가진 시계열 기록" icon={<Activity size={18} />} />
          <Stat title="진행 중인 수집" value={running} description="대기 및 실행 중인 작업" icon={<RefreshCw size={18} />} />
          <Stat title="확인이 필요한 기록" value={stats.data?.quarantined || 0} description="파싱 또는 무결성 검사 실패" icon={<AlertCircle size={18} />} />
        </section>
        {!project && <section className="onboarding"><div className="onboard-icon"><Layers3 size={32} /></div><h2>첫 번째 데이터 흐름을 만들어보세요</h2><p>프로젝트를 만들고 DB, 로그 파일, Git 이력을 연결하면<br />이곳에 데이터의 타임라인이 구성됩니다.</p><button className="primary" onClick={() => setDialog('project')}>프로젝트 만들기 <ArrowUpRight size={16} /></button></section>}
        {project && tab === 'timeline' && <section className="workbench">
          <div className="section-toolbar"><div><h2>이력 타임라인 <span className="count">{events.length}</span></h2><span className="caption">원천이 보고한 시각 · 시각 미상 기록은 관측 시각에 배치</span></div><div className="toolbar-actions"><select aria-label="원천 필터" value={filter} onChange={e => setFilter(e.target.value)}><option value="">모든 원천</option>{sources.data?.map(s => <option value={s.source_id} key={s.source_id}>{s.name}</option>)}</select><button className="secondary" disabled={!admin} onClick={() => setDialog('upload')}><Upload size={15} />파일 가져오기</button></div></div>
          <div className={'timeline-layout ' + (selected ? 'with-detail' : '')}><div className="event-list">
            {timeline.isLoading ? <div className="empty">이력을 불러오고 있습니다…</div> : events.length === 0 ? <div className="empty"><Clock3 size={30} /><h3>아직 수집된 기록이 없습니다</h3><p>원천을 연결하고 파일을 올리거나 DB 수집을 시작하세요.</p><button className="text-button" onClick={() => setTab('sources')}>데이터 원천으로 이동 <ArrowUpRight size={14} /></button></div> : events.map(event => <button key={event.revision_id} className={'event-row ' + (selected?.revision_id === event.revision_id ? 'selected' : '')} onClick={() => setSelected(event)}>
              <div className="event-time">{stamp(event.time.at || event.time.from)}<small>{event.time.shape === 'UNKNOWN' ? '시간 정보 없음' : event.time.basis}</small></div><div className="event-track"><span className={'event-node ' + event.source.type.toLowerCase()}><SourceIcon type={event.source.type} size={14} /></span></div><div className="event-content"><div className="event-title">{event.event_type}<span className="badge">{kind[event.kind] || event.kind}</span></div><p>{String(event.payload.message || (event.payload.state as Record<string, unknown> | undefined)?.id || event.payload.reported_value || event.source.id)}</p><div className="event-tags"><span>{sources.data?.find(s => s.source_id === event.source.id)?.name || event.source.id}</span>{event.provenance.quality_flags.includes('TIME_UNKNOWN') && <span className="warning-tag">시각 확인 필요</span>}</div></div><ChevronRight size={15} /></button>)}
            {timeline.hasNextPage && <button className="load-more" disabled={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>다음 기록 보기</button>}
          </div>{selected && <Detail event={selected} evidence={evidence.data} close={() => setSelected(null)} />}</div>
          <div className="section-footer"><span><span className="tiny-dot" />원본 근거 보존</span><span>현재 조회는 고정된 수집 배치를 사용합니다.</span></div>
        </section>}
        {project && tab === 'sources' && <>
          <section className="source-grid">{sources.data?.map(source => <article className="source-card" key={source.source_id}><div className="source-card-top"><span className="source-icon"><SourceIcon type={source.type} size={23} /></span><span className="badge">{label[source.type]}</span></div><h3>{source.name}</h3><p>{source.source_id}</p><div className="source-config">시간 기준 <strong>{String(source.config.timeField || source.config.updatedField || (source.type === 'GIT' ? 'committer time' : 'timestamp'))}</strong></div><div className="source-actions">{['POSTGRESQL', 'GIT'].includes(source.type) ? <><button className="primary" disabled={!admin || collect.isPending} onClick={() => collect.mutate({ id: source.source_id, mode: 'SNAPSHOT' })}>이력 수집 <ArrowUpRight size={14} /></button>{source.type === 'POSTGRESQL' && <button className="secondary" disabled={!admin || collect.isPending} onClick={() => collect.mutate({ id: source.source_id, mode: 'INCREMENTAL' })}>증분 수집</button>}</> : <button className="primary" disabled={!admin} onClick={() => setDialog('upload')}><Upload size={14} />파일 가져오기</button>}</div></article>)}<button disabled={!admin} className="add-source-card" onClick={() => setDialog('source')}><Plus size={24} /><strong>새로운 원천 연결</strong><span>더 많은 기록으로 맥락을 넓히세요</span></button></section>
          <section className="workbench"><div className="section-toolbar"><h2>수집 작업</h2><span className="caption">수집 완료 후 이력 생성이 이어집니다</span></div><div className="table-scroll"><table><thead><tr><th>원천</th><th>유형</th><th>상태</th><th>수집한 기록</th><th>작업 ID</th></tr></thead><tbody>{jobs.data?.map(job => <tr key={job.job_id}><td><strong>{job.source_id}</strong>{job.error && <small className="job-error">{job.error}</small>}</td><td>{label[job.source_type]}</td><td><span className={'status ' + job.status.toLowerCase()}>{job.status === 'COMPLETED' && <Check size={12} />}{jobLabel[job.status]}</span></td><td>{job.accepted_count.toLocaleString()}</td><td><code>{job.job_id.slice(0, 8)}</code></td></tr>)}</tbody></table>{!jobs.data?.length && <div className="empty compact">아직 수집 작업이 없습니다.</div>}</div></section>
        </>}
        {project && tab === 'journal' && <section className="workbench"><div className="section-toolbar"><h2>플랫폼 이벤트</h2><span className="caption">서비스별 저널 · 표시 시각 순서</span></div><div className="journal-list">{journal.isLoading ? <div className="empty">저널을 불러오는 중…</div> : journal.data?.map(event => <details key={event.record_id}><summary><span className="journal-mark"><Clock3 size={16} /></span><strong>{event.event_type}</strong><span className="caption">{event.source.id} · #{event.project_revision}</span><time>{stamp(event.recorded_at)}</time></summary><pre>{JSON.stringify(event, null, 2)}</pre></details>)}{journal.data?.length === 0 && <div className="empty">기록된 플랫폼 이벤트가 없습니다.</div>}</div></section>}
        {project && tab === 'mappings' && <MappingWorkbench key={project} project={project} sources={sources.data || []} openEntity={id => { setEntitySelection(id); setTab('entities') }} />}
        {project && tab === 'entities' && <EntityWorkbench key={project} project={project} sources={sources.data || []} initialEntity={entitySelection} />}
        <footer className="page-footer">WiseChronicle <span>모든 해석은 근거에서 시작됩니다.</span></footer>
      </main>
    </div>
    {accessOpen && <AccessSettings project={project} close={() => setAccessOpen(false)} />}
    {dialog && <Dialog type={dialog} base={base} sources={sources.data || []} close={() => setDialog(null)} done={(message, id) => { setNotice(message); setDialog(null); if (id) setProject(id); void client.invalidateQueries() }} />}
  </div>
}
function Stat({ title, value, description, icon }: { title: string; value: number; description: string; icon: React.ReactNode }) {
  return <article className="stat"><div className="stat-top">{title}<span>{icon}</span></div><strong>{value.toLocaleString()}<small>개</small></strong><p>{description}</p></article>
}
function Detail({ event, evidence, close }: { event: Event; evidence?: Record<string, unknown>; close: () => void }) {
  return <aside className="detail"><div className="detail-heading"><strong>기록 상세</strong><button className="icon-button" aria-label="상세 닫기" onClick={close}><X size={18} /></button></div><span className="badge">{kind[event.kind]}</span><h3>{event.event_type}</h3><dl><dt>원천 시각</dt><dd>{stamp(event.time.at || event.time.from)}</dd><dt>시간 의미</dt><dd>{event.time.basis}</dd><dt>관측 시각</dt><dd>{stamp(event.observed_at)}</dd><dt>플랫폼 기록 시각</dt><dd>{stamp(event.recorded_at)}</dd></dl><h4>관측한 내용</h4><pre>{JSON.stringify(event.payload, null, 2)}</pre><h4>데이터 품질</h4>{event.provenance.quality_flags.map(flag => <span key={flag} className="quality">{flag}</span>)}<h4>원본 근거</h4><pre>{evidence ? JSON.stringify(evidence, null, 2) : '원본을 확인하고 있습니다…'}</pre></aside>
}
function Dialog({ type, base, sources, close, done }: { type: 'project' | 'source' | 'upload'; base: string; sources: Source[]; close: () => void; done: (message: string, id?: string) => void }) {
  const [sourceType, setSourceType] = useState('LOG_FILE')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setPending(true)
    const form = new FormData(event.currentTarget)
    try {
      if (type === 'project') {
        const id = String(form.get('id'))
        await api('/projects', command({ projectId: id, name: form.get('name') })); done('프로젝트를 만들었습니다.', id)
      } else if (type === 'source') {
        const config: Record<string, unknown> = { timezone: form.get('timezone') || 'Asia/Seoul', timeField: form.get('timeField') || 'timestamp', idFields: { [String(form.get('idField') || 'order_id')]: String(form.get('namespace') || 'orders.id') } }
        if (sourceType === 'POSTGRESQL') Object.assign(config, { schema: 'public', table: form.get('table') || 'orders', primaryKey: 'id', createdField: 'created_at', updatedField: 'updated_at' })
        await api(base + '/sources', command({ sourceId: form.get('id'), name: form.get('name'), type: sourceType, config })); done('원천을 연결했습니다.')
      } else {
        const data = new FormData(); data.set('file', form.get('file')!)
        await api(base + `/sources/${form.get('source')}/uploads`, { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: data }); done('파일 수집을 예약했습니다.')
      }
    } catch (e) { setError((e as Error).message) } finally { setPending(false) }
  }
  const fileSources = sources.filter(s => ['LOG_FILE', 'CSV'].includes(s.type))
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !pending) close() }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div className="detail-heading"><h2 id="dialog-title">{type === 'project' ? '프로젝트 만들기' : type === 'source' ? '데이터 원천 연결' : '파일 가져오기'}</h2><button className="icon-button" disabled={pending} aria-label="창 닫기" onClick={close}><X size={20} /></button></div><form onSubmit={submit}>
    {type !== 'upload' && <><label>이름<input name="name" required maxLength={120} autoFocus placeholder={type === 'project' ? '예: 결제 이력 분석' : '예: 결제 서비스 로그'} /></label><label>고유 ID<input name="id" required pattern="[A-Za-z0-9][A-Za-z0-9._:-]{0,127}" placeholder={type === 'project' ? 'payment-analysis' : 'payment-logs'} /><small>영문·숫자·하이픈을 사용하세요.</small></label></>}
    {type === 'source' && <><label>원천 유형<select value={sourceType} onChange={e => setSourceType(e.target.value)}>{Object.entries(label).filter(([key]) => key !== 'PLATFORM').map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>{sourceType === 'POSTGRESQL' && <label>테이블<input name="table" defaultValue="orders" /><small>현재 서버에 설정된 읽기 전용 DB를 사용합니다.</small></label>}{sourceType === 'GIT' ? <p className="form-note">서버에 설정된 Git 저장소의 커밋 이력을 가져옵니다.</p> : <div className="form-grid"><label>시간 필드<input name="timeField" defaultValue="timestamp" /></label><label>기준 시간대<input name="timezone" defaultValue="Asia/Seoul" /></label><label>대상 식별자 필드<input name="idField" key={sourceType} defaultValue={sourceType === 'POSTGRESQL' ? 'id' : 'order_id'} /></label><label>식별자 이름공간<input name="namespace" defaultValue="orders.id" /></label></div>}</>}
    {type === 'upload' && (fileSources.length ? <><label>원천<select name="source">{fileSources.map(s => <option key={s.source_id} value={s.source_id}>{s.name} · {label[s.type]}</option>)}</select></label><label className="file-input"><Upload size={28} /><strong>이력 파일 선택</strong><span>JSONL · CSV · UTF-8 텍스트 / 최대 100 MB</span><input type="file" name="file" required accept=".jsonl,.ndjson,.csv,.log,.txt" /></label></> : <p className="form-note">먼저 로그 파일 또는 CSV 원천을 연결해 주세요.</p>)}
    {error && <div className="error" role="alert">{error}</div>}<div className="modal-actions"><button type="button" className="secondary" onClick={close} disabled={pending}>취소</button><button className="primary" disabled={pending || (type === 'upload' && !fileSources.length)}>{pending ? '처리 중…' : type === 'upload' ? '수집 시작' : '만들기'}</button></div>
  </form></section></div>
}
