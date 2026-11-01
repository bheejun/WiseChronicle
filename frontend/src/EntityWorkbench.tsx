import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Database, FileText, Link2, Plus, RefreshCw, Tags, X } from 'lucide-react'
import { api, command } from './api'
import { useAuth, usePermission } from './Auth'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { rowButton } from '@/lib/row-button'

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

const ErrorAlert = ({ message }: { message: string }) =>
  <Alert variant="destructive" className="border-destructive/20 bg-destructive-surface text-xs"><AlertDescription className="text-xs text-destructive">{message}</AlertDescription></Alert>
const Caveat = ({ children }: { children: string }) =>
  <p className="my-3 rounded-md bg-warning-surface p-2.5 text-xs leading-relaxed text-warning">{children}</p>
const Empty = ({ children }: { children: string }) => <p className="p-8 text-center text-xs leading-loose text-muted-foreground">{children}</p>
const LoadMore = ({ children, ...props }: React.ComponentProps<typeof Button>) =>
  <Button variant="outline" className="mt-4 w-full bg-muted text-xs text-muted-foreground" {...props}>{children}</Button>
const StatusBadge = ({ active, children }: { active: boolean; children: string }) =>
  <Badge className={cn('rounded-md border-0 font-medium', active ? 'bg-success-surface text-success' : 'bg-neutral-surface text-neutral')}>{children}</Badge>
const LabelChip = ({ review, children }: { review?: boolean; children: React.ReactNode }) =>
  <Badge className={cn('rounded-sm border-0 px-1.5 py-1 text-[10px] font-normal whitespace-normal wrap-anywhere', review ? 'bg-warning-surface text-warning' : 'bg-info-surface text-info')}>{children}</Badge>
const Pre = ({ value }: { value: unknown }) =>
  <pre className="m-0 max-h-80 max-w-full overflow-auto rounded-md border bg-muted p-3 font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap">{JSON.stringify(value, null, 2)}</pre>
const fieldLabel = 'grid min-w-0 gap-2 text-xs text-muted-foreground [&>div]:w-full'
const summaryClass = 'cursor-pointer py-2 text-[11px] text-accent-foreground'

export default function EntityWorkbench({ project, sources, initialEntity = '' }: { project: string; sources: Source[]; initialEntity?: string }) {
  const [entity, setEntity] = useState(initialEntity)
  const base = `/projects/${encodeURIComponent(project)}`
  const list = useInfiniteQuery({ queryKey: ['entities', project], initialPageParam: '', refetchInterval: 10000,
    queryFn: ({ pageParam }) => api<{ items: Entity[]; next_after: string }>(base + '/entities?' + new URLSearchParams({ after: pageParam })),
    getNextPageParam: page => page.next_after || undefined })
  const entities = list.data?.pages.flatMap(p => p.items) || []
  useEffect(() => { if (!entity && entities.length) setEntity(entities[0].entity_id) }, [entities, entity])
  useEffect(() => { if (initialEntity) setEntity(initialEntity) }, [initialEntity])
  const current = entities.find(e => e.entity_id === entity)
  return <div className="grid gap-4 font-sans text-foreground">
    <Card className="gap-0 overflow-hidden rounded-lg py-0 shadow-none">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4 p-4 sm:p-5">
        <div className="grid gap-2">
          <CardTitle><h2 className="flex items-center gap-2 text-sm font-semibold"><Link2 className="size-4" /> 대상 선택</h2></CardTitle>
          <CardDescription className="text-xs">승인된 연결 또는 라벨 판단 이력이 있는 대상입니다.</CardDescription>
        </div>
        <label className={cn(fieldLabel, 'min-w-60 flex-1 max-sm:basis-full max-sm:min-w-0')}>대상 식별자<NativeSelect aria-label="대상 식별자" className="bg-card" value={entity} onChange={e => setEntity(e.target.value)}><NativeSelectOption value="">대상을 선택하세요</NativeSelectOption>
          {entity && !current && <NativeSelectOption value={entity}>{entity}</NativeSelectOption>}
          {entities.map(e => <NativeSelectOption key={e.entity_id} value={e.entity_id}>{e.identifier.value} · {e.identifier.sourceId} · {e.identifier.namespace} ({e.approved_links}개 연결)</NativeSelectOption>)}</NativeSelect></label>
        {list.hasNextPage && <Button variant="outline" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>대상 더 불러오기</Button>}
      </div>
      {list.error && <div className="px-5 pb-5"><ErrorAlert message={list.error.message} /></div>}
      {!list.isLoading && !list.error && !entities.length && !entity && <Empty>대상 매핑에서 DB와 로그의 연결을 먼저 승인하세요.</Empty>}
    </Card>
    {entity && <EntityTimeline key={entity} project={project} entity={entity} sources={sources} title={current?.identifier.value || entity} />}
  </div>
}

