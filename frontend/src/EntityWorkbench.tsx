import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, Database, FileText, History, Inbox, Link2, ListFilter, Plus, RefreshCw, Tags, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { api, command } from './api'
import { useAuth, usePermission } from './Auth'
import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-mobile'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label as FieldLabel } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'

type Source = { source_id: string; name: string; type: string }
type Entity = { entity_id: string; approved_links: number; identifier: { sourceId: string; namespace: string; value: string } }
type Label = { label_id: string; name: string; description: string; sequence: number }
type RecordData = {
  revision_id: string; record_id: string; event_type: string; kind: string; observed_at: string
  source: { id: string; type: string }; payload: Record<string, unknown>
  time: { shape: string; basis: string; at?: string; from?: string; to?: string }
  provenance: { quality_flags: string[] }
}
type Scope = { sourceId: string; namespace: string; value: string; role: string }
type Timeline = { items: RecordData[]; snapshot_id: string; next_cursor: string; mapping_version: string; active: boolean
  mappings: { mapping_id: string; version: number }[]; scopes: Scope[] }
type Annotation = { created_by: string; annotation_id: string; entity_id: string; label_id: string; label_name: string; status: string; version: number; reason: string
  basis_current: boolean; basis: { mapping_version: string; mappings: { mapping_id: string; version: number }[]; scopes: Scope[]; snapshot_id: string }
  records: { revision_id: string; record_id: string; checksum: string; source_id: string }[]; created_at: string }
type Page<T> = { items: T[]; next_after: number }
type AnnotationPage = Page<Annotation> & { mapping_version: string }
type Audit = { record_id: string; recorded_at: string; event_type: string; actor: { id: string; display_name?: string }; aggregate: { version: number }; payload: Annotation }
const stamp = (v?: string) => v ? new Date(v).toLocaleString('ko-KR', { hour12: false }) : '시각 미상'
const kinds: Record<string,string> = { STATE_SNAPSHOT: 'DB 관측 상태', TIME_MARKER: 'DB 시각 주장', LOG_ENTRY: '로그' }
const timeBasis: Record<string,string> = { OBSERVATION: '수집 당시 관측', SOURCE_CREATED: '원천 생성 시각', SOURCE_UPDATED: '원천 수정 시각', OCCURRED: '원천 발생 시각' }
function useCommand() {
  const last = useRef<{ signature: string; key: string } | null>(null)
  return (path: string, body: unknown, version?: number) => {
    const signature = JSON.stringify({ path, body, version })
    if (last.current?.signature !== signature) last.current = { signature, key: crypto.randomUUID() }
    const init = command(body)
    return { ...init, headers: { ...init.headers, 'Idempotency-Key': last.current.key, ...(version ? { 'If-Match': String(version) } : {}) } }
  }
}

// Tailwind's lg breakpoint: the record detail is a side panel at this width and a sheet below it.
const wideQuery = window.matchMedia('(min-width: 64rem)')
const subscribeWide = (onChange: () => void) => { wideQuery.addEventListener('change', onChange); return () => wideQuery.removeEventListener('change', onChange) }
const useWide = () => useSyncExternalStore(subscribeWide, () => wideQuery.matches)

const ErrorAlert = ({ message }: { message: string }) =>
  <Alert variant="destructive"><CircleAlert /><AlertDescription>{message}</AlertDescription></Alert>
const Caveat = ({ children }: { children: string }) =>
  <Alert className="border-warning/30 bg-warning-surface text-warning"><TriangleAlert /><AlertDescription className="text-warning">{children}</AlertDescription></Alert>
const EmptyState = ({ icon, title, children }: { icon: React.ReactNode; title: string; children?: string }) =>
  <Empty className="p-8 md:p-10"><EmptyHeader><EmptyMedia variant="icon">{icon}</EmptyMedia><EmptyTitle className="text-base">{title}</EmptyTitle>{children && <EmptyDescription>{children}</EmptyDescription>}</EmptyHeader></Empty>
