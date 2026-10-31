let csrf = ''
export function setCsrf(value: string) { csrf = value }
export class ApiError extends Error { status: number; constructor(message: string, status: number) { super(message); this.status = status } }
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.method && !['GET', 'HEAD', 'OPTIONS'].includes(init.method.toUpperCase()) && csrf) headers.set('X-CSRF-TOKEN', csrf)
  const response = await fetch('/api/v1' + path, { ...init, headers, credentials: 'same-origin' })
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    if (response.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('wc-session-expired'))
    if (response.status === 403 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('wc-access-changed'))
    throw new ApiError(detail.message || `요청을 처리하지 못했습니다 (${response.status})`, response.status)
  }
  return response.json()
}
export const command = (body: unknown) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
  body: JSON.stringify(body),
})
