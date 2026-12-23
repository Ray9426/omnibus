// 作品详情页（第十二轮：模块化磁贴网格）
// 11 个模块按「设置 → 详情页 → 模块与顺序」里的顺序 / 开关 / 列×行占位排成网格：每块定宽定高、超出块内滚动、空数据保留纯文字占位。
// 支持三种来源：目录源（Bangumi / AniList / MAL）、本地导入（provider=local）、离线下载（provider=offline）。
import { h, S, api, toast, requestRender, go, backInChain } from '../core.js'
import { icon } from '../icons.js'
import { D, loadShelf, friendlyError, statusLabel, unitLabel, STATUS_ORDER } from '../data.js'
import { C, metaName, fmtScore, fmtCount, modeLabel, unitOf, workOf, workCard, workGridNode, shelfEntryFor, addedBadge, bindWorkLongPress } from '../catalog.js'
import { mediaOfDetail } from '../sources.js'
import { openDownloadDialog, offlineHref } from '../download-dialog.js'
import {
  ensureDetailSource, isOnlineDetail, detailPlayLabel, sourceRowNode, sourceDirNode, detailSourceContext,
} from '../detail-source.js'
import { toggleAvatarPreview } from '../avatar-preview.js'
import { normalizeDetailLayout, detailBlockDef, DETAIL_GRID_COLS, detailRowsPx } from '../detail-layout.js'
import {
  ORIGIN_LABEL, FREQ_OPTIONS, PUB_OPTIONS, PUB_LABEL, LANG_OPTIONS, LANG_LABEL,
  shelfCategories, saveShelfCategories, newCategoryId, shelfFieldsFromDetail,
} from '../shelf-common.js'

// 每个详情页的临时界面状态：每集简介展开集合、移出库二次确认（展开全部已取消，全部全量渲染 + 块内滚动）
const UI = {} // key → { openEps:Set, delConfirm }
function uiOf(key) {
  if (!UI[key]) UI[key] = { openEps: new Set(), delConfirm: false }
  return UI[key]
}

// 「本地下载」块选中的下载来源（记录 id）：本次运行内切过就记住，下次打开直接沿用；重启后回到最近下载完成的那个源
const LOCAL_PICK = new Map() // workKey → dl work id

const keyOf = (route) => `${route.section}|${route.provider}|${route.id}`

function findLib(route) {
  return (D.items || []).find((i) => i.mode === route.section && (
    (i.src === route.provider && String(i.mediaId) === String(route.id)) ||
    (i.ids && i.ids[route.provider] != null && String(i.ids[route.provider]) === String(route.id))
  )) || null
}

function mergeDItem(saved) {
  if (!saved || !saved.key) return
  const idx = (D.items || []).findIndex((i) => i.key === saved.key)
  if (idx >= 0) D.items[idx] = { ...D.items[idx], ...saved }
}

async function fetchDetail(route) {
  if (route.provider === 'offline') return await api('dl:detail', { id: route.id })
  if (route.provider === 'local') {
    const r = await api('local:detail', { section: route.section, id: route.id })
    return { ...r, provider: 'local', mode: route.section }
  }
  return await api('catalog:detail', { provider: route.provider, mode: route.section, id: route.id })
}

async function loadDetail(route) {
  const key = keyOf(route)
  let st = C.detail[key]
  if (st && (st.loading || st.data)) return
  if (!st) st = C.detail[key] = { loading: true, data: null, error: '' }
  st.loading = true
  st.error = ''
  requestRender()
  try {
    const data = await fetchDetail(route)
    st.data = data
    if (data && data.comments && typeof data.comments === 'object') {
      if (data.comments.moreError === undefined) data.comments.moreError = ''
      if (data.comments.loadingMore === undefined) data.comments.loadingMore = false
    }
  } catch (e) {
    st.error = friendlyError(e)
  }
  st.loading = false
  requestRender()
}

function retryDetail(route) {
  const key = keyOf(route)
  const st = C.detail[key]
  if (st) { st.error = ''; st.loading = false; st.data = null }
  loadDetail(route)
}

function libraryMatch(d) {
  return findLib({ section: d.mode, provider: d.provider, id: d.id })
}

function saveFields(d) {
  return {
    mode: d.mode, src: d.provider, mediaId: String(d.id),
    title: d.title, titleNative: (d.titleAlt && d.titleAlt[0]) || '', cover: d.cover || '',
    total: d.total || 0,
    ...shelfFieldsFromDetail(d),
  }
}

async function addToLibrary(d) {
  try {
    await api('lib:save', { ...saveFields(d), status: 'none' })
    await loadShelf()
    toast(`已加入${modeLabel(d.mode)}库`)
    requestRender()
  } catch (e) {
    toast(`加入失败：${friendlyError(e)}`)
  }
}

// 开始观看 / 继续观看（或 开始阅读 / 继续阅读）：本地库里没有就先悄悄加入，再跳到播放 / 阅读页
async function openPlay(d) {
  try {
    if (d.provider === 'local' || d.provider === 'offline') {
      const act = d.mode === 'anime' ? 'watch' : 'read'
      go(`#/${d.mode}/${act}/${d.provider}/${encodeURIComponent(d.id)}`)
      return
    }
    if (!libraryMatch(d)) {
      await api('lib:save', { ...saveFields(d), status: 'none' })
      await loadShelf()
    }
    const act = d.mode === 'anime' ? 'watch' : 'read'
    go(`#/${d.mode}/${act}/${d.provider}/${encodeURIComponent(d.id)}`)
  } catch (e) {
    toast(`打开失败：${friendlyError(e)}`)
  }
}

// 详情页入口 → 统一下载弹窗（在线作品；库里没有就先悄悄加入库，和「开始观看」一致）
async function downloadFromDetail(d, srcState) {
  try {
    let libItem = libraryMatch(d)
    if (!libItem) {
      await api('lib:save', { ...saveFields(d), status: 'none' })
      await loadShelf()
      libItem = libraryMatch(d)
    }
    if (!libItem) throw new Error('无法建立本地库记录')
    openDownloadDialog({
      mode: d.mode, workKey: libItem.key, title: d.title || libItem.title || '未命名', cover: d.cover || libItem.cover || '',
      media: mediaOfDetail(d), progress: Number(libItem.progress) || 0, prefillIndices: [],
      ...(srcState && detailSourceContext(srcState) ? {
        sourceId: detailSourceContext(srcState).sourceId,
        sourceName: detailSourceContext(srcState).sourceName,
        sourceMediaId: detailSourceContext(srcState).mediaId,
      } : {}),
    })
  } catch (e) {
    toast(`打开下载失败：${friendlyError(e)}`)
  }
}

let detailDlHooked = false
let detailDlTimer = 0
// 拉这部作品全部来源的下载记录（按最近下载完成时间倒序），详情页「本地下载」块与「放送表」的已下载标记都用它
function refreshDetailDl(st, route, force = false) {
  if (!st || !st.data) return
  const d = st.data
  let workKey = ''
  if (route.provider === 'local') workKey = ''
  else if (route.provider === 'offline') workKey = String(d.workKey || '')
  else { const libItem = findLib(route); workKey = libItem ? libItem.key : '' }
  if (!workKey) {
    if (st.dlWorks && st.dlWorks.length) { st.dlWorks = []; st.dlWork = null; if (force) requestRender() }
    return
  }
  if (!force && st.dlWorksKey === workKey && st.dlWorks !== undefined) return
  st.dlWorksKey = workKey
  api('dl:worksByKey', { workKey }).then((list) => {
    const arr = Array.isArray(list) ? list : []
    const before = JSON.stringify(st.dlWorks || [])
    const after = JSON.stringify(arr)
    st.dlWorks = arr
    st.dlWork = (route.provider === 'offline' ? arr.find((w) => w.id === route.id) : null) || arr[0] || null
    if (before !== after && S.route && S.route.name === 'work' && keyOf(S.route) === keyOf(route)) requestRender()
  }).catch(() => {})
}
function hookDetailDl() {
  if (detailDlHooked || typeof window === 'undefined') return
  detailDlHooked = true
  window.addEventListener('om:dl', (e) => {
    const ev = e.detail || {}
    if (ev.type === 'progress' && ev.state === 'downloading') return
    clearTimeout(detailDlTimer)
    detailDlTimer = setTimeout(() => {
      if (!S.route || S.route.name !== 'work') return
      const st = C.detail[keyOf(S.route)]
      if (st && st.data) refreshDetailDl(st, S.route, true)
    }, 140)
  })
}

