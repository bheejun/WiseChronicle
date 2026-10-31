import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Database, FileText, Link2, Plus, RefreshCw, Tags, X } from 'lucide-react'
import { api, command } from './api'
import './entity.css'
import { useAuth, usePermission } from './Auth'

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
  return <div className="entity-workspace">
    <section className="workbench entity-picker"><div><h2><Link2 size={17} /> 대상 선택</h2><p className="caption">승인된 연결 또는 라벨 판단 이력이 있는 대상입니다.</p></div>
      <label>대상 식별자<select aria-label="대상 식별자" value={entity} onChange={e => setEntity(e.target.value)}><option value="">대상을 선택하세요</option>
        {entity && !current && <option value={entity}>{entity}</option>}
        {entities.map(e => <option key={e.entity_id} value={e.entity_id}>{e.identifier.value} · {e.identifier.sourceId} · {e.identifier.namespace} ({e.approved_links}개 연결)</option>)}</select></label>
      {list.hasNextPage && <button className="secondary" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>대상 더 불러오기</button>}
      {list.error && <div className="error" role="alert">{list.error.message}</div>}
      {!list.isLoading && !list.error && !entities.length && !entity && <p className="empty compact">대상 매핑에서 DB와 로그의 연결을 먼저 승인하세요.</p>}
    </section>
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
    {notice && <div className="notice" role="status">{notice}<button className="icon-button" aria-label="대상 알림 닫기" onClick={() => setNotice('')}><X size={15} /></button></div>}
    <section className="workbench">
      <div className="section-toolbar"><div><h2>{title} <span className="count">{records.length}건 조회</span></h2><p className="caption">현재 승인된 식별자 범위의 DB·로그 기록 · 시간순</p></div><button className="secondary" disabled={busy} onClick={refresh}><RefreshCw size={14} />최신 타임라인</button></div>
      {page && <div className="entity-connections"><strong>승인 연결 {page.mappings.length}개</strong>{page.scopes.map((s, i) => <span key={i}>{s.role === 'DATABASE' ? <Database size={12} /> : <FileText size={12} />}{sources.find(x => x.source_id === s.sourceId)?.name || s.sourceId} · {s.namespace} = {s.value}</span>)}
        <details><summary>조회에 사용한 연결 버전</summary><pre>{JSON.stringify(page.mappings, null, 2)}</pre></details></div>}
      {stale && <div className="error" role="alert">승인된 연결이 변경됐습니다. 현재 화면은 이전 조회 결과입니다. ‘최신 타임라인’을 눌러 다시 선택하세요.</div>}
      {selectionStale && <div className="error" role="alert">기록을 선택한 후 조회가 갱신됐습니다. 선택을 해제한 뒤 최신 기록에서 다시 선택하세요.</div>}
      {timeline.error && <div className="error" role="alert">{timeline.error.message} ‘최신 타임라인’으로 다시 조회하세요.</div>}
      {page && !page.active && <div className="empty compact">현재 승인된 연결이 없습니다. 기존 라벨 판단 이력은 아래에 보존되어 있습니다.</div>}
      <div className="entity-tools"><label>표시할 원천<select value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}><option value="">모든 연결 원천</option>{Array.from(new Set(page?.scopes.map(s => s.sourceId))).map(id => <option key={id} value={id}>{sources.find(s => s.source_id === id)?.name || id}</option>)}</select></label>
        <button className="secondary" disabled={!write || !ready || busy || !visible.length} onClick={() => { captureBasis(); setChosen(Array.from(new Set([...chosen, ...visible.map(r => r.revision_id)])).slice(0, 100)) }}>표시된 기록 선택 (최대 100)</button>
        <button className="text-button" disabled={busy || !chosen.length} onClick={() => setChosen([])}>선택 해제 ({chosen.length})</button></div>
      <div className={'entity-layout ' + (detail ? 'has-detail' : '')}><div>
        {timeline.isLoading && <div className="empty compact">대상 이력을 모으고 있습니다…</div>}
        {ready && !records.length && <div className="empty compact">승인된 식별자에 해당하는 수집 이력이 없습니다.</div>}
        {visible.map(r => <article key={r.revision_id} className={'entity-row ' + (detail?.revision_id === r.revision_id ? 'selected' : '')}>
          <input type="checkbox" aria-label={`${r.event_type} 기록 선택 ${r.revision_id}`} checked={chosen.includes(r.revision_id)} disabled={!write || !ready || busy || (chosen.length >= 100 && !chosen.includes(r.revision_id))} onChange={() => toggle(r.revision_id)} />
          <button className="entity-record-button" onClick={() => setDetail(r)}><span className="entity-time">{stamp(r.time.at || r.time.from || r.observed_at)}<small>{r.time.shape === 'UNKNOWN' ? '시각 미상 · 관측 시각에 배치' : timeBasis[r.time.basis] || r.time.basis}{r.time.shape === 'INTERVAL' && ' · 날짜 구간'}</small></span>
            <span className="entity-record-copy"><strong>{r.event_type}<span className="badge">{kinds[r.kind] || r.kind}</span></strong><span>{String(r.payload.message || r.payload.reported_value || (r.payload.state as Record<string, unknown> | undefined)?.id || r.source.id)}</span><small>{sources.find(s => s.source_id === r.source.id)?.name || r.source.id}</small>
              <span className="entity-tags">{applied.filter(a => a.status === 'ACTIVE' && a.records.some(x => x.revision_id === r.revision_id)).map(a => <span key={a.annotation_id} className={'label-chip ' + (!a.basis_current ? 'needs-review' : '')}><Tags size={11} />{a.label_name}{!a.basis_current && ' · 근거 재검토'}</span>)}</span></span></button>
        </article>)}
        {timeline.hasNextPage && <button className="load-more" disabled={!ready || busy || timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>다음 기록 보기</button>}
      </div>{detail && <aside className="entity-detail"><div className="detail-heading"><h3>기록과 원본 근거</h3><button className="icon-button" aria-label="대상 기록 상세 닫기" onClick={() => setDetail(undefined)}><X size={17} /></button></div>
        <span className="badge">{kinds[detail.kind]}</span><h3>{detail.event_type}</h3><dl><dt>원천 시각</dt><dd>{stamp(detail.time.at || detail.time.from)}{detail.time.to && ` ~ ${stamp(detail.time.to)}`}</dd><dt>시간 의미</dt><dd>{timeBasis[detail.time.basis] || detail.time.basis}</dd><dt>관측 시각</dt><dd>{stamp(detail.observed_at)}</dd></dl>
        {detail.kind !== 'LOG_ENTRY' && <p className="evidence-caveat">DB의 현재 관측 상태와 원천이 기록한 시각입니다. 그 과거 시점의 전체 상태를 복원한 기록은 아닙니다.</p>}
        {detail.provenance.quality_flags.map(f => <span className="quality" key={f}>{f}</span>)}<h4>관측한 내용</h4><pre>{JSON.stringify(detail.payload, null, 2)}</pre><h4>원본</h4>
        {evidence.error ? <div className="error" role="alert">{evidence.error.message}</div> : <pre>{evidence.data ? JSON.stringify(evidence.data.raw, null, 2) : '원본을 확인하고 있습니다…'}</pre>}
        <code className="checksum">{evidence.data?.checksum}</code><code className="checksum">기록 버전: {detail.revision_id}</code>
      </aside>}</div>
      <div className="entity-label-form"><div className="entity-label-title"><h3><Tags size={17} /> 선택한 {chosen.length}개 기록 라벨링</h3><button className="text-button" disabled={!write} onClick={() => setCreatingLabel(!creatingLabel)}><Plus size={13} />라벨 만들기</button></div>
        {creatingLabel && <LabelForm project={project} done={label => { setLabelId(label.label_id); setCreatedLabel(label); setCreatingLabel(false); void client.invalidateQueries({ queryKey: ['labels', project] }); void client.invalidateQueries({ queryKey: ['journal', project] }) }} />}
        <form onSubmit={e => { e.preventDefault(); apply.mutate() }}><label>적용할 라벨<select required value={labelId} disabled={busy} onChange={e => { setLabelId(e.target.value); apply.reset() }}><option value="">라벨 선택</option>{catalog.map(l => <option key={l.label_id} value={l.label_id}>{l.name}</option>)}</select></label>
          <label>판단 이유<textarea required maxLength={2000} disabled={busy} value={reason} onChange={e => { setReason(e.target.value); apply.reset() }} placeholder="어떤 근거로 이 기록에 라벨을 적용하나요?" /></label>
          <button className="primary" disabled={!write || !ready || busy || !chosen.length || !labelId || !reason.trim()}>{apply.isPending ? '적용 중…' : `${chosen.length}개 기록에 적용`}</button></form>
        {labels.error && <div className="error" role="alert">{labels.error.message}</div>}{apply.error && <div className="error" role="alert">{apply.error.message}</div>}
        {labels.hasNextPage && <button className="text-button" onClick={() => void labels.fetchNextPage()}>라벨 목록 더 불러오기</button>}
        <p className="caption">선택한 기록 버전과 승인 연결 버전을 함께 보존합니다. 조회는 15분 후 만료되며, 라벨 변경은 기존 적용을 철회하고 다시 적용합니다.</p>
      </div>
    </section>
    <section className="workbench"><div className="section-toolbar"><div><h2><Tags size={16} /> 라벨 판단 이력</h2><p className="caption">연결이 철회되어도 기존 판단은 유지됩니다. 연결 버전이 바뀐 라벨은 재검토 표시됩니다.</p></div></div>
      {annotations.error && <div className="error" role="alert">{annotations.error.message}</div>}
      {!applied.length && !annotations.isLoading && !annotations.error && <div className="empty compact">아직 적용한 라벨이 없습니다.</div>}
      <div className="annotation-list">{applied.map(a => <article key={a.annotation_id}>
        <div className="annotation-title"><strong><Tags size={14} />{a.label_name}</strong><span className={'mapping-status ' + (a.status === 'ACTIVE' ? 'approved' : 'withdrawn')}>{a.status === 'ACTIVE' ? '적용 중' : '철회'}</span>{a.status === 'ACTIVE' && !a.basis_current && <span className="label-chip needs-review">연결 변경 · 근거 재검토</span>}</div>
        <p>{a.reason}</p><small>{a.records.length}개 기록 · v{a.version} · {stamp(a.created_at)}</small>
        <div className="annotation-actions"><button className="text-button" onClick={() => setAuditId(a.annotation_id)}>변경 이력 확인</button>{write && (review || a.created_by === user.id) && a.status === 'ACTIVE' && <button className="secondary" disabled={busy} onClick={() => { setWithdraw(a); setWithdrawReason(''); remove.reset() }}>라벨 철회</button>}</div>
        <details><summary>적용 당시 연결 및 기록 근거</summary><pre>{JSON.stringify({ basis: a.basis, records: a.records }, null, 2)}</pre></details>
      </article>)}</div>
      {annotations.hasNextPage && <button className="load-more" disabled={annotations.isFetchingNextPage} onClick={() => void annotations.fetchNextPage()}>라벨 이력 더 보기 · 미조회 라벨은 기록 배지에 아직 표시되지 않습니다</button>}
      {withdraw && <form className="annotation-withdraw" onSubmit={e => { e.preventDefault(); remove.mutate() }}><h3>‘{withdraw.label_name}’ 라벨 철회 · v{withdraw.version}</h3><label>철회 이유<textarea required maxLength={2000} disabled={remove.isPending} value={withdrawReason} onChange={e => setWithdrawReason(e.target.value)} /></label>{remove.error && <div className="error" role="alert">{remove.error.message}</div>}<div className="review-buttons"><button className="secondary" type="button" disabled={remove.isPending} onClick={() => setWithdraw(undefined)}>취소</button><button className="primary" disabled={remove.isPending || !withdrawReason.trim()}>철회 확정</button></div></form>}
      {auditId && <div className="annotation-audit"><div className="detail-heading"><h3>라벨 변경 저널</h3><button className="icon-button" aria-label="라벨 저널 닫기" onClick={() => setAuditId('')}><X size={16} /></button></div>{audit.error && <div className="error" role="alert">{audit.error.message}</div>}{audit.isLoading && <p>저널을 불러오고 있습니다…</p>}{audit.data?.map(e => <div key={e.record_id}><strong>{e.event_type === 'AnnotationApplied' ? '라벨 적용' : '라벨 철회'} · v{e.aggregate.version}</strong><p>{e.payload.reason}</p><small>{stamp(e.recorded_at)} · {e.actor.display_name || e.actor.id}</small></div>)}</div>}
    </section>
    <p className="mapping-footnote">수집된 이력의 일부를 보여줍니다. 시각 미상 기록은 관측 시각에 배치합니다. 현재는 로컬 관리자에 의한 기록 단위 라벨링이며 라벨 검수·기간 라벨·데이터셋 발행은 후속 범위입니다.</p>
  </>
}

function LabelForm({ project, done }: { project: string; done: (label: Label) => void }) {
  const [name, setName] = useState(''), [description, setDescription] = useState(''), send = useCommand()
  const save = useMutation({ mutationFn: () => { const path = `/projects/${encodeURIComponent(project)}/labels`; return api<Label>(path, send(path, { name, description })) }, onSuccess: done })
  return <form className="label-definition" onSubmit={e => { e.preventDefault(); save.mutate() }}><label>새 라벨 이름<input required maxLength={80} value={name} disabled={save.isPending} onChange={e => setName(e.target.value)} placeholder="예: 결제 실패" /></label><label>라벨 설명<input maxLength={1000} value={description} disabled={save.isPending} onChange={e => setDescription(e.target.value)} placeholder="이 라벨을 적용하는 기준" /></label><button className="secondary" disabled={save.isPending || !name.trim()}>라벨 저장</button>{save.error && <div className="error" role="alert">{save.error.message}</div>}</form>
}
