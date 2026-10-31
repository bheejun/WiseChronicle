// Real sessions and separate users. All writes target a new synthetic project.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { Session, adminSession, controlUrl } from './test-session.mjs'
const hosts = { control: controlUrl, ingestion: process.env.INGESTION_URL || 'http://127.0.0.1:8082', history: process.env.HISTORY_URL || 'http://127.0.0.1:8083', mapping: process.env.MAPPING_URL || 'http://127.0.0.1:8084' }
const admin = await adminSession(), suffix = Date.now(), project = `auth:${suffix}`, base = `/api/v1/projects/${project}`
let checks = 0
const check = name => { checks++; console.log(`PASS ${name}`) }
async function request(session, server, path, { body, status = 200, version, key = randomUUID(), headers = {}, method } = {}) {
  const multipart = body instanceof FormData
  const response = await (session ? session.fetch.bind(session) : fetch)(hosts[server] + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'), headers: { ...(body !== undefined && !multipart ? { 'Content-Type': 'application/json' } : {}), 'Idempotency-Key': key, ...(version !== undefined ? { 'If-Match': String(version) } : {}), ...headers },
    body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
  })
  const data = await response.json(); assert.equal(response.status, status, `${server} ${path}: ${JSON.stringify(data)}`); return data
}
async function wait(fn, predicate) { for (let n = 0; n < 100; n++) { const value = await fn(); if (predicate(value)) return value; await delay(300) } throw Error('Collection timed out') }
await request(admin, 'control', '/api/v1/projects', { body: { projectId: project, name: '사용자·권한 검증' } })
const accounts = {}
for (const role of ['ANNOTATOR', 'REVIEWER', 'VIEWER', 'OUTSIDER', 'OTHER']) {
  const username = `${role.toLowerCase()}_${suffix}`, password = randomUUID()
  const user = await request(admin, 'control', '/api/v1/admin/users', { body: { username, displayName: `${role} 검증 사용자`, password } })
  const session = await new Session().login(username, password); accounts[role] = { username, password, user, session }
  if (role !== 'OUTSIDER') await request(admin, 'control', base + '/members', { body: { username, role: role === 'OTHER' ? 'ANNOTATOR' : role }, version: 0 })
}
const worker = accounts.ANNOTATOR.session, reviewer = accounts.REVIEWER.session, viewer = accounts.VIEWER.session, outsider = accounts.OUTSIDER.session
check('administrator creates users and assigns distinct project roles')
const fresh = new Session(), csrfResponse = await fresh.fetch(controlUrl + '/api/v1/auth/csrf')
assert.match(csrfResponse.headers.get('set-cookie'), /HttpOnly/i)
assert.match(csrfResponse.headers.get('set-cookie'), /SameSite=Strict/i)
fresh.csrf = (await csrfResponse.json()).csrf
const anonymousCookie = fresh.cookie
await fresh.login(accounts.OUTSIDER.username, accounts.OUTSIDER.password)
assert.notEqual(fresh.cookie, anonymousCookie)
await request(null, 'control', '/api/v1/auth/me', { headers: { Cookie: anonymousCookie }, status: 401 })
check('login rotates the session identifier and sets an HttpOnly, SameSite cookie')
await request(null, 'control', '/api/v1/auth/login', { body: { username: accounts.OUTSIDER.username, password: accounts.OUTSIDER.password }, status: 403 })
const wrong = new Session(), wrongCsrf = await wrong.fetch(controlUrl + '/api/v1/auth/csrf'); wrong.csrf = (await wrongCsrf.json()).csrf
for (let attempt = 0; attempt < 10; attempt++) await request(wrong, 'control', '/api/v1/auth/login', { body: { username: `missing_${suffix}`, password: 'incorrect-password' }, status: 401 })
await request(wrong, 'control', '/api/v1/auth/login', { body: { username: `missing_${suffix}`, password: 'incorrect-password' }, status: 429 })
check('login itself requires CSRF and repeated failed attempts are rate limited')
const paths = { control: base + '/sources', ingestion: base + '/jobs', history: base + '/history-stats', mapping: base + '/labels' }
for (const [server, path] of Object.entries(paths)) {
  await request(null, server, path, { status: 401 })
  await request(null, server, path, { status: 401, headers: { 'X-Api-Key': 'local-development-key', 'X-User-Id': admin.user.id, 'X-Role': 'ADMIN' } })
  await request(outsider, server, path, { status: 403 })
  await request(viewer, server, path)
  check(`${server}: authentication, forged headers, project isolation and member reads`)
}
assert.ok((await request(viewer, 'control', '/api/v1/projects')).every(p => p.project_id === project))
assert.equal((await request(outsider, 'control', '/api/v1/projects')).length, 0)
await request(outsider, 'control', '/api/v1/projects', { body: { projectId: project, name: 'attempted takeover' }, status: 403 })
check('project listing is membership-scoped and duplicate project creation cannot claim ownership')
await request(worker, 'control', '/api/v1/admin/users', { status: 403 })
await request(worker, 'control', base + '/members', { body: { username: accounts.ANNOTATOR.username, role: 'ADMIN' }, version: 1, status: 403 })
await request(viewer, 'mapping', base + '/labels', { body: { name: 'denied', description: '' }, status: 403 })
check('users cannot grant themselves privileges or write with a viewer role')
await request(admin, 'control', base + '/members', { body: { username: admin.user.username, role: 'REMOVE' }, version: 1, status: 409 })
check('the last project administrator cannot be removed')
await request(admin, 'control', base + '/sources', { body: { sourceId: 'bad', name: 'CSRF', type: 'LOG_FILE', config: {} }, headers: { 'X-CSRF-TOKEN': '' }, status: 403 })
await request(worker, 'mapping', base + '/labels', { body: { name: 'CSRF', description: '' }, headers: { 'X-CSRF-TOKEN': 'invalid' }, status: 403 })
check('both control and downstream services reject missing or forged CSRF tokens')
for (const [sourceId, type, config] of [['db', 'POSTGRESQL', { table: 'orders', primaryKey: 'id', idFields: { id: 'orders.id' } }], ['logs', 'LOG_FILE', { timeField: 'timestamp', idFields: { order_id: 'orders.id' } }]])
  await request(admin, 'control', base + '/sources', { body: { sourceId, name: sourceId, type, config } })
