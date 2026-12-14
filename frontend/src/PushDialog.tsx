import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api, command } from './api'
import type { Source } from './resource-model'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'

export function PushDialog({ base, source, close }: { base: string; source: Source; close: () => void }) {
  const client = useQueryClient()
  const [value, setValue] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const key = useRef(crypto.randomUUID())
  const path = base + '/sources/' + source.source_id + '/push'
  const identifier = Object.keys(source.config.idFields ?? {})[0] ?? 'order_id'
  const example = source.config.format === 'CDC' ? { op: 'u', before: { [identifier]: 'A1' }, after: { [identifier]: 'A1', state: 'paid' } } : { [identifier]: 'A1', message: '결제 완료' }
  async function submit() {
    setBusy(true); setError('')
    try {
      let format = 'application/json'
      try { JSON.parse(value) } catch { format = 'application/x-ndjson' }
      await api(path, { ...command({}), body: value, headers: { 'Content-Type': format, 'Idempotency-Key': key.current } })
      toast.success('수집을 예약했습니다. 처리 후 자원 탐색에서 확인하세요.')
      void client.invalidateQueries({ queryKey: ['jobs'] })
      close()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close() }}><DialogContent className="max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>이벤트 보내기</DialogTitle><DialogDescription>{source.name} · JSON 객체, 배열 또는 줄 단위 JSON을 입력하세요. 최대 500건, 4 MB입니다.</DialogDescription></DialogHeader>
    <code className="text-xs wrap-anywhere">POST /api/v1{path}</code>
    <Textarea aria-label="전송할 이벤트" className="min-h-48 font-mono text-xs" placeholder={JSON.stringify({ ...example, [String(source.config.timeField || 'timestamp')]: '2026-12-01T09:00:00+09:00' }, null, 2)}
      value={value} onChange={e => { key.current = crypto.randomUUID(); setValue(e.target.value) }} />
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <DialogFooter><Button variant="outline" disabled={busy} onClick={close}>취소</Button><Button disabled={!value.trim() || busy} onClick={() => void submit()}>전송 및 수집</Button></DialogFooter>
  </DialogContent></Dialog>
}
