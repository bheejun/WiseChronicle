import { useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowDown, ArrowRight, Box, Boxes, Network, Pencil, Plus, X } from 'lucide-react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from './api'
import { useStudioWrite } from './studio-types'
import type { Catalog, Field, Link, LinkPage, Resource, StudioPage } from './studio-types'
import type { HistoryRecord } from './resource-model'
import { RecordSheet } from './ResourceExplorer'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { cn } from '@/lib/utils'

const fieldTypes = { TEXT: '문자', NUMBER: '숫자', BOOLEAN: '참 / 거짓', DATE: '날짜' }
const forms = { type: '유형 만들기', object: '객체 등록', edit: '객체 수정', edge: '관계 추가', end: '관계 종료' }
type Mode = keyof typeof forms
type Props = { catalog: Catalog; selected: string; select: (id: string) => void; base: string; admin: boolean; navigate: (tab: StudioPage) => void }

export function LinkedRecord({ base, revision, close, children }: { base: string; revision: string; close: () => void; children?: React.ReactNode }) {
  const record = useQuery({ queryKey: ['linked-record', base, revision], queryFn: () => api<HistoryRecord>(base + '/records/' + revision) })
  if (record.data) return <RecordSheet base={base} record={record.data} close={close}>{children}</RecordSheet>
  return <Dialog open onOpenChange={close}><DialogContent><DialogTitle>기록 조회</DialogTitle><DialogDescription>{record.error?.message || '근거를 불러오고 있습니다…'}</DialogDescription></DialogContent></Dialog>
}

