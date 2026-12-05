'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const { Store } = require('../main/store')
const { merge } = require('../main/sync/merger')
const { encode } = require('../main/sync/canonical')
const { runSync } = require('../main/sync/engine')
const { Secrets } = require('../main/sync/secrets')
const webdav = require('../main/sync/backends/webdav')
const github = require('../main/sync/backends/github')
const oauth = require('../main/sync/backends/oauth')

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shinkai-sync-'))
const device = () => new Store(tmp())
// A shared "cloud" folder in memory.
function memoryBackend(files = new Map()) {
  return {
    files,
    session: async (fn) => fn({
      list: async () => [...files].map(([name, text]) => ({ id: name, name, checksum: require('crypto').createHash('sha1').update(text).digest('hex') })),
      download: async (f) => files.get(f.name),
      put: async (name, text) => void files.set(name, text),
    }),
  }
}
const rec = (key, v, data = {}) => ({ key, v, data })

test('merger: highest version wins, deletions are tombstones', () => {
  const r = merge([rec('a', 1, 'old'), rec('b', 5, 'keep')], [], [{ records: [rec('a', 2, 'new'), rec('b', 3, 'older')], tombstones: [] }])
  assert.deepEqual(r.upserts.map((x) => x.key), ['a'])
  const d = merge([rec('a', 1)], [], [{ records: [], tombstones: [{ key: 'a', v: 9 }] }])
  assert.deepEqual(d.deletes.map((x) => x.key), ['a'])
  const kept = merge([rec('a', 10)], [], [{ records: [], tombstones: [{ key: 'a', v: 9 }] }])
  assert.equal(kept.deletes.length, 0, 'a newer local record survives an older deletion')
})

test('merger: ties converge, a joining device adopts remote version-0 state', () => {
  const x = [rec('k', 4, 'aaa')], y = [rec('k', 4, 'bbb')]
  const onX = merge(x, [], [{ records: y, tombstones: [] }]), onY = merge(y, [], [{ records: x, tombstones: [] }])
  assert.equal((onX.upserts[0] || x[0]).data, (onY.upserts[0] || y[0]).data, 'both devices pick the same winner')
  assert.equal(merge([rec('s', 0, 'zdefault')], [], [{ records: [rec('s', 0, 'remote')], tombstones: [] }], false).upserts.length, 0)
  assert.equal(merge([rec('s', 0, 'zdefault')], [], [{ records: [rec('s', 0, 'remote')], tombstones: [] }], true).upserts[0].data, 'remote')
})

test('canonical JSON: same data, same bytes; one record per line', () => {
  const a = encode({ b: [{ k: 2, a: 1 }, { k: 1 }], a: 'x' }), b = encode({ a: 'x', b: [{ k: 1 }, { a: 1, k: 2 }] })
  assert.equal(a, b)
  assert.equal(a.split('\n').filter((l) => l.startsWith('{"')).length, 2)
})

test('two devices converge: favourites, history, progress, links, settings, deletions', async () => {
  const cloud = memoryBackend()
  const A = device(), B = device()
  A.setFavourite({ key: 'anilist:anime:1', title: 'One' }, ['default'])
  A.setFavourite({ key: 'anilist:anime:2', title: 'Two' }, ['default'])
  A.addHistory({ key: 'anilist:anime:1', mode: 'anime', number: 3, label: 'Episode 3' })
  A.setProgress('anilist:anime:1', { episode: 3 })
  A.setLink('local:/x', 77)
  A.patchSettings({ theme: 'sakura', player: { mpvPath: '/home/a/mpv', skipSeconds: 90 } })
  await runSync({ store: A, backend: cloud })
  const r = await runSync({ store: B, backend: cloud })
  assert.ok(r.pulled > 0)
  assert.deepEqual(Object.keys(B.favourites.items).sort(), ['anilist:anime:1', 'anilist:anime:2'])
  assert.equal(B.history['anilist:anime:1'].number, 3)
  assert.equal(B.progress['anilist:anime:1'].episode, 3)
  assert.equal(B.links['local:/x'], 77)
  assert.equal(B.settings.theme, 'sakura')
  assert.equal(B.settings.player.skipSeconds, 90)
  assert.notEqual(B.settings.player.mpvPath, '/home/a/mpv', 'machine-specific paths never travel')
  // delete on B, it reaches A
  B.setFavourite({ key: 'anilist:anime:2' }, [])
  B.removeHistory('anilist:anime:1')
  await runSync({ store: B, backend: cloud })
  await runSync({ store: A, backend: cloud })
  assert.deepEqual(Object.keys(A.favourites.items), ['anilist:anime:1'])
  assert.equal(A.history['anilist:anime:1'], undefined)
  // and it stays deleted when A syncs again (no resurrection)
  await runSync({ store: A, backend: cloud }); await runSync({ store: B, backend: cloud })
  assert.deepEqual(Object.keys(B.favourites.items), ['anilist:anime:1'])
})