const SkeletonRows = ({ label }: { label: string }) =>
  <div role="status" className="grid gap-5 px-6 py-5"><span className="sr-only">{label}</span>
    {[0, 1, 2].map(i => <div key={i} className="flex gap-3"><Skeleton className="size-4" /><div className="grid flex-1 gap-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /></div></div>)}</div>
const StatusBadge = ({ active }: { active: boolean }) =>
  <Badge variant="secondary" className={cn(active && 'bg-success-surface text-success')}>{active ? '적용 중' : '철회'}</Badge>
const LabelChip = ({ review, children }: { review?: boolean; children: React.ReactNode }) =>
  <Badge variant="secondary" className={cn('max-w-full font-normal whitespace-normal wrap-anywhere', review && 'bg-warning-surface text-warning')}>{children}</Badge>
const CodeBlock = ({ children }: { children: string }) =>
  <ScrollArea className="rounded-md border bg-muted *:data-[slot=scroll-area-viewport]:max-h-80"><pre className="p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{children}</pre></ScrollArea>
const json = (value: unknown) => JSON.stringify(value, null, 2)
const Disclosure = ({ summary, value }: { summary: string; value: unknown }) =>
  <details className="w-full"><summary className="cursor-pointer py-1 text-xs text-muted-foreground hover:text-foreground">{summary}</summary><div className="pt-2"><CodeBlock>{json(value)}</CodeBlock></div></details>
const Field = ({ id, label, help, className, children }: { id: string; label: string; help?: string; className?: string; children: React.ReactNode }) =>
  <div className={cn('grid min-w-0 content-start gap-2 *:data-[slot=native-select-wrapper]:w-full', className)}><FieldLabel htmlFor={id}>{label}</FieldLabel>{children}{help && <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>}</div>

export default function EntityWorkbench({ project, sources, initialEntity = '' }: { project: string; sources: Source[]; initialEntity?: string }) {
  const [entity, setEntity] = useState(initialEntity)
  const pickerId = useId()
  const base = `/projects/${encodeURIComponent(project)}`
  const list = useInfiniteQuery({ queryKey: ['entities', project], initialPageParam: '', refetchInterval: 10000,
    queryFn: ({ pageParam }) => api<{ items: Entity[]; next_after: string }>(base + '/entities?' + new URLSearchParams({ after: pageParam })),
    getNextPageParam: page => page.next_after || undefined })
  const entities = list.data?.pages.flatMap(p => p.items) || []
  useEffect(() => { if (!entity && entities.length) setEntity(entities[0].entity_id) }, [entities, entity])
  useEffect(() => { if (initialEntity) setEntity(initialEntity) }, [initialEntity])
  const current = entities.find(e => e.entity_id === entity)
  return <div className="grid gap-4">
    <Card className="@container gap-4 py-5">
      <div className="flex flex-col gap-4 px-5 @2xl:flex-row @2xl:items-end @2xl:justify-between">
        <div className="grid gap-1.5">
          <CardTitle><h2 className="flex items-center gap-2 text-base"><Link2 className="size-4" /> 대상 선택</h2></CardTitle>
          <CardDescription>승인된 연결 또는 라벨 판단 이력이 있는 대상입니다.</CardDescription>
        </div>
        <div className="flex flex-col gap-2 @md:flex-row @md:items-end @2xl:w-xl">
          <Field id={pickerId} label="대상 식별자" className="flex-1">
            <NativeSelect id={pickerId} aria-label="대상 식별자" value={entity} onChange={e => setEntity(e.target.value)}><NativeSelectOption value="">대상을 선택하세요</NativeSelectOption>
              {entity && !current && <NativeSelectOption value={entity}>{entity}</NativeSelectOption>}
              {entities.map(e => <NativeSelectOption key={e.entity_id} value={e.entity_id}>{e.identifier.value} · {e.identifier.sourceId} · {e.identifier.namespace} ({e.approved_links}개 연결)</NativeSelectOption>)}</NativeSelect>
          </Field>
          {list.hasNextPage && <Button variant="outline" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>대상 더 불러오기</Button>}
        </div>
      </div>
      {list.error && <div className="px-5"><ErrorAlert message={list.error.message} /></div>}
      {!list.isLoading && !list.error && !entities.length && !entity && <EmptyState icon={<Link2 />} title="아직 대상이 없습니다">대상 매핑에서 DB와 로그의 연결을 먼저 승인하세요.</EmptyState>}
    </Card>
    {entity && <EntityTimeline key={entity} project={project} entity={entity} sources={sources} title={current?.identifier.value || entity} />}
  </div>
}

function RecordDetail({ detail, evidence }: { detail: RecordData; evidence: { data?: { raw: Record<string, unknown>; checksum: string }; error: Error | null } }) {
  return <div className="grid min-w-0 gap-4">
    <div className="grid justify-items-start gap-2"><Badge variant="outline" className="font-normal text-muted-foreground">{kinds[detail.kind] || detail.kind}</Badge><h4 className="text-base font-semibold wrap-anywhere">{detail.event_type}</h4></div>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [&_dd]:wrap-anywhere [&_dd]:tabular-nums [&_dt]:text-muted-foreground"><dt>원천 시각</dt><dd>{stamp(detail.time.at || detail.time.from)}{detail.time.to && ` ~ ${stamp(detail.time.to)}`}</dd><dt>시간 의미</dt><dd>{timeBasis[detail.time.basis] || detail.time.basis}</dd><dt>관측 시각</dt><dd>{stamp(detail.observed_at)}</dd></dl>
    {detail.kind !== 'LOG_ENTRY' && <Caveat>DB의 현재 관측 상태와 원천이 기록한 시각입니다. 그 과거 시점의 전체 상태를 복원한 기록은 아닙니다.</Caveat>}
    {!!detail.provenance.quality_flags.length && <div className="flex flex-wrap gap-1.5">{detail.provenance.quality_flags.map(f => <Badge key={f} variant="secondary" className="max-w-full bg-warning-surface font-mono font-normal whitespace-normal text-warning wrap-anywhere">{f}</Badge>)}</div>}
    <section className="grid gap-2"><h5 className="text-sm font-medium">관측한 내용</h5><CodeBlock>{json(detail.payload)}</CodeBlock></section>
    <section className="grid gap-2"><h5 className="text-sm font-medium">원본</h5>
      {evidence.error ? <ErrorAlert message={evidence.error.message} /> : <CodeBlock>{evidence.data ? json(evidence.data.raw) : '원본을 확인하고 있습니다…'}</CodeBlock>}</section>
    <div className="grid gap-1 font-mono text-xs text-muted-foreground wrap-anywhere">{evidence.data?.checksum && <code>{evidence.data.checksum}</code>}<code>기록 버전: {detail.revision_id}</code></div>
  </div>
}

function EntityTimeline({ project, entity, sources, title }: { project: string; entity: string; sources: Source[]; title: string }) {
  const base = `/projects/${encodeURIComponent(project)}`, endpoint = base + `/entities/${entity}`
  const { user } = useAuth()
  const { write, review } = usePermission(project)
  const client = useQueryClient(), send = useCommand()
  const formId = useId(), wide = useWide(), mobile = useIsMobile()
  const [generation, setGeneration] = useState(0)
  const [chosen, setChosen] = useState<string[]>([])
  const [selectionBasis, setSelectionBasis] = useState<{ snapshotId: string; mappingVersion: string }>()
  const [detail, setDetail] = useState<RecordData>()
  const [labelId, setLabelId] = useState(''), [reason, setReason] = useState('')
  const [creatingLabel, setCreatingLabel] = useState(false)
  const [createdLabel, setCreatedLabel] = useState<Label>()
  const [sourceFilter, setSourceFilter] = useState('')
  const [withdraw, setWithdraw] = useState<Annotation>()
  const [withdrawReason, setWithdrawReason] = useState('')
  const [auditId, setAuditId] = useState('')
  const timeline = useInfiniteQuery({ queryKey: ['entity-timeline', project, entity, generation], initialPageParam: { snapshot: '', cursor: '', mappingVersion: '' },
    retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, staleTime: Infinity,
    queryFn: ({ pageParam }) => api<Timeline>(endpoint + '/timeline?' + new URLSearchParams(pageParam)),
    getNextPageParam: page => page.next_cursor ? { snapshot: page.snapshot_id, cursor: page.next_cursor, mappingVersion: page.mapping_version } : undefined })
  const labels = useInfiniteQuery({ queryKey: ['labels', project], initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Page<Label>>(base + `/labels?after=${pageParam}`), getNextPageParam: p => p.next_after || undefined })
  const annotations = useInfiniteQuery({ queryKey: ['annotations', project, entity], initialPageParam: 0, refetchInterval: 5000,
    queryFn: ({ pageParam }) => api<AnnotationPage>(endpoint + `/annotations?after=${pageParam}`), getNextPageParam: p => p.next_after || undefined })
  const audit = useQuery({ queryKey: ['annotation-audit', project, auditId], enabled: !!auditId,
    queryFn: () => api<Audit[]>(base + `/annotation-events?annotationId=${auditId}`) })
  const evidence = useQuery({ queryKey: ['entity-evidence', project, detail?.revision_id], enabled: !!detail, retry: false,
    queryFn: () => api<{ raw: Record<string,unknown>; checksum: string }>(base + `/records/${detail!.revision_id}/evidence`) })
  const page = timeline.data?.pages[0]
  const records = timeline.data?.pages.flatMap(p => p.items) || []
  const applied = annotations.data?.pages.flatMap(p => p.items) || []
  const catalog = labels.data?.pages.flatMap(p => p.items) || []
  if (createdLabel && !catalog.some(l => l.label_id === createdLabel.label_id)) catalog.push(createdLabel)
  const stale = !!page && !!annotations.data && annotations.data.pages[0].mapping_version !== page.mapping_version
  const selectionStale = !!chosen.length && !!selectionBasis && !!page && (selectionBasis.snapshotId !== page.snapshot_id || selectionBasis.mappingVersion !== page.mapping_version)
  const ready = !!page?.active && !stale && !selectionStale && !timeline.error && !annotations.error && !annotations.isPending
  const visible = records.filter(r => !sourceFilter || r.source.id === sourceFilter)
  const sourceName = (sourceId: string) => sources.find(s => s.source_id === sourceId)?.name || sourceId
  function refresh() { setChosen([]); setDetail(undefined); setGeneration(g => g + 1); toast.info('최신 연결과 수집 배치로 다시 조회합니다.'); void client.invalidateQueries({ queryKey: ['entities', project] }); void client.invalidateQueries({ queryKey: ['annotations', project, entity] }) }
  function changed(message: string) { toast.success(message); void client.invalidateQueries({ queryKey: ['annotations', project, entity] }); void client.invalidateQueries({ queryKey: ['annotation-audit', project] }); void client.invalidateQueries({ queryKey: ['journal', project] }) }
  const apply = useMutation({ mutationFn: () => {
    const path = endpoint + '/annotations', body = { labelId, reason, revisionIds: chosen, snapshotId: selectionBasis!.snapshotId, mappingVersion: selectionBasis!.mappingVersion }
    return api<Annotation>(path, send(path, body))
  }, onSuccess: item => { setChosen([]); setReason(''); setAuditId(item.annotation_id); changed('선택한 기록에 라벨을 적용했습니다. 판단 근거와 원본 버전이 보존됩니다.') } })
  const remove = useMutation({ mutationFn: () => { const path = base + `/annotations/${withdraw!.annotation_id}/withdraw`; return api<Annotation>(path, send(path, { reason: withdrawReason }, withdraw!.version)) },
    onSuccess: item => { setWithdraw(undefined); setWithdrawReason(''); setAuditId(item.annotation_id); changed('라벨 적용을 철회했습니다. 이전 판단과 철회 이유는 이력에 남습니다.') } })
  function captureBasis() { if (!chosen.length && page) setSelectionBasis({ snapshotId: page.snapshot_id, mappingVersion: page.mapping_version }) }
  function toggle(id: string) { apply.reset(); captureBasis(); setChosen(items => items.includes(id) ? items.filter(x => x !== id) : items.length < 100 ? [...items, id] : items) }
  const busy = apply.isPending || remove.isPending
  const closeDetail = () => setDetail(undefined)
  const auditInline = applied.some(a => a.annotation_id === auditId)
  const auditPanel = auditId && <div className="grid gap-4 rounded-lg border bg-muted/30 p-4">
    <div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><History className="size-4" /> 라벨 변경 저널</h3><Button variant="ghost" size="icon-sm" aria-label="라벨 저널 닫기" onClick={() => setAuditId('')}><X /></Button></div>
    {audit.error && <ErrorAlert message={audit.error.message} />}
    {audit.isLoading && <p className="text-sm text-muted-foreground">저널을 불러오고 있습니다…</p>}
    {!!audit.data?.length && <ol className="ml-1 grid gap-5 border-l pl-4">{audit.data.map(e => <li key={e.record_id} className="relative grid gap-1">
      <span aria-hidden className={cn('absolute top-1.5 -left-5 size-2 rounded-full', e.event_type === 'AnnotationApplied' ? 'bg-primary' : 'bg-muted-foreground')} />
      <strong className="text-sm font-medium">{e.event_type === 'AnnotationApplied' ? '라벨 적용' : '라벨 철회'} · v{e.aggregate.version}</strong>
      <p className="text-sm whitespace-pre-wrap text-muted-foreground wrap-anywhere">{e.payload.reason}</p>
      <p className="text-xs text-muted-foreground tabular-nums">{stamp(e.recorded_at)} · {e.actor.display_name || e.actor.id}</p>
    </li>)}</ol>}
  </div>
  return <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_24rem]">
    <Card className="gap-0 overflow-clip py-0">
      <CardHeader className="border-b pt-6">
        <CardTitle><h2 className="flex flex-wrap items-center gap-2 text-base wrap-anywhere">{title} <Badge variant="secondary" className="tabular-nums">{records.length}건 조회</Badge></h2></CardTitle>
        <CardDescription>현재 승인된 식별자 범위의 DB·로그 기록 · 시간순</CardDescription>
        <CardAction><Button variant="outline" size="sm" disabled={busy} onClick={refresh}><RefreshCw />최신 타임라인</Button></CardAction>
      </CardHeader>
      {page && <div className="flex flex-wrap items-center gap-2 border-b px-6 py-3"><span className="text-sm font-medium text-muted-foreground">승인 연결 {page.mappings.length}개</span>
        {page.scopes.map((s, i) => <Badge key={i} variant="outline" className="max-w-full font-normal whitespace-normal wrap-anywhere">{s.role === 'DATABASE' ? <Database /> : <FileText />}{sourceName(s.sourceId)} · {s.namespace} = {s.value}</Badge>)}
        <Disclosure summary="조회에 사용한 연결 버전" value={page.mappings} /></div>}
      <div className="grid gap-2 px-6 pt-4 empty:hidden">
        {stale && <ErrorAlert message="승인된 연결이 변경됐습니다. 현재 화면은 이전 조회 결과입니다. ‘최신 타임라인’을 눌러 다시 선택하세요." />}
        {selectionStale && <ErrorAlert message="기록을 선택한 후 조회가 갱신됐습니다. 선택을 해제한 뒤 최신 기록에서 다시 선택하세요." />}
        {timeline.error && <ErrorAlert message={`${timeline.error.message} ‘최신 타임라인’으로 다시 조회하세요.`} />}
      </div>
      {page && !page.active && <EmptyState icon={<Link2 />} title="현재 승인된 연결이 없습니다">기존 라벨 판단 이력은 아래에 보존되어 있습니다.</EmptyState>}
      <div className="flex flex-wrap items-end gap-3 border-b px-6 py-4">
        <Field id={`${formId}-source`} label="표시할 원천" className="w-full sm:w-64"><NativeSelect id={`${formId}-source`} size="sm" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}><NativeSelectOption value="">모든 연결 원천</NativeSelectOption>{Array.from(new Set(page?.scopes.map(s => s.sourceId))).map(id => <NativeSelectOption key={id} value={id}>{sourceName(id)}</NativeSelectOption>)}</NativeSelect></Field>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {!!chosen.length && <Badge variant="secondary" className="tabular-nums">{chosen.length}/100 선택</Badge>}
          <Button variant="outline" size="sm" disabled={!write || !ready || busy || !visible.length} onClick={() => { captureBasis(); setChosen(Array.from(new Set([...chosen, ...visible.map(r => r.revision_id)])).slice(0, 100)) }}>표시된 기록 선택 (최대 100)</Button>
          <Button variant="ghost" size="sm" disabled={busy || !chosen.length} onClick={() => setChosen([])}>선택 해제 ({chosen.length})</Button>
        </div>
      </div>
      {timeline.isLoading && <SkeletonRows label="대상 이력을 모으고 있습니다…" />}
      {ready && !records.length && <EmptyState icon={<Inbox />} title="표시할 기록이 없습니다">승인된 식별자에 해당하는 수집 이력이 없습니다.</EmptyState>}
      {!!records.length && !visible.length && <EmptyState icon={<ListFilter />} title="이 원천의 기록이 없습니다">다른 원천을 고르거나 모든 연결 원천을 표시하세요.</EmptyState>}
      <ul className="divide-y">{visible.map(r => {
        const checked = chosen.includes(r.revision_id)
        return <li key={r.revision_id} className={cn('flex items-start gap-2 px-4 py-2 sm:px-6', checked && 'bg-primary/5', detail?.revision_id === r.revision_id && 'bg-accent')}>
          <Checkbox className="mt-2.5" aria-label={`${r.event_type} 기록 선택 ${r.revision_id}`} checked={checked} disabled={!write || !ready || busy || (chosen.length >= 100 && !checked)} onCheckedChange={() => toggle(r.revision_id)} />
          <Button type="button" variant="ghost" className="@container h-auto min-w-0 flex-1 shrink items-start justify-start px-2 py-2 text-left font-normal whitespace-normal" onClick={() => setDetail(r)}>
            <span className="flex w-full min-w-0 flex-col gap-1 @xl:flex-row @xl:gap-4">
              <span className="grid gap-0.5 text-xs @xl:w-40 @xl:shrink-0"><span className="font-medium tabular-nums">{stamp(r.time.at || r.time.from || r.observed_at)}</span><span className="text-muted-foreground">{r.time.shape === 'UNKNOWN' ? '시각 미상 · 관측 시각에 배치' : timeBasis[r.time.basis] || r.time.basis}{r.time.shape === 'INTERVAL' && ' · 날짜 구간'}</span></span>
              <span className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
                <span className="flex flex-wrap items-center gap-2 font-medium">{r.event_type}<Badge variant="outline" className="font-normal text-muted-foreground">{kinds[r.kind] || r.kind}</Badge></span>
                <span className="text-muted-foreground">{String(r.payload.message || r.payload.reported_value || (r.payload.state as Record<string, unknown> | undefined)?.id || r.source.id)}</span>
                <span className="text-xs text-muted-foreground">{sourceName(r.source.id)}</span>
                <span className="flex flex-wrap gap-1.5 empty:hidden">{applied.filter(a => a.status === 'ACTIVE' && a.records.some(x => x.revision_id === r.revision_id)).map(a => <LabelChip key={a.annotation_id} review={!a.basis_current}><Tags />{a.label_name}{!a.basis_current && ' · 근거 재검토'}</LabelChip>)}</span>
              </span>
            </span>
          </Button>
        </li>
      })}</ul>
      {timeline.hasNextPage && <div className="border-t px-6 py-4"><Button variant="outline" className="w-full" disabled={!ready || busy || timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>다음 기록 보기</Button></div>}
    </Card>
    <div className="flex flex-col gap-4 max-lg:contents lg:sticky lg:top-18 lg:row-span-2 lg:-m-1 lg:max-h-[calc(100svh-5rem)] lg:overflow-y-auto lg:p-1">
      <Card className={cn('gap-4 py-5', !!chosen.length && 'max-lg:sticky max-lg:bottom-4 max-lg:z-10 max-lg:shadow-lg')}>
        <CardHeader className="px-5">
          <CardTitle><h3 className="flex items-center gap-2 text-base"><Tags className="size-4" /> 선택한 {chosen.length}개 기록 라벨링</h3></CardTitle>
          {!chosen.length && <CardDescription>목록에서 기록을 선택하면 라벨을 적용할 수 있습니다.</CardDescription>}
          <CardAction><Button variant="ghost" size="sm" disabled={!write} onClick={() => setCreatingLabel(!creatingLabel)}><Plus />라벨 만들기</Button></CardAction>
        </CardHeader>
        <CardContent className="@container grid gap-4 px-5 empty:hidden">
          {creatingLabel && <LabelForm project={project} done={label => { setLabelId(label.label_id); setCreatedLabel(label); setCreatingLabel(false); void client.invalidateQueries({ queryKey: ['labels', project] }); void client.invalidateQueries({ queryKey: ['journal', project] }) }} />}
          {!!chosen.length && <form className="grid gap-4 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]" onSubmit={e => { e.preventDefault(); apply.mutate() }}>
            <Field id={`${formId}-label`} label="적용할 라벨"><NativeSelect id={`${formId}-label`} required value={labelId} disabled={busy} onChange={e => { setLabelId(e.target.value); apply.reset() }}><NativeSelectOption value="">라벨 선택</NativeSelectOption>{catalog.map(l => <NativeSelectOption key={l.label_id} value={l.label_id}>{l.name}</NativeSelectOption>)}</NativeSelect></Field>
            <Field id={`${formId}-reason`} label="판단 이유" help="선택한 기록 버전과 승인 연결 버전을 함께 보존합니다. 조회는 15분 후 만료되며, 라벨 변경은 기존 적용을 철회하고 다시 적용합니다."><Textarea id={`${formId}-reason`} aria-describedby={`${formId}-reason-help`} required maxLength={2000} disabled={busy} value={reason} onChange={e => { setReason(e.target.value); apply.reset() }} placeholder="어떤 근거로 이 기록에 라벨을 적용하나요?" /></Field>
            <Button className="w-full @md:w-auto @md:justify-self-end @2xl:mt-5.5 @2xl:self-start" disabled={!write || !ready || busy || !chosen.length || !labelId || !reason.trim()}>{apply.isPending ? '적용 중…' : `${chosen.length}개 기록에 적용`}</Button>
          </form>}
          {labels.error && <ErrorAlert message={labels.error.message} />}
          {apply.error && <ErrorAlert message={apply.error.message} />}
          {labels.hasNextPage && <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => void labels.fetchNextPage()}>라벨 목록 더 불러오기</Button>}
        </CardContent>
      </Card>
      {wide && detail && <Card className="gap-4 py-5">
        <CardHeader className="px-5"><CardTitle><h3 className="text-base">기록과 원본 근거</h3></CardTitle><CardAction><Button variant="ghost" size="icon-sm" aria-label="대상 기록 상세 닫기" onClick={closeDetail}><X /></Button></CardAction></CardHeader>
        <CardContent className="px-5"><RecordDetail detail={detail} evidence={evidence} /></CardContent>
      </Card>}
    </div>
    <Sheet open={!wide && !!detail} onOpenChange={open => { if (!open) closeDetail() }}>
      <SheetContent side={mobile ? 'bottom' : 'right'} showCloseButton={false} aria-describedby={undefined} className={cn('gap-0', mobile ? 'max-h-[85svh]' : 'w-full sm:max-w-md')}>
        <SheetHeader className="flex-row items-center justify-between border-b"><SheetTitle>기록과 원본 근거</SheetTitle><Button variant="ghost" size="icon-sm" aria-label="대상 기록 상세 닫기" onClick={closeDetail}><X /></Button></SheetHeader>
        {detail && <div className="min-h-0 flex-1 overflow-y-auto p-4"><RecordDetail detail={detail} evidence={evidence} /></div>}
      </SheetContent>
    </Sheet>
    <Card className="gap-0 overflow-clip py-0">
      <CardHeader className="border-b pt-6">
        <CardTitle><h2 className="flex items-center gap-2 text-base"><Tags className="size-4" /> 라벨 판단 이력</h2></CardTitle>
        <CardDescription>연결이 철회되어도 기존 판단은 유지됩니다. 연결 버전이 바뀐 라벨은 재검토 표시됩니다.</CardDescription>
      </CardHeader>
      {annotations.error && <div className="px-6 pt-4"><ErrorAlert message={annotations.error.message} /></div>}
      {auditPanel && !auditInline && <div className="px-6 pt-4">{auditPanel}</div>}
      {annotations.isLoading && <SkeletonRows label="라벨 판단 이력을 불러오고 있습니다…" />}
      {!applied.length && !annotations.isLoading && !annotations.error && <EmptyState icon={<Tags />} title="아직 적용한 라벨이 없습니다" />}
      <ul className="divide-y">{applied.map(a => <li key={a.annotation_id} className="grid min-w-0 gap-3 px-6 py-4">
        <div className="flex flex-wrap items-center gap-2"><strong className="flex items-center gap-1.5 text-sm font-semibold wrap-anywhere"><Tags className="size-4 text-muted-foreground" />{a.label_name}</strong><StatusBadge active={a.status === 'ACTIVE'} />{a.status === 'ACTIVE' && !a.basis_current && <LabelChip review>연결 변경 · 근거 재검토</LabelChip>}</div>
        <p className="text-sm whitespace-pre-wrap wrap-anywhere">{a.reason}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground tabular-nums">{a.records.length}개 기록 · v{a.version} · {stamp(a.created_at)}</p>
          <div className="flex gap-2"><Button variant="ghost" size="sm" onClick={() => setAuditId(a.annotation_id)}><History />변경 이력 확인</Button>{write && (review || a.created_by === user.id) && a.status === 'ACTIVE' && <Button variant="outline" size="sm" disabled={busy} onClick={() => { setWithdraw(a); setWithdrawReason(''); remove.reset() }}>라벨 철회</Button>}</div>
        </div>
        <Disclosure summary="적용 당시 연결 및 기록 근거" value={{ basis: a.basis, records: a.records }} />
        {withdraw?.annotation_id === a.annotation_id && <form className="grid gap-4 rounded-lg border bg-muted/30 p-4" onSubmit={e => { e.preventDefault(); remove.mutate() }}>
          <h3 className="text-sm font-semibold wrap-anywhere">‘{withdraw.label_name}’ 라벨 철회 · v{withdraw.version}</h3>
          <Field id={`${formId}-withdraw`} label="철회 이유"><Textarea id={`${formId}-withdraw`} required maxLength={2000} disabled={remove.isPending} value={withdrawReason} onChange={e => setWithdrawReason(e.target.value)} className="bg-background" /></Field>
          {remove.error && <ErrorAlert message={remove.error.message} />}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={remove.isPending} onClick={() => setWithdraw(undefined)}>취소</Button><Button variant="destructive" disabled={remove.isPending || !withdrawReason.trim()}>철회 확정</Button></div>
        </form>}
        {a.annotation_id === auditId && auditPanel}
      </li>)}</ul>
      {annotations.hasNextPage && <div className="grid gap-2 border-t px-6 py-4"><Button variant="outline" className="w-full" disabled={annotations.isFetchingNextPage} onClick={() => void annotations.fetchNextPage()}>라벨 이력 더 보기</Button><p className="text-center text-xs text-muted-foreground">아직 불러오지 않은 라벨은 기록 배지에 표시되지 않습니다.</p></div>}
    </Card>
    <p className="text-xs text-muted-foreground lg:col-span-full">수집된 이력의 일부를 보여줍니다. 시각 미상 기록은 관측 시각에 배치합니다. 라벨은 기록 단위로 적용하며 적용한 사용자 이름이 함께 기록됩니다. 라벨 검수·기간 라벨·데이터셋 발행은 후속 범위입니다.</p>
  </div>
}

