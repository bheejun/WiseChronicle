import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Check, Download, FileCheck2, PackageOpen, Undo2, X } from 'lucide-react'
import { api } from './api'
import { usePermission } from './Auth'
import { LinkedRecord } from './ObjectManager'
import { useStudioWrite } from './studio-types'
import type { Catalog, Link, LinkPage, StudioPage } from './studio-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const statuses = { PROPOSED: '검수 대기', APPROVED: '승인', REJECTED: '거절', WITHDRAWN: '철회' }
type Props = { project: string; base: string; catalog: Catalog; navigate: (page: StudioPage) => void }

export function ReviewBoard({ project, base, catalog, navigate }: Props) {
  const { review } = usePermission(project)
  const [status, setStatus] = useState('PROPOSED'), [selected, select] = useState<string[]>([])
  const [detail, inspect] = useState<Link>(), [reason, setReason] = useState(''), [name, setName] = useState('')
  const save = useStudioWrite(base)
  const queue = useInfiniteQuery({
    queryKey: ['studio-links', project, status], initialPageParam: 0,
    queryFn: ({ pageParam }) => api<LinkPage>(base + '/studio/links?status=' + status + '&before=' + pageParam),
    getNextPageParam: p => p.next_before || undefined,
  })
  const links = queue.data?.pages.flatMap(p => p.items) ?? []
  const stale = (l: Link) => !!l.object_id && catalog.objects.find(o => o.id === l.object_id)?.version !== l.evidence.object_version
  const mark = links.filter(l => !stale(l) && selected.includes(l.id)).map(l => l.id)
  const close = () => { inspect(undefined); setReason(''); save.reset() }
  function decide(l: Link, action: string) {
    save.mutate({ path: '/studio/links/' + l.id + '/decisions', version: l.version, data: { action, reason },
      message: '검수 결과를 기록했습니다.', done: () => { select(ids => ids.filter(id => id !== l.id)); close() } })
  }
  return <div className="grid min-w-0 items-start gap-5 xl:grid-cols-3">
    <Card className="min-w-0 gap-4 p-4 md:p-5 xl:col-span-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="검수 상태">
        {Object.entries(statuses).map(([key, title]) => <Button key={key} variant={status === key ? 'default' : 'outline'} size="sm" aria-pressed={status === key}
          onClick={() => { setStatus(key); select([]); save.reset() }}>{title}</Button>)}
      </div>
      {queue.error && <p role="alert" className="text-destructive">{queue.error.message}</p>}
      {review && status === 'APPROVED' && links.length > 0 && <div className="grid gap-2 rounded-lg bg-muted/50 p-3">
        <p className="text-xs text-muted-foreground">최대 100건, 10 MB · 같은 이름으로 다시 발행하면 다음 버전이 만들어집니다.</p>
        <div className="flex flex-wrap gap-2"><Input aria-label="데이터셋 이름" placeholder="데이터셋 이름" value={name} maxLength={100} onChange={e => setName(e.target.value)} className="min-w-32 flex-1" />
          <Button disabled={!name.trim() || !mark.length || save.isPending} onClick={() => save.mutate({
            path: '/studio/datasets', data: { name, linkIds: mark }, message: '데이터셋을 발행했습니다.', done: () => { select([]); setName('') },
          })}><PackageOpen />{mark.length}건 발행</Button></div>
      </div>}
      {save.error && !detail && <p role="alert" className="text-destructive">{save.error.message}</p>}
      {queue.isLoading ? <p role="status">조회 중…</p> : !links.length && !queue.error && <div className="grid justify-items-center gap-3 py-12 text-muted-foreground">
        <FileCheck2 className="size-7" /><p>해당 상태의 판단이 없습니다.</p>
        <Button variant="outline" onClick={() => navigate('explore')}>자원 탐색으로 이동</Button>
      </div>}
      <ul className="divide-y">{links.map(l => <li key={l.id} className="flex min-w-0 items-center gap-3">
        {review && status === 'APPROVED' && <Checkbox aria-label={l.evidence.event_type + ' 발행 선택'} disabled={stale(l) || save.isPending || (mark.length >= 100 && !mark.includes(l.id))}
          checked={mark.includes(l.id)} onCheckedChange={v => select(v ? [...mark, l.id] : mark.filter(id => id !== l.id))} />}
        <Button variant="ghost" className="h-auto min-w-0 flex-1 flex-col items-start gap-2 p-3 text-left font-normal" onClick={() => inspect(l)}>
          <span className="flex w-full min-w-0 flex-wrap items-center gap-2">
            <span className="truncate font-semibold">{l.object_name || '기록 분류'} {l.object_code}</span>
            {l.label_name && <Badge variant="secondary" className="max-w-full truncate">{l.label_name}</Badge>}
            {stale(l) && <Badge variant="outline">객체 변경 · 재검토</Badge>}
          </span>
          <span className="w-full truncate text-xs text-muted-foreground">{l.evidence.source_id} · {l.evidence.event_type} · {l.author.display_name}</span>
          <span className="w-full truncate">{l.reason}</span>
          {l.decision && <span className="w-full truncate text-xs text-muted-foreground">{l.decision.actor.display_name} · {l.decision.reason}</span>}
        </Button></li>)}</ul>
      {queue.hasNextPage && <Button variant="outline" disabled={queue.isFetching} onClick={() => void queue.fetchNextPage()}>다음 판단 보기</Button>}
    </Card>
    <Card className="min-w-0 gap-4 p-5">
      <h2 className="flex items-center gap-2 font-semibold"><PackageOpen className="size-4" />발행한 데이터셋 <Badge variant="secondary">{catalog.datasets.length}</Badge></h2>
      <p className="text-xs text-muted-foreground">발행 당시의 기록과 검수 근거가 고정됩니다. 이후 철회나 수정은 기존 파일에 반영되지 않습니다.</p>
      {catalog.datasets.map(d => <section key={d.id} className="grid min-w-0 gap-2 border-t pt-4">
        <h3 className="font-medium wrap-anywhere">{d.name} · v{d.version}</h3>
        <span className="text-xs text-muted-foreground">{d.row_count}건 · {d.publisher.display_name} · {new Date(d.created_at).toLocaleDateString('ko-KR')}</span>
        <code className="text-xs text-muted-foreground wrap-anywhere">SHA-256 {d.checksum}</code>
        <Button variant="outline" size="sm" asChild><a href={'/api/v1' + base + '/studio/datasets/' + d.id + '/download'} download><Download />JSONL 다운로드</a></Button>
      </section>)}
    </Card>
    {detail && <LinkedRecord base={base} revision={detail.revision_id} close={close}>
      <div className="grid min-w-0 gap-2 rounded-xl border p-4 wrap-anywhere">
        <p className="font-semibold">{[detail.object_name,detail.object_code,detail.label_name].filter(Boolean).join(' · ')}</p>
        <p>{detail.author.display_name} · {detail.reason}</p>
        {detail.decision && <p>{statuses[detail.status]} · {detail.decision.actor.display_name} · {detail.decision.reason}</p>}
        {stale(detail) && <p className="text-warning">객체가 바뀌었습니다. 거절 또는 철회 후 다시 제안하세요.</p>}
        {review && ['PROPOSED','APPROVED'].includes(detail.status) && <>
          <Textarea aria-label="검수 이유" maxLength={2000} placeholder="판단 이유를 입력하세요." value={reason} onChange={e => setReason(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {detail.status === 'PROPOSED' ? <>
              <Button disabled={!reason.trim() || save.isPending || stale(detail)} onClick={() => decide(detail,'APPROVE')}><Check />승인</Button>
              <Button variant="outline" disabled={!reason.trim() || save.isPending} onClick={() => decide(detail,'REJECT')}><X />거절</Button>
            </> : <Button variant="outline" disabled={!reason.trim() || save.isPending} onClick={() => decide(detail,'WITHDRAW')}><Undo2 />승인 철회</Button>}
          </div>
        </>}
        {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
      </div>
    </LinkedRecord>}
  </div>
}
