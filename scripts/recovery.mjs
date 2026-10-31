// Called by recovery-check.sh while the history consumers are stopped, then after they restart.
import { readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const result = JSON.parse(await readFile(new URL('../.local/smoke-result.json', import.meta.url)))
import { adminSession } from './test-session.mjs'
const session = await adminSession()
const key = 'authenticated-session'
const base = `/api/v1/projects/${result.project}`
async function get(port, path) {
  const response = await fetch(`http://127.0.0.1:${port}${base}${path}`, { headers: { ...session.headers() }, signal: AbortSignal.timeout(3000) })
  assert.ok(response.ok)
  return response.json()
}
if (process.argv[2] === 'enqueue') {
  let offline = false
  try { await get(8083, '/history-stats') } catch { offline = true }
  assert.ok(offline, 'Stop history before this check')
  const marker = `recovery.${randomUUID()}`
  const form = new FormData()
  form.set('file', new Blob([JSON.stringify({ timestamp: new Date().toISOString(), event_type: marker, message: 'Queued while the consumer was offline' })]), 'recovery.jsonl')
  const response = await fetch(`http://127.0.0.1:8082${base}/sources/logs/uploads`, {
    method: 'POST', headers: { ...session.headers(), 'Idempotency-Key': randomUUID() }, body: form,
  })
  assert.equal(response.status, 202)
  const job = await response.json()
  for (let attempt = 0; attempt < 60; attempt++) {
    const state = await get(8082, `/jobs/${job.job_id}`)
    assert.notEqual(state.status, 'FAILED', JSON.stringify(state))
    if (state.status === 'COMPLETED') {
      await writeFile(new URL('../.local/recovery.json', import.meta.url), JSON.stringify({ marker, job: job.job_id }))
      console.log('PASS ingestion completes while the history service is offline')
      process.exit(0)
    }
    await delay(500)
  }
  throw Error('Collection did not finish')
}
const recovery = JSON.parse(await readFile(new URL('../.local/recovery.json', import.meta.url)))
for (let attempt = 0; attempt < 120; attempt++) {
  const timeline = await get(8083, '/timeline')
  if (timeline.items.some(r => r.event_type === recovery.marker)) {
    console.log('PASS restarted history consumes the queued batch from Kafka')
    process.exit(0)
  }
  await delay(500)
}
throw Error('History did not catch up')