// ---------------------------------------------------------------------------------------------------------------
// hero 库状态（第十三轮）：默认「无」，点击展开悬浮列表选择新状态
// 单例 fixed 浮层，挂 document.body，不进磁贴网格、不被块内滚动裁切；点空白 / Esc / 滚动 / 切页 / 锚点脱离自动收起
// ---------------------------------------------------------------------------------------------------------------

let statusPop = null // { anchor, pop, cleanup, observer }

function closeStatusMenu() {
  if (!statusPop) return
  const st = statusPop
  statusPop = null
  for (const fn of st.cleanup) { try { fn() } catch { /* 忽略 */ } }
  try { st.observer && st.observer.disconnect() } catch { /* 忽略 */ }
  try { st.anchor.classList.remove('is-open'); st.anchor.setAttribute('aria-expanded', 'false') } catch { /* 忽略 */ }
  st.pop.remove()
}

function placeStatusMenu(anchor, pop) {
  if (!anchor || !anchor.isConnected || !pop || !pop.isConnected) return
  const r = anchor.getBoundingClientRect()
  const pw = pop.offsetWidth || 168
  const ph = pop.offsetHeight || 232
  const vw = window.innerWidth
  const vh = window.innerHeight
  const x = Math.max(8, Math.min(vw - 8 - pw, r.left))
  let y = r.bottom + 6
  if (y + ph > vh - 8) y = r.top - 6 - ph
  y = Math.max(8, Math.min(vh - 8 - ph, y))
  pop.style.left = `${Math.round(x)}px`
  pop.style.top = `${Math.round(y)}px`
}

function openStatusMenu(anchor, d, libItem) {
  if (!anchor || !anchor.isConnected) return
  closeStatusMenu()
  document.querySelectorAll('.dt-status-pop').forEach((n) => n.remove())
  const section = d.mode
  const cur = STATUS_ORDER.includes(libItem.status) ? libItem.status : 'none'

  const choose = async (st) => {
    closeStatusMenu()
    if (st === cur) return
    try {
      const saved = await api('lib:save', { key: libItem.key, status: st })
      if (saved) mergeDItem(saved)
      await loadShelf()
      toast(`状态已改为「${statusLabel(st, section)}」`)
    } catch (e) {
      toast(`保存失败：${friendlyError(e)}`)
    }
    requestRender()
  }

  const pop = h('div', { class: 'dt-status-pop', role: 'listbox', 'aria-label': '库状态', 'data-role': 'status-menu' },
    h('div', { class: 'dt-status-pop-head' }, '库状态'),
    ...STATUS_ORDER.map((st) => h('button', {
      class: 'dt-status-opt' + (st === cur ? ' is-active' : ''), type: 'button', role: 'option',
      'aria-selected': st === cur ? 'true' : 'false', 'data-status': st,
      onclick: () => choose(st),
    },
    h('span', { class: 'dt-status-opt-label' }, statusLabel(st, section)),
    st === cur ? icon('check', 14) : null)))
  document.body.appendChild(pop)
  anchor.classList.add('is-open')
  anchor.setAttribute('aria-expanded', 'true')

  const onDocClick = (e) => {
    if (!statusPop) return
    const t = e.target
    if (!(t instanceof Element)) return
    if (statusPop.pop.contains(t)) return
    if (t.closest('[data-act="status-picker"]')) return // 交给状态按钮自己切换 / 关闭
    closeStatusMenu()
  }
  const onScroll = (e) => {
    if (!statusPop) return
    const t = e.target
    if (t instanceof Element && statusPop.pop.contains(t)) return
    closeStatusMenu()
  }
  const onEscape = (e) => {
    if (!statusPop || e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    const back = statusPop.anchor
    closeStatusMenu()
    try { if (back && back.isConnected) back.focus({ preventScroll: true }) } catch { /* 忽略 */ }
  }
  const onResize = () => { if (statusPop) closeStatusMenu() }
  const onHash = () => { if (statusPop) closeStatusMenu() }

  document.addEventListener('click', onDocClick, true)
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('keydown', onEscape, true)
  window.addEventListener('resize', onResize)
  window.addEventListener('hashchange', onHash)
  const main = document.getElementById('main')
  if (main) main.addEventListener('scroll', onScroll, { passive: true })
  const cleanup = [
    () => document.removeEventListener('click', onDocClick, true),
    () => document.removeEventListener('scroll', onScroll, true),
    () => window.removeEventListener('scroll', onScroll, true),
    () => window.removeEventListener('keydown', onEscape, true),
    () => window.removeEventListener('resize', onResize),
    () => window.removeEventListener('hashchange', onHash),
    () => { if (main) main.removeEventListener('scroll', onScroll) },
  ]
  // 详情页重渲染 / 路由切走导致按钮脱离文档时自动收起
  let observer = null
  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(() => {
      if (statusPop && statusPop.anchor && !statusPop.anchor.isConnected) closeStatusMenu()
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }
  statusPop = { anchor, pop, cleanup, observer }
  placeStatusMenu(anchor, pop)
  requestAnimationFrame(() => { if (statusPop && statusPop.pop === pop) placeStatusMenu(anchor, pop) })
}

function toggleStatusMenu(anchor, d, libItem) {
  if (!anchor || !anchor.isConnected) return
  if (statusPop && statusPop.anchor === anchor) { closeStatusMenu(); return }
  openStatusMenu(anchor, d, libItem)
}

function playLabel(d, libItem, srcState) {
  const unit = unitLabel(d.mode)
  const resume = libItem && libItem.resume
  const localish = d.provider === 'local' || d.provider === 'offline'
  if (!localish && srcState) return detailPlayLabel(d, libItem, srcState)
  if (d.mode === 'anime') {
    if (resume && resume.ep != null && !localish) return `继续观看 · 第 ${resume.ep + 1} ${unit}`
    if (libItem && libItem.progress > 0 && (!libItem.total || libItem.progress < libItem.total)) return `继续观看 · 第 ${libItem.progress + 1} ${unit}`
    return localish ? '开始观看' : '开始观看'
  }
  if (resume && resume.ch != null && !localish) return `继续阅读 · 第 ${resume.ch + 1} ${unit}`
  if (libItem && libItem.progress > 0 && (!libItem.total || libItem.progress < libItem.total)) return `继续阅读 · 第 ${libItem.progress + 1} ${unit}`
  return '开始阅读'
}

async function loadMoreComments(route, d) {
  const c = d.comments
  if (!c || c.loadingMore || !c.hasMore || c.moreError) return
  c.loadingMore = true
  c.moreError = ''
  requestRender()
  try {
    const r = await api('catalog:comments', { provider: route.provider, id: route.id, page: (c.page || 1) + 1 })
    c.items = [...(c.items || []), ...(r.items || [])]
    c.page = r.page || (c.page || 1) + 1
    c.hasMore = !!r.hasMore
    c.moreError = ''
  } catch (e) {
    // 追加失败只在短评列表底部显示重试按钮（不弹 toast、不清空已加载短评）
    c.moreError = friendlyError(e) || '加载失败'
  }
  c.loadingMore = false
  requestRender()
}

function backLink(route) {
  return h('div', { class: 'dt-top' },
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'back', onclick: () => backInChain(`#/${route.section}/home`) },
      h('span', null, '← 返回')),
    h('span', { class: 'dt-top-crumb' }, `${modeLabel(route.section)} · 作品详情`))
}

