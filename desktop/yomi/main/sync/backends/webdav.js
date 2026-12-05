'use strict'
// WebDAV (Nextcloud, ownCloud, a NAS...). Files live in <address>/DeepSync/. Plain http is only allowed for hosts on your own network.
const { SyncError, authError, request, fail } = require('./http')

const FOLDER = 'DeepSync'
const isLocalHost = (h) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i.test(h) || !h.includes('.') || /\.(local|lan|home|internal)$/i.test(h)

function create({ fetchImpl = fetch, getConfig, secrets }) {
  const cfg = () => {
    const c = getConfig() || {}
    const password = secrets.get('webdav') || ''
    if (!c.url || !c.user) throw authError('Enter the WebDAV address and user name')
    const u = new URL(c.url)
    if (u.protocol === 'http:' && !isLocalHost(u.hostname)) throw new SyncError('Plain http is only allowed for hosts on your own network; use https', 'HTTP')
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new SyncError('The address must start with https://', 'HTTP')
    const base = c.url.replace(/\/+$/, '') + '/' + FOLDER
    return { base, headers: { authorization: 'Basic ' + Buffer.from(`${c.user}:${password}`).toString('base64') } }
  }
  const enc = (name) => encodeURIComponent(name)

  async function ensureFolder({ base, headers }) {
    const res = await request(fetchImpl, base + '/', { method: 'PROPFIND', headers: { ...headers, depth: '0' } })
    if (res.status === 404) {
      const mk = await request(fetchImpl, base + '/', { method: 'MKCOL', headers })
      if (!mk.ok && mk.status !== 405) await fail(mk, 'Creating the DeepSync folder')
    } else if (res.status === 401 || res.status === 403) throw authError('The server refused this user name or password')
    else if (!res.ok && res.status !== 207) await fail(res, 'Opening the DeepSync folder')
  }

  const session = async (fn) => {
    const c = cfg()
    await ensureFolder(c)
    return fn({
      async list() {
        const res = await request(fetchImpl, c.base + '/', { method: 'PROPFIND', headers: { ...c.headers, depth: '1', 'content-type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>' })
        if (!res.ok && res.status !== 207) await fail(res, 'Listing the sync folder')
        return parseMultiStatus(await res.text())
      },
      async download(f) {
        const res = await request(fetchImpl, `${c.base}/${enc(f.name)}`, { headers: c.headers })
        if (!res.ok) await fail(res, 'Downloading ' + f.name)
        return res.text()
      },
      async put(name, text) {
        const res = await request(fetchImpl, `${c.base}/${enc(name)}`, { method: 'PUT', headers: { ...c.headers, 'content-type': 'application/json' }, body: text })
        if (!res.ok) await fail(res, 'Uploading ' + name)
      },
    })
  }
  return { provider: 'webdav', session, check: () => session(async (s) => (await s.list(), true)), isLocalHost }
}

// Namespace prefixes differ between servers (d:, D:, none), so match them loosely.
function parseMultiStatus(xml) {
  const out = []
  const blocks = xml.split(/<(?:[\w-]+:)?response[\s>]/i).slice(1)
  for (const b of blocks) {
    const href = /<(?:[\w-]+:)?href[^>]*>([^<]+)</i.exec(b)?.[1]
    if (!href || /<(?:[\w-]+:)?collection\s*\/?>/i.test(b)) continue
    let name
    try { name = decodeURIComponent(href.replace(/&amp;/g, '&').split('/').filter(Boolean).pop() || '') } catch { continue }
    const etag = /<(?:[\w-]+:)?getetag[^>]*>([^<]*)</i.exec(b)?.[1] || ''
    const mod = /<(?:[\w-]+:)?getlastmodified[^>]*>([^<]*)</i.exec(b)?.[1] || ''
    if (name) out.push({ id: name, name, checksum: (etag || mod).replace(/&quot;/g, '"') || null })
  }
  return out
}

module.exports = { create, parseMultiStatus, isLocalHost }
