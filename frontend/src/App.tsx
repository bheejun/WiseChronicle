import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowUpRight, Check, ChevronRight, Clock3, Database, FileText, GitBranch, Layers3, Plus, RefreshCw, Upload, X, Menu, AlertCircle, Link2 } from 'lucide-react'
import { api, command } from './api'
import MappingWorkbench from './MappingWorkbench'
import EntityWorkbench from './EntityWorkbench'
import { useAuth, usePermission, roleNames } from './Auth'
import AccessSettings from './AccessSettings'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { rowButton } from '@/lib/row-button'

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
const jobTones: Record<string, string> = { COMPLETED: 'bg-success-surface text-success', RUNNING: 'bg-info-surface text-info', FAILED: 'bg-destructive-surface text-destructive' }
const nodeTones: Record<string, string> = { POSTGRESQL: 'border-input bg-node-database-surface text-node-database', GIT: 'bg-node-vcs-surface text-node-vcs' }
const stamp = (date?: string) => date ? new Date(date).toLocaleString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '시각 미상'
function SourceIcon({ type, size = 18 }: { type: string; size?: number }) { return type === 'POSTGRESQL' ? <Database size={size} /> : type === 'GIT' ? <GitBranch size={size} /> : <FileText size={size} /> }

const focusRing = 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
const selectInBox = 'h-auto appearance-auto rounded-none border-0 px-3 py-2.5 text-[12px] text-sidebar-input-foreground shadow-none transition-none focus-visible:border-transparent dark:bg-transparent dark:hover:bg-transparent [&~svg]:hidden'
const sidebarOption = 'bg-sidebar-surface text-sidebar-input-foreground'
const navItem = "flex items-center gap-3 rounded-lg p-3.5 text-left text-[13px] text-sidebar-foreground transition-colors hover:bg-sidebar-surface hover:text-sidebar-foreground dark:hover:bg-sidebar-surface [&_svg:not([class*='size-'])]:size-[18px]"
const navItemActive = 'bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground dark:hover:bg-sidebar-accent'
const newSourceTile = "flex min-h-[220px] flex-col items-center justify-center gap-4.5 rounded-xl border border-dashed border-border-strong bg-muted text-center text-muted-foreground transition-colors hover:bg-muted hover:text-muted-foreground focus-visible:border-border-strong dark:hover:bg-muted [&_svg:not([class*='size-'])]:size-[24px]"
const panel = 'mb-6.5 overflow-hidden rounded-xl border bg-card'
const toolbar = 'flex min-h-[81px] items-center justify-between gap-4.5 border-b px-6.5 py-5.5 max-[1150px]:flex-wrap max-[700px]:p-5'
const sectionTitle = 'text-[14px] font-semibold tracking-[-0.2px]'
const caption = 'mt-1.5 inline-block text-[10px] text-muted-foreground'
const empty = 'flex min-h-[300px] flex-col items-center justify-center gap-4.5 px-5.5 py-18.5 text-center text-[12px] leading-[1.8] text-muted-foreground'
const pre = 'my-3 max-h-[320px] overflow-auto rounded-md border bg-muted p-3.5 font-mono text-[10px] leading-[1.7] wrap-anywhere whitespace-pre-wrap'
const detailHeading = 'mt-6.5 mb-3 text-[11px] font-bold text-secondary-foreground'
const field = 'flex flex-col gap-2.5 text-[11px] text-secondary-foreground *:data-[slot=native-select-wrapper]:w-full'
const formNote = 'rounded-md bg-muted p-3.5 text-[11px] leading-[1.9] text-muted-foreground'
const Dot = () => <span className="mr-2 inline-block size-[6px] rounded-full bg-icon" />
const KindBadge = ({ children }: { children: React.ReactNode }) =>
  <Badge variant="outline" className="rounded-sm px-1.5 text-[9px] font-normal text-muted-foreground">{children}</Badge>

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
  return <div className="flex min-h-screen">
    <aside className={cn('fixed inset-y-0 left-0 z-20 flex w-sidebar flex-col border-r border-sidebar-border bg-sidebar px-5.5 pt-8.5 pb-5 text-sidebar-foreground max-[1150px]:w-sidebar-compact max-[1150px]:px-4.5 max-[1150px]:py-7 max-[700px]:w-sidebar max-[700px]:-translate-x-full max-[700px]:shadow-[12px_0_40px] max-[700px]:shadow-black/13 max-[700px]:transition-transform max-[700px]:duration-200', mobileNav && 'max-[700px]:translate-x-0')}>
      <a className={cn('flex items-center gap-3 rounded-sm text-[18px] font-bold tracking-[-0.7px] text-sidebar-foreground max-[1150px]:text-[16px]', focusRing)} href="/" aria-label="WiseChronicle 홈"><span className="flex text-sidebar-primary"><Layers3 size={22} /></span><span>Wise<span className="font-normal">Chronicle</span><small className="mt-1.5 block text-[8px] font-medium tracking-[1.5px] text-sidebar-muted-foreground">DATA HISTORY WORKSPACE</small></span></a>
      <div className="mx-2.5 mt-13.5 mb-3.5 text-[10px] tracking-[1.7px] text-sidebar-label">WORKSPACE</div>
      <div className="flex items-center gap-2.5 rounded-lg border border-sidebar-border bg-sidebar-surface px-2.5 py-3 *:data-[slot=native-select-wrapper]:min-w-0 *:data-[slot=native-select-wrapper]:flex-1"><span className="grid h-[27px] min-w-[27px] place-items-center rounded-md bg-sidebar-avatar text-sidebar-primary-foreground">{current?.name.slice(0, 1) || 'W'}</span><NativeSelect aria-label="프로젝트 선택" className={selectInBox} value={project} onChange={e => setProject(e.target.value)}><NativeSelectOption className={sidebarOption} value="">프로젝트 선택</NativeSelectOption>{projects.data?.map(p => <NativeSelectOption className={sidebarOption} key={p.project_id} value={p.project_id}>{p.name}</NativeSelectOption>)}</NativeSelect></div>
      <Button variant="ghost" size={null} className={cn(rowButton, 'flex items-center gap-2 px-2.5 py-3.5 text-[11px] text-sidebar-muted-foreground hover:text-sidebar-muted-foreground')} onClick={() => setDialog('project')}><Plus size={14} /> 프로젝트 만들기</Button>
      <nav className="mt-8 grid gap-1.5">{([{ id: 'timeline', title: '이력 타임라인', icon: <Activity size={18} /> }, { id: 'sources', title: '데이터 원천', icon: <Database size={18} /> }, { id: 'mappings', title: '대상 매핑', icon: <Link2 size={18} /> }, { id: 'entities', title: '대상 타임라인 · 라벨', icon: <Layers3 size={18} /> }, { id: 'journal', title: '플랫폼 저널', icon: <Clock3 size={18} /> }] as const).map(item => <Button key={item.id} variant="ghost" size={null} className={cn(rowButton, navItem, tab === item.id && navItemActive)} onClick={() => { setTab(item.id); setMobileNav(false); setSelected(null) }}>{item.icon}{item.title}{item.id === 'sources' && <span className="ml-auto rounded-md bg-sidebar-surface px-1.5 py-0.5 text-[10px]">{sources.data?.length || 0}</span>}</Button>)}</nav>
      <div className="mx-2.5 mt-auto mb-8.5 pt-9 text-[11px] text-sidebar-foreground"><Dot />기록에서 맥락으로<p className="mt-3 text-[11px] leading-[1.9] text-sidebar-label">원본의 흔적을 연결하고<br />판단의 과정을 남깁니다.</p></div>
      <div className="flex items-center gap-2.5 border-t border-sidebar-border pt-5.5 text-[10px]"><span className="grid size-9 place-items-center rounded-full bg-sidebar-border text-[10px] font-semibold text-sidebar-foreground">WC</span><div>{user.displayName}<small className="mt-1.5 block text-sidebar-label">{roleNames[role] || '프로젝트를 선택하세요'}</small></div></div>
    </aside>
    <div className="ml-sidebar w-[calc(100%-var(--spacing-sidebar))] min-w-0 max-[1150px]:ml-sidebar-compact max-[1150px]:w-[calc(100%-var(--spacing-sidebar-compact))] max-[700px]:ml-0 max-[700px]:w-full">
      <header className="flex h-[65px] items-center gap-4 border-b bg-card px-11 text-[11px] text-muted-foreground max-[1150px]:px-6.5 max-[700px]:h-[57px] max-[700px]:gap-2.5 max-[700px]:px-5 max-[600px]:h-auto max-[600px]:min-h-[64px] max-[600px]:flex-wrap max-[600px]:py-3"><Button variant="ghost" size="icon-sm" className="hidden text-muted-foreground max-[700px]:inline-flex" aria-label="메뉴 열기" onClick={() => setMobileNav(!mobileNav)}><Menu className="size-5.5" /></Button><span>워크스페이스</span><ChevronRight size={14} /><strong className="font-medium text-secondary-foreground">{current?.name || '시작하기'}</strong><span className="ml-auto flex flex-wrap items-center gap-2.5 max-[600px]:gap-1"><span className="max-[600px]:hidden">{user.displayName}</span><Button variant="outline" onClick={() => setAccessOpen(true)}>계정·권한</Button><Button variant="ghost" size="sm" className="text-primary" onClick={() => void logout().catch(e => setNotice(e.message))}>로그아웃</Button></span></header>
      <main className="mx-auto max-w-[1600px] px-11 pt-10.5 pb-5 min-[1500px]:pt-13 max-[1150px]:px-6.5 max-[1150px]:py-7.5 max-[700px]:px-4.5 max-[700px]:py-7">
        <div><div className="mb-3.5 text-[9px] font-bold tracking-[2px] text-muted-foreground max-[700px]:text-[8px]">YOUR DATA, IN CONTEXT</div><div className="flex items-center justify-between gap-5.5 max-[1150px]:flex-col max-[1150px]:items-start max-[1150px]:gap-5"><div><h1 className="text-[27px] leading-[1.5] font-semibold tracking-[-1.3px] max-[700px]:text-[23px]">{tab === 'timeline' ? '흩어진 기록, 하나의 흐름.' : tab === 'sources' ? '데이터가 시작되는 곳.' : tab === 'mappings' ? '연결에는 근거가 필요합니다.' : tab === 'entities' ? '하나의 대상, 연결된 기록.' : '판단에도 이력이 있습니다.'}</h1><p className="mt-2.5 text-[12px] leading-[1.8] text-muted-foreground max-[700px]:text-[11px]">{tab === 'timeline' ? '여러 원천의 기록을 시간순으로 탐색하고 원본 근거를 확인하세요.' : tab === 'sources' ? '원천을 연결하고 보유한 이력을 가져오세요.' : tab === 'mappings' ? 'DB와 로그의 식별자를 연결하고 원본을 확인해 승인하세요.' : tab === 'entities' ? '승인된 연결로 이력을 모으고 근거를 남겨 라벨링하세요.' : '프로젝트 설정과 수집·연결·라벨 판단의 변경을 확인하세요.'}</p></div><div className="flex shrink-0 gap-2.5 max-[700px]:w-full max-[700px]:justify-end"><Button variant="outline" onClick={refresh}><RefreshCw />새로고침</Button><Button disabled={!!project && !admin} onClick={() => setDialog(project ? 'source' : 'project')}><Plus />{project ? '원천 연결' : '프로젝트 만들기'}</Button></div></div></div>
        {notice && <div className="mt-5 flex items-center justify-between gap-2.5 rounded-md border border-info/20 bg-info-surface px-4.5 py-3.5 text-[11px] leading-[1.7] text-info" role="status">{notice}<Button variant="ghost" size="icon-sm" onClick={() => setNotice('')} aria-label="알림 닫기"><X /></Button></div>}
        {error && <Alert variant="destructive" className="mt-5 border-destructive/20 bg-destructive-surface px-4.5 py-3.5"><AlertCircle /><AlertDescription className="text-[11px] leading-[1.7] text-destructive">{error.message}. 로컬 서비스가 실행 중인지 확인해 주세요.</AlertDescription></Alert>}
        <section className="my-7.5 grid grid-cols-4 gap-4.5 min-[1500px]:mt-9.5 max-[1150px]:gap-3 max-[700px]:my-6.5 max-[700px]:grid-cols-2" aria-label="수집 현황">
          <Stat title="연결된 원천" value={sources.data?.length || 0} description="서로 다른 데이터의 시작점" icon={<Database size={18} />} />
          <Stat title="구성된 이력" value={stats.data?.records || 0} description="원본 근거를 가진 시계열 기록" icon={<Activity size={18} />} />
          <Stat title="진행 중인 수집" value={running} description="대기 및 실행 중인 작업" icon={<RefreshCw size={18} />} />
          <Stat title="확인이 필요한 기록" value={stats.data?.quarantined || 0} description="파싱 또는 무결성 검사 실패" icon={<AlertCircle size={18} />} />
        </section>
        {!project && <section className="rounded-xl border bg-card px-5.5 py-17 text-center max-[700px]:py-13"><div className="mx-auto mb-7 grid size-[70px] place-items-center rounded-3xl bg-accent text-icon"><Layers3 size={32} /></div><h2 className="text-[19px] font-semibold tracking-[-0.5px]">첫 번째 데이터 흐름을 만들어보세요</h2><p className="mt-5 mb-7 text-[12px] leading-[2] text-muted-foreground">프로젝트를 만들고 DB, 로그 파일, Git 이력을 연결하면<br />이곳에 데이터의 타임라인이 구성됩니다.</p><Button onClick={() => setDialog('project')}>프로젝트 만들기 <ArrowUpRight /></Button></section>}
        {project && tab === 'timeline' && <section className={panel}>
          <div className={toolbar}><div><h2 className={sectionTitle}>이력 타임라인 <span className="ml-1.5 rounded-sm bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground">{events.length}</span></h2><span className={caption}>원천이 보고한 시각 · 시각 미상 기록은 관측 시각에 배치</span></div><div className="flex items-center gap-2.5 *:data-[slot=native-select-wrapper]:max-w-[180px] max-[700px]:w-full max-[700px]:justify-between max-[700px]:*:data-[slot=native-select-wrapper]:flex-1"><NativeSelect aria-label="원천 필터" className="bg-card text-[11px]" value={filter} onChange={e => setFilter(e.target.value)}><NativeSelectOption value="">모든 원천</NativeSelectOption>{sources.data?.map(s => <NativeSelectOption value={s.source_id} key={s.source_id}>{s.name}</NativeSelectOption>)}</NativeSelect><Button variant="outline" disabled={!admin} onClick={() => setDialog('upload')}><Upload />파일 가져오기</Button></div></div>
          <div className={cn('grid min-h-[380px]', selected && 'grid-cols-[minmax(0,1fr)_320px] max-[1150px]:grid-cols-1')}><div className="min-w-0 px-5 pt-4.5 pb-6.5 max-[700px]:p-3">
            {timeline.isLoading ? <div className={empty}>이력을 불러오고 있습니다…</div> : events.length === 0 ? <div className={empty}><Clock3 size={30} /><h3 className="text-[14px] font-medium text-secondary-foreground">아직 수집된 기록이 없습니다</h3><p className="text-[11px]">원천을 연결하고 파일을 올리거나 DB 수집을 시작하세요.</p><Button variant="ghost" size="sm" className="text-primary" onClick={() => setTab('sources')}>데이터 원천으로 이동 <ArrowUpRight /></Button></div> : events.map(event => <Button key={event.revision_id} variant="ghost" size={null} className={cn(rowButton, 'group/row flex min-h-[106px] w-full items-center rounded-lg px-2.5 py-5 text-left text-foreground transition-colors hover:bg-accent hover:text-foreground dark:hover:bg-accent max-[700px]:relative max-[700px]:min-h-[120px] max-[700px]:flex-wrap max-[700px]:items-start max-[700px]:py-4.5 max-[700px]:pr-1.5 max-[700px]:pl-11', selected?.revision_id === event.revision_id && 'bg-secondary hover:bg-secondary dark:hover:bg-secondary')} onClick={() => setSelected(event)}>
              <div className="w-[144px] shrink-0 self-start pt-1 text-[10px] leading-[1.7] text-muted-foreground min-[1500px]:w-[163px] max-[1150px]:w-[120px] max-[700px]:mb-2.5 max-[700px]:flex max-[700px]:w-full max-[700px]:items-baseline max-[700px]:gap-3">{stamp(event.time.at || event.time.from)}<small className="mt-1 block text-[8px] text-muted-foreground/75 max-[700px]:m-0 max-[700px]:text-[7px]">{event.time.shape === 'UNKNOWN' ? '시간 정보 없음' : event.time.basis}</small></div><div className="relative w-12 shrink-0 self-stretch after:absolute after:top-9 after:-bottom-9.5 after:left-4 after:w-px after:bg-border group-last/row:after:hidden max-[700px]:absolute max-[700px]:top-5.5 max-[700px]:bottom-0 max-[700px]:left-0 max-[700px]:w-8.5 max-[700px]:after:-bottom-5.5"><span className={cn('relative z-1 grid size-[29px] place-items-center rounded-full border border-input bg-muted text-icon', nodeTones[event.source.type])}><SourceIcon type={event.source.type} size={14} /></span></div><div className="min-w-0 flex-1 max-[700px]:basis-[calc(100%-2rem)]"><div className="flex flex-wrap items-center gap-3 text-[12px] font-semibold wrap-anywhere max-[1150px]:text-[11px] max-[700px]:gap-1.5">{event.event_type}<KindBadge>{kind[event.kind] || event.kind}</KindBadge></div><p className={cn('mt-2 max-w-[40vw] truncate text-[11px] text-muted-foreground max-[1150px]:max-w-[35vw] max-[700px]:max-w-[65vw]', selected && 'min-[1500px]:max-w-[22vw]')}>{String(event.payload.message || (event.payload.state as Record<string, unknown> | undefined)?.id || event.payload.reported_value || event.source.id)}</p><div className="mt-3 flex gap-2.5 text-[9px] text-muted-foreground/75"><span>{sources.data?.find(s => s.source_id === event.source.id)?.name || event.source.id}</span>{event.provenance.quality_flags.includes('TIME_UNKNOWN') && <span className="text-warning">시각 확인 필요</span>}</div></div><ChevronRight size={15} className="ml-3.5 size-[15px] shrink-0 text-muted-foreground/75 max-[700px]:mt-1" /></Button>)}
            {timeline.hasNextPage && <Button variant="outline" className="mt-4 w-full bg-muted text-xs text-muted-foreground" disabled={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>다음 기록 보기</Button>}
          </div>{selected && <Detail event={selected} evidence={evidence.data} close={() => setSelected(null)} />}</div>
          <div className="flex justify-between border-t bg-muted/40 px-6.5 py-3.5 text-[9px] text-muted-foreground max-[700px]:gap-3 max-[700px]:p-3.5 max-[700px]:text-[8px]"><span><Dot />원본 근거 보존</span><span className="max-[700px]:max-w-[55%] max-[700px]:text-right max-[700px]:leading-[1.7]">현재 조회는 고정된 수집 배치를 사용합니다.</span></div>
        </section>}
        {project && tab === 'sources' && <>
          <section className="mb-7.5 grid grid-cols-3 gap-5 max-[1150px]:grid-cols-2 max-[700px]:grid-cols-1">{sources.data?.map(source => <article className="rounded-xl border bg-card p-6.5" key={source.source_id}><div className="mb-5.5 flex items-center justify-between"><span className="grid size-12 place-items-center rounded-xl bg-secondary text-icon"><SourceIcon type={source.type} size={23} /></span><KindBadge>{label[source.type]}</KindBadge></div><h3 className="text-[15px] font-semibold">{source.name}</h3><p className="mt-1.5 text-[10px] text-muted-foreground/75">{source.source_id}</p><div className="my-6.5 text-[10px] text-muted-foreground">시간 기준 <strong className="ml-3.5 font-normal text-secondary-foreground">{String(source.config.timeField || source.config.updatedField || (source.type === 'GIT' ? 'committer time' : 'timestamp'))}</strong></div><div className="flex gap-2">{['POSTGRESQL', 'GIT'].includes(source.type) ? <><Button disabled={!admin || collect.isPending} onClick={() => collect.mutate({ id: source.source_id, mode: 'SNAPSHOT' })}>이력 수집 <ArrowUpRight /></Button>{source.type === 'POSTGRESQL' && <Button variant="outline" disabled={!admin || collect.isPending} onClick={() => collect.mutate({ id: source.source_id, mode: 'INCREMENTAL' })}>증분 수집</Button>}</> : <Button disabled={!admin} onClick={() => setDialog('upload')}><Upload />파일 가져오기</Button>}</div></article>)}<Button variant="ghost" size={null} disabled={!admin} className={cn(rowButton, newSourceTile)} onClick={() => setDialog('source')}><Plus size={24} /><strong className="text-[12px] text-secondary-foreground">새로운 원천 연결</strong><span className="text-[10px]">더 많은 기록으로 맥락을 넓히세요</span></Button></section>
          <section className={panel}><div className={toolbar}><h2 className={sectionTitle}>수집 작업</h2><span className={caption}>수집 완료 후 이력 생성이 이어집니다</span></div><div className="overflow-auto"><Table className="text-[11px] [&_td]:border-t [&_td]:px-6.5 [&_td]:py-5 [&_td]:whitespace-normal [&_td]:text-secondary-foreground [&_th]:h-auto [&_th]:bg-muted/40 [&_th]:px-6.5 [&_th]:py-4 [&_th]:font-normal [&_th]:text-muted-foreground [&_tr]:border-b-0 [&_tr:hover]:bg-transparent"><TableHeader><TableRow><TableHead>원천</TableHead><TableHead>유형</TableHead><TableHead>상태</TableHead><TableHead>수집한 기록</TableHead><TableHead>작업 ID</TableHead></TableRow></TableHeader><TableBody>{jobs.data?.map(job => <TableRow key={job.job_id}><TableCell><strong className="font-medium text-foreground">{job.source_id}</strong>{job.error && <small className="mt-2 block max-w-[300px] leading-[1.7] text-destructive">{job.error}</small>}</TableCell><TableCell>{label[job.source_type]}</TableCell><TableCell><Badge className={cn('gap-1.5 rounded-sm border-0 bg-neutral-surface px-2 py-1 text-[9px] font-normal text-neutral [&>svg]:size-[12px]', jobTones[job.status])}>{job.status === 'COMPLETED' && <Check size={12} />}{jobLabel[job.status]}</Badge></TableCell><TableCell>{job.accepted_count.toLocaleString()}</TableCell><TableCell><code>{job.job_id.slice(0, 8)}</code></TableCell></TableRow>)}</TableBody></Table>{!jobs.data?.length && <div className={cn(empty, 'min-h-[120px] p-8.5')}>아직 수집 작업이 없습니다.</div>}</div></section>
        </>}
        {project && tab === 'journal' && <section className={panel}><div className={toolbar}><h2 className={sectionTitle}>플랫폼 이벤트</h2><span className={caption}>서비스별 저널 · 표시 시각 순서</span></div><div>{journal.isLoading ? <div className={empty}>저널을 불러오는 중…</div> : journal.data?.map(event => <details key={event.record_id} className="border-b px-5.5"><summary className="flex cursor-pointer list-none items-center gap-3.5 py-5.5 text-[11px] max-[700px]:flex-wrap max-[700px]:gap-2.5"><span className="grid size-[30px] place-items-center rounded-full border text-icon-muted"><Clock3 size={16} /></span><strong className="font-medium">{event.event_type}</strong><span className="inline-block text-[9px] text-muted-foreground max-[700px]:text-[8px]">{event.source.id} · #{event.project_revision}</span><time className="ml-auto text-[10px] text-muted-foreground/75 max-[700px]:-mt-0.5 max-[700px]:w-full max-[700px]:pl-11">{stamp(event.recorded_at)}</time></summary><pre className={cn(pre, 'mb-5.5 max-h-[500px]')}>{JSON.stringify(event, null, 2)}</pre></details>)}{journal.data?.length === 0 && <div className={empty}>기록된 플랫폼 이벤트가 없습니다.</div>}</div></section>}
        {project && tab === 'mappings' && <MappingWorkbench key={project} project={project} sources={sources.data || []} openEntity={id => { setEntitySelection(id); setTab('entities') }} />}
        {project && tab === 'entities' && <EntityWorkbench key={project} project={project} sources={sources.data || []} initialEntity={entitySelection} />}
        <footer className="flex justify-between pt-5.5 pb-2.5 text-[10px] tracking-[0.2px] text-muted-foreground/75 max-[700px]:text-[9px]">WiseChronicle <span className="text-[9px] max-[700px]:text-[8px]">모든 해석은 근거에서 시작됩니다.</span></footer>
      </main>
    </div>
    {accessOpen && <AccessSettings project={project} close={() => setAccessOpen(false)} />}
    {dialog && <FormDialog type={dialog} base={base} sources={sources.data || []} close={() => setDialog(null)} done={(message, id) => { setNotice(message); setDialog(null); if (id) setProject(id); void client.invalidateQueries() }} />}
  </div>
}
function Stat({ title, value, description, icon }: { title: string; value: number; description: string; icon: React.ReactNode }) {
  return <article className="rounded-xl border bg-card p-5.5 max-[1150px]:px-3.5 max-[1150px]:py-4.5 max-[700px]:p-4.5"><div className="flex items-center justify-between gap-1.5 text-[11px] text-muted-foreground">{title}<span className="text-icon-muted">{icon}</span></div><strong className="mt-3.5 mb-2 block text-[30px] font-semibold tracking-[-1px] text-foreground max-[700px]:my-2.5 max-[700px]:text-[27px]">{value.toLocaleString()}<small className="ml-2 text-[11px] font-normal text-muted-foreground">개</small></strong><p className="text-[10px] text-muted-foreground/75 max-[1150px]:text-[9px] max-[1150px]:leading-[1.7]">{description}</p></article>
}
function Detail({ event, evidence, close }: { event: Event; evidence?: Record<string, unknown>; close: () => void }) {
  return <aside className="max-h-[800px] min-w-0 overflow-auto border-l bg-muted/40 p-5.5 max-[1150px]:border-t max-[1150px]:border-l-0 max-[700px]:max-h-none"><div className="mb-5.5 flex items-center justify-between"><strong className="text-[12px]">기록 상세</strong><Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="상세 닫기" onClick={close}><X className="size-5" /></Button></div><KindBadge>{kind[event.kind]}</KindBadge><h3 className="mt-3.5 mb-5.5 text-[14px] leading-[1.7] font-bold wrap-anywhere">{event.event_type}</h3><dl className="my-3 grid grid-cols-[1fr_1.2fr] gap-3 text-[10px] [&_dd]:break-all [&_dd]:text-secondary-foreground [&_dt]:text-muted-foreground/75"><dt>원천 시각</dt><dd>{stamp(event.time.at || event.time.from)}</dd><dt>시간 의미</dt><dd>{event.time.basis}</dd><dt>관측 시각</dt><dd>{stamp(event.observed_at)}</dd><dt>플랫폼 기록 시각</dt><dd>{stamp(event.recorded_at)}</dd></dl><h4 className={detailHeading}>관측한 내용</h4><pre className={pre}>{JSON.stringify(event.payload, null, 2)}</pre><h4 className={detailHeading}>데이터 품질</h4>{event.provenance.quality_flags.map(flag => <span key={flag} className="mb-2 block text-[9px] wrap-anywhere text-warning">{flag}</span>)}<h4 className={detailHeading}>원본 근거</h4><pre className={pre}>{evidence ? JSON.stringify(evidence, null, 2) : '원본을 확인하고 있습니다…'}</pre></aside>
}
function FormDialog({ type, base, sources, close, done }: { type: 'project' | 'source' | 'upload'; base: string; sources: Source[]; close: () => void; done: (message: string, id?: string) => void }) {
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
  return <Dialog open onOpenChange={open => { if (!open && !pending) close() }}>
    <DialogContent aria-modal="true" aria-describedby={undefined} showCloseButton={false}
      className="max-h-[90dvh] w-[490px] max-w-[calc(100%-24px)] gap-0 overflow-auto rounded-2xl bg-card p-7.5 shadow-[0_25px_90px] shadow-black/20 sm:max-w-[calc(100%-24px)] max-[700px]:max-h-[92dvh] max-[700px]:p-6.5">
      <div className="mb-5.5 flex items-center justify-between"><DialogTitle className="text-[17px] leading-[normal] tracking-[-0.2px]">{type === 'project' ? '프로젝트 만들기' : type === 'source' ? '데이터 원천 연결' : '파일 가져오기'}</DialogTitle><Button variant="ghost" size="icon-sm" className="text-muted-foreground" disabled={pending} aria-label="창 닫기" onClick={close}><X className="size-5.5" /></Button></div><form onSubmit={submit} className="grid gap-4.5">
        {type !== 'upload' && <><label className={field}>이름<Input name="name" required maxLength={120} autoFocus placeholder={type === 'project' ? '예: 결제 이력 분석' : '예: 결제 서비스 로그'} /></label><label className={field}>고유 ID<Input name="id" required pattern="[A-Za-z0-9][A-Za-z0-9._:-]{0,127}" placeholder={type === 'project' ? 'payment-analysis' : 'payment-logs'} /><small className="text-[10px] text-muted-foreground/75">영문·숫자·하이픈을 사용하세요.</small></label></>}
        {type === 'source' && <><label className={field}>원천 유형<NativeSelect className="bg-card" value={sourceType} onChange={e => setSourceType(e.target.value)}>{Object.entries(label).filter(([key]) => key !== 'PLATFORM').map(([key, text]) => <NativeSelectOption key={key} value={key}>{text}</NativeSelectOption>)}</NativeSelect></label>{sourceType === 'POSTGRESQL' && <label className={field}>테이블<Input name="table" defaultValue="orders" /><small className="text-[10px] text-muted-foreground/75">현재 서버에 설정된 읽기 전용 DB를 사용합니다.</small></label>}{sourceType === 'GIT' ? <p className={formNote}>서버에 설정된 Git 저장소의 커밋 이력을 가져옵니다.</p> : <div className="grid grid-cols-2 gap-4.5 max-[700px]:gap-3.5"><label className={field}>시간 필드<Input name="timeField" defaultValue="timestamp" /></label><label className={field}>기준 시간대<Input name="timezone" defaultValue="Asia/Seoul" /></label><label className={field}>대상 식별자 필드<Input name="idField" key={sourceType} defaultValue={sourceType === 'POSTGRESQL' ? 'id' : 'order_id'} /></label><label className={field}>식별자 이름공간<Input name="namespace" defaultValue="orders.id" /></label></div>}</>}
        {type === 'upload' && (fileSources.length ? <><label className={field}>원천<NativeSelect className="bg-card" name="source">{fileSources.map(s => <NativeSelectOption key={s.source_id} value={s.source_id}>{s.name} · {label[s.type]}</NativeSelectOption>)}</NativeSelect></label><label className={cn(field, 'items-center gap-4.5 rounded-lg border border-dashed border-border-strong bg-muted/40 px-4.5 py-7')}><Upload size={28} /><strong>이력 파일 선택</strong><span className="text-[10px] text-muted-foreground">JSONL · CSV · UTF-8 텍스트 / 최대 100 MB</span><Input type="file" name="file" required accept=".jsonl,.ndjson,.csv,.log,.txt" className="bg-card text-[10px] md:text-[10px] file:text-[10px]" /></label></> : <p className={formNote}>먼저 로그 파일 또는 CSV 원천을 연결해 주세요.</p>)}
        {error && <Alert variant="destructive" className="mt-5 border-destructive/20 bg-destructive-surface"><AlertDescription className="text-[11px] leading-[1.7] text-destructive">{error}</AlertDescription></Alert>}<div className="mt-3 flex justify-end gap-2.5 border-t pt-5.5"><Button type="button" variant="outline" onClick={close} disabled={pending}>취소</Button><Button disabled={pending || (type === 'upload' && !fileSources.length)}>{pending ? '처리 중…' : type === 'upload' ? '수집 시작' : '만들기'}</Button></div>
      </form>
    </DialogContent>
  </Dialog>
}
