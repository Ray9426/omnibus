'use strict'
// GitHub: a private repository <you>/deepsync-sync, files in desktop/. Sign in with GitHub's device flow (needs an OAuth app's
// public client id, Device Flow enabled, scope `repo`) or with a personal access token. The repo is created for you and the
// app refuses to use it if it is public.
const { SyncError, authError, request, fail, form } = require('./http')

const REPO = 'deepsync-sync'
const DIR = 'desktop'
const API = 'https://api.github.com'

function create({ fetchImpl = fetch, secrets }) {
  const H = (token, extra) => ({ authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'Shinkai', ...extra })
  const token = () => secrets.get('github')?.token || (() => { throw authError() })()
  const shas = new Map() // name -> blob sha of the version we last saw

  async function provision(t) {
    const me = await request(fetchImpl, `${API}/user`, { headers: H(t) })
    if (!me.ok) await fail(me, 'GitHub sign-in')
    const { login } = await me.json()
    const repo = await request(fetchImpl, `${API}/repos/${login}/${REPO}`, { headers: H(t) })
    if (repo.status === 404) {
      const mk = await request(fetchImpl, `${API}/user/repos`, { method: 'POST', headers: H(t), body: JSON.stringify({ name: REPO, private: true, auto_init: true, description: 'DeepSync sync data (private)' }) })
      if (!mk.ok) await fail(mk, 'Creating the private sync repository')
      return login
    }
    if (!repo.ok) await fail(repo, 'Opening the sync repository')
    if ((await repo.json()).private !== true) throw new SyncError(`${login}/${REPO} is public. Make it private, or delete it so a private one can be created.`, 'HTTP')
    return login
  }

  const session = async (fn) => {
    const t = token()
    const login = await provision(t)
    const root = `${API}/repos/${login}/${REPO}/contents`
    return fn({
      async list() {
        const res = await request(fetchImpl, `${root}/${DIR}`, { headers: H(t) })
        if (res.status === 404) return []
        if (!res.ok) await fail(res, 'Listing the sync folder')
        const items = await res.json()
        shas.clear()
        return (Array.isArray(items) ? items : []).filter((i) => i.type === 'file').map((i) => (shas.set(i.name, i.sha), { id: i.path, name: i.name, checksum: i.sha }))
      },
      async download(f) {
        const res = await request(fetchImpl, `${root}/${DIR}/${encodeURIComponent(f.name)}`, { headers: H(t, { accept: 'application/vnd.github.raw+json' }) })
        if (!res.ok) await fail(res, 'Downloading ' + f.name)
        return res.text()
      },
      async put(name, text) {
        const body = (sha) => JSON.stringify({ message: `Sync ${name}`, content: Buffer.from(text, 'utf8').toString('base64'), ...(sha ? { sha } : {}) })
        const url = `${root}/${DIR}/${encodeURIComponent(name)}`
        let res = await request(fetchImpl, url, { method: 'PUT', headers: H(t), body: body(shas.get(name)) })
        if (res.status === 409 || res.status === 422) { // the file changed or appeared since we listed it: learn its sha and retry once
          const cur = await request(fetchImpl, url, { headers: H(t) })
          const sha = cur.ok ? (await cur.json()).sha : undefined
          res = await request(fetchImpl, url, { method: 'PUT', headers: H(t), body: body(sha) })
        }
        if (!res.ok) await fail(res, 'Uploading ' + name)
        shas.set(name, (await res.json()).content?.sha)
      },
    })
  }

  return {
    provider: 'github', session,
    // Personal access token (classic: `repo`; fine-grained: Contents + Administration read/write on all repositories).
    async signInWithToken(tok) {
      const res = await request(fetchImpl, `${API}/user`, { headers: H(tok) })
      if (!res.ok) await fail(res, 'GitHub sign-in')
      const { login } = await res.json()
      await provision(tok)
      secrets.set('github', { token: tok, login })
      return { account: login }
    },
    // Device flow: returns the code to show; `done` resolves with the account once the user approved it in the browser.
    async startDeviceFlow(clientId) {
      if (!clientId) throw new SyncError('Add a GitHub OAuth client id first (or use a personal access token)', 'HTTP')
      const res = await request(fetchImpl, 'https://github.com/login/device/code', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_id: clientId, scope: 'repo' }) })
      if (!res.ok) await fail(res, 'Starting GitHub sign-in')
      const d = await res.json()
      if (d.error) throw new SyncError(d.error_description || d.error, 'HTTP')
      let stopped = false
      const done = (async () => {
        let wait = (d.interval || 5) * 1000
        const until = Date.now() + (d.expires_in || 900) * 1000
        while (!stopped && Date.now() < until) {
          await new Promise((r) => setTimeout(r, wait))
          const r = await request(fetchImpl, 'https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_id: clientId, device_code: d.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }) })
          const j = await r.json().catch(() => ({}))
          if (j.access_token) return this.signInWithToken(j.access_token)
          if (j.error === 'slow_down') wait += 5000
          else if (j.error && j.error !== 'authorization_pending') throw new SyncError(j.error_description || j.error, 'HTTP')
        }
        throw new SyncError(stopped ? 'Cancelled' : 'The code expired; start again', 'HTTP')
      })()
      done.catch(() => {})
      return { userCode: d.user_code, verificationUri: d.verification_uri, done, cancel: () => { stopped = true } }
    },
  }
}

module.exports = { create }
