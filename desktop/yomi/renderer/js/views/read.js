// 漫画 / 小说阅读页（阶段 4）：自动匹配源（可手动换源）→ 章节目录 → 漫画（单页翻页 / 条漫纵向滚动，适应宽度/高度）/ 小说（字号、行距、宽度、三套底色）
// → 到末页或滚动 ≥95% 自动记进度，滚动/翻页位置作为断点保存，下次打开续读。
import { h, S, api, toast, go, returnToRoute } from '../core.js'
import { icon } from '../icons.js'
import { D, loadShelf, friendlyError } from '../data.js'
import { C, modeLabel } from '../catalog.js'
import {
  resolveSource, ensureLibraryItem, chapterLabel, installedSources, pinSource, linkKeyOf, srcTypeOf, LS, runtimeLabel, mediaOfDetail,
  readWorkSource, hasWorkSourceState, markSourceOpened, saveSourceResume, syncLibraryProgress,
} from '../sources.js'
import { openDownloadDialog, offlineHref } from '../download-dialog.js'

const READ = new Map()
const routeKeyOf = (r) => `${r.section}|${r.provider}|${r.id}|${r.ep != null ? r.ep : ''}`
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

const NOVEL_THEMES = {
  default: { name: '默认', bg: '', fg: '' },
  paper: { name: '护眼', bg: '#f5efd9', fg: '#3b3424' },
  night: { name: '夜间', bg: '#14161c', fg: '#c7ccd8' },
}

function loadReaderPrefs() {
  const p = LS.getJson('om.reader.prefs', null) || {}
  const nw = p.novel && p.novel.width != null ? Number(p.novel.width) : NaN
  const mode = p.mangaMode === 'webtoon' ? 'webtoon' : p.mangaMode === 'double' ? 'double' : (p.dualPage ? 'double' : 'single')
  return {
    mangaMode: mode,
    mangaFit: p.mangaFit === 'width' ? 'width' : 'contain',
    dualPage: mode === 'double',
    zoom: clamp(Number(p.zoom) || 1, 0.5, 3),
    rotate: [0, 90, 180, 270].includes(Number(p.rotate)) ? Number(p.rotate) : 0,
    preload: p.preload !== false,
    novel: {
      size: clamp(Number(p.novel?.size) || 18, 14, 28),
      line: clamp(Number(p.novel?.line) || 1.9, 1.4, 2.6),
      // 2026-12-22 第三轮：版心默认 0 = 跟随窗口铺满（不再固定 720px）；手动点过「窄 / 宽」后按像素值保存
      width: Number.isFinite(nw) ? (nw > 0 ? clamp(nw, 520, 4000) : 0) : 0,
      theme: NOVEL_THEMES[p.novel?.theme] ? p.novel.theme : 'default',
      progressBar: p.novel?.progressBar !== false,
      paginate: !!p.novel?.paginate,
    },
  }
}
function saveReaderPrefs(st) {
  st.prefs.dualPage = st.prefs.mangaMode === 'double'
  LS.setJson('om.reader.prefs', {
    mangaMode: st.prefs.mangaMode, mangaFit: st.prefs.mangaFit, dualPage: st.prefs.dualPage,
    zoom: st.prefs.zoom, rotate: st.prefs.rotate, preload: st.prefs.preload, novel: st.prefs.novel,
  })
}
const MARKS_KEY = 'om.reader.bookmarks'
function readAllMarks() { try { const m = JSON.parse(localStorage.getItem(MARKS_KEY) || '{}'); return m && typeof m === 'object' ? m : {} } catch { return {} } }
function marksOf(st) { const m = readAllMarks(); const k = st.item?.key || st.key; return Array.isArray(m[k]) ? m[k] : [] }
function writeMarks(st, list) { const all = readAllMarks(); const k = st.item?.key || st.key; all[k] = list.slice(-30); try { localStorage.setItem(MARKS_KEY, JSON.stringify(all)) } catch { /* 忽略 */ } }

async function loadWorkDetail(route) {
  if (route.provider === 'local') return api('local:detail', { section: route.section, id: route.id })
  if (route.provider === 'offline') return api('dl:detail', { id: route.id })
  const ck = `${route.section}|${route.provider}|${route.id}`
  const cached = C.detail[ck]
  if (cached && cached.data) return cached.data
  const data = await api('catalog:detail', { provider: route.provider, mode: route.section, id: route.id })
  C.detail[ck] = { loading: false, data, error: '' }
  return data
}

// ---- 构建外壳 -------------------------------------------------------------------------------------------------------------
function build(st) {
  const { route } = st
  st.isNovel = route.section === 'novel'
  const localish = route.provider === 'local' || route.provider === 'offline'
  st.localish = localish
  st.detailHref = localish ? `#/${route.section}/home` : `#/${route.section}/work/${route.provider}/${encodeURIComponent(route.id)}`

  st.elTitle = h('div', { class: 'rd-top-title' }, '正在加载…')
  st.elSub = h('div', { class: 'rd-top-sub' }, '')

  st.topActions = h('div', { class: 'rd-top-actions' })
  st.backBtn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'back', onclick: () => returnToRoute(st.detailHref) }, h('span', null, localish ? '← 返回库' : '← 返回详情'))

  // 漫画工具条
  if (!st.isNovel) {
    st.btnSingle = h('button', { class: 'seg-btn', type: 'button', 'data-mode': 'single', onclick: () => setMangaMode(st, 'single') }, '单页')
    st.btnDouble = h('button', { class: 'seg-btn', type: 'button', 'data-mode': 'double', onclick: () => setMangaMode(st, 'double') }, '双页')
    st.btnWebtoon = h('button', { class: 'seg-btn', type: 'button', 'data-mode': 'webtoon', onclick: () => setMangaMode(st, 'webtoon') }, '条漫')
    st.btnFit = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'fit', onclick: () => toggleFit(st) }, '适应高度')
    st.btnZoomOut = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'zoom-out', title: '缩小', onclick: () => changeZoom(st, -0.25) }, '−')
    st.btnZoomIn = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'zoom-in', title: '放大', onclick: () => changeZoom(st, 0.25) }, '+')
    st.btnRotate = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'rotate', title: '顺时针旋转 90°', onclick: () => rotatePage(st) }, '旋转')
    st.topActions.append(
      h('div', { class: 'seg', role: 'group', 'aria-label': '阅读模式' }, st.btnSingle, st.btnDouble, st.btnWebtoon),
      st.btnFit, st.btnZoomOut, st.btnZoomIn, st.btnRotate)
  } else {
    st.btnNovelPrefs = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'novel-prefs', onclick: () => { st.prefsOpen = !st.prefsOpen; renderNovelPrefs(st) } }, icon('settings', 15), h('span', null, '阅读设置'))
    st.topActions.append(st.btnNovelPrefs)
  }
  st.btnToc = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'toc', onclick: () => toggleToc(st) }, icon('list', 15), h('span', null, '目录'))
  st.btnPrevCh = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'prev-chapter', onclick: () => stepChapter(st, -1) }, '上一' + (st.isNovel ? '章' : '话'))
  st.btnNextCh = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'next-chapter', onclick: () => stepChapter(st, 1) }, '下一' + (st.isNovel ? '章' : '话'))
  st.btnSrc = localish ? null : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'switch-source', onclick: () => openSrcModal(st) }, icon('refresh', 15), h('span', null, '换源'))
  st.btnDl = localish ? null : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'download', title: '打开下载弹窗（选集 / 批量）', onclick: () => downloadCurrent(st) }, icon('download', 15), h('span', null, '下载'))
  st.topActions.append(st.btnToc, st.btnPrevCh, st.btnNextCh)
  st.btnMark = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'add-mark', title: '在当前页 / 当前进度加书签', onclick: () => addMark(st) }, icon('bookmark', 15), h('span', null, '加书签'))
  st.btnMarks = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'list-marks', onclick: () => toggleMarks(st) }, h('span', null, '书签'))
  st.topActions.append(st.btnMark, st.btnMarks)
  if (st.btnDl) st.topActions.append(st.btnDl)
  if (st.btnSrc) st.topActions.append(st.btnSrc)

  st.top = h('div', { class: 'rd-top' }, st.backBtn, h('div', { class: 'rd-top-info' }, st.elTitle, st.elSub), st.topActions)
  st.marksEl = h('div', { class: 'rd-novel-prefs rd-marks-panel' })
  st.rootMarksHost = st.marksEl

  // 小说阅读设置面板
  st.novelPrefsEl = h('div', { class: 'rd-novel-prefs' })
  if (st.isNovel) renderNovelPrefs(st)

  // 目录侧栏
  st.tocFilter = h('input', { class: 'input', type: 'text', placeholder: '输入关键词筛选章节（如：第 100 章）', 'data-role': 'toc-filter' })
  st.tocFilter.addEventListener('input', () => { st.tocQuery = st.tocFilter.value; renderToc(st) })
  st.tocCount = h('span', { class: 'rd-toc-count' }, '')
  st.tocList = h('div', { class: 'rd-toc-list', 'data-role': 'toc-list' })
  st.tocEl = h('aside', { class: 'rd-toc' },
    h('div', { class: 'rd-toc-head' }, h('span', null, '目录'), st.tocCount),
    st.tocFilter, st.tocList)

  // 内容区
  st.content = h('div', { class: 'rd-content', 'data-role': 'content' })
  st.center = h('div', { class: 'rd-center', 'data-state': 'loading' })
  st.body = h('div', { class: 'rd-main' }, st.tocEl, h('div', { class: 'rd-stage' }, st.content, st.center))
  st.root = h('div', { class: 'reader-page', 'data-view': 'read', 'data-mode': route.section, 'data-state': 'loading', 'data-id': route.id },
    st.top, st.novelPrefsEl, st.marksEl, st.body)

  st.srcModal = h('div', { class: 'om-modal', 'data-role': 'src-modal' })
  st.root.appendChild(st.srcModal)

  bindKeys(st)
  setCenter(st, 'loading', '正在加载作品信息…')
  syncTopButtons(st)
}