await request(worker, 'ingestion', base + '/sources/db/collections', { body: {}, status: 403 })
const dbJob = await request(admin, 'ingestion', base + '/sources/db/collections', { body: { mode: 'SNAPSHOT' }, status: 202 })
const file = new FormData(); file.set('file', new Blob([JSON.stringify({ order_id: 'O-123', timestamp: '2026-10-20T10:00:00Z', message: 'Authorization integration fixture' })]), 'auth.jsonl')
const logJob = await request(admin, 'ingestion', base + '/sources/logs/uploads', { body: file, status: 202 })
for (const job of [dbJob, logJob]) assert.equal((await wait(() => request(admin, 'ingestion', base + `/jobs/${job.job_id}`), j => ['COMPLETED', 'FAILED'].includes(j.status))).status, 'COMPLETED')
await wait(() => request(admin, 'history', base + '/history-stats'), stats => stats.records === 7)
check('administrator ingestion works with private service-to-service authentication')
const endpoints = []
for (const source of ['db', 'logs']) {
  const row = (await request(worker, 'history', base + `/identifiers?source=${source}&value=O-123`)).items[0]
  endpoints.push({ sourceId: source, revisionId: row.record.revision_id, namespace: row.namespace, value: row.value, fieldPath: row.field_path })
}
const link = await request(worker, 'mapping', base + '/mappings', { body: { database: endpoints[0], log: endpoints[1], reason: '작업자가 원본을 대조했습니다.' }, headers: { 'X-User-Id': admin.user.id } })
await request(worker, 'mapping', base + `/mappings/${link.mapping_id}/decisions`, { body: { action: 'APPROVE', reason: 'denied' }, version: 1, status: 403 })
await request(reviewer, 'mapping', base + `/mappings/${link.mapping_id}/decisions`, { body: { action: 'APPROVE', reason: '검수자가 연결 근거를 확인했습니다.' }, version: 1 })
const mappingEvents = await request(viewer, 'mapping', base + `/mapping-events?mappingId=${link.mapping_id}`)
assert.deepEqual(mappingEvents.map(e => e.actor.id), [accounts.ANNOTATOR.user.id, accounts.REVIEWER.user.id])
assert.ok(mappingEvents.every(e => e.actor.type === 'HUMAN' && e.actor.display_name))
check('proposal and approval retain the actual worker and reviewer, ignoring forged actor headers')
const timeline = await request(worker, 'mapping', base + `/entities/${link.entity_id}/timeline`)
const label = await request(worker, 'mapping', base + '/labels', { body: { name: '권한 검증 라벨', description: '실제 사용자별 판단' } })
const apply = { labelId: label.label_id, mappingVersion: timeline.mapping_version, snapshotId: timeline.snapshot_id, revisionIds: [timeline.items[0].revision_id], reason: '작업자 판단' }
const applyKey = randomUUID(), annotation = await request(worker, 'mapping', base + `/entities/${link.entity_id}/annotations`, { body: apply, key: applyKey })
assert.equal(annotation.created_by, accounts.ANNOTATOR.user.id)
await request(reviewer, 'mapping', base + `/entities/${link.entity_id}/annotations`, { body: apply, key: applyKey, status: 409 })
check('label authors are preserved and idempotency receipts are bound to the requesting user')
await request(accounts.OTHER.session, 'mapping', base + `/annotations/${annotation.annotation_id}/withdraw`, { body: { reason: 'not my annotation' }, version: 1, status: 403 })
await request(reviewer, 'mapping', base + `/annotations/${annotation.annotation_id}/withdraw`, { body: { reason: '검수자 정정' }, version: 1 })
const annotationEvents = await request(viewer, 'mapping', base + `/annotation-events?annotationId=${annotation.annotation_id}`)
assert.deepEqual(annotationEvents.map(e => e.actor.id), [accounts.ANNOTATOR.user.id, accounts.REVIEWER.user.id])
check('workers can only withdraw their own labels; reviewer withdrawal retains both actors')
const reapply = await request(worker, 'mapping', base + `/entities/${link.entity_id}/annotations`, { body: apply })
await request(worker, 'mapping', base + `/annotations/${reapply.annotation_id}/withdraw`, { body: { reason: '작성자 철회' }, version: 1 })
check('a worker can withdraw their own annotation')
await request(outsider, 'history', base + `/records/${timeline.items[0].revision_id}/evidence`, { status: 403 })
await request(viewer, 'history', base.replace(project, 'another-project') + `/records/${timeline.items[0].revision_id}/evidence`, { status: 403 })
check('raw evidence is protected by project membership, including guessed record identifiers')
const serviceKey = process.env.WC_SERVICE_KEY || (await readFile(process.env.WC_SERVICE_KEY_FILE || '.local/secrets/service-key', 'utf8')).trim()
await request(null, 'history', base + '/history-stats', { headers: { 'X-Service-Key': serviceKey }, status: 401 })
await request(null, 'history', base.replace('/api/', '/internal/') + `/records/${timeline.items[0].revision_id}`, { status: 401 })
await request(null, 'history', base.replace('/api/', '/internal/') + `/records/${timeline.items[0].revision_id}`, { headers: { 'X-Service-Key': serviceKey } })
await request(null, 'mapping', base.replace('/api/', '/internal/') + '/labels', { headers: { 'X-Service-Key': serviceKey }, status: 401 })
check('service credentials grant only dedicated internal read/verification routes')
const memberKey = randomUUID(), memberBody = { username: accounts.VIEWER.username, role: 'REMOVE' }
await request(admin, 'control', base + '/members', { body: memberBody, version: 1, key: memberKey })
await request(admin, 'control', base + '/members', { body: memberBody, version: 1, key: memberKey })
for (const [server, path] of Object.entries(paths)) await request(viewer, server, path, { status: 403 })
await request(admin, 'control', base + '/members', { body: { username: accounts.VIEWER.username, role: 'VIEWER' }, version: 1, status: 412 })
await request(admin, 'control', base + '/members', { body: { username: accounts.VIEWER.username, role: 'VIEWER' }, version: 2 })
for (const [server, path] of Object.entries(paths)) await request(viewer, server, path)
check('revocation is immediate on all APIs; retries, stale versions and re-grants preserve membership history')
await request(admin, 'control', base + '/members', { body: { username: accounts.ANNOTATOR.username, role: 'VIEWER' }, version: 1 })
await request(worker, 'mapping', base + '/labels', { body: { name: 'downgraded', description: '' }, status: 403 })
check('an existing session cannot retain privileges after a role downgrade')
const secondSession = await new Session().login(accounts.OTHER.username, accounts.OTHER.password), newPassword = randomUUID()
await request(accounts.OTHER.session, 'control', '/api/v1/auth/password', { body: { currentPassword: accounts.OTHER.password, newPassword } })
await request(secondSession, 'mapping', base + '/labels', { status: 401 })
await new Session().login(accounts.OTHER.username, newPassword)
check('password changes invalidate other sessions and preserve account identity')
await request(viewer, 'control', '/api/v1/auth/logout', { body: {} })
for (const [server, path] of Object.entries(paths)) await request(viewer, server, path, { status: 401 })
check('logout invalidates the session across all services')
const persisted = await request(admin, 'mapping', base + `/entities/${link.entity_id}/annotations`, { body: apply })
const securityEvents = await request(admin, 'control', base + '/platform-events?limit=500')
assert.ok(securityEvents.filter(e => e.event_type === 'ProjectMembershipChanged').every(e => e.actor.id === admin.user.id))
assert.ok(!(JSON.stringify(await request(admin, 'control', '/api/v1/admin/users'))).includes('password_hash'))
check('membership decisions are audited and password hashes never leave the identity service')
await writeFile('.local/auth-result.json', JSON.stringify({ checks, project, entity: link.entity_id, mappingId: link.mapping_id, annotationId: persisted.annotation_id, revisionId: timeline.items[0].revision_id, userIds: Object.fromEntries(Object.entries(accounts).map(([r, a]) => [r, a.user.id])) }, null, 2))
console.log(`\n${checks} identity and authorization integration checks passed`)
