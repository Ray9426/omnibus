// 元数据目录的渲染层状态与共用组件：数据源切换条、海报卡、长按封面加书架、格式化小工具。
// 发现 / 搜索 / 详情三个页面共用；状态按「当前数据源」失效，换源后自动重新加载。
import { h, S, api, toast, requestRender, go, shelfFocus } from './core.js'
import { icon } from './icons.js'
import { D, loadShelf, friendlyError } from './data.js'
import { shelfFieldsFromDetail, shelfDisplay } from './shelf-common.js'

export { friendlyError }

export const META_SOURCES = [
  { id: 'bangumi', name: 'Bangumi', short: 'Bangumi', desc: '中文标题与简介最全；角色、制作、章节、短评都有' },
  { id: 'anilist', name: 'AniList', short: 'AniList', desc: '英文圈大站，条目全；标题多为罗马音' },
  { id: 'mal', name: 'MyAnimeList', short: 'MAL', desc: '老牌站点；只有基础资料，不支持分类 / 标签 / 新番表 / 短评' },
]

export const C = {
  discover: {}, // section → 发现页状态
  search: {}, // section → 搜索页状态
  detail: {}, // `${section}|${provider}|${id}` → { loading, data, error }
}

export function currentMeta() {
  return (S.settings && S.settings.metadata) || 'bangumi'
}

export function metaName(id) {
  return (META_SOURCES.find((x) => x.id === id) || {}).name || id || ''
}

export async function setMetaSource(id) {
  if (!META_SOURCES.some((s) => s.id === id) || id === currentMeta()) return
  try {
    S.settings = await api('settings:set', { metadata: id })
    // 换源后旧的发现 / 搜索状态作废（详情按来源分开缓存，不用清）
    for (const k of Object.keys(C.discover)) delete C.discover[k]
    for (const k of Object.keys(C.search)) delete C.search[k]
    toast(`数据源已切换为 ${metaName(id)}`)
    requestRender()
  } catch (e) {
    toast(`切换失败：${friendlyError(e)}`)
  }
}

// 发现页 / 搜索页顶部的「数据源」切换条
export function sourceBar() {
  const cur = currentMeta()
  const meta = META_SOURCES.find((s) => s.id === cur) || META_SOURCES[0]
  return h('div', { class: 'src-bar' },
    h('span', { class: 'src-label' }, '数据源'),
    h('div', { class: 'seg', role: 'group', 'aria-label': '元数据来源' },
      ...META_SOURCES.map((s) => h('button', {
        class: 'seg-btn' + (cur === s.id ? ' is-active' : ''),
        type: 'button',
        'data-source': s.id,
        'aria-pressed': cur === s.id ? 'true' : 'false',
        title: s.desc,
        onclick: () => setMetaSource(s.id),
      }, h('span', null, s.short)))),
    h('span', { class: 'src-note' }, meta.desc))
}

export function fmtScore(v) {
  if (v == null || !Number.isFinite(Number(v))) return ''
  return (Math.round(Number(v) * 10) / 10).toFixed(1)
}

export function fmtCount(n) {
  const v = Number(n) || 0
  if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + ' 万'
  return String(v)
}

export function modeLabel(mode) {
  return mode === 'anime' ? '动画' : mode === 'manga' ? '漫画' : '轻小说'
}

export function trackLabel(mode) {
  return mode === 'anime' ? '我的追番' : mode === 'manga' ? '我的追漫' : '我的追书'
}

export function unitOf(mode) {
  return mode === 'anime' ? '集' : '话'
}

function cardSub(c) {
  const parts = []
  if (c.year) parts.push(String(c.year))
  if (c.total) parts.push(`${c.total} ${unitOf(c.mode)}`)
  if (c.badge) parts.push(c.badge)
  return parts.join(' · ')
}

// 长按加书架用的作品描述（发现 / 搜索 / 新番表 / 详情关联共用）
export function workOf(c, mode) {
  return {
    mode: mode || c.mode || 'anime',
    provider: c.provider,
    id: c.id,
    title: c.title,
    titleAlt: Array.isArray(c.titleAlt) ? (c.titleAlt[0] || '') : (c.titleAlt || ''),
    cover: c.cover || '',
    total: Number(c.total) || 0,
    score: c.score,
  }
}

