import { cloneElement, lazy, Suspense, useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowUpRight, Check, ChevronRight, Clock3, Database, FileText, GitBranch, Layers3, Plus, RefreshCw, Upload, X, AlertCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { api, command } from './api'
import { models, kindNames as kind } from './resource-model'
import type { HistoryRecord as Event, HistoryPage as Page, Source } from './resource-model'
import { Radio } from 'lucide-react'
import { PushDialog } from './PushDialog'
import { useAuth, usePermission } from './Auth'
import AppSidebar, { tabs } from './AppSidebar'
import type { Tab } from './AppSidebar'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from 'sonner'

// Workbenches and account settings load on first use, keeping them out of the initial bundle.
const MappingWorkbench = lazy(() => import('./MappingWorkbench'))
const Studio = lazy(() => import('./Studio'))
const EntityWorkbench = lazy(() => import('./EntityWorkbench'))
const AccessSettings = lazy(() => import('./AccessSettings'))
const loading = <Skeleton className="h-64 w-full rounded-xl" />

type Project = { project_id: string; name: string; revision: number }
type Job = { job_id: string; source_id: string; source_type: string; status: string; accepted_count: number; error?: string }
const headings: Record<Tab, { title: string; description: string }> = {
  timeline: { title: '흩어진 기록, 하나의 흐름.', description: '여러 원천의 기록을 시간순으로 탐색하고 원본 근거를 확인하세요.' },
  sources: { title: '데이터가 시작되는 곳.', description: '원천을 연결하고 보유한 이력을 가져오세요.' },
  explore: { title: '자원 탐색', description: '원천에서 연결 대상까지 흐름을 선택해 기록과 근거를 살펴보세요.' },
  objects: { title: '객체 관리', description: '업무에서 사용하는 유형과 객체를 등록하고 서로의 관계를 정의하세요.' },
  review: { title: '검수 · 데이터셋', description: '자원 탐색에서 제안한 객체 연결과 라벨을 확인하고 승인된 기록을 발행하세요.' },
  mappings: { title: '연결에는 근거가 필요합니다.', description: 'DB와 로그의 식별자를 연결하고 원본을 확인해 승인하세요.' },
  entities: { title: '하나의 대상, 연결된 기록.', description: '승인된 연결로 이력을 모으고 근거를 남겨 라벨링하세요.' },
  journal: { title: '판단에도 이력이 있습니다.', description: '프로젝트 설정과 수집·연결·라벨 판단의 변경을 확인하세요.' },
}
// SidebarProvider writes this cookie on every toggle; reading it back keeps the collapse state across reloads.
const sidebarOpen = () => !document.cookie.split('; ').includes('sidebar_state=false')
type SourceType = { label: string; icon: LucideIcon; tone: string }
const plainTone = 'bg-muted text-muted-foreground'
const sourceTypes: Record<string, SourceType> = {
  LOG_FILE: { label: '로그 파일', icon: FileText, tone: plainTone },
  CSV: { label: 'CSV', icon: FileText, tone: plainTone },
  API: { label: 'HTTP 이벤트', icon: Radio, tone: 'bg-info-surface text-info' },
  POSTGRESQL: { label: 'PostgreSQL', icon: Database, tone: 'bg-success-surface text-success' },
  GIT: { label: 'Git', icon: GitBranch, tone: 'bg-info-surface text-info' },
  PLATFORM: { label: '플랫폼', icon: FileText, tone: plainTone },
}
const sourceMeta = (type: string): SourceType => sourceTypes[type] ?? { label: type, icon: FileText, tone: plainTone }
// Tailwind's lg and md breakpoints: the record detail sits beside the list from lg, and below md its sheet rises from the bottom.
const wideQuery = window.matchMedia('(width >= 64rem)')
const phoneQuery = window.matchMedia('(width < 48rem)')
const useMedia = (query: MediaQueryList) => useSyncExternalStore(listener => {
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}, () => query.matches)
const jobStatuses: Record<string, { label: string; icon: LucideIcon; tone: string }> = {
  PENDING: { label: '대기', icon: Clock3, tone: 'bg-neutral-surface text-neutral' },
  RUNNING: { label: '수집 중', icon: RefreshCw, tone: 'bg-info-surface text-info' },
  COMPLETED: { label: '수집 완료', icon: Check, tone: 'bg-success-surface text-success' },
  FAILED: { label: '실패', icon: AlertCircle, tone: 'bg-destructive-surface text-destructive' },
}
const jobStatus = (status: string) => jobStatuses[status] ?? { label: status, icon: Clock3, tone: 'bg-neutral-surface text-neutral' }
const stamp = (date?: string) => date ? new Date(date).toLocaleString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '시각 미상'
const pre = 'max-h-80 overflow-auto rounded-md bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap'
const formNote = 'rounded-md bg-muted p-3 text-muted-foreground'
const dialogs = {
  project: { title: '프로젝트 만들기', description: '원천과 이력을 모아 볼 작업 공간을 만듭니다.' },
  source: { title: '데이터 원천 연결', description: '기록을 가져올 원천을 이 프로젝트에 연결합니다.' },
  upload: { title: '파일 가져오기', description: '파일 원천을 고르고 이력 파일을 올리면 수집을 예약합니다.' },
}

export default function App() {
  const client = useQueryClient()
  const [project, setProject] = useState('')
  const { logout } = useAuth()
  const { admin } = usePermission(project)
  const [accessOpen, setAccessOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('timeline')
  const [entitySelection, setEntitySelection] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<Event | null>(null)
  const [dialog, setDialog] = useState<'project' | 'source' | 'upload' | null>(null)
  const [actionError, setActionError] = useState('')
  const [push, setPush] = useState<Source>()
  const wide = useMedia(wideQuery)
  const phone = useMedia(phoneQuery)
  // Success and progress messages go to a toast; a failed action stays on the page until dismissed or replaced.
  const notify = (message: string, show = toast.success) => { setActionError(''); show(message) }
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
  const refresh = () => { void client.invalidateQueries(); notify('최신 수집 상태를 확인하고 있습니다.', toast.info) }
  const collect = useMutation({
    mutationFn: ({ id, mode }: { id: string; mode: string }) => api<Job>(base + `/sources/${id}/collections`, command({ mode })),
    onSuccess: () => { notify('수집을 예약했습니다. 작업 목록에서 진행 상황을 확인하세요.'); void client.invalidateQueries({ queryKey: ['jobs', project] }) },
    onError: e => setActionError(e.message),
  })
  const current = projects.data?.find(p => p.project_id === project)
  const events = timeline.data?.pages.flatMap(page => page.items) || []
  const running = jobs.data?.filter(j => ['PENDING', 'RUNNING'].includes(j.status)).length || 0
  const error = projects.error || sources.error || stats.error || timeline.error
  return <SidebarProvider defaultOpen={sidebarOpen()}>
    <AppSidebar projects={projects.data || []} project={project} selectProject={setProject} createProject={() => setDialog('project')}
      tab={tab} selectTab={id => { setTab(id); setSelected(null) }} sourceCount={sources.data?.length || 0}
      openAccess={() => setAccessOpen(true)} logout={() => void logout().catch(e => setActionError(e.message))} />
    <SidebarInset className="min-w-0">
      <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4">
        <SidebarTrigger className="-ml-1" aria-label="메뉴 열기" />
        <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
        <Breadcrumb aria-label="현재 위치" className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem className="hidden md:inline-flex">워크스페이스</BreadcrumbItem>
            <BreadcrumbSeparator className="hidden md:block" />
            {project ? <>
              <BreadcrumbItem className="min-w-0"><span className="truncate">{current?.name}</span></BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="min-w-0"><BreadcrumbPage className="truncate">{tabs.find(t => t.id === tab)!.title}</BreadcrumbPage></BreadcrumbItem>
            </> : <BreadcrumbItem><BreadcrumbPage>시작하기</BreadcrumbPage></BreadcrumbItem>}
          </BreadcrumbList>
        </Breadcrumb>
      </header>
      <div className="mx-auto flex w-full max-w-400 flex-col gap-6 p-4 md:p-6 lg:p-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">{headings[tab].title}</h1>
            <p className="text-muted-foreground">{headings[tab].description}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" onClick={refresh}><RefreshCw />새로고침</Button>
            <Button disabled={!!project && !admin} onClick={() => setDialog(project ? 'source' : 'project')}><Plus />{project ? '원천 연결' : '프로젝트 만들기'}</Button>
          </div>
        </div>
        {actionError && <Alert variant="destructive" className="pr-12">
          <AlertCircle />
          <AlertDescription>{actionError}</AlertDescription>
          <Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5" onClick={() => setActionError('')} aria-label="알림 닫기"><X /></Button>
        </Alert>}
        {error && <Alert variant="destructive"><AlertCircle /><AlertDescription>{error.message}. 로컬 서비스가 실행 중인지 확인해 주세요.</AlertDescription></Alert>}
        {!['explore','objects','review'].includes(tab) && <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="수집 현황">
          <Stat title="연결된 원천" value={sources.data?.length || 0} description="서로 다른 데이터의 시작점" icon={<Database />} />
          <Stat title="구성된 이력" value={stats.data?.records || 0} description="원본 근거를 가진 시계열 기록" icon={<Activity />} />
          <Stat title="진행 중인 수집" value={running} description="대기 및 실행 중인 작업" icon={<RefreshCw />} />
          <Stat title="확인이 필요한 기록" value={stats.data?.quarantined || 0} description="파싱 또는 무결성 검사 실패" icon={<AlertCircle />} warn />
        </section>}
        {project && (tab === 'explore' || tab === 'objects' || tab === 'review') && <Suspense fallback={loading}>
          <Studio key={project} project={project} tab={tab} navigate={setTab} sources={sources.data ?? []} total={stats.data?.records ?? 0}
            openEntity={id => { setEntitySelection(id); setTab('entities') }} />
        </Suspense>}
        {!project && !projects.isLoading && <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon"><Layers3 /></EmptyMedia>
            <EmptyTitle role="heading" aria-level={2}>첫 번째 데이터 흐름을 만들어보세요</EmptyTitle>
            <EmptyDescription>프로젝트를 만들고 DB, 로그 파일, Git 이력을 연결하면 이곳에 데이터의 타임라인이 구성됩니다.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent><Button onClick={() => setDialog('project')}>프로젝트 만들기 <ArrowUpRight /></Button></EmptyContent>
        </Empty>}
        {project && tab === 'timeline' && <Card className="gap-0 py-0">
          <SectionHeader title={<>이력 타임라인 <Badge variant="secondary" className="tabular-nums">{events.length}</Badge></>} description="원천이 보고한 시각 · 시각 미상 기록은 관측 시각에 배치"
            actions={<div className="flex w-full items-center gap-2 *:data-[slot=native-select-wrapper]:flex-1 sm:w-auto sm:*:data-[slot=native-select-wrapper]:w-44 sm:*:data-[slot=native-select-wrapper]:flex-none">
              <NativeSelect aria-label="원천 필터" value={filter} onChange={e => setFilter(e.target.value)}><NativeSelectOption value="">모든 원천</NativeSelectOption>{sources.data?.map(s => <NativeSelectOption value={s.source_id} key={s.source_id}>{s.name}</NativeSelectOption>)}</NativeSelect>
              <Button variant="outline" disabled={!admin} onClick={() => setDialog('upload')}><Upload />파일 가져오기</Button>
            </div>} />
          <div className="flex">
            <div className="min-w-0 flex-1">
              {timeline.isLoading ? <ListSkeleton label="이력을 불러오고 있습니다…" /> : events.length === 0 ? <Empty className="min-h-80">
                <EmptyHeader>
                  <EmptyMedia variant="icon"><Clock3 /></EmptyMedia>
                  <EmptyTitle role="heading" aria-level={3}>아직 수집된 기록이 없습니다</EmptyTitle>
                  <EmptyDescription>원천을 연결하고 파일을 올리거나 DB 수집을 시작하세요.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent><Button variant="outline" size="sm" onClick={() => setTab('sources')}>데이터 원천으로 이동 <ArrowUpRight /></Button></EmptyContent>
              </Empty> : <ul className="divide-y">{events.map(event => <li key={event.revision_id}>
                <EventRow event={event} sourceName={sources.data?.find(s => s.source_id === event.source.id)?.name || event.source.id} active={selected?.revision_id === event.revision_id} select={() => setSelected(event)} />
              </li>)}</ul>}
              {timeline.hasNextPage && <div className="border-t p-4"><Button variant="outline" className="w-full" disabled={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>다음 기록 보기</Button></div>}
            </div>
            {selected && wide && <aside className="sticky top-14 flex max-h-[calc(100dvh-3.5rem)] w-80 shrink-0 flex-col self-start border-l bg-muted/30 xl:w-96">
              <Detail event={selected} evidence={evidence.data} close={() => setSelected(null)} Title="h3" />
            </aside>}
          </div>
          <div className="flex flex-col gap-1 rounded-b-xl border-t bg-muted/30 px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:justify-between md:px-6">
            <span className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-success" />원본 근거 보존</span>
            <span>현재 조회는 고정된 수집 배치를 사용합니다.</span>
          </div>
        </Card>}
        {project && tab === 'timeline' && selected && !wide && <Sheet open onOpenChange={open => { if (!open) setSelected(null) }}>
          <SheetContent side={phone ? 'bottom' : 'right'} showCloseButton={false} aria-describedby={undefined} className={cn('gap-0', phone ? 'max-h-[85dvh] rounded-t-xl' : 'w-full sm:max-w-md')}>
            <Detail event={selected} evidence={evidence.data} close={() => setSelected(null)} Title={SheetTitle} />
          </SheetContent>
        </Sheet>}
        {project && tab === 'sources' && <>
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {sources.isLoading && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-52 rounded-xl" />)}
            {sources.data?.map(source => <Card key={source.source_id} className="gap-4">
              <CardHeader>
                <div className="flex min-w-0 items-center gap-3">
                  <SourceMark type={source.type} className="size-10 rounded-lg [&_svg]:size-5" />
                  <div className="min-w-0 space-y-1.5">
                    <CardTitle role="heading" aria-level={3} className="truncate">{source.name}</CardTitle>
                    <CardDescription className="truncate font-mono text-xs">{source.source_id}</CardDescription>
                  </div>
                </div>
                <CardAction><Badge variant="outline" className="font-normal text-muted-foreground">{sourceMeta(source.type).label}</Badge></CardAction>
              </CardHeader>
              <CardContent className="grid gap-2">
                <p className="text-xs text-muted-foreground">{source.type === 'API' && (source.config.format === 'CDC' ? '변경 이벤트 · CDC · ' : '일반 이벤트 · ')}{models[source.type]?.unit} · {models[source.type]?.time}</p>
                <details><summary className="cursor-pointer font-medium">수집 모델 보기</summary>
                  <div className="mt-2 grid gap-2 text-xs text-muted-foreground">
                    <p>{models[source.type]?.description}</p><p>식별 기준 · {models[source.type]?.key}</p>
                    <p className="wrap-anywhere">{models[source.type]?.fields.join(' · ')}</p>
                    <pre className={pre}>{JSON.stringify(source.config, null, 2)}</pre>
                  </div></details>
              </CardContent>
              <CardFooter className="mt-auto gap-2">{['POSTGRESQL', 'GIT'].includes(source.type) ? <>
                <Button size="sm" disabled={!admin || collect.isPending} onClick={() => collect.mutate({ id: source.source_id, mode: 'SNAPSHOT' })}>이력 수집 <ArrowUpRight /></Button>
                {source.type === 'POSTGRESQL' && <Button size="sm" variant="outline" disabled={!admin || collect.isPending} onClick={() => collect.mutate({ id: source.source_id, mode: 'INCREMENTAL' })}>증분 수집</Button>}
              </> : source.type === 'API' ? <Button size="sm" disabled={!admin} onClick={() => setPush(source)}><Radio />이벤트 보내기</Button> :
                <Button size="sm" disabled={!admin} onClick={() => setDialog('upload')}><Upload />파일 가져오기</Button>}</CardFooter>
            </Card>)}
            <Button variant="outline" disabled={!admin} onClick={() => setDialog('source')}
              className="h-auto min-h-52 flex-col gap-2 rounded-xl border-dashed bg-transparent p-6 whitespace-normal text-muted-foreground shadow-none hover:bg-muted/50 dark:bg-transparent dark:hover:bg-muted/50">
              <span className="flex size-10 items-center justify-center rounded-full bg-muted"><Plus /></span>
              <span className="text-foreground">새로운 원천 연결</span>
              <span className="text-xs font-normal">더 많은 기록으로 맥락을 넓히세요</span>
            </Button>
          </section>
          <Card className="gap-0 overflow-hidden py-0">
            <SectionHeader title="수집 작업" description="수집 완료 후 이력 생성이 이어집니다" />
            {jobs.data?.length ? <Table>
              <TableHeader className="bg-muted/50"><TableRow className="hover:bg-transparent">
                <TableHead className="pl-4 md:pl-6">원천</TableHead><TableHead>유형</TableHead><TableHead>상태</TableHead><TableHead className="text-right">수집한 기록</TableHead><TableHead className="pr-4 md:pr-6">작업 ID</TableHead>
              </TableRow></TableHeader>
              <TableBody>{jobs.data.map(job => {
                const status = jobStatus(job.status)
                return <TableRow key={job.job_id}>
                  <TableCell className="pl-4 md:pl-6"><span className="font-medium">{job.source_id}</span>{job.error && <span className="mt-1 block max-w-xs text-xs whitespace-normal text-destructive">{job.error}</span>}</TableCell>
                  <TableCell>{sourceMeta(job.source_type).label}</TableCell>
                  <TableCell><Badge className={cn('border-transparent font-normal', status.tone)}><status.icon />{status.label}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">{job.accepted_count.toLocaleString()}</TableCell>
                  <TableCell className="pr-4 md:pr-6"><code className="font-mono text-xs text-muted-foreground">{job.job_id.slice(0, 8)}</code></TableCell>
                </TableRow>
              })}</TableBody>
            </Table> : <p className="px-4 py-10 text-center text-muted-foreground">아직 수집 작업이 없습니다.</p>}
          </Card>
        </>}
        {project && tab === 'journal' && <Card className="gap-0 overflow-hidden py-0">
          <SectionHeader title="플랫폼 이벤트" description="서비스별 저널 · 표시 시각 순서" />
          {journal.isLoading ? <ListSkeleton label="저널을 불러오는 중…" /> : journal.data?.length === 0 ? <p className="px-4 py-10 text-center text-muted-foreground">기록된 플랫폼 이벤트가 없습니다.</p> : <div className="divide-y">{journal.data?.map(event => <details key={event.record_id} className="group">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 md:px-6 [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
              <span className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground sm:flex"><Clock3 className="size-4" /></span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-medium">{event.event_type}</span>
                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground"><span>{event.source.id} · #{event.project_revision}</span><time className="tabular-nums sm:hidden">{stamp(event.recorded_at)}</time></span>
              </span>
              <time className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:block">{stamp(event.recorded_at)}</time>
            </summary>
            <div className="px-4 pb-4 md:px-6"><pre className={cn(pre, 'max-h-125')}>{JSON.stringify(event, null, 2)}</pre></div>
          </details>)}</div>}
        </Card>}
        {project && tab === 'mappings' && <Suspense fallback={loading}><MappingWorkbench key={project} project={project} sources={sources.data || []} openEntity={id => { setEntitySelection(id); setTab('entities') }} /></Suspense>}
        {project && tab === 'entities' && <Suspense fallback={loading}><EntityWorkbench key={project} project={project} sources={sources.data || []} initialEntity={entitySelection} /></Suspense>}
        <footer className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t pt-4 text-xs text-muted-foreground"><span>WiseChronicle</span><span>모든 해석은 근거에서 시작됩니다.</span></footer>
      </div>
    </SidebarInset>
    {accessOpen && <Suspense fallback={null}><AccessSettings project={project} close={() => setAccessOpen(false)} /></Suspense>}
    {push && <PushDialog base={base} source={push} close={() => setPush(undefined)} />}
    {dialog && <FormDialog type={dialog} base={base} sources={sources.data || []} close={() => setDialog(null)} done={(message, id) => { notify(message); setDialog(null); if (id) setProject(id); void client.invalidateQueries() }} />}
  </SidebarProvider>
}
// `warn` tints the icon once the count is above zero, so records that need attention stand out from plain totals.
function Stat({ title, value, description, icon, warn }: { title: string; value: number; description: string; icon: React.ReactNode; warn?: boolean }) {
  return <Card className="@container/card gap-4 py-4 md:py-6">
    <CardHeader className="px-4 md:px-6">
      <CardDescription>{title}</CardDescription>
      <CardTitle className="text-2xl font-semibold tabular-nums @3xs/card:text-3xl">{value.toLocaleString()}<span className="ml-1 text-sm font-normal text-muted-foreground">개</span></CardTitle>
      <CardAction className={cn('flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4', warn && value > 0 && 'bg-warning-surface text-warning')}>{icon}</CardAction>
    </CardHeader>
    <CardFooter className="px-4 text-xs text-muted-foreground md:px-6 @3xs/card:text-sm">{description}</CardFooter>
  </Card>
}
function SectionHeader({ title, description, actions }: { title: React.ReactNode; description: string; actions?: React.ReactNode }) {
  return <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between md:px-6">
    <div className="min-w-0 space-y-1.5">
      <h2 className="flex items-center gap-2 leading-none font-semibold">{title}</h2>
      <p className="text-muted-foreground">{description}</p>
    </div>
    {actions}
  </div>
}
function SourceMark({ type, className }: { type: string; className?: string }) {
  const { icon: Icon, tone } = sourceMeta(type)
  return <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full [&_svg]:size-4', tone, className)}><Icon /></span>
}
function ListSkeleton({ label }: { label: string }) {
  return <div role="status" className="divide-y">
    <span className="sr-only">{label}</span>
    {Array.from({ length: 6 }, (_, i) => <div key={i} className="flex items-start gap-3 px-4 py-3 md:px-6">
      <Skeleton className="hidden h-4 w-36 sm:block" />
      <Skeleton className="size-8 rounded-full" />
      <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /></div>
    </div>)}
  </div>
}
function EventRow({ event, sourceName, active, select }: { event: Event; sourceName: string; active: boolean; select: () => void }) {
  const at = stamp(event.time.at || event.time.from)
  const basis = event.time.shape === 'UNKNOWN' ? '시간 정보 없음' : event.time.basis
  const summary = String(event.payload.message || (event.payload.state as Record<string, unknown> | undefined)?.id || event.payload.reported_value || event.source.id)
  return <Button variant="ghost" aria-current={active || undefined} onClick={select}
    className={cn('h-auto w-full items-start justify-start gap-3 rounded-none px-4 py-3 text-left font-normal whitespace-normal md:px-6', active && 'bg-accent dark:bg-accent dark:hover:bg-accent')}>
    <span className="hidden w-36 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums sm:block">{at}<span className="block">{basis}</span></span>
    <SourceMark type={event.source.type} />
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2"><span className="font-medium wrap-anywhere">{event.event_type}</span><Badge variant="outline" className="font-normal text-muted-foreground">{kind[event.kind] || event.kind}</Badge></span>
      <span className="truncate text-muted-foreground">{summary}</span>
      <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <span className="tabular-nums sm:hidden">{at} · {basis}</span>
        <span>{sourceName}</span>
        {event.provenance.quality_flags.includes('TIME_UNKNOWN') && <span className="text-warning">시각 확인 필요</span>}
      </span>
    </span>
    <ChevronRight className="mt-2 text-muted-foreground" />
  </Button>
}
// Title is SheetTitle inside the Sheet, so the dialog gets its accessible name, and a plain heading in the inline panel.
function Detail({ event, evidence, close, Title }: { event: Event; evidence?: Record<string, unknown>; close: () => void; Title: React.ElementType }) {
  const times = [['원천 시각', stamp(event.time.at || event.time.from)], ['시간 의미', event.time.basis], ['관측 시각', stamp(event.observed_at)], ['플랫폼 기록 시각', stamp(event.recorded_at)]]
  return <>
    <div className="flex items-center justify-between gap-2 border-b py-2 pr-2 pl-4">
      <Title className="font-semibold">기록 상세</Title>
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="상세 닫기" onClick={close}><X /></Button>
    </div>
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
      <div className="space-y-2">
        <Badge variant="outline" className="font-normal text-muted-foreground">{kind[event.kind]}</Badge>
        <p className="text-base font-semibold wrap-anywhere">{event.event_type}</p>
      </div>
      <dl className="space-y-2">{times.map(([term, value]) => <div key={term} className="flex justify-between gap-4">
        <dt className="shrink-0 text-muted-foreground">{term}</dt><dd className="text-right tabular-nums wrap-anywhere">{value}</dd>
      </div>)}</dl>
      <section className="space-y-2"><h4 className="font-medium">관측한 내용</h4><pre className={pre}>{JSON.stringify(event.payload, null, 2)}</pre></section>
      <section className="space-y-2">
        <h4 className="font-medium">데이터 품질</h4>
        {event.provenance.quality_flags.length
          ? <div className="flex flex-wrap gap-1.5">{event.provenance.quality_flags.map(flag => <Badge key={flag} className="border-transparent bg-warning-surface whitespace-normal text-warning wrap-anywhere">{flag}</Badge>)}</div>
          : <p className="text-muted-foreground">없음</p>}
      </section>
      <section className="space-y-2"><h4 className="font-medium">원본 근거</h4><pre className={pre}>{evidence ? JSON.stringify(evidence, null, 2) : '원본을 확인하고 있습니다…'}</pre></section>
    </div>
  </>
}
function FormDialog({ type, base, sources, close, done }: { type: keyof typeof dialogs; base: string; sources: Source[]; close: () => void; done: (message: string, id?: string) => void }) {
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
        if (sourceType === 'POSTGRESQL') Object.assign(config, { schema: form.get('schema'), table: form.get('table'), primaryKey: form.get('primaryKey'), createdField: form.get('createdField'), updatedField: form.get('updatedField') })
        if (sourceType === 'API') config.format = form.get('format')
        if (sourceType === 'GIT') config.idFields = { commit: 'git.commit' }
        await api(base + '/sources', command({ sourceId: form.get('id'), name: form.get('name'), type: sourceType, config })); done('원천을 연결했습니다.')
      } else {
        const data = new FormData(); data.set('file', form.get('file')!)
        await api(base + `/sources/${form.get('source')}/uploads`, { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: data }); done('파일 수집을 예약했습니다.')
      }
    } catch (e) { setError((e as Error).message) } finally { setPending(false) }
  }
  const fileSources = sources.filter(s => ['LOG_FILE', 'CSV'].includes(s.type))
  return <Dialog open onOpenChange={open => { if (!open && !pending) close() }}>
    <DialogContent aria-modal="true" showCloseButton={false} className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader className="pr-8">
        <DialogTitle>{dialogs[type].title}</DialogTitle>
        <DialogDescription>{dialogs[type].description}</DialogDescription>
      </DialogHeader>
      <Button variant="ghost" size="icon-sm" className="absolute top-3 right-3 text-muted-foreground" disabled={pending} aria-label="창 닫기" onClick={close}><X /></Button>
      <form onSubmit={submit} className="grid gap-4">
        {type !== 'upload' && <>
          <Field label="이름"><Input name="name" required maxLength={120} autoFocus placeholder={type === 'project' ? '예: 결제 이력 분석' : '예: 결제 서비스 로그'} /></Field>
          <Field label="고유 ID" help="영문·숫자·하이픈을 사용하세요."><Input name="id" required pattern="[A-Za-z0-9][A-Za-z0-9._:-]{0,127}" placeholder={type === 'project' ? 'payment-analysis' : 'payment-logs'} /></Field>
        </>}
        {type === 'source' && <>
          <Field label="원천 유형"><NativeSelect value={sourceType} onChange={e => setSourceType(e.target.value)}>{Object.entries(sourceTypes).filter(([key]) => key !== 'PLATFORM').map(([key, { label: text }]) => <NativeSelectOption key={key} value={key}>{text}</NativeSelectOption>)}</NativeSelect></Field>
          <p className={formNote}>{models[sourceType].description}</p>
          {sourceType === 'API' && <Field label="이벤트 형식"><NativeSelect name="format"><NativeSelectOption value="EVENT">일반 이벤트 · JSON / JSONL</NativeSelectOption><NativeSelectOption value="CDC">변경 이벤트 · CDC</NativeSelectOption></NativeSelect></Field>}
          {sourceType === 'POSTGRESQL' && <div className="grid gap-4 sm:grid-cols-2">
            {Object.entries({schema: ['스키마','public'],table: ['테이블','orders'],primaryKey:['기본키','id'],createdField:['생성 시각 열','created_at'],updatedField:['변경 시각 열','updated_at']}).map(([key,[name,value]]) =>
              <Field key={key} label={name}><Input required name={key} defaultValue={value} pattern="[A-Za-z_][A-Za-z0-9_]{0,62}" /></Field>)}
          </div>}
          {sourceType === 'GIT' ? <p className={formNote}>서버에 설정된 Git 저장소의 커밋 이력을 가져옵니다.</p> : <div className="grid gap-4 sm:grid-cols-2">
            {sourceType !== 'POSTGRESQL' && <Field label="시간 필드"><Input name="timeField" defaultValue="timestamp" /></Field>}
            <Field label="기준 시간대"><Input name="timezone" defaultValue="Asia/Seoul" /></Field>
            <Field label="대상 식별자 필드"><Input name="idField" key={sourceType} defaultValue={sourceType === 'POSTGRESQL' ? 'id' : 'order_id'} /></Field>
            <Field label="식별자 이름공간"><Input name="namespace" defaultValue="orders.id" /></Field>
          </div>}
        </>}
        {type === 'upload' && (fileSources.length ? <>
          <Field label="원천"><NativeSelect name="source">{fileSources.map(s => <NativeSelectOption key={s.source_id} value={s.source_id}>{s.name} · {sourceMeta(s.type).label}</NativeSelectOption>)}</NativeSelect></Field>
          <Label className="cursor-pointer flex-col gap-2 rounded-lg border border-dashed p-6 text-center leading-normal font-normal transition-colors hover:bg-muted/50">
            <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><Upload className="size-5" /></span>
            <span className="font-medium">이력 파일 선택</span>
            <span className="text-xs text-muted-foreground">JSONL · CSV · UTF-8 텍스트 / 최대 100 MB</span>
            <Input type="file" name="file" required accept=".jsonl,.ndjson,.csv,.log,.txt" className="mt-2" />
          </Label>
        </> : <p className={formNote}>먼저 로그 파일 또는 CSV 원천을 연결해 주세요.</p>)}
        {error && <Alert variant="destructive"><AlertCircle /><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter className="pt-2">
          <Button type="button" variant="outline" onClick={close} disabled={pending}>취소</Button>
          <Button disabled={pending || (type === 'upload' && !fileSources.length)}>{pending ? '처리 중…' : type === 'upload' ? '수집 시작' : '만들기'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
// Labels the single control passed as children and ties the helper text to it with aria-describedby.
function Field({ label, help, children }: { label: string; help?: string; children: React.ReactElement<{ id?: string; 'aria-describedby'?: string }> }) {
  const id = useId()
  return <div className="grid gap-2 *:data-[slot=native-select-wrapper]:w-full">
    <Label htmlFor={id}>{label}</Label>
    {cloneElement(children, { id, 'aria-describedby': help ? `${id}-help` : undefined })}
    {help && <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>}
  </div>
}
