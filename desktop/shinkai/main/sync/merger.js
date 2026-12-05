'use strict'
// Order-independent merge of one section (the same rules as Yugen's ReplicaMerger). Per key the highest version `v` wins;
// ties resolve the same way on every device (a deletion first, then the larger content), so devices converge.
// A device joining the cloud for the first time adopts the remote side of version-0 ties (state that predates change
// tracking) instead of pushing its own defaults.
const { stable } = require('./canonical')

// local / remote records: [{ key, v, data }]; tombstones: [{ key, v }]. Returns what has to be written locally.
function merge(local, localTombs, remotes, isJoining = false) {
  const localByKey = new Map()
  for (const t of localTombs) localByKey.set(t.key, { ...t, dead: true })
  for (const r of local) localByKey.set(r.key, r)
  const best = new Map(localByKey)
  const beats = (c, cur, adoptUnknown) => {
    if (c.v !== cur.v) return c.v > cur.v
    if (stable(c) === stable(cur)) return false
    if (adoptUnknown && c.v === 0) return true
    if (!!c.dead !== !!cur.dead) return !!c.dead
    return stable(c) > stable(cur)
  }
  const offer = (c) => {
    const cur = best.get(c.key)
    if (!cur || beats(c, cur, isJoining && cur === localByKey.get(c.key))) best.set(c.key, c)
  }
  for (const { records, tombstones } of remotes) {
    for (const t of tombstones) offer({ ...t, dead: true })
    for (const r of records) offer(r)
  }
  const upserts = [], deletes = []
  for (const [key, w] of best) {
    const cur = localByKey.get(key)
    if (w === cur || (cur && stable(w) === stable(cur))) continue
    if (w.dead) { if (cur && !cur.dead) deletes.push({ key, v: w.v }); else if (!cur) deletes.push({ key, v: w.v, onlyMark: true }) }
    else upserts.push(w)
  }
  return { upserts, deletes }
}

module.exports = { merge }
