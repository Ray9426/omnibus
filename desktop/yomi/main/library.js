'use strict'
// 本地库（library.json）：作品 / 状态 / 进度 / 评分 / 收藏归属，全部本地优先——不登录任何账号也能用。
// 每条记录：
//   key         `${mode}:${src}-${mediaId}`（本地新建是 `anime:local-1a2b3c4d`）
//   mode        anime | manga | novel
//   src         这条记录的 mediaId 属于哪个来源：local | bangumi | anilist | mal
//   ids         在各追踪站对应的条目 id：{ bangumi: 253, anilist: 1, mal: 5 }
//   status      current（在看）| planned（想看）| completed（看过）| onhold（搁置）| dropped（抛弃）
//   progress    看到 / 读到第几集（话）
//   score       0–10，0 表示未评分
//   dirty       本地有改动还没推到当前绑定的追踪站
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const MODES = ['anime', 'manga', 'novel']
const STATUSES = ['current', 'planned', 'completed', 'onhold', 'dropped']

const makeKey = (mode, src, mediaId) => `${mode}:${src}-${mediaId}`
const normalizeStatus = (s) => (STATUSES.includes(s) ? s : 'planned')
const cleanInt = (v) => Math.max(0, Math.floor(Number(v) || 0))
const cleanScore = (v) => Math.max(0, Math.min(10, Math.round((Number(v) || 0) * 10) / 10))

// 断点续（不参与追踪站同步）：动画 { ep, pos, dur }｜漫画 { ch, page, total }｜小说 { ch, pct }
function cleanResume(v) {
  if (!v || typeof v !== 'object') return null
  const out = {}
  if (v.ep != null) out.ep = cleanInt(v.ep)
  if (v.ch != null) out.ch = cleanInt(v.ch)
  if (v.pos != null) out.pos = Math.max(0, Math.round((Number(v.pos) || 0) * 10) / 10)
  if (v.dur != null) out.dur = Math.max(0, Math.round((Number(v.dur) || 0) * 10) / 10)
  if (v.page != null) out.page = cleanInt(v.page)
  if (v.total != null) out.total = cleanInt(v.total)
  if (v.pct != null) out.pct = Math.max(0, Math.min(1, Math.round((Number(v.pct) || 0) * 1000) / 1000))
  out.at = Date.now()
  return Object.keys(out).length > 1 ? out : null
}

class Library {
  constructor({ dir }) {
    this.dir = dir
    fs.mkdirSync(dir, { recursive: true })
    this.file = path.join(dir, 'library.json')
    const saved = this._read()
    this.items = saved && saved.items && typeof saved.items === 'object' ? saved.items : {}
    this.timer = null
  }

