'use strict'
// Turns the Shinkai/Yomi store into a replica (what one device publishes) and applies merged remote changes back.
// Desktop replicas use their own schema (`app: deepsync-desktop`): a desktop title is identified by its AniList id or local
// key, an Android title by source + url, so the two never read each other's files (see docs/SYNC.md).
const { SYNCED_SETTINGS } = require('../store')
const { merge } = require('./merger')

const SCHEMA = 1
const APP = 'deepsync-desktop'
const SECTIONS = ['favourites', 'categories', 'history', 'progress', 'links', 'settings', 'activity']
const TOMB = { favourites: 'fav', history: 'hist', links: 'link', progress: 'prog' }

const strip = (obj, drop) => { const o = JSON.parse(JSON.stringify(obj)); for (const k of drop) delete o[k]; return o }
const syncedSetting = (settings, k) => { const d = SYNCED_SETTINGS[k]; return Array.isArray(d) ? strip(settings[k] || {}, d) : settings[k] }

function sections(store) {
  const m = store.meta
  const out = {
    favourites: Object.entries(store.favourites.items).map(([key, data]) => ({ key, v: data.at || 0, data })),
    categories: [{ key: 'all', v: m.catV || 0, data: store.favourites.categories }],
    history: Object.entries(store.history).map(([key, data]) => ({ key, v: data.at || 0, data })),
    progress: Object.entries(store.progress).map(([key, data]) => ({ key, v: data.updatedAt || 0, data })),
    links: Object.entries(store.links).map(([key, data]) => ({ key, v: m.linkV[key] || 0, data })),
    settings: Object.keys(SYNCED_SETTINGS).filter((k) => store.settings[k] !== undefined).map((k) => ({ key: k, v: m.setV[k] || 0, data: syncedSetting(store.settings, k) })),
    activity: store.activity.map((a) => ({ key: `${a.t}:${a.mode}`, v: a.t, data: a })),
  }
  const tombs = {}
  for (const [sec, t] of Object.entries(TOMB)) tombs[sec] = Object.entries(m.tomb[t] || {}).map(([key, v]) => ({ key, v }))
  return { records: out, tombs }
}

function buildReplica(store) {
  const { records, tombs } = sections(store)
  return {
    schema: SCHEMA, app: APP, device: store.meta.device,
    ...records,
    tombstones: Object.entries(tombs).flatMap(([table, list]) => list.map((t) => ({ table, key: t.key, v: t.v }))),
  }
}

function parseReplica(text) {
  const r = JSON.parse(text)
  if (r?.app !== APP) throw new Error('Not a Shinkai/Yomi replica')
  if (r.schema > SCHEMA) throw new Error('A newer app version wrote this replica; update this app')
  return r
}

// Merges the other devices' replicas into the store. Returns how many records changed locally.
function applyRemotes(store, remoteReplicas, isJoining) {
  const local = sections(store)
  let changed = 0
  const m = store.meta
  for (const sec of SECTIONS) {
    const remotes = remoteReplicas.map((r) => ({
      records: (r[sec] || []).filter((x) => x && x.key != null),
      tombstones: (r.tombstones || []).filter((t) => t.table === sec).map(({ key, v }) => ({ key, v })),
    }))
    const { upserts, deletes } = merge(local.records[sec], local.tombs[sec] || [], remotes, isJoining)
    for (const u of upserts) { write(store, sec, u); changed++ }
    for (const d of deletes) { remove(store, sec, d); if (!d.onlyMark) changed++ }
  }
  if (changed) {
    store._later('favourites', () => store.favourites); store._later('history', () => store.history); store._later('progress', () => store.progress)
    store._later('links', () => store.links); store._later('activity', () => store.activity); store._later('syncmeta', () => store.meta)
    store._later('settings', () => store.settings)
  }
  return changed
}

function write(store, sec, { key, v, data }) {
  const m = store.meta
  const t = TOMB[sec]
  if (t) delete m.tomb[t][key]
  if (sec === 'favourites') store.favourites.items[key] = { ...data, at: v }
  else if (sec === 'history') store.history[key] = { ...data, at: v }
  else if (sec === 'progress') store.progress[key] = { ...data, updatedAt: v }
  else if (sec === 'links') { store.links[key] = data; m.linkV[key] = v }
  else if (sec === 'categories') { store.favourites.categories = data; m.catV = v }
  else if (sec === 'settings') { if (SYNCED_SETTINGS[key]) { store.patchSettings({ [key]: data }, { remote: true }); m.setV[key] = v } }
  else if (sec === 'activity') { if (!store.activity.some((a) => a.t === data.t && a.mode === data.mode)) { store.activity.push(data); store.activity.sort((a, b) => a.t - b.t) } }
}

function remove(store, sec, { key, v }) {
  const t = TOMB[sec]
  if (!t) return
  store.meta.tomb[t][key] = v
  if (sec === 'favourites') delete store.favourites.items[key]
  else if (sec === 'history') delete store.history[key]
  else if (sec === 'progress') delete store.progress[key]
  else if (sec === 'links') { delete store.links[key]; delete store.meta.linkV[key] }
}

module.exports = { buildReplica, parseReplica, applyRemotes, SECTIONS, APP, SCHEMA }
