import { useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ArrowUpRight, ChevronRight, Layers3, Network, Search, X } from 'lucide-react'
import { api } from './api'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Card } from '@/components/ui/card'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { FlowChart } from './FlowChart'
import { makeFlow, resolveDestinations } from './resource-flow'
import type { ApprovedMapping, Destination } from './resource-flow'
import { brief, displayTime, fieldProfile, models, kindNames } from './resource-model'
import type { HistoryPage, HistoryRecord, Source } from './resource-model'

type Props = {
  project: string; sources: Source[]; total: number; openEntity: (id: string) => void
  openObject: (id: string) => void; targets: Map<string, Destination[]>; action: (row: HistoryRecord) => React.ReactNode
}
const date = (value: string) => new Date(value).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23' })
const code = 'max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere'

export default function ResourceExplorer({ project, sources, total, openEntity, openObject, targets, action }: Props) {
  const [source, setSource] = useState(''), [focus, setFocus] = useState(''), [search, setSearch] = useState('')
  const [detail, setDetail] = useState<HistoryRecord>()
  const [day, setDay] = useState('')
  const base = '/projects/' + project
  const timeline = useInfiniteQuery({
    queryKey: ['timeline', project, source],
    initialPageParam: { snapshot: '', cursor: '' },
    queryFn: ({ pageParam }) => api<HistoryPage>(base + '/timeline?' + new URLSearchParams({ source, ...pageParam, limit: '100' })),
    getNextPageParam: p => p.next_cursor ? { snapshot: p.snapshot_id, cursor: p.next_cursor } : undefined,
  })
  const approved = useInfiniteQuery({
    queryKey: ['mappings', project, 'APPROVED', 'explore'], initialPageParam: 0,
    queryFn: ({ pageParam }) => api<{ items: ApprovedMapping[]; next_after: number }>(base + '/mappings?status=APPROVED&limit=100&after=' + pageParam),
    getNextPageParam: p => p.next_after || undefined,
  })
  const loaded = useMemo(() => timeline.data?.pages.flatMap(p => p.items) ?? [], [timeline.data])
  const days = new Map<string, number>()
  for (const row of loaded) {
    const key = localDay(displayTime(row))
    days.set(key, (days.get(key) ?? 0) + 1)
  }
  const rows = useMemo(() => day ? loaded.filter(r => localDay(displayTime(r)) === day) : loaded, [loaded, day])
  const flow = useMemo(() => {
    const destinations = resolveDestinations(rows, approved.data?.pages.flatMap(p => p.items) ?? [])
    targets.forEach((list, id) => destinations.set(id, [...(destinations.get(id) ?? []), ...list]))
    return makeFlow(rows, sources, destinations)
  }, [rows, sources, approved.data, targets])
  const active = flow.columns.flat().find(node => node.id === focus)
  const selected = rows.filter(row => (!active || active.rows.has(row.revision_id)) && (!search.trim() ||
    [row.event_type, row.source.id, brief(row), ...(row.identifiers ?? []).map(id => id.value)].some(s => s.toLowerCase().includes(search.trim().toLowerCase()))))
  const bySource = new Map(sources.map(s => [s.source_id, s]))
  const error = timeline.error || approved.error
  const [page, setPage] = useState(0)
  const current = Math.min(page, Math.max(0, Math.ceil(selected.length / 10) - 1))
  return <div className="grid min-w-0 gap-5">
    <Card className="min-w-0 gap-4 p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 *:data-[slot=native-select-wrapper]:max-w-full">
        <div className="flex items-center gap-2"><Network className="size-5 text-primary" />
          <h2 className="font-semibold">기록 연결도</h2><Badge variant="secondary">{rows.length.toLocaleString()}건 조회</Badge>
        </div>
        <NativeSelect value={source} aria-label="탐색할 원천" className="max-w-60" onChange={e => { setSource(e.target.value); setFocus(''); setDay(''); setSearch(''); setPage(0) }}>
          <NativeSelectOption value="">모든 원천 · {total.toLocaleString()}건</NativeSelectOption>
          {sources.map(s => <NativeSelectOption key={s.source_id} value={s.source_id}>{s.name}</NativeSelectOption>)}
        </NativeSelect>
      </div>
      {loaded.length > 0 && <DayStrip days={days} day={day} choose={value => { setDay(value); setFocus(''); setPage(0) }} />}
      {error && <p role="alert" className="text-destructive">{error.message}</p>}
      {timeline.isLoading || approved.isLoading ? <p role="status">연결을 확인하고 있습니다…</p> :
        !rows.length ? <p className="py-12 text-center text-muted-foreground">이 범위에는 표시할 수집 기록이 없습니다.</p> :
          <FlowChart flow={flow} active={active} select={id => { setFocus(id); setPage(0) }} />}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>불러온 기록과 승인 내역 기준입니다. 굵은 선일수록 기록이 많고 점선은 연결을 확인하지 못한 기록입니다.</span>
        {timeline.hasNextPage && <Button variant="outline" size="sm" disabled={timeline.isFetching} onClick={() => void timeline.fetchNextPage()}>기록 더 불러오기</Button>}
        {approved.hasNextPage && <Button variant="outline" size="sm" disabled={approved.isFetching} onClick={() => void approved.fetchNextPage()}>승인 내역 더 보기</Button>}
      </div>
    </Card>
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-5">
      <Card className="min-w-0 gap-0 py-0 xl:col-span-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <h2 className="flex items-center gap-2 font-semibold">관련 기록 <Badge variant="secondary">{selected.length}</Badge></h2>
          <div className="relative min-w-0 grow sm:max-w-68"><Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input aria-label="기록 검색" className="pl-9" placeholder="이벤트, 식별자, 메시지 검색" value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} /></div>
          {active && <div className="flex w-full flex-wrap gap-2">
            <Button size="sm" variant="secondary" className="max-w-full" onClick={() => setFocus('')}><span className="truncate">{active.name}</span><X /></Button>
            {active.entityId && <Button variant="outline" size="sm" onClick={() => openEntity(active.entityId!)}>대상 타임라인 <ArrowUpRight /></Button>}
            {!active.entityId && !active.pending && flow.columns[2].includes(active) &&
              <Button variant="outline" size="sm" onClick={() => openObject(active.id)}>객체 관계와 이력 <ArrowUpRight /></Button>}
          </div>}
        </div>
        {!selected.length && <p className="p-6 text-muted-foreground">선택한 조건에 맞는 기록이 없습니다.</p>}
        <ul className="divide-y">{selected.slice(current * 10, current * 10 + 10).map(row => <li key={row.revision_id}>
          <Button variant="ghost" className="h-auto w-full justify-start gap-3 rounded-none p-4 text-left" onClick={() => setDetail(row)}>
            <span className="flex min-w-0 flex-1 flex-col gap-1"><span className="truncate">{brief(row)}</span>
              <span className="truncate text-xs font-normal text-muted-foreground">{bySource.get(row.source.id)?.name} · {kindNames[row.kind]}</span></span>
            <span className="text-right text-xs font-normal text-muted-foreground">{localDay(displayTime(row))}<br />{row.time.shape === 'UNKNOWN' ? '관측 기준' : row.time.shape === 'INTERVAL' ? '날짜 구간' : timeFormatter.format(new Date(displayTime(row)))}</span>
            <ChevronRight className="text-muted-foreground" />
          </Button>
        </li>)}</ul>
        {selected.length > 10 && <div className="flex items-center justify-between border-t p-3">
          <Button variant="outline" size="sm" disabled={!current} onClick={() => setPage(current - 1)}>이전</Button>
          <span className="text-xs tabular-nums">{current + 1} / {Math.ceil(selected.length / 10)}</span>
          <Button variant="outline" size="sm" disabled={(current + 1) * 10 >= selected.length} onClick={() => setPage(current + 1)}>다음</Button>
        </div>}
      </Card>
      <Card className="min-w-0 gap-3 p-4 xl:col-span-2">
        <h2 className="flex items-center gap-2 font-semibold"><Layers3 className="size-4 text-primary" />관측한 필드</h2>
        <p className="text-xs text-muted-foreground">원천과 유형별로 값이 있는 기록 수와 실제 데이터 형식을 표시합니다.</p>
        <Profiles rows={selected} sources={bySource} />
      </Card>
    </div>
    {detail && <RecordSheet base={base} record={detail} close={() => setDetail(undefined)}>{action(detail)}</RecordSheet>}
  </div>
}