function setCenter(st, mode, text) {
  const c = st.center
  c.dataset.state = mode
  c.replaceChildren()
  if (mode === 'hidden') return
  if (mode === 'loading') {
    c.append(h('div', { class: 'pl-spin', 'aria-hidden': 'true' }), h('div', { class: 'pl-center-text' }, text || '加载中…'))
  } else if (mode === 'error') {
    c.append(h('div', { class: 'pl-error' },
      icon('info', 24),
      h('div', { class: 'pl-error-title' }, st.errTitle || '加载失败'),
      h('div', { class: 'pl-error-sub' }, text || '请稍后重试'),
      h('div', { class: 'pl-error-actions' },
        st.errCode === 'NO_SOURCES'
          ? h('button', { class: 'btn btn-accent btn-sm', type: 'button', onclick: () => go('#/settings') }, '去设置添加源 →')
          : null,
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'retry', onclick: () => startRead(st, true) }, '重试'),
        st.localish ? null : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'open-src', onclick: () => openSrcModal(st) }, '换源'))))
  }
}

function syncTopButtons(st) {
  const n = st.chapters ? st.chapters.length : 0
  const at = st.currentCh
  if (st.btnPrevCh) st.btnPrevCh.disabled = !(at > 0)
  if (st.btnNextCh) st.btnNextCh.disabled = !(n && at >= 0 && at < n - 1)
  if (st.btnSingle) st.btnSingle.classList.toggle('is-active', st.prefs.mangaMode === 'single')
  if (st.btnDouble) st.btnDouble.classList.toggle('is-active', st.prefs.mangaMode === 'double')
  if (st.btnWebtoon) st.btnWebtoon.classList.toggle('is-active', st.prefs.mangaMode === 'webtoon')
  if (st.btnFit) {
    st.btnFit.style.display = st.prefs.mangaMode === 'single' || st.prefs.mangaMode === 'double' ? '' : 'none'
    st.btnFit.textContent = st.prefs.mangaFit === 'width' ? '适应宽度' : '适应高度'
  }
  if (st.btnZoomOut) st.btnZoomOut.style.display = st.prefs.mangaMode === 'webtoon' ? 'none' : ''
  if (st.btnZoomIn) st.btnZoomIn.style.display = st.prefs.mangaMode === 'webtoon' ? 'none' : ''
  if (st.btnRotate) st.btnRotate.style.display = st.prefs.mangaMode === 'webtoon' ? 'none' : ''
  if (st.btnToc) st.btnToc.classList.toggle('is-active', !!st.tocOpen)
}
function applyMangaTransform(st) {
  const tf = `scale(${st.prefs.zoom || 1}) rotate(${st.prefs.rotate || 0}deg)`
  for (const im of [st.singleImg, st.pairImg]) if (im) im.style.transform = tf
}
function changeZoom(st, d) {
  st.prefs.zoom = clamp(Math.round(((st.prefs.zoom || 1) + d) * 100) / 100, 0.5, 3)
  saveReaderPrefs(st); applyMangaTransform(st); toast(`缩放 ${Math.round(st.prefs.zoom * 100)}%`)
}
function rotatePage(st) {
  st.prefs.rotate = ((Number(st.prefs.rotate) || 0) + 90) % 360
  saveReaderPrefs(st); applyMangaTransform(st); toast(`旋转 ${st.prefs.rotate}°`)
}
function marksLabel(m) {
  const unit = m.mode === 'novel' ? '章' : '话'
  const base = `第 ${m.ch + 1} ${unit}`
  if (m.mode === 'novel') return `${base} · ${Math.round((m.pct || 0) * 100)}%`
  return `${base} · 第 ${(m.page || 0) + 1} 页`
}
function toggleMarks(st) {
  st.marksOpen = !st.marksOpen
  renderMarks(st)
}
function renderMarks(st) {
  if (!st.marksEl) return
  st.marksEl.classList.toggle('is-open', !!st.marksOpen)
  if (!st.marksOpen) return
  const list = marksOf(st)
  st.marksEl.replaceChildren(
    h('div', { class: 'rd-pref-row' }, h('span', { class: 'rd-pref-label' }, '书签列表'),
      h('span', { class: 'rd-pref-val' }, `${list.length} 条`)),
    ...(list.length ? list.slice().reverse().map((m, ri) => {
      const i = list.length - 1 - ri
      return h('div', { class: 'rd-pref-row' },
        h('span', { class: 'rd-pref-label' }, marksLabel(m), h('span', { style: { opacity: '.65', marginLeft: '6px', fontSize: '11px' } }, new Date(m.at || 0).toLocaleString())),
        h('div', { class: 'ext-inline-fields' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => jumpMark(st, m) }, '跳转'),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { const next = marksOf(st).filter((x) => x.id !== m.id); writeMarks(st, next); renderMarks(st); toast('已删除书签') } }, '删除')))
    }) : [h('div', { class: 'set-hint' }, '还没有书签；在阅读时点「加书签」记录当前页 / 当前进度。')]))
}
function addMark(st) {
  if (!st.item || st.currentCh < 0) { toast('章节还没加载完'); return }
  const mode = st.isNovel ? 'novel' : 'manga'
  const m = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ch: st.currentCh, mode, at: Date.now(), title: chapterLabel(st.chapters[st.currentCh]) }
  if (mode === 'novel') m.pct = Math.round(clamp(st.novelPct || 0, 0, 1) * 1000) / 1000
  else m.page = st.page || 0
  const all = marksOf(st)
  if (all.some((x) => x.ch === m.ch && (mode === 'novel' ? Math.abs((x.pct || 0) - m.pct) < 0.005 : x.page === m.page))) { toast('当前位置已经加过书签了'); return }
  writeMarks(st, [...all, m])
  toast(`已加书签：${marksLabel(m)}`)
}
function jumpMark(st, m) {
  if (!st.chapters || m.ch < 0 || m.ch >= st.chapters.length) { toast('这个书签对应的章节已不存在'); return }
  st.marksOpen = false; renderMarks(st)
  if (m.ch === st.currentCh && st.root.dataset.state === 'ready') {
    if (st.isNovel && st.novelScroll) { const max = st.novelScroll.scrollHeight - st.novelScroll.clientHeight; st.novelScroll.scrollTop = (m.pct || 0) * Math.max(0, max) }
    else setPage(st, m.page || 0)
    return
  }
  if (st.isNovel) openChapter(st, m.ch, { pct: m.pct || 0, fromUser: true })
  else openChapter(st, m.ch, { page: m.page || 0, fromUser: true })
}