// 发现 / 搜索 / 详情关联作品的网格容器：列宽、间距、列数完全跟随书架的全局显示设置
export function workGridNode(...children) {
  const disp = shelfDisplay()
  const grid = h('div', {
    class: `poster-grid shelf-grid is-${disp.mode}${disp.cols > 0 && disp.mode !== 'list' ? ' is-fixed-cols' : ''}`,
    'data-display': disp.mode,
  }, ...children)
  if (disp.cols > 0 && disp.mode !== 'list') grid.style.setProperty('--cols', String(disp.cols))
  return grid
}

// 一张海报卡：封面 + 标题 + 副标题（年份 / 集数 / 形态）。点进去是详情页；长按封面 500ms 加入书架（已在书架则弹去书架页 / 移出菜单）。
// opts: { section, rank, related }  rank 给了就在封面左上角显示名次；related 为详情页关联作品（保留 .dt-rel / .dt-rel-cover / .dt-rel-badge 兼容选择器）
export function workCard(c, opts = {}) {
  const mode = c.mode || opts.section || 'anime'
  const work = workOf(c, mode)
  const inShelf = !!shelfEntryFor(work)
  const related = !!opts.related
  const poster = h('div', { class: 'wk-poster' + (related ? ' dt-rel-cover' : ''), title: inShelf ? '已在书架' : null },
    h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(c.title || '?').slice(0, 1)),
    c.cover ? h('img', { src: c.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null,
    opts.rank != null ? h('span', { class: 'wk-rank' }, `#${opts.rank}`) : null,
    c.score != null ? h('span', { class: 'wk-score' }, `★ ${fmtScore(c.score)}`) : null,
    inShelf ? addedBadge() : null)
  const card = h('a', {
    class: 'wk-card' + (related ? ' dt-rel' : ''),
    href: `#/${mode}/work/${c.provider}/${encodeURIComponent(c.id)}`,
    title: c.title, 'data-work': `${c.provider}-${c.id}`, 'data-in-shelf': inShelf ? '1' : null,
  },
    poster,
    h('div', { class: 'wk-meta' },
      h('div', { class: 'wk-title' }, c.title),
      c.titleAlt ? h('div', { class: 'wk-alt' }, c.titleAlt) : null,
      h('div', { class: 'wk-sub' }, related && c.relation
        ? h('span', { class: 'dt-rel-badge' }, c.relation)
        : cardSub({ ...c, mode }))))
  bindWorkLongPress(card, work)
  return card
}

// ---------------------------------------------------------------------------------------------------------------
// 长按封面加入书架（2026-12-22 第三轮）
//  - 所有出现作品封面的位置：发现（热门/排行/分类/标签/新番时间表）、搜索结果、详情页关联作品与封面、书架卡片（书架内由 home.js 复用右键完整菜单）
//  - 鼠标左键（含触控 / 手写笔）按住 500ms 触发：按住期间封面轻微缩小 + 沿封面边缘走一圈进度环
//  - 按住期间移动超过 8px、滚轮、窗口失焦、Esc 任一发生即取消；触发或取消后松手不再打开详情（未到 500ms 正常松手仍是普通点击）
//  - 未加入：到点立即以「在看」加入当前板块书架（卡片现有字段）→ Toast → ✓ 角标 → 后台拉详情补全简介类元数据（失败保留已加入）
//  - 已在书架（非书架页）：弹封面旁浮层菜单「去书架页」「移出书架（再点一次确认）」
// ---------------------------------------------------------------------------------------------------------------
const HOLD_MS = 500
const HOLD_MOVE_MAX = 8
const CARD_SEL = '.wk-card, .sched-item, .dt-rel, .sh-card'
const META_PROVIDERS = ['bangumi', 'anilist', 'mal']
let blockNextClick = false
let blockUntil = 0
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', (e) => {
    if (!blockNextClick || Date.now() > blockUntil) return
    const t = e.target
    if (t && typeof t.closest === 'function' && t.closest(CARD_SEL)) {
      e.preventDefault(); e.stopPropagation(); blockNextClick = false
    }
  }, true)
}

