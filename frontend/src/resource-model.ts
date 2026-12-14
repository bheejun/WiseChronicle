export type Source = { source_id: string; name: string; type: string; config: Record<string, unknown> }
export type HistoryRecord = {
  record_id: string; revision_id: string; event_type: string; origin: string; kind: string; recorded_at: string; observed_at: string
  time: { shape: string; at?: string; from?: string; to?: string; basis: string }
  source: { id: string; type: string }; payload: Record<string, unknown>
  identifiers: { namespace: string; value: string; field_path: string }[]
  provenance: { quality_flags: string[] }; project_revision?: number
}
export type HistoryPage = { snapshot_id: string; items: HistoryRecord[]; next_cursor: string }
export type SourceModel = {
  name: string; unit: string; description: string; kinds: string[]; time: string; key: string; fields: string[]
}

// The contract describes observations made by each collector, independently of business objects.
export const models: Record<string, SourceModel> = {
  API: {
    name: 'HTTP 이벤트', unit: 'JSON 객체', kinds: ['LOG_ENTRY', 'STATE_CHANGE', 'STATE_SNAPSHOT'],
    description: 'JSON, 배열, JSONL을 받습니다. CDC에서는 op에 따라 변경 전후 값과 작업 종류를 보존합니다.',
    time: '이벤트 시각 · 스냅샷은 관측 시각', key: '요청 키 + 체크섬 + 순번', fields: ['event_type', 'timestamp', 'op', 'before', 'after'],
  },
  POSTGRESQL: {
    name: 'PostgreSQL', unit: '행 스냅샷', kinds: ['STATE_SNAPSHOT', 'TIME_MARKER'],
    description: '한 행의 현재 값과 생성·변경 시각을 분리합니다. 중간 상태와 삭제 이력은 알 수 없습니다.',
    time: '관측 시각 · 생성일 · 변경일', key: '테이블 + 기본키 + 수집 회차',
    fields: ['state', 'field', 'reported_value'],
  },
  LOG_FILE: {
    name: '로그 파일', unit: '한 줄', kinds: ['LOG_ENTRY'],
    description: 'UTF-8 JSONL은 개별 필드를 추출하고, 일반 텍스트는 message에 원문을 담습니다.',
    time: '지정 필드의 발생 시각', key: '파일 체크섬 + 줄 번호', fields: ['message', 'event_type', '…원천 필드'],
  },
  CSV: {
    name: 'CSV', unit: '데이터 행', kinds: ['LOG_ENTRY'],
    description: '첫 행을 열 이름으로 읽고 각 행의 값을 문자열로 보존합니다.',
    time: '지정 열의 발생 시각', key: '파일 체크섬 + 행 번호', fields: ['…헤더의 열 이름'],
  },
  GIT: {
    name: 'Git', unit: '커밋', kinds: ['VCS_COMMIT'],
    description: '로컬 저장소의 커밋과 부모 관계를 읽습니다. 커밋 시각과 배포 시각은 다를 수 있습니다.',
    time: '커밋 시각 · 작성 시각', key: '저장소 + 커밋 해시',
    fields: ['commit', 'parents', 'message', 'author_time', 'committer_time'],
  },
}
export const kindNames: Record<string, string> = {
  LOG_ENTRY: '로그 · 행', STATE_SNAPSHOT: '관측 상태', TIME_MARKER: '시각 정보',
  VCS_COMMIT: '커밋', PLATFORM_EVENT: '플랫폼 이벤트', STATE_CHANGE: '상태 변경',
}
export const displayTime = (r: HistoryRecord) => r.time.at || r.time.from || r.observed_at
export const brief = (r: HistoryRecord) => String(r.payload.message || r.identifiers?.[0]?.value || r.payload.reported_value || r.event_type)

export function fieldProfile(rows: HistoryRecord[]) {
  const fields = new Map<string, { types: Set<string>; count: number; example: string }>()
  for (const row of rows) {
    const payload = row.kind === 'STATE_SNAPSHOT' && row.source.type === 'POSTGRESQL' ? row.payload.state as Record<string, unknown> : row.payload
    for (const [key, value] of Object.entries(payload)) {
      const field = fields.get(key) ?? { types: new Set<string>(), count: 0, example: '' }
      const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
      field.types.add(type)
      if (value != null) {
        field.count++
        if (!field.example) field.example = (typeof value === 'object' ? JSON.stringify(value) : String(value)).slice(0, 100)
      }
      fields.set(key, field)
    }
  }
  return [...fields].sort((a, b) => b[1].count - a[1].count)
}
