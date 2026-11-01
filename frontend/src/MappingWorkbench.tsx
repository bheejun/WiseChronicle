import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, ChevronRight, CircleAlert, Database, FileText, Link2, Plus, Search, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { api, command } from './api'
import { usePermission } from './Auth'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

type Source = { source_id: string; name: string; type: string }
type RecordData = {
  revision_id: string; record_id: string; event_type: string; kind: string
  source: { id: string; type: string }; payload: Record<string, unknown>
  time: { shape: string; basis: string; at?: string; from?: string; to?: string }
  observed_at: string; provenance: { quality_flags: string[] }
}
type Endpoint = { sourceId: string; revisionId: string; namespace: string; value: string; fieldPath: string }
type Occurrence = { sequence: number; namespace: string; value: string; field_path: string; record: RecordData }
type Page<T> = { items: T[]; next_after: number }
type Proof = { identifier: Endpoint; revision_id: string; checksum: string; quality_flags: string[] }
type Mapping = {
  mapping_id: string; entity_id: string; sequence: number; version: number; status: string; reason: string
  created_at: string; updated_at: string; evidence: { database: Proof; log: Proof }
}
type AuditEvent = { record_id: string; recorded_at: string; aggregate: { version: number }
  actor: { id: string; display_name?: string }; payload: { from_status: string; to_status: string; reason: string } }
type EvidenceData = { record: RecordData; evidence: { raw: Record<string, unknown>; checksum: string } }
const statuses: Record<string,string> = { PROPOSED: '검토 대기', APPROVED: '승인', REJECTED: '거절', WITHDRAWN: '철회' }
const statusTones: Record<string,string> = {
  PROPOSED: 'bg-secondary text-accent-foreground', APPROVED: 'bg-success-surface text-success',
  REJECTED: 'bg-destructive-surface text-destructive', WITHDRAWN: 'bg-neutral-surface text-neutral',
}
const actions: Record<string,string> = { APPROVE: '승인', REJECT: '거절', WITHDRAW: '철회' }
const timeLabels: Record<string,string> = {
  OBSERVATION: '수집 당시 관측', OCCURRED: '원천 발생 시각', SOURCE_CREATED: '원천 생성 시각', SOURCE_UPDATED: '원천 수정 시각',
}
const stamp = (value?: string) => value ? new Date(value).toLocaleString('ko-KR', { hour12: false }) : '시각 미상'
const endpoint = (row: Occurrence): Endpoint => ({ sourceId: row.record.source.id, revisionId: row.record.revision_id,
  namespace: row.namespace, value: row.value, fieldPath: row.field_path })
// An ambiguous network failure can be retried without creating another decision.
function useRetryableCommand() {
  const receipt = useRef<{ signature: string; key: string } | null>(null)
  return (body: unknown, version?: number) => {
    const signature = JSON.stringify({ body, version })
    if (receipt.current?.signature !== signature) receipt.current = { signature, key: crypto.randomUUID() }
    const init = command(body)
    return { ...init, headers: { ...init.headers, 'Idempotency-Key': receipt.current.key } }
  }
}
function useProof(project: string, selection?: Endpoint) {
  return useQuery({
    queryKey: ['mapping-proof', project, selection?.revisionId], enabled: !!selection, retry: false,
    queryFn: async (): Promise<EvidenceData> => {
      const base = `/projects/${encodeURIComponent(project)}/records/${selection!.revisionId}`
      const [record, evidence] = await Promise.all([api<RecordData>(base), api<EvidenceData['evidence']>(base + '/evidence')])
      return { record, evidence }
    },
  })
}

const StatusBadge = ({ status }: { status: string }) =>
  <Badge variant="secondary" className={statusTones[status]}>{statuses[status]}</Badge>
const ErrorAlert = ({ message }: { message: string }) =>
  <Alert variant="destructive"><CircleAlert /><AlertDescription>{message}</AlertDescription></Alert>
const Caveat = ({ children }: { children: string }) =>
  <p className="flex gap-2 rounded-md border border-warning/20 bg-warning-surface px-3 py-2 text-sm text-warning"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{children}</p>
const Hint = ({ children }: { children: string }) => <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>
const LoadMore = ({ children, ...props }: React.ComponentProps<typeof Button>) =>
  <Button variant="outline" className="w-full" {...props}>{children}</Button>
