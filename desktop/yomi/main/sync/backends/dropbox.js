'use strict'
// Dropbox with an "App folder" app. OAuth 2 + PKCE, redirect http://127.0.0.1:53682/callback (register exactly that URI in the
// app console). Refresh tokens are used, so you only sign in once.
const { SyncError, authError, request, fail, form } = require('./http')
const oauth = require('./oauth')

const PORT = 53682
const OAUTH_REDIRECT = `http://127.0.0.1:${PORT}/callback`

function create({ fetchImpl = fetch, secrets, getAppKey }) {
  const key = () => { const k = getAppKey(); if (!k) throw new SyncError('Add your Dropbox app key in Cloud sync settings first', 'HTTP'); return k }

  async function token(body) {
    const res = await request(fetchImpl, 'https://api.dropboxapi.com/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form(body) })
    if (res.status === 400 || res.status === 401) throw authError()
    if (!res.ok) await fail(res, 'Dropbox sign-in')
    return res.json()
  }
  async function access(force = false) {
    const s = secrets.get('dropbox')
    if (!s) throw authError()
    if (!force && s.access && s.exp > Date.now() + 60000) return s.access
    const j = await token({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: key() })
    secrets.set('dropbox', { ...s, access: j.access_token, exp: Date.now() + j.expires_in * 1000 })
    return j.access_token
  }
  // Runs fn(accessToken); one transparent refresh if Dropbox says the token is stale.
  async function authed(fn) {
    let res = await fn(await access())
    if (res.status === 401) res = await fn(await access(true))
    return res
  }

  const session = async (fn) => fn({
    async list() {
      const out = []
      let res = await authed((t) => request(fetchImpl, 'https://api.dropboxapi.com/2/files/list_folder', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ path: '', limit: 2000 }) }))
      for (;;) {
        if (!res.ok) await fail(res, 'Listing the sync folder')
        const j = await res.json()
        for (const e of j.entries) if (e['.tag'] === 'file') out.push({ id: e.id, name: e.name, checksum: e.content_hash })
        if (!j.has_more) return out
        res = await authed((t) => request(fetchImpl, 'https://api.dropboxapi.com/2/files/list_folder/continue', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ cursor: j.cursor }) }))
      }
    },
    async download(f) {
      const res = await authed((t) => request(fetchImpl, 'https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'dropbox-api-arg': JSON.stringify({ path: '/' + f.name }) } }))
      if (!res.ok) await fail(res, 'Downloading ' + f.name)
      return res.text()
    },
    async put(name, text) {
      const res = await authed((t) => request(fetchImpl, 'https://content.dropboxapi.com/2/files/upload', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/octet-stream', 'dropbox-api-arg': JSON.stringify({ path: '/' + name, mode: 'overwrite', mute: true }) }, body: text }))
      if (!res.ok) await fail(res, 'Uploading ' + name)
    },
  })

  return {
    provider: 'dropbox', session,
    async startSignIn() {
      const clientId = key()
      const { verifier, challenge } = oauth.pkce()
      const l = await oauth.listen({ port: PORT })
      const url = 'https://www.dropbox.com/oauth2/authorize?' + form({ client_id: clientId, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline', redirect_uri: l.redirectUri, state: l.state })
      const done = l.done.then(async (code) => {
        const j = await token({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier, redirect_uri: l.redirectUri })
        secrets.set('dropbox', { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + j.expires_in * 1000 })
        const me = await authed((t) => request(fetchImpl, 'https://api.dropboxapi.com/2/users/get_current_account', { method: 'POST', headers: { authorization: `Bearer ${t}` } }))
        return { account: me.ok ? (await me.json()).email : 'Dropbox' }
      })
      done.catch(() => {})
      return { url, done, cancel: l.cancel }
    },
  }
}

module.exports = { create, OAUTH_REDIRECT }
