import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export const controlUrl = process.env.CONTROL_URL || 'http://127.0.0.1:8081'
export class Session {
  cookie = ''; csrf = ''; user
  headers() { return { Cookie: this.cookie, 'X-CSRF-TOKEN': this.csrf } }
  async fetch(url, init = {}) {
    const response = await fetch(url, { ...init, headers: { ...this.headers(), ...init.headers }, signal: AbortSignal.timeout(25000) })
    for (const value of response.headers.getSetCookie()) if (value.startsWith('WCSESSION=')) this.cookie = value.split(';')[0]
    return response
  }
  async login(username, password) {
    const token = await this.fetch(controlUrl + '/api/v1/auth/csrf')
    assert.equal(token.status, 200); this.csrf = (await token.json()).csrf
    const response = await this.fetch(controlUrl + '/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
    assert.equal(response.status, 200, 'Login failed; set WC_TEST_USER / WC_TEST_PASSWORD if the bootstrap password has changed')
    const me = await this.fetch(controlUrl + '/api/v1/auth/me'); assert.equal(me.status, 200)
    const identity = await me.json(); this.csrf = identity.csrf; this.user = identity.user
    return this
  }
}
export async function adminSession() {
  const password = process.env.WC_TEST_PASSWORD || (await readFile(process.env.WC_BOOTSTRAP_ADMIN_PASSWORD_FILE || '.local/secrets/admin-password', 'utf8')).trim()
  return new Session().login(process.env.WC_TEST_USER || process.env.WC_BOOTSTRAP_ADMIN_USER || 'bheejun', password)
}