function providerLabel(provider) {
  if (provider === 'local') return '本地导入'
  if (provider === 'offline') return '离线下载'
  return metaName(provider)
}

function loadingView(route) {
  const note = route.provider === 'local' || route.provider === 'offline'
    ? '正在读取本地详情…'
    : `正在从 ${metaName(route.provider)} 加载详情…（首次打开要连一下${metaName(route.provider)}，可能要几秒）`
  return h('div', { class: 'page detail-page', 'data-view': 'detail', 'data-state': 'loading' },
    backLink(route),
    h('section', { class: 'card dt-hero dt-hero-loading' },
      h('div', { class: 'dt-cover poster-ph' }),
      h('div', { class: 'dt-info' },
        h('div', { class: 'sk w35' }),
        h('div', { class: 'sk w70', style: { height: '22px' } }),
        h('div', { class: 'sk w60' }),
        h('div', { class: 'sk w45' }),
        h('p', { class: 'dc-loading', style: { marginTop: '6px' } }, note))))
}

function errorView(route, message) {
  return h('div', { class: 'page detail-page', 'data-view': 'detail', 'data-state': 'error' },
    backLink(route),
    h('div', { class: 'empty dc-state' }, icon('info', 22),
      h('div', { class: 'empty-title' }, '详情加载失败'),
      h('div', { class: 'empty-sub' }, message || '网络异常，稍后再试'),
      h('div', { class: 'shelf-empty-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'retry', onclick: () => retryDetail(route) }, '重试'),
        h('a', { class: 'btn btn-ghost btn-sm', href: `#/${route.section}/home` }, '回库'))))
}

// ---------------------------------------------------------------------------------------------------------------
// 磁贴骨架
// ---------------------------------------------------------------------------------------------------------------

// 一个模块 = 一张磁贴：列宽由设置决定（grid-column span），高度按内容自适应（最低 120px、最多按行数换算的最大高度），
// 内容超出在块体 / 栏内滚动；同一行多个块由 CSS Grid stretch 拉齐到同高，矮块外框下方留白、不增加内容。
function tileOf(item, opts, ...children) {
  const def = detailBlockDef(item.id) || { name: item.id }
  const o = opts || {}
  const maxPx = detailRowsPx(item.r)
  const head = o.bare ? null : h('div', { class: 'dt-tile-head' },
    h('h2', { class: 'dt-tile-title' }, o.title || def.name),
    o.note ? h('span', { class: 'dt-tile-note', 'data-role': 'tile-note' }, o.note) : null)
  const tile = h('section', {
    class: 'dt-tile card dt-tile-' + item.id + (o.cls ? ' ' + o.cls : ''),
    'data-block': item.id, 'data-cols': String(item.c), 'data-rows': String(item.r), 'data-max-px': String(maxPx),
    style: { gridColumn: `span ${item.c}` },
  }, h('div', { class: 'dt-tile-frame' }, head, h('div', Object.assign({
    class: 'dt-tile-body' + (o.bodyCls ? ' ' + o.bodyCls : ''),
    'data-role': 'tile-body',
  }, o.bodyProps || {}), ...children)))
  try { tile.style.setProperty('--tile-max', `${maxPx}px`) } catch { /* 忽略 */ }
  return tile
}

// 空数据占位：灰色纯文字、无按钮
function emptyNode(text) {
  return h('div', { class: 'dt-tile-empty', 'data-role': 'tile-empty' }, text)
}

// ---------------------------------------------------------------------------------------------------------------
// 1. 封面与标题
// ---------------------------------------------------------------------------------------------------------------

function heroTile(item, d, route, srcState) {
  const libItem = libraryMatch(d)
  const added = !!libItem
  const localish = d.provider === 'local' || d.provider === 'offline'
  const scoreBits = []
  if (d.scoreCount) scoreBits.push(h('span', { class: 'dt-score-meta' }, `${fmtCount(d.scoreCount)} 人评分`))
  if (d.rank) scoreBits.push(h('span', { class: 'dt-score-meta dt-rank' }, `排名 #${d.rank}`))
  if (d.date) scoreBits.push(h('span', { class: 'dt-score-meta' }, d.date))
  if (d.total) scoreBits.push(h('span', { class: 'dt-score-meta' }, `共 ${d.total} ${unitOf(d.mode)}`))
  if (d.author) scoreBits.push(h('span', { class: 'dt-score-meta' }, d.author))

  const playBtn = h('button', { class: 'btn btn-accent', type: 'button', 'data-act': 'watch', onclick: () => openPlay(d) },
    icon('play', 16), h('span', { class: 'dt-play-label' }, playLabel(d, libItem, srcState)))

  // 库状态（第十三轮：从库管理块移到 hero；默认「无」，点击展开悬浮列表选新状态）
  const curStatus = added ? (STATUS_ORDER.includes(libItem.status) ? libItem.status : 'none') : 'none'
  const statusBtn = added ? h('button', {
    class: 'dt-status-btn' + (curStatus !== 'none' ? ' is-set' : ''), type: 'button',
    'data-act': 'status-picker', 'data-role': 'hero-status', 'data-status': curStatus,
    'aria-haspopup': 'listbox', 'aria-expanded': 'false',
    'aria-label': `库状态：${statusLabel(curStatus, d.mode)}，点击修改`,
    onclick: (e) => { e.stopPropagation(); toggleStatusMenu(e.currentTarget, d, libItem) },
  }, h('span', { class: 'dt-status-btn-k' }, '状态'), h('span', { class: 'dt-status-btn-v' }, statusLabel(curStatus, d.mode)), icon('chevronDown', 14)) : null

  const actions = h('div', { class: 'dt-actions' },
    playBtn,
    localish ? null : h('button', { class: 'btn btn-soft', type: 'button', 'data-act': 'download', onclick: () => downloadFromDetail(d, srcState) },
      icon('download', 16), h('span', null, '下载')),
    added
      ? [
        h('span', { class: 'dt-added', 'data-added': '1' }, icon('check', 16), h('span', null, '已在库')),
        statusBtn,
        h('a', { class: 'btn btn-soft btn-sm', href: `#/${d.mode}/home`, 'data-act': 'go-shelf' }, h('span', null, '去库 →')),
      ]
      : (localish
        ? null
        : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'add-lib', onclick: () => addToLibrary(d) },
          icon('plus', 16), h('span', null, '加入库'))),
    localish ? null : (d.sourceUrl
      ? h('button', {
        class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'open-source',
        onclick: () => api('app:openExternal', { url: d.sourceUrl }).catch(() => toast('打不开外部链接')),
      }, h('span', null, `在 ${metaName(d.provider)} 打开 ↗`))
      : null))

  const kicker = `${providerLabel(d.provider)} · ${modeLabel(d.mode)}${d.platform && d.platform !== modeLabel(d.mode) ? ` · ${d.platform}` : ''}`
  // 第十三轮：简介与作品标签并入 hero（原独立「简介与标签」块取消）
  const tags = Array.isArray(d.tags) ? d.tags : []
  const summaryText = (d.summary || '').trim()
  // 长按封面加书架（2026-12-22 第三轮）：主封面与关联作品小封面同样支持（local / offline 来源不绑定，仍走原有管理区）
  const heroWork = workOf({ ...d, titleAlt: (d.titleAlt && d.titleAlt[0]) || '' }, d.mode)
  const heroInShelf = !!shelfEntryFor(heroWork)
  const heroCover = h('div', { class: 'dt-cover', title: heroInShelf ? '已在库' : null },
    h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(d.title || '?').slice(0, 1)),
    d.cover ? h('img', { src: d.cover, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null,
    heroInShelf ? addedBadge() : null)
  bindWorkLongPress(heroCover, heroWork)

  return tileOf(item, { bare: true, cls: 'dt-tile-hero', bodyCls: 'dt-hero-body' },
    h('div', { class: 'dt-hero-row' },
      heroCover,
      h('div', { class: 'dt-info' },
        h('div', { class: 'dt-kicker' }, kicker),
        h('h1', { class: 'dt-title' }, d.title),
        d.titleAlt && d.titleAlt.length ? h('div', { class: 'dt-alt' }, d.titleAlt.join(' / ')) : null,
        h('div', { class: 'dt-score-row' },
          d.score != null
            ? [h('span', { class: 'dt-score' }, fmtScore(d.score)), h('span', { class: 'dt-score-max' }, '/ 10')]
            : h('span', { class: 'dt-score-none' }, '暂无评分'),
          ...scoreBits),
        d.local && d.author ? h('div', { class: 'dt-alt' }, `作者：${d.author}`) : null,
        tags.length
          ? h('div', { class: 'dt-tags dt-hero-tags', 'data-role': 'summary-tags' }, ...tags.map((t) => h('span', { class: 'dt-tag' }, t.count ? `${t.name} ${fmtCount(t.count)}` : (t.name || String(t)))))
          : null,
        actions,
        summaryText ? h('p', { class: 'dt-summary dt-hero-summary', 'data-role': 'summary-text' }, summaryText) : null,
        d.note ? h('div', { class: 'notice dt-note' }, icon('info', 16), h('span', null, d.note)) : null)))
}