function LabelForm({ project, done }: { project: string; done: (label: Label) => void }) {
  const [name, setName] = useState(''), [description, setDescription] = useState(''), send = useCommand()
  const id = useId()
  const save = useMutation({ mutationFn: () => { const path = `/projects/${encodeURIComponent(project)}/labels`; return api<Label>(path, send(path, { name, description })) }, onSuccess: done })
  return <form className="grid gap-4 rounded-lg border bg-muted/30 p-4 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]" onSubmit={e => { e.preventDefault(); save.mutate() }}>
    <Field id={`${id}-name`} label="새 라벨 이름"><Input id={`${id}-name`} required maxLength={80} value={name} disabled={save.isPending} onChange={e => setName(e.target.value)} placeholder="예: 결제 실패" className="bg-background" /></Field>
    <Field id={`${id}-description`} label="라벨 설명"><Input id={`${id}-description`} maxLength={1000} value={description} disabled={save.isPending} onChange={e => setDescription(e.target.value)} placeholder="이 라벨을 적용하는 기준" className="bg-background" /></Field>
    <Button variant="outline" className="@md:justify-self-end @2xl:mt-5.5 @2xl:self-start" disabled={save.isPending || !name.trim()}>라벨 저장</Button>
    {save.error && <div className="@2xl:col-span-full"><ErrorAlert message={save.error.message} /></div>}
  </form>
}
