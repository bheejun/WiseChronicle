import { kindNames } from './resource-model'
import type { HistoryRecord, Source } from './resource-model'

type Identifier = { sourceId: string; namespace: string; value: string }
export type ApprovedMapping = {
  entity_id: string; evidence: { database: { identifier: Identifier }; log: { identifier: Identifier } }
}
export type Destination = { id: string; name: string; entityId?: string; pending?: boolean }
export type FlowNode = { id: string; name: string; label: string; rows: Set<string>; entityId?: string; pending?: boolean }
export type Flow = { columns: FlowNode[][]; links: { from: string; to: string; rows: Set<string> }[] }

const identifierKey = (id: Identifier) => JSON.stringify([id.sourceId, id.namespace, id.value])

export function resolveDestinations(records: HistoryRecord[], approved: ApprovedMapping[]) {
  const index = new Map<string, Destination>()
  for (const m of approved) {
    const { database, log } = m.evidence
    const destination = { id: 'mapped:' + m.entity_id, name: database.identifier.value, entityId: m.entity_id }
    for (const side of [database, log]) index.set(identifierKey(side.identifier), destination)
  }
  return new Map(records.map(row => {
    const found = new Map<string, Destination>()
    for (const value of row.identifiers ?? []) {
      const target = index.get(identifierKey({ sourceId: row.source.id, namespace: value.namespace, value: value.value }))
      if (target) found.set(target.id, target)
    }
    return [row.revision_id, [...found.values()]]
  }))
}

// Each edge counts distinct revisions. Multi-object records may traverse several edges.
export function makeFlow(records: HistoryRecord[], sources: Source[], destinations: Map<string, Destination[]>): Flow {
  const names = new Map(sources.map(s => [s.source_id, s.name]))
  const groups = [0, 1, 2].map(() => new Map<string, FlowNode>())
  const links = new Map<string, Flow['links'][number]>()
  const add = (col: number, node: Destination, label: string, row: string) => {
    if (!groups[col].has(node.id)) groups[col].set(node.id, { ...node, label, rows: new Set() })
    groups[col].get(node.id)!.rows.add(row)
  }
  const link = (from: string, to: string, row: string) => {
    const key = JSON.stringify([from, to])
    if (!links.has(key)) links.set(key, { from, to, rows: new Set() })
    links.get(key)!.rows.add(row)
  }
  for (const row of records) {
    const rev = row.revision_id
    const source = 'source:' + row.source.id, kind = 'kind:' + row.kind
    add(0, { id: source, name: names.get(row.source.id) ?? row.source.id }, row.source.type, rev)
    add(1, { id: kind, name: kindNames[row.kind] ?? row.kind }, row.kind, rev)
    link(source, kind, rev)
    const targets = destinations.get(rev) ?? []
    for (const target of targets.length ? targets : [{ id: 'unknown', name: '연결 미확인', pending: true }]) {
      add(2, target, target.pending ? '현재 조회 범위' : '승인된 연결', rev)
      link(kind, target.id, rev)
    }
  }
  return {
    columns: groups.map(group => [...group.values()].sort((a, b) => b.rows.size - a.rows.size || a.name.localeCompare(b.name))),
    links: [...links.values()],
  }
}
