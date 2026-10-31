import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, Database, FileText, Link2, Plus, X } from 'lucide-react'
import { api, command } from './api'
import './mapping.css'
import { usePermission } from './Auth'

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

export default function MappingWorkbench({ project, sources, openEntity }: { project: string; sources: Source[]; openEntity: (id: string) => void }) {
  const client = useQueryClient()
  const base = `/projects/${encodeURIComponent(project)}`
  const { write } = usePermission(project)
  const [creating, setCreating] = useState(false)
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState('')
  const [notice, setNotice] = useState('')
  const list = useInfiniteQuery({
    queryKey: ['mappings', project, status], initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Page<Mapping>>(base + '/mappings?' + new URLSearchParams({ status, after: String(pageParam) })),
    getNextPageParam: page => page.next_after || undefined,
  })
  const rows = list.data?.pages.flatMap(p => p.items) || []
  function changed(message: string) {
    setNotice(message)
    void client.invalidateQueries({ queryKey: ['mappings', project] })
    void client.invalidateQueries({ queryKey: ['mapping', project] })
    void client.invalidateQueries({ queryKey: ['mapping-audit', project] })
    void client.invalidateQueries({ queryKey: ['journal', project] })
  }
  return <div className="mapping-workspace">
    {notice && <div className="notice" role="status">{notice}<button className="icon-button" aria-label="매핑 알림 닫기" onClick={() => setNotice('')}><X size={15} /></button></div>}
    <section className="workbench">
      <div className="section-toolbar"><div><h2><Link2 size={16} /> 대상 연결</h2><p className="caption">승인된 연결만 대상 식별에 사용됩니다. 원본 기록은 그대로 보존됩니다.</p></div>
        <button className="primary" disabled={!write} onClick={() => { setCreating(!creating); setSelected('') }}><Plus size={15} />{creating ? '제안 작성 닫기' : '연결 제안 만들기'}</button></div>
      {creating && <ProposalForm project={project} sources={sources} done={item => {
        setCreating(false); setSelected(item.mapping_id); setStatus('')
        changed('연결을 제안했습니다. 양쪽 근거를 검토하고 승인 또는 거절하세요.')
      }} />}
      <div className="mapping-filters" aria-label="연결 상태 필터">{[['', '전체'], ...Object.entries(statuses)].map(([key, text]) =>
        <button key={key} aria-pressed={status === key} className={status === key ? 'active' : ''} onClick={() => setStatus(key)}>{text}</button>)}</div>
      {list.error && <div className="error" role="alert">{list.error.message}</div>}
      <div className="mapping-list">{rows.map(item => <button key={item.mapping_id}
        className={'mapping-row ' + (selected === item.mapping_id ? 'selected' : '')}
        onClick={() => { setSelected(item.mapping_id); setCreating(false) }}>
        <span className={'mapping-status ' + item.status.toLowerCase()}>{statuses[item.status]}</span>
        <span className="mapping-pair"><span><Database size={14} /><strong>{item.evidence.database.identifier.value}</strong><small>{item.evidence.database.identifier.sourceId} · {item.evidence.database.identifier.namespace}</small></span>
          <ArrowRight size={16} /><span><FileText size={14} /><strong>{item.evidence.log.identifier.value}</strong><small>{item.evidence.log.identifier.sourceId} · {item.evidence.log.identifier.namespace}</small></span></span>
        <span className="mapping-row-meta">v{item.version}<small>{stamp(item.updated_at)}</small></span>
      </button>)}</div>
      {list.isLoading && <div className="empty compact">연결 목록을 불러오고 있습니다…</div>}
      {!list.isLoading && !list.error && !rows.length && <div className="empty compact"><Link2 size={25} /><p>아직 {status ? statuses[status] + ' 상태의 ' : ''}연결이 없습니다.</p><span>DB와 로그의 식별자를 선택해 첫 연결을 제안하세요.</span></div>}
      {list.hasNextPage && <button className="load-more" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>연결 더 보기</button>}
    </section>
    {rows.find(r => r.mapping_id === selected)?.status === 'APPROVED' && <button className="primary" onClick={() => openEntity(rows.find(r => r.mapping_id === selected)!.entity_id)}>대상 타임라인 · 라벨링 열기 <ArrowRight size={15} /></button>}
    {selected && <Review key={selected} project={project} id={selected} sources={sources} close={() => setSelected('')} changed={changed} />}
    <p className="mapping-footnote">현재 로컬 관리자 환경입니다. 결정자는 공용 API 주체로 기록됩니다. 연결 범위는 원천·이름공간·값이며, 식별자 재사용 기간에 따른 구분은 아직 지원하지 않습니다.</p>
  </div>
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
  return <div className="proposal-form">
    <p className="form-note">같은 업무 대상을 가리키는 식별자 두 개를 선택하세요. 문자열이 같아도 연결 근거를 확인해야 합니다.</p>
    <div className="identifier-pickers">
      <IdentifierPicker project={project} title="DB 식별자" sources={dbSources} selected={database} choose={setDatabase} />
      <IdentifierPicker project={project} title="로그 식별자" sources={logSources} selected={log} choose={setLog} initialSearch={logSearch} />
    </div>
    {database && <button className="secondary match-button" onClick={() => { setLog(undefined); setLogSearch(database.value) }}>로그에서 같은 값 찾기: {database.value}</button>}
    {(database || log) && <div className="proof-grid">
      <ProofCard title="DB 관측 근거" selection={database && endpoint(database)} proof={dbProof.data} error={dbProof.error?.message} sources={sources} />
      <ProofCard title="로그 근거" selection={log && endpoint(log)} proof={logProof.data} error={logProof.error?.message} sources={sources} />
    </div>}
    <form onSubmit={e => { e.preventDefault(); proposal.mutate() }} className="mapping-reason">
      <label htmlFor="proposal-reason">이 두 식별자가 같은 대상을 가리키는 근거</label>
      <textarea id="proposal-reason" required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} placeholder="예: 결제 로그의 order_id는 주문 DB의 id를 그대로 기록합니다." />
      {proposal.error && <div className="error" role="alert">{proposal.error.message}</div>}
      <div className="mapping-action-bar"><span>선택한 기록 버전과 근거가 함께 보존됩니다.</span><button className="primary" disabled={!dbProof.data || !logProof.data || !reason.trim() || proposal.isPending}>연결 제안 저장</button></div>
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
  return <div className="identifier-picker"><h3>{title}</h3>
    <label>{title} 원천<select aria-label={title + ' 원천'} value={source} onChange={e => { setSourceId(e.target.value); choose(undefined) }}>
      {!sources.length && <option value="">사용 가능한 원천 없음</option>}{sources.map(s => <option key={s.source_id} value={s.source_id}>{s.name}</option>)}</select></label>
    <form className="identifier-search" onSubmit={searchSubmit}><input aria-label={title + ' 값 검색'} value={draft} onChange={e => setDraft(e.target.value)} placeholder="정확한 식별자 값 (전체는 비워두세요)" maxLength={4096} /><button className="secondary" disabled={!source}>검색</button></form>
    {query.error && <div className="error" role="alert">{query.error.message}</div>}
    <div className="identifier-results">
      {query.data?.pages.flatMap(p => p.items).map(row => <button key={row.sequence} type="button"
        className={'identifier-option ' + (selected?.sequence === row.sequence ? 'selected' : '')}
        aria-pressed={selected?.sequence === row.sequence} onClick={() => choose(row)}>
        <span><strong>{row.value}</strong><small>{row.namespace} · {row.field_path}</small></span>
        <span><small>{row.record.event_type}</small><small>{stamp(row.record.time.at || row.record.time.from)}</small></span>
        {selected?.sequence === row.sequence && <Check size={16} />}
      </button>)}
      {query.isLoading && <p className="picker-empty">식별자를 불러오는 중…</p>}
      {!query.isLoading && !query.error && !query.data?.pages[0]?.items.length && <p className="picker-empty">식별자가 없습니다. 원천의 식별자 필드 설정과 수집 상태를 확인하세요.</p>}
    </div>
    {query.hasNextPage && <button className="load-more" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>식별자 더 보기</button>}
  </div>
}