  _read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'))
    } catch {
      return null
    }
  }
  _later() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), 400)
    this.timer.unref?.()
  }
  flush() {
    clearTimeout(this.timer)
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: Date.now(), items: this.items }))
    fs.renameSync(tmp, this.file)
  }

  list(mode) {
    const all = Object.values(this.items)
    return (mode ? all.filter((i) => i.mode === mode) : all).slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  }
  get(key) {
    return this.items[key] || null
  }
  findByProvider(provider, mode, id) {
    return Object.values(this.items).find((i) => i.mode === mode && i.ids && i.ids[provider] != null && String(i.ids[provider]) === String(id)) || null
  }

  // 新建或修改一条记录；有改动就标 dirty，等下次同步推给追踪站。
  save(patch = {}) {
    const now = Date.now()
    let item = patch.key ? this.items[patch.key] : null
    if (!item) {
      const mode = MODES.includes(patch.mode) ? patch.mode : 'anime'
      const src = patch.src || 'local'
      const mediaId = patch.mediaId != null ? String(patch.mediaId) : crypto.randomBytes(4).toString('hex')
      const key = patch.key || makeKey(mode, src, mediaId)
      item = {
        key, mode, src, mediaId,
        ids: src !== 'local' ? { [src]: patch.mediaId ?? mediaId } : {},
        title: '', titleNative: '', cover: '', total: 0,
        status: 'planned', progress: 0, score: 0,
        addedAt: now, updatedAt: now, syncedAt: 0, dirty: true,
        resume: null,
      }
      this.items[key] = item
    }
    if (patch.title != null) item.title = String(patch.title).trim().slice(0, 200) || item.title
    if (patch.titleNative != null) item.titleNative = String(patch.titleNative).trim().slice(0, 200)
    if (patch.cover != null) item.cover = String(patch.cover).slice(0, 1000)
    if (patch.total != null) item.total = cleanInt(patch.total)
    if (patch.status != null) item.status = normalizeStatus(patch.status)
    if (patch.progress != null) item.progress = cleanInt(patch.progress)
    if (patch.score != null) item.score = cleanScore(patch.score)
    if (patch.resume !== undefined) item.resume = cleanResume(patch.resume)
    if (!item.title) { delete this.items[item.key]; return null }
    // 进度与状态互洽：只改进度时自动切状态
    if (patch.progress != null && patch.status == null) {
      if (item.total > 0 && item.progress >= item.total) item.status = 'completed'
      else if (item.progress > 0 && (item.status === 'planned' || item.status === 'completed')) item.status = 'current'
    }
    item.updatedAt = now
    item.dirty = true
    this._later()
    return { ...item, ids: { ...item.ids } }
  }

  // 只改进度（播放器 / 阅读器以后会调这里）。
  progress(key, progress) {
    const cur = this.items[key]
    if (!cur) return null
    return this.save({ key, progress })
  }

  // 断点续：只记看到 / 读到哪（秒、页、百分比），不改 updatedAt，也不算待同步改动。
  setResume(key, resume) {
    const cur = this.items[key]
    if (!cur) return null
    cur.resume = cleanResume(resume)
    this._later()
    return { ...cur, ids: { ...cur.ids } }
  }

  bind(key, provider, id) {
    const item = this.items[key]
    if (!item) return null
    item.ids = { ...(item.ids || {}), [provider]: id }
    this._later()
    return item
  }

  markPushed(key, provider, res = {}) {
    const item = this.items[key]
    if (!item) return null
    item.dirty = false
    item.syncedAt = Date.now()
    if (res.status) item.status = normalizeStatus(res.status)
    if (res.progress != null) item.progress = cleanInt(res.progress)
    if (res.score != null) item.score = cleanScore(res.score)
    this._later()
    return item
  }

  // 把远端列表里的一条并进本地（已有就覆盖，没有就新建）。
  mergeRemote(provider, mode, r, now = Date.now()) {
    let item = this.items[makeKey(mode, provider, r.id)] || this.findByProvider(provider, mode, r.id)
    let created = false
    if (!item) {
      const key = makeKey(mode, provider, r.id)
      item = {
        key, mode, src: provider, mediaId: String(r.id), ids: {},
        title: '', titleNative: '', cover: '', total: 0,
        status: 'planned', progress: 0, score: 0,
        addedAt: now, updatedAt: now, syncedAt: 0, dirty: false,
        resume: null,
      }
      this.items[key] = item
      created = true
    }
    item.ids = { ...(item.ids || {}), [provider]: r.id }
    const sig = (x) => [x.title, x.titleNative, x.cover, x.total, x.status, x.progress, x.score].join('|')
    const before = sig(item)
    if (r.title) item.title = r.title
    if (r.titleNative) item.titleNative = r.titleNative
    if (r.cover) item.cover = r.cover
    if (r.total > 0) item.total = cleanInt(r.total)
    item.status = normalizeStatus(r.status)
    item.progress = cleanInt(r.progress)
    item.score = cleanScore(r.score)
    item.dirty = false
    item.syncedAt = now
    const changed = created || before !== sig(item)
    if (changed) item.updatedAt = now
    this._later()
    return { item, created, changed }
  }

  remove(key) {
    if (!this.items[key]) return false
    delete this.items[key]
    this._later()
    return true
  }
  restore(item) {
    if (item && item.key) { this.items[item.key] = item; this._later(); return true }
    return false
  }
}

// 把本地库与当前启用的追踪站对齐：
//   1) 先推：dirty 的条目 → 推给追踪站（本地新建的没 id，先用标题去搜最像的条目，找不到记入 unmatched）
//   2) 再拉：远端全部列表 → 合并进本地；本次推送失败的 dirty 条目保留本地值，等下次再推。
async function syncLibrary({ library, provider, adapter, now = Date.now() }) {
  const report = { provider, pulled: 0, pushed: 0, created: 0, unmatched: [], failed: [] }

  for (const item of library.list().filter((i) => i.dirty)) {
    let pid = item.ids && item.ids[provider]
    if (pid == null) {
      let hit = null
      try {
        hit = await adapter.find(item.title, item.mode)
      } catch (e) {
        report.failed.push({ key: item.key, title: item.title, error: e.message })
        continue
      }
      if (!hit) {
        report.unmatched.push(item.title)
        continue
      }
      pid = hit.id
      library.bind(item.key, provider, pid)
    }
    try {
      const res = await adapter.push({ id: pid, mode: item.mode, status: item.status, progress: item.progress, score: item.score })
      library.markPushed(item.key, provider, res)
      report.pushed++
    } catch (e) {
      report.failed.push({ key: item.key, title: item.title, error: e.message })
    }
  }

  for (const mode of MODES) {
    let remote
    try {
      remote = await adapter.list(mode)
    } catch (e) {
      report.failed.push({ mode, error: e.message })
      continue
    }
    for (const r of remote || []) {
      const existing = library.findByProvider(provider, mode, r.id)
      if (existing && existing.dirty) continue
      const { created, changed } = library.mergeRemote(provider, mode, r, now)
      if (created) report.created++
      if (changed) report.pulled++
    }
  }
  return report
}

module.exports = { Library, syncLibrary, makeKey, cleanResume, MODES, STATUSES }