function toggleToc(st) {
  st.tocOpen = !st.tocOpen
  st.tocEl.classList.toggle('is-open', st.tocOpen)
  syncTopButtons(st)
  if (st.tocOpen) {
    renderToc(st)
    try { st.tocFilter.focus() } catch { /* 忽略 */ }
  } else {
    // 关闭目录时若焦点还在目录里的筛选输入框，主动失焦，避免后续 Esc 被输入框聚焦规则拦下
    const ae = document.activeElement
    if (ae && st.tocEl.contains(ae) && typeof ae.blur === 'function') { try { ae.blur() } catch { /* 忽略 */ } }
  }
}

// ---- 启动流程 -------------------------------------------------------------------------------------------------------------
async function startRead(st, force = false) {
  st.root.dataset.state = 'loading'
  setCenter(st, 'loading', force ? '正在重试…' : '正在加载作品信息…')
  try {
    const d = await loadWorkDetail(st.route)
    st.detail = d
    st.elTitle.textContent = d.title || '未命名'
    st.item = await ensureLibraryItem(d)
    if (!st.item) throw new Error('无法建立本地库记录')
    if (st.route.provider === 'local' || st.route.provider === 'offline') {
      const local = st.route.provider === 'local'
      const res = { sourceId: st.route.provider, sourceName: local ? '本地文件' : '离线缓存', sourceLang: '', detail: d, matched: st.route.provider }
      if (st.destroyed) return
      applyResolved(st, res, { initial: true })
      st.elSub.textContent = `${res.sourceName} · 共 ${st.chapters.length} ${st.isNovel ? '章' : '话'}`
      return
    }
    const res = await resolveSource(st.item, d, {
      onProgress: ({ text }) => setCenter(st, 'loading', text),
    })
    if (st.destroyed) return
    applyResolved(st, res, { initial: true })
  } catch (e) {
    if (st.destroyed) return
    st.errTitle = e.code === 'NO_SOURCES' ? '还没有可用的源' : e.code === 'NO_MATCH' ? '自动匹配没有找到' : '加载失败'
    st.errCode = e.code || ''
    st.root.dataset.state = 'error'
    setCenter(st, 'error', friendlyError(e))
  }
}

function applyResolved(st, res, { initial = false } = {}) {
  const prevSourceId = st.resolved && st.resolved.sourceId
  st.resolved = res
  st.chapters = res.detail.chapters || []
  if (prevSourceId && prevSourceId !== res.sourceId) st.dlWork = null
  if (st.route.provider !== 'local') refreshDlWork(st)
  st.elSub.textContent = `${res.sourceName}${res.sourceLang ? ` · ${res.sourceLang}` : ''} · 共 ${st.chapters.length} ${st.isNovel ? '章' : '话'}`
  if (!st.chapters.length) {
    st.errTitle = '这个源里没有章节'
    st.errCode = 'NO_CHAPTERS'
    st.root.dataset.state = 'error'
    setCenter(st, 'error', `「${res.sourceName}」返回了 0 章，试试换源。`)
    return
  }
  renderToc(st)
  if (!st.tocQuery) st.tocCount.textContent = `共 ${st.chapters.length} ${st.isNovel ? '章' : '话'}`
  const online = st.route.provider !== 'local' && st.route.provider !== 'offline'
  const resume = st.item.resume || null
  const hasPerSource = online && hasWorkSourceState(st.item.key)
  const srcEntry = hasPerSource ? readWorkSource(st.item.key, res.sourceId, res.mediaId) : null
  let ch = 0
  let start = {}
  const routeCh = st.route.ep != null ? Number(st.route.ep) : NaN
  let routePos = -1
  if (Number.isFinite(routeCh)) {
    if (st.route.provider === 'offline') {
      routePos = st.chapters.findIndex((c) => Number(c && (c.sourceIndex != null ? c.sourceIndex : c.index)) === routeCh)
    } else if (routeCh >= 0 && routeCh < st.chapters.length) routePos = routeCh
  }
  if (initial && routePos >= 0) {
    ch = routePos
  } else if (initial && hasPerSource) {
    if (srcEntry && srcEntry.exists && srcEntry.current >= 0 && srcEntry.current < st.chapters.length) {
      ch = srcEntry.current
      const r = srcEntry.resume
      if (st.isNovel) start = { pct: r && Number(r.ch) === ch ? Number(r.pct) || 0 : 0, fromResume: !!(r && Number(r.ch) === ch) }
      else start = { page: r && Number(r.ch) === ch ? Number(r.page) || 0 : 0, fromResume: !!(r && Number(r.ch) === ch) }
    }
  } else if (initial && resume && resume.ch != null && resume.ch >= 0 && resume.ch < st.chapters.length) {
    ch = resume.ch
    if (st.isNovel) start = { pct: Number(resume.pct) || 0, fromResume: true }
    else start = { page: Number(resume.page) || 0, fromResume: true }
  } else if (!initial) {
    ch = clamp(st.currentCh || 0, 0, st.chapters.length - 1)
  }
  st.root.dataset.state = 'ready'
  openChapter(st, ch, start)
}

// ---- 目录 -----------------------------------------------------------------------------------------------------------------
// 章节序号：在线 / 本地按列表位置；离线按下载记录里的原始章号（部分下载时不显示成 1、2…）
function chNo(st, i) {
  const c = st.chapters && st.chapters[i]
  if (st.route.provider === 'offline' && c) {
    const n = Number(c.number)
    if (Number.isFinite(n) && n > 0) return n
    return Number(c.sourceIndex != null ? c.sourceIndex : i) + 1
  }
  return i + 1
}
function dlIndexOf(st, i) {
  const c = st.chapters && st.chapters[i]
  return st.route.provider === 'offline' && c && c.sourceIndex != null ? Number(c.sourceIndex) : i
}
function tocEntries(st) {
  const all = st.chapters || []
  const q = String(st.tocQuery || '').trim().toLowerCase()
  if (q) {
    const hits = []
    for (let i = 0; i < all.length; i++) {
      const label = `${chNo(st, i)} ${chapterLabel(all[i])}`.toLowerCase()
      if (label.includes(q)) hits.push(i)
      if (hits.length >= 300) break
    }
    return { idxs: hits, note: hits.length >= 300 ? '匹配太多，只显示前 300 条，请输入更具体的关键词' : '' }
  }
  if (all.length <= 400) return { idxs: all.map((_, i) => i), note: '' }
  const cur = st.currentCh >= 0 ? st.currentCh : 0
  const from = Math.max(0, cur - 120)
  const to = Math.min(all.length, from + 260)
  return { idxs: Array.from({ length: to - from }, (_, k) => from + k), note: `共 ${all.length} 章，只显示当前章附近；输入关键词可跳到任意章节` }
}

