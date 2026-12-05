'use strict'
// One sync run: download the other devices' replicas, merge them into the store, then publish this device's replica.
// Each device writes only its own `replica_<device>.json`, so devices can never overwrite each other.
const crypto = require('crypto')
const { encode } = require('./canonical')
const { buildReplica, parseReplica, applyRemotes } = require('./replica')

const REPLICA = /^replica_[A-Za-z0-9_-]+\.json$/

async function runSync({ store, backend }) {
  const m = store.meta
  return backend.session(async (s) => {
    const files = await s.list()
    const mine = `replica_${m.device}.json`
    const others = files.filter((f) => REPLICA.test(f.name) && f.name !== mine)
    const joining = !m.joined
    const remotes = [], seen = {}, skipped = []
    for (const f of others) {
      if (!joining && f.checksum && m.cursors[f.name] === f.checksum) continue // unchanged since the last merge
      try { remotes.push(parseReplica(await s.download(f))); seen[f.name] = f.checksum } catch (e) { skipped.push(`${f.name}: ${e.message}`) }
    }
    const pulled = applyRemotes(store, remotes, joining)
    Object.assign(m.cursors, seen)
    const text = encode(buildReplica(store))
    const hash = crypto.createHash('sha1').update(text).digest('hex')
    const exists = files.some((f) => f.name === mine)
    let pushed = false
    if (!exists || hash !== m.uploaded) { await s.put(mine, text); m.uploaded = hash; pushed = true }
    m.joined = true
    store._later('syncmeta', () => store.meta)
    return { pulled, pushed, devices: others.length, skipped, at: Date.now() }
  })
}

module.exports = { runSync }