function Profiles({ rows, sources }: { rows: HistoryRecord[]; sources: Map<string, Source> }) {
  const groups = new Map<string, HistoryRecord[]>()
  for (const r of rows) {
    const key = r.source.id + '/' + r.kind
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(r)
  }
  return <div className="max-h-150 divide-y overflow-auto">{[...groups].map(([key, records], i) => {
    const first = records[0], source = sources.get(first.source.id)
    const profile = fieldProfile(records)
    return <details key={key} open={i === 0} className="py-3">
      <summary className="cursor-pointer text-sm font-medium wrap-anywhere">{source?.name ?? first.source.id} · {kindNames[first.kind]} ({records.length})</summary>
      <p className="my-3 text-xs text-muted-foreground">{models[first.source.type]?.description}</p>
      {profile.map(([field, info]) => <div key={field} className="mb-3 grid gap-1">
        <div className="flex items-center justify-between gap-2 text-xs"><code className="truncate" title={field}>{field}</code>
          <span className="shrink-0 text-muted-foreground">{[...info.types].join(' · ')}　{info.count}/{records.length}</span></div>
        <svg aria-hidden className="h-1 w-full rounded-full bg-muted" viewBox="0 0 100 1" preserveAspectRatio="none"><rect width={100 * info.count / records.length} height="1" className="fill-chart-2" /></svg>
        <span className="truncate text-xs text-muted-foreground">{info.example}</span>
      </div>)}
    </details>
  })}</div>
}