function ProofCard({ title, selection, proof, error, sources }: { title: string; selection?: Endpoint; proof?: EvidenceData; error?: string; sources: Source[] }) {
  return <article className="proof-card"><h3>{title}</h3>
    {!selection ? <p className="picker-empty">식별자를 선택하세요.</p> : <>
      <div className="proof-identifier"><strong>{selection.value}</strong><span>{sources.find(s => s.source_id === selection.sourceId)?.name || selection.sourceId}</span><code>{selection.namespace} · {selection.fieldPath}</code></div>
      {error ? <div className="error" role="alert">{error}</div> : !proof ? <p className="picker-empty">원본 근거를 확인하고 있습니다…</p> : <>
        <dl><dt>시간 의미</dt><dd>{timeLabels[proof.record.time.basis] || proof.record.time.basis}</dd>
          <dt>기록의 시각</dt><dd>{proof.record.time.shape === 'UNKNOWN' ? '시각 미상' : stamp(proof.record.time.at || proof.record.time.from)}{proof.record.time.to && ' ~ ' + stamp(proof.record.time.to)}</dd>
          <dt>수집 시각</dt><dd>{stamp(proof.record.observed_at)}</dd></dl>
        {proof.record.kind === 'STATE_SNAPSHOT' && <p className="evidence-caveat">이 DB 값은 수집 당시의 상태입니다. 이전 변경 이력 전체를 의미하지 않습니다.</p>}
        {proof.record.provenance.quality_flags.includes('TIME_UNKNOWN') && <p className="evidence-caveat">발생 시각을 확인할 수 없는 기록입니다.</p>}
        <h4>관측 내용</h4><pre>{JSON.stringify(proof.record.payload, null, 2)}</pre>
        <details><summary>원본과 무결성 확인</summary><p className="verified"><Check size={13} />원본 체크섬 확인 완료</p><code className="checksum">{proof.evidence.checksum}</code><pre>{JSON.stringify(proof.evidence.raw, null, 2)}</pre></details>
      </>}
      <small className="revision-reference">근거 버전 {selection.revisionId}</small>
    </>}
  </article>
}

