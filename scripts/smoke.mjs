// Run against the local services after scripts/start-apps.ps1 or the Compose apps profile.
// Uses only Node.js built-ins. Keeps its own uniquely named project for inspection.
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { adminSession } from './test-session.mjs'
const session = await adminSession()
const key = 'authenticated-session'
const control = process.env.CONTROL_URL || 'http://127.0.0.1:8081'
const ingestion = process.env.INGESTION_URL || 'http://127.0.0.1:8082'
const history = process.env.HISTORY_URL || 'http://127.0.0.1:8083'
const project = `smoke:${Date.now()}`
const base = `/api/v1/projects/${project}`
let checks = 0
function check(name, fn) { fn(); checks++; console.log(`PASS ${name}`) }
async function request(server, path, { method = 'GET', body, command, headers = {}, status = 200 } = {}) {
  const multipart = body instanceof FormData
  const response = await fetch(server + path, {
    method, headers: { ...session.headers(), ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}),
      ...(command ? { 'Idempotency-Key': command } : {}), ...headers },
    body: body ? multipart ? body : JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000),
  })
  const text = await response.text()
  assert.equal(response.status, status, `${method} ${path}: ${text}`)
  return text ? JSON.parse(text) : null
}
const post = (server, path, body, command = randomUUID(), extra = {}) =>
  request(server, path, { method: 'POST', body, command, ...extra })
async function until(fn, predicate, description) {
  const deadline = Date.now() + 45000
  while (Date.now() < deadline) {
    const result = await fn()
    if (predicate(result)) return result
    await delay(400)
  }
  throw Error(`Timed out: ${description}`)
}
async function complete(job) {
  const result = await until(() => request(ingestion, base + `/jobs/${job.job_id}`),
    x => ['FAILED', 'COMPLETED'].includes(x.status), job.job_id)
  assert.equal(result.status, 'COMPLETED', JSON.stringify(result))
  return result
}
async function upload(source, contents, command = randomUUID()) {
  const data = new FormData()
  data.set('file', new Blob([contents]), source === 'csv' ? 'data.csv' : 'data.jsonl')
  return post(ingestion, base + `/sources/${source}/uploads`, data, command, { status: 202 })
}
const projectCommand = randomUUID()
const projectBody = { projectId: project, name: '결제 이력 · 통합 검증' }
const created = await post(control, '/api/v1/projects', projectBody, projectCommand)
const repeated = await post(control, '/api/v1/projects', projectBody, projectCommand)
check('project command is idempotent', () => assert.equal(repeated.record_id, created.record_id))
await post(control, '/api/v1/projects', { ...projectBody, name: 'Changed' }, projectCommand, { status: 409 })
await request(control, '/api/v1/projects', { headers: { Cookie: 'WCSESSION=invalid', 'X-Api-Key': 'incorrect' }, status: 401 })
checks += 2

for (const [sourceId, type, config] of [
  ['logs', 'LOG_FILE', { timeField: 'timestamp', timezone: 'Asia/Seoul', idFields: { order_id: 'orders.id' } }],
  ['csv', 'CSV', { timeField: 'timestamp', timezone: 'Asia/Seoul', idFields: { order_id: 'orders.id' } }],
  ['db', 'POSTGRESQL', { table: 'orders', primaryKey: 'id', createdField: 'created_at', updatedField: 'updated_at', idFields: { id: 'orders.id' } }],
  ['git', 'GIT', {}],
]) {
  await post(control, base + '/sources', { sourceId, name: { logs: '결제 서비스 로그', csv: '운영 이력 CSV', db: '주문 데이터베이스', git: '서비스 변경 이력' }[sourceId], type, config })
}
const eventBody = { aggregateType: 'Note', aggregateId: 'test', eventType: 'NoteAdded', payload: { text: 'audit fixture' } }
const eventCommand = randomUUID()
const event = await post(control, base + '/events', eventBody, eventCommand, { headers: { 'If-Match': '0' } })
const again = await post(control, base + '/events', eventBody, eventCommand, { headers: { 'If-Match': '0' } })
check('event receipt survives newer aggregate version', () => assert.equal(event.record_id, again.record_id))
await post(control, base + '/events', eventBody, randomUUID(), { headers: { 'If-Match': '0' }, status: 412 })
checks++
const concurrent = await Promise.all(Array.from({ length: 4 }, async () => {
  const response = await fetch(control + base + '/events', { method: 'POST', headers: {
    ...session.headers(), 'Idempotency-Key': randomUUID(), 'If-Match': '1', 'Content-Type': 'application/json',
  }, body: JSON.stringify(eventBody) })
  return response.status
}))
check('concurrent version check permits exactly one writer', () => assert.deepEqual(concurrent.sort(), [200, 412, 412, 412]))