export function RecordSheet({ base, record, close, children }: { base: string; record: HistoryRecord; close: () => void; children?: React.ReactNode }) {
  const evidence = useQuery({ queryKey: ['explorer-evidence', base, record.revision_id], queryFn: () => api(base + '/records/' + record.revision_id + '/evidence') })
  return <Sheet open onOpenChange={open => { if (!open) close() }}>
    <SheetContent className="w-full gap-4 overflow-y-auto pb-6 sm:max-w-xl">
      <SheetHeader className="border-b"><SheetTitle className="pr-8 wrap-anywhere">{record.event_type}</SheetTitle>
        <SheetDescription>{kindNames[record.kind]} · {date(displayTime(record))} {record.time.shape === 'UNKNOWN' ? '(관측 시각)' : record.time.basis}</SheetDescription>
      </SheetHeader>
      <div className="grid min-w-0 gap-4 px-4">
        {children}
        <h3 className="font-medium">구성된 기록</h3><pre className={code}>{JSON.stringify(record, null, 2)}</pre>
        <h3 className="font-medium">원본과 체크섬</h3>
        <pre className={code}>{evidence.error?.message || (evidence.data ? JSON.stringify(evidence.data, null, 2) : '원본 확인 중…')}</pre>
      </div>
    </SheetContent>
  </Sheet>
}

const dayFormatter = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' })
const timeFormatter = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'medium', hourCycle: 'h23' })
const localDay = (value: string) => dayFormatter.format(new Date(value))
function DayStrip({ days, day, choose }: { days: Map<string, number>; day: string; choose: (value: string) => void }) {
  const peak = Math.max(...days.values())
  return <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center">
    <div role="group" aria-label="기록 날짜" className="flex min-w-0 items-center gap-2 overflow-x-auto pb-1 lg:flex-1">
      <Button size="sm" variant={day ? 'outline' : 'default'} aria-pressed={!day} onClick={() => choose('')}>전체 날짜</Button>
      {[...days].map(([key, count]) => <Button key={key} size="sm" variant={day === key ? 'default' : 'secondary'} aria-pressed={day === key}
        className="h-9 gap-2 tabular-nums" onClick={() => choose(day === key ? '' : key)}>
        <svg aria-hidden viewBox="0 0 6 20" className="h-5 w-1.5!"><rect width="6" height="20" rx="2" className="fill-current opacity-15" />
          <rect y={18 - 18 * count / peak} width="6" height={2 + 18 * count / peak} rx="2" className="fill-current" /></svg>
        {key}<span className="opacity-75">{count}건</span>
      </Button>)}
    </div>
    <span className="text-xs text-muted-foreground">현지 날짜 · 시각 미상은 관측일 기준</span>
  </div>
}