function EntityTimeline({ project, entity, sources, title }: { project: string; entity: string; sources: Source[]; title: string }) {
  const base = `/projects/${encodeURIComponent(project)}`, endpoint = base + `/entities/${entity}`
  const { user } = useAuth()
  const { write, review } = usePermission(project)
  const client = useQueryClient(), send = useCommand()
  const [generation, setGeneration] = useState(0)
  const [chosen, setChosen] = useState<string[]>([])
  const [selectionBasis, setSelectionBasis] = useState<{ snapshotId: string; mappingVersion: string }>()
  const [detail, setDetail] = useState<RecordData>()
  const [labelId, setLabelId] = useState(''), [reason, setReason] = useState(''), [notice, setNotice] = useState('')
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
  function refresh() { setChosen([]); setDetail(undefined); setGeneration(g => g + 1); setNotice('최신 연결과 수집 배치로 다시 조회합니다.'); void client.invalidateQueries({ queryKey: ['entities', project] }); void client.invalidateQueries({ queryKey: ['annotations', project, entity] }) }
  function changed(message: string) { setNotice(message); void client.invalidateQueries({ queryKey: ['annotations', project, entity] }); void client.invalidateQueries({ queryKey: ['annotation-audit', project] }); void client.invalidateQueries({ queryKey: ['journal', project] }) }
  const apply = useMutation({ mutationFn: () => {
    const path = endpoint + '/annotations', body = { labelId, reason, revisionIds: chosen, snapshotId: selectionBasis!.snapshotId, mappingVersion: selectionBasis!.mappingVersion }
    return api<Annotation>(path, send(path, body))
  }, onSuccess: item => { setChosen([]); setReason(''); setAuditId(item.annotation_id); changed('선택한 기록에 라벨을 적용했습니다. 판단 근거와 원본 버전이 보존됩니다.') } })
  const remove = useMutation({ mutationFn: () => { const path = base + `/annotations/${withdraw!.annotation_id}/withdraw`; return api<Annotation>(path, send(path, { reason: withdrawReason }, withdraw!.version)) },
    onSuccess: item => { setWithdraw(undefined); setWithdrawReason(''); setAuditId(item.annotation_id); changed('라벨 적용을 철회했습니다. 이전 판단과 철회 이유는 이력에 남습니다.') } })
  function captureBasis() { if (!chosen.length && page) setSelectionBasis({ snapshotId: page.snapshot_id, mappingVersion: page.mapping_version }) }
  function toggle(id: string) { apply.reset(); captureBasis(); setChosen(items => items.includes(id) ? items.filter(x => x !== id) : items.length < 100 ? [...items, id] : items) }
  const busy = apply.isPending || remove.isPending
  return <>
    {notice && <div role="status" className="flex items-center justify-between gap-2 rounded-md border border-info/20 bg-info-surface px-4 py-3 text-xs text-info">{notice}
      <Button variant="ghost" size="icon-sm" aria-label="대상 알림 닫기" onClick={() => setNotice('')}><X /></Button></div>}
    <Card className="gap-0 overflow-hidden rounded-lg py-0 shadow-none">
      <CardHeader className="flex flex-wrap items-center justify-between gap-4 border-b px-5 py-5">
        <div className="grid min-w-0 gap-2">
          <CardTitle><h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold wrap-anywhere">{title} <Badge className="rounded-sm border-0 bg-secondary font-medium text-accent-foreground">{records.length}건 조회</Badge></h2></CardTitle>
          <CardDescription className="text-xs">현재 승인된 식별자 범위의 DB·로그 기록 · 시간순</CardDescription>
        </div>
        <Button variant="outline" disabled={busy} onClick={refresh}><RefreshCw />최신 타임라인</Button>
      </CardHeader>
      {page && <div className="flex flex-wrap gap-2.5 border-b px-5 py-4 text-[10px] text-muted-foreground"><strong className="self-center font-semibold">승인 연결 {page.mappings.length}개</strong>{page.scopes.map((s, i) => <span key={i} className="flex items-center gap-1.5 rounded-md border px-2 py-1.5 wrap-anywhere">{s.role === 'DATABASE' ? <Database className="size-3" /> : <FileText className="size-3" />}{sources.find(x => x.source_id === s.sourceId)?.name || s.sourceId} · {s.namespace} = {s.value}</span>)}
        <details className="w-full"><summary className={summaryClass}>조회에 사용한 연결 버전</summary><Pre value={page.mappings} /></details></div>}
      <div className="grid gap-2 px-5 pt-4 empty:hidden">
        {stale && <ErrorAlert message="승인된 연결이 변경됐습니다. 현재 화면은 이전 조회 결과입니다. ‘최신 타임라인’을 눌러 다시 선택하세요." />}
        {selectionStale && <ErrorAlert message="기록을 선택한 후 조회가 갱신됐습니다. 선택을 해제한 뒤 최신 기록에서 다시 선택하세요." />}
        {timeline.error && <ErrorAlert message={`${timeline.error.message} ‘최신 타임라인’으로 다시 조회하세요.`} />}
      </div>
      {page && !page.active && <Empty>현재 승인된 연결이 없습니다. 기존 라벨 판단 이력은 아래에 보존되어 있습니다.</Empty>}
      <div className="flex flex-wrap items-end gap-4 border-b px-5 py-4">
        <label className={cn(fieldLabel, 'max-sm:w-full')}>표시할 원천<NativeSelect className="max-w-65 bg-card" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}><NativeSelectOption value="">모든 연결 원천</NativeSelectOption>{Array.from(new Set(page?.scopes.map(s => s.sourceId))).map(id => <NativeSelectOption key={id} value={id}>{sources.find(s => s.source_id === id)?.name || id}</NativeSelectOption>)}</NativeSelect></label>
        <Button variant="outline" disabled={!write || !ready || busy || !visible.length} onClick={() => { captureBasis(); setChosen(Array.from(new Set([...chosen, ...visible.map(r => r.revision_id)])).slice(0, 100)) }}>표시된 기록 선택 (최대 100)</Button>
        <Button variant="ghost" className="text-primary" disabled={busy || !chosen.length} onClick={() => setChosen([])}>선택 해제 ({chosen.length})</Button></div>
      <div className={cn('grid grid-cols-1', detail && 'min-[1201px]:grid-cols-[minmax(0,1fr)_minmax(270px,350px)]')}><div className="min-w-0">
        {timeline.isLoading && <Empty>대상 이력을 모으고 있습니다…</Empty>}
        {ready && !records.length && <Empty>승인된 식별자에 해당하는 수집 이력이 없습니다.</Empty>}
        {visible.map(r => <article key={r.revision_id} className={cn('flex items-start gap-2.5 border-b px-3.5 py-4 sm:gap-3 sm:px-5 sm:py-4.5', detail?.revision_id === r.revision_id && 'bg-accent')}>
          <Checkbox className="mx-1 mt-1.5" aria-label={`${r.event_type} 기록 선택 ${r.revision_id}`} checked={chosen.includes(r.revision_id)} disabled={!write || !ready || busy || (chosen.length >= 100 && !chosen.includes(r.revision_id))} onCheckedChange={() => toggle(r.revision_id)} />
          <Button type="button" variant="ghost" size={null} className={cn(rowButton, 'flex w-full min-w-0 flex-col gap-2.5 px-1.5 py-px text-left text-foreground hover:text-foreground sm:flex-row sm:gap-5')} onClick={() => setDetail(r)}><span className="text-[11px] leading-[1.8] sm:w-42 sm:shrink-0">{stamp(r.time.at || r.time.from || r.observed_at)}<small className="block text-[9px] text-muted-foreground">{r.time.shape === 'UNKNOWN' ? '시각 미상 · 관측 시각에 배치' : timeBasis[r.time.basis] || r.time.basis}{r.time.shape === 'INTERVAL' && ' · 날짜 구간'}</small></span>
            <span className="grid min-w-0 flex-1 gap-2 text-xs wrap-anywhere"><strong className="flex flex-wrap items-center gap-2 font-semibold">{r.event_type}<Badge variant="outline" className="rounded-sm px-1.5 text-[9px] font-normal text-muted-foreground">{kinds[r.kind] || r.kind}</Badge></strong><span>{String(r.payload.message || r.payload.reported_value || (r.payload.state as Record<string, unknown> | undefined)?.id || r.source.id)}</span><small className="text-[10px] text-muted-foreground">{sources.find(s => s.source_id === r.source.id)?.name || r.source.id}</small>
              <span className="flex flex-wrap gap-1.5">{applied.filter(a => a.status === 'ACTIVE' && a.records.some(x => x.revision_id === r.revision_id)).map(a => <LabelChip key={a.annotation_id} review={!a.basis_current}><Tags className="size-3" />{a.label_name}{!a.basis_current && ' · 근거 재검토'}</LabelChip>)}</span></span></Button>
        </article>)}
        {timeline.hasNextPage && <div className="px-5 pb-5"><LoadMore disabled={!ready || busy || timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>다음 기록 보기</LoadMore></div>}
      </div>{detail && <aside className="min-w-0 border-t bg-muted/40 p-4 sm:p-5 min-[1201px]:max-h-185 min-[1201px]:overflow-auto min-[1201px]:border-t-0 min-[1201px]:border-l"><div className="mb-5 flex items-center justify-between"><h3 className="text-sm font-semibold">기록과 원본 근거</h3><Button variant="ghost" size="icon-sm" aria-label="대상 기록 상세 닫기" onClick={() => setDetail(undefined)}><X /></Button></div>
        <Badge variant="outline" className="rounded-sm px-1.5 text-[9px] font-normal text-muted-foreground">{kinds[detail.kind]}</Badge><h3 className="my-3.5 text-sm font-semibold">{detail.event_type}</h3>
        <dl className="my-3 grid grid-cols-[1fr_1.2fr] gap-2.5 text-xs [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dd]:text-secondary-foreground [&_dt]:text-muted-foreground"><dt>원천 시각</dt><dd>{stamp(detail.time.at || detail.time.from)}{detail.time.to && ` ~ ${stamp(detail.time.to)}`}</dd><dt>시간 의미</dt><dd>{timeBasis[detail.time.basis] || detail.time.basis}</dd><dt>관측 시각</dt><dd>{stamp(detail.observed_at)}</dd></dl>
        {detail.kind !== 'LOG_ENTRY' && <Caveat>DB의 현재 관측 상태와 원천이 기록한 시각입니다. 그 과거 시점의 전체 상태를 복원한 기록은 아닙니다.</Caveat>}
        {detail.provenance.quality_flags.map(f => <span className="mb-2 block text-[9px] break-words text-warning" key={f}>{f}</span>)}<h4 className="mt-5 mb-2.5 text-xs font-semibold">관측한 내용</h4><Pre value={detail.payload} /><h4 className="mt-5 mb-2.5 text-xs font-semibold">원본</h4>
        {evidence.error ? <ErrorAlert message={evidence.error.message} /> : evidence.data ? <Pre value={evidence.data.raw} /> : <pre className="m-0 rounded-md border bg-muted p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">원본을 확인하고 있습니다…</pre>}
        <code className="my-2 block font-mono text-[10px] wrap-anywhere text-muted-foreground">{evidence.data?.checksum}</code><code className="my-2 block font-mono text-[10px] wrap-anywhere text-muted-foreground">기록 버전: {detail.revision_id}</code>
      </aside>}</div>
      <div className="border-t bg-muted/40 p-4 sm:p-5"><div className="mb-4 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center"><h3 className="flex items-center gap-2 text-sm font-semibold"><Tags className="size-4" /> 선택한 {chosen.length}개 기록 라벨링</h3><Button variant="ghost" size="sm" className="text-xs text-primary" disabled={!write} onClick={() => setCreatingLabel(!creatingLabel)}><Plus />라벨 만들기</Button></div>
        {creatingLabel && <LabelForm project={project} done={label => { setLabelId(label.label_id); setCreatedLabel(label); setCreatingLabel(false); void client.invalidateQueries({ queryKey: ['labels', project] }); void client.invalidateQueries({ queryKey: ['journal', project] }) }} />}
        <form className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[1fr_2fr] min-[1201px]:grid-cols-[minmax(130px,1fr)_minmax(220px,2fr)_auto]" onSubmit={e => { e.preventDefault(); apply.mutate() }}><label className={fieldLabel}>적용할 라벨<NativeSelect required className="bg-card" value={labelId} disabled={busy} onChange={e => { setLabelId(e.target.value); apply.reset() }}><NativeSelectOption value="">라벨 선택</NativeSelectOption>{catalog.map(l => <NativeSelectOption key={l.label_id} value={l.label_id}>{l.name}</NativeSelectOption>)}</NativeSelect></label>
          <label className={fieldLabel}>판단 이유<Textarea required maxLength={2000} disabled={busy} value={reason} onChange={e => { setReason(e.target.value); apply.reset() }} placeholder="어떤 근거로 이 기록에 라벨을 적용하나요?" className="min-h-20 bg-card leading-relaxed" /></label>
          <Button className="sm:col-span-2 sm:justify-self-end min-[1201px]:col-span-1" disabled={!write || !ready || busy || !chosen.length || !labelId || !reason.trim()}>{apply.isPending ? '적용 중…' : `${chosen.length}개 기록에 적용`}</Button></form>
        <div className="mt-4 grid gap-2 empty:hidden">{labels.error && <ErrorAlert message={labels.error.message} />}{apply.error && <ErrorAlert message={apply.error.message} />}</div>
        {labels.hasNextPage && <Button variant="ghost" size="sm" className="mt-3 text-xs text-primary" onClick={() => void labels.fetchNextPage()}>라벨 목록 더 불러오기</Button>}
        <p className="mt-3.5 text-[11px] leading-loose text-muted-foreground">선택한 기록 버전과 승인 연결 버전을 함께 보존합니다. 조회는 15분 후 만료되며, 라벨 변경은 기존 적용을 철회하고 다시 적용합니다.</p>
      </div>
    </Card>
    <Card className="gap-0 overflow-hidden rounded-lg py-0 shadow-none">
      <CardHeader className="border-b px-5 py-5">
        <CardTitle><h2 className="flex items-center gap-2 text-sm font-semibold"><Tags className="size-4" /> 라벨 판단 이력</h2></CardTitle>
        <CardDescription className="text-xs">연결이 철회되어도 기존 판단은 유지됩니다. 연결 버전이 바뀐 라벨은 재검토 표시됩니다.</CardDescription>
      </CardHeader>
      {annotations.error && <div className="px-5 pt-4"><ErrorAlert message={annotations.error.message} /></div>}
      {!applied.length && !annotations.isLoading && !annotations.error && <Empty>아직 적용한 라벨이 없습니다.</Empty>}
      <div>{applied.map(a => <article key={a.annotation_id} className="min-w-0 border-b p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2.5"><strong className="flex items-center gap-1.5 text-sm font-semibold text-accent-foreground"><Tags className="size-3.5" />{a.label_name}</strong><StatusBadge active={a.status === 'ACTIVE'}>{a.status === 'ACTIVE' ? '적용 중' : '철회'}</StatusBadge>{a.status === 'ACTIVE' && !a.basis_current && <LabelChip review>연결 변경 · 근거 재검토</LabelChip>}</div>
        <p className="my-3 text-xs leading-loose wrap-anywhere whitespace-pre-wrap text-secondary-foreground">{a.reason}</p><small className="text-[10px] text-muted-foreground">{a.records.length}개 기록 · v{a.version} · {stamp(a.created_at)}</small>
        <div className="my-3.5 flex justify-end gap-2"><Button variant="ghost" size="sm" className="text-xs text-primary" onClick={() => setAuditId(a.annotation_id)}>변경 이력 확인</Button>{write && (review || a.created_by === user.id) && a.status === 'ACTIVE' && <Button variant="outline" size="sm" className="text-xs" disabled={busy} onClick={() => { setWithdraw(a); setWithdrawReason(''); remove.reset() }}>라벨 철회</Button>}</div>
        <details><summary className={summaryClass}>적용 당시 연결 및 기록 근거</summary><Pre value={{ basis: a.basis, records: a.records }} /></details>
      </article>)}</div>
      {annotations.hasNextPage && <div className="px-5 pb-5"><LoadMore disabled={annotations.isFetchingNextPage} onClick={() => void annotations.fetchNextPage()}>라벨 이력 더 보기 · 미조회 라벨은 기록 배지에 아직 표시되지 않습니다</LoadMore></div>}
      {withdraw && <form className="m-5 grid gap-3 rounded-lg border bg-muted/40 p-4 sm:p-5" onSubmit={e => { e.preventDefault(); remove.mutate() }}><h3 className="text-sm font-semibold">‘{withdraw.label_name}’ 라벨 철회 · v{withdraw.version}</h3><label className={fieldLabel}>철회 이유<Textarea required maxLength={2000} disabled={remove.isPending} value={withdrawReason} onChange={e => setWithdrawReason(e.target.value)} className="min-h-20 bg-card leading-relaxed" /></label>{remove.error && <ErrorAlert message={remove.error.message} />}<div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={remove.isPending} onClick={() => setWithdraw(undefined)}>취소</Button><Button disabled={remove.isPending || !withdrawReason.trim()}>철회 확정</Button></div></form>}
      {auditId && <div className="m-5 rounded-lg border bg-muted/40 p-4 sm:p-5"><div className="mb-4 flex items-center justify-between"><h3 className="text-sm font-semibold">라벨 변경 저널</h3><Button variant="ghost" size="icon-sm" aria-label="라벨 저널 닫기" onClick={() => setAuditId('')}><X /></Button></div>{audit.error && <ErrorAlert message={audit.error.message} />}{audit.isLoading && <p className="text-xs text-muted-foreground">저널을 불러오고 있습니다…</p>}{audit.data?.map(e => <div key={e.record_id} className="border-t py-4"><strong className="text-xs font-semibold text-info">{e.event_type === 'AnnotationApplied' ? '라벨 적용' : '라벨 철회'} · v{e.aggregate.version}</strong><p className="my-2 text-xs leading-loose wrap-anywhere whitespace-pre-wrap text-secondary-foreground">{e.payload.reason}</p><small className="text-[10px] text-muted-foreground">{stamp(e.recorded_at)} · {e.actor.display_name || e.actor.id}</small></div>)}</div>}
    </Card>
    <p className="mb-5 text-[11px] leading-loose text-muted-foreground">수집된 이력의 일부를 보여줍니다. 시각 미상 기록은 관측 시각에 배치합니다. 라벨은 기록 단위로 적용하며 적용한 사용자 이름이 함께 기록됩니다. 라벨 검수·기간 라벨·데이터셋 발행은 후속 범위입니다.</p>
  </>
}

