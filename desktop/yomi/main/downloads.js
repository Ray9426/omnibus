'use strict'
// 离线下载 / 缓存（阶段 5）：动画（直链 / HLS 分片）、漫画（逐页图片）、小说（章节正文）下载到 userData/downloads，
// 下载完成后通过 deepsync://media 本地协议离线播放 / 阅读，不再访问外网。
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { unb64 } = require('./serve')

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const BLOCKED = /^(host|content-length|connection|transfer-encoding|accept-encoding)$/i
const MIME_EXT = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/bmp': '.bmp' }

const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'file'
const pad = (n, w = 4) => String(n).padStart(w, '0')
const cleanHeaders = (h) => {
  const out = { 'User-Agent': UA, Accept: '*/*' }
  for (const [k, v] of Object.entries(h || {})) if (typeof v === 'string' && !/[\r\n]/.test(k + v) && !BLOCKED.test(k)) out[k] = v
  return out
}

// 扩展给的图片地址可能是 deepsync://proxy/?u=...&h=...，把真实地址与请求头还原出来。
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

function createDownloads({ store, ext, fetchImpl = globalThis.fetch, mediaUrl, push = () => {} }) {
  const root = path.join(store.dir, 'downloads')
  const indexFile = path.join(root, 'index.json')
  let works = {}
  try {
    const saved = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
    works = saved && saved.works && typeof saved.works === 'object' ? saved.works : {}
  } catch { /* 首次使用 */ }

  let queue = []
  let pumping = false
  let closed = false
  const lastPush = new Map()

  const idFor = (workKey) => 'd' + crypto.createHash('sha1').update(String(workKey)).digest('hex').slice(0, 10)
  const workDir = (id) => path.join(root, id)
  const absOf = (id, rel) => path.join(workDir(id), rel)
  const persist = () => {
    try {
      fs.mkdirSync(root, { recursive: true })
      const tmp = indexFile + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: Date.now(), works }))
      fs.renameSync(tmp, indexFile)
    } catch { /* 忽略磁盘写入失败，状态仍在内存 */ }
  }
  const emit = (ev) => { try { push('ds:download', ev) } catch { /* 忽略 */ } }
  const emitThrottled = (ev, ms = 400) => {
    const k = `${ev.id}:${ev.index}`
    const now = Date.now()
    if (now - (lastPush.get(k) || 0) < ms && ev.type === 'progress') return
    lastPush.set(k, now)
    emit(ev)
  }

  // 离线播放列表里的 URI 统一指到当前数据目录：便携版整文件夹搬走后（盘符/路径变了），启动时自愈。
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
        const dir = absOf(w.id, `ch-${c.index}`)
        repairPlaylistFile(path.join(dir, c.file || 'index.m3u8'), dir)
      }
    }
  }
  repairPlaylists()

  function summary(w) {
    const chapters = Object.values(w.chapters || {}).sort((a, b) => a.index - b.index)
    const done = chapters.filter((c) => c.state === 'done')
    const active = chapters.filter((c) => c.state === 'pending' || c.state === 'downloading')
    return {
      id: w.id, mode: w.mode, workKey: w.workKey, title: w.title, cover: w.cover || '',
      sourceId: w.sourceId || '', sourceName: w.sourceName || '',
      createdAt: w.createdAt || 0, updatedAt: w.updatedAt || 0,
      total: chapters.length, done: done.length, active: active.length,
      error: chapters.filter((c) => c.state === 'error').length,
      size: done.reduce((n, c) => n + (c.size || 0), 0),
      chapters: chapters.map((c) => ({ index: c.index, name: c.name || `第 ${c.index + 1} 项`, state: c.state, progress: c.progress || 0, error: c.error || '', size: c.size || 0 })),
    }
  }

  function list() {
    const all = Object.values(works).map(summary).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    return { works: all, usageBytes: all.reduce((n, w) => n + w.size, 0), root }
  }

  // ---- 网络小工具 ---------------------------------------------------------------------------------------------------------
  async function fetchRes(url, headers, timeout = 60000) {
    const res = await fetchImpl(url, { headers: cleanHeaders(headers), redirect: 'follow', signal: AbortSignal.timeout(timeout) })
    if (!res.ok) throw new Error(`下载请求失败：HTTP ${res.status}`)
    return res
  }
  async function fetchBuffer(url, headers) {
    const res = await fetchRes(url, headers)
    return Buffer.from(await res.arrayBuffer())
  }
  async function fetchText(url, headers) {
    const res = await fetchRes(url, headers)
    return { text: await res.text(), url: res.url || url }
  }
  async function saveStream(res, file, onBytes) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const total = Number(res.headers.get('content-length')) || 0
    let got = 0
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader()
      const out = fs.createWriteStream(file)
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const buf = Buffer.from(value)
          got += buf.length
          if (!out.write(buf)) await new Promise((r) => out.once('drain', r))
          onBytes?.(got, total)
        }
      } finally {
        await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())))
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer())
      fs.writeFileSync(file, buf)
      got = buf.length
      onBytes?.(got, total || got)
    }
    return got
  }

  // ---- HLS 下载：主播放列表选最低码率变体（体积最小，离线够用）→ 逐段并发下载 → 重写为本地 deepsync 地址 ----
  async function downloadHls(url, headers, outDir, onProgress) {
    const first = await fetchText(url, headers)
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
      text = (await fetchText(playlistUrl, headers)).text
    }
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
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) { outLines.push(''); continue }
      if (trimmed.startsWith('#')) {
        if (/^#EXT-X-(KEY|MAP|MEDIA):/i.test(trimmed) && /URI="/.test(trimmed)) {
          // 密钥 / 初始化分片 / 外挂音频列表：先下到本地，再把 URI 改成本地协议地址
          let next = trimmed
          const uris = [...trimmed.matchAll(/URI="([^"]+)"/g)].map((m) => m[1])
          for (const u of uris) {
            if (u.startsWith('data:')) continue
            const slug = `aux-${pad(aux++)}${trimmed.startsWith('#EXT-X-MAP') ? '.mp4' : trimmed.startsWith('#EXT-X-MEDIA') ? '.m3u8' : '.key'}`
            const dest = path.join(outDir, slug)
            const abs = new URL(u, playlistUrl).href
            const buf = await fetchBuffer(abs, headers)
            fs.writeFileSync(dest, buf)
            outBytes += buf.length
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
      jobs.push(async () => {
        const buf = await fetchBuffer(segUrl, headers)
        fs.writeFileSync(dest, buf)
        outBytes += buf.length
        outLines[idx] = mediaUrl(dest)
        doneSeg++
        onProgress?.(Math.min(0.99, doneSeg / totalSeg), `${doneSeg}/${totalSeg} 个分片`)
      })
    }
    let cursor = 0
    const worker = async () => {
      while (cursor < jobs.length) {
        const i = cursor++
        await jobs[i]()
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
    const playlist = outLines.join('\n') + (text.endsWith('\n') ? '\n' : '')
    const outFile = path.join(outDir, 'index.m3u8')
    fs.writeFileSync(outFile, playlist)
    return { kind: 'hls', file: 'index.m3u8', size: outBytes + Buffer.byteLength(playlist) }
  }

  async function downloadOne(mode, sourceId, chapter, outDir, onProgress) {
    const srcChapter = chapter.sourceChapter !== undefined ? chapter.sourceChapter : chapter.chapter
    if (mode === 'anime') {
      const videos = await ext.videos({ sourceId, episode: srcChapter })
      if (!Array.isArray(videos) || !videos.length) throw new Error('这个源没有返回可播放的地址')
      const v = videos[0]
      const { url, headers } = realUrl(v.url, v.headers || {})
      const isHls = /\.m3u8(\?|#|$)/i.test(url) || v.hls || v.type === 'hls'
      if (isHls) return downloadHls(url, headers, outDir, onProgress)
      const res = await fetchRes(url, headers, 10 * 60 * 1000)
      const extName = extFromUrl(url, '.mp4')
      const file = path.join(outDir, 'video' + extName)
      let last = 0
      const size = await saveStream(res, file, (got, total) => {
        const now = Date.now()
        if (now - last < 300) return
        last = now
        if (total) onProgress?.(Math.min(0.99, got / total), `${(got / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`)
      })
      return { kind: 'video', file: 'video' + extName, size }
    }
    if (mode === 'manga') {
      const pages = await ext.pages({ sourceId, chapter: srcChapter })
      const urls = (Array.isArray(pages) ? pages : []).map((p) => (typeof p === 'string' ? p : p && p.url)).filter(Boolean)
      if (!urls.length) throw new Error('这个源没有返回漫画图片')
      const files = []
      let total = 0
      for (let i = 0; i < urls.length; i++) {
        const { url, headers } = realUrl(urls[i], {})
        const res = await fetchRes(url, headers)
        const ctype = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
        const extName = MIME_EXT[ctype] || extFromUrl(url, '.jpg')
        const name = `p-${pad(i)}${extName}`
        const buf = Buffer.from(await res.arrayBuffer())
        fs.writeFileSync(path.join(outDir, name), buf)
        files.push(name)
        total += buf.length
        onProgress?.((i + 1) / urls.length, `${i + 1}/${urls.length} 页`)
      }
      return { kind: 'manga', pages: files, size: total }
    }
    if (mode === 'novel') {
      const r = await ext.chapterText({ sourceId, chapter: srcChapter })
      const html = (r && r.html) || ''
      if (!String(html).trim()) throw new Error('这个源没有返回正文内容')
      const file = 'chapter.html'
      fs.writeFileSync(path.join(outDir, file), String(html))
      onProgress?.(0.99, '已保存正文')
      return { kind: 'novel', htmlFile: file, size: Buffer.byteLength(String(html)) }
    }
    throw new Error('未知的下载类型')
  }

  async function processOne(item) {
    const { id, index } = item
    const w = works[id]
    if (!w) return
    const c = w.chapters[index]
    if (!c || closed) return
    c.state = 'downloading'
    c.progress = 0
    c.error = ''
    w.updatedAt = Date.now()
    emit({ type: 'progress', id, index, state: 'downloading', progress: 0 })
    const dir = absOf(id, `ch-${index}`)
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir, { recursive: true })
      let lastT = 0
      const onProgress = (p, note) => {
        c.progress = Math.max(0, Math.min(1, Number(p) || 0))
        w.updatedAt = Date.now()
        const now = Date.now()
        if (now - lastT < 300) return
        lastT = now
        emitThrottled({ type: 'progress', id, index, state: 'downloading', progress: c.progress, note: note || '' }, 300)
      }
      const sourceId = c.sourceId || w.sourceId
      const res = await downloadOne(w.mode, sourceId, c, dir, onProgress)
      Object.assign(c, res, { state: 'done', progress: 1, error: '', at: Date.now() })
      delete c.sourceChapter
      w.updatedAt = Date.now()
      persist()
      emit({ type: 'progress', id, index, state: 'done', progress: 1, size: c.size || 0 })
    } catch (e) {
      c.state = 'error'
      c.error = String((e && e.message) || e)
      c.progress = 0
      w.updatedAt = Date.now()
      persist()
      emit({ type: 'progress', id, index, state: 'error', progress: 0, error: c.error })
    }
  }

  async function pump() {
    if (pumping) return
    pumping = true
    try {
      while (queue.length && !closed) await processOne(queue.shift())
    } finally {
      pumping = false
    }
  }

  function start({ mode, workKey, title, cover, sourceId, sourceName, chapters = [] } = {}) {
    if (!['anime', 'manga', 'novel'].includes(mode)) throw new Error('未知的下载类型')
    if (!workKey || !title) throw new Error('缺少作品信息')
    if (!Array.isArray(chapters) || !chapters.length) throw new Error('没有要下载的章节')
    const id = idFor(workKey)
    let w = works[id]
    if (!w) {
      w = works[id] = { id, mode, workKey: String(workKey), title: String(title), cover: cover || '', sourceId: sourceId || '', sourceName: sourceName || '', createdAt: Date.now(), updatedAt: Date.now(), chapters: {} }
    } else {
      w.title = title || w.title
      if (cover) w.cover = cover
      if (sourceId) w.sourceId = sourceId
      if (sourceName) w.sourceName = sourceName
    }
    let added = 0
    for (const ch of chapters) {
      const index = Math.max(0, Math.floor(Number(ch && ch.index)))
      if (!Number.isFinite(index)) continue
      const cur = w.chapters[index]
      if (cur && (cur.state === 'done' || cur.state === 'downloading' || cur.state === 'pending')) continue
      w.chapters[index] = { index, name: ch.name || `第 ${index + 1} 项`, sourceId: sourceId || w.sourceId, sourceChapter: ch.chapter, state: 'pending', progress: 0, error: '', at: Date.now() }
      queue.push({ id, index })
      added++
    }
    w.updatedAt = Date.now()
    persist()
    if (added) emit({ type: 'queued', id, count: added })
    pump().catch(() => {})
    return summary(w)
  }

  function get(id) {
    const w = works[id]
    return w ? summary(w) : null
  }

  function detail(id) {
    const w = works[id]
    if (!w) throw new Error('这个离线下载不存在')
    const done = Object.values(w.chapters).filter((c) => c.state === 'done').sort((a, b) => a.index - b.index)
    return {
      provider: 'offline', id, mode: w.mode, title: w.title, cover: w.cover || '',
      total: done.length,
      chapters: done.map((c) => ({ index: c.index, sourceIndex: c.index, name: c.name || `第 ${c.index + 1} 项`, number: c.index + 1 })),
    }
  }

  function stream({ id, index }) {
    const w = works[id]
    if (!w) throw new Error('这个离线下载不存在')
    const c = w.chapters[Number(index)]
    if (!c || c.state !== 'done') throw new Error('这一项还没有下载完成')
    if (c.kind === 'hls') {
      const file = absOf(id, `ch-${c.index}/${c.file || 'index.m3u8'}`)
      if (!fs.existsSync(file)) throw new Error('离线播放列表文件丢失')
      return { url: mediaUrl(file), hls: true, subtitles: [] }
    }
    if (c.kind === 'video') {
      const file = absOf(id, `ch-${c.index}/${c.file}`)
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
    return (c.pages || []).map((p) => mediaUrl(absOf(id, `ch-${c.index}/${p}`)))
  }

  function chapterText({ id, index }) {
    const w = works[id]
    if (!w) throw new Error('这个离线下载不存在')
    const c = w.chapters[Number(index)]
    if (!c || c.state !== 'done' || c.kind !== 'novel') throw new Error('这一章还没有缓存完成')
    return { html: fs.readFileSync(absOf(id, `ch-${c.index}/${c.htmlFile || 'chapter.html'}`), 'utf8') }
  }

  function remove({ id }) {
    if (!works[id]) return false
    delete works[id]
    queue = queue.filter((x) => x.id !== id)
    try { fs.rmSync(workDir(id), { recursive: true, force: true }) } catch { /* 忽略 */ }
    persist()
    emit({ type: 'removed', id })
    return true
  }

  function clear() {
    works = {}
    queue = []
    try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* 忽略 */ }
    try { fs.mkdirSync(root, { recursive: true }) } catch { /* 忽略 */ }
    persist()
    emit({ type: 'cleared' })
    return true
  }

  function shutdown() {
    closed = true
    queue = []
  }

  try { fs.mkdirSync(root, { recursive: true }) } catch { /* 忽略 */ }
  return { start, get, list, detail, stream, pages, chapterText, remove, clear, shutdown, idFor, get root() { return root }, get works() { return works } }
}

module.exports = { createDownloads }