// ---------------------------------------------------------------------------------------------------------------
// 2. 在线 / 本地（第十四轮：左右双栏合并块；左「在线」右「本地」，任一边为空仍保留半宽显示原空态）
// ---------------------------------------------------------------------------------------------------------------

function mediaHeadNode(title, note) {
  return h('div', { class: 'dt-media-head' },
    h('h2', { class: 'dt-tile-title' }, title),
    note ? h('span', { class: 'dt-tile-note' }, note) : null)
}

function mediaEmptyCol(role, text) {
  return h('div', { class: 'dt-media-col-body is-empty', 'data-role': role }, emptyNode(text))
}

function offlineRecordsOf(d, st) {
  let arr = st && Array.isArray(st.dlWorks) ? st.dlWorks.slice() : []
  if (!arr.length && st && st.dlWork) arr = [st.dlWork]
  if (d.provider === 'offline' && !arr.some((w) => w.id === d.id)) {
    arr.unshift({
      id: d.id, mode: d.mode, workKey: d.workKey || '', title: d.title, cover: d.cover || '',
      sourceId: d.sourceId || '', sourceName: d.sourceName || '', dir: '', lastDoneAt: d.lastDoneAt || 0,
      total: (d.chapters || []).length, done: (d.chapters || []).length, active: 0, paused: 0, error: 0,
      chapters: (d.chapters || []).map((c) => ({ index: c.index, name: c.name, state: 'done', quality: c.quality || '' })),
    })
  }
  return arr.filter((w) => (w.chapters || []).some((c) => c.state === 'done'))
}

function mediaTile(item, d, route, st, srcState) {
  const unit = unitLabel(d.mode)
  const act = route.section === 'anime' ? 'watch' : 'read'

  // ---- 左栏：在线（源切换行固定 + 该源章节列表占满剩余高度并在栏内滚动）----
  const onlineBody = srcState
    ? h('div', { class: 'dt-media-col-body dt-tile-body-flush', 'data-role': 'media-online' },
      sourceRowNode(srcState), sourceDirNode(srcState))
    : mediaEmptyCol('media-online', d.provider === 'local' ? '本地导入的作品没有在线内容源' : '离线下载的作品没有在线内容源')

  // ---- 右栏：本地（下载 / 本地来源按钮固定 + 章节列表滚动 + 底部入口固定）----
  let localNote = ''
  let localBody
  if (d.provider === 'local') {
    const all = Array.isArray(d.chapters) ? d.chapters : []
    const srcName = d.sourceName || '本地文件'
    localNote = `来源：${srcName} · 共 ${Number(d.total) || all.length} ${unit}`
    if (!all.length) {
      localBody = mediaEmptyCol('media-local', '没有扫描到本地章节文件')
    } else {
      const pRoute = `#/${route.section}/${act}/local/${encodeURIComponent(d.id)}`
      localBody = h('div', { class: 'dt-media-col-body', 'data-role': 'media-local' },
        h('div', { class: 'dt-lsrc-row' },
          h('span', { class: 'dt-lsrc-chip is-active is-static', 'data-act': 'local-src-current', 'data-role': 'local-source', title: srcName },
            icon('folder', 13), h('span', { class: 'dt-lsrc-name' }, srcName))),
        h('div', { class: 'dt-eps dt-media-list' }, ...all.map((c, i) => {
          const idx = c.index != null && Number.isFinite(Number(c.index)) ? Number(c.index) : i
          const no = c.number != null ? c.number : (idx + 1 || i + 1)
          return h('a', { class: 'dt-ep-row dt-ep-link', href: `${pRoute}/${idx}`, 'data-act': 'open-local-chapter', 'data-ep': String(no), title: c.name || '' },
            h('span', { class: 'dt-ep-no' }, String(no).padStart(2, '0')),
            h('span', { class: 'dt-ep-title' }, c.name || c.title || `第 ${i + 1} ${unit}`),
            c.file ? h('span', { class: 'dt-ep-date' }, String(c.file).split(/[\\/]/).pop()) : null)
        })),
        h('div', { class: 'dt-tile-foot' },
          h('a', { class: 'btn btn-accent btn-sm', href: pRoute, 'data-act': 'open-local-play' },
            icon('play', 15), h('span', null, route.section === 'anime' ? '打开播放页' : '打开阅读页'))))
    }
  } else {
    const records = offlineRecordsOf(d, st)
    if (!records.length) {
      localBody = mediaEmptyCol('media-local', '还没有下载')
    } else {
      const workKey = d.workKey || (records[0] && records[0].workKey) || ('id:' + d.id)
      const picked = LOCAL_PICK.get(workKey)
      const sel = records.find((w) => w.id === picked) || records[0]
      const doneChaps = (sel.chapters || []).filter((c) => c.state === 'done').sort((a, b) => Number(a.index) - Number(b.index))
      localNote = `已下载 ${doneChaps.length} ${unit}`
      localBody = h('div', { class: 'dt-media-col-body', 'data-role': 'media-local' },
        h('div', { class: 'dt-lsrc-row', role: 'tablist', 'aria-label': '下载来源' },
          ...records.map((w) => {
            const n = (w.chapters || []).filter((c) => c.state === 'done').length
            return h('button', {
              class: 'dt-lsrc-chip' + (w.id === sel.id ? ' is-active' : ''), type: 'button', role: 'tab',
              'aria-selected': w.id === sel.id ? 'true' : 'false',
              'data-act': 'local-src', 'data-work-id': w.id, 'data-source-id': w.sourceId || '',
              title: `下载来源：${w.sourceName || '未知来源'}`,
              onclick: () => { if (LOCAL_PICK.get(workKey) !== w.id) { LOCAL_PICK.set(workKey, w.id); requestRender() } },
            }, icon('folder', 13),
            h('span', { class: 'dt-lsrc-name' }, w.sourceName || '未知来源'),
            h('span', { class: 'dt-lsrc-count' }, `${n} ${unit}`))
          })),
        h('div', { class: 'dt-eps dt-local-eps dt-media-list' }, ...doneChaps.map((c) => {
          const idx = Number(c.index)
          return h('a', {
            class: 'dt-ep-row dt-ep-link', href: offlineHref(d.mode, sel.id, idx),
            'data-act': 'open-offline-chapter', 'data-ep': String(idx + 1), title: c.name || '',
          },
          h('span', { class: 'dt-ep-no' }, String(idx + 1).padStart(2, '0')),
          h('span', { class: 'dt-ep-title' }, c.name || `第 ${idx + 1} ${unit}`),
          c.quality ? h('span', { class: 'dt-ep-quality' }, `清晰度 ${c.quality}`) : null,
          h('span', { class: 'dt-ep-dl is-static', 'data-role': 'offline-chapter-badge' }, '离线可用'))
        })),
        h('div', { class: 'dt-tile-foot' },
          h('a', { class: 'btn btn-accent btn-sm', href: offlineHref(d.mode, sel.id), 'data-act': 'open-local-play' },
            icon('play', 15), h('span', null, route.section === 'anime' ? '离线播放页' : '离线阅读页'))))
    }
  }

  return tileOf(item, { bare: true, cls: 'dt-tile-media', bodyCls: 'dt-media-body' },
    h('div', { class: 'dt-media-col dt-media-col-online' },
      mediaHeadNode('在线', ''),
      onlineBody),
    h('div', { class: 'dt-media-col dt-media-col-local' },
      mediaHeadNode('本地', localNote),
      localBody))
}

