'use strict'
// 本地文件库（阶段 5）：指定文件夹 + 拖拽导入的文件 → 自动扫描成作品；fs.watch 监听文件夹变化；给播放器 / 阅读器提供本地详情与资源 URL。
const fs = require('fs')
const path = require('path')
const scanner = require('./scanner')
const localText = require('./localtext')
const { openEpub } = require('./epub')

const MODES = ['anime', 'manga', 'novel']
const EMPTY = () => ({ anime: [], manga: [], novel: [] })
const uniq = (arr) => [...new Set((arr || []).map((p) => path.resolve(String(p || ''))).filter(Boolean))]

function createLocal({ store, scan, zipUrl, mediaUrl, isAllowed = () => true, onChange = () => {} }) {
  let lastScan = null
  let lastSig = ''
  let lastDiff = { added: [], removed: [], changed: [], first: true }
  let watchers = []
  let timer = null
  let stopped = false

  const cfg = () => store.settings || {}
  const folders = () => ({ ...EMPTY(), ...(cfg().libraryPaths || {}) })
  const files = () => ({ ...EMPTY(), ...(cfg().localFiles || {}) })
  const allPaths = () => {
    const f = folders()
    const x = files()
    return MODES.map((m) => uniq([...(f[m] || []), ...(x[m] || [])]))
  }
  const countsOf = (r) => ({ anime: (r.anime || []).length, manga: (r.manga || []).length, novel: (r.novel || []).length })
  const signatureOf = (r) => JSON.stringify({
    a: (r.anime || []).map((g) => [g.id, g.files.map((f) => [f.path, f.size])]),
    m: (r.manga || []).map((g) => [g.id, g.files.map((f) => [f.path, f.name])]),
    n: (r.novel || []).map((g) => [g.id, g.title, g.files.map((f) => [f.path, f.size])]),
  })

  function rawGroups(res) {
    return MODES.flatMap((m) => (res[m] || []).map((g) => ({ section: m, id: String(g.id), title: g.title, sig: JSON.stringify(g.files || []) })))
  }
  function diffOf(prevRes, nextRes) {
    const prev = new Map(rawGroups(prevRes).map((g) => [`${g.section}:${g.id}`, g]))
    const next = new Map(rawGroups(nextRes).map((g) => [`${g.section}:${g.id}`, g]))
    const added = [], removed = [], changed = []
    for (const [k, g] of next) {
      if (!prev.has(k)) added.push({ section: g.section, id: g.id, title: g.title })
      else if (prev.get(k).sig !== g.sig) changed.push({ section: g.section, id: g.id, title: g.title })
    }
    for (const [k, g] of prev) if (!next.has(k)) removed.push({ section: g.section, id: g.id, title: g.title })
    return { added, removed, changed, first: false }
  }
  function applyAliases(res) {
    const aliases = (cfg().localAliases || {})
    const out = {}
    for (const m of MODES) {
      const list = (res[m] || []).map((g) => ({ ...g, files: [...(g.files || [])] }))
      const byId = new Map(list.map((g) => [String(g.id), g]))
      const drop = new Set()
      for (const [ak, keepId] of Object.entries(aliases)) {
        const [sec, id] = ak.split(':')
        if (sec !== m) continue
        const a = byId.get(id), k = byId.get(String(keepId))
        if (a && k && a !== k) { k.files = [...k.files, ...a.files]; drop.add(id) }
      }
      out[m] = list.filter((g) => !drop.has(String(g.id)))
    }
    return out
  }
  function applyLocalMeta(res) {
    const metas = (cfg().localMeta || {})
    const out = {}
    for (const m of MODES) {
      out[m] = (res[m] || []).map((g) => {
        const ov = metas[`${m}:${g.id}`]
        return ov ? { ...g, title: ov.title || g.title, author: ov.author || g.author || '' } : g
      })
    }
    return out
  }

  async function scanNow({ reason = 'manual' } = {}) {
    const [a, m, n] = allPaths()
    const raw = await scan({ anime: a, manga: m, novel: n })
    const sig = signatureOf(raw)
    const first = lastSig === ''
    const changed = sig !== lastSig
    if (changed && lastScan) lastDiff = diffOf(lastScan.raw || lastScan, raw)
    lastSig = sig
    const res = applyLocalMeta(applyAliases(raw))
    res.raw = raw
    lastScan = { ...res, links: store.links, folders: folders(), files: files(), diff: lastDiff }
    // 只有结果真正变化才推送 ds:local：manual 扫描（重新扫描 / 添加、移除文件夹）的调用方直接拿返回值并自行刷新界面；
    // 若无条件推送，渲染层响应 om:local 再触发 local:scan 就会形成死循环。
    if (!stopped && changed && (!first || a.length || m.length || n.length)) {
      try { onChange({ reason, changed, counts: countsOf(res), at: Date.now() }) } catch { /* 忽略 */ }
    }
    return lastScan
  }

  async function ensureScan() {
    if (lastScan) return lastScan
    return scanNow({ reason: 'get' })
  }

  function findGroup(scan, section, id) {
    return ((scan && scan[section]) || []).find((g) => String(g.id) === String(id)) || null
  }

  // 第十二轮：本地扫描作品的「来源」= 文件上一级文件夹名（文件直接放在库根目录时就是库根目录名）；
  // 漫画按文件夹收录时，那个文件夹本身就是章节目录，来源取它的上一级。
  function sourceNameOf(section, g) {
    const f = (g && g.files && g.files[0]) || null
    if (!f || !f.path) return ''
    // 取「上一级文件夹名」：文件 / 章节文件夹（漫画 kind==='dir'）的父目录名；文件直接放库根目录时自然就是库根目录名
    return path.basename(path.dirname(String(f.path))) || ''
  }

  async function detail(section, id) {
    if (!MODES.includes(section)) throw new Error('未知的本地作品类型')
    const s = await ensureScan()
    const g = findGroup(s, section, id)
    if (!g) throw new Error('这不是本地库里的作品，可能文件已经被移动或删除')
    const base = { provider: 'local', id: g.id, mode: section, title: g.title, author: g.author || '', cover: '', local: true, sourceName: sourceNameOf(section, g) }
    const ov = (cfg().localMeta || {})[`${section}:${g.id}`]
    if (ov) { if (ov.title) base.title = ov.title; if (ov.author != null) base.author = ov.author }
    if (section === 'anime') {
      const chapters = g.files.map((f, i) => ({ index: i, number: f.episode ?? i + 1, name: f.name, file: f.path, size: f.size || 0 }))
      return { ...base, total: chapters.length, chapters }
    }
    if (section === 'manga') {
      const chapters = g.files.map((f, i) => ({ index: i, number: f.chapter ?? i + 1, name: f.name, file: f.path, kind: f.kind, size: f.size || 0 }))
      return { ...base, total: chapters.length, chapters }
    }
    const file = g.files[0]
    if (!file) return { ...base, total: 0, chapters: [] }
    if (file.kind === 'txt') {
      const info = localText.openTxt(file.path)
      const chapters = info.chapters.map((c, i) => ({ index: i, number: i + 1, name: c.title, file: file.path, txtIndex: i }))
      return { ...base, title: g.title || info.title, total: chapters.length, cover: '', chapters }
    }
    const info = await openEpub(file.path)
    const chapters = info.chapters.map((c, i) => ({ index: i, number: i + 1, name: c.title, href: c.href, file: file.path }))
    return {
      ...base, title: info.title || g.title, author: info.author || '',
      cover: info.cover ? zipUrl(file.path, info.cover) : '',
      total: chapters.length, chapters,
    }
  }

  async function pagesOf({ file, path: p }) {
    const f = file || p
    if (!f || !isAllowed(f)) throw new Error('Path is outside your library folders')
    const st = await fs.promises.stat(f).catch(() => null)
    if (!st) throw new Error('文件不存在或已被移动')
    let chapterFile
    if (st.isDirectory()) chapterFile = { path: f, kind: 'dir' }
    else chapterFile = { path: f, kind: 'cbz' }
    const pages = await scanner.chapterPages(chapterFile)
    return pages.map((x) => (x.kind === 'zip' ? zipUrl(x.path, x.entry) : mediaUrl(x.path)))
  }

  function streamOf({ path: p }) {
    if (!p || !isAllowed(p)) throw new Error('Path is outside your library folders')
    if (!fs.existsSync(p)) throw new Error('文件不存在或已被移动')
    return { url: mediaUrl(p), hls: /\.m3u8(\?|#|$)/i.test(p), subtitles: [] }
  }

  function txtChapterOf({ path: p, index }) {
    if (!p || !isAllowed(p)) throw new Error('Path is outside your library folders')
    return localText.chapterHtml(p, index)
  }

  function duplicates() {
    const s = lastScan || { anime: [], manga: [], novel: [] }
    const out = []
    for (const m of MODES) {
      const map = new Map()
      const norm = (t) => String(t || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
      for (const g of (s[m] || [])) {
        const k = norm(g.title)
        if (!k) continue
        if (!map.has(k)) map.set(k, [])
        map.get(k).push({ section: m, id: g.id, title: g.title, count: (g.files || []).length, sourceName: sourceNameOf(m, g) })
      }
      for (const arr of map.values()) if (arr.length > 1) out.push(arr)
    }
    return out
  }
  async function mergeDuplicates({ section, keepId, ids = [] }) {
    const aliases = { ...(cfg().localAliases || {}) }
    for (const id of ids) if (String(id) !== String(keepId)) aliases[`${section}:${id}`] = String(keepId)
    store.patchSettings({ localAliases: aliases })
    const s = await scanNow({ reason: 'manual' })
    return { scan: s, aliases }
  }
  async function unmergeAll() {
    store.patchSettings({ localAliases: {} })
    const s = await scanNow({ reason: 'manual' })
    return s
  }
  async function setLocalMeta({ section, id, title = '', author = '' }) {
    if (!MODES.includes(section) || !id) throw new Error('参数不完整')
    const metas = { ...(cfg().localMeta || {}) }
    const key = `${section}:${id}`
    if (!String(title || '').trim() && !String(author || '').trim()) delete metas[key]
    else metas[key] = { title: String(title || '').trim().slice(0, 200), author: String(author || '').trim().slice(0, 120) }
    store.patchSettings({ localMeta: metas })
    const s = await scanNow({ reason: 'manual' })
    return { scan: s, meta: metas[key] || null }
  }

  function applyPatch(nextFolders, nextFiles) {
    store.patchSettings({ libraryPaths: nextFolders, localFiles: nextFiles })
  }

  async function addFolder({ section, path: p }) {
    if (!MODES.includes(section)) throw new Error('未知的本地作品类型')
    if (!p) throw new Error('没有选择文件夹')
    const abs = path.resolve(String(p))
    const st = await fs.promises.stat(abs).catch(() => null)
    if (!st || !st.isDirectory()) throw new Error('这个文件夹不存在')
    const next = folders()
    next[section] = uniq([...(next[section] || []), abs])
    applyPatch(next, files())
    refreshWatchers()
    return scanNow({ reason: 'manual' })
  }

  async function removeFolder({ section, path: p }) {
    if (!MODES.includes(section)) throw new Error('未知的本地作品类型')
    const abs = path.resolve(String(p || ''))
    const next = folders()
    const nextFiles = files()
    next[section] = (next[section] || []).filter((x) => path.resolve(x) !== abs)
    nextFiles[section] = (nextFiles[section] || []).filter((x) => path.resolve(x) !== abs)
    applyPatch(next, nextFiles)
    refreshWatchers()
    const s = await scanNow({ reason: 'manual' })
    s.links = store.links
    return s
  }

  function classifyFile(name) {
    if (scanner.VIDEO_RE.test(name)) return 'anime'
    if (scanner.COMIC_RE.test(name)) return 'manga'
    if (scanner.EPUB_RE.test(name) || scanner.TXT_RE.test(name)) return 'novel'
    return null
  }

  async function detectDir(dir, fallback) {
    const seen = { anime: 0, manga: 0, novel: 0 }
    const walk = async (d, depth) => {
      const items = await fs.promises.readdir(d, { withFileTypes: true }).catch(() => [])
      for (const it of items) {
        if (it.name.startsWith('.')) continue
        if (it.isFile()) {
          const t = classifyFile(it.name)
          if (t) seen[t]++
        } else if (it.isDirectory() && depth < 3 && seen.anime + seen.manga + seen.novel < 60) {
          await walk(path.join(d, it.name), depth + 1)
        }
      }
    }
    await walk(dir, 0)
    const best = Object.entries(seen).sort((a, b) => b[1] - a[1]).find(([, n]) => n > 0)
    return best ? best[0] : (MODES.includes(fallback) ? fallback : null)
  }

  // 拖拽入库：单个文件放进 localFiles，文件夹并入对应板块的 libraryPaths（不复制文件，原地引用）。
  async function importPaths({ paths = [], section } = {}) {
    const list = Array.isArray(paths) ? paths.filter((p) => typeof p === 'string' && p.trim()) : []
    const next = folders()
    const nextFiles = files()
    const imported = []
    const skipped = []
    for (const raw of list) {
      const abs = path.resolve(raw.trim())
      const st = await fs.promises.stat(abs).catch(() => null)
      if (!st) { skipped.push({ path: abs, reason: '文件不存在' }); continue }
      if (st.isDirectory()) {
        const type = await detectDir(abs, section)
        if (!type) { skipped.push({ path: abs, reason: '文件夹里没有支持的文件（视频 / CBZ / EPUB / TXT）' }); continue }
        next[type] = uniq([...(next[type] || []), abs])
        imported.push({ path: abs, type, kind: 'folder' })
      } else {
        const type = classifyFile(path.basename(abs))
        if (!type) { skipped.push({ path: abs, reason: '不支持的文件类型' }); continue }
        nextFiles[type] = uniq([...(nextFiles[type] || []), abs])
        imported.push({ path: abs, type, kind: 'file' })
      }
    }
    if (imported.length) {
      applyPatch(next, nextFiles)
      refreshWatchers()
      await scanNow({ reason: 'import' })
    }
    return { imported, skipped, scan: lastScan }
  }

  // ---- 文件夹监听 ---------------------------------------------------------------------------------------------------------
  function closeWatchers() {
    for (const w of watchers) { try { w.close() } catch { /* 忽略 */ } }
    watchers = []
  }
  function schedule() {
    if (stopped) return
    clearTimeout(timer)
    timer = setTimeout(() => { timer = null; scanNow({ reason: 'watch' }).catch(() => {}) }, 800)
    timer.unref?.()
  }
  function refreshWatchers() {
    closeWatchers()
    if (stopped) return
    const targets = new Set()
    const roots = allPaths().flat()
    for (const r of roots) {
      try {
        const st = fs.statSync(r)
        targets.add(st.isDirectory() ? r : path.dirname(r))
      } catch { /* 路径暂时不存在时忽略 */ }
    }
    for (const t of targets) {
      try {
        watchers.push(fs.watch(t, { recursive: true }, schedule))
      } catch {
        try { watchers.push(fs.watch(t, schedule)) } catch { /* 无权限监听时不影响手动刷新 */ }
      }
    }
  }
  function start() {
    stopped = false
    refreshWatchers()
    if (allPaths().flat().length) scanNow({ reason: 'startup' }).catch(() => {})
  }
  function stop() {
    stopped = true
    clearTimeout(timer)
    timer = null
    closeWatchers()
  }
  function invalidate() { lastScan = null }

  return {
    scanNow, ensureScan, detail, pagesOf, streamOf, txtChapterOf,
    duplicates, mergeDuplicates, unmergeAll, setLocalMeta,
    addFolder, removeFolder, importPaths,
    start, stop, refreshWatchers, invalidate,
    folders, files, allPaths,
    get lastScan() { return lastScan },
  }
}

module.exports = { createLocal }