function dlInfoOf(st, idx) {
  const list = (st.dlWork && st.dlWork.chapters) || []
  return list.find((c) => Number(c.index) === Number(idx)) || null
}
async function refreshDlWork(st) {
  if (st.route.provider === 'offline') {
    try {
      const w = await api('dl:get', { id: st.route.id })
      if (st.destroyed) return
      const prevKey = JSON.stringify(st.dlWork ? st.dlWork.chapters : null)
      st.dlWork = w
      const nextKey = JSON.stringify(w ? w.chapters : null)
      if (prevKey !== nextKey && st.chapters && st.chapters.length) renderToc(st)
    } catch { /* 忽略 */ }
    return
  }
  if (!st.item || !st.item.key || !st.resolved) return
  const sourceId = st.resolved.sourceId || ''
  if (!sourceId) return
  try {
    const w = await api('dl:workGet', { workKey: st.item.key, sourceId })
    if (st.destroyed) return
    const prevKey = JSON.stringify(st.dlWork ? st.dlWork.chapters : null)
    st.dlWork = w
    const nextKey = JSON.stringify(w ? w.chapters : null)
    if (prevKey !== nextKey && st.chapters && st.chapters.length) renderToc(st)
  } catch { /* 忽略 */ }
}

function renderToc(st) {
  if (!st.chapters) return
  const { idxs, note } = tocEntries(st)
  const q = String(st.tocQuery || '').trim()
  if (!q) st.tocCount.textContent = `共 ${st.chapters.length} ${st.isNovel ? '章' : '话'}`
  else st.tocCount.textContent = `匹配 ${idxs.length} 条`
  st.tocList.replaceChildren()
  if (note) st.tocList.append(h('div', { class: 'rd-toc-note' }, note))
  if (!idxs.length) st.tocList.append(h('div', { class: 'rd-toc-note' }, '没有匹配的章节'))
  const online = st.route.provider !== 'local' && st.route.provider !== 'offline'
  for (const i of idxs) {
    const dlIdx = dlIndexOf(st, i)
    const dl = online ? dlInfoOf(st, dlIdx) : null
    const done = online && !!(dl && dl.state === 'done')
    const b = h('button', {
      class: 'rd-toc-item' + (i === st.currentCh ? ' is-active' : '') + (done ? ' is-downloaded' : ''), type: 'button', 'data-ch': String(i), title: chapterLabel(st.chapters[i]),
      onclick: () => {
        if (done && st.dlWork && st.dlWork.id) { go(offlineHref(st.route.section, st.dlWork.id, dlIdx)); return }
        openChapter(st, i, { fromUser: true }); if (!st.isNovel && st.tocOpen) toggleToc(st)
      },
    }, h('span', { class: 'rd-toc-no' }, String(chNo(st, i))), h('span', { class: 'rd-toc-name' }, chapterLabel(st.chapters[i])),
    done ? h('span', { class: 'rd-toc-dl', 'data-role': 'chapter-downloaded', title: '已下载，点击离线阅读' }, '已下载') : null)
    st.tocList.append(b)
  }
  const curEl = st.tocList.querySelector('.rd-toc-item.is-active')
  if (curEl && st.tocOpen) { try { curEl.scrollIntoView({ block: 'center' }) } catch { /* 忽略 */ } }
}

// ---- 章节加载 -------------------------------------------------------------------------------------------------------------
function saveResume(st, force) {
  if (!st.item || st.currentCh < 0) return
  const now = Date.now()
  if (!force && now - (st.resumeAt || 0) < 600) return
  st.resumeAt = now
  let resume
  if (st.isNovel) resume = { ch: st.currentCh, pct: Math.round(clamp(st.novelPct || 0, 0, 1) * 1000) / 1000 }
  else resume = { ch: st.currentCh, page: st.page || 0, total: (st.pages || []).length }
  st.item.resume = { ...resume, at: now }
  if (st.resolved && st.route.provider !== 'local' && st.route.provider !== 'offline') {
    saveSourceResume(st.item.key, st.resolved.sourceId, st.resolved.mediaId, resume)
  }
  api('lib:resume', { key: st.item.key, resume }).catch(() => {})
}

function noteChapterOpened(st, idx) {
  if (!st.item || !st.resolved) return
  if (st.route.provider === 'local' || st.route.provider === 'offline') return
  const entry = markSourceOpened(st.item.key, st.resolved.sourceId, st.resolved.mediaId, idx)
  const count = entry.opened.length
  st.item = { ...st.item, progress: count }
  syncLibraryProgress(st.item.key, count).then((saved) => {
    if (!saved || st.destroyed || !st.item) return
    st.item = { ...st.item, ...saved }
  }).catch(() => {})
}

function finishChapter(st) {
  if (st.chDone || st.currentCh < 0) return
  st.chDone = true
  saveResume(st, true)
  st.endBar?.classList.add('is-visible')
}

async function openChapter(st, idx, { page = 0, pct = 0, fromResume = false, fromUser = false } = {}) {
  if (!st.chapters || idx < 0 || idx >= st.chapters.length || st.busy) return
  st.busy = true
  st.currentCh = idx
  st.chDone = false
  st.page = 0
  st.novelPct = 0
  st.pages = []
  st.lastCue = null
  noteChapterOpened(st, idx)
  if (st.resumeTimer) { clearTimeout(st.resumeTimer); st.resumeTimer = 0 }
  const c = st.chapters[idx]
  const unit = st.isNovel ? '章' : '话'
  const no = chNo(st, idx)
  const posText = st.route.provider === 'offline' ? `第 ${no} ${unit}` : `第 ${no} / ${st.chapters.length} ${unit}`
  st.elTitle.textContent = `${st.detail.title || st.item.title}`
  st.elSub.textContent = `${st.resolved.sourceName}${st.resolved.sourceLang ? ` · ${st.resolved.sourceLang}` : ''} · ${posText} · ${chapterLabel(c)}`
  st.root.dataset.chapter = String(idx)
  st.content.replaceChildren()
  setCenter(st, 'loading', `正在加载第 ${no} ${unit}…`)
  syncTopButtons(st)
  renderToc(st)
  try {
    if (st.isNovel) await loadNovelChapter(st, c, { pct, fromResume })
    else await loadMangaChapter(st, c, { page, fromResume })
  } catch (e) {
    if (st.destroyed) return
    st.busy = false
    setCenter(st, 'error', friendlyError(e))
    return
  }
  if (st.destroyed) return
  st.busy = false
  if (fromUser && st.isNovel) { try { st.novelScroll.scrollTop = 0 } catch { /* 忽略 */ } }
}

function stepChapter(st, delta) {
  const next = (st.currentCh || 0) + delta
  if (next < 0 || next >= (st.chapters || []).length) return
  openChapter(st, next, { page: 0, pct: 0 })
}

