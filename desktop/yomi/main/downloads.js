'use strict'
// 离线下载 / 缓存（第九轮完善）：动画（直链 / HLS 分片，按清晰度偏好匹配 + 缺档降级）、漫画（逐页图片）、小说（章节正文）。
// 全局队列（默认并发 2，可调 1–4）、暂停 / 继续 / 取消 / 失败自动重试 2 次、断点续传（分片 / 图片 / 直链 Range）、
// 重启自动续传、单章 / 整部删除、自定义下载目录（所选目录下 Omnibus-Downloads，自动迁移）、按作品自动下载新集。
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { unb64 } = require('./serve')

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const BLOCKED = /^(host|content-length|connection|transfer-encoding|accept-encoding|range)$/i
const MIME_EXT = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/bmp': '.bmp' }
const CUSTOM_DIR_NAME = 'Omnibus-Downloads'
const AUTO_RETRY_MAX = 2

const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'file'
// 第十二轮：下载目录改为 <下载目录>\<源名>\<作品名>\ch-01\…，每段文件夹名单独净化：
// 非法字符 \ / : * ? " < > | → _；首尾空格、句点 → _；Windows 保留名后补 _；空值用兜底名。
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
function safePathSeg(raw, fallback = '未命名') {
  let s = String(raw == null ? '' : raw).replace(/[\\/:*?"<>|]/g, '_')
  s = s.replace(/^[\s.]+/, '_').replace(/[\s.]+$/, '_')
  s = s.slice(0, 80)
  if (!s) s = fallback
  if (WIN_RESERVED.test(s)) s += '_'
  return s
}
const pad = (n, w = 4) => String(n).padStart(w, '0')
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const nowMs = (now) => now()
const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' })
const isAbortError = (e) => !!e && (e.name === 'AbortError' || e.code === 'ABORT_ERR' || /abort/i.test(String(e.message || '')))
const cleanHeaders = (h, keepRange = false) => {
  const out = { 'User-Agent': UA, Accept: '*/*' }
  for (const [k, v] of Object.entries(h || {})) {
    if (typeof v !== 'string' || /[\r\n]/.test(k + v)) continue
    if (BLOCKED.test(k) && !(keepRange && /^range$/i.test(k))) continue
    out[k] = v
  }
  return out
}

// 扩展给的图片 / 视频地址可能是 deepsync://proxy/?u=...&h=...，把真实地址与请求头还原出来。
function realUrl(u, headers = {}) {
  const s = String(u || '')
  if (/^deepsync:\/\/(proxy|stream)\//i.test(s)) {
    try {
      const url = new URL(s)
      const real = unb64(url.searchParams.get('u'))
      let given = {}
      try { given = JSON.parse(unb64(url.searchParams.get('h') || '') || '{}') } catch {}
      return { url: real, headers: { ...headers, ...given } }
    } catch { /* 退回原样 */ }
  }
  return { url: s, headers }
}

const extFromUrl = (u, fallback = '.bin') => {
  try {
    const p = new URL(u).pathname
    const m = /\.([a-z0-9]{2,5})$/i.exec(p)
    if (m) return '.' + m[1].toLowerCase()
  } catch { /* 忽略 */ }
  return fallback
}

// 与播放页「线路 / 清晰度」菜单一致的显示名
const videoLabel = (v) => String((v && (v.title || v.quality)) || '默认').trim() || '默认'
// 从标题 / 清晰度文字里估算档位：分辨率高度优先，其次码率 / kbps；识别不了返回 0
function rankFromText(text) {
  const s = String(text || '')
  let height = 0
  let m = /(\d{3,4})\s*[pP]\b/.exec(s)
  if (m) height = Number(m[1])
  if (!height) {
    m = /\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/.exec(s)
    if (m) height = Math.min(Number(m[1]), Number(m[2]))
  }
  if (!height) {
    m = /(?:^|[^\d])(2160|1440|1080|720|540|480|360|240)(?:[^\d]|$)/.exec(s)
    if (m) height = Number(m[1])
  }
  if (!height) {
    m = /(\d+(?:\.\d+)?)\s*k\b/i.exec(s)
    if (m) height = Math.round(Number(m[1]) * 360)
  }
  let bw = 0
  m = /(\d{4,9})\s*kbps/i.exec(s)
  if (m) bw = Number(m[1])
  return height ? height * 1e6 + bw : bw
}
function videoRank(v) {
  let r = rankFromText(`${(v && v.title) || ''} ${(v && v.quality) || ''}`)
  if (!r && v && Number.isFinite(Number(v.bandwidth))) r = Number(v.bandwidth) / 1000
  return r
}
function chooseVideo(videos, preferred) {
  const items = (videos || []).map((v, i) => ({ v, i, label: videoLabel(v), rank: videoRank(v) }))
  if (!items.length) return null
  if (!preferred) {
    const max = Math.max(...items.map((x) => x.rank))
    return max > 0 ? items.find((x) => x.rank === max) : items[0]
  }
  const prefLower = String(preferred).trim().toLowerCase()
  const exact = items.find((x) => x.label.toLowerCase() === prefLower)
    || items.find((x) => String(x.v && x.v.quality || '').trim().toLowerCase() === prefLower)
  if (exact) return exact
  const prefRank = rankFromText(preferred)
  if (prefRank > 0) {
    const lower = items.filter((x) => x.rank > 0 && x.rank <= prefRank).sort((a, b) => b.rank - a.rank)[0]
    if (lower) return lower
    const above = items.filter((x) => x.rank > 0).sort((a, b) => a.rank - b.rank)[0]
    if (above) return above
  }
  return items[0]
}

function createDownloads({ store, ext, fetchImpl = globalThis.fetch, mediaUrl, push = () => {}, notify = () => false, autoStart = true, now = () => Date.now() }) {
  if (!store.settings) store.settings = {}
  // 第十二轮：同一部作品可以从不同源各下一份，作品记录的 id 由 workKey + sourceId 共同决定；不带 sourceId 时保持旧算法
  const idFor = (workKey, sourceId) => 'd' + crypto.createHash('sha1').update(sourceId ? `${workKey}|${sourceId}` : String(workKey)).digest('hex').slice(0, 10)
  const defaultRootOf = () => path.join(store.dir, 'downloads')
  const customDirOf = () => String((store.settings && store.settings.downloads && store.settings.downloads.dir) || '').trim()
  const settingsDownloads = () => (store.settings.downloads = { dir: '', concurrency: 2, notify: false, ...(store.settings.downloads || {}) })
  const patchStore = (patch) => {
    if (typeof store.patchSettings === 'function') store.patchSettings(patch)
    else store.settings = { ...(store.settings || {}), ...patch, downloads: { ...((store.settings && store.settings.downloads) || {}), ...(patch.downloads || {}) } }
  }
  const concurrency = () => clamp(Math.floor(Number(settingsDownloads().concurrency) || 2), 1, 4)
  const notifyEnabled = () => settingsDownloads().notify === true && (!store.settings.windows || store.settings.windows.notifications !== false)

  let root = customDirOf() || defaultRootOf()
  const indexFileOf = (r) => path.join(r, 'index.json')
  let works = {}
  let queue = []
  const running = new Map() // `${id}:${index}` → { controller, promise, cleanupDir, ... }
  let retryTimer = null
  let closed = false
  const lastPush = new Map()
  const batch = { active: false, done: 0, failed: 0 }
  const keyOf = (id, index) => `${id}:${index}`

  // 第十二轮：目录按 源名/作品名 存（记录里写相对路径 w.dir），章节目录 ch-01、ch-02…
  const workDir = (id) => {
    const w = works[id]
    return path.join(root, (w && w.dir) ? w.dir : String(id))
  }
  const absOf = (id, rel) => path.join(workDir(id), rel)
  const chDirOf = (id, index) => absOf(id, `ch-${pad(index + 1, 2)}`)
  // 删作品目录时顺手把空的「来源」文件夹也收掉（里面还有别的作品就保留）
  const rmdirQuiet = (dir) => { try { fs.rmdirSync(dir) } catch { /* 非空 / 不存在 */ } }
  const removeWorkDir = (dir) => {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 忽略 */ }
    rmdirQuiet(path.dirname(dir))
  }
  // 同源下重名作品：第一个用原名，第二个起依次加 (2)、(3)…（Windows 下大小写不敏感，一并查重）
  function allocWorkDir(sourceName, title, excludeId) {
    const srcSeg = safePathSeg(sourceName, '未知来源')
    const titleSeg = safePathSeg(title, '未命名')
    const used = new Set()
    for (const x of Object.values(works)) {
      if (!x || x.id === excludeId || !x.dir) continue
      used.add(String(x.dir).toLowerCase())
    }
    let dir = path.join(srcSeg, titleSeg)
    if (!used.has(dir.toLowerCase())) return dir
    for (let n = 2; n < 1000; n++) {
      const cand = path.join(srcSeg, `${titleSeg} (${n})`)
      if (!used.has(cand.toLowerCase())) return cand
    }
    return path.join(srcSeg, `${titleSeg} (${Date.now()})`)
  }

  const emit = (ev) => { try { push('ds:download', ev) } catch { /* 忽略 */ } }
  const emitThrottled = (ev, ms = 300) => {
    const k = `${ev.id}:${ev.index}`
    const t = now()
    if (t - (lastPush.get(k) || 0) < ms && ev.type === 'progress') return
    lastPush.set(k, t)
    emit(ev)
  }

  const atomicWrite = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    fs.writeFileSync(tmp, data)
    try { fs.rmSync(file, { force: true }) } catch { /* 忽略 */ }
    fs.renameSync(tmp, file)
  }
  const persist = () => {
    try {
      fs.mkdirSync(root, { recursive: true })
      atomicWrite(indexFileOf(root), JSON.stringify({ version: 2, updatedAt: now(), works }))
    } catch { /* 忽略磁盘写入失败，状态仍在内存 */ }
  }

  // 离线播放列表里的 URI 统一指到当前数据目录：便携版整文件夹搬走或更换下载目录后自愈。
  function localPlaylistUri(uri, outDir) {
    const s = String(uri || '').trim()
    if (!s || /^data:/i.test(s)) return uri
    if (/^deepsync:\/\/media\//i.test(s)) {
      try {
        const decoded = unb64(new URL(s).searchParams.get('p') || '')
        if (!decoded) return uri
        return mediaUrl(path.join(outDir, path.basename(decoded)))
      } catch { return uri }
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return uri
    return mediaUrl(path.resolve(outDir, s.split(/[?#]/)[0]))
  }
  function repairPlaylistFile(file, outDir) {
    let text
    try { text = fs.readFileSync(file, 'utf8') } catch { return false }
    let changed = false
    const out = text.split(/\r?\n/).map((line) => {
      const t = line.trim()
      if (!t) return line
      if (t.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (m, u) => {
          const v = localPlaylistUri(u, outDir)
          if (v !== u) changed = true
          return `URI="${v}"`
        })
      }
      const v = localPlaylistUri(t, outDir)
      if (v !== t) changed = true
      return v
    }).join('\n')
    if (changed) { try { fs.writeFileSync(file, out) } catch { /* 忽略 */ } }
    return changed
  }
  function repairPlaylists() {
    for (const w of Object.values(works)) {
      for (const c of Object.values(w.chapters || {})) {
        if (c.kind !== 'hls' || c.state !== 'done') continue
        const dir = chDirOf(w.id, c.index)
        repairPlaylistFile(path.join(dir, c.file || 'index.m3u8'), dir)
      }
    }
  }

  function normalizeLoaded(saved, fromRef) {
    const out = {}
    if (!saved || !saved.works || typeof saved.works !== 'object') return out
    for (const [id, raw] of Object.entries(saved.works)) {
      if (!raw || typeof raw !== 'object') continue
      const w = { ...raw, id: raw.id || id }
      w.mode = ['anime', 'manga', 'novel'].includes(w.mode) ? w.mode : 'anime'
      w.workKey = String(w.workKey || '')
      w.title = String(w.title || '未命名')
      w.cover = w.cover || ''
      w.sourceId = w.sourceId || ''
      w.sourceName = w.sourceName || ''
      w.sourceMediaId = w.sourceMediaId || ''
      // 第十二轮：目录按 <源名>\<作品名> 存放，记录里必须有相对目录 w.dir；旧版（直接 d<id> 目录）不迁移、不兼容
      w.dir = String(w.dir || '').trim()
      if (!w.dir) continue
      w.createdAt = Number(w.createdAt) || now()
      w.updatedAt = Number(w.updatedAt) || w.createdAt
      w.autoDownload = w.autoDownload === true
      w.autoKnown = Math.max(0, Math.floor(Number(w.autoKnown) || 0))
      w.qualityPref = String(w.qualityPref || '')
      w.chapters = w.chapters && typeof w.chapters === 'object' ? w.chapters : {}
      for (const [k, c0] of Object.entries(w.chapters)) {
        if (!c0 || typeof c0 !== 'object') { delete w.chapters[k]; continue }
        const c = c0
        c.index = Number.isFinite(Number(c.index)) ? Math.max(0, Math.floor(Number(c.index))) : Number(k)
        c.name = c.name || `第 ${c.index + 1} 项`
        c.sourceId = c.sourceId || w.sourceId
        c.progress = clamp(Number(c.progress) || 0, 0, 1)
        c.attempt = Math.max(0, Math.floor(Number(c.attempt) || 0))
        c.retryAt = Number(c.retryAt) || 0
        c.error = c.error || ''
        c.lastError = c.lastError || ''
        c.quality = String(c.quality || '')
        c.requestedQuality = String(c.requestedQuality || '')
        if (c.state === 'downloading' || !c.state) c.state = 'pending'
        if (c.state === 'pending') { c.retryAt = 0 } // 重启后不沿用上次的退避时间
        if (c.state === 'error' && !c.stopRetry) { c.state = 'error' }
        w.chapters[c.index] = c
      }
      out[w.id] = w
    }
    return out
  }

  function loadRoot() {
    try {
      const saved = JSON.parse(fs.readFileSync(indexFileOf(root), 'utf8'))
      works = normalizeLoaded(saved)
    } catch { works = {} }
  }

  // 启动时把 pending 章节按原记录顺序放回队列，自动续传；downloading 已在 normalizeLoaded 里改回 pending。
  function rebuildQueue() {
    queue = []
    for (const w of Object.values(works)) {
      for (const c of Object.values(w.chapters || {})) {
        if (c.state === 'pending') {
          c.retryAt = 0
          queue.push({ id: w.id, index: c.index, order: Number(c.at) || w.createdAt || 0 })
        }
      }
    }
    queue.sort((a, b) => a.order - b.order || a.index - b.index)
  }

  loadRoot()
  try { fs.mkdirSync(root, { recursive: true }) } catch { /* 忽略 */ }
  rebuildQueue()
  repairPlaylists()

  // 最近一次下载完成的时间（本地来源切换按它倒序）
  function lastDoneAtOf(w) {
    let t = 0
    for (const c of Object.values(w.chapters || {})) if (c.state === 'done') t = Math.max(t, Number(c.doneAt) || 0)
    return t
  }

  function summary(w) {
    const chapters = Object.values(w.chapters || {}).sort((a, b) => a.index - b.index)
    const done = chapters.filter((c) => c.state === 'done')
    const active = chapters.filter((c) => c.state === 'pending' || c.state === 'downloading')
    const paused = chapters.filter((c) => c.state === 'paused')
    const failed = chapters.filter((c) => c.state === 'error')
    return {
      id: w.id, mode: w.mode, workKey: w.workKey, title: w.title, cover: w.cover || '',
      sourceId: w.sourceId || '', sourceName: w.sourceName || '', sourceMediaId: w.sourceMediaId || '',
      dir: w.dir || '',
      createdAt: w.createdAt || 0, updatedAt: w.updatedAt || 0, lastDoneAt: lastDoneAtOf(w),
      total: chapters.length, done: done.length, active: active.length, paused: paused.length, error: failed.length,
      size: done.reduce((n, c) => n + (c.size || 0), 0),
      autoDownload: w.autoDownload === true, autoKnown: Number(w.autoKnown) || 0,
      qualityPref: w.qualityPref || '',
      chapters: chapters.map((c) => ({
        index: c.index, name: c.name || `第 ${c.index + 1} 项`, state: c.state, progress: c.progress || 0,
        error: c.error || '', lastError: c.lastError || '', size: c.size || 0,
        quality: c.quality || '', requestedQuality: c.requestedQuality || '', fallback: !!c.fallback,
        attempt: c.attempt || 0, kind: c.kind || '',
      })),
    }
  }

  function list() {
    const all = Object.values(works)
      .filter((w) => Object.keys(w.chapters || {}).length > 0)
      .map(summary)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    return {
      works: all,
      usageBytes: all.reduce((n, w) => n + w.size, 0),
      root,
      activeCount: all.reduce((n, w) => n + w.active, 0),
      concurrency: concurrency(),
    }
  }

  // ---- 网络小工具 ---------------------------------------------------------------------------------------------------------
  const withTimeout = (signal, timeout) => {
    const t = AbortSignal.timeout ? AbortSignal.timeout(timeout) : null
    if (signal && t && AbortSignal.any) return AbortSignal.any([signal, t])
    return signal || t || undefined
  }
  async function fetchRes(url, headers, timeout = 60000, signal) {
    let res
    try {
      res = await fetchImpl(url, { headers: cleanHeaders(headers), redirect: 'follow', signal: withTimeout(signal, timeout) })
    } catch (e) {
      if (signal && signal.aborted) throw abortError()
      if (isAbortError(e)) throw new Error('下载请求超时')
      throw e
    }
    if (!res.ok) throw new Error(`下载请求失败：HTTP ${res.status}`)
    return res
  }
  async function fetchBuffer(url, headers, signal) {
    const res = await fetchRes(url, headers, 60000, signal)
    try {
      return Buffer.from(await res.arrayBuffer())
    } catch (e) {
      if (signal && signal.aborted) throw abortError()
      throw e
    }
  }
  async function fetchText(url, headers, signal) {
    const res = await fetchRes(url, headers, 60000, signal)
    try {
      return { text: await res.text(), url: res.url || url }
    } catch (e) {
      if (signal && signal.aborted) throw abortError()
      throw e
    }
  }
  async function writeResponseBody(res, file, { append = false, offset = 0, onBytes, signal } = {}) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const total = Number(res.headers.get('content-length')) || 0
    let got = 0
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader()
      const out = fs.createWriteStream(file, { flags: append ? 'a' : 'w' })
      try {
        while (true) {
          if (signal && signal.aborted) throw abortError()
          const { done, value } = await reader.read()
          if (done) break
          const buf = Buffer.from(value)
          got += buf.length
          if (!out.write(buf)) await new Promise((r) => out.once('drain', r))
          onBytes?.(got, total, offset)
        }
      } catch (e) {
        try { await new Promise((resolve) => out.end(resolve)) } catch { /* 忽略 */ }
        if (signal && signal.aborted) throw abortError()
        throw e
      }
      await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())))
    } else {
      if (signal && signal.aborted) throw abortError()
      let buf = Buffer.from(await res.arrayBuffer())
      if (signal && signal.aborted) throw abortError()
      if (append) {
        const prev = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0)
        buf = Buffer.concat([prev, buf])
      }
      fs.writeFileSync(file, buf)
      got = buf.length - (append ? offset : 0)
      onBytes?.(Math.max(0, got), total, offset)
    }
    return got
  }

  // ---- 直链视频：.part 落盘 + HTTP Range 断点续传 ---------------------------------------------------------------------------
  async function downloadDirect(url, headers, outDir, signal, onProgress) {
    const extName = extFromUrl(url, '.mp4')
    const finalName = 'video' + extName
    const finalPath = path.join(outDir, finalName)
    const partPath = finalPath + '.part'
    fs.mkdirSync(outDir, { recursive: true })
    let start = 0
    try {
      const st = fs.statSync(partPath)
      if (st.isFile() && st.size > 0) start = st.size
    } catch { /* 首次下载 */ }
    const reqHeaders = cleanHeaders(headers)
    if (start > 0) reqHeaders.Range = `bytes=${start}-`
    let res
    try {
      res = await fetchImpl(url, { headers: reqHeaders, redirect: 'follow', signal: withTimeout(signal, 10 * 60 * 1000) })
    } catch (e) {
      if (signal && signal.aborted) throw abortError()
      if (isAbortError(e)) throw new Error('下载请求超时')
      throw e
    }
    if (res.status === 416 && start > 0) {
      // 服务端认为范围已越界：清理后从头再来一次
      try { fs.rmSync(partPath, { force: true }) } catch { /* 忽略 */ }
      return downloadDirect(url, headers, outDir, signal, onProgress)
    }
    if (!res.ok) throw new Error(`下载请求失败：HTTP ${res.status}`)
    const append = res.status === 206 && start > 0
    const offset = append ? start : 0
    let last = 0
    const body = await writeResponseBody(res, partPath, {
      append, offset, signal,
      onBytes: (got, total, off) => {
        const t = now()
        if (t - last < 300) return
        last = t
        const all = off + got
        const size = total ? off + total : 0
        const pct = size ? clamp(all / size, 0, 0.99) : clamp(0.08 + Math.log10(1 + all / 1048576) * 0.2, 0, 0.9)
        const note = size ? `${(all / 1048576).toFixed(1)} / ${(size / 1048576).toFixed(1)} MB` : `${(all / 1048576).toFixed(1)} MB`
        onProgress?.(pct, note)
      },
    }).catch(async (e) => {
      if ((signal && signal.aborted) || isAbortError(e)) throw abortError()
      throw e
    })
    if (signal && signal.aborted) throw abortError()
    try { fs.rmSync(finalPath, { force: true }) } catch { /* 忽略 */ }
    fs.renameSync(partPath, finalPath)
    const size = fs.statSync(finalPath).size
    return { kind: 'video', file: finalName, size, bytes: body }
  }

  // ---- HLS 下载：主播放列表选最低码率变体（体积最小，离线够用）→ 逐段并发下载 → 重写为本地 deepsync 地址 ----
  // 断点续传：已存在的完整分片 / aux 文件直接跳过复用；分片先写 .tmp 再改名，避免半截文件被误判为完整。
  async function downloadHls(url, headers, outDir, signal, onProgress) {
    const first = await fetchText(url, headers, signal)
    let playlistUrl = first.url
    let text = first.text
    if (!/^#EXTM3U/m.test(text)) throw new Error('不是有效的 m3u8 播放列表')
    if (/#EXT-X-STREAM-INF/i.test(text)) {
      const lines = text.split(/\r?\n/)
      const variants = []
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue
        const bw = Number(/BANDWIDTH=(\d+)/.exec(lines[i])?.[1] || 0)
        let j = i + 1
        while (j < lines.length && (!lines[j].trim() || lines[j].startsWith('#'))) j++
        if (lines[j]) variants.push({ bw, uri: lines[j].trim() })
      }
      if (!variants.length) throw new Error('主播放列表里没有可用的清晰度')
      variants.sort((a, b) => a.bw - b.bw)
      playlistUrl = new URL(variants[0].uri, playlistUrl).href
      text = (await fetchText(playlistUrl, headers, signal)).text
    }
    fs.mkdirSync(outDir, { recursive: true })
    const lines = text.split(/\r?\n/)
    let totalSeg = 0
    for (const l of lines) if (l.trim() && !l.startsWith('#')) totalSeg++
    if (!totalSeg) throw new Error('播放列表里没有分片')
    let doneSeg = 0
    let segIdx = 0
    let aux = 0
    let outBytes = 0
    const outLines = []
    const jobs = []
    const existsNonEmpty = (p) => { try { return fs.statSync(p).size > 0 } catch { return false } }
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) { outLines.push(''); continue }
      if (trimmed.startsWith('#')) {
        if (/^#EXT-X-(KEY|MAP|MEDIA):/i.test(trimmed) && /URI="/.test(trimmed)) {
          let next = trimmed
          const uris = [...trimmed.matchAll(/URI="([^"]+)"/g)].map((m) => m[1])
          for (const u of uris) {
            if (u.startsWith('data:')) continue
            const slug = `aux-${pad(aux++)}${trimmed.startsWith('#EXT-X-MAP') ? '.mp4' : trimmed.startsWith('#EXT-X-MEDIA') ? '.m3u8' : '.key'}`
            const dest = path.join(outDir, slug)
            const abs = new URL(u, playlistUrl).href
            if (existsNonEmpty(dest)) {
              outBytes += fs.statSync(dest).size
            } else {
              const buf = await fetchBuffer(abs, headers, signal)
              if (signal && signal.aborted) throw abortError()
              const tmp = dest + '.tmp'
              fs.writeFileSync(tmp, buf)
              try { fs.rmSync(dest, { force: true }) } catch { /* 忽略 */ }
              fs.renameSync(tmp, dest)
              outBytes += buf.length
            }
            next = next.split(`URI="${u}"`).join(`URI="${mediaUrl(dest)}"`)
          }
          outLines.push(next)
          continue
        }
        outLines.push(trimmed)
        continue
      }
      const idx = outLines.length
      outLines.push(trimmed)
      const segUrl = new URL(trimmed, playlistUrl).href
      const dest = path.join(outDir, `seg-${pad(segIdx++)}${extFromUrl(segUrl, '.ts')}`)
      if (existsNonEmpty(dest)) {
        outLines[idx] = mediaUrl(dest)
        outBytes += fs.statSync(dest).size
        doneSeg++
        onProgress?.(Math.min(0.99, doneSeg / totalSeg), `${doneSeg}/${totalSeg} 个分片`)
        continue
      }
      jobs.push(async () => {
        if (signal && signal.aborted) throw abortError()
        const buf = await fetchBuffer(segUrl, headers, signal)
        if (signal && signal.aborted) throw abortError()
        const tmp = dest + '.tmp'
        fs.writeFileSync(tmp, buf)
        try { fs.rmSync(dest, { force: true }) } catch { /* 忽略 */ }
        fs.renameSync(tmp, dest)
        outBytes += buf.length
        outLines[idx] = mediaUrl(dest)
        doneSeg++
        onProgress?.(Math.min(0.99, doneSeg / totalSeg), `${doneSeg}/${totalSeg} 个分片`)
      })
    }
    let cursor = 0
    const worker = async () => {
      while (cursor < jobs.length) {
        if (signal && signal.aborted) throw abortError()
        const i = cursor++
        await jobs[i]()
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, Math.max(1, jobs.length)) }, worker))
    if (signal && signal.aborted) throw abortError()
    const playlist = outLines.join('\n') + (text.endsWith('\n') ? '\n' : '')
    const outFile = path.join(outDir, 'index.m3u8')
    atomicWrite(outFile, playlist)
    return { kind: 'hls', file: 'index.m3u8', size: outBytes + Buffer.byteLength(playlist) }
  }

  // ---- 漫画：逐页落盘 + pages.json 清单，重试 / 续传跳过已有页 ---------------------------------------------------------------
  async function downloadManga(sourceId, chapter, outDir, signal, onProgress) {
    const srcChapter = chapter.sourceChapter !== undefined ? chapter.sourceChapter : chapter.chapter
    const pages = await ext.pages({ sourceId, chapter: srcChapter })
    const urls = (Array.isArray(pages) ? pages : []).map((p) => (typeof p === 'string' ? p : p && p.url)).filter(Boolean)
    if (!urls.length) throw new Error('这个源没有返回漫画图片')
    fs.mkdirSync(outDir, { recursive: true })
    const manifestFile = path.join(outDir, 'pages.json')
    let manifest = {}
    try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) || {} } catch { manifest = {} }
    const flushManifest = () => { try { atomicWrite(manifestFile, JSON.stringify(manifest)) } catch { /* 忽略 */ } }
    let total = 0
    for (let i = 0; i < urls.length; i++) {
      if (signal && signal.aborted) throw abortError()
      const prevName = manifest[String(i)]
      const prevPath = prevName ? path.join(outDir, prevName) : ''
      if (prevPath && fs.existsSync(prevPath) && fs.statSync(prevPath).size > 0) {
        total += fs.statSync(prevPath).size
        onProgress?.((i + 1) / urls.length, `${i + 1}/${urls.length} 页`)
        continue
      }
      const { url, headers } = realUrl(urls[i], {})
      const res = await fetchRes(url, headers, 60000, signal)
      const ctype = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      const extName = MIME_EXT[ctype] || extFromUrl(url, '.jpg')
      const name = `p-${pad(i)}${extName}`
      let buf
      try { buf = Buffer.from(await res.arrayBuffer()) } catch (e) { if (signal && signal.aborted) throw abortError(); throw e }
      if (signal && signal.aborted) throw abortError()
      const tmp = path.join(outDir, name + '.tmp')
      fs.writeFileSync(tmp, buf)
      const dest = path.join(outDir, name)
      try { fs.rmSync(dest, { force: true }) } catch { /* 忽略 */ }
      fs.renameSync(tmp, dest)
      manifest[String(i)] = name
      flushManifest()
      total += buf.length
      onProgress?.((i + 1) / urls.length, `${i + 1}/${urls.length} 页`)
    }
    const files = urls.map((_, i) => manifest[String(i)]).filter(Boolean)
    if (files.length !== urls.length) throw new Error('漫画图片不完整')
    return { kind: 'manga', pages: files, size: total }
  }

  async function downloadNovel(sourceId, chapter, outDir, signal, onProgress) {
    const srcChapter = chapter.sourceChapter !== undefined ? chapter.sourceChapter : chapter.chapter
    if (signal && signal.aborted) throw abortError()
    const r = await ext.chapterText({ sourceId, chapter: srcChapter })
    if (signal && signal.aborted) throw abortError()
    const html = (r && r.html) || ''
    if (!String(html).trim()) throw new Error('这个源没有返回正文内容')
    fs.mkdirSync(outDir, { recursive: true })
    const file = 'chapter.html'
    atomicWrite(path.join(outDir, file), String(html))
    onProgress?.(0.99, '已保存正文')
    return { kind: 'novel', htmlFile: file, size: Buffer.byteLength(String(html)) }
  }

  async function downloadOne(mode, sourceId, chapter, outDir, { signal, onProgress, preferred } = {}) {
    if (mode === 'anime') {
      const srcChapter = chapter.sourceChapter !== undefined ? chapter.sourceChapter : chapter.chapter
      const videos = await ext.videos({ sourceId, episode: srcChapter })
      const usable = (Array.isArray(videos) ? videos : []).filter((v) => v && v.url)
      if (!usable.length) throw new Error('这个源没有返回可播放的地址')
      const pick = chooseVideo(usable, preferred)
      const v = pick.v
      const { url, headers } = realUrl(v.url, v.headers || {})
      const isHls = /\.m3u8(\?|#|$)/i.test(url) || v.hls || v.type === 'hls'
      const res = isHls
        ? await downloadHls(url, headers, outDir, signal, onProgress)
        : await downloadDirect(url, headers, outDir, signal, onProgress)
      const same = !preferred || pick.label.toLowerCase() === String(preferred).trim().toLowerCase()
      return { ...res, quality: pick.label, requestedQuality: preferred || '', fallback: !same }
    }
    if (mode === 'manga') return downloadManga(sourceId, chapter, outDir, signal, onProgress)
    if (mode === 'novel') return downloadNovel(sourceId, chapter, outDir, signal, onProgress)
    throw new Error('未知的下载类型')
  }

  // ---- 任务执行 / 队列 / 重试 ---------------------------------------------------------------------------------------------
  function emitProgress(c, w, extra = {}) {
    emitThrottled({ type: 'progress', id: w.id, index: c.index, state: c.state, progress: c.progress || 0, error: c.error || '', ...extra })
  }
  function resetBatchIfIdle() {
    if (!batch.active) { batch.active = true; batch.done = 0; batch.failed = 0 }
  }
  function hasOutstanding() {
    for (const w of Object.values(works)) {
      for (const c of Object.values(w.chapters || {})) {
        if (c.state === 'pending' || c.state === 'downloading' || c.state === 'paused') return true
      }
    }
    return false
  }
  function maybeFinishBatch() {
    if (!batch.active || closed) return
    if (hasOutstanding() || running.size || queue.length) return
    const done = batch.done
    const failed = batch.failed
    batch.active = false
    batch.done = 0
    batch.failed = 0
    if (done + failed <= 0) return
    emit({ type: 'batch-done', done, failed })
    if (!notifyEnabled()) return
    try {
      const body = failed ? `${done} 项已完成，${failed} 项失败` : `${done} 项已下载完成`
      Promise.resolve(notify({ title: '离线下载完成', body, route: '#/downloads', force: true, tag: 'omnibus-download' })).catch(() => {})
    } catch { /* 通知失败不影响任务 */ }
  }
  function scheduleRetryWake() {
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
    if (closed) return
    const t = now()
    let min = Infinity
    for (const it of queue) {
      const w = works[it.id]
      const c = w && w.chapters[it.index]
      if (!c || c.state !== 'pending') continue
      const at = Number(c.retryAt) || 0
      if (at > t) min = Math.min(min, at)
    }
    if (!Number.isFinite(min)) return
    retryTimer = setTimeout(() => { retryTimer = null; pump() }, Math.max(10, min - t + 5))
    retryTimer.unref?.()
  }

  async function runTask(item, entry) {
    const { id, index } = item
    const w = works[id]
    const c = w && w.chapters[index]
    if (!c) return
    const signal = entry.controller.signal
    const dir = chDirOf(id, index)
    let counted = false
    try {
      c.state = 'downloading'
      c.error = ''
      c.retryAt = 0
      c.progress = clamp(Number(c.progress) || 0, 0, 0.99)
      w.updatedAt = now()
      emit({ type: 'progress', id, index, state: 'downloading', progress: c.progress, quality: c.quality || '', requestedQuality: c.requestedQuality || '', attempt: c.attempt || 0 })
      fs.mkdirSync(dir, { recursive: true })
      let lastT = 0
      const onProgress = (p, note) => {
        if (closed || entry.controller.signal.aborted) return
        c.progress = clamp(Number(p) || 0, 0, 1)
        w.updatedAt = now()
        const t = now()
        if (t - lastT < 250) return
        lastT = t
        emitThrottled({ type: 'progress', id, index, state: 'downloading', progress: c.progress, note: note || '', quality: c.quality || '', requestedQuality: c.requestedQuality || '', attempt: c.attempt || 0 }, 250)
      }
      const sourceId = c.sourceId || w.sourceId
      const preferred = c.requestedQuality || w.qualityPref || ''
      const res = await downloadOne(w.mode, sourceId, c, dir, { signal, onProgress, preferred })
      if (closed) throw abortError()
      if (entry.controller.signal.aborted || w.chapters[index] !== c) throw abortError()
      Object.assign(c, res, { state: 'done', progress: 1, error: '', lastError: '', retryAt: 0, attempt: 0, doneAt: now() })
      if (!c.requestedQuality) c.requestedQuality = preferred
      delete c.sourceChapter
      w.updatedAt = now()
      batch.done++
      counted = true
      persist()
      emit({ type: 'progress', id, index, state: 'done', progress: 1, size: c.size || 0, quality: c.quality || '', requestedQuality: c.requestedQuality || '', fallback: !!c.fallback })
    } catch (e) {
      if (closed) {
        // 关闭时只有仍在下载中的任务回到待续传；手动暂停 / 已删除的保持原状态
        if (w.chapters[index] === c && c.state === 'downloading') c.state = 'pending'
        try { persist() } catch { /* 忽略 */ }
        return
      }
      if (!w || w.chapters[index] !== c) return // 已被取消 / 删除
      if (c.state === 'paused' || entry.controller.signal.aborted) return
      const msg = String(entry.controller.signal.aborted ? '已取消' : ((e && e.message) || e))
      if ((c.attempt || 0) < AUTO_RETRY_MAX) {
        c.attempt = (c.attempt || 0) + 1
        c.lastError = msg
        c.error = ''
        c.state = 'pending'
        c.retryAt = now() + 1000 * c.attempt
        w.updatedAt = now()
        queue.push({ id, index, order: Number(c.at) || w.createdAt || 0 })
        persist()
        emit({ type: 'progress', id, index, state: 'pending', progress: c.progress || 0, note: `失败，${c.attempt}/${AUTO_RETRY_MAX} 秒后自动重试（${Math.round((c.retryAt - now()) / 1000)}）`, retry: c.attempt, error: msg })
      } else {
        c.state = 'error'
        c.error = msg
        c.lastError = msg
        c.retryAt = 0
        c.progress = 0
        c.attempt = 0
        w.updatedAt = now()
        batch.failed++
        counted = true
        persist()
        emit({ type: 'progress', id, index, state: 'error', progress: 0, error: msg })
      }
    } finally {
      if (entry.cancelDelete && entry.cleanupDir) {
        try { fs.rmSync(entry.cleanupDir, { recursive: true, force: true }) } catch { /* 忽略 */ }
        rmdirQuiet(path.dirname(entry.cleanupDir))
      }
      // 队列项如果还在（暂停 / 取消 / 删除），由 pause/cancel 负责移出；retry 由 catch 重新入队
      const k = keyOf(id, index)
      if (running.get(k) === entry) running.delete(k)
      if (!closed) {
        // 重新入队 / 清理期间期间移除已失效队列项
        queue = queue.filter((x) => {
          const ww = works[x.id]
          const cc = ww && ww.chapters[x.index]
          return !!(cc && cc.state === 'pending')
        })
        if (!entry.controller.signal.aborted || (c && c.state === 'done') || (c && c.state === 'error')) { /* no-op */ }
      }
      maybeFinishBatch()
      if (!closed) pump()
      void counted
    }
  }

  function pump() {
    if (closed) return
    const limit = concurrency()
    // 丢弃失效队列项
    queue = queue.filter((x) => {
      const w = works[x.id]
      const c = w && w.chapters[x.index]
      return !!(c && c.state === 'pending')
    })
    while (running.size < limit) {
      const t = now()
      let idx = -1
      for (let i = 0; i < queue.length; i++) {
        const it = queue[i]
        const w = works[it.id]
        const c = w && w.chapters[it.index]
        if (!c || c.state !== 'pending') continue
        if ((Number(c.retryAt) || 0) > t) continue
        idx = i
        break
      }
      if (idx < 0) break
      const item = queue.splice(idx, 1)[0]
      const w = works[item.id]
      const c = w && w.chapters[item.index]
      if (!w || !c) continue
      c.state = 'downloading'
      const controller = new AbortController()
      const entry = { controller, promise: null, cancelDelete: false, cleanupDir: '' }
      running.set(keyOf(item.id, item.index), entry)
      entry.promise = runTask(item, entry).catch(() => {})
    }
    scheduleRetryWake()
  }

  function enqueuePending(w, c) {
    c.state = 'pending'
    c.retryAt = 0
    c.error = ''
    if (!queue.some((x) => x.id === w.id && x.index === c.index)) queue.push({ id: w.id, index: c.index, order: Number(c.at) || w.createdAt || 0 })
  }

  function addChapters(w, chapters, qualityPref) {
    let added = 0
    const pref = String(qualityPref || '')
    ;(chapters || []).forEach((ch, pos) => {
      if (!ch || typeof ch !== 'object') return
      const rawIdx = ch.index !== undefined && ch.index !== null ? Number(ch.index) : pos
      const index = Math.max(0, Math.floor(rawIdx))
      if (!Number.isFinite(index)) return
      const sourceChapter = ch.chapter !== undefined ? ch.chapter : (ch.sourceChapter !== undefined ? ch.sourceChapter : ch)
      const cur = w.chapters[index]
      if (cur && cur.state === 'done') return
      if (cur && (cur.state === 'downloading' || cur.state === 'pending')) return
      if (cur && cur.state === 'paused') {
        // 再次加入时直接恢复暂停的任务
        cur.name = ch.name || cur.name
        cur.sourceChapter = sourceChapter
        cur.attempt = 0
        enqueuePending(w, cur)
        added++
        return
      }
      // error 或全新章节：重新排队并清空重试计数
      w.chapters[index] = {
        index, name: ch.name || `第 ${index + 1} 项`, sourceId: w.sourceId || '',
        sourceChapter,
        state: 'pending', progress: 0, error: '', lastError: '', attempt: 0, retryAt: 0,
        quality: '', requestedQuality: pref, fallback: false, at: now(),
      }
      queue.push({ id: w.id, index, order: w.createdAt || now() })
      added++
    })
    return added
  }

  function ensureWork({ mode, workKey, title, cover, sourceId, sourceName, sourceMediaId }) {
    const id = idFor(workKey, sourceId)
    let w = works[id]
    if (!w) {
      const tTitle = String(title || '未命名')
      w = works[id] = {
        id, mode, workKey: String(workKey), title: tTitle, cover: cover || '',
        sourceId: sourceId || '', sourceName: sourceName || '', sourceMediaId: sourceMediaId || '',
        dir: allocWorkDir(sourceName || sourceId || '', tTitle, id),
        createdAt: now(), updatedAt: now(), autoDownload: false, autoKnown: 0, qualityPref: '', chapters: {},
      }
    } else {
      if (title) w.title = String(title)
      if (cover) w.cover = cover
      if (sourceId) w.sourceId = sourceId
      if (sourceName) w.sourceName = sourceName
      if (sourceMediaId) w.sourceMediaId = sourceMediaId
    }
    return w
  }

  function start({ mode, workKey, title, cover, sourceId, sourceName, sourceMediaId, chapters = [], qualityPref = '', auto = false } = {}) {
    if (!['anime', 'manga', 'novel'].includes(mode)) throw new Error('未知的下载类型')
    if (!workKey || !title) throw new Error('缺少作品信息')
    if (!Array.isArray(chapters) || !chapters.length) throw new Error('没有要下载的章节')
    const w = ensureWork({ mode, workKey, title, cover, sourceId, sourceName, sourceMediaId })
    const id = w.id
    if (qualityPref) w.qualityPref = String(qualityPref)
    const pref = qualityPref || w.qualityPref || ''
    if (!auto) resetBatchIfIdle()
    else if (!batch.active) resetBatchIfIdle()
    const added = addChapters(w, chapters, pref)
    w.updatedAt = now()
    persist()
    if (added) emit({ type: 'queued', id, count: added, autoDownload: !!auto })
    pump()
    return summary(w)
  }

  function autoEnqueue({ workKey, chapters = [], knownCount, detail = {} } = {}) {
    const sid = detail && detail.sourceId ? String(detail.sourceId) : ''
    let w = sid ? (works[idFor(workKey, sid)] || null) : null
    if (!w) w = Object.values(works).find((x) => x.workKey === workKey && x.autoDownload === true) || null
    if (!w || !w.autoDownload) return 0
    if (!w.sourceId && sid) w.sourceId = sid
    if (detail.title) w.title = String(detail.title)
    if (detail.cover) w.cover = detail.cover
    if (Array.isArray(chapters) && chapters.length) {
      if (!batch.active) resetBatchIfIdle()
      const added = addChapters(w, chapters, w.qualityPref || '')
      if (knownCount != null) w.autoKnown = Math.max(0, Math.floor(Number(knownCount) || 0))
      w.updatedAt = now()
      persist()
      if (added) {
        emit({ type: 'queued', id: w.id, count: added, autoDownload: true })
        pump()
      }
      return added
    }
    if (knownCount != null) {
      w.autoKnown = Math.max(0, Math.floor(Number(knownCount) || 0))
      persist()
    }
    return 0
  }

  function autoSet({ workKey, mode, title, cover, sourceId, sourceName, sourceMediaId, enabled, knownCount } = {}) {
    if (!workKey) throw new Error('缺少作品信息')
    const sid = sourceId ? String(sourceId) : ''
    let w = works[idFor(workKey, sid)]
    if (!w && !sid) w = Object.values(works).find((x) => x.workKey === workKey) || null
    if (!w) {
      if (!['anime', 'manga', 'novel'].includes(mode)) throw new Error('未知的下载类型')
      w = ensureWork({ mode, workKey, title, cover, sourceId: sid, sourceName, sourceMediaId })
    } else {
      if (title) w.title = String(title)
      if (cover) w.cover = cover
      if (sid) w.sourceId = sid
      if (sourceName) w.sourceName = sourceName
      if (sourceMediaId) w.sourceMediaId = sourceMediaId
    }
    w.autoDownload = enabled === true
    if (enabled === true) {
      if (knownCount != null) w.autoKnown = Math.max(0, Math.floor(Number(knownCount) || 0))
      else if (!w.autoKnown) w.autoKnown = Object.keys(w.chapters || {}).length
    }
    w.updatedAt = now()
    persist()
    emit({ type: 'auto', id: w.id, enabled: w.autoDownload })
    return summary(w)
  }

  function setAutoKnown(workKeyOrId, count) {
    const targets = works[workKeyOrId]
      ? [works[workKeyOrId]]
      : Object.values(works).filter((w) => w.workKey === workKeyOrId && w.autoDownload === true)
    if (!targets.length) return false
    for (const w of targets) w.autoKnown = Math.max(0, Math.floor(Number(count) || 0))
    persist()
    return true
  }

  function autoWorks() {
    return Object.values(works).filter((w) => w.autoDownload === true && w.workKey).map((w) => ({
      id: w.id, workKey: w.workKey, mode: w.mode, title: w.title, cover: w.cover || '',
      sourceId: w.sourceId || '', sourceName: w.sourceName || '', sourceMediaId: w.sourceMediaId || '',
      autoDownload: true, autoKnown: Number(w.autoKnown) || 0, qualityPref: w.qualityPref || '', updatedAt: w.updatedAt || 0,
    }))
  }

// 第十二轮：一部作品可能有多个来源的下载记录 —— 按最近下载完成时间倒序返回（只算已有完成章节的记录）
  function worksByKey(workKey) {
    return Object.values(works)
      .filter((w) => w.workKey === workKey && Object.values(w.chapters || {}).some((c) => c.state === 'done'))
      .map(summary)
      .sort((a, b) => (b.lastDoneAt || 0) - (a.lastDoneAt || 0) || (b.updatedAt || 0) - (a.updatedAt || 0))
  }

  // sourceId 传入时只找该来源的记录（下载弹窗按当前选中的源展示已下载章节）；不传则返回最近更新的那条
  function workByKey(workKey, sourceId) {
    const all = Object.values(works).filter((w) => w.workKey === workKey)
    if (sourceId) {
      const hit = all.find((w) => String(w.sourceId || '') === String(sourceId))
      return hit ? summary(hit) : null
    }
    if (!all.length) return null
    all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    return summary(all[0])
  }

  function get(id) {
    const w = works[id]
    return w ? summary(w) : null
  }

  // ---- 任务控制 -----------------------------------------------------------------------------------------------------------
  function pause(id, index) {
    const w = works[id]
    const c = w && w.chapters[index]
    if (!c) return false
    if (c.state === 'pending') {
      queue = queue.filter((x) => !(x.id === id && x.index === index))
      c.state = 'paused'
      c.retryAt = 0
      w.updatedAt = now()
      persist()
      emit({ type: 'progress', id, index, state: 'paused', progress: c.progress || 0 })
      maybeFinishBatch()
      return true
    }
    if (c.state === 'downloading') {
      c.state = 'paused'
      c.retryAt = 0
      w.updatedAt = now()
      persist()
      emit({ type: 'progress', id, index, state: 'paused', progress: c.progress || 0, quality: c.quality || '', requestedQuality: c.requestedQuality || '' })
      const entry = running.get(keyOf(id, index))
      if (entry) entry.controller.abort()
      return true
    }
    return false
  }
  function resume(id, index) {
    const w = works[id]
    const c = w && w.chapters[index]
    if (!c || c.state !== 'paused') return false
    resetBatchIfIdle()
    c.retryAt = 0
    c.attempt = 0
    enqueuePending(w, c)
    w.updatedAt = now()
    persist()
    emit({ type: 'progress', id, index, state: 'pending', progress: c.progress || 0 })
    pump()
    return true
  }
  function retry(id, index) {
    const w = works[id]
    const c = w && w.chapters[index]
    if (!c || c.state !== 'error') return false
    resetBatchIfIdle()
    c.state = 'pending'
    c.attempt = 0
    c.retryAt = 0
    c.error = ''
    c.lastError = ''
    c.progress = 0
    enqueuePending(w, c)
    w.updatedAt = now()
    persist()
    emit({ type: 'progress', id, index, state: 'pending', progress: 0 })
    pump()
    return true
  }
  function pauseAll() {
    let n = 0
    for (const w of Object.values(works)) {
      for (const c of Object.values(w.chapters || {})) {
        if (c.state === 'downloading' || c.state === 'pending') {
          c.state = 'paused'
          c.retryAt = 0
          w.updatedAt = now()
          n++
          emit({ type: 'progress', id: w.id, index: c.index, state: 'paused', progress: c.progress || 0 })
          const entry = running.get(keyOf(w.id, c.index))
          if (entry) entry.controller.abort()
        }
      }
    }
    queue = []
    if (n) { persist(); emit({ type: 'paused-all', count: n }) }
    return n
  }
  function resumeAll() {
    let n = 0
    let started = false
    for (const w of Object.values(works)) {
      for (const c of Object.values(w.chapters || {})) {
        if (c.state !== 'paused') continue
        if (!started) { resetBatchIfIdle(); started = true }
        c.retryAt = 0
        c.attempt = 0
        enqueuePending(w, c)
        w.updatedAt = now()
        n++
      }
    }
    if (n) {
      persist()
      emit({ type: 'resumed-all', count: n })
      pump()
    }
    return n
  }
  function retryAllFailed() {
    let n = 0
    let started = false
    for (const w of Object.values(works)) {
      for (const c of Object.values(w.chapters || {})) {
        if (c.state !== 'error') continue
        if (!started) { resetBatchIfIdle(); started = true }
        c.state = 'pending'
        c.attempt = 0
        c.retryAt = 0
        c.error = ''
        c.lastError = ''
        c.progress = 0
        enqueuePending(w, c)
        w.updatedAt = now()
        n++
      }
    }
    if (n) {
      persist()
      emit({ type: 'retry-all', count: n })
      pump()
    }
    return n
  }

  function dropChapter(id, index, { removeEmpty = true } = {}) {
    const w = works[id]
    const c = w && w.chapters[index]
    if (!c) return false
    queue = queue.filter((x) => !(x.id === id && x.index === index))
    const k = keyOf(id, index)
    const entry = running.get(k)
    const dir = chDirOf(id, index)
    const wDir = workDir(id) // 删除记录前先拿到真实作品目录（<源名>\<作品名>），否则会退回旧的 root\<id>
    delete w.chapters[index]
    w.updatedAt = now()
    const removeWork = removeEmpty && Object.keys(w.chapters).length === 0 && !w.autoDownload
    if (removeWork) delete works[id]
    if (entry) {
      entry.cancelDelete = true
      // 最后一个章节被取消 / 删除时连同作品目录一起清掉
      entry.cleanupDir = removeWork ? wDir : dir
      entry.controller.abort()
    } else if (removeWork) {
      removeWorkDir(wDir)
    } else {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 忽略 */ }
    }
    persist()
    emit({ type: 'removed', id, index })
    if (!works[id]) emit({ type: 'removed', id })
    maybeFinishBatch()
    return true
  }

  function cancel(id, index) {
    return dropChapter(id, Number(index))
  }

  function remove({ id, index } = {}) {
    if (!works[id]) return false
    if (index !== undefined && index !== null) {
      return dropChapter(id, Number(index))
    }
    const w = works[id]
    const dir = workDir(id)
    let hasRunning = false
    for (const [k, entry] of [...running.entries()]) {
      if (!k.startsWith(id + ':')) continue
      hasRunning = true
      entry.cancelDelete = true
      entry.cleanupDir = dir
      entry.controller.abort()
    }
    queue = queue.filter((x) => x.id !== id)
    delete works[id]
    if (!hasRunning) {
      removeWorkDir(dir)
    }
    persist()
    emit({ type: 'removed', id })
    maybeFinishBatch()
    return true
  }

  // 批量操作：items = [{ id, index? }]；action = pause | resume | retry | cancel | remove
  function batchOps({ action, items = [] } = {}) {
    let done = 0
    for (const it of Array.isArray(items) ? items : []) {
      if (!it || !it.id) continue
      const hasIdx = it.index !== undefined && it.index !== null
      try {
        if (action === 'pause') { if (hasIdx) done += pause(it.id, Number(it.index)) ? 1 : 0 }
        else if (action === 'resume') { if (hasIdx) done += resume(it.id, Number(it.index)) ? 1 : 0 }
        else if (action === 'retry') { if (hasIdx) done += retry(it.id, Number(it.index)) ? 1 : 0 }
        else if (action === 'cancel') { if (hasIdx) done += cancel(it.id, Number(it.index)) ? 1 : 0 }
        else if (action === 'remove') {
          if (hasIdx) done += dropChapter(it.id, Number(it.index)) ? 1 : 0
          else done += remove({ id: it.id }) ? 1 : 0
        }
      } catch { /* 单条失败不阻断批量 */ }
    }
    return { action, done }
  }

  async function clear() {
    const entries = [...running.values()]
    for (const entry of entries) { entry.cancelDelete = true; entry.cleanupDir = ''; entry.controller.abort() }
    queue = []
    if (entries.length) await Promise.allSettled(entries.map((e) => e.promise))
    // 「清空全部下载」保留各作品「自动下载新集」开关（空壳不显示在列表里），其余全部删除
    const shells = {}
    for (const w of Object.values(works)) {
      if (w.autoDownload === true) shells[w.id] = { ...w, chapters: {}, updatedAt: now() }
    }
    works = shells
    try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* 忽略 */ }
    try { fs.mkdirSync(root, { recursive: true }) } catch { /* 忽略 */ }
    persist()
    batch.active = false
    emit({ type: 'cleared' })
    return true
  }

  // ---- 存储目录切换 + 迁移 -------------------------------------------------------------------------------------------------
  const moveEntry = (from, to) => {
    try {
      fs.renameSync(from, to)
    } catch {
      fs.cpSync(from, to, { recursive: true, force: true })
      fs.rmSync(from, { recursive: true, force: true })
    }
  }
  async function changeDir(baseDir) {
    const raw = String(baseDir || '').trim()
    if (!raw) throw new Error('没有选择目录')
    if (!fs.existsSync(raw)) throw new Error('所选目录不存在')
    if (!fs.statSync(raw).isDirectory()) throw new Error('所选路径不是文件夹')
    const selectedName = path.basename(raw).toLowerCase() === CUSTOM_DIR_NAME.toLowerCase()
    const newRoot = selectedName ? raw : path.join(raw, CUSTOM_DIR_NAME)
    const prevRoot = root
    if (path.resolve(newRoot) === path.resolve(prevRoot)) return list()
    // 先做路径 / 可写校验，避免为无效目标暂停正在进行的任务
    if (path.resolve(newRoot).startsWith(path.resolve(prevRoot) + path.sep)) throw new Error('不能选择当前下载目录的子目录')
    fs.mkdirSync(newRoot, { recursive: true })
    const checkWritable = path.join(newRoot, `.write-test-${process.pid}-${Date.now()}`)
    try {
      fs.writeFileSync(checkWritable, 'ok')
      fs.rmSync(checkWritable, { force: true })
    } catch {
      throw new Error('所选目录不可写')
    }
    // 切换前捕获活动任务，迁移期间自动暂停，成功后恢复；失败回滚
    const prevSettings = settingsDownloads()
    const toResume = []
    for (const w of Object.values(works)) {
      for (const c of Object.values(w.chapters || {})) {
        if (c.state === 'downloading' || c.state === 'pending') toResume.push({ id: w.id, index: c.index })
      }
    }
    pauseAll()
    const entries = [...running.values()]
    // 等待暂停中的任务落盘关闭文件句柄
    await Promise.allSettled(entries.map((e) => e.promise))
    // 目标目录已有索引 / 同名作品目录先留备份，失败时原样还回，不丢用户原有下载
    let targetIndexRaw = null
    try { targetIndexRaw = fs.readFileSync(indexFileOf(newRoot), 'utf8') } catch { targetIndexRaw = null }
    let incoming = {}
    try { incoming = targetIndexRaw ? normalizeLoaded(JSON.parse(targetIndexRaw)) : {} } catch { incoming = {} }
    const moved = []
    const backups = []
    const prevWorks = works
    try {
      for (const id of Object.keys(works)) {
        const rel = path.normalize(works[id].dir || id)
        const from = path.join(prevRoot, rel)
        if (!fs.existsSync(from)) continue
        const to = path.join(newRoot, rel)
        try { fs.mkdirSync(path.dirname(to), { recursive: true }) } catch { /* 忽略 */ }
        let backup = ''
        if (fs.existsSync(to)) {
          backup = `${to}.omnibus-bak-${process.pid}-${Date.now()}`
          moveEntry(to, backup)
          backups.push({ to, backup })
        }
        try {
          moveEntry(from, to)
        } catch (e) {
          if (backup) { try { moveEntry(backup, to) } catch { /* 忽略 */ } }
          throw e
        }
        moved.push({ from, to, backup })
      }
      // 合并目标目录已有作品（同 id 以本次迁移为准）；目标里其它作品若与迁入作品重名目录，自动让位加 (2)
      const merged = { ...incoming }
      for (const [id, w] of Object.entries(works)) merged[id] = w
      const seenDirs = new Set(Object.values(works).map((w) => String((w && w.dir) || '').toLowerCase()).filter(Boolean))
      for (const w of Object.values(merged)) {
        if (works[w.id] || !w.dir) continue
        const d0 = String(w.dir)
        if (!seenDirs.has(d0.toLowerCase())) { seenDirs.add(d0.toLowerCase()); continue }
        const parts = d0.split(/[\\/]+/).filter(Boolean)
        const title = parts.pop() || '未命名'
        const src = parts.join(path.sep)
        let n = 2
        let cand = path.join(src, `${title} (${n})`)
        while (seenDirs.has(cand.toLowerCase())) { n++; cand = path.join(src, `${title} (${n})`) }
        const oldAbs = path.join(newRoot, d0)
        const newAbs = path.join(newRoot, cand)
        try {
          if (fs.existsSync(oldAbs) && !fs.existsSync(newAbs)) { fs.mkdirSync(path.dirname(newAbs), { recursive: true }); moveEntry(oldAbs, newAbs) }
        } catch { continue }
        w.dir = cand
        seenDirs.add(cand.toLowerCase())
      }
      // 新索引落盘 + 配置切换成功后才删除旧索引；任何一步失败都能完整回滚
      atomicWrite(indexFileOf(newRoot), JSON.stringify({ version: 2, updatedAt: now(), works: merged }))
      patchStore({ downloads: { ...prevSettings, dir: newRoot } })
      root = newRoot
      works = merged
      try { fs.rmSync(indexFileOf(prevRoot), { force: true }) } catch { /* 忽略 */ }
      for (const m of moved) rmdirQuiet(path.dirname(m.from))
      try { fs.rmdirSync(prevRoot) } catch { /* 旧目录非空就保留，避免误删其它文件 */ }
      persist()
      for (const b of backups) {
        try { fs.rmSync(b.backup, { recursive: true, force: true }) } catch { /* 忽略 */ }
      }
    } catch (e) {
      // 回滚：恢复目标目录备份、搬回已移动目录、还原目标索引与设置
      for (const m of moved.reverse()) {
        if (fs.existsSync(m.from)) { try { fs.rmSync(m.from, { recursive: true, force: true }) } catch { /* 忽略 */ } }
        try { if (fs.existsSync(m.to)) moveEntry(m.to, m.from) } catch { /* 尽力回滚 */ }
        rmdirQuiet(path.dirname(m.to))
      }
      for (const b of backups.reverse()) {
        try {
          if (fs.existsSync(b.backup)) {
            if (fs.existsSync(b.to)) fs.rmSync(b.to, { recursive: true, force: true })
            moveEntry(b.backup, b.to)
          }
        } catch { /* 尽力回滚 */ }
      }
      try {
        if (targetIndexRaw != null) fs.writeFileSync(indexFileOf(newRoot), targetIndexRaw)
        else fs.rmSync(indexFileOf(newRoot), { force: true })
      } catch { /* 忽略 */ }
      works = prevWorks
      root = prevRoot
      patchStore({ downloads: { ...prevSettings } })
      persist()
      throw e
    }
    // 恢复迁移前活动 / 排队中的任务
    for (const it of toResume) {
      const w = works[it.id]
      const c = w && w.chapters[it.index]
      if (!c || c.state !== 'paused') continue
      resetBatchIfIdle()
      c.retryAt = 0
      c.attempt = 0
      enqueuePending(w, c)
    }
    persist()
    emit({ type: 'moved', root, migrated: toResume.length })
    pump()
    return list()
  }

  function setConcurrency(value) {
    const n = clamp(Math.floor(Number(value) || 2), 1, 4)
    patchStore({ downloads: { ...settingsDownloads(), concurrency: n } })
    emit({ type: 'config', concurrency: n })
    pump()
    return n
  }

  // ---- 离线播放 / 阅读 ----------------------------------------------------------------------------------------------------
  function detail(id) {
    const w = works[id]
    if (!w) throw new Error('这个离线下载不存在')
    const done = Object.values(w.chapters).filter((c) => c.state === 'done').sort((a, b) => a.index - b.index)
    return {
      provider: 'offline', id, mode: w.mode, title: w.title, cover: w.cover || '',
      workKey: w.workKey || '', sourceId: w.sourceId || '', sourceName: w.sourceName || '',
      lastDoneAt: lastDoneAtOf(w),
      total: done.length,
      chapters: done.map((c) => ({ index: c.index, sourceIndex: c.index, name: c.name || `第 ${c.index + 1} 项`, number: c.index + 1, quality: c.quality || '' })),
    }
  }

  function stream({ id, index }) {
    const w = works[id]
    if (!w) throw new Error('这个离线下载不存在')
    const c = w.chapters[Number(index)]
    if (!c || c.state !== 'done') throw new Error('这一项还没有下载完成')
    if (c.kind === 'hls') {
      const file = path.join(chDirOf(id, c.index), c.file || 'index.m3u8')
      if (!fs.existsSync(file)) throw new Error('离线播放列表文件丢失')
      return { url: mediaUrl(file), hls: true, subtitles: [] }
    }
    if (c.kind === 'video') {
      const file = path.join(chDirOf(id, c.index), c.file)
      if (!fs.existsSync(file)) throw new Error('离线视频文件丢失')
      return { url: mediaUrl(file), hls: false, subtitles: [] }
    }
    throw new Error('这一项不是视频')
  }

  function pages({ id, index }) {
    const w = works[id]
    if (!w) throw new Error('这个离线下载不存在')
    const c = w.chapters[Number(index)]
    if (!c || c.state !== 'done' || c.kind !== 'manga') throw new Error('这一话还没有缓存完成')
    return (c.pages || []).map((p) => mediaUrl(path.join(chDirOf(id, c.index), p)))
  }

  function chapterText({ id, index }) {
    const w = works[id]
    if (!w) throw new Error('这个离线下载不存在')
    const c = w.chapters[Number(index)]
    if (!c || c.state !== 'done' || c.kind !== 'novel') throw new Error('这一章还没有缓存完成')
    return { html: fs.readFileSync(path.join(chDirOf(id, c.index), c.htmlFile || 'chapter.html'), 'utf8') }
  }

  function shutdown() {
    closed = true
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
    for (const [k, entry] of running.entries()) {
      const [id, idxStr] = k.split(':')
      const w = works[id]
      const c = w && w.chapters[Number(idxStr)]
      if (c && (c.state === 'downloading' || c.state === 'pending')) { c.state = 'pending'; c.retryAt = 0 }
      entry.controller.abort()
    }
    queue = []
    try { persist() } catch { /* 忽略 */ }
  }

  if (autoStart && queue.length) {
    const t = setTimeout(() => { if (!closed) pump() }, 0)
    t.unref?.()
  }

  return {
    start, autoEnqueue, autoSet, setAutoKnown, autoWorks, workByKey, worksByKey,
    get, list, detail, stream, pages, chapterText,
    pause, resume, retry, pauseAll, resumeAll, retryAllFailed, cancel, remove, clear, batch: batchOps,
    changeDir, setConcurrency, shutdown, idFor,
    get root() { return root },
    get works() { return works },
    get queue() { return queue },
    get concurrency() { return concurrency() },
  }
}

module.exports = { createDownloads, videoLabel, videoRank, chooseVideo, CUSTOM_DIR_NAME, AUTO_RETRY_MAX, safePathSeg }
