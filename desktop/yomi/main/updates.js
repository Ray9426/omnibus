'use strict'
// 追更检查（阶段 5）：后台定时检查「在看」的已追踪作品，对比扩展源章节数变化 → 更新列表 + Windows 系统通知。
const fs = require('fs')
const path = require('path')

function parseExtLink(v) {
  const s = String(v || '')
  if (!s.startsWith('ext:')) return null
  const rest = s.slice(4)
  const i = rest.indexOf(':')
  if (i <= 0) return null
  return { sourceId: rest.slice(0, i), mediaId: rest.slice(i + 1) }
}

const unitOf = (mode) => (mode === 'anime' ? '集' : mode === 'manga' ? '话' : '章')
// 单作品自定义更新频率（书架筛选 / 详情页管理用；手动检查会无视频率全部重查）
const FREQ_MS = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '12h': 12 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '3d': 3 * 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
}
const chapterName = (c, i) => String((c && (c.name || c.title)) || `第 ${i + 1} 项`).slice(0, 60)
const routeOf = (item) => {
  if (!item || !item.src || !item.mediaId) return ''
  const sec = item.mode === 'anime' ? 'watch' : 'read'
  return `#/${item.mode}/${sec}/${encodeURIComponent(item.src)}/${encodeURIComponent(item.mediaId)}`
}