export function shelfEntryFor(work) {
  if (!work || !work.provider || work.id == null) return null
  const mode = work.mode || 'anime'
  const id = String(work.id)
  return (D.items || []).find((i) => i.mode === mode && (
    (i.src === work.provider && String(i.mediaId) === id) ||
    (i.ids && i.ids[work.provider] != null && String(i.ids[work.provider]) === id)
  )) || null
}

// 封面右上角 ✓ 角标（已在书架）；由调用方放进封面的相对定位容器
export function addedBadge() {
  return h('span', { class: 'wk-added', 'data-added': '1', 'aria-label': '已在书架', title: '已在书架' }, icon('check', 12))
}

// 通用长按手势：见上方说明。opt.onTrigger({ x, y, el }) 在 500ms 到点时调用
export function attachLongPress(el, opt = {}) {
  if (!el) return
  let timer = 0, ring = null, startX = 0, startY = 0, active = false, pid = null
  const clearRing = () => { if (ring) { ring.remove(); ring = null } el.classList.remove('is-holding') }
  const unbind = () => {
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('keydown', onKey)
  }
  const stop = () => {
    if (timer) { clearTimeout(timer); timer = 0 }
    active = false; pid = null
    unbind()
    clearRing()
  }
  const cancel = () => {
    if (!active) return
    stop()
    // 严格取消：取消后这次按压的松手也不打开详情（标记一直保留到下一次按下或该次 click 被吃掉）
    blockNextClick = true; blockUntil = Date.now() + 60000
  }
  const finish = () => {
    if (!active) return
    const x = startX, y = startY
    stop()
    blockNextClick = true; blockUntil = Date.now() + 700 // 触发后松手不打开详情
    if (typeof opt.onTrigger === 'function') opt.onTrigger({ x, y, el })
  }
  function onMove(e) {
    if (!active || (pid != null && e.pointerId !== pid)) return
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > HOLD_MOVE_MAX) cancel()
  }
  function onWheel() { if (active) cancel() }
  function onBlur() { if (active) cancel() }
  function onKey(e) { if (active && e.key === 'Escape') cancel() }
  function onUp(e) {
    if (!active || (pid != null && e.pointerId !== pid)) return
    stop() // 未到 500ms 松手：普通点击，照常打开详情
  }
  function onCancel() { cancel() }

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return // 仅左键；右键原菜单不变
    if (active) stop()
    blockNextClick = false
    active = true; pid = e.pointerId; startX = e.clientX; startY = e.clientY
    el.classList.add('is-holding')
    const cov = el.querySelector('.wk-poster, .sched-cover, .dt-rel-cover, .dt-cover, .sh-cover') || el
    try {
      ring = document.createElement('span')
      ring.className = 'wk-hold-ring'; ring.setAttribute('aria-hidden', 'true')
      cov.appendChild(ring)
    } catch { ring = null }
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('wheel', onWheel, { capture: true, passive: true })
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', onKey)
    timer = setTimeout(() => { timer = 0; if (active) finish() }, HOLD_MS)
  })
}

// 未加入 → 立即保存卡片现有字段（在看）+ Toast + 后台补全元数据
export async function addWorkToShelf(work) {
  const mode = work.mode || 'anime'
  try {
    const saved = await api('lib:save', {
      mode, src: work.provider, mediaId: String(work.id),
      title: work.title, titleNative: work.titleAlt || '', cover: work.cover || '', total: work.total || 0,
      ...(work.score != null && Number.isFinite(Number(work.score)) ? { score: Number(work.score) } : {}),
      status: 'current',
    })
    await loadShelf()
    toast(`已加入${modeLabel(mode)}书架（在看）`)
    requestRender()
    if (saved && saved.key) backfillWorkMeta(work, mode, saved.key)
  } catch (e) {
    toast(`加入失败：${friendlyError(e)}`)
  }
}