// ---------------------------------------------------------------------------------------------------------------
// 5. 放送表（Bangumi eps 单独成块；全量渲染，不再「展开全部」）
// ---------------------------------------------------------------------------------------------------------------

function episodesTile(item, d, ui, st) {
  const all = d.episodes || []
  if (!all.length) return tileOf(item, null, emptyNode('暂无放送表'))
  const total = d.episodeTotal || all.length
  const doneWork = new Map() // 章节序号 → 对应下载记录 id（多来源时取最近下载完成的那个源）
  for (const w of (st && st.dlWorks) || []) {
    for (const c of w.chapters || []) if (c.state === 'done' && !doneWork.has(Number(c.index))) doneWork.set(Number(c.index), w.id)
  }
  if (!doneWork.size && st && st.dlWork) {
    for (const c of st.dlWork.chapters || []) if (c.state === 'done' && !doneWork.has(Number(c.index))) doneWork.set(Number(c.index), st.dlWork.id)
  }
  return tileOf(item, { title: '放送表', note: `共 ${total} ${unitLabel(d.mode)}` },
    h('div', { class: 'dt-eps' }, ...all.map((e) => {
      const hasDesc = !!e.desc
      const showDesc = hasDesc && ui.openEps.has(e.id)
      const dlIdx = Number(e.sort) - 1
      const dlWorkId = doneWork.get(dlIdx) || ''
      const offline = dlWorkId && Number.isFinite(dlIdx) ? offlineHref(d.mode, dlWorkId, dlIdx) : ''
      return h('div', { class: 'dt-ep' + (showDesc ? ' is-open' : '') + (offline ? ' is-downloaded' : ''), 'data-ep': String(e.sort), 'data-downloaded': offline ? '1' : '0' },
        h('button', {
          class: 'dt-ep-row', type: 'button', disabled: !hasDesc && !offline,
          onclick: () => {
            if (hasDesc) { if (showDesc) ui.openEps.delete(e.id); else ui.openEps.add(e.id); requestRender(); return }
            if (offline) go(offline)
          },
        },
        h('span', { class: 'dt-ep-no' }, String(e.sort).padStart(2, '0')),
        h('span', { class: 'dt-ep-title' }, e.title, e.titleAlt ? h('span', { class: 'dt-ep-alt' }, `　${e.titleAlt}`) : null),
        offline ? h('a', { class: 'dt-ep-dl', href: offline, 'data-role': 'episode-downloaded', title: '已下载，点击离线观看', onclick: (ev) => ev.stopPropagation() }, '已下载') : null,
        h('span', { class: 'dt-ep-date' }, e.airDate || ''),
        hasDesc ? h('span', { class: 'dt-ep-caret' }, showDesc ? '▾' : '▸') : null),
        showDesc ? h('div', { class: 'dt-ep-desc' }, e.desc) : null)
    })))
}

// ---------------------------------------------------------------------------------------------------------------
// 6. 库管理（进度步进（仅本地·离线）/ 评分 / 书签 / R18 / 分类 / 4 项元信息 / 移出库；状态已移到 hero，内容源与题材标签已移出）
// ---------------------------------------------------------------------------------------------------------------

