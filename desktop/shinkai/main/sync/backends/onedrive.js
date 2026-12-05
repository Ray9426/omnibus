'use strict'
// OneDrive (personal Microsoft accounts) through the app folder (Apps/<your app>). OAuth 2 + PKCE with a loopback redirect
// (register `http://localhost` as a "Mobile and desktop" redirect URI; Microsoft accepts any port). Delegated permissions:
// Files.ReadWrite.AppFolder, User.Read, offline_access. Microsoft rotates the refresh token on every refresh; the new one is always stored.
const { SyncError, authError, request, fail, form } = require('./http')
const oauth = require('./oauth')

const AUTH = 'https://login.microsoftonline.com/consumers/oauth2/v2.0'
const GRAPH = 'https://graph.microsoft.com/v1.0/me/drive/special/approot'
const SCOPE = 'Files.ReadWrite.AppFolder User.Read offline_access'
const SMALL = 4 * 1024 * 1024
const CHUNK = 320 * 1024 * 10 // must be a multiple of 320 KiB

function create({ fetchImpl = fetch, secrets, getClientId }) {
  const cid = () => { const k = getClientId(); if (!k) throw new SyncError('Add your Microsoft application (client) id in Cloud sync settings first', 'HTTP'); return k }

  async function token(body) {
    const res = await request(fetchImpl, AUTH + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form(body) })
    if (res.status === 400 || res.status === 401) throw authError()
    if (!res.ok) await fail(res, 'Microsoft sign-in')
    return res.json()
  }
  async function access(force = false) {
    const s = secrets.get('onedrive')
    if (!s) throw authError()
    if (!force && s.access && s.exp > Date.now() + 60000) return s.access
    const j = await token({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: cid(), scope: SCOPE })
    secrets.set('onedrive', { ...s, access: j.access_token, refresh: j.refresh_token || s.refresh, exp: Date.now() + j.expires_in * 1000 })
    return j.access_token
  }
  async function authed(fn) {
    let res = await fn(await access())
    if (res.status === 401) res = await fn(await access(true))
    return res
  }
  const item = (name) => `${GRAPH}:/${encodeURIComponent(name)}:`

  const session = async (fn) => fn({
    async list() {
      const out = []
      let url = `${GRAPH}/children?$select=id,name,eTag,cTag,file&$top=200`
      while (url) {
        const res = await authed((t) => request(fetchImpl, url, { headers: { authorization: `Bearer ${t}` } }))
        if (res.status === 404) return [] // the app folder is created on the first upload
        if (!res.ok) await fail(res, 'Listing the sync folder')
        const j = await res.json()
        for (const e of j.value) if (e.file) out.push({ id: e.id, name: e.name, checksum: e.cTag || e.eTag })
        url = j['@odata.nextLink']
      }
      return out
    },
    async download(f) {
      const res = await authed((t) => request(fetchImpl, item(f.name) + '/content', { headers: { authorization: `Bearer ${t}` } }))
      if (!res.ok) await fail(res, 'Downloading ' + f.name)
      return res.text()
    },
    async put(name, text) {
      const bytes = Buffer.from(text, 'utf8')
      if (bytes.length <= SMALL) {
        const res = await authed((t) => request(fetchImpl, item(name) + '/content', { method: 'PUT', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: bytes }))
        if (!res.ok) await fail(res, 'Uploading ' + name)
        return
      }
      const mk = await authed((t) => request(fetchImpl, item(name) + '/createUploadSession', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) }))
      if (!mk.ok) await fail(mk, 'Starting the upload of ' + name)
      const { uploadUrl } = await mk.json()
      for (let at = 0; at < bytes.length; at += CHUNK) { // the upload URL is pre-authorised: no bearer header
        const part = bytes.subarray(at, Math.min(at + CHUNK, bytes.length))
        const res = await request(fetchImpl, uploadUrl, { method: 'PUT', headers: { 'content-length': String(part.length), 'content-range': `bytes ${at}-${at + part.length - 1}/${bytes.length}` }, body: part })
        if (!res.ok && res.status !== 202) await fail(res, 'Uploading ' + name)
      }
    },
  })

  return {
    provider: 'onedrive', session,
    async startSignIn() {
      const clientId = cid()
      const { verifier, challenge } = oauth.pkce()
      const l = await oauth.listen({ host: 'localhost' })
      const url = AUTH + '/authorize?' + form({ client_id: clientId, response_type: 'code', redirect_uri: l.redirectUri, response_mode: 'query', scope: SCOPE, state: l.state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' })
      const done = l.done.then(async (code) => {
        const j = await token({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier, redirect_uri: l.redirectUri, scope: SCOPE })
        secrets.set('onedrive', { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + j.expires_in * 1000 })
        const me = await authed((t) => request(fetchImpl, 'https://graph.microsoft.com/v1.0/me?$select=userPrincipalName,displayName', { headers: { authorization: `Bearer ${t}` } }))
        const m = me.ok ? await me.json() : {}
        return { account: m.userPrincipalName || m.displayName || 'OneDrive' }
      })
      done.catch(() => {})
      return { url, done, cancel: l.cancel }
    },
  }
}

module.exports = { create }