// ---- 漫画 -----------------------------------------------------------------------------------------------------------------
async function loadMangaChapter(st, chapter, { page = 0, fromResume = false } = {}) {
  let urls
  const chIdx = st.currentCh
  const cached = st.preloadMap && st.preloadMap.get(chIdx)
  if (cached && cached.length) urls = cached
  else if (st.route.provider === 'local') {
    urls = await api('local:pages', { file: chapter.file, path: chapter.file })
  } else if (st.route.provider === 'offline') {
    urls = await api('dl:pages', { id: st.route.id, index: chapter.sourceIndex != null ? chapter.sourceIndex : chapter.index })
  } else {
    const pages = await api('ext:pages', { sourceId: st.resolved.sourceId, chapter })
    urls = (Array.isArray(pages) ? pages : []).map((p) => (typeof p === 'string' ? p : p && p.url)).filter(Boolean)
  }
  if (st.destroyed) return
  urls = (urls || []).filter(Boolean)
  if (!urls.length) throw new Error(st.route.provider === 'local' ? '这个本地文件里没有找到漫画图片' : '这个源没有返回漫画页面图片')
  st.pages = urls
  setCenter(st, 'hidden')
  st.root.dataset.state = 'ready'
  const startPage = fromResume ? clamp(page, 0, urls.length - 1) : clamp(page, 0, urls.length - 1)
  renderManga(st, urls, startPage, { fromResume })
  prefetchNextManga(st, chIdx + 1)
}
// 章节预加载：当前章节渲染完成后，后台取下一话的图片地址列表（只预取地址，不渲染）
function prefetchNextManga(st, nextIdx) {
  if (!st.prefs.preload || st.route.provider === 'local' || st.route.provider === 'offline') return
  if (!st.chapters || nextIdx < 0 || nextIdx >= st.chapters.length) return
  if (!st.preloadMap) st.preloadMap = new Map()
  if (st.preloadMap.has(nextIdx)) return
  const c = st.chapters[nextIdx]
  st.preloadMap.set(nextIdx, []) // 占位防重复
  const sourceId = st.resolved && st.resolved.sourceId
  if (!sourceId) return
  api('ext:pages', { sourceId, chapter: c }).then((pages) => {
    if (st.destroyed) return
    const urls = (Array.isArray(pages) ? pages : []).map((p) => (typeof p === 'string' ? p : p && p.url)).filter(Boolean)
    if (urls.length) st.preloadMap.set(nextIdx, urls); else st.preloadMap.delete(nextIdx)
  }).catch(() => { try { st.preloadMap.delete(nextIdx) } catch { /* 忽略 */ } })
}

function renderManga(st, urls, startPage, { fromResume = false } = {}) {
  if (st.mangaKey) st.mangaKey()
  const webtoon = st.prefs.mangaMode === 'webtoon'
  const content = st.content
  content.replaceChildren()

  st.pageIndicator = h('span', { class: 'rd-page-ind' }, `1 / ${urls.length}`)
  st.pageBar = h('div', { class: 'rd-pagebar' },
    h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'prev-page', onclick: () => flipPage(st, -1) }, icon('left', 15), h('span', null, '上一页')),
    st.pageIndicator,
    h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'next-page', onclick: () => flipPage(st, 1) }, h('span', null, '下一页'), icon('right', 15)))

  st.endBar = h('div', { class: 'rd-end' },
    h('span', { class: 'rd-end-text' }, `第 ${chNo(st, st.currentCh)} ${'话'} 读完`),
    h('div', { class: 'rd-end-actions' },
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'end-prev', onclick: () => stepChapter(st, -1) }, '上一话'),
      st.currentCh + 1 < st.chapters.length
        ? h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'end-next', onclick: () => stepChapter(st, 1) }, '下一话 →')
        : h('span', { class: 'rd-end-done' }, '已经是最后一话')))

  if (webtoon) {
    const scroll = h('div', { class: 'rd-strip' })
    urls.forEach((u, i) => {
      scroll.append(h('div', { class: 'rd-strip-item', 'data-page': String(i) },
        h('img', { src: u, alt: `第 ${i + 1} 页`, loading: i < 3 ? 'eager' : 'lazy', draggable: 'false', onerror: (e) => { e.target.closest('.rd-strip-item')?.classList.add('is-broken'); e.target.style.display = 'none' } })))
    })
    scroll.append(st.endBar)
    st.novelScroll = null
    st.singleImg = null
    st.pairImg = null
    st.singleEl = null
    content.append(scroll)
    content.classList.add('is-webtoon')
    st.page = startPage
    const goPage = () => {
      if (!scroll.isConnected) return // 旧章节的滚动回调 / rAF 不能再记到新章节头上
      const max = scroll.scrollHeight - scroll.clientHeight
      const pct = max > 2 ? clamp(scroll.scrollTop / max, 0, 1) : 0
      const mid = scroll.scrollTop + scroll.clientHeight * 0.45
      const items = scroll.querySelectorAll('.rd-strip-item')
      let cur = 0
      for (const el of items) { if (el.offsetTop <= mid) cur = Number(el.dataset.page) || 0; else break }
      st.page = cur
      st.pageIndicator.textContent = `${cur + 1} / ${urls.length}`
      if (pct >= 0.96 || (max <= 2 && st.scrollPoked)) finishChapter(st)
      saveResume(st, false)
    }
    st.scrollPoke = () => { st.scrollPoked = true; saveResume(st, true); if (scroll.scrollHeight - scroll.clientHeight <= 2) finishChapter(st) }
    scroll.addEventListener('click', () => { if (scroll.isConnected && scroll.scrollHeight - scroll.clientHeight <= 2) finishChapter(st) })
    scroll.addEventListener('scroll', goPage, { passive: true })
    st.mangaKey = () => { /* DOM 移除即释放 */ }
    requestAnimationFrame(() => {
      if (st.destroyed) return
      const target = scroll.querySelector(`.rd-strip-item[data-page="${startPage}"]`)
      if (startPage > 0 && target) {
        scroll.scrollTop = Math.max(0, target.offsetTop - 8)
        if (fromResume) toast(`已从第 ${startPage + 1} 页继续阅读`)
      }
      goPage()
    })
  } else {
    const isDouble = st.prefs.mangaMode === 'double'
    const mkImg = (cls, alt) => h('img', { class: cls, src: urls[startPage], alt, draggable: 'false', onerror: () => { st.imgBroken = true; toast('这一页图片加载失败，翻到下一页试试') } })
    const img = mkImg('rd-page-img', `第 ${startPage + 1} 页`)
    const pairImg = isDouble ? mkImg('rd-page-img rd-pair-img', `第 ${startPage + 2} 页`) : null
    const single = h('div', { class: 'rd-single' + (st.prefs.mangaFit === 'width' ? ' is-width' : '') + (isDouble ? ' is-double' : '') },
      h('div', { class: 'rd-page-pair' }, img, pairImg),
      h('button', { class: 'rd-zone is-left', type: 'button', 'aria-label': '上一页', onclick: () => flipPage(st, -1) }),
      h('button', { class: 'rd-zone is-right', type: 'button', 'aria-label': '下一页', onclick: () => flipPage(st, 1) }))
    content.append(single)
    content.classList.remove('is-webtoon')
    st.singleImg = img
    st.pairImg = pairImg
    st.singleEl = single
    st.novelScroll = null
    st.mangaKey = null
    setPage(st, startPage, { fromResume })
    applyMangaTransform(st)
    requestAnimationFrame(() => { if (!st.destroyed) st.singleEl?.classList.add('is-ready') })
  }
  content.append(st.pageBar)
  st.pageBar.classList.toggle('is-hidden', false)
  if (st.chDone) st.endBar.classList.add('is-visible')
}

