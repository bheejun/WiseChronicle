// Creates an isolated fixture project, then exercises the real services and databases.
import './mapping-smoke.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
const { project, mappingId } = JSON.parse(await readFile(new URL('../.local/mapping-result.json', import.meta.url)))
import { adminSession } from './test-session.mjs'
const session = await adminSession()
const key = 'authenticated-session'
const hosts = { mapping: process.env.MAPPING_URL || 'http://127.0.0.1:8084', history: process.env.HISTORY_URL || 'http://127.0.0.1:8083', ingestion: process.env.INGESTION_URL || 'http://127.0.0.1:8082' }
const base = `/api/v1/projects/${project}`
let checks = 0
function check(name, fn = () => {}) { fn(); checks++; console.log(`PASS ${name}`) }
async function request(server, path, { body, command, version, status = 200, apiKey = key } = {}) {
  const form = body instanceof FormData
  const response = await fetch(hosts[server] + path, { method: body ? 'POST' : 'GET',
    headers: { ...(apiKey === key ? session.headers() : { Cookie: 'WCSESSION=invalid' }), ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...(body ? { 'Idempotency-Key': command || randomUUID() } : {}), ...(version ? { 'If-Match': String(version) } : {}) },
    body: body ? form ? body : JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) })
  const result = await response.json(); assert.equal(response.status, status, `${path}: ${JSON.stringify(result)}`); return result
}
const get = (path, opts) => request('mapping', base + path, opts)
const post = (path, body, opts = {}) => get(path, { body, ...opts })
const mapping = await get(`/mappings/${mappingId}`), entity = mapping.entity_id, path = `/entities/${entity}`
const initial = await get(path + '/timeline')
check('approved identity merges DB state, reported timestamps, and logs', () => {
  assert.equal(initial.items.length, 4)
  assert.equal(initial.items.filter(r => r.kind === 'TIME_MARKER').length, 2)
  assert.equal(initial.items.filter(r => r.kind === 'STATE_SNAPSHOT').length, 1)
  assert.equal(initial.items.filter(r => r.kind === 'LOG_ENTRY').length, 1)
  assert.ok(initial.items.every(r => ['db', 'logs'].includes(r.source.id)))
})
const log = initial.items.find(r => r.kind === 'LOG_ENTRY'), db = initial.items.find(r => r.kind === 'STATE_SNAPSHOT')
const scope = mapping.evidence.database.identifier
const duplicate = await post('/mappings', { database: scope, log: { ...mapping.evidence.log.identifier, namespace: 'payment.request_id', fieldPath: '/request_id' }, reason: '같은 로그 기록의 다른 식별자로 연결' })
await post(`/mappings/${duplicate.mapping_id}/decisions`, { action: 'APPROVE', reason: '같은 대상의 요청 식별자로 확인' }, { version: 1 })
const dedup = await get(path + '/timeline')
check('multiple approved identity paths do not duplicate a revision', () => assert.equal(dedup.items.length, 4))
await get(path + '/timeline?' + new URLSearchParams({ snapshot: initial.snapshot_id, mappingVersion: initial.mapping_version }), { status: 409 })
check('a changed mapping invalidates an earlier read snapshot')
const unknownProposal = (await get('/mappings?status=PROPOSED&limit=100')).items.find(m => m.evidence.log.identifier.value === 'legacy-123')
await post(`/mappings/${unknownProposal.mapping_id}/decisions`, { action: 'APPROVE', reason: '외부 대응표와 원본 비교 후 승인' }, { version: 1 })
const first = await get(path + '/timeline?limit=1')
await request('history', base + '/timeline?' + new URLSearchParams({ snapshot: first.snapshot_id }), { status: 410 })
let pages = [...first.items], next = first.next_cursor
while (next) { const p = await get(path + '/timeline?' + new URLSearchParams({ snapshot: first.snapshot_id, mappingVersion: first.mapping_version, cursor: next, limit: '1' })); pages.push(...p.items); next = p.next_cursor }
check('keyset pages are chronological, complete, and unique', () => {
  assert.equal(pages.length, 5); assert.equal(new Set(pages.map(r => r.revision_id)).size, 5)
  const times = pages.map(r => Date.parse(r.time.at || r.time.from || r.observed_at)); assert.deepEqual(times, [...times].sort((a, b) => a - b))
})
check('unknown time remains unknown rather than becoming event time', () => assert.ok(pages.some(r => r.time.shape === 'UNKNOWN' && r.provenance.quality_flags.includes('TIME_UNKNOWN'))))
await get(path + '/timeline?' + new URLSearchParams({ snapshot: first.snapshot_id, mappingVersion: first.mapping_version, cursor: 'not-json' }), { status: 400 })
const newer = await get(path + '/timeline?limit=1')
await get(path + '/timeline?' + new URLSearchParams({ snapshot: newer.snapshot_id, mappingVersion: newer.mapping_version, cursor: first.next_cursor }), { status: 400 })
check('malformed and cross-snapshot cursors are rejected')
const form = new FormData(); form.set('file', new Blob([JSON.stringify({ timestamp: '2020-01-01T00:00:00Z', order_id: 'O-123', event_type: 'late.arrival' })]), 'late.jsonl')
const job = await request('ingestion', base + '/sources/logs/uploads', { body: form, status: 202 })
let fresh
for (let i = 0; i < 100; i++) { fresh = await get(path + '/timeline'); if (fresh.items.some(r => r.event_type === 'late.arrival')) break; await delay(400) }
assert.ok(fresh.items.some(r => r.event_type === 'late.arrival'), `job ${job.job_id} did not become visible`)
const old = await get(path + '/timeline?' + new URLSearchParams({ snapshot: first.snapshot_id, mappingVersion: first.mapping_version }))
check('late arriving batches do not enter an existing snapshot', () => { assert.equal(old.items.length, 5); assert.equal(fresh.items.length, 6) })
const labelBody = { name: '결제 지연', description: 'DB와 로그의 시각 및 결과를 함께 확인한 지연 사례' }, labelKey = randomUUID()
const label = await post('/labels', labelBody, { command: labelKey })
assert.equal((await post('/labels', labelBody, { command: labelKey })).label_id, label.label_id)
await post('/labels', labelBody, { status: 409 })
await post('/labels', { ...labelBody, name: ' ' }, { status: 400 })
await post('/labels', { ...labelBody, name: 'changed' }, { command: labelKey, status: 409 })
check('label catalog validates names, rejects duplicates, and retries idempotently')
const applyBody = { labelId: label.label_id, mappingVersion: first.mapping_version, snapshotId: first.snapshot_id, revisionIds: [db.revision_id, log.revision_id], reason: 'DB 관측과 결제 지연 로그를 함께 검토했습니다.' }, applyKey = randomUUID()
const annotation = await post(path + '/annotations', applyBody, { command: applyKey })
check('batch labeling preserves record checksums and mapping versions', () => {
  assert.equal(annotation.status, 'ACTIVE'); assert.equal(annotation.records.length, 2)
  assert.ok(annotation.records.every(r => /^[a-f0-9]{64}$/.test(r.checksum)))
  assert.equal(annotation.basis.mappings.length, 3)
})
assert.equal((await post(path + '/annotations', applyBody, { command: applyKey })).annotation_id, annotation.annotation_id)
await post(path + '/annotations', { ...applyBody, reason: 'changed' }, { command: applyKey, status: 409 })
await post(path + '/annotations', applyBody, { status: 409 })
check('annotation retries and overlapping active labels cannot create duplicates')
await post(path + '/annotations', { ...applyBody, revisionIds: [] }, { status: 400 })
await post(path + '/annotations', { ...applyBody, revisionIds: [log.revision_id, log.revision_id] }, { status: 400 })
await post(path + '/annotations', { ...applyBody, reason: ' ' }, { status: 400 })
await post(path + '/annotations', { ...applyBody, snapshotId: randomUUID() }, { status: 410 })
await post(path + '/annotations', { ...applyBody, revisionIds: [fresh.items.find(r => r.event_type === 'late.arrival').revision_id] }, { status: 409 })
const otherRecord = (await request('history', base + '/identifiers?source=logs-other')).items[0].record.revision_id
await post(path + '/annotations', { ...applyBody, revisionIds: [otherRecord] }, { status: 409 })
await post(path + '/annotations', { ...applyBody, labelId: randomUUID(), revisionIds: [pages.find(r => r.kind === 'TIME_MARKER').revision_id] }, { status: 404 })
check('empty, duplicate, foreign, post-snapshot records and missing labels are rejected')
await request('mapping', `/api/v1/projects/another-project/annotations/${annotation.annotation_id}`, { status: 403 })
await request('mapping', `/api/v1/projects/another-project/entities/${entity}/annotations`, { body: applyBody, status: 403 })
await get('/labels', { apiKey: 'wrong', status: 401 })
check('annotations are isolated by project and require authentication')
const withdrawKey = randomUUID(), withdrawal = { reason: '시각만으로 실패 여부를 단정하기 어려워 철회합니다.' }
await post(`/annotations/${annotation.annotation_id}/withdraw`, withdrawal, { version: 2, status: 412 })
const withdrawn = await post(`/annotations/${annotation.annotation_id}/withdraw`, withdrawal, { version: 1, command: withdrawKey })
assert.equal(withdrawn.status, 'WITHDRAWN')
assert.equal((await post(`/annotations/${annotation.annotation_id}/withdraw`, withdrawal, { version: 1, command: withdrawKey })).version, 2)
await post(`/annotations/${annotation.annotation_id}/withdraw`, withdrawal, { version: 2, status: 409 })
check('withdrawals enforce version checks and preserve idempotent receipts')
const reapplied = await post(path + '/annotations', { ...applyBody, reason: '원본을 다시 검토하여 지연 라벨을 적용합니다.' })
check('reapplying after withdrawal creates a separate judgment', () => assert.notEqual(reapplied.annotation_id, annotation.annotation_id))
const another = await post('/labels', { name: '동시 적용 검증', description: '' })
const concurrentBody = { ...applyBody, labelId: another.label_id }
const concurrent = await Promise.all([1,2].map(async () => {
  const r = await fetch(hosts.mapping + base + path + '/annotations', { method: 'POST', headers: { ...session.headers(), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, body: JSON.stringify(concurrentBody) }); return r.status
}))
check('concurrent duplicate labeling allows exactly one transaction', () => assert.deepEqual(concurrent.sort(), [200,409]))
const otherIdentifier = (await request('history', base + '/identifiers?source=logs-other&value=O-123')).items[0]
const raceMapping = await post('/mappings', { database: scope, log: { sourceId: 'logs-other', namespace: otherIdentifier.namespace, value: otherIdentifier.value, revisionId: otherIdentifier.record.revision_id, fieldPath: otherIdentifier.field_path }, reason: '동시 철회와 라벨 적용 검증' })
await post(`/mappings/${raceMapping.mapping_id}/decisions`, { action: 'APPROVE', reason: '동시성 검증용 연결 승인' }, { version: 1 })
const raceSnapshot = await get(path + '/timeline'), raceLabel = await post('/labels', { name: '연결 철회 경합', description: '' })
const raceBody = { ...applyBody, labelId: raceLabel.label_id, snapshotId: raceSnapshot.snapshot_id, mappingVersion: raceSnapshot.mapping_version }
const [raceApply] = await Promise.all([
  fetch(hosts.mapping + base + path + '/annotations', { method: 'POST', headers: { ...session.headers(), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, body: JSON.stringify(raceBody) }).then(async r => ({ status: r.status, data: await r.json() })),
  post(`/mappings/${raceMapping.mapping_id}/decisions`, { action: 'WITHDRAW', reason: '라벨 적용과 동시에 연결 철회' }, { version: 2 }),
])
assert.ok([200,409].includes(raceApply.status), JSON.stringify(raceApply))
if (raceApply.status === 200) {
  const a = (await get(`/annotation-events?annotationId=${raceApply.data.annotation_id}`))[0]
  const w = (await get(`/mapping-events?mappingId=${raceMapping.mapping_id}`)).find(e => e.event_type === 'MappingWithdrawn')
  assert.ok(a.project_revision < w.project_revision)
}
check('a mapping-withdrawal race cannot commit labeling after the withdrawal')
const labelPage = await get('/labels?limit=1'), nextLabel = await get(`/labels?limit=1&after=${labelPage.next_after}`)
check('label catalog pagination does not repeat definitions', () => assert.notEqual(labelPage.items[0].label_id, nextLabel.items[0].label_id))
for (const m of [mapping, { ...duplicate, version: 2 }, { ...unknownProposal, version: 2 }]) await post(`/mappings/${m.mapping_id}/decisions`, { action: 'WITHDRAW', reason: '연결 변경 후 조회와 라벨 보존 검증' }, { version: 2 })
const inactive = await get(path + '/timeline')
check('withdrawing every mapping removes all current timeline records', () => { assert.equal(inactive.active, false); assert.equal(inactive.items.length, 0) })
const history = await get(path + '/annotations')
check('previous labels remain auditable and are marked for basis review', () => { assert.ok(history.items.length >= 3); assert.ok(history.items.every(a => !a.basis_current)) })
assert.ok((await get('/entities')).items.some(e => e.entity_id === entity && e.approved_links === 0))
await post(path + '/annotations', { ...applyBody, labelId: another.label_id }, { status: 409 })
check('historical targets remain discoverable, but stale approvals cannot label new records')
await post(`/annotations/${reapplied.annotation_id}/withdraw`, { reason: '연결 철회 후에도 라벨 철회 가능' }, { version: 1 })
const audit = await get(`/annotation-events?annotationId=${annotation.annotation_id}`)
check('immutable journal retains apply and withdraw reasons and versions', () => {
  assert.deepEqual(audit.map(e => e.event_type), ['AnnotationApplied','AnnotationWithdrawn'])
  assert.deepEqual(audit.map(e => e.aggregate.version), [1,2]); assert.equal(audit[0].payload.reason, applyBody.reason)
})
// Restore a reviewed mapping and leave a clearly labeled example in the browser.
const restored = await post('/mappings', { database: mapping.evidence.database.identifier, log: mapping.evidence.log.identifier, reason: '통합 타임라인 예제 연결 재검토' })
await post(`/mappings/${restored.mapping_id}/decisions`, { action: 'APPROVE', reason: 'DB와 로그 원본 확인 완료' }, { version: 1 })
const latest = await get(path + '/timeline')
const final = await post(path + '/annotations', { ...applyBody, mappingVersion: latest.mapping_version, snapshotId: latest.snapshot_id, reason: '최신 승인 연결에서 결제 지연을 확인했습니다.' })
const one = await get(path + '/annotations?limit=1'), two = await get(path + `/annotations?limit=1&after=${one.next_after}`)
check('annotation pagination preserves distinct judgments', () => assert.notEqual(one.items[0].annotation_id, two.items[0].annotation_id))
const events = await get('/annotation-events?limit=500')
const journal = [...events, ...await get('/mapping-events?limit=500')].sort((a,b) => a.project_revision - b.project_revision)
check('mapping and annotation actions share one ordered decision journal', () => journal.forEach((e,i) => assert.equal(e.project_revision, i+1)))
await writeFile(new URL('../.local/annotation-records.json', import.meta.url), JSON.stringify(events, null, 2))
await writeFile(new URL('../.local/entity-result.json', import.meta.url), JSON.stringify({ project, entity, checks, mappingId: restored.mapping_id, annotationId: final.annotation_id }, null, 2))
console.log(`\n${checks} entity/annotation integration checks passed. Project: ${project}`)
