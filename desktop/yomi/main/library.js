'use strict'
// 本地库（library.json）：作品 / 状态 / 进度 / 评分 / 收藏归属，全部本地优先——不登录任何账号也能用。
// 每条记录：
//   key         `${mode}:${src}-${mediaId}`（本地新建是 `anime:local-1a2b3c4d`）
//   mode        anime | manga | novel
//   src         这条记录的 mediaId 属于哪个来源：local | bangumi | anilist | mal
//   ids         在各追踪站对应的条目 id：{ bangumi: 253, anilist: 1, mal: 5 }
//   status      none（无，默认）| current（在看）| planned（想看）| completed（看过）| onhold（搁置）| dropped（抛弃）
//   progress    看到 / 读到第几集（话）
//   score       0–10，0 表示未评分
//   dirty       本地有改动还没推到当前绑定的追踪站
// 书架扩展字段（不影响追踪站同步，书架专用）：
//   origin      tracker | local | offline（来源分类：在线收藏 / 本地导入 / 离线下载；历史 manual 手动添加已移除并在加载时清理）
//   bookmarked  整部作品书签
//   categories  手动分类 id 列表（分类定义存 settings.shelf.categories）
//   tags        自动带入的题材标签
//   publicationStatus  unknown | ongoing | completed（已完结筛选）
//   r18         R18 / 色情标记（自动带入，可手动改）
//   updateFreq  default | 15m | 1h | 6h | 12h | 1d | 3d | 1w | manual（单作品追更频率）
//   language    语言代码：'' 未标 | zh | ja | en | ko | other
//   lastReadAt  最近阅读 / 播出进度时间（最近阅读排序用）
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const MODES = ['anime', 'manga', 'novel']
const STATUSES = ['none', 'current', 'planned', 'completed', 'onhold', 'dropped']
const PUB_STATUSES = ['unknown', 'ongoing', 'completed']
const UPDATE_FREQS = ['default', '15m', '1h', '6h', '12h', '1d', '3d', '1w', 'manual']
const LANGUAGES = ['', 'zh', 'ja', 'en', 'ko', 'other']