function setPage(st, p, { fromResume = false } = {}) {
  const n = (st.pages || []).length
  if (!n) return
  const next = clamp(p, 0, n - 1)
  st.page = next
  const dbl = st.prefs.mangaMode === 'double' && st.pairImg
  if (st.pageIndicator) st.pageIndicator.textContent = dbl ? `${next + 1}${next + 1 < n ? `–${next + 2}` : ''} / ${n}` : `${next + 1} / ${n}`
  if (st.singleImg) st.singleImg.src = st.pages[next]
  if (st.pairImg) {
    if (next + 1 < n) { st.pairImg.style.display = ''; st.pairImg.src = st.pages[next + 1] } else { st.pairImg.style.display = 'none' }
  }
  if (st.singleEl) st.singleEl.classList.toggle('at-first', next <= 0)
  if (fromResume && next > 0) toast(`已从第 ${next + 1} 页继续阅读`)
  saveResume(st, true)
  if (next >= n - 1) finishChapter(st)
}

function flipPage(st, delta) {
  if (st.prefs.mangaMode === 'webtoon') return
  const n = (st.pages || []).length
  const cur = st.page || 0
  const step = st.prefs.mangaMode === 'double' ? 2 : 1
  const next = cur + delta * step
  if (next < 0) { toast('已经是第一页'); return }
  if (next >= n) { finishChapter(st); toast('已经是最后一页，点「下一话」继续'); return }
  setPage(st, next)
}

function setMangaMode(st, mode) {
  if (st.prefs.mangaMode === mode) return
  const curPage = st.page || 0
  st.prefs.mangaMode = mode
  st.prefs.dualPage = mode === 'double'
  saveReaderPrefs(st)
  syncTopButtons(st)
  if (st.pages && st.pages.length) renderManga(st, st.pages, curPage, {})
}

function toggleFit(st) {
  st.prefs.mangaFit = st.prefs.mangaFit === 'width' ? 'contain' : 'width'
  saveReaderPrefs(st)
  syncTopButtons(st)
  if (st.singleEl) st.singleEl.classList.toggle('is-width', st.prefs.mangaFit === 'width')
}

// ---- 小说 -----------------------------------------------------------------------------------------------------------------
function renderNovelPrefs(st) {
  const box = st.novelPrefsEl
  if (!box) return
  box.classList.toggle('is-open', !!st.prefsOpen)
  if (!st.isNovel) return
  const np = st.prefs.novel
  const mk = (label, val, onClick) => h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: onClick }, h('span', null, label))
  const themeBtns = Object.entries(NOVEL_THEMES).map(([id, t]) => h('button', {
    class: 'seg-btn' + (np.theme === id ? ' is-active' : ''), type: 'button', 'data-theme': id,
    onclick: () => { np.theme = id; saveReaderPrefs(st); applyNovelStyle(st); renderNovelPrefs(st) },
  }, t.name))
  box.replaceChildren(
    h('div', { class: 'rd-pref-row' }, h('span', { class: 'rd-pref-label' }, '字号'), mk('A−', 'sm', () => { np.size = clamp(np.size - 1, 14, 28); saveReaderPrefs(st); applyNovelStyle(st); renderNovelPrefs(st) }), h('span', { class: 'rd-pref-val' }, `${np.size}px`), mk('A+', 'lg', () => { np.size = clamp(np.size + 1, 14, 28); saveReaderPrefs(st); applyNovelStyle(st); renderNovelPrefs(st) })),
    h('div', { class: 'rd-pref-row' }, h('span', { class: 'rd-pref-label' }, '行距'), mk('紧', 'tighter', () => { np.line = clamp(Math.round((np.line - 0.1) * 10) / 10, 1.4, 2.6); saveReaderPrefs(st); applyNovelStyle(st); renderNovelPrefs(st) }), h('span', { class: 'rd-pref-val' }, String(np.line)), mk('松', 'looser', () => { np.line = clamp(Math.round((np.line + 0.1) * 10) / 10, 1.4, 2.6); saveReaderPrefs(st); applyNovelStyle(st); renderNovelPrefs(st) })),
    h('div', { class: 'rd-pref-row' }, h('span', { class: 'rd-pref-label' }, '版心'), mk('窄', 'narrow', () => { const cur = Math.min(4000, Math.max(520, np.width || Math.round(st.novelBody?.clientWidth || 720))); np.width = Math.min(4000, Math.max(520, cur - 60)); saveReaderPrefs(st); applyNovelStyle(st); renderNovelPrefs(st) }), h('span', { class: 'rd-pref-val' }, np.width > 0 ? `${np.width}px` : '铺满'), mk('宽', 'wide', () => { const cur = Math.min(4000, Math.max(520, np.width || Math.round(st.novelBody?.clientWidth || 720))); np.width = Math.min(4000, cur + 60); saveReaderPrefs(st); applyNovelStyle(st); renderNovelPrefs(st) })),
    h('div', { class: 'rd-pref-row' }, h('span', { class: 'rd-pref-label' }, '底色'), h('div', { class: 'seg', role: 'group', 'aria-label': '阅读底色' }, ...themeBtns)),
    h('div', { class: 'rd-pref-row' }, h('span', { class: 'rd-pref-label' }, '章节进度条'),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'toggle-progress', onclick: () => { np.progressBar = !np.progressBar; saveReaderPrefs(st); renderNovelPrefs(st); if (st.currentCh >= 0) openChapter(st, st.currentCh, { pct: st.novelPct || 0 }) } }, np.progressBar !== false ? '显示中' : '已隐藏')),
    h('div', { class: 'rd-pref-row' }, h('span', { class: 'rd-pref-label' }, '长章分页'),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'toggle-paginate', onclick: () => { np.paginate = !np.paginate; saveReaderPrefs(st); renderNovelPrefs(st); if (st.currentCh >= 0) openChapter(st, st.currentCh, { pct: st.novelPct || 0 }) } }, np.paginate ? '已开启（每 40 段一屏）' : '关闭（连续滚动）')))
}

function applyNovelStyle(st) {
  const np = st.prefs.novel
  const t = NOVEL_THEMES[np.theme] || NOVEL_THEMES.default
  if (st.novelScroll) {
    st.novelScroll.style.background = t.bg || ''
    st.novelScroll.style.color = t.fg || ''
  }
  if (st.novelBody) {
    st.novelBody.style.maxWidth = np.width > 0 ? `${np.width}px` : 'none'
    st.novelBody.style.fontSize = `${np.size}px`
    st.novelBody.style.lineHeight = String(np.line)
    st.novelBody.style.color = t.fg || ''
  }
}

async function loadNovelChapter(st, chapter, { pct = 0, fromResume = false } = {}) {
  let html = ''
  if (st.route.provider === 'local') {
    if (chapter.href) html = await api('epub:chapter', { path: chapter.file, href: chapter.href })
    else {
      const r = await api('local:txtChapter', { path: chapter.file, index: chapter.txtIndex != null ? chapter.txtIndex : chapter.index })
      html = (r && r.html) || ''
    }
  } else if (st.route.provider === 'offline') {
    const r = await api('dl:chapterText', { id: st.route.id, index: chapter.sourceIndex != null ? chapter.sourceIndex : chapter.index })
    html = (r && r.html) || ''
  } else {
    const r = await api('ext:chapterText', { sourceId: st.resolved.sourceId, chapter })
    html = (r && r.html) || ''
  }
  if (st.destroyed) return
  if (!html.trim()) throw new Error(st.route.provider === 'local' ? '这个本地文件没有可显示的正文' : '这个源没有返回正文内容')
  setCenter(st, 'hidden')
  st.root.dataset.state = 'ready'
  renderNovel(st, html, { pct, fromResume })
}