function manageTile(item, d, ui, srcState) {
  const libItem = libraryMatch(d)
  if (!libItem) return tileOf(item, null, emptyNode('尚未加入库'))
  const section = d.mode
  const key = libItem.key
  const origin = libItem.origin || 'tracker'
  const allCats = shelfCategories(section)
  const selectedCats = Array.isArray(libItem.categories) ? libItem.categories : []
  const canRemove = origin === 'tracker'

  const applyMeta = async (patch, okMsg) => {
    try {
      const saved = await api('lib:shelfMeta', { key, patch })
      if (saved) mergeDItem(saved)
      if (okMsg) toast(okMsg)
    } catch (e) {
      toast(`保存失败：${friendlyError(e)}`)
    }
    requestRender()
  }

  const applySave = async (patch, okMsg) => {
    try {
      const saved = await api('lib:save', { key, ...patch })
      if (saved) mergeDItem(saved)
      await loadShelf()
      if (okMsg) toast(okMsg)
    } catch (e) {
      toast(`保存失败：${friendlyError(e)}`)
    }
    requestRender()
  }

  const total = Number(libItem.total) || 0
  const progress = Number(libItem.progress) || 0
  const applyProgress = async (next) => {
    const val = Math.max(0, Math.floor(Number(next) || 0))
    try {
      const saved = await api('lib:progress', { key, progress: val })
      if (saved) mergeDItem(saved)
      await loadShelf()
      if (saved && total > 0 && val >= total) toast(`已完成「${saved.title || libItem.title}」`)
    } catch (e) {
      toast(`保存失败：${friendlyError(e)}`)
    }
    requestRender()
  }
  const legacyProgRow = srcState ? null : h('div', { class: 'mg-row' },
    h('div', { class: 'mg-label' }, '进度'),
    h('div', { class: 'mg-prog-row' },
      h('button', { class: 'mg-step', type: 'button', title: '减 1', 'aria-label': '进度减一', onclick: () => applyProgress(Math.max(0, progress - 1)) }, '−'),
      h('input', {
        class: 'input mg-num', type: 'number', min: '0', max: total > 0 ? String(total) : undefined, step: '1',
        value: String(progress), 'aria-label': `当前${unitLabel(section)}进度`,
        onchange: (e) => applyProgress(e.target.value),
      }),
      h('span', { class: 'mg-prog-total' }, `/ ${total > 0 ? total : '未知'} ${unitLabel(section)}`),
      h('button', { class: 'mg-step', type: 'button', title: '加 1', 'aria-label': '进度加一', onclick: () => applyProgress(Math.min(total > 0 ? total : 99999, progress + 1)) }, '+')))

  const scoreInput = h('input', {
    class: 'input mg-num mg-score', type: 'number', min: '0', max: '10', step: '0.5',
    value: libItem.score ? String(libItem.score) : '', placeholder: '未评', 'aria-label': '个人评分（0–10）',
    onchange: (e) => applySave({ score: Number(e.target.value) || 0 }, '评分已保存'),
  })

  const bookmarkBtn = h('button', {
    class: 'mg-toggle' + (libItem.bookmarked ? ' is-on' : ''), type: 'button', 'data-bookmark': '1',
    'aria-pressed': libItem.bookmarked ? 'true' : 'false',
    onclick: () => applyMeta({ bookmarked: !libItem.bookmarked }, libItem.bookmarked ? '已移出书签' : '已加入书签'),
  }, icon(libItem.bookmarked ? 'bookmarkFill' : 'bookmark', 15), h('span', null, libItem.bookmarked ? '已加书签' : '加入书签'))

  const r18Btn = h('button', {
    class: 'mg-toggle mg-toggle-r18' + (libItem.r18 ? ' is-on' : ''), type: 'button', 'data-r18-toggle': '1',
    'aria-pressed': libItem.r18 ? 'true' : 'false',
    onclick: () => applyMeta({ r18: !libItem.r18 }, libItem.r18 ? '已取消 R18 标记' : '已标记为 R18'),
  }, h('span', null, libItem.r18 ? 'R18 / 色情：已标记' : 'R18 / 色情：未标记'))

  // 分类 chips
  let newCatInput
  const addNewCat = async () => {
    const name = String(newCatInput?.value || '').trim().slice(0, 30)
    if (!name) { toast('先输入分类名称'); try { newCatInput?.focus() } catch { /* */ } return }
    if (allCats.some((c) => c.name === name)) { toast('已有同名分类'); return }
    const created = { id: newCategoryId(), name, hidden: false }
    await saveShelfCategories(section, [...allCats, created]).catch(() => {})
    await applyMeta({ categories: [...selectedCats, created.id] }, `已新建分类「${name}」并归入`)
  }
  const catChips = allCats.map((c) => h('button', {
    class: 'sh-chip' + (selectedCats.includes(c.id) ? ' is-active' : ''), type: 'button', 'data-cat': c.id,
    onclick: () => {
      const next = selectedCats.includes(c.id) ? selectedCats.filter((x) => x !== c.id) : [...selectedCats, c.id]
      applyMeta({ categories: next }, '分类已更新')
    },
  }, c.name))

  const metaGrid = h('div', { class: 'mg-grid' },
    h('label', { class: 'mg-field' },
      h('span', { class: 'field-label' }, '连载状态'),
      h('select', {
        class: 'select', 'data-meta': 'publicationStatus',
        onchange: (e) => applyMeta({ publicationStatus: e.target.value }, '连载状态已保存'),
      }, ...PUB_OPTIONS.map((o) => h('option', { value: o.value, selected: (libItem.publicationStatus || 'unknown') === o.value ? true : null }, o.label)))),
    h('label', { class: 'mg-field' },
      h('span', { class: 'field-label' }, '自动更新检查频率'),
      h('select', {
        class: 'select', 'data-meta': 'updateFreq',
        onchange: (e) => applyMeta({ updateFreq: e.target.value }, '更新频率已保存'),
      }, ...FREQ_OPTIONS.map((o) => h('option', { value: o.value, selected: (libItem.updateFreq || 'default') === o.value ? true : null }, o.label)))),
    h('label', { class: 'mg-field' },
      h('span', { class: 'field-label' }, '语言'),
      h('select', {
        class: 'select', 'data-meta': 'language',
        onchange: (e) => applyMeta({ language: e.target.value }, '语言已保存'),
      }, ...LANG_OPTIONS.map((o) => h('option', { value: o.value, selected: (libItem.language || '') === o.value ? true : null }, o.label)))),
    h('div', { class: 'mg-field' },
      h('span', { class: 'field-label' }, '来源'),
      h('div', { class: 'mg-readonly' }, ORIGIN_LABEL[origin] || '在线收藏',
        libItem.src && !['local', 'offline'].includes(libItem.src) ? ` · ${metaName(libItem.src)}` : '')))

  const removeBlock = canRemove
    ? h('div', { class: 'mg-remove-row' },
      h('button', {
        class: 'btn btn-sm mg-remove' + (ui.delConfirm ? ' is-confirm' : ''), type: 'button', 'data-act': 'remove-lib',
        onclick: async () => {
          if (!ui.delConfirm) { ui.delConfirm = true; requestRender(); return }
          ui.delConfirm = false
          try {
            await api('lib:remove', { key })
            await loadShelf()
            toast(`已移出库：${libItem.title}`)
            // 清掉该详情缓存，返回书架时不再显示旧数据
            delete C.detail[keyOf({ section, provider: d.provider, id: d.id })]
            go(`#/${section}/home`)
          } catch (e) {
            toast(`移出失败：${friendlyError(e)}`)
            requestRender()
          }
        },
      }, icon('trash', 15), h('span', null, ui.delConfirm ? '再点一次确认移出库' : '移出库')),
      origin === 'tracker' && libItem.ids && Object.keys(libItem.ids || {}).length
        ? h('span', { class: 'sh-tip' }, '若当前已连接对应追踪站，移出时会同时尝试从远端收藏里移除。')
        : null)
    : h('div', { class: 'sh-tip mg-remove-note' }, origin === 'local'
      ? '本地导入的作品由「设置 → 本地管理」管理：移除文件夹或取消导入后会从库消失。'
      : '离线下载的作品由「设置 → 本地管理」管理：清理离线缓存后会从库消失。')

  return tileOf(item, { note: `来源：${ORIGIN_LABEL[origin] || '在线收藏'} · 点选即保存`, cls: 'dt-tile-manage' },
    legacyProgRow,
    h('div', { class: 'mg-row' },
      h('div', { class: 'mg-label' }, '评分'),
      h('div', { class: 'mg-inline' }, scoreInput, h('span', { class: 'sh-tip' }, '0–10 分，留空为未评')),
      h('div', { class: 'mg-inline mg-toggles' }, bookmarkBtn, r18Btn)),
    h('div', { class: 'mg-row mg-row-col' },
      h('div', { class: 'mg-label' }, '分类'),
      h('div', { class: 'mg-cats' },
        catChips.length ? catChips : h('span', { class: 'sh-tip' }, '还没有手动分类，可在下面新建；也可到库漏斗菜单 → 筛选 → 分类里管理。')),
      h('div', { class: 'mg-newcat' },
        newCatInput = h('input', { class: 'input', type: 'text', placeholder: '新建分类并归入，如「周末看」', maxlength: '30', onkeydown: (e) => { if (e.key === 'Enter') addNewCat() } }),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'new-cat', onclick: addNewCat }, icon('plus', 14), h('span', null, '新建并归入')))),
    metaGrid,
    removeBlock)
}

// ---------------------------------------------------------------------------------------------------------------
// 7. 信息 / 8. 角色 / 9. 制作人员 / 10. 短评 / 11. 关联条目
// ---------------------------------------------------------------------------------------------------------------

function infoTile(item, d) {
  const list = d.info || []
  if (!list.length) return tileOf(item, null, emptyNode('暂无信息'))
  return tileOf(item, null, h('dl', { class: 'dt-grid' }, ...list.map((x) => h('div', { class: 'dt-kv' },
    h('dt', null, x.label),
    h('dd', null, x.value)))))
}

