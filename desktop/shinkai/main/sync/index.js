'use strict'
// Cloud sync service: one active provider at a time (GitHub, Dropbox, OneDrive or WebDAV), same rules as Yugen's sync.
// Switching = sign out (forgets cursors and join state) -> sign in elsewhere -> the first sync merges everything.
const { Secrets } = require('./secrets')
const { runSync } = require('./engine')
const { SyncError } = require('./backends/http')
const webdav = require('./backends/webdav')
const github = require('./backends/github')
const dropbox = require('./backends/dropbox')
const onedrive = require('./backends/onedrive')

const PROVIDERS = ['github', 'dropbox', 'onedrive', 'webdav']

function create({ store, fetchImpl = globalThis.fetch, openExternal, safeStorage, env = process.env, autoStart = true }) {
  const secrets = new Secrets(store.dir, safeStorage)
  const cfg = () => store.settings.sync
  const ids = () => ({
    github: cfg().github.clientId || env.DEEPSYNC_GITHUB_CLIENT_ID || '',
    dropbox: cfg().dropbox.appKey || env.DEEPSYNC_DROPBOX_APP_KEY || '',
    onedrive: cfg().onedrive.clientId || env.DEEPSYNC_ONEDRIVE_CLIENT_ID || '',
  })
  const backends = {
    webdav: webdav.create({ fetchImpl, getConfig: () => cfg().webdav, secrets }),
    github: github.create({ fetchImpl, secrets }),
    dropbox: dropbox.create({ fetchImpl, secrets, getAppKey: () => ids().dropbox }),
    onedrive: onedrive.create({ fetchImpl, secrets, getClientId: () => ids().onedrive }),
  }
  const state = { syncing: false, pending: null, error: '', needsSignIn: false }
  let timer = null, first = null, cancelPending = null

  const provider = () => (PROVIDERS.includes(cfg().provider) ? cfg().provider : '')
  const flush = () => store._later('syncmeta', () => store.meta)

  function finalize(p, account) {
    const previous = provider()
    if (previous && previous !== p) wipe(previous)
    store.patchSettings({ sync: { provider: p } }, { remote: true })
    store.meta.account = account || ''
    store.meta.joined = false; store.meta.cursors = {}; store.meta.uploaded = ''
    state.pending = null; state.error = ''; state.needsSignIn = false
    flush(); store._later('settings', () => store.settings)
    schedule()
    syncNow().catch(() => {})
  }
  function wipe(p) {
    secrets.del(p)
    if (p === 'webdav') store.patchSettings({ sync: { webdav: { url: '', user: '' } } }, { remote: true })
  }

  async function syncNow() {
    const p = provider()
    if (!p) throw new SyncError('Choose where to sync first', 'HTTP')
    if (state.syncing) return first
    state.syncing = true; state.error = ''
    first = (async () => {
      try {
        const r = await runSync({ store, backend: backends[p] })
        store.meta.lastSync = { at: r.at, pulled: r.pulled, pushed: r.pushed, devices: r.devices, skipped: r.skipped }
        state.needsSignIn = false
        if (r.pulled) store.flush(); else flush()
        return r
      } catch (e) {
        state.error = e.message
        state.needsSignIn = e.code === 'AUTH'
        throw e
      } finally { state.syncing = false }
    })()
    return first
  }

  function schedule() {
    clearInterval(timer); timer = null
    if (!provider() || !cfg().auto || process.env.NODE_ENV === 'test') return
    timer = setInterval(() => { if (!state.needsSignIn) syncNow().catch(() => {}) }, Math.max(5, Number(cfg().intervalMin) || 15) * 60000)
    timer.unref?.()
  }

  async function begin(p, flow) {
    cancelPending?.()
    cancelPending = flow.cancel
    state.pending = { provider: p, url: flow.url || flow.verificationUri, userCode: flow.userCode }
    state.error = ''
    try { await openExternal?.(state.pending.url) } catch {}
    flow.done.then((r) => { cancelPending = null; finalize(p, r.account) }, (e) => { cancelPending = null; state.pending = null; state.error = e.message })
    return { pending: state.pending }
  }

  const h = {
    'sync:status': async () => ({
      provider: provider(), account: store.meta.account || '', signedIn: !!provider() && !state.needsSignIn, needsSignIn: state.needsSignIn,
      syncing: state.syncing, pending: state.pending, error: state.error, last: store.meta.lastSync || null,
      device: store.meta.device, configured: { github: true, dropbox: !!ids().dropbox, onedrive: !!ids().onedrive, webdav: true },
      githubDeviceFlow: !!ids().github,
    }),
    'sync:signIn': async ({ provider: p, url, user, password, token }) => {
      if (!PROVIDERS.includes(p)) throw new Error('Unknown provider')
      if (p === 'webdav') {
        store.patchSettings({ sync: { webdav: { url: String(url || '').trim(), user: String(user || '').trim() } } }, { remote: true })
        secrets.set('webdav', String(password || ''))
        await backends.webdav.check()
        finalize('webdav', `${String(user).trim()}@${new URL(url).hostname}`)
        return { ok: true }
      }
      if (p === 'github') {
        if (token) { const r = await backends.github.signInWithToken(String(token).trim()); finalize('github', r.account); return { ok: true } }
        const flow = await backends.github.startDeviceFlow(ids().github)
        return begin('github', { ...flow, url: flow.verificationUri, done: flow.done })
      }
      return begin(p, await backends[p].startSignIn())
    },
    'sync:cancel': async () => { cancelPending?.(); cancelPending = null; state.pending = null; return true },
    'sync:signOut': async () => {
      const p = provider()
      if (p) wipe(p)
      store.patchSettings({ sync: { provider: '' } }, { remote: true })
      Object.assign(store.meta, { joined: false, cursors: {}, uploaded: '', account: '', lastSync: null })
      state.needsSignIn = false; state.error = ''; state.pending = null
      schedule(); flush(); store._later('settings', () => store.settings)
      return true
    },
    'sync:now': async () => syncNow(),
    'sync:reschedule': async () => (schedule(), true),
  }

  if (autoStart && provider()) { schedule(); const t = setTimeout(() => syncNow().catch(() => {}), 8000); t.unref?.() }
  return { handlers: h, syncNow, shutdown: () => { clearInterval(timer); cancelPending?.() }, backends, secrets }
}

module.exports = { create, PROVIDERS }