function renderNovel(st, html, { pct = 0, fromResume = false } = {}) {
  const scroll = h('div', { class: 'rd-novel-scroll' })
  const body = h('article', { class: 'rd-novel-body' })
  body.innerHTML = html
  st.endBar = h('div', { class: 'rd-end is-visible' },
    h('span', { class: 'rd-end-text' }, '— 本章完 —'),
    h('div', { class: 'rd-end-actions' },
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'end-prev', onclick: () => stepChapter(st, -1) }, '上一章'),
      st.currentCh + 1 < st.chapters.length
        ? h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'end-next', onclick: () => stepChapter(st, 1) }, '下一章 →')
        : h('span', { class: 'rd-end-done' }, '已经是最后一章')))
  scroll.append(body, st.endBar)
  st.content.replaceChildren(scroll)
  st.content.classList.remove('is-webtoon')
  st.novelScroll = scroll
  st.novelBody = body
  st.pages = []
  st.applyStyle = () => applyNovelStyle(st)
  applyNovelStyle(st)
  st.chPctEl = h('span', { class: 'rd-pct' }, '0%')
  st.novelSlider = h('input', {
    class: 'rd-novel-range', type: 'range', min: '0', max: '1000', step: '1', value: String(Math.round(clamp(pct, 0, 1) * 1000)), 'aria-label': '章节进度', 'data-role': 'novel-progress',
    oninput: (e) => {
      const max = scroll.scrollHeight - scroll.clientHeight
      if (max > 2) scroll.scrollTop = (Number(e.target.value) / 1000) * max
    },
  })
  const footKids = []
  if (st.prefs.novel.progressBar !== false) footKids.push(st.chPctEl, st.novelSlider)
  st.sliceBar = h('div', { class: 'rd-slice-bar', style: { display: 'none' } })
  footKids.push(st.sliceBar)
  st.content.append(h('div', { class: 'rd-novel-foot' }, ...footKids))

  // 长章分页：超过 40 个块时按 40 块一屏显示（可选）
  const kids = Array.from(body.children)
  const PAGE_SIZE = 40
  const paged = st.prefs.novel.paginate && kids.length > PAGE_SIZE
  st.novelPaged = paged ? { total: Math.ceil(kids.length / PAGE_SIZE), cur: 0, kids } : null
  const paintSlice = (idx) => {
    if (!st.novelPaged) return
    const pg = st.novelPaged
    pg.cur = clamp(idx, 0, pg.total - 1)
    pg.kids.forEach((el, i) => { el.style.display = (i >= pg.cur * PAGE_SIZE && i < (pg.cur + 1) * PAGE_SIZE) ? '' : 'none' })
    st.sliceBar.style.display = 'flex'
    st.sliceBar.replaceChildren(
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', disabled: pg.cur <= 0 ? true : null, onclick: () => { paintSlice(pg.cur - 1); scroll.scrollTop = 0 } }, '上一屏'),
      h('span', { class: 'rd-pct' }, `第 ${pg.cur + 1} / ${pg.total} 屏`),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', disabled: pg.cur >= pg.total - 1 ? true : null, onclick: () => { paintSlice(pg.cur + 1); scroll.scrollTop = 0 } }, '下一屏'))
  }
  if (paged) {
    const target = Math.min(st.novelPaged.total - 1, Math.floor(clamp(pct, 0, 1) * st.novelPaged.total))
    paintSlice(target)
  }

  let raf = 0
  const onScroll = () => {
    if (raf) return
    raf = requestAnimationFrame(() => {
      raf = 0
      if (st.destroyed || !st.novelScroll) return
      const max = scroll.scrollHeight - scroll.clientHeight
      let p
      if (st.novelPaged) {
        const pg = st.novelPaged
        const inSlice = max > 2 ? clamp(scroll.scrollTop / max, 0, 1) : 1
        p = clamp((pg.cur + inSlice) / pg.total, 0, 1)
      } else p = max > 2 ? clamp(scroll.scrollTop / max, 0, 1) : 0
      st.novelPct = p
      if (st.chPctEl) st.chPctEl.textContent = max > 2 || st.novelPaged ? `已读 ${Math.round(p * 100)}%` : '本章已完整显示'
      if (st.novelSlider) st.novelSlider.value = String(Math.round(p * 1000))
      if (!st.novelPaged && max > 2 && p >= 0.95) finishChapter(st)
      if (st.novelPaged && st.novelPaged.cur >= st.novelPaged.total - 1 && (max <= 2 || p >= 0.999)) finishChapter(st)
      saveResume(st, false)
    })
  }
  scroll.addEventListener('scroll', onScroll, { passive: true })
  st.novelOnScroll = onScroll

  requestAnimationFrame(() => {
    if (st.destroyed) return
    const max = scroll.scrollHeight - scroll.clientHeight
    st.novelPct = max > 2 || st.novelPaged ? clamp(pct, 0, 1) : 0
    if (st.novelPaged) {
      // 已按 pct 定位到对应分屏
    } else if (max > 2 && pct > 0) {
      scroll.scrollTop = pct * max
      if (st.chPctEl) st.chPctEl.textContent = `已读 ${Math.round(pct * 100)}%`
      if (fromResume && pct > 0.02) toast(`已回到上次阅读位置（第 ${chNo(st, st.currentCh)} 章 · ${Math.round(pct * 100)}%）`)
    }
    if (max <= 2 && fromResume) { /* 短章无滚动：停在顶部即可，点下一章记进度 */ }
    saveResume(st, true)
  })
}