function Review({ project, id, sources, close, changed }: { project: string; id: string; sources: Source[]; close: () => void; changed: (message: string) => void }) {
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
  return <section className="workbench mapping-review" ref={panel}>
    <div className="section-toolbar"><div><h2>연결 근거 검토 {mapping && <span className={'mapping-status ' + mapping.status.toLowerCase()}>{statuses[mapping.status]}</span>}</h2><span className="caption">원천과 이름공간이 다른 식별자를 같은 DB 대상에 연결합니다.</span></div><button className="icon-button" aria-label="연결 검토 닫기" onClick={close}><X size={19} /></button></div>
    {detail.error && <div className="error" role="alert">{detail.error.message}</div>}
    {detail.isLoading && <div className="empty compact">연결을 불러오는 중…</div>}
    {mapping && <div className="review-content">
      <div className="mapping-summary"><span>대상 <code>{mapping.entity_id}</code></span><span>판단 버전 v{mapping.version}</span></div>
      <p className="decision-reason"><strong>최근 판단 이유</strong>{mapping.reason}</p>
      <div className="proof-grid">
        <ProofCard title="DB 관측 근거" selection={mapping.evidence.database.identifier} proof={dbProof.data} error={dbProof.error?.message} sources={sources} />
        <ProofCard title="로그 근거" selection={mapping.evidence.log.identifier} proof={logProof.data} error={logProof.error?.message} sources={sources} />
      </div>
      {mapping.status === 'APPROVED' && <div className="approved-note"><Check size={16} /><span>이 로그 식별자는 위 DB 대상에 연결되어 있습니다. 같은 원천·이름공간·값의 기록에 적용되며, 철회하면 대상 식별에서 제외됩니다.</span></div>}
      {review && !decision && <div className="review-buttons">{(mapping.status === 'PROPOSED' ? ['REJECT', 'APPROVE'] : mapping.status === 'APPROVED' ? ['WITHDRAW'] : []).map(action =>
        <button key={action} className={action === 'APPROVE' ? 'primary' : 'secondary'} disabled={mutation.isPending || (action === 'APPROVE' && !proofAvailable)}
          onClick={() => { setDecision({ action, version: mapping.version }); setReason(''); mutation.reset() }}>연결 {actions[action]}</button>)}</div>}
      {decision && <form className="mapping-reason" onSubmit={e => { e.preventDefault(); mutation.mutate() }}>
        <label htmlFor="decision-reason">{actions[decision.action]} 이유 · 검토한 버전 v{decision.version}</label>
        <textarea id="decision-reason" autoFocus required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} placeholder="원본에서 확인한 내용과 판단 이유를 남겨주세요." />
        {decision.action === 'WITHDRAW' && <p className="evidence-caveat">철회 이후 이 연결은 대상 식별에서 제외되며, 승인과 철회 이력은 보존됩니다.</p>}
        {mapping.version !== decision.version && <div className="error" role="alert">다른 요청으로 상태가 변경되었습니다. 취소 후 최신 근거를 확인하세요.</div>}
        {mutation.error && <div className="error" role="alert">{mutation.error.message}</div>}
        <div className="review-buttons"><button type="button" className="secondary" disabled={mutation.isPending} onClick={() => setDecision(undefined)}>취소</button>
          <button className="primary" disabled={mutation.isPending || !reason.trim() || mapping.version !== decision.version}>{actions[decision.action]} 확정</button></div>
      </form>}
      <div className="mapping-audit"><h3>연결 판단 이력</h3>
        {audit.error && <div className="error" role="alert">{audit.error.message}</div>}
        {audit.data?.map(event => <article key={event.record_id}><span className={'mapping-status ' + event.payload.to_status.toLowerCase()}>{statuses[event.payload.to_status]}</span>
          <div><strong>v{event.aggregate.version} · {stamp(event.recorded_at)}</strong><p>{event.payload.reason}</p><small>결정자: {event.actor.display_name || event.actor.id}</small></div></article>)}
      </div>
    </div>}
  </section>
}
