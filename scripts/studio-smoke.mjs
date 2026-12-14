// Create an isolated, inspectable project using the public authenticated APIs.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import { adminSession, controlUrl, Session } from './test-session.mjs'

const admin = await adminSession()
const hosts = { control: controlUrl, ingestion: process.env.INGESTION_URL || 'http://127.0.0.1:8082',
  history: process.env.HISTORY_URL || 'http://127.0.0.1:8083', mapping: process.env.MAPPING_URL || 'http://127.0.0.1:8084' }
const suffix = Date.now(), project = 'resources:' + suffix
const base = '/api/v1/projects/' + project
async function call(path, body, { status = 200, host = 'mapping', user = admin, key = randomUUID(), version, ndjson = false } = {}) {
  const url = hosts[host] + (path.startsWith('/api/') ? path : base + path)
  const r = await user.fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Idempotency-Key': key, ...(body instanceof FormData ? {} : { 'Content-Type': ndjson ? 'application/x-ndjson' : 'application/json' }),
      ...(version !== undefined ? { 'If-Match': String(version) } : {}) },
    body: body instanceof FormData || ndjson ? body : JSON.stringify(body),
  })
  const text = await r.text()
  assert.equal(r.status, status, path + ' ' + text.slice(0,500))
  return r.headers.get('content-type')?.includes('ndjson') ? text : JSON.parse(text)
}
const control = { host: 'control' }, ingest = { host: 'ingestion', status: 202 }
await call('/api/v1/projects', { projectId: project, name: '자원 모델링 · 결제 복구 ' + String(suffix).slice(-4) }, control)
console.log('Project', project)
const members = {}
for (const role of ['ANNOTATOR','REVIEWER','VIEWER']) {
  const username = 'res_' + role.toLowerCase() + '_' + suffix, password = randomUUID()
  await call('/api/v1/admin/users', { username, displayName: { ANNOTATOR: '라벨 작업자', REVIEWER: '데이터 검수자', VIEWER: '조회 담당자' }[role], password }, control)
  await call('/members', { username, role }, { ...control, version: 0 })
  members[role] = await new Session().login(username,password)
}
const worker = { user: members.ANNOTATOR }, reviewer = { user: members.REVIEWER }, viewer = { user: members.VIEWER }
for (const [sourceId, name, type, format] of [
  ['pay','결제 서비스','API','EVENT'], ['changes','주문 변경분','API','CDC'], ['support','상담 이력','CSV'],
  ['gateway','게이트웨이 로그','LOG_FILE'], ['git','소스 변경 이력','GIT'], ['orders','주문 DB','POSTGRESQL'],
]) {
  await call('/sources', { sourceId,name,type,config: { ...(format ? {format} : {}), timeField: 'timestamp',
    timezone: 'Asia/Seoul', idFields: (type === 'POSTGRESQL' || format === 'CDC') ? {id:'orders.id'} : {order_id:'orders.id'},
    ...(type === 'POSTGRESQL' ? {table:'orders',primaryKey:'id'} : {}) } },control)
}
const t = '2026-12-01T09:00:00+09:00'
const push = '/sources/pay/push', key = randomUUID()
const events = [{ timestamp:t, message:'승인 대기 시간 초과', event_type:'payment.timeout', order_id:'O-123', attempt:1 },
  { timestamp:'2026-12-01T09:01:00+09:00', message:'결제 재시도 성공', event_type:'payment.recovered', order_id:'O-123', attempt:2 }]
const job = await call(push, events, { ...ingest, key })
assert.equal((await call(push, events, { ...ingest, key })).job_id,job.job_id)
await call(push, events[0], { ...ingest, key, status:409 })
await call(push, events[0], { ...ingest, ...worker,status:403 })
await call(push, '{"a":1} garbage', { ...ingest, ndjson:true,status:400 })
await call('/sources/changes/push', {op:'d'}, { ...ingest,status:400 })
await call('/sources/changes/push', [
  {op:'r',after:{id:'O-123',state:'PENDING'}}, {op:'u',timestamp:'2026-12-01T09:02:00+09:00',before:{id:'O-123',state:'PENDING'},after:{id:'O-123',state:'PAID'}},
  {op:'d',before:{id:'O-192',state:'CANCELLED'}},
].map(row => JSON.stringify(row)).join('\n'), { ...ingest,ndjson:true })
for (const [source, content] of [['support','timestamp,order_id,message\n2026-12-01T09:12:00+09:00,O-123,상담 종료\n'],
  ['gateway',JSON.stringify({ timestamp:t,message:'응답 지연', order_id:'O-123' })]]) {
  const form = new FormData()
  form.set('file',new Blob([content]),'input.txt')
  await call('/sources/'+source+'/uploads',form,ingest)
}
for (const source of ['git','orders']) await call('/sources/'+source+'/collections',{mode:'SNAPSHOT'},ingest)
let rows = []
for (let i=0; i<80; i++) {
  rows=(await call('/timeline',undefined,{host:'history'})).items
  if (new Set(rows.map(r=>r.source.id)).size===6 && rows.filter(r=>r.source.type==='API').length===5) break
  await delay(500)
}
assert.equal(new Set(rows.map(r=>r.source.id)).size,6)
assert.equal(rows.filter(r=>r.source.type==='API').length,5)
assert.equal(rows.find(r=>r.operation==='DELETE').identifiers[0].value,'O-192')
assert.equal(rows.find(r=>r.operation==='UPDATE').payload.after.state,'PAID')
console.log('PASS six sources, JSON/JSONL, CDC, replay, malformed input and ingestion permissions')