function createUpdates({ store, library, ext, push = () => {}, notify = () => false, autoStart = true, now = () => Date.now() }) {
  const file = path.join(store.dir, 'updates.json')
  let data = { version: 1, lastCheckAt: 0, works: {} }
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (saved && saved.works && typeof saved.works === 'object') data = { version: 1, lastCheckAt: Number(saved.lastCheckAt) || 0, works: saved.works }
  } catch { /* 首次使用 */ }

  let checking = null
  let timers = []
  let stopped = false

  const persist = () => {
    try {
      fs.mkdirSync(store.dir, { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(data))
      fs.renameSync(tmp, file)
    } catch { /* 忽略 */ }
  }
  const cfg = () => store.settings?.updates || {}
  const notifyEnabled = () => cfg().notify !== false && store.settings?.windows?.notifications !== false

  function list() {
    const items = Object.values(data.works)
      .filter((w) => Array.isArray(w.newChapters) && w.newChapters.length > 0)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((w) => ({ ...w }))
    return { lastCheckAt: data.lastCheckAt || 0, items }
  }

  function snapshot() {
    return {
      lastCheckAt: data.lastCheckAt || 0,
      works: Object.keys(data.works).length,
      updated: Object.values(data.works).filter((w) => (w.newChapters || []).length).length,
    }
  }

  // 书架用：全部作品的追更元数据（章节数 / 上次检查 / 更新时间 / 新章节）
  function works() {
    const out = {}
    for (const [k, w] of Object.entries(data.works)) out[k] = { ...w, newChapters: [...(w.newChapters || [])] }
    return out
  }

  async function doCheck({ manual = false } = {}) {
    const t = now()
    const items = (library.list ? library.list() : []).filter((i) => i && i.status === 'current' && !['local', 'offline'].includes(i.src))
    const events = []
    const errors = []
    let checked = 0
    for (const item of items) {
      const link = parseExtLink(store.links?.['src:' + item.key])
      if (!link) continue
      const prev0 = data.works[item.key]
      if (!manual && item.updateFreq && item.updateFreq !== 'default') {
        if (item.updateFreq === 'manual') continue
        const ms = FREQ_MS[item.updateFreq]
        if (ms && prev0 && prev0.lastCheckedAt && t - prev0.lastCheckedAt < ms) continue
      }
      let detail
      try {
        detail = await ext.detail({ sourceId: link.sourceId, media: { title: item.title || '', url: link.mediaId, cover: item.cover || '' } })
      } catch (e) {
        errors.push({ key: item.key, error: String((e && e.message) || e) })
        continue
      }
      const chapters = Array.isArray(detail && detail.chapters) ? detail.chapters : []
      const count = chapters.length
      if (count <= 0) continue
      checked++
      const prev = data.works[item.key]
      const base = {
        key: item.key, mode: item.mode, title: (detail && detail.title) || item.title || '',
        cover: (detail && detail.cover) || item.cover || '', src: item.src, mediaId: item.mediaId,
        sourceId: link.sourceId, sourceMediaId: link.mediaId,
        route: routeOf(item), unit: unitOf(item.mode), lastCheckedAt: t,
      }
      if (!prev) {
        data.works[item.key] = { ...base, chapterCount: count, known: count, newChapters: [], updatedAt: 0, notifiedAt: 0 }
        continue
      }
      const old = { ...prev }
      Object.assign(prev, base)
      prev.chapterCount = count
      if (count > (Number(old.known) || 0)) {
        const fresh = chapters.slice(Number(old.known) || 0).map((c, i) => chapterName(c, (Number(old.known) || 0) + i))
        prev.known = count
        prev.newChapters = fresh
        prev.updatedAt = t
        prev.notifiedAt = 0
        events.push({ key: item.key, mode: prev.mode, title: prev.title, count: fresh.length, total: count, newChapters: fresh, unit: prev.unit, route: prev.route, sourceName: prev.sourceName || '' })
      } else if (count < (Number(old.known) || 0)) {
        // 源站章节变少（下架 / 换源），只把基线调低，不当作更新
        prev.known = count
        prev.newChapters = []
      }
    }
    data.lastCheckAt = t
    persist()

    if (events.length) {
      for (const ev of events) data.works[ev.key].notifiedAt = Date.now()
      persist()
      try { push('ds:updates', { ...snapshot(), eventKeys: events.map((e) => e.key) }) } catch { /* 忽略 */ }
      if (notifyEnabled()) {
        const lines = events.slice(0, 2).map((e) => `${e.title} 更新到第 ${e.total} ${e.unit}`)
        const more = events.length > 2 ? ` 等 ${events.length} 部` : ''
        try {
          await notify({
            title: events.length === 1 ? `追更更新 · ${events[0].title}` : `追更更新 · ${events.length} 部作品`,
            body: (events.length === 1 ? `更新到第 ${events[0].total} ${events[0].unit}（新增 ${events[0].count} ${events[0].unit}）` : lines.join('\n') + more),
            route: events[0].route,
            force: true,
            tag: 'omnibus-update',
          })
        } catch { /* 通知失败不影响检查结果 */ }
      }
    } else {
      try { push('ds:updates', { ...snapshot(), eventKeys: [] }) } catch { /* 忽略 */ }
    }
    return { checked, updated: events.length, errors, items: list().items, lastCheckAt: data.lastCheckAt, manual: !!manual }
  }

  function check(opts = {}) {
    if (checking) return checking
    checking = doCheck(opts).finally(() => { checking = null })
    return checking
  }

  function dismiss({ key } = {}) {
    if (key && data.works[key]) {
      data.works[key].newChapters = []
      persist()
    }
    return list()
  }

  function stopTimers() {
    for (const t of timers) { clearTimeout(t); clearInterval(t) }
    timers = []
  }
  function reschedule() {
    stopTimers()
    if (stopped || !autoStart) return
    const c = cfg()
    if (c.auto === false) return
    const ms = Math.max(5, Number(c.intervalMin) || 30) * 60000
    const first = setTimeout(() => {
      check({ manual: false }).catch(() => {})
      const iv = setInterval(() => {
        if (stopped || cfg().auto === false) return
        check({ manual: false }).catch(() => {})
      }, ms)
      iv.unref?.()
      timers.push(iv)
    }, Math.min(15000, ms))
    first.unref?.()
    timers.push(first)
  }
  function start() { stopped = false; reschedule() }
  function stop() { stopped = true; stopTimers() }

  return { check, list, works, dismiss, snapshot, reschedule, start, stop, get data() { return data } }
}

module.exports = { createUpdates, parseExtLink, routeOf, FREQ_MS }