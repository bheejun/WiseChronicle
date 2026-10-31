// Real PostgreSQL/Kafka/API integration checks. Keeps an isolated project for UI inspection.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { adminSession } from './test-session.mjs'
const session = await adminSession()
const key = 'authenticated-session'
const servers = { control: process.env.CONTROL_URL || 'http://127.0.0.1:8081',
  ingestion: process.env.INGESTION_URL || 'http://127.0.0.1:8082',
  history: process.env.HISTORY_URL || 'http://127.0.0.1:8083',
  mapping: process.env.MAPPING_URL || 'http://127.0.0.1:8084' }
const project = `mapping:${Date.now()}`
const base = `/api/v1/projects/${project}`
let checks = 0
function check(name, fn = () => {}) { fn(); checks++; console.log(`PASS ${name}`) }
async function request(server, path, { method = 'GET', body, command, version, status = 200, apiKey = key } = {}) {
  const multipart = body instanceof FormData
  const response = await fetch(servers[server] + path, {
    method, headers: { ...(apiKey === key ? session.headers() : { Cookie: 'WCSESSION=invalid' }), ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}),
      ...(command ? { 'Idempotency-Key': command } : {}), ...(version ? { 'If-Match': String(version) } : {}) },
    body: body ? multipart ? body : JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  })
  const data = await response.json()
  assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`)
  return data
}
const post = (server, path, body, opts = {}) => request(server, path, { method: 'POST', body, command: randomUUID(), ...opts })
async function until(fn, test) {
  const deadline = Date.now() + 50000
  while (Date.now() < deadline) { const item = await fn(); if (test(item)) return item; await delay(400) }
  throw Error('Timed out waiting for ingestion')
}
await post('control', '/api/v1/projects', { projectId: project, name: '대상 매핑 · 검증 워크스페이스' })
for (const [sourceId, type, config] of [
  ['db', 'POSTGRESQL', { table: 'orders', primaryKey: 'id', idFields: { id: 'erp.orders.id' } }],
  ['logs', 'LOG_FILE', { timeField: 'timestamp', timezone: 'Asia/Seoul', idFields: { order_id: 'payment.order_id', request_id: 'payment.request_id' } }],
  ['logs-other', 'LOG_FILE', { timeField: 'timestamp', timezone: 'Asia/Seoul', idFields: { order_id: 'payment.order_id' } }],
]) await post('control', base + '/sources', { sourceId, name: { db: '주문 DB', logs: '결제 로그', 'logs-other': '별도 서비스 로그' }[sourceId], type, config })
const jobs = [await post('ingestion', base + '/sources/db/collections', { mode: 'SNAPSHOT' }, { status: 202 })]
for (const source of ['logs', 'logs-other']) {
  const data = new FormData()
  data.set('file', new Blob([
    JSON.stringify({ timestamp: '2026-10-20T10:02:00+09:00', order_id: 'O-123', request_id: 'O-123', event_type: 'payment.failed', message: '결제 응답 지연' }) + '\n' +
    JSON.stringify({ timestamp: '2026-10-20T10:05:00+09:00', order_id: 'O-124', request_id: 'R-124', event_type: 'payment.succeeded' }) + '\n' +
    JSON.stringify({ order_id: 'legacy-123', event_type: 'legacy.observed', message: '시간 미상, 외부 대응표 검토 대상' }),
  ]), 'mapping.jsonl')
  jobs.push(await post('ingestion', base + `/sources/${source}/uploads`, data, { status: 202 }))
}
for (const job of jobs) {
  const completed = await until(() => request('ingestion', base + `/jobs/${job.job_id}`), j => ['COMPLETED', 'FAILED'].includes(j.status))
  assert.equal(completed.status, 'COMPLETED')
}
await until(() => request('history', base + '/history-stats'), x => x.records >= 12)
const identifiers = async (source, value = '', namespace = '', extra = '') =>
  request('history', base + '/identifiers?' + new URLSearchParams({ source, value, namespace }) + extra)
const dbRows = (await identifiers('db')).items
const logs = (await identifiers('logs')).items
const other = (await identifiers('logs-other')).items
const find = (rows, value, namespace) => rows.find(r => r.value === value && (!namespace || r.namespace === namespace))
const ep = r => ({ sourceId: r.record.source.id, revisionId: r.record.revision_id, namespace: r.namespace, value: r.value, fieldPath: r.field_path })
const db123 = ep(find(dbRows, 'O-123')), db124 = ep(find(dbRows, 'O-124'))
const log123 = ep(find(logs, 'O-123', 'payment.order_id')), log124 = ep(find(logs, 'O-124'))
const logOther = ep(find(other, 'O-123')), logRequest = ep(find(logs, 'O-123', 'payment.request_id'))
const legacy = ep(find(logs, 'legacy-123'))
check('existing and newly collected identifiers are searchable without timestamp marker duplication', () => assert.equal(dbRows.length, 2))
const filtered = await identifiers('logs', 'O-123', 'payment.order_id')
check('exact namespace and value filter selects only the requested identifier', () => assert.equal(filtered.items.length, 1))
const first = await identifiers('logs', '', '', '&limit=1')
const second = await identifiers('logs', '', '', `&limit=1&after=${first.next_after}`)
check('identifier pagination does not repeat occurrences', () => assert.notEqual(first.items[0].sequence, second.items[0].sequence))
const proposal = { database: db123, log: log123, reason: '주문 PK가 로그 order_id에 기록됨을 확인했습니다.' }
const createKey = randomUUID()
const link = await post('mapping', base + '/mappings', proposal, { command: createKey })
const repeated = await post('mapping', base + '/mappings', proposal, { command: createKey })
check('proposal is idempotent and starts awaiting review', () => { assert.equal(link.mapping_id, repeated.mapping_id); assert.equal(link.status, 'PROPOSED') })
await post('mapping', base + '/mappings', { ...proposal, reason: 'changed' }, { command: createKey, status: 409 })
await post('mapping', base + '/mappings', proposal, { status: 409 })
check('conflicting idempotency keys and duplicate open pairs are rejected')
await post('mapping', base + '/mappings', { ...proposal, log: { ...log123, value: 'forged' } }, { status: 400 })
await post('mapping', base + '/mappings', { database: log123, log: db123, reason: 'wrong types' }, { status: 400 })
await post('mapping', base + '/mappings', { ...proposal, reason: ' ' }, { status: 400 })
check('invented identifiers, reversed source types, and empty reasons are rejected')
await post('mapping', '/api/v1/projects/another-project/mappings', proposal, { status: 403 })
await request('mapping', `/api/v1/projects/another-project/mappings/${link.mapping_id}`, { status: 403 })
await request('mapping', base + '/mappings', { apiKey: 'wrong', status: 401 })
check('cross-project evidence access and missing credentials are rejected')
const resolve = endpoint => request('mapping', base + '/mapping-resolutions?' +
  new URLSearchParams({ source: endpoint.sourceId, namespace: endpoint.namespace, value: endpoint.value }))
assert.equal((await resolve(log123)).status, 'UNRESOLVED')
const approveBody = { action: 'APPROVE', reason: '양쪽 원본과 주문 식별자 의미를 검토했습니다.' }
const approvalKey = randomUUID()
const decidePath = base + `/mappings/${link.mapping_id}/decisions`
const approved = await post('mapping', decidePath, approveBody, { version: 1, command: approvalKey })
check('approval activates identifier resolution', () => assert.equal(approved.status, 'APPROVED'))
assert.deepEqual((await resolve(log123)).entity_ids, [approved.entity_id])
assert.equal((await resolve(logRequest)).status, 'UNRESOLVED')
assert.equal((await resolve(logOther)).status, 'UNRESOLVED')
check('same text in other namespaces or source instances is not implicitly merged')
const approvalReplay = await post('mapping', decidePath, approveBody, { version: 1, command: approvalKey })
check('decision retry returns original receipt', () => assert.equal(approvalReplay.version, 2))
await post('mapping', decidePath, { action: 'WITHDRAW', reason: 'old client' }, { version: 1, status: 412 })
await post('mapping', decidePath, { action: 'REJECT', reason: 'invalid transition' }, { version: 2, status: 409 })
check('stale edits and invalid transitions are rejected')
const conflict = await post('mapping', base + '/mappings', { database: db124, log: log123, reason: '다른 대상 연결 후보' })
await post('mapping', base + `/mappings/${conflict.mapping_id}/decisions`, approveBody, { version: 1, status: 409 })
check('one log identifier cannot be approved for two DB targets')
const withdrawn = await post('mapping', decidePath, { action: 'WITHDRAW', reason: '연결 범위를 재검토하기 위해 철회합니다.' }, { version: 2 })
assert.equal(withdrawn.status, 'WITHDRAWN')
assert.equal((await resolve(log123)).status, 'UNRESOLVED')
check('withdrawal immediately removes the effective mapping')
await post('mapping', decidePath, approveBody, { version: 3, status: 409 })
check('withdrawn proposals cannot silently reactivate')
const newProposal = await post('mapping', base + '/mappings', proposal)
assert.notEqual(newProposal.mapping_id, link.mapping_id)
assert.equal(newProposal.entity_id, link.entity_id)
check('re-proposal keeps a new decision history and stable DB target identity')
const candidate = await post('mapping', base + '/mappings', { database: db124, log: log124, reason: '동시 검토 테스트' })
const concurrent = await Promise.all(['APPROVE', 'REJECT'].map(async action => {
  const response = await fetch(servers.mapping + base + `/mappings/${candidate.mapping_id}/decisions`, {
    method: 'POST', headers: { ...session.headers(), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), 'If-Match': '1' },
    body: JSON.stringify({ action, reason: '동일 버전을 동시에 검토합니다.' }),
  })
  return response.status
}))
check('concurrent review permits exactly one transition', () => assert.deepEqual(concurrent.sort(), [200, 412]))
const rejected = await post('mapping', base + `/mappings/${conflict.mapping_id}/decisions`, { action: 'REJECT', reason: '원본의 주문 번호와 다릅니다.' }, { version: 1 })
assert.equal(rejected.status, 'REJECTED')
check('rejection retains the original proposal and reason')
const manual = await post('mapping', base + '/mappings', { database: db123, log: legacy, reason: '외부 대응표를 확인할 수 있어 검토 요청합니다.' })
check('unequal values and unknown event time can be proposed with explicit evidence', () => assert.equal(manual.status, 'PROPOSED'))
// Leave a reviewed, approved example for the UI.
await post('mapping', base + `/mappings/${newProposal.mapping_id}/decisions`, approveBody, { version: 1 })
const history = await request('mapping', base + `/mapping-events?mappingId=${link.mapping_id}`)
check('proposal, approval, withdrawal retain immutable versioned evidence', () => {
  assert.deepEqual(history.map(e => e.event_type), ['MappingProposed', 'MappingApproved', 'MappingWithdrawn'])
  assert.deepEqual(history.map(e => e.aggregate.version), [1, 2, 3])
  assert.equal(history[0].payload.mapping.evidence.database.revision_id, db123.revisionId)
})
const all = await request('mapping', base + '/mapping-events?limit=500')
check('mapping journal uses monotonic service revisions', () => all.forEach((e, i) => assert.equal(e.project_revision, i + 1)))
const page = await request('mapping', base + '/mappings?limit=2')
const next = await request('mapping', base + `/mappings?limit=2&after=${page.next_after}`)
check('mapping list is paginated without duplicates', () => assert.equal(new Set([...page.items, ...next.items].map(x => x.mapping_id)).size, 4))
const onlyApproved = await request('mapping', base + '/mappings?status=APPROVED')
check('status filter returns only approved decisions', () => assert.ok(onlyApproved.items.every(x => x.status === 'APPROVED')))
await writeFile(new URL('../.local/mapping-records.json', import.meta.url), JSON.stringify(all, null, 2))
await writeFile(new URL('../.local/mapping-result.json', import.meta.url), JSON.stringify({ project, checks, mappingId: newProposal.mapping_id, at: new Date().toISOString() }, null, 2))
console.log(`\n${checks} mapping integration checks passed. Project: ${project}`)