// ---- 换源弹窗（漫画 / 小说共用） -----------------------------------------------------------------------------------------
function openSrcModal(st) {
  const type = srcTypeOf(st.route.section)
  st.src = { pick: null, query: (st.detail && st.detail.title) || '', results: [], loading: false, busy: false, error: '', list: null }
  st.srcModal.classList.add('is-open')
  st.srcModal.replaceChildren(h('div', { class: 'om-modal-card pl-src-card' },
    h('div', { class: 'om-modal-head' }, h('span', null, '换源'),
      h('button', { class: 'pl-btn', type: 'button', 'aria-label': '关闭', onclick: () => closeSrcModal(st) }, icon('x', 16))),
    h('div', { class: 'om-modal-body' }, h('div', { class: 'pl-src-loading' }, '正在读取已安装的源…'))))
  installedSources(type).then((list) => {
    if (st.destroyed || !st.srcModal.classList.contains('is-open')) return
    st.src.list = list
    if (!list.length) {
      st.srcModal.querySelector('.om-modal-body').replaceChildren(
        h('div', { class: 'pl-src-empty' }, `还没有安装${modeLabel(st.route.section)}源。`),
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', onclick: () => { closeSrcModal(st); go('#/settings') } }, '去设置安装源 →'))
      return
    }
    if (st.resolved) st.src.pick = st.resolved.sourceId
    renderSrcModal(st)
  }).catch((e) => {
    const b = st.srcModal.querySelector('.om-modal-body')
    if (b) b.textContent = `读取源列表失败：${friendlyError(e)}`
  })
}
function closeSrcModal(st) { st.srcModal.classList.remove('is-open'); st.srcModal.replaceChildren() }
function renderSrcModal(st) {
  const s = st.src
  const body = st.srcModal.querySelector('.om-modal-body')
  if (!body) return
  const srcList = h('div', { class: 'pl-src-list' }, ...(s.list || []).map((src) => h('button', {
    class: 'pl-src-item' + (s.pick === src.id ? ' is-active' : '') + (st.resolved && st.resolved.sourceId === src.id ? ' is-current' : ''),
    type: 'button', 'data-src-id': src.id,
    onclick: () => { s.pick = src.id; s.results = []; s.error = ''; renderSrcModal(st) },
  },
  h('span', { class: 'pl-src-item-name' }, src.name || src.id),
  h('span', { class: 'tk-badge' }, src.lang || '?'),
  st.resolved && st.resolved.sourceId === src.id ? h('span', { class: 'tk-badge is-on' }, '当前') : null,
  h('span', { class: 'pl-src-item-kind' }, runtimeLabel(src)))))
  const searchRow = h('div', { class: 'pl-src-search' },
    h('input', { class: 'input', type: 'text', placeholder: '输入标题搜索', value: s.query, oninput: (e) => { s.query = e.target.value } }),
    h('button', { class: 'btn btn-accent btn-sm', type: 'button', disabled: s.busy || !s.pick, onclick: () => doSrcModalSearch(st) }, s.busy ? '搜索中…' : '搜索'))
  const results = h('div', { class: 'pl-src-results' })
  if (s.loading) results.append(h('div', { class: 'pl-src-loading' }, '正在搜索…'))
  else if (s.results.length) {
    for (const r of s.results.slice(0, 30)) {
      results.append(h('button', { class: 'pl-src-result', type: 'button', title: r.title, onclick: () => pickSrcModalResult(st, r) },
        h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(r.title || '?').slice(0, 1)),
        r.cover ? h('img', { src: r.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null,
        h('span', { class: 'pl-src-result-title' }, r.title || '未命名')))
    }
  } else results.append(h('div', { class: 'pl-src-loading' }, s.searched ? '这个源里没有搜到结果，换个关键词试试。' : '选一个源，点「搜索」后挑一个条目。'))
  body.replaceChildren(
    h('div', { class: 'pl-src-note' }, '手动选过的源会被记住：下次打开这部作品直接用这个源，自动匹配时也会优先它。'),
    srcList, searchRow, s.error ? h('div', { class: 'form-error' }, s.error) : '', results)
}
async function doSrcModalSearch(st) {
  const s = st.src
  const src = (s.list || []).find((x) => x.id === s.pick)
  const query = String(s.query || '').trim()
  if (!src) { s.error = '先选一个源'; renderSrcModal(st); return }
  if (!query) { s.error = '请输入搜索关键词'; renderSrcModal(st); return }
  s.busy = true; s.loading = true; s.searched = false; s.results = []; s.error = ''
  renderSrcModal(st)
  try {
    const r = await api('ext:browse', { sourceId: src.id, kind: 'search', query })
    if (st.destroyed) return
    s.results = (r && r.list) || []
    s.searched = true
  } catch (e) { s.error = `搜索失败：${friendlyError(e)}` }
  s.busy = false; s.loading = false
  if (!st.destroyed) renderSrcModal(st)
}
async function pickSrcModalResult(st, r) {
  const s = st.src
  const src = (s.list || []).find((x) => x.id === s.pick)
  if (!src || !st.item) return
  s.busy = true; s.error = ''
  renderSrcModal(st)
  try {
    const res = await pinSource(st.item, src, r)
    if (st.destroyed) return
    closeSrcModal(st)
    toast(`已换到「${src.name}」，并记住这个源`)
    applyResolved(st, res, { initial: false })
  } catch (e) {
    s.busy = false; s.error = `换源失败：${friendlyError(e)}`
    if (!st.destroyed) renderSrcModal(st)
  }
}

// ---- 离线缓存当前话 / 章（阶段 5） -----------------------------------------------------------------------------------------
function downloadCurrent(st) {
  if (st.localish || !st.item || st.currentCh < 0 || !st.chapters || !st.chapters.length) return
  const idx = st.currentCh
  openDownloadDialog({
    mode: st.route.section, workKey: st.item.key,
    title: st.detail.title || st.item.title, cover: st.item.cover || st.detail.cover || '',
    sourceId: st.resolved.sourceId, sourceName: st.resolved.sourceName, sourceMediaId: st.resolved.mediaId || '',
    chapters: st.chapters, prefillIndices: [idx], currentIndex: idx,
    media: mediaOfDetail(st.detail || { title: st.detail.title || st.item.title, id: st.route.id, provider: st.route.provider }),
    progress: Number(st.item.progress) || 0,
  })
}

// ---- 键盘 -----------------------------------------------------------------------------------------------------------------
function blurInside(rootEl) {
  const ae = document.activeElement
  if (ae && rootEl && rootEl.contains(ae) && typeof ae.blur === 'function') { try { ae.blur() } catch { /* 忽略 */ } }
}
function bindKeys(st) {
  st.onKey = (e) => {
    if (st.destroyed) return
    const tag = (e.target && e.target.tagName) || ''
    if (e.key === 'Escape') {
      // 浮层优先：全屏先交浏览器退出；换源弹窗 / 目录 / 阅读设置依次关闭；输入框聚焦时不触发返回
      if (document.fullscreenElement) return
      if (st.srcModal && st.srcModal.classList.contains('is-open')) { e.preventDefault(); closeSrcModal(st); blurInside(st.srcModal); return }
      if (st.tocOpen) { e.preventDefault(); toggleToc(st); return }
      if (st.prefsOpen) { e.preventDefault(); st.prefsOpen = false; renderNovelPrefs(st); blurInside(st.novelPrefsEl); return }
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable)) return
      const back = st.root && st.root.querySelector('[data-act="back"]')
      if (back) { e.preventDefault(); back.click() }
      return
    }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return
    if (st.root.dataset.state !== 'ready') return
    if (!st.isNovel) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); flipPage(st, -1) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); flipPage(st, 1) }
    } else if (st.novelScroll) {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { /* 交给原生滚动 */ }
      else if (e.key === ' ') { e.preventDefault(); st.novelScroll.scrollBy({ top: st.novelScroll.clientHeight * 0.85, behavior: 'smooth' }) }
    }
  }
  window.addEventListener('keydown', st.onKey)
}

// ---- 入口与清理 -----------------------------------------------------------------------------------------------------------
export function readView(route) {
  const key = routeKeyOf(route)
  let st = READ.get(key)
  if (!st) {
    st = {
      route, key, destroyed: false, root: null,
      prefs: loadReaderPrefs(), prefsOpen: false, tocOpen: false, tocQuery: '',
      currentCh: -1, chapters: [], pages: [], page: 0, novelPct: 0, chDone: false, busy: false,
      preloadMap: new Map(), marksOpen: false,
      resumeAt: 0, errTitle: '', errCode: '', src: null,
    }
    st.isNovel = route.section === 'novel'
    READ.set(key, st)
    build(st)
    st.onDlWork = (e) => {
      const ev = e.detail || {}
      if (ev.type === 'progress' && ev.state === 'downloading') return
      refreshDlWork(st)
    }
    window.addEventListener('om:dl', st.onDlWork)
    startRead(st)
  }
  return st.root
}

export function disposeRead() {
  for (const st of READ.values()) {
    st.destroyed = true
    window.removeEventListener('keydown', st.onKey)
    if (st.onDlWork) window.removeEventListener('om:dl', st.onDlWork)
    try { saveResume(st, true) } catch { /* 忽略 */ }
  }
  READ.clear()
}