export function ObjectManager({ catalog, selected, select, base, admin, navigate }: Props) {
  const [mode, setMode] = useState<Mode>(), [type, filter] = useState('')
  const [query, search] = useState(''), [revision, inspect] = useState(''), [edge, setEdge] = useState('')
  const objects = catalog.objects.filter(o => (!type || type === o.type_id) && (o.name + ' ' + o.code).toLowerCase().includes(query.trim().toLowerCase()))
  const current = objects.find(o => o.id === selected) ?? objects[0]
  const definition = catalog.types.find(t => t.id === current?.type_id)
  const links = useInfiniteQuery({
    queryKey: ['studio-links', base, 'object', current?.id], enabled: !!current, initialPageParam: 0,
    queryFn: ({ pageParam }) => api<LinkPage>(base + '/studio/links?status=APPROVED&objectId=' + current.id + '&before=' + pageParam),
    getNextPageParam: p => p.next_before || undefined,
  })
  const records = (links.data?.pages.flatMap(p => p.items) ?? []).sort((a, b) => {
    const time = (l: Link) => Date.parse(l.evidence.time.at || l.evidence.time.from || l.evidence.observed_at)
    return time(a) - time(b)
  })
  const neighbors = catalog.relations.filter(r => r.subject === current?.id || r.target === current?.id)
  return <div className="grid min-w-0 gap-5 lg:grid-cols-3">
    <Card className="min-w-0 gap-4 self-start p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold"><Boxes className="size-4" />객체 유형</h2>
        {admin && <Button variant="outline" size="sm" onClick={() => setMode('type')}><Plus />유형 만들기</Button>}</div>
      <div className="flex flex-wrap gap-2">{[{ id: '', name: '전체' }, ...catalog.types].map(t =>
        <Button key={t.id} size="sm" className="max-w-full" variant={type === t.id ? 'default' : 'secondary'} onClick={() => { filter(t.id); select('') }}>
          <span className="truncate">{t.name}</span>{catalog.objects.filter(o => !t.id || t.id === o.type_id).length}</Button>)}</div>
      {type && <div className="flex flex-wrap gap-1">{catalog.types.find(t => t.id === type)?.fields.map(f =>
        <Badge variant="outline" key={f.name} className="whitespace-normal wrap-anywhere">{f.name}{f.required ? '*' : ''} · {fieldTypes[f.type]}</Badge>)}</div>}
      <Input value={query} onChange={e => search(e.target.value)} placeholder="이름 또는 코드 검색" aria-label="객체 검색" />
      <div className="grid max-h-80 gap-1 overflow-auto">
        {objects.map(o => <Button key={o.id} variant={o.id === current?.id ? 'secondary' : 'ghost'} aria-pressed={o.id === current?.id}
          className="h-auto min-w-0 justify-start gap-3 p-3" onClick={() => select(o.id)}>
          <Box className="text-primary" /><span className="min-w-0 truncate">{o.name}</span><code className="ml-auto max-w-28 truncate text-xs text-muted-foreground">{o.code}</code>
        </Button>)}
      </div>
      {admin && <Button disabled={!catalog.types.length} onClick={() => setMode('object')}><Plus />객체 등록</Button>}
    </Card>
    <div className="grid min-w-0 gap-5 self-start lg:col-span-2">
      {!current ? <Card className="p-8 text-center text-muted-foreground">{catalog.objects.length ? '조건에 맞는 객체가 없습니다.' : '유형을 만든 뒤 업무에 사용하는 객체를 등록하세요.'}</Card> : <>
        <Card className="gap-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1"><Badge variant="secondary" className="whitespace-normal wrap-anywhere">{definition?.name}</Badge>
              <h2 className="text-xl font-semibold wrap-anywhere">{current.name}</h2><p className="font-mono text-xs text-muted-foreground wrap-anywhere">{current.code} · v{current.version}</p></div>
            {admin && <Button size="sm" variant="outline" onClick={() => setMode('edit')}><Pencil />수정</Button>}
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">{definition?.fields.map(f => <div key={f.name} className="min-w-0 rounded-lg bg-muted/60 p-3">
            <dt className="text-xs text-muted-foreground wrap-anywhere">{f.name}</dt><dd className="mt-1 font-medium wrap-anywhere">{String(current.attributes[f.name] ?? '—')}</dd></div>)}</dl>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            <h3 className="flex items-center gap-2 font-semibold"><Network className="size-4" />관계 · 역참조 {neighbors.length}</h3>
            {admin && <Button size="sm" variant="outline" disabled={catalog.objects.length < 2} onClick={() => setMode('edge')}><Plus />관계 추가</Button>}
          </div>
          {!neighbors.length && <p className="text-sm text-muted-foreground">연결된 다른 객체가 없습니다.</p>}
          {neighbors.map(r => <div className="flex items-center gap-2" key={r.id}>
            <div className="flex min-w-0 flex-1 flex-col items-center gap-2 rounded-xl border bg-muted/20 p-3 sm:flex-row">
              {[r.subject, r.target].map((id, i) => <div key={id} className="contents">
                {i === 1 && <span className="flex min-w-0 flex-col items-center gap-2 text-xs text-muted-foreground sm:max-w-44 sm:flex-row">
                  <span className="wrap-anywhere">{r.predicate}</span><ArrowRight className="hidden size-4 shrink-0 sm:block" /><ArrowDown className="size-4 sm:hidden" /></span>}
                <Button className={cn('w-full min-w-0 flex-1 sm:w-auto', id === current.id && 'pointer-events-none')} variant={id === current.id ? 'default' : 'outline'}
                  onClick={() => { filter(''); search(''); select(id) }}><span className="truncate">{catalog.objects.find(o => o.id === id)?.name}</span></Button>
              </div>)}
            </div>
            {admin && <Button variant="ghost" size="icon-sm" aria-label="관계 종료" onClick={() => { setEdge(r.id); setMode('end') }}><X /></Button>}
          </div>)}
        </Card>
        <Card className="min-w-0 gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">승인된 연결 이력 · {records.length}</h3>
            <Button variant="outline" size="sm" onClick={() => navigate('explore')}>자원 탐색 <ArrowRight /></Button></div>
          {links.error && <p role="alert" className="text-destructive">{links.error.message}</p>}
          {links.isLoading && <p role="status">승인 이력을 불러오고 있습니다…</p>}
          {links.isSuccess && !records.length && <p className="text-muted-foreground">자원 탐색에서 관련 기록을 선택하고 이 객체에 연결하세요.</p>}
          {records.map(l => <Button key={l.id} variant="ghost" className="h-auto min-w-0 flex-wrap justify-start border-l-2 border-primary px-3 py-2 text-left"
            onClick={() => inspect(l.revision_id)}><span className="truncate">{l.evidence.event_type}</span><Badge variant="secondary" className="max-w-full whitespace-normal wrap-anywhere">{l.label_name || '객체 연결'}</Badge>
            {l.evidence.object_version !== current.version && <Badge variant="outline">객체 변경 · 재검토</Badge>}
            <span className="w-full truncate text-xs font-normal text-muted-foreground">{l.evidence.source_id} · {new Date(l.evidence.time.at || l.evidence.time.from || l.evidence.observed_at).toLocaleString('ko-KR')}</span></Button>)}
          {links.hasNextPage && <Button variant="outline" disabled={links.isFetching} onClick={() => void links.fetchNextPage()}>이 객체의 승인 이력 더 보기</Button>}
        </Card>
      </>}
    </div>
    {revision && <LinkedRecord revision={revision} base={base} close={() => inspect('')} />}
    {mode && <ObjectForm mode={mode} base={base} catalog={catalog} current={current} edge={edge} initialType={type} close={() => setMode(undefined)} />}
  </div>
}

