// Called before and after a full infrastructure restart. Does not modify existing business records.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { adminSession, Session } from './test-session.mjs'
const mode = process.argv[2], proofFile = process.env.WC_PERSISTENCE_PROOF || '.local/secrets/persistence-proof.json'
const hosts = { control: process.env.CONTROL_URL || 'http://127.0.0.1:8081', ingestion: process.env.INGESTION_URL || 'http://127.0.0.1:8082', history: process.env.HISTORY_URL || 'http://127.0.0.1:8083', mapping: process.env.MAPPING_URL || 'http://127.0.0.1:8084' }
async function state(session, fixture) {
  const base = `/api/v1/projects/${fixture.project}`
  const paths = { sources: ['control', '/sources'], jobs: ['ingestion', '/jobs'], mapping: ['mapping', `/mappings/${fixture.mappingId}`], annotation: ['mapping', `/annotations/${fixture.annotationId}`], record: ['history', `/records/${fixture.revisionId}`], evidence: ['history', `/records/${fixture.revisionId}/evidence`], mappingEvents: ['mapping', '/mapping-events'], annotationEvents: ['mapping', '/annotation-events'], memberships: ['control', '/members'] }
  const result = {}
  for (const [name, [server, path]] of Object.entries(paths)) {
    const response = await session.fetch(hosts[server] + base + path); assert.equal(response.status, 200, `${name} is not readable after restart`); result[name] = await response.json()
  }
  return result
}
if (mode === 'seed') {
  const fixture = JSON.parse(await readFile(process.env.WC_PERSISTENCE_FIXTURE || '.local/auth-result.json', 'utf8')), session = await adminSession()
  if (!fixture.revisionId) {
    const response = await session.fetch(hosts.mapping + `/api/v1/projects/${fixture.project}/annotations/${fixture.annotationId}`)
    assert.equal(response.status, 200)
    fixture.revisionId = (await response.json()).records[0].revision_id
  }
  const before = await state(session, fixture)
  await writeFile(proofFile, JSON.stringify({ cookie: session.cookie, csrf: session.csrf, userId: session.user.id, fixture, before }))
  console.log('Saved restart proof for DB records, raw evidence, judgments, memberships and an active session')
} else if (mode === 'verify') {
  const proof = JSON.parse(await readFile(proofFile, 'utf8')), session = new Session()
  session.cookie = proof.cookie; session.csrf = proof.csrf
  const me = await session.fetch(hosts.control + '/api/v1/auth/me'); assert.equal(me.status, 200, 'Persisted session was lost')
  assert.equal((await me.json()).user.id, proof.userId)
  assert.deepEqual(await state(session, proof.fixture), proof.before)
  // The same session also authenticates downstream service access after restart.
  const read = await session.fetch(hosts.mapping + `/api/v1/projects/${proof.fixture.project}/labels`); assert.equal(read.status, 200)
  console.log('PASS session, project memberships, jobs, mapping, annotation, immutable journals, record and original/checksum survived restart')
} else throw Error('Use seed or verify')