function avatarButton(item, kind, cv) {
  const name = String(item.name || '未命名')
  const payload = { kind, name, role: item.relation || '', cv: cv || '', image: item.image || '' }
  return h('button', {
    class: 'dt-avatar dt-avatar-btn', type: 'button', 'data-avatar-trigger': kind,
    'aria-label': `查看 ${name} 的头像原图`, 'aria-expanded': 'false',
    onclick: (e) => toggleAvatarPreview(e.currentTarget, payload),
  },
  h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(item.name || '?').slice(0, 1)),
  item.image ? h('img', { src: item.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null)
}

function charsTile(item, d) {
  const all = d.characters || []
  if (!all.length) return tileOf(item, null, emptyNode('暂无角色'))
  const total = d.characterTotal || all.length
  return tileOf(item, { note: `共 ${total} 位${total > all.length ? `，展示前 ${all.length} 位` : ''}` },
    h('div', { class: 'dt-chars' }, ...all.map((c) => h('div', { class: 'dt-char' },
      avatarButton(c, 'character', c.actors && c.actors.length ? `CV ${c.actors.map((a) => a.name).join(' / ')}` : ''),
      h('div', { class: 'dt-char-meta' },
        h('div', { class: 'dt-char-name' }, c.name),
        c.relation ? h('span', { class: 'dt-char-role' }, c.relation) : null,
        c.actors && c.actors.length ? h('div', { class: 'dt-char-cv' }, `CV ${c.actors.map((a) => a.name).join(' / ')}`) : null)))))
}

function staffTile(item, d) {
  const all = d.staff || []
  if (!all.length) return tileOf(item, null, emptyNode('暂无制作人员'))
  const total = d.staffTotal || all.length
  return tileOf(item, { note: `共 ${total} 人${total > all.length ? `，展示前 ${all.length} 人` : ''}` },
    h('div', { class: 'dt-chars dt-staff-cards', 'data-staff-grid': '' }, ...all.map((p) => h('div', { class: 'dt-char' },
      avatarButton(p, 'staff', ''),
      h('div', { class: 'dt-char-meta' },
        h('div', { class: 'dt-char-name' }, p.name),
        p.relation ? h('span', { class: 'dt-char-role' }, p.relation) : null)))))
}

function commentsTile(item, d, route) {
  const c = d.comments
  if (!c || (!(c.items && c.items.length) && !c.note)) return tileOf(item, null, emptyNode('暂无短评'))
  const list = c.items || []
  const note = c.note ? '' : `来自 Bangumi 网页版${c.totalPages ? ` · 共 ${c.totalPages} 页` : ''} · 已加载 ${list.length} 条`
  // 块内滚到底是自动加载下一页；内容不够长时用底部「加载更多短评」按钮兜底
  const onBodyScroll = (e) => {
    const el = e.currentTarget
    if (!el || !c) return
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120 && c.hasMore && !c.loadingMore && !c.moreError) loadMoreComments(route, d)
  }
  return tileOf(item, {
    note,
    bodyProps: { onscroll: onBodyScroll, 'data-scroll-key': 'comments' },
  },
  c.note ? h('p', { class: 'dt-muted' }, c.note) : null,
  list.length
    ? h('div', { class: 'dt-comments' }, ...list.map((x) => h('article', { class: 'dt-comment' },
      h('div', { class: 'dt-c-avatar' },
        h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(x.user || '?').slice(0, 1)),
        x.avatar ? h('img', { src: x.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null),
      h('div', { class: 'dt-c-main' },
        h('div', { class: 'dt-c-head' },
          h('span', { class: 'dt-c-user' }, x.user || '匿名'),
          x.stars ? h('span', { class: 'dt-c-stars', title: `${x.stars} / 10` }, '★', h('span', null, ` ${x.stars}`)) : null,
          x.status ? h('span', { class: 'dt-c-status' }, x.status) : null,
          h('span', { class: 'dt-c-time' }, (x.time || '').replace(/^\s+/, ''))),
        h('p', { class: 'dt-c-text' }, x.text)))))
    : null,
  c.moreError
    ? h('div', { class: 'dc-more is-error', 'data-auto-load': 'error' },
      h('button', {
        class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'more-retry',
        onclick: () => { c.moreError = ''; loadMoreComments(route, d) },
      }, '重试'))
    : (c.loadingMore
      ? h('div', { class: 'dc-more is-loading', 'data-auto-load': 'loading' },
        h('span', { class: 'dc-spinner', role: 'status', 'aria-label': '正在加载更多短评' }))
      : (c.hasMore
        ? h('div', { class: 'dc-more', 'data-role': 'comments-more' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'more-load', onclick: () => loadMoreComments(route, d) }, '加载更多短评'))
        : null)))
}

function relationsTile(item, d, route) {
  const list = d.relations || []
  if (!list.length) return tileOf(item, null, emptyNode('暂无关联条目'))
  const cards = list.map((r) => {
    const mode = r.mode === 'anime' ? 'anime' : r.mode === 'nav' ? 'anime' : (r.mode === 'novel' ? 'novel' : (route.section === 'novel' ? 'novel' : 'manga'))
    const provider = r.provider || d.provider
    return workCard({ ...r, provider, mode, titleAlt: r.titleAlt || '', relation: r.relation || '' }, { section: mode, related: true })
  })
  const grid = workGridNode(...cards)
  grid.classList.add('dt-rels')
  return tileOf(item, null, grid)
}

// ---------------------------------------------------------------------------------------------------------------
// 第十四轮：详情页磁贴高度自适应 + 180ms 平滑过渡
// - CSS Grid 行高由内容自然撑开（frame max-height 按设置的最大行数裁剪），同一行由 stretch 自动等高；
// - 这里只负责在「同一作品 / 同一布局」重绘或块内内容变化时，用缓存旧高度做 old→new 的高度过渡，首次进入直接到位；
// - 过渡结束后清掉 inline height，交还 CSS 自动高度；prefers-reduced-motion 时跳过动画。
// ---------------------------------------------------------------------------------------------------------------

const TILE_ANIM_MS = 180
const tileAnim = {
  key: '', heights: null, width: 0,
  raf: 0, timer: 0, mo: null, ro: null,
  el: null, wrap: null, tiles: null,
  pending: null, animating: false, dirty: false,
}

function prefersReducedMotion() {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch { return false }
}

function stopTileObservers() {
  if (tileAnim.mo) { try { tileAnim.mo.disconnect() } catch { /* 忽略 */ } tileAnim.mo = null }
  if (tileAnim.ro) { try { tileAnim.ro.disconnect() } catch { /* 忽略 */ } tileAnim.ro = null }
  if (tileAnim.raf) { try { cancelAnimationFrame(tileAnim.raf) } catch { /* 忽略 */ } tileAnim.raf = 0 }
  if (tileAnim.timer) { clearTimeout(tileAnim.timer); tileAnim.timer = 0 }
  tileAnim.el = null
  tileAnim.wrap = null
  tileAnim.tiles = null
  tileAnim.animating = false
  tileAnim.dirty = false
}

function teardownDetailTiles() {
  stopTileObservers()
  tileAnim.pending = null
}

function measureTiles(tiles) {
  const out = {}
  for (const t of tiles) {
    const id = t.dataset && t.dataset.block
    if (!id) continue
    out[id] = Math.round(t.getBoundingClientRect().height * 100) / 100
  }
  return out
}

function finishTileAnimation(tilesEl, tiles) {
  if (tileAnim.el !== tilesEl) return
  tileAnim.timer = 0
  tileAnim.animating = false
  for (const t of tiles) { if (t.isConnected) t.style.height = '' }
  if (tileAnim.dirty) {
    tileAnim.dirty = false
    scheduleSyncInPlace()
  }
}