const logFile = await readFile(new URL('../fixtures/payment.jsonl', import.meta.url))
const csvFile = await readFile(new URL('../fixtures/orders.csv', import.meta.url))
const uploadCommand = randomUUID()
const logJob = await upload('logs', logFile, uploadCommand)
const duplicateJob = await upload('logs', logFile, uploadCommand)
check('duplicate upload command returns the same job', () => assert.equal(logJob.job_id, duplicateJob.job_id))
const jobs = [logJob, await upload('csv', csvFile),
  await post(ingestion, base + '/sources/db/collections', { mode: 'SNAPSHOT' }, randomUUID(), { status: 202 }),
  await post(ingestion, base + '/sources/git/collections', { mode: 'SNAPSHOT' }, randomUUID(), { status: 202 })]
await Promise.all(jobs.map(complete))
const stats = await until(() => request(history, base + '/history-stats'), x => x.records >= 13, 'four source types normalized')
check('all four source types pass through Kafka', () => { assert.equal(stats.records, 13); assert.equal(stats.quarantined, 0) })
const firstTimeline = await request(history, base + '/timeline')
const records = firstTimeline.items
check('common identifiers link evidence across source types', () =>
  assert.equal(new Set(records.filter(r => r.identifiers.some(i => i.namespace === 'orders.id' && i.value === 'O-123')).map(r => r.source.type)).size, 3))
check('missing event time remains UNKNOWN', () =>
  assert.equal(records.filter(r => r.time.shape === 'UNKNOWN').length, 1))
check('current DB state is separate from timestamp markers', () => {
  const db = records.filter(r => r.source.type === 'POSTGRESQL')
  assert.equal(db.filter(r => r.kind === 'STATE_SNAPSHOT' && r.time.basis === 'OBSERVATION').length, 2)
  assert.equal(db.filter(r => r.kind === 'TIME_MARKER' && !('state' in r.payload)).length, 4)
})
const evidence = await request(history, base + `/records/${records[0].revision_id}/evidence`)
check('raw evidence is retrievable', () => assert.ok(evidence.raw.original))
await request(history, `/api/v1/projects/another-project/records/${records[0].revision_id}/evidence`, { status: 403 })
checks++
const dupe = await upload('logs', logFile)
await complete(dupe)
await until(() => request(history, base + '/history-stats'), x => x.batches === 5, 'duplicate batch consumed')
const duplicateStats = await request(history, base + '/history-stats')
check('same source file does not duplicate logical history', () => assert.equal(duplicateStats.records, 13))

let page = await request(history, base + '/timeline?limit=2')
const fixedSnapshot = page.snapshot_id
const seen = [...page.items]
const extraLine = JSON.stringify({ timestamp: '2026-10-20T10:01:00+09:00', order_id: 'O-125', event_type: 'late.arrival' })
await complete(await upload('logs', extraLine + '\n' + extraLine + '\n'))
await until(() => request(history, base + '/history-stats'), x => x.records === 15, 'late records processed')
while (page.next_cursor) {
  page = await request(history, base + `/timeline?limit=2&snapshot=${fixedSnapshot}&cursor=${page.next_cursor}`)
  seen.push(...page.items)
}
check('snapshot pagination remains stable during late arrival', () => {
  assert.equal(seen.length, 13); assert.equal(new Set(seen.map(r => r.revision_id)).size, 13)
})
let latest = await request(history, base + '/timeline')
check('identical text on distinct file lines retains both occurrences', () =>
  assert.equal(latest.items.filter(r => r.event_type === 'late.arrival').length, 2))

await complete(await upload('logs', JSON.stringify({ event_type: 'x'.repeat(201), message: 'Invalid normalized event type' })))
const quarantined = await until(() => request(history, base + '/history-stats'), x => x.quarantined === 1, 'invalid record quarantined')
check('invalid record is durably quarantined without poisoning valid history', () => assert.equal(quarantined.records, 15))
const incremental = await complete(await post(ingestion, base + '/sources/db/collections', { mode: 'INCREMENTAL' }, randomUUID(), { status: 202 }))
await until(() => request(history, base + '/history-stats'), x => x.records === 18, 'incremental observations normalized')
check('DB incremental collection uses the committed overlap watermark', () => assert.equal(incremental.accepted_count, 1))
latest = await request(history, base + '/timeline')

const controlEvents = await request(control, base + '/platform-events')
const ingestionEvents = await request(ingestion, base + '/collection-events')
check('journal records have monotonic revisions within each service', () => {
  for (const list of [controlEvents, ingestionEvents]) {
    assert.ok(list.length > 0)
    for (let i = 1; i < list.length; i++) assert.ok(list[i].project_revision > list[i - 1].project_revision)
  }
})
await mkdir(new URL('../.local/', import.meta.url), { recursive: true })
await writeFile(new URL('../.local/smoke-records.json', import.meta.url), JSON.stringify([...latest.items, ...controlEvents, ...ingestionEvents], null, 2))
await writeFile(new URL('../.local/smoke-result.json', import.meta.url), JSON.stringify({ project, checks, records: latest.items.length, at: new Date().toISOString() }, null, 2))
console.log(`\n${checks} integration checks passed. Project: ${project}`)