const makeKey = (mode, src, mediaId) => `${mode}:${src}-${mediaId}`
const normalizeStatus = (s) => (STATUSES.includes(s) ? s : 'none')
const cleanInt = (v) => Math.max(0, Math.floor(Number(v) || 0))
const cleanScore = (v) => Math.max(0, Math.min(10, Math.round((Number(v) || 0) * 10) / 10))
const cleanList = (v, max = 40) => {
  const arr = Array.isArray(v) ? v : []
  const out = []
  for (const x of arr) {
    const s = String(x == null ? '' : x).trim().slice(0, 60)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= max) break
  }
  return out
}
const normalizePub = (v) => (PUB_STATUSES.includes(v) ? v : 'unknown')
const normalizeFreq = (v) => (UPDATE_FREQS.includes(v) ? v : 'default')
const normalizeLang = (v) => (LANGUAGES.includes(v) ? v : '')
const inferOrigin = (item) => {
  if (!item) return 'manual'
  if (item.origin && ['tracker', 'manual', 'local', 'offline'].includes(item.origin)) return item.origin
  if (item.src === 'bangumi' || item.src === 'anilist' || item.src === 'mal') return 'tracker'
  if (item.src === 'offline') return 'offline'
  if (item.src === 'local' && /^l[0-9a-f]{12}$/i.test(String(item.mediaId || ''))) return 'local'
  return 'manual'
}
const shelfDefaults = (item) => {
  item.origin = inferOrigin(item)
  if (typeof item.bookmarked !== 'boolean') item.bookmarked = false
  if (!Array.isArray(item.categories)) item.categories = []
  if (!Array.isArray(item.tags)) item.tags = []
  if (!PUB_STATUSES.includes(item.publicationStatus)) item.publicationStatus = 'unknown'
  if (typeof item.r18 !== 'boolean') item.r18 = false
  if (!UPDATE_FREQS.includes(item.updateFreq)) item.updateFreq = 'default'
  if (!LANGUAGES.includes(item.language)) item.language = ''
  if (typeof item.note !== 'string') item.note = ''
  if (!Number.isFinite(Number(item.lastReadAt))) item.lastReadAt = 0
  return item
}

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
    // 旧库迁移：补齐书架字段默认值（不清库，不丢旧进度）；2026-12-22 第六轮起彻底移除手动添加，清理历史 manual 记录
    let purged = 0
    for (const [key, item] of Object.entries(this.items)) {
      shelfDefaults(item)
      if (item.origin === 'manual') { delete this.items[key]; purged++ }
    }
    if (purged) this.flush()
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
      const origin = ['tracker', 'local', 'offline'].includes(patch.origin)
        ? patch.origin
        : (src === 'bangumi' || src === 'anilist' || src === 'mal' ? 'tracker' : src === 'offline' ? 'offline' : 'local')
      item = {
        key, mode, src, mediaId,
        ids: src !== 'local' ? { [src]: patch.mediaId ?? mediaId } : {},
        title: '', titleNative: '', cover: '', total: 0,
        status: 'none', progress: 0, score: 0,
        addedAt: now, updatedAt: now, syncedAt: 0, dirty: true,
        resume: null,
        origin,
        bookmarked: !!patch.bookmarked,
        categories: cleanList(patch.categories, 30),
        tags: cleanList(patch.tags, 24),
        publicationStatus: normalizePub(patch.publicationStatus),
        r18: !!patch.r18,
        updateFreq: normalizeFreq(patch.updateFreq),
        language: normalizeLang(patch.language),
        note: String(patch.note || '').slice(0, 4000),
        lastReadAt: patch.progress ? now : 0,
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
    if (patch.origin != null && ['tracker', 'local', 'offline'].includes(patch.origin)) item.origin = patch.origin
    if (patch.bookmarked != null) item.bookmarked = !!patch.bookmarked
    if (patch.categories != null) item.categories = cleanList(patch.categories, 30)
    if (patch.tags != null) item.tags = cleanList(patch.tags, 24)
    if (patch.publicationStatus != null) item.publicationStatus = normalizePub(patch.publicationStatus)
    if (patch.r18 != null) item.r18 = !!patch.r18
    if (patch.updateFreq != null) item.updateFreq = normalizeFreq(patch.updateFreq)
    if (patch.language != null) item.language = normalizeLang(patch.language)
    if (patch.note != null) item.note = String(patch.note).slice(0, 4000)
    if (patch.progress != null) item.lastReadAt = now
    if (!item.title) { delete this.items[item.key]; return null }
    // 进度与状态互洽：只改进度时自动切状态
    if (patch.progress != null && patch.status == null) {
      if (item.total > 0 && item.progress >= item.total) item.status = 'completed'
      else if (item.progress > 0 && (item.status === 'none' || item.status === 'planned' || item.status === 'completed')) item.status = 'current'
    }
    item.updatedAt = now
    item.dirty = true
    this._later()
    return { ...item, ids: { ...item.ids } }
  }

  // 书架专用字段（书签 / 分类 / 标签 / 完结 / R18 / 更新频率 / 语言）：只落本地，不算追踪站待同步改动。
  setMeta(key, patch = {}) {
    const item = this.items[key]
    if (!item) return null
    if (patch.bookmarked != null) item.bookmarked = !!patch.bookmarked
    if (patch.categories != null) item.categories = cleanList(patch.categories, 30)
    if (patch.tags != null) item.tags = cleanList(patch.tags, 24)
    if (patch.publicationStatus != null) item.publicationStatus = normalizePub(patch.publicationStatus)
    if (patch.r18 != null) item.r18 = !!patch.r18
    if (patch.updateFreq != null) item.updateFreq = normalizeFreq(patch.updateFreq)
    if (patch.language != null) item.language = normalizeLang(patch.language)
    if (patch.note != null) item.note = String(patch.note).slice(0, 4000)
    if (patch.cover != null) item.cover = String(patch.cover).slice(0, 1000)
    this._later()
    return { ...item, ids: { ...(item.ids || {}) } }
  }

  // 创建 / 补齐本地导入和离线下载对应的书架条目；不改 dirty、不伪造阅读进度。
  upsertDerived({ mode, src, mediaId, title, cover, total, origin }) {
    if (!MODES.includes(mode) || !['local', 'offline'].includes(src) || mediaId == null) return null
    const key = makeKey(mode, src, String(mediaId))
    const now = Date.now()
    let item = this.items[key]
    let changed = false
    if (!item) {
      item = {
        key, mode, src, mediaId: String(mediaId), ids: {},
        title: String(title || '').trim().slice(0, 200) || '未命名',
        titleNative: '', cover: String(cover || '').slice(0, 1000), total: cleanInt(total),
        status: 'none', progress: 0, score: 0,
        addedAt: now, updatedAt: now, syncedAt: 0, dirty: false,
        resume: null,
        origin: origin || (src === 'offline' ? 'offline' : 'local'),
        bookmarked: false, categories: [], tags: [],
        publicationStatus: 'unknown', r18: false, updateFreq: 'default', language: '',
        note: '', lastReadAt: 0,
      }
      this.items[key] = item
      changed = true
    } else {
      if (title && item.title !== String(title).trim().slice(0, 200)) { item.title = String(title).trim().slice(0, 200); changed = true }
      if (cover && !item.cover) { item.cover = String(cover).slice(0, 1000); changed = true }
      if (total != null && cleanInt(total) > 0 && item.total !== cleanInt(total)) { item.total = cleanInt(total); changed = true }
      if (!item.origin) { item.origin = origin || (src === 'offline' ? 'offline' : 'local'); changed = true }
    }
    if (changed) this._later()
    return { ...item, ids: { ...(item.ids || {}) } }
  }

  // 分类被删除时，从该板块所有条目里摘掉对应 id。
  removeCategory(mode, id) {
    let touched = 0
    for (const item of Object.values(this.items)) {
      if (item.mode !== mode || !Array.isArray(item.categories)) continue
      if (item.categories.includes(id)) {
        item.categories = item.categories.filter((x) => x !== id)
        touched++
      }
    }
    if (touched) this._later()
    return touched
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
    cur.lastReadAt = Date.now()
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
        status: 'none', progress: 0, score: 0,
        addedAt: now, updatedAt: now, syncedAt: 0, dirty: false,
        resume: null,
        origin: 'tracker',
        bookmarked: false, categories: [], tags: [],
        publicationStatus: 'unknown', r18: false, updateFreq: 'default', language: '',
        lastReadAt: 0,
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
    if (item && item.key) { shelfDefaults(item); this.items[item.key] = item; this._later(); return true }
    return false
  }
  // 备份恢复：把导出文件里的书架条目并进当前库（同 key 覆盖，缺字段补默认值）。
  importItems(items = []) {
    let added = 0, updated = 0
    for (const raw of Array.isArray(items) ? items : []) {
      if (!raw || !raw.key || !raw.title) continue
      const existed = !!this.items[raw.key]
      const item = { ...(existed ? this.items[raw.key] : {}), ...raw }
      shelfDefaults(item)
      this.items[item.key] = item
      if (existed) updated++; else added++
    }
    if (added || updated) this.flush()
    return { added, updated }
  }
}

// 把本地库与当前启用的追踪站对齐：
//   1) 先推：dirty 的条目 → 推给追踪站（本地新建的没 id，先用标题去搜最像的条目，找不到记入 unmatched）
//   2) 再拉：远端全部列表 → 合并进本地；本次推送失败的 dirty 条目保留本地值，等下次再推。
async function syncLibrary({ library, provider, adapter, now = Date.now(), policy = 'local' }) {
  const report = { provider, pulled: 0, pushed: 0, created: 0, unmatched: [], failed: [], policy }
  const remoteWins = policy === 'remote'

  if (!remoteWins) for (const item of library.list().filter((i) => i.dirty)) {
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
      if (!remoteWins && existing && existing.dirty) continue
      const { created, changed } = library.mergeRemote(provider, mode, r, now)
      if (created) report.created++
      if (changed) report.pulled++
    }
  }
  return report
}

module.exports = {
  Library, syncLibrary, makeKey, cleanResume, MODES, STATUSES,
  PUB_STATUSES, UPDATE_FREQS, LANGUAGES, shelfDefaults,
}