// 后台补全：向当前元数据源拉一次详情，把标题 / 封面 / 总集数 / 评分 / 标签 / 连载状态 / R18 / 语言写回（失败保留已加入）
async function backfillWorkMeta(work, mode, key) {
  try {
    const d = await api('catalog:detail', { provider: work.provider, mode, id: work.id })
    if (!d) return
    const extra = shelfFieldsFromDetail(d || {})
    await api('lib:save', {
      key,
      title: d.title || work.title,
      titleNative: (Array.isArray(d.titleAlt) ? d.titleAlt[0] : (d.titleAlt || work.titleAlt)) || '',
      cover: d.cover || work.cover || '',
      total: Number(d.total) || work.total || 0,
      ...(d.score != null && Number.isFinite(Number(d.score)) ? { score: Number(d.score) } : {}),
      ...extra,
    })
    await loadShelf()
    requestRender()
  } catch { /* 补全失败保留已加入的作品 */ }
}

// 给一张作品卡绑定长按：未加入直接加入；已在书架弹「去书架页 / 移出书架」浮层菜单
export function bindWorkLongPress(el, work) {
  if (!el || !work || !META_PROVIDERS.includes(work.provider)) return el
  attachLongPress(el, {
    onTrigger: ({ x, y }) => {
      const entry = shelfEntryFor(work)
      if (entry) openInShelfMenu(work, entry, x, y)
      else addWorkToShelf(work)
    },
  })
  return el
}

// ---- 非书架页：已在书架作品的浮层菜单（同书架右键风格；点外面 / Esc / 切页关闭）----
let menuWrap = null
export function closeWorkMenu() {
  if (menuWrap) { menuWrap.remove(); menuWrap = null }
}
export function openInShelfMenu(work, entry, x, y) {
  closeWorkMenu()
  const mode = entry.mode || work.mode || 'anime'
  const title = entry.title || work.title || '未命名'
  let confirm = false
  const btnGo = h('button', {
    class: 'sh-ctx-item', type: 'button', role: 'menuitem', 'data-act': 'go-shelf',
    onclick: (e) => {
      e.stopPropagation(); closeWorkMenu()
      shelfFocus.key = entry.key
      go(`#/${mode}/home`)
    },
  }, icon('shelf', 16), h('span', null, '去书架页'))
  const btnRemove = h('button', {
    class: 'sh-ctx-item is-danger', type: 'button', role: 'menuitem', 'data-act': 'remove',
    onclick: async (e) => {
      e.stopPropagation()
      if (!confirm) {
        confirm = true
        btnRemove.classList.add('is-confirm')
        const label = btnRemove.querySelector('[data-label]')
        if (label) label.textContent = '再点一次确认移出书架'
        return
      }
      try {
        await api('lib:remove', { key: entry.key })
        await loadShelf()
        toast(`已移出书架：${title}`)
        closeWorkMenu()
        requestRender()
      } catch (err) {
        toast(`移出失败：${friendlyError(err)}`)
      }
    },
  }, icon('trash', 16), h('span', { 'data-label': '1' }, '移出书架'))
  const menu = h('div', {
    class: 'sh-ctx wk-shelf-menu', role: 'menu', 'data-menu': 'in-shelf',
    style: { left: `${Math.max(8, Math.min(window.innerWidth - 236, Math.round(x)))}px`, top: `${Math.max(8, Math.min(window.innerHeight - 132, Math.round(y)))}px` },
  }, h('div', { class: 'sh-ctx-head', title }, title), btnGo, btnRemove)
  const backdrop = h('div', { class: 'sh-ctx-backdrop', onclick: () => closeWorkMenu(), oncontextmenu: (e) => { e.preventDefault(); closeWorkMenu() } })
  const onKey = (e) => { if (e.key === 'Escape') closeWorkMenu() }
  const wrap = h('div', { class: 'wk-menu-wrap' }, backdrop, menu)
  document.body.append(wrap)
  document.addEventListener('keydown', onKey)
  window.addEventListener('hashchange', closeWorkMenu, { once: true })
  menuWrap = {
    remove: () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('hashchange', closeWorkMenu)
      wrap.remove()
    },
  }
}

export function skeletonGrid(n = 12) {
  return h('div', { class: 'poster-grid' }, ...Array.from({ length: n }, () => h('div', { class: 'poster-ph' })))
}

// 错误块：说明 + 重试
export function errorBlock(message, onRetry) {
  return h('div', { class: 'empty dc-state' },
    h('div', { class: 'empty-title' }, '加载失败'),
    h('div', { class: 'empty-sub' }, message || '网络异常，稍后再试'),
    onRetry ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'retry', onclick: onRetry }, '重试') : null)
}