function syncTilesInPlace() {
  const tilesEl = tileAnim.el
  const tiles = tileAnim.tiles
  if (!tilesEl || !tilesEl.isConnected || !tiles || !tiles.length) return
  if (tileAnim.animating) { tileAnim.dirty = true; return }
  const reduced = prefersReducedMotion()
  if (reduced) {
    for (const t of tiles) { t.style.transition = 'none'; t.style.height = '' }
    void tilesEl.offsetHeight
    tileAnim.heights = measureTiles(tiles)
    for (const t of tiles) t.style.transition = ''
    return
  }
  // 块内 DOM 变化（如在线源异步填章节）后 CSS 自动高度已经是新高度，先量出新目标，再用旧高度做过渡
  const target = measureTiles(tiles)
  const prev = tileAnim.heights || {}
  const changed = tiles.some((t) => {
    const id = t.dataset.block
    const a = prev[id]
    const b = target[id]
    return a == null || b == null || Math.abs(a - b) > 0.5
  })
  if (!changed) { tileAnim.heights = target; return }
  for (const t of tiles) {
    const old = prev[t.dataset.block]
    t.style.transition = 'none'
    t.style.height = old != null ? `${old}px` : ''
  }
  void tilesEl.offsetHeight
  for (const t of tiles) t.style.transition = ''
  for (const t of tiles) {
    const next = target[t.dataset.block]
    if (next != null) t.style.height = `${next}px`
  }
  tileAnim.heights = target
  tileAnim.animating = true
  tileAnim.dirty = false
  tileAnim.timer = setTimeout(() => finishTileAnimation(tilesEl, tiles), TILE_ANIM_MS + 50)
}

function scheduleSyncInPlace() {
  if (tileAnim.raf) return
  tileAnim.raf = requestAnimationFrame(() => {
    tileAnim.raf = 0
    syncTilesInPlace()
  })
}

function installTileObservers(wrap, tilesEl, tiles) {
  tileAnim.wrap = wrap
  tileAnim.el = tilesEl
  tileAnim.tiles = tiles
  if (typeof MutationObserver === 'function') {
    tileAnim.mo = new MutationObserver(() => { scheduleSyncInPlace() })
    tileAnim.mo.observe(tilesEl, { childList: true, subtree: true, characterData: true })
  }
  if (typeof ResizeObserver === 'function') {
    tileAnim.ro = new ResizeObserver(() => {
      if (!tileAnim.wrap || !tileAnim.wrap.isConnected) return
      const w = Math.round(tileAnim.wrap.getBoundingClientRect().width)
      if (Math.abs(w - tileAnim.width) <= 1) return
      tileAnim.width = w
      if (tileAnim.animating) { tileAnim.dirty = true; return }
      scheduleSyncInPlace()
    })
    tileAnim.ro.observe(wrap)
  }
}

function attachDetailTiles(wrap, pending) {
  const tilesEl = wrap.querySelector('.dt-tiles')
  if (!tilesEl) return
  const tiles = Array.from(tilesEl.querySelectorAll(':scope > .dt-tile'))
  if (!tiles.length) return
  const width = Math.round(wrap.getBoundingClientRect().width)
  const hasPrev = !!pending.prev && tileAnim.key === pending.key
    && Math.abs(width - tileAnim.width) <= 1
    && tiles.every((t) => pending.prev[t.dataset.block] != null)
  const reduced = prefersReducedMotion()
  for (const t of tiles) t.style.transition = 'none'

  if (!hasPrev || reduced) {
    for (const t of tiles) t.style.height = ''
    void tilesEl.offsetHeight
    const heights = measureTiles(tiles)
    for (const t of tiles) t.style.transition = ''
    tileAnim.key = pending.key
    tileAnim.heights = heights
    tileAnim.width = width
    installTileObservers(wrap, tilesEl, tiles)
    return
  }

  // 同作品 / 同布局重绘：先量无 inline 高度时的目标行高，再恢复旧高度并过渡到目标
  for (const t of tiles) t.style.height = ''
  void tilesEl.offsetHeight
  const target = measureTiles(tiles)
  for (const t of tiles) {
    const old = pending.prev[t.dataset.block]
    t.style.height = old != null ? `${old}px` : ''
  }
  void tilesEl.offsetHeight
  for (const t of tiles) t.style.transition = ''
  let changed = false
  for (const t of tiles) {
    const id = t.dataset.block
    const next = target[id]
    const old = pending.prev[id]
    if (next == null) continue
    if (old == null || Math.abs(next - old) > 0.5) changed = true
    t.style.height = `${next}px`
  }
  tileAnim.key = pending.key
  tileAnim.heights = target
  tileAnim.width = width
  if (changed) {
    tileAnim.animating = true
    tileAnim.dirty = false
    tileAnim.timer = setTimeout(() => finishTileAnimation(tilesEl, tiles), TILE_ANIM_MS + 50)
  } else {
    for (const t of tiles) t.style.height = ''
  }
  installTileObservers(wrap, tilesEl, tiles)
}

function scheduleTileAttach(pending, tries = 0) {
  if (tileAnim.raf) { try { cancelAnimationFrame(tileAnim.raf) } catch { /* 忽略 */ } tileAnim.raf = 0 }
  tileAnim.raf = requestAnimationFrame(() => {
    tileAnim.raf = 0
    const wrap = document.querySelector('#view .detail-page[data-view="detail"] .dt-tiles-wrap')
      || document.querySelector('.detail-page[data-view="detail"] .dt-tiles-wrap')
    if ((!wrap || !wrap.isConnected) && tries < 4) { scheduleTileAttach(pending, tries + 1); return }
    if (!wrap || !wrap.isConnected) return
    attachDetailTiles(wrap, pending)
  })
}

export function detailView(route) {
  const key = keyOf(route)
  let st = C.detail[key]
  if (!st) {
    teardownDetailTiles()
    loadDetail(route)
    return loadingView(route)
  }
  if (st.loading && !st.data) { teardownDetailTiles(); return loadingView(route) }
  if (st.error) { teardownDetailTiles(); return errorView(route, st.error) }
  const d = st.data
  if (!d) {
    teardownDetailTiles()
    loadDetail(route)
    return loadingView(route)
  }
  teardownDetailTiles()
  hookDetailDl()
  refreshDetailDl(st, route)
  const ui = uiOf(key)
  const srcState = isOnlineDetail(d) ? ensureDetailSource(d, route, st) : null
  const layout = normalizeDetailLayout(S.settings && S.settings.detailLayout)
  const sig = layout.filter((x) => x.on).map((x) => `${x.id}:${x.c}:${x.r}`).join('|')
  const animKey = `${key}|${sig}`
  const prev = tileAnim.key === animKey && tileAnim.heights ? tileAnim.heights : null
  const tiles = []
  for (const item of layout) {
    if (!item.on) continue
    let node = null
    if (item.id === 'hero') node = heroTile(item, d, route, srcState)
    else if (item.id === 'media') node = mediaTile(item, d, route, st, srcState)
    else if (item.id === 'episodes') node = episodesTile(item, d, ui, st)
    else if (item.id === 'manage') node = manageTile(item, d, ui, srcState)
    else if (item.id === 'info') node = infoTile(item, d)
    else if (item.id === 'chars') node = charsTile(item, d)
    else if (item.id === 'staff') node = staffTile(item, d)
    else if (item.id === 'comments') node = commentsTile(item, d, route)
    else if (item.id === 'relations') node = relationsTile(item, d, route)
    if (node) tiles.push(node)
  }
  if (prev) {
    for (const node of tiles) {
      const h0 = prev[node.dataset.block]
      if (h0 != null) node.style.height = `${h0}px`
    }
  }
  const view = h('div', { class: 'page detail-page', 'data-view': 'detail', 'data-state': 'ready', 'data-provider': d.provider, 'data-mode': d.mode, 'data-id': String(d.id) },
    backLink(route),
    h('div', { class: 'dt-tiles-wrap' },
      tiles.length
        ? h('div', { class: 'dt-tiles', 'data-role': 'dt-tiles', 'data-cols': String(DETAIL_GRID_COLS) }, ...tiles)
        : h('div', { class: 'dt-tiles-empty', 'data-role': 'dt-tiles-empty' }, '所有详情页模块都已关闭，可到「设置 → 详情页 → 模块与顺序」重新开启。')))
  if (tiles.length) {
    scheduleTileAttach({ key: animKey, prev })
  } else {
    tileAnim.key = ''
    tileAnim.heights = null
    tileAnim.width = 0
  }
  return view
}