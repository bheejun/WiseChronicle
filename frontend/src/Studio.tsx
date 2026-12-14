import { useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ArrowRight, Link2 } from 'lucide-react'
import { api } from './api'
import { usePermission } from './Auth'
import ResourceExplorer from './ResourceExplorer'
import type { Destination } from './resource-flow'
import type { Source } from './resource-model'
import { useStudioWrite } from './studio-types'
import type { Catalog, Label, LinkPage, StudioPage } from './studio-types'
import { ObjectManager } from './ObjectManager'
import { ReviewBoard } from './ReviewBoard'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'

type Props = { tab: StudioPage; project: string; sources: Source[]; total: number; openEntity: (id: string) => void; navigate: (tab: StudioPage) => void }
export default function Studio({ tab, project, sources, total, openEntity, navigate }: Props) {
  const base = '/projects/' + project
  const permissions = usePermission(project)
  const [selectedObject, selectObject] = useState('')
  const catalog = useQuery({ queryKey: ['studio', project], queryFn: () => api<Catalog>(base + '/studio') })
  const approved = useInfiniteQuery({
    queryKey: ['studio-links', project, 'APPROVED'], enabled: tab === 'explore', initialPageParam: 0,
    queryFn: ({ pageParam }) => api<LinkPage>(base + '/studio/links?status=APPROVED&before=' + pageParam),
    getNextPageParam: p => p.next_before || undefined,
  })
  const links = useMemo(() => approved.data?.pages.flatMap(p => p.items) ?? [], [approved.data])
  const stale = useMemo(() => {
    const versions = new Map(catalog.data?.objects.map(o => [o.id, o.version]))
    return new Set(links.filter(l => l.object_id && versions.get(l.object_id) !== l.evidence.object_version).map(l => l.id))
  }, [catalog.data, links])
  const targets = useMemo(() => {
    const index = new Map<string, Destination[]>()
    for (const link of links) {
      if (!link.object_id || stale.has(link.id)) continue
      const list = index.get(link.revision_id) ?? []
      if (!list.some(t => t.id === link.object_id)) list.push({ id: link.object_id, name: link.object_name ?? link.object_id })
      index.set(link.revision_id, list)
    }
    return index
  }, [links, stale])
  if (catalog.error) return <p role="alert" className="text-destructive">{catalog.error.message}</p>
  if (!catalog.data) return <p role="status">객체와 연결을 불러오고 있습니다…</p>
  if (tab === 'review') return <ReviewBoard catalog={catalog.data} base={base} project={project} navigate={navigate} />
  if (tab === 'objects') return <ObjectManager catalog={catalog.data} base={base} selected={selectedObject} select={selectObject} admin={permissions.admin} navigate={navigate} />
  return <>
    {approved.error && <p role="alert" className="text-destructive">{approved.error.message}</p>}
    {!!stale.size && <p className="text-sm text-muted-foreground">객체가 변경된 승인 {stale.size}건은 연결도에서 제외했습니다. 검수 · 데이터셋에서 다시 확인하세요.</p>}
    {approved.hasNextPage && <Button variant="outline" disabled={approved.isFetching} onClick={() => void approved.fetchNextPage()}>승인된 객체 연결 {links.length}건 표시 중 · 더 불러오기</Button>}
    <ResourceExplorer project={project} sources={sources} total={total} openEntity={openEntity} targets={targets}
      openObject={id => { selectObject(id); navigate('objects') }}
      action={row => <Proposal base={base} revision={row.revision_id} catalog={catalog.data!} write={permissions.write}
        current={links.filter(l => l.revision_id === row.revision_id).map(l => [l.object_name,l.label_name,stale.has(l.id) && '객체 변경 · 재검토'].filter(Boolean).join(' · '))} />} />
  </>
}

function Proposal({ base, revision, catalog, write, current }: { base: string; revision: string; catalog: Catalog; write: boolean; current: string[] }) {
  const save = useStudioWrite(base)
  const [obj, setObj] = useState(''), [label, setLabel] = useState(''), [reason, setReason] = useState('')
  const [newLabel, setNewLabel] = useState(''), [sent, setSent] = useState(false)
  const labels = useInfiniteQuery({
    queryKey: ['labels', base, 'studio'], initialPageParam: 0, enabled: write,
    queryFn: ({ pageParam }) => api<{ items: Label[]; next_after: number }>(base + '/labels?limit=100&after=' + pageParam),
    getNextPageParam: page => page.next_after || undefined,
  })
  return <>
    {!!current.length && <p className="rounded-md bg-success-surface p-3 text-sm text-success wrap-anywhere">승인됨 · {current.join(' / ')}</p>}
    {write && <div className="grid min-w-0 gap-3 rounded-xl border bg-muted/20 p-4 *:data-[slot=native-select-wrapper]:w-full">
      <h3 className="flex items-center gap-2 font-semibold"><Link2 className="size-4" />객체 연결 · 의미 라벨</h3>
      <NativeSelect aria-label="연결할 객체" value={obj} onChange={e => setObj(e.target.value)}>
        <NativeSelectOption value="">{catalog.objects.length ? '객체 선택 (선택 사항)' : '객체 관리에서 먼저 객체를 등록하세요'}</NativeSelectOption>
        {catalog.objects.map(o => <NativeSelectOption key={o.id} value={o.id}>{o.name} · {o.code} · {catalog.types.find(t => t.id === o.type_id)?.name}</NativeSelectOption>)}
      </NativeSelect>
      <NativeSelect aria-label="의미 라벨" value={label} onChange={e => setLabel(e.target.value)}>
        <NativeSelectOption value="">의미 라벨 선택 (선택 사항)</NativeSelectOption>
        {labels.data?.pages.flatMap(p => p.items).map(l => <NativeSelectOption key={l.label_id} value={l.label_id}>{l.name}</NativeSelectOption>)}
      </NativeSelect>
      {labels.hasNextPage && <Button variant="outline" onClick={() => void labels.fetchNextPage()}>추가 라벨 불러오기</Button>}
      {labels.error && <p role="alert">{labels.error.message}</p>}
      <details><summary className="cursor-pointer text-xs text-primary">새 라벨 만들기</summary>
        <div className="mt-2 flex gap-2"><Input aria-label="새 라벨 이름" maxLength={80} value={newLabel} onChange={e => setNewLabel(e.target.value)} />
          <Button variant="outline" disabled={!newLabel.trim() || save.isPending} onClick={() => save.mutate({ path: '/labels', data: { name: newLabel, description: '' }, message: '라벨을 등록했습니다.', done: () => setNewLabel('') })}>등록</Button></div>
      </details>
      <Textarea aria-label="제안 이유" placeholder="이 기록을 연결하는 근거를 적어주세요." maxLength={2000} value={reason} onChange={e => { setSent(false); setReason(e.target.value) }} />
      <Button disabled={(!obj && !label) || !reason.trim() || save.isPending} onClick={() => save.mutate({
        path: '/studio/links', data: { revisionId: revision, objectId: obj || null, labelId: label || null, reason }, message: '검수를 요청했습니다.',
        done: () => { setReason(''); setSent(true) },
      })}>검수 요청 <ArrowRight /></Button>
      {sent && <p role="status" className="text-xs text-success">검수 · 데이터셋에서 진행 상태를 확인하세요.</p>}
      {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
    </div>}
  </>
}
