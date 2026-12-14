import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api, command } from './api'

export type Field = { name: string; type: 'TEXT' | 'NUMBER' | 'DATE' | 'BOOLEAN'; required: boolean }
export type ResourceType = { id: string; name: string; fields: Field[] }
export type Resource = { id: string; type_id: string; name: string; code: string; attributes: Record<string, string | boolean | number>; version: number }
export type Relation = { id: string; subject: string; predicate: string; target: string }
export type Dataset = { id: string; name: string; version: number; row_count: number; checksum: string; created_at: string; publisher: Actor }
export type Catalog = { types: ResourceType[]; objects: Resource[]; relations: Relation[]; datasets: Dataset[] }
type Actor = { id: string; display_name: string }
export type Link = {
  id: string; object_id: string | null; object_name?: string; object_code?: string; label_name?: string
  revision_id: string; status: 'PROPOSED' | 'APPROVED' | 'WITHDRAWN' | 'REJECTED'; version: number
  reason: string; author: Actor; decision?: { actor: Actor; at: string; reason: string }
  evidence: { source_id: string; checksum: string; event_type: string; object_version?: number; observed_at: string; time: { at?: string; from?: string } }
}
export type LinkPage = { items: Link[]; next_before: number }
export type Label = { label_id: string; name: string }
export type StudioPage = 'objects' | 'explore' | 'review'
type Request = { path: string; data: unknown; version?: number; message: string; done?: () => void }
export function useStudioWrite(base: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ path, data, version }: Request) => {
      const init = command(data)
      return api(base + path, { ...init, headers: { ...init.headers, ...(version ? { 'If-Match': String(version) } : {}) } })
    },
    onSuccess: (_, { message, done }) => {
      toast.success(message)
      for (const key of ['studio', 'studio-links', 'journal', 'labels']) void client.invalidateQueries({ queryKey: [key] })
      done?.()
    },
  })
}