const filters = [['ALL', '전체'], ...Object.entries(statuses)]
// Takes Tailwind's own breakpoint widths, so the review switches layout exactly where the lg and md classes do.
function useMedia(query: string) {
  const subscribe = useCallback((change: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

export default function MappingWorkbench({ project, sources, openEntity }: { project: string; sources: Source[]; openEntity: (id: string) => void }) {
  const client = useQueryClient()
  const base = `/projects/${encodeURIComponent(project)}`
  const { write } = usePermission(project)
  const [creating, setCreating] = useState(false)
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState('')
  // The sheet keeps showing the last review while it slides out after selected clears.
  const [sheetId, setSheetId] = useState(selected)
  if (selected && selected !== sheetId) setSheetId(selected)
  const wide = useMedia('(width >= 64rem)')
  const phone = useMedia('(width < 48rem)')
  const list = useInfiniteQuery({
    queryKey: ['mappings', project, status], initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Page<Mapping>>(base + '/mappings?' + new URLSearchParams({ status, after: String(pageParam) })),
    getNextPageParam: page => page.next_after || undefined,
  })
  const rows = list.data?.pages.flatMap(p => p.items) || []
  function changed(message: string) {
    toast.success(message)
    void client.invalidateQueries({ queryKey: ['mappings', project] })
    void client.invalidateQueries({ queryKey: ['mapping', project] })
    void client.invalidateQueries({ queryKey: ['mapping-audit', project] })
    void client.invalidateQueries({ queryKey: ['journal', project] })
  }
  const review = (id: string) => <Review key={id} project={project} id={id} sources={sources} wide={wide} close={() => setSelected('')} changed={changed} openEntity={openEntity} />
  return <div className="grid gap-6">
    <Card className="gap-0 py-0">
      <CardHeader className="flex flex-wrap items-start justify-between gap-4 border-b pt-6">
        <div className="grid min-w-60 flex-1 gap-1.5">
          <CardTitle><h2 className="flex items-center gap-2"><Link2 className="size-4 text-muted-foreground" />대상 연결</h2></CardTitle>
          <CardDescription>승인된 연결만 대상 식별에 사용됩니다. 원본 기록은 그대로 보존됩니다.</CardDescription>
        </div>
        <Button variant={creating ? 'outline' : 'default'} disabled={!write} onClick={() => { setCreating(!creating); setSelected('') }}>{creating ? <X /> : <Plus />}{creating ? '제안 작성 닫기' : '연결 제안 만들기'}</Button>
      </CardHeader>
      {creating && <ProposalForm project={project} sources={sources} done={item => {
        setCreating(false); setSelected(item.mapping_id); setStatus('')
        changed('연결을 제안했습니다. 양쪽 근거를 검토하고 승인 또는 거절하세요.')
      }} />}
      <div className="overflow-x-auto border-b px-6 py-3">
        {/* Radix gives single-select items radio semantics; these stay toggle buttons with aria-pressed, each its own tab stop. */}
        <ToggleGroup type="single" variant="outline" size="sm" role="group" rovingFocus={false} aria-label="연결 상태 필터"
          value={status || 'ALL'} onValueChange={value => { if (value) setStatus(value === 'ALL' ? '' : value) }}>
          {filters.map(([key, text]) => <ToggleGroupItem key={key} value={key} role="button" aria-checked={undefined} aria-pressed={(status || 'ALL') === key}>{text}</ToggleGroupItem>)}
        </ToggleGroup>
      </div>
      {list.error && <div className="px-6 pt-4"><ErrorAlert message={list.error.message} /></div>}
      <div>{rows.map(item => <Button key={item.mapping_id} type="button" variant="ghost" size={null} data-slot="mapping-row" aria-current={selected === item.mapping_id || undefined}
        className="relative h-auto w-full flex-wrap justify-start gap-x-4 gap-y-2 rounded-none border-b px-6 py-4 text-left font-normal whitespace-normal before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary before:opacity-0 last:border-b-0 focus-visible:ring-inset aria-[current]:bg-accent aria-[current]:before:opacity-100 sm:flex-nowrap"
        onClick={() => { setSelected(item.mapping_id); setCreating(false) }}>
        <StatusBadge status={item.status} />
        <span className="order-last flex min-w-0 flex-1 basis-full items-center gap-3 sm:order-none sm:basis-auto sm:gap-4">
          <IdentifierCell icon={<Database />} identifier={item.evidence.database.identifier} />
          <ArrowRight className="text-muted-foreground" />
          <IdentifierCell icon={<FileText />} identifier={item.evidence.log.identifier} />
        </span>
        <span className="ml-auto flex shrink-0 gap-x-2 text-xs text-muted-foreground tabular-nums sm:flex-col sm:items-end sm:gap-y-0.5">
          <span>v{item.version}</span><span>{stamp(item.updated_at)}</span>
        </span>
      </Button>)}</div>
      {list.isLoading && <div role="status"><span className="sr-only">연결 목록을 불러오고 있습니다…</span>
        {[0, 1, 2].map(i => <div key={i} className="flex items-center gap-4 border-b px-6 py-4 last:border-b-0"><Skeleton className="h-5 w-16 rounded-full" /><Skeleton className="h-4 flex-1" /><Skeleton className="h-4 w-24" /></div>)}</div>}
      {!list.isLoading && !list.error && !rows.length && <Empty>
        <EmptyHeader><EmptyMedia variant="icon"><Link2 /></EmptyMedia>
          <EmptyTitle>아직 {status ? statuses[status] + ' 상태의 ' : ''}연결이 없습니다</EmptyTitle>
          <EmptyDescription>DB와 로그의 식별자를 선택해 첫 연결을 제안하세요.</EmptyDescription></EmptyHeader>
      </Empty>}
      {list.hasNextPage && <div className="border-t px-6 py-4"><LoadMore disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>연결 더 보기</LoadMore></div>}
    </Card>
    {wide ? selected && review(selected) : <Sheet open={!!selected} onOpenChange={open => { if (!open) setSelected('') }}>
      <SheetContent side={phone ? 'bottom' : 'right'} showCloseButton={false} className={cn('gap-0', phone ? 'h-11/12 rounded-t-xl' : 'w-full sm:max-w-2xl')}>
        {sheetId && review(sheetId)}
      </SheetContent>
    </Sheet>}
    <p className="text-xs text-muted-foreground">판단은 로그인한 사용자 이름으로 기록됩니다. 연결 범위는 원천·이름공간·값이며, 식별자 재사용 기간에 따른 구분은 아직 지원하지 않습니다.</p>
  </div>
}

function IdentifierCell({ icon, identifier }: { icon: ReactNode; identifier: Endpoint }) {
  return <span className="flex min-w-0 flex-1 items-start gap-2 [&>svg]:mt-0.5 [&>svg]:text-muted-foreground">
    {icon}
    <span className="grid min-w-0 gap-0.5">
      <strong className="font-medium wrap-anywhere">{identifier.value}</strong>
      <span className="text-xs text-muted-foreground wrap-anywhere">{identifier.sourceId} · {identifier.namespace}</span>
    </span>
  </span>
}

function ProposalForm({ project, sources, done }: { project: string; sources: Source[]; done: (item: Mapping) => void }) {
  const [database, setDatabase] = useState<Occurrence>()
  const [log, setLog] = useState<Occurrence>()
  const [logSearch, setLogSearch] = useState('')
  const [reason, setReason] = useState('')
  const retryable = useRetryableCommand()
  const dbProof = useProof(project, database && endpoint(database))
  const logProof = useProof(project, log && endpoint(log))
  const proposal = useMutation({
    mutationFn: () => api<Mapping>(`/projects/${encodeURIComponent(project)}/mappings`, retryable({ database: endpoint(database!), log: endpoint(log!), reason })),
    onSuccess: done,
  })
  const dbSources = sources.filter(s => s.type === 'POSTGRESQL')
  const logSources = sources.filter(s => ['LOG_FILE', 'CSV'].includes(s.type))
  return <div className="grid gap-6 border-b bg-muted/40 p-4 sm:p-6">
    <p className="text-sm text-muted-foreground">같은 업무 대상을 가리키는 식별자 두 개를 선택하세요. 문자열이 같아도 연결 근거를 확인해야 합니다.</p>
    <div className="grid gap-4 lg:grid-cols-2">
      <IdentifierPicker project={project} title="DB 식별자" sources={dbSources} selected={database} choose={setDatabase} />
      <IdentifierPicker project={project} title="로그 식별자" sources={logSources} selected={log} choose={setLog} initialSearch={logSearch} />
    </div>
    {database && <Button variant="secondary" className="h-auto max-w-full justify-self-start py-2 text-left whitespace-normal wrap-anywhere" onClick={() => { setLog(undefined); setLogSearch(database.value) }}><Search />로그에서 같은 값 찾기: {database.value}</Button>}
    {(database || log) && <div className="grid gap-4 xl:grid-cols-2">
      <ProofCard title="DB 관측 근거" selection={database && endpoint(database)} proof={dbProof.data} error={dbProof.error?.message} sources={sources} />
      <ProofCard title="로그 근거" selection={log && endpoint(log)} proof={logProof.data} error={logProof.error?.message} sources={sources} />
    </div>}
    <form onSubmit={e => { e.preventDefault(); proposal.mutate() }} className="grid gap-2">
      <Label htmlFor="proposal-reason">이 두 식별자가 같은 대상을 가리키는 근거</Label>
      <Textarea id="proposal-reason" aria-describedby="proposal-reason-help" required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} placeholder="예: 결제 로그의 order_id는 주문 DB의 id를 그대로 기록합니다." className="min-h-24 bg-card" />
      <p id="proposal-reason-help" className="text-xs text-muted-foreground">선택한 기록 버전과 근거가 함께 보존됩니다.</p>
      {proposal.error && <ErrorAlert message={proposal.error.message} />}
      <div className="flex justify-end pt-2"><Button disabled={!dbProof.data || !logProof.data || !reason.trim() || proposal.isPending}>연결 제안 저장</Button></div>
    </form>
  </div>
}

function IdentifierPicker({ project, title, sources, selected, choose, initialSearch = '' }: {
  project: string; title: string; sources: Source[]; selected?: Occurrence; choose: (row: Occurrence | undefined) => void; initialSearch?: string
}) {
  const [sourceId, setSourceId] = useState(sources[0]?.source_id || '')
  const [draft, setDraft] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch)
  useEffect(() => { setDraft(initialSearch); setSearch(initialSearch) }, [initialSearch])
  const source = sourceId || sources[0]?.source_id || ''
  const query = useInfiniteQuery({
    queryKey: ['identifier-picker', project, source, search], enabled: !!source, initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Page<Occurrence>>(`/projects/${encodeURIComponent(project)}/identifiers?` + new URLSearchParams({ source, value: search, after: String(pageParam) })),
    getNextPageParam: page => page.next_after || undefined,
  })
  function searchSubmit(e: FormEvent) { e.preventDefault(); choose(undefined); setSearch(draft) }
  const sourceField = useId()
  return <Card className="min-w-0 gap-4 py-4 shadow-none">
    <CardHeader className="px-4"><CardTitle><h3>{title}</h3></CardTitle></CardHeader>
    <CardContent className="grid gap-4 px-4">
      <div className="grid gap-2 *:data-[slot=native-select-wrapper]:w-full">
        <Label htmlFor={sourceField}>{title} 원천</Label>
        <NativeSelect id={sourceField} className="bg-card" value={source} onChange={e => { setSourceId(e.target.value); choose(undefined) }}>
          {!sources.length && <NativeSelectOption value="">사용 가능한 원천 없음</NativeSelectOption>}{sources.map(s => <NativeSelectOption key={s.source_id} value={s.source_id}>{s.name}</NativeSelectOption>)}</NativeSelect>
      </div>
      <form className="flex gap-2" onSubmit={searchSubmit}>
        <Input aria-label={title + ' 값 검색'} value={draft} onChange={e => setDraft(e.target.value)} placeholder="정확한 식별자 값 (전체는 비워두세요)" maxLength={4096} className="bg-card" />
        <Button variant="outline" disabled={!source}><Search />검색</Button>
      </form>
      {query.error && <ErrorAlert message={query.error.message} />}
      <div className="-m-1 grid max-h-72 gap-2 overflow-y-auto p-1">
        {query.data?.pages.flatMap(p => p.items).map(row => <Button key={row.sequence} type="button" variant="outline" size={null}
          className="relative h-auto w-full flex-col items-stretch gap-1 py-2.5 pr-9 pl-3 text-left font-normal whitespace-normal aria-pressed:border-primary aria-pressed:bg-accent dark:aria-pressed:border-primary dark:aria-pressed:bg-accent"
          aria-pressed={selected?.sequence === row.sequence} onClick={() => choose(row)}>
          <span className="flex flex-wrap items-baseline justify-between gap-x-2"><strong className="font-medium wrap-anywhere">{row.value}</strong><span className="text-xs text-muted-foreground wrap-anywhere">{row.namespace} · {row.field_path}</span></span>
          <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-muted-foreground tabular-nums"><span>{row.record.event_type}</span><span>{stamp(row.record.time.at || row.record.time.from)}</span></span>
          {selected?.sequence === row.sequence && <Check className="absolute top-3 right-3 text-primary" />}
        </Button>)}
        {query.isLoading && <Hint>식별자를 불러오는 중…</Hint>}
        {!query.isLoading && !query.error && !query.data?.pages[0]?.items.length && <Hint>식별자가 없습니다. 원천의 식별자 필드 설정과 수집 상태를 확인하세요.</Hint>}
      </div>
      {query.hasNextPage && <LoadMore disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>식별자 더 보기</LoadMore>}
    </CardContent>
  </Card>
}

function ProofCard({ title, selection, proof, error, sources }: { title: string; selection?: Endpoint; proof?: EvidenceData; error?: string; sources: Source[] }) {
  return <Card className="min-w-0 gap-4 py-4 shadow-none">
    <CardHeader className="px-4"><CardTitle><h3>{title}</h3></CardTitle></CardHeader>
    <CardContent className="grid gap-4 px-4">
      {!selection ? <Hint>식별자를 선택하세요.</Hint> : <>
        <div className="grid gap-1 wrap-anywhere">
          <strong className="text-lg font-semibold">{selection.value}</strong>
          <span className="text-sm text-muted-foreground">{sources.find(s => s.source_id === selection.sourceId)?.name || selection.sourceId}</span>
          <code className="font-mono text-xs text-muted-foreground">{selection.namespace} · {selection.fieldPath}</code>
          <span className="text-xs text-muted-foreground">근거 버전 <code className="font-mono">{selection.revisionId}</code></span>
        </div>
        {error ? <ErrorAlert message={error} /> : !proof ? <Hint>원본 근거를 확인하고 있습니다…</Hint> : <>
          <dl className="grid grid-cols-3 gap-x-4 gap-y-2 text-sm [&_dd]:col-span-2 [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground">
            <dt>시간 의미</dt><dd>{timeLabels[proof.record.time.basis] || proof.record.time.basis}</dd>
            <dt>기록의 시각</dt><dd className="tabular-nums">{proof.record.time.shape === 'UNKNOWN' ? '시각 미상' : stamp(proof.record.time.at || proof.record.time.from)}{proof.record.time.to && ' ~ ' + stamp(proof.record.time.to)}</dd>
            <dt>수집 시각</dt><dd className="tabular-nums">{stamp(proof.record.observed_at)}</dd>
          </dl>
          {proof.record.kind === 'STATE_SNAPSHOT' && <Caveat>이 DB 값은 수집 당시의 상태입니다. 이전 변경 이력 전체를 의미하지 않습니다.</Caveat>}
          {proof.record.provenance.quality_flags.includes('TIME_UNKNOWN') && <Caveat>발생 시각을 확인할 수 없는 기록입니다.</Caveat>}
          <div className="grid gap-2"><h4 className="text-sm font-medium">관측 내용</h4><Payload value={proof.record.payload} /></div>
          <details className="group">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden"><ChevronRight className="size-4 transition-transform group-open:rotate-90" />원본과 무결성 확인</summary>
            <div className="mt-3 grid gap-2">
              <p className="flex items-center gap-1.5 text-sm text-success"><Check className="size-4" />원본 체크섬 확인 완료</p>
              <code className="font-mono text-xs break-all text-muted-foreground">{proof.evidence.checksum}</code>
              <Payload value={proof.evidence.raw} />
            </div>
          </details>
        </>}
      </>}
    </CardContent>
  </Card>
}

// wrap-anywhere keeps Radix's table-display viewport from growing wider than the card on long unbroken values.
const Payload = ({ value }: { value: unknown }) =>
  <ScrollArea className="rounded-md border bg-muted *:data-[slot=scroll-area-viewport]:max-h-80">
    <pre className="p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{JSON.stringify(value, null, 2)}</pre>
  </ScrollArea>

function Review({ project, id, sources, wide, close, changed, openEntity }: {
  project: string; id: string; sources: Source[]; wide: boolean; close: () => void; changed: (message: string) => void; openEntity: (id: string) => void
}) {
  const base = `/projects/${encodeURIComponent(project)}`
  const { review } = usePermission(project)
  const [decision, setDecision] = useState<{ action: string; version: number }>()
  const [reason, setReason] = useState('')
  const retryable = useRetryableCommand()
  const panel = useRef<HTMLElement>(null)
  const detail = useQuery({ queryKey: ['mapping', project, id], queryFn: () => api<Mapping>(base + `/mappings/${id}`) })
  const audit = useQuery({ queryKey: ['mapping-audit', project, id], queryFn: () => api<AuditEvent[]>(base + `/mapping-events?mappingId=${id}`) })
  const mapping = detail.data
  const loaded = !!mapping
  // Only the inline review carries the ref; the sheet opens over the list and leaves its scroll position alone.
  useEffect(() => { if (loaded) panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [loaded])
  const dbProof = useProof(project, mapping?.evidence.database.identifier)
  const logProof = useProof(project, mapping?.evidence.log.identifier)
  const mutation = useMutation({
    mutationFn: () => {
      const init = retryable({ action: decision!.action, reason }, decision!.version)
      return api<Mapping>(base + `/mappings/${id}/decisions`, { ...init, headers: { ...init.headers, 'If-Match': String(decision!.version) } })
    },
    onSuccess: item => { setDecision(undefined); setReason(''); changed(`연결을 ${statuses[item.status]}했습니다.`) },
    onError: () => { void detail.refetch(); void audit.refetch() },
  })
  const proofAvailable = !!dbProof.data && !!logProof.data
  const approved = mapping?.status === 'APPROVED'
  const choices = !review || decision ? [] : mapping?.status === 'PROPOSED' ? ['REJECT', 'APPROVE'] : approved ? ['WITHDRAW'] : []
  const badge = mapping && <StatusBadge status={mapping.status} />
  const description = '원천과 이름공간이 다른 식별자를 같은 DB 대상에 연결합니다.'
  const closeButton = <Button variant="ghost" size="icon" className="shrink-0" aria-label="연결 검토 닫기" onClick={close}><X /></Button>

  const body = <>
    {detail.error && <ErrorAlert message={detail.error.message} />}
    {detail.isLoading && <div role="status" className="grid gap-4"><span className="sr-only">연결을 불러오는 중…</span>
      <Skeleton className="h-20" /><div className="grid gap-4 xl:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div></div>}
    {mapping && <>
      <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
        <div className="grid min-w-0 gap-1"><dt className="text-xs text-muted-foreground">대상</dt><dd><code className="font-mono text-xs wrap-anywhere">{mapping.entity_id}</code></dd></div>
        <div className="grid gap-1"><dt className="text-xs text-muted-foreground">판단 버전</dt><dd className="tabular-nums">v{mapping.version}</dd></div>
      </dl>
      <div className="grid gap-1 rounded-lg bg-muted p-4">
        <p className="text-xs font-medium text-muted-foreground">최근 판단 이유</p>
        <p className="text-sm whitespace-pre-wrap wrap-anywhere">{mapping.reason}</p>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <ProofCard title="DB 관측 근거" selection={mapping.evidence.database.identifier} proof={dbProof.data} error={dbProof.error?.message} sources={sources} />
        <ProofCard title="로그 근거" selection={mapping.evidence.log.identifier} proof={logProof.data} error={logProof.error?.message} sources={sources} />
      </div>
      {approved && <p className="flex items-start gap-2 rounded-lg border border-success/20 bg-success-surface p-4 text-sm text-success"><Check className="mt-0.5 size-4 shrink-0" />이 로그 식별자는 위 DB 대상에 연결되어 있습니다. 같은 원천·이름공간·값의 기록에 적용되며, 철회하면 대상 식별에서 제외됩니다.</p>}
      <section className="grid gap-4">
        <h3 className="text-sm font-semibold">연결 판단 이력</h3>
        {audit.error && <ErrorAlert message={audit.error.message} />}
        <ol>{audit.data?.map(event => <li key={event.record_id} className="group flex gap-3">
          <span aria-hidden="true" className="flex flex-col items-center">
            <span className="mt-1.5 size-2.5 shrink-0 rounded-full border-2 border-primary bg-background" />
            <span className="mt-1 w-px flex-1 bg-border group-last:hidden" />
          </span>
          <div className="grid min-w-0 flex-1 gap-1.5 pb-6 group-last:pb-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
              <StatusBadge status={event.payload.to_status} /><span>v{event.aggregate.version} · <time dateTime={event.recorded_at}>{stamp(event.recorded_at)}</time></span>
            </div>
            <p className="text-sm whitespace-pre-wrap wrap-anywhere">{event.payload.reason}</p>
            <p className="text-xs text-muted-foreground">결정자: {event.actor.display_name || event.actor.id}</p>
          </div>
        </li>)}</ol>
      </section>
    </>}
  </>

  const footer = mapping && (decision || approved || choices.length > 0) && <div className="grid w-full gap-4">
    {decision && <form className="grid gap-2" onSubmit={e => { e.preventDefault(); mutation.mutate() }}>
      <Label htmlFor="decision-reason">{actions[decision.action]} 이유 · 검토한 버전 v{decision.version}</Label>
      <Textarea id="decision-reason" aria-describedby="decision-reason-help" autoFocus required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} placeholder="원본에서 확인한 내용과 판단 이유를 남겨주세요." className="min-h-24" />
      <p id="decision-reason-help" className="text-xs text-muted-foreground">판단은 로그인한 사용자 이름으로 기록됩니다.</p>
      {decision.action === 'WITHDRAW' && <Caveat>철회 이후 이 연결은 대상 식별에서 제외되며, 승인과 철회 이력은 보존됩니다.</Caveat>}
      {mapping.version !== decision.version && <ErrorAlert message="다른 요청으로 상태가 변경되었습니다. 취소 후 최신 근거를 확인하세요." />}
      {mutation.error && <ErrorAlert message={mutation.error.message} />}
      <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setDecision(undefined)}>취소</Button>
        <Button disabled={mutation.isPending || !reason.trim() || mapping.version !== decision.version}>{actions[decision.action]} 확정</Button></div>
    </form>}
    {(approved || choices.length > 0) && <div className="flex flex-wrap items-center gap-2">
      {approved && <Button variant="outline" onClick={() => openEntity(mapping.entity_id)}>대상 타임라인 · 라벨링 열기 <ArrowRight /></Button>}
      {choices.length > 0 && <div className="ml-auto flex gap-2">{choices.map(action =>
        <Button key={action} variant={action === 'APPROVE' ? 'default' : 'outline'} disabled={mutation.isPending || (action === 'APPROVE' && !proofAvailable)}
          onClick={() => { setDecision({ action, version: mapping.version }); setReason(''); mutation.reset() }}>연결 {actions[action]}</Button>)}</div>}
    </div>}
  </div>

  if (wide) return <section ref={panel} className="scroll-mt-20">
    <Card className="gap-0 py-0">
      <CardHeader className="border-b pt-6">
        <CardTitle className="flex items-center gap-2"><h2>연결 근거 검토</h2>{badge}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction>{closeButton}</CardAction>
      </CardHeader>
      <CardContent className="grid gap-6 py-6">{body}</CardContent>
      {footer && <CardFooter className="border-t pb-6">{footer}</CardFooter>}
    </Card>
  </section>
  return <>
    <SheetHeader className="flex-row items-start gap-2 border-b">
      <div className="grid min-w-0 flex-1 gap-1.5">
        <div className="flex items-center gap-2"><SheetTitle>연결 근거 검토</SheetTitle>{badge}</div>
        <SheetDescription>{description}</SheetDescription>
      </div>
      {closeButton}
    </SheetHeader>
    <div className="grid min-h-0 flex-1 content-start gap-6 overflow-y-auto p-4">{body}</div>
    {footer && <SheetFooter className="border-t">{footer}</SheetFooter>}
  </>
}