function LabelForm({ project, done }: { project: string; done: (label: Label) => void }) {
  const [name, setName] = useState(''), [description, setDescription] = useState(''), send = useCommand()
  const save = useMutation({ mutationFn: () => { const path = `/projects/${encodeURIComponent(project)}/labels`; return api<Label>(path, send(path, { name, description })) }, onSuccess: done })
  return <form className="mb-5 grid grid-cols-1 items-end gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2 min-[1201px]:grid-cols-[1fr_1fr_auto]" onSubmit={e => { e.preventDefault(); save.mutate() }}><label className={fieldLabel}>새 라벨 이름<Input required maxLength={80} value={name} disabled={save.isPending} onChange={e => setName(e.target.value)} placeholder="예: 결제 실패" className="bg-card text-xs md:text-xs" /></label><label className={fieldLabel}>라벨 설명<Input maxLength={1000} value={description} disabled={save.isPending} onChange={e => setDescription(e.target.value)} placeholder="이 라벨을 적용하는 기준" className="bg-card text-xs md:text-xs" /></label><Button variant="outline" className="sm:col-span-2 sm:justify-self-end min-[1201px]:col-span-1" disabled={save.isPending || !name.trim()}>라벨 저장</Button>{save.error && <div className="col-span-full"><ErrorAlert message={save.error.message} /></div>}</form>
}