const type = await call('/studio/types',{ name:'주문',fields:[{name:'금액',type:'NUMBER',required:true}] })
await call('/studio/types',{name:'권한 없음',fields:[]},{...worker,status:403})
const order = { version:0, name:'온라인 주문 123', code:'O-123', typeId:type.id, attributes:{금액:56000} }
await call('/studio/objects',{...order,attributes:{금액:'잘못된 입력'}},{status:400})
const obj = await call('/studio/objects',order)
const serviceType=await call('/studio/types',{name:'서비스',fields:[{name:'운영팀',type:'TEXT',required:true}]})
const svc=await call('/studio/objects',{version:0,name:'결제 게이트웨이',code:'PG-01',typeId:serviceType.id,attributes:{운영팀:'결제팀'}})
const temp=await call('/studio/relations',{subject:obj.id,predicate:'검증용',target:svc.id})
await call('/studio/relations/'+temp.id+'/end',{})
await call('/studio/relations',{subject:obj.id,predicate:'결제 처리',target:svc.id})
assert.equal((await call('/studio',undefined,viewer)).relations.length,1)
const label=await call('/labels',{name:'승인 지연',description:'시간 초과 또는 결제 응답 지연'},worker)
const revisionId = rows.find(r=>r.event_type==='payment.timeout').revision_id
const proposal={ revisionId,objectId:obj.id,labelId:label.label_id,reason:'주문번호와 결제 시간 초과 응답 확인' }
await call('/studio/links',proposal,{...viewer,status:403})
await call('/studio/links',{...proposal,revisionId:randomUUID()},{...worker,status:404})
const command=randomUUID()
const pending=await call('/studio/links',proposal,{...worker,key:command})
assert.equal((await call('/studio/links',proposal,{...worker,key:command})).id,pending.id)
await call('/studio/links',proposal,{...worker,status:409})
const publish={name:'결제 복구 사례',linkIds:[pending.id]}
await call('/studio/datasets',publish,{...reviewer,status:409})
const decide=(l,action,options={})=>call('/studio/links/'+l.id+'/decisions',{action,reason:'근거와 상태 확인'}, {...reviewer,version:l.version,...options})
await decide(pending,'APPROVE',{...worker,status:403})
const approved=await decide(pending,'APPROVE')
assert.equal(approved.author.id,worker.user.user.id)
assert.equal(approved.decision.actor.id,reviewer.user.user.id)
await decide(pending,'REJECT',{status:412})
await call('/studio/datasets',publish,{...worker,status:403})
const snapshot=await call('/studio/datasets',publish,reviewer)
const download=()=>call('/studio/datasets/'+snapshot.id+'/download',undefined,viewer)
const frozen=await download()
assert.equal(createHash('sha256').update(frozen).digest('hex'),snapshot.checksum)
assert.equal(JSON.parse(frozen).record.revision_id,revisionId)
await decide(approved,'WITHDRAW')
await call('/studio/datasets',publish,{...reviewer,status:409})
assert.equal(await download(),frozen)
const rejected=await call('/studio/links',{...proposal,objectId:null},worker)
await decide(rejected,'REJECT')
const outdated=await call('/studio/links',{...proposal,objectId:svc.id},worker)
await call('/studio/objects',{...svc,typeId:svc.type_id,attributes:{운영팀:'플랫폼팀'}})
await decide(outdated,'APPROVE',{status:409})
await decide(outdated,'REJECT')
const ids=[]
for (const [record,objectId,labelId,reason] of [
  [rows.find(r=>r.revision_id===revisionId),obj.id,label.label_id,proposal.reason],
  [rows.find(r=>r.revision_id===revisionId),svc.id,null,'게이트웨이 응답 지연'],
  [rows.find(r=>r.operation==='UPDATE'),obj.id,null,'주문 상태 결제 완료 전환'],
  [rows.find(r=>r.source.id==='gateway'),svc.id,label.label_id,'응답 지연 로그'],
  [rows.find(r=>r.source.id==='support'),obj.id,null,'주문 번호로 상담 연결'],
  [rows.find(r=>r.source.id==='git'),svc.id,null,'예제 저장소 소속'],
]) {
  const link=await call('/studio/links',{revisionId:record.revision_id,objectId,labelId,reason},worker)
  ids.push((await decide(link,'APPROVE')).id)
}
await call('/studio/links',{revisionId:rows.find(r=>r.event_type==='payment.recovered').revision_id,objectId:obj.id,reason:'재시도 복구 확인 요청'},worker)
const next=await call('/studio/datasets',{...publish,linkIds:ids},reviewer)
assert.equal(next.version,2)
assert.equal(next.row_count,6)
assert.equal((await call('/studio/links?status=APPROVED')).items.length,6)
const audit=await call('/annotation-events')
assert.equal(audit.filter(e=>e.event_type==='ResourceDatasetPublished').length,2)
await mkdir('.local',{recursive:true})
await writeFile('.local/studio-records.json',JSON.stringify([...rows,...audit]))
console.log('PASS object fields, relationships, review roles, checksums, concurrent decisions, immutable snapshots and journal')