test('a favourite re-added after a deletion comes back everywhere', async () => {
  const cloud = memoryBackend(), A = device(), B = device()
  A.setFavourite({ key: 'k1', title: 'T' }, ['default'])
  await runSync({ store: A, backend: cloud }); await runSync({ store: B, backend: cloud })
  B.setFavourite({ key: 'k1' }, []); await runSync({ store: B, backend: cloud }); await runSync({ store: A, backend: cloud })
  assert.equal(A.favourites.items.k1, undefined)
  await new Promise((r) => setTimeout(r, 5))
  A.setFavourite({ key: 'k1', title: 'T' }, ['default']); await runSync({ store: A, backend: cloud }); await runSync({ store: B, backend: cloud })
  assert.ok(B.favourites.items.k1)
})

test('newest progress wins and an unchanged cloud is not re-downloaded or re-uploaded', async () => {
  const cloud = memoryBackend(), A = device(), B = device()
  A.setProgress('k', { episode: 2 }); await runSync({ store: A, backend: cloud }); await runSync({ store: B, backend: cloud })
  await new Promise((r) => setTimeout(r, 5))
  B.setProgress('k', { episode: 5 }); await runSync({ store: B, backend: cloud }); await runSync({ store: A, backend: cloud })
  assert.equal(A.progress.k.episode, 5)
  let puts = 0
  const spy = { session: (fn) => cloud.session((s) => fn({ ...s, put: async (...a) => (puts++, s.put(...a)) })) }
  const r = await runSync({ store: A, backend: spy })
  assert.equal(r.pushed, false); assert.equal(puts, 0)
})

test('a replica from something else is skipped, not fatal', async () => {
  const cloud = memoryBackend(new Map([['replica_zzz.json', '{"schema":3,"device":"android"}\n']]))
  const A = device(); A.setFavourite({ key: 'k' }, ['default'])
  const r = await runSync({ store: A, backend: cloud })
  assert.equal(r.skipped.length, 1); assert.ok(cloud.files.has(`replica_${A.meta.device}.json`))
})