function ObjectForm({ mode, base, catalog, current, edge, initialType, close }: {
  mode: Mode; base: string; catalog: Catalog; current?: Resource; edge: string; initialType: string; close: () => void
}) {
  const save = useStudioWrite(base)
  const edit = mode === 'edit' ? current : undefined
  const [type, setType] = useState(edit?.type_id || initialType || catalog.types[0]?.id)
  const [fields, setFields] = useState<Field[]>([])
  const definition = catalog.types.find(t => t.id === type)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const name = form.get('name')
    let path: string, data: unknown
    if (mode === 'type') {
      path = '/types'; data = { name, fields }
    } else if (mode === 'edge') {
      path = '/relations'; data = { subject: current?.id, predicate: name, target: form.get('target') }
    } else if (mode === 'end') {
      path = '/relations/' + edge + '/end'; data = {}
    } else {
      const entries = definition!.fields.flatMap((f, index) => {
        const v = String(form.get('attr' + index) ?? '')
        if (!v.trim()) return []
        return [[f.name, f.type === 'NUMBER' ? Number(v) : f.type === 'BOOLEAN' ? v === 'true' : v]]
      })
      path = '/objects'
      data = { id: edit?.id, version: edit?.version ?? 0, typeId: type, code: edit?.code ?? form.get('code'), name, attributes: Object.fromEntries(entries) }
    }
    save.mutate({ path: '/studio' + path, data, message: forms[mode] + ' 완료', done: close })
  }
  function update(i: number, patch: Partial<Field>) {
    setFields(fields.map((f, index) => index === i ? { ...f, ...patch } : f))
  }
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) close() }}><DialogContent className="max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>{forms[mode]}</DialogTitle><DialogDescription>
      {mode === 'type' ? '등록한 필드 정의는 보존됩니다. 구조가 바뀌면 새 유형을 등록하세요.' :
        mode === 'end' ? '현재 관계를 종료합니다. 이전 연결과 종료 시각은 저널에 남습니다.' :
          mode === 'edit' ? '수정하면 이전 버전의 연결은 새로 검토해야 발행할 수 있습니다.' :
            mode === 'edge' ? current?.name + '에서 다른 객체로 향하는 관계입니다.' : '코드는 같은 유형 안에서 고유하며 저장 후 유지됩니다.'}
    </DialogDescription></DialogHeader>
    <form className="grid min-w-0 gap-4" onSubmit={submit}>
      {mode === 'object' && <label className="grid min-w-0 gap-2 *:data-[slot=native-select-wrapper]:w-full">유형
        <NativeSelect value={type} onChange={e => setType(e.target.value)}>{catalog.types.map(t => <NativeSelectOption key={t.id} value={t.id}>{t.name}</NativeSelectOption>)}</NativeSelect></label>}
      {mode !== 'end' && <label className="grid gap-2">{mode === 'edge' ? '관계 이름' : '이름'}<Input name="name" required maxLength={mode === 'type' || mode === 'edge' ? 80 : 120}
          defaultValue={edit?.name} placeholder={mode === 'edge' ? '예) 소속 기관' : mode === 'type' ? '예) 기관' : '예) 서울본부'} /></label>}
      {mode === 'edge' && <label className="grid min-w-0 gap-2 *:data-[slot=native-select-wrapper]:w-full">참조할 객체
        <NativeSelect name="target">{catalog.objects.filter(o => o.id !== current?.id).map(o => <NativeSelectOption key={o.id} value={o.id}>{o.name} · {o.code}</NativeSelectOption>)}</NativeSelect></label>}
      {mode === 'type' && <>
        {fields.map((f, i) => <div key={i} className="flex min-w-0 flex-wrap items-center gap-2">
          <Input className="min-w-24 flex-1" aria-label={'필드 이름 ' + (i + 1)} required maxLength={60} value={f.name} onChange={e => update(i, { name: e.target.value })} />
          <NativeSelect aria-label={'필드 형식 ' + (i + 1)} value={f.type} onChange={e => update(i, { type: e.target.value as Field['type'] })}>
            {Object.entries(fieldTypes).map(([key, text]) => <NativeSelectOption key={key} value={key}>{text}</NativeSelectOption>)}
          </NativeSelect>
          <label className="flex items-center gap-1"><Checkbox checked={f.required} onCheckedChange={v => update(i, { required: v === true })} />필수</label>
          <Button variant="ghost" type="button" size="icon-sm" aria-label="필드 제외" onClick={() => setFields(fields.filter((_, j) => j !== i))}><X /></Button>
        </div>)}
        <Button variant="outline" type="button" disabled={fields.length >= 32} onClick={() => setFields([...fields, { name: '', type: 'TEXT', required: false }])}><Plus />필드 추가</Button>
      </>}
      {mode === 'object' && <label className="grid gap-2">객체 코드<Input name="code" required maxLength={128} placeholder="ORG001" /></label>}
      {(mode === 'object' || mode === 'edit') && definition?.fields.map((f, i) => {
        const props = { name: 'attr' + i, required: f.required, defaultValue: String(edit?.attributes[f.name] ?? '') }
        return <label key={type + ':' + i} className="grid min-w-0 gap-2 wrap-anywhere">{f.name}{f.required && ' *'}
          {f.type === 'BOOLEAN' ? <NativeSelect {...props}><NativeSelectOption value="">선택</NativeSelectOption><NativeSelectOption value="true">참</NativeSelectOption><NativeSelectOption value="false">거짓</NativeSelectOption></NativeSelect> :
            <Input {...props} type={f.type.toLowerCase()} step={f.type === 'NUMBER' ? 'any' : undefined} maxLength={2000} />}
        </label>
      })}
      {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
      <Button disabled={save.isPending}>{forms[mode]}</Button>
    </form>
  </DialogContent></Dialog>
}
