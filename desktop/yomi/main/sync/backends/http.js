'use strict'
// Shared HTTP helpers for the sync backends.
class SyncError extends Error {
  constructor(message, code, status) { super(message); this.code = code; this.status = status }
}
// code: AUTH (sign in again), RATE (try later), NET (offline), HTTP (anything else)
const authError = (m = 'Sign in again to keep syncing') => new SyncError(m, 'AUTH', 401)

async function request(fetchImpl, url, opts = {}, { retries = 2 } = {}) {
  let res
  for (let attempt = 0; ; attempt++) {
    try { res = await fetchImpl(url, opts) } catch (e) { throw new SyncError('Network error: ' + (e.cause?.code || e.message), 'NET') }
    if ((res.status === 429 || (res.status === 403 && res.headers.get('retry-after'))) && attempt < retries) {
      const wait = Math.min(60, Number(res.headers.get('retry-after')) || 2 ** attempt * 2)
      await new Promise((r) => setTimeout(r, wait * 1000))
      continue
    }
    return res
  }
}
async function fail(res, what) {
  let body = ''
  try { body = (await res.text()).slice(0, 300) } catch {}
  if (res.status === 401) throw authError()
  if (res.status === 429) throw new SyncError(`${what}: rate limited, try again in a minute`, 'RATE', 429)
  throw new SyncError(`${what} failed (${res.status}) ${body}`.trim(), 'HTTP', res.status)
}
const form = (o) => new URLSearchParams(o).toString()

module.exports = { SyncError, authError, request, fail, form }