async function davServer() {
  const files = new Map(); const state = { folder: false }
  const server = http.createServer((req, res) => {
    const body = []; req.on('data', (c) => body.push(c)); req.on('end', () => {
      if (req.headers.authorization !== 'Basic ' + Buffer.from('me:pw').toString('base64')) return res.writeHead(401).end()
      const name = decodeURIComponent(req.url.split('/').filter(Boolean).pop() || '')
      if (req.method === 'PROPFIND' && req.url.endsWith('/DeepSync/')) {
        if (!state.folder) return res.writeHead(404).end()
        const list = [...files].map(([n, t]) => `<d:response><d:href>/dav/DeepSync/${encodeURIComponent(n)}</d:href><d:propstat><d:prop><d:getetag>"${require('crypto').createHash('md5').update(t).digest('hex')}"</d:getetag><d:resourcetype/></d:prop></d:propstat></d:response>`).join('')
        return res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/DeepSync/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>${list}</d:multistatus>`)
      }
      if (req.method === 'MKCOL') { state.folder = true; return res.writeHead(201).end() }
      if (req.method === 'PUT') { files.set(name, Buffer.concat(body).toString()); return res.writeHead(201).end() }
      if (req.method === 'GET') return files.has(name) ? res.writeHead(200).end(files.get(name)) : res.writeHead(404).end()
      res.writeHead(405).end()
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { server, files, state, url: `http://127.0.0.1:${server.address().port}/dav` }
}

test('WebDAV backend against a real HTTP server (folder creation, PROPFIND, PUT, GET)', async () => {
  const dav = await davServer()
  try {
    const secrets = new Secrets(tmp()); secrets.set('webdav', 'pw')
    const cfg = { url: dav.url, user: 'me' }
    const backend = webdav.create({ getConfig: () => cfg, secrets })
    const A = device(), B = device()
    A.setFavourite({ key: 'w1', title: 'W' }, ['default'])
    await runSync({ store: A, backend }); assert.ok(dav.state.folder)
    await runSync({ store: B, backend })
    assert.ok(B.favourites.items.w1)
    secrets.set('webdav', 'wrong')
    await assert.rejects(() => runSync({ store: A, backend }), (e) => e.code === 'AUTH')
  } finally { dav.server.close() }
})

test('API: sign in with WebDAV, sync, status, sign out, and a second device restores everything', async () => {
  const { createApi } = require('../main/api')
  const dav = await davServer()
  const mk = () => { const store = device(); return { store, api: createApi({ store, zipUrl: () => '', autoSync: false, fetchImpl: async () => ({ ok: false, status: 500 }) }) } }
  try {
    const a = mk(), b = mk()
    a.store.setFavourite({ key: 'anilist:manga:9', title: 'Nine' }, ['default'])
    assert.equal((await a.api.call('sync:status')).value.provider, '')
    const bad = await a.api.call('sync:signIn', { provider: 'webdav', url: dav.url, user: 'me', password: 'nope' })
    assert.equal(bad.ok, false)
    const ok = await a.api.call('sync:signIn', { provider: 'webdav', url: dav.url, user: 'me', password: 'pw' })
    assert.equal(ok.ok, true, JSON.stringify(ok))
    await a.api.handlers['sync:now']()
    const st = (await a.api.call('sync:status')).value
    assert.equal(st.provider, 'webdav'); assert.ok(st.last.pushed); assert.equal(st.signedIn, true)
    assert.equal(JSON.stringify(a.store.settings).includes('"pw"'), false, 'the password never lands in settings')
    assert.equal((await a.api.call('settings:get')).value.sync.webdav.user, 'me')
    await b.api.call('sync:signIn', { provider: 'webdav', url: dav.url, user: 'me', password: 'pw' })
    await b.api.handlers['sync:now']()
    assert.ok(b.store.favourites.items['anilist:manga:9'])
    await a.api.call('sync:signOut')
    const out = (await a.api.call('sync:status')).value
    assert.equal(out.provider, ''); assert.equal(a.api.cloud.secrets.get('webdav'), null)
  } finally { dav.server.close() }
})

test('WebDAV refuses plain http to internet hosts', async () => {
  const secrets = new Secrets(tmp())
  const b = webdav.create({ getConfig: () => ({ url: 'http://example.com/dav', user: 'u' }), secrets })
  await assert.rejects(() => b.check(), /Plain http/)
  assert.ok(webdav.isLocalHost('192.168.1.5') && webdav.isLocalHost('nas.local') && webdav.isLocalHost('nas') && !webdav.isLocalHost('example.com'))
})

test('GitHub backend: creates a private repo, refuses a public one, handles sha conflicts', async () => {
  const calls = []; let repoPublic = false, repoExists = false; const store = new Map(); let sha = 0
  const json = (status, body) => ({ ok: status < 400, status, headers: new Map(), json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })
  const fetchImpl = async (url, o = {}) => {
    const u = new URL(url); calls.push(`${o.method || 'GET'} ${u.pathname}`)
    if (u.pathname === '/user' && !o.method) return json(200, { login: 'viktor' })
    if (u.pathname === '/repos/viktor/deepsync-sync') return repoExists ? json(200, { private: !repoPublic }) : json(404, {})
    if (u.pathname === '/user/repos') { repoExists = true; return json(201, {}) }
    const m = /\/contents\/desktop(?:\/(.+))?$/.exec(u.pathname)
    if (m && !m[1]) return store.size ? json(200, [...store].map(([name, v]) => ({ type: 'file', name, path: 'desktop/' + name, sha: v.sha }))) : json(404, {})
    if (m && o.method === 'PUT') {
      const name = decodeURIComponent(m[1]), body = JSON.parse(o.body), cur = store.get(name)
      if (cur && body.sha !== cur.sha) return json(409, {})
      const v = { sha: 's' + ++sha, text: Buffer.from(body.content, 'base64').toString() }; store.set(name, v)
      return json(200, { content: { sha: v.sha } })
    }
    if (m) { const v = store.get(decodeURIComponent(m[1])); return v ? { ...json(200, { sha: v.sha }), text: async () => v.text } : json(404, {}) }
    return json(500, {})
  }
  const secrets = new Secrets(tmp()); const gh = github.create({ fetchImpl, secrets })
  await gh.signInWithToken('ghp_x')
  assert.ok(repoExists, 'private repo created')
  const A = device(), B = device()
  A.setFavourite({ key: 'g1' }, ['default'])
  await runSync({ store: A, backend: gh }); await runSync({ store: B, backend: gh })
  assert.ok(B.favourites.items.g1)
  B.setFavourite({ key: 'g2' }, ['default'])
  await runSync({ store: B, backend: gh }); await runSync({ store: B, backend: gh }) // second put must send the sha it learned
  await runSync({ store: A, backend: gh })
  assert.ok(A.favourites.items.g2)
  repoPublic = true
  await assert.rejects(() => runSync({ store: A, backend: gh }), /public/)
})

test('OAuth loopback: rejects a wrong state, accepts the right one', async () => {
  const l = await oauth.listen({})
  const bad = await fetch(l.redirectUri + '?code=x&state=nope'); assert.equal(bad.status, 400)
  await assert.rejects(l.done)
  const l2 = await oauth.listen({})
  const ok = await fetch(`${l2.redirectUri}?code=abc&state=${l2.state}`); assert.equal(ok.status, 200)
  assert.equal(await l2.done, 'abc')
  const { verifier, challenge } = oauth.pkce()
  assert.equal(challenge, require('crypto').createHash('sha256').update(verifier).digest('base64url'))
})

test('secrets are stored with owner-only permissions and survive a restart', () => {
  const d = tmp(); const s = new Secrets(d); s.set('dropbox', { refresh: 'r' })
  assert.deepEqual(new Secrets(d).get('dropbox'), { refresh: 'r' })
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(d, 'sync-secrets.json')).mode & 0o077, 0)
  s.del('dropbox'); assert.equal(new Secrets(d).get('dropbox'), null)
})
