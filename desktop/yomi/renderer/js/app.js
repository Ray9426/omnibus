// 入口：读设置 → 套主题 → 画侧栏 → 按 hash 路由渲染页面；处理板块切换与主进程发来的事件。
import { h, S, SECTIONS, SECTION_ORDER, PAGES, api, toast, parseHash, sectionOf, mount, go, wireRailExpand } from './core.js'
import { applyTheme } from './theme.js'
import { icon } from './icons.js'
import { loadShelf, loadTrackers } from './data.js'
import { homeView } from './views/home.js'
import { discoverView } from './views/discover.js'
import { searchView } from './views/search.js'
import { detailView } from './views/detail.js'
import { settingsView, resolveSettingsRoute, rememberSettingsNav, resetSettingsRail } from './views/settings.js'
import { watchView, disposeWatch } from './views/watch.js'
import { readView, disposeRead } from './views/read.js'
import { downloadsView } from './views/downloads.js'
import { beginAutoLoadRender, checkAutoLoadAfterRender } from './autoload.js'
import { normalizeDetailLayout, DETAIL_LAYOUT_VERSION } from './detail-layout.js'
import { actionForEvent, resolveBindings } from './shortcuts.js'

const VIEWS = { home: homeView, discover: discoverView, search: searchView }
const DS = window.deepsync
const WIN = !!(DS && DS.platform === 'win32')

// ---- 全局快捷键 & 命令面板（r17）----
const paletteState = { open: false, q: '', sel: 0, el: null }
function paletteCommands() {
  const secLabel = (SECTIONS[S.section] && SECTIONS[S.section].label) || ''
  return [
    { id: 'nav-home', group: '页面', label: `书架 · ${secLabel}`, run: () => go(`#/${S.section}/home`) },
    { id: 'nav-discover', group: '页面', label: `发现 · ${secLabel}`, run: () => go(`#/${S.section}/discover`) },
    { id: 'nav-search', group: '页面', label: `搜索 · ${secLabel}`, run: () => go(`#/${S.section}/search`) },
    { id: 'nav-downloads', group: '页面', label: '下载管理', run: () => go('#/downloads') },
    { id: 'nav-settings', group: '页面', label: '设置', run: () => go('#/settings') },
    { id: 'nav-backup', group: '页面', label: '设置 · 备份与同步', run: () => go('#/settings/backup') },
    { id: 'nav-windows', group: '页面', label: '设置 · Windows 集成', run: () => go('#/settings/windows') },
    { id: 'nav-shortcuts', group: '页面', label: '设置 · 快捷键与命令', run: () => go('#/settings/shortcuts') },
    { id: 'act-theme', group: '操作', label: '切换浅色 / 深色', run: async () => { const next = (S.settings && S.settings.colorMode) === 'dark' ? 'light' : 'dark'; execKeyAction('theme') } },
    { id: 'act-hc', group: '操作', label: '切换高对比度模式', run: async () => { const cur = !!(S.settings && S.settings.highContrast); S.settings = await api('settings:set', { highContrast: !cur }); applyTheme(S.settings); render(); toast(!cur ? '已开启高对比度' : '已关闭高对比度') } },
    { id: 'act-check', group: '操作', label: '立即检查追更', run: () => execKeyAction('checkUpdates') },
    { id: 'act-sync', group: '操作', label: '立即同步追踪站', run: () => execKeyAction('syncNow') },
    { id: 'act-backup', group: '操作', label: '立即本地备份', run: async () => { try { const r = await api('backup:now', {}); toast(r && r.path ? `已备份到 ${r.path}` : '已备份') } catch (e) { toast(`备份失败：${(e && e.message) || e}`) } } },
    { id: 'act-datadir', group: '操作', label: '打开应用数据目录', run: () => api('app:openDataDir').catch(() => {}) },
  ]
}
function closePalette() {
  paletteState.open = false
  if (paletteState.el) { paletteState.el.remove(); paletteState.el = null }
  window.removeEventListener('keydown', paletteKeyHandler, true)
}
function paintPalette() {
  if (!paletteState.el) return
  const box = paletteState.el.querySelector('.om-palette-list')
  if (!box) return
  const q = paletteState.q.trim().toLowerCase()
  const all = paletteCommands()
  const list = q ? all.filter((c) => `${c.group} ${c.label} ${c.id}`.toLowerCase().includes(q)) : all
  if (paletteState.sel >= list.length) paletteState.sel = 0
  box.replaceChildren(...(list.length ? list.map((c, i) => h('button', {
    class: 'om-palette-item' + (i === paletteState.sel ? ' is-sel' : ''), type: 'button',
    onmouseenter: () => { paletteState.sel = i; paintPalette() },
    onclick: () => { closePalette(); Promise.resolve(c.run()).catch((e) => toast(`操作失败：${(e && e.message) || e}`)) },
  }, h('span', null, `${c.group} · ${c.label}`), h('small', null, ''))) : [h('div', { class: 'om-palette-empty' }, '没有匹配的命令')]))
}
function paletteKeyHandler(e) {
  if (!paletteState.open) return
  const list = (() => {
    const q = paletteState.q.trim().toLowerCase()
    const all = paletteCommands()
    return q ? all.filter((c) => `${c.group} ${c.label} ${c.id}`.toLowerCase().includes(q)) : all
  })()
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePalette(); return }
  if (e.key === 'ArrowDown') { e.preventDefault(); paletteState.sel = Math.min(list.length - 1, paletteState.sel + 1); paintPalette(); return }
  if (e.key === 'ArrowUp') { e.preventDefault(); paletteState.sel = Math.max(0, paletteState.sel - 1); paintPalette(); return }
  if (e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation()
    const c = list[paletteState.sel]
    if (c) { closePalette(); Promise.resolve(c.run()).catch((err) => toast(`操作失败：${(err && err.message) || err}`)) }
  }
}
function openPalette() {
  if (paletteState.open) return
  paletteState.open = true
  paletteState.q = ''
  paletteState.sel = 0
  const input = h('input', { class: 'om-palette-input', type: 'search', placeholder: '输入页面或操作名称…', 'aria-label': '命令面板', oninput: (e) => { paletteState.q = e.target.value; paletteState.sel = 0; paintPalette() } })
  const mask = h('div', { class: 'om-palette-mask', onmousedown: (e) => { if (e.target === mask) closePalette() } },
    h('div', { class: 'om-palette', role: 'dialog', 'aria-label': '命令面板' },
      h('div', { class: 'om-palette-head' }, icon('search', 16), input),
      h('div', { class: 'om-palette-list' }),
      h('div', { class: 'om-palette-foot' }, '↑↓ 选择 · Enter 执行 · Esc 关闭')))
  paletteState.el = mask
  document.body.append(mask)
  paintPalette()
  window.addEventListener('keydown', paletteKeyHandler, true)
  setTimeout(() => input.focus(), 0)
}
const lastKeyAction = { at: 0, id: '' }
async function execKeyAction(id) {
  const now = Date.now()
  if (lastKeyAction.id === id && now - lastKeyAction.at < 400) return
  lastKeyAction.id = id; lastKeyAction.at = now
  try {
    if (id === 'palette') return openPalette()
    if (id === 'home') return go(`#/${S.section}/home`)
    if (id === 'discover') return go(`#/${S.section}/discover`)
    if (id === 'search' || id === 'focusSearch') {
      if (location.hash !== `#/${S.section}/search`) go(`#/${S.section}/search`)
      setTimeout(() => { const inp = document.querySelector('.search-input, [data-role="search-input"], input[type="search"]'); if (inp) inp.focus() }, 120)
      return
    }
    if (id === 'downloads') return go('#/downloads')
    if (id === 'settings') return go('#/settings')
    if (id === 'theme') {
      const cur = (S.settings && (S.settings.colorMode === 'dark' || (S.settings.colorMode === 'system' && document.documentElement.dataset.mode === 'dark')))
      S.settings = await api('settings:set', { colorMode: cur ? 'light' : 'dark' })
      applyTheme(S.settings); render()
      return
    }
    if (id === 'checkUpdates') {
      toast('正在检查更新…')
      const r = await api('updates:check', {})
      const n = r && Array.isArray(r.events) ? r.events.length : (r && Array.isArray(r.items) ? r.items.length : 0)
      toast(n ? `发现 ${n} 部作品有更新` : '没有发现更新')
      return
    }
    if (id === 'syncNow') {
      const r = await api('lib:sync', {})
      toast(r && r.provider && r.provider !== 'local' ? `同步完成：推送 ${r.pushed || 0} · 拉取 ${r.pulled || 0}` : '当前使用本地库，无需同步')
    }
  } catch (e) {
    toast(`操作失败：${(e && e.message) || e || '未知错误'}`)
  }
}
function setupShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (paletteState.open) return
    const t = e.target
    const tag = t && t.tagName ? t.tagName.toLowerCase() : ''
    const editing = tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)
    const combo = `${e.ctrlKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${String(e.key || '').toLowerCase()}`
    // 输入框里只放行带 Ctrl/Alt 的组合键，避免把普通字母抢走
    if (editing && !e.ctrlKey && !e.altKey && !e.metaKey) return
    // 命令面板无论改键如何都可以用 Ctrl+K 兜底唤出
    if (combo === 'ctrl+k') { e.preventDefault(); openPalette(); return }
    const id = actionForEvent(e, S.settings && S.settings.shortcuts)
    if (!id) return
    if (id === 'focusSearch' && editing) return
    e.preventDefault()
    execKeyAction(id)
  })
}
let dlActiveCount = 0
let dlBadgeTimer = 0

function paintDlBadge() {
  const b = document.querySelector('.side-downloads .side-badge')
  if (!b) return
  b.textContent = dlActiveCount > 99 ? '99+' : String(dlActiveCount)
  b.hidden = !dlActiveCount
}
function refreshDlBadge() {
  clearTimeout(dlBadgeTimer)
  dlBadgeTimer = setTimeout(async () => {
    try {
      const l = await api('dl:list')
      dlActiveCount = Math.max(0, Number(l && l.activeCount) || 0)
      paintDlBadge()
    } catch { /* 忽略 */ }
  }, 80)
}

// 侧栏：品牌 → 当前板块的页面 → 设置；板块切换方块固定在窗口右下角。
// 侧栏默认是 64px 简化图标栏（所有页面一致），右键单击展开成完整 232px，鼠标移出立即收回；键盘 Tab 聚焦也会展开。
let sideWired = false
function buildSidebar() {
  const side = document.getElementById('sidebar')
  if (!side) return
  const sec = SECTIONS[S.section]

  const brand = h('div', { class: 'side-brand' },
    h('div', { class: 'brand-mark', 'aria-hidden': 'true' }, h('span', { class: 'brand-glyph' })),
    h('div', { class: 'brand-text' },
      h('div', { class: 'brand-name' }, 'Omnibus'),
      h('div', { class: 'brand-sub' }, '追番 · 追漫 · 追轻小说')))

  const navItems = PAGES.map((p) => h('a', {
    class: 'side-item',
    'data-page': p.id,
    href: `#/${S.section}/${p.id}`,
  }, icon(p.icon, 18), h('span', { class: 'side-item-label' }, p.label || sec.trackLabel)))

  const settingsLink = h('a', { class: 'side-item side-settings', 'data-page': 'settings', href: '#/settings' },
    icon('settings', 18), h('span', { class: 'side-item-label' }, '设置'))
  const downloadsLink = h('a', { class: 'side-item side-downloads', 'data-page': 'downloads', href: '#/downloads', title: '下载' },
    icon('download', 18), h('span', { class: 'side-item-label' }, '下载'),
    h('span', { class: 'side-badge', 'data-role': 'dl-badge', hidden: true }, '0'))

  // 「导航」小标题已按 2026-12-22 反馈删除（两态都不再显示）；「下载」固定在侧栏底部、设置上方
  mount(side,
    brand,
    h('nav', { class: 'side-nav', 'aria-label': '板块页面' }, navItems),
    h('div', { class: 'side-spacer' }),
    h('div', { class: 'side-sep' }),
    downloadsLink,
    settingsLink)
  paintDlBadge()
  if (!sideWired) {
    sideWired = true
    wireRailExpand(side)
  }
  buildSecDock()
}

// 右下角的 Q 弹小方块：当前板块图标 + 悬停提示；按住后向左上展开 90° 扇形。
function buildSecDock() {
  const sec = SECTIONS[S.section]
  const fab = h('button', {
    class: 'sec-fab', type: 'button', 'data-section': S.section,
    'aria-label': `当前${sec.label}板块，按住并向左上拖动切换`,
    'aria-haspopup': 'menu', 'aria-expanded': 'false',
  }, icon(S.section, 26))
  fab.addEventListener('pointerdown', (e) => beginSecHold(e, fab))
  fab.addEventListener('contextmenu', (e) => e.preventDefault())
  fab.addEventListener('dragstart', (e) => e.preventDefault())
  const tip = h('span', { class: 'sec-fab-tip', 'aria-hidden': 'true' }, `当前：${sec.label} · 按住拖动切换`)
  const dock = h('div', { id: 'sec-dock', class: 'sec-dock' }, tip, fab)
  const old = document.getElementById('sec-dock')
  if (old) old.replaceWith(dock)
  else document.body.append(dock)
}

// 板块扇选：按住右下角小方块 → 向左上展开 90° 弧形选项（无扇形背景板）→ 拖到目标松手即切换；松在其他地方取消。
const SEC_ANGLES = { anime: 195, manga: 225, novel: 255 } // 屏幕坐标：180° 正左、270° 正上，区间内即左上 90°
const SEC_ARC_R = 172
const SEC_CARD_OFFSET = 418 // 提示卡放在弧线左侧的横向偏移（228 + 14 + 176）
const SEC_HOLD_MS = 160
let secDial = null
let secHold = null
let lastRenderedHash = ''

function ensureSecDial() {
  if (secDial) return secDial
  const cardIco = h('span', { class: 'sec-dial-now-ico' })
  const cardName = h('span', { class: 'sec-dial-now-name' })
  const tip = h('div', { class: 'sec-dial-tip' }, '按住拖动到目标板块，松开切换')
  const card = h('div', { class: 'sec-dial-card' },
    h('div', { class: 'sec-dial-eyebrow' }, '切换板块'),
    h('div', { class: 'sec-dial-now' }, cardIco, cardName),
    tip)
  const optsWrap = h('div', { class: 'sec-dial-opts' })
  const opts = SECTION_ORDER.map((id, i) => {
    const opt = h('div', { class: 'sec-dial-opt', 'data-sec': id, role: 'menuitem' },
      icon(id, 22), h('span', { class: 'sec-dial-opt-label' }, SECTIONS[id].label))
    opt.style.setProperty('--i', String(i))
    optsWrap.append(opt)
    return opt
  })
  const root = h('div', { class: 'sec-dial', 'aria-hidden': 'true' }, card, optsWrap)
  document.body.append(root)
  secDial = { root, card, cardIco, cardName, tip, opts, centers: new Map(), hot: undefined, anchor: null }
  return secDial
}

function setSecDialHot(id) {
  const d = secDial
  if (!d || d.hot === id) return
  d.hot = id
  for (const opt of d.opts) opt.classList.toggle('is-hot', opt.dataset.sec === id)
  const sec = SECTIONS[id || S.section]
  d.cardIco.replaceChildren(icon(sec.id, 18))
  d.cardName.textContent = sec.label
  d.tip.textContent = !id
    ? '按住拖动到目标板块，松开切换'
    : id === S.section
      ? '松开保持当前板块，拖到其他板块切换'
      : `松开切换到「${sec.label}」`
}

function secDialHit(x, y) {
  const d = secDial
  if (!d) return null
  let best = null
  let bestD = Infinity
  for (const [id, c] of d.centers) {
    const dist = Math.hypot(x - c.x, y - c.y)
    if (dist < bestD) { bestD = dist; best = id }
  }
  return bestD <= 54 ? best : null
}

function openSecDial(anchor) {
  const d = ensureSecDial()
  const r = anchor.getBoundingClientRect()
  const dr = anchor.closest('.sec-dock')?.getBoundingClientRect()
  // 以小方块未缩放时的右下角作为 90° 扇形圆心（dock 本身不做缩放/位移动画，取它最稳）。
  const cx = dr ? dr.right : r.right
  const cy = dr ? dr.bottom : r.bottom
  d.anchor = anchor
  d.root.style.setProperty('--ox', `${cx.toFixed(1)}px`)
  d.root.style.setProperty('--oy', `${cy.toFixed(1)}px`)
  d.card.style.left = `${Math.max(12, Math.min(window.innerWidth - 188, Math.round(cx - SEC_CARD_OFFSET)))}px`
  d.card.style.top = `${Math.max(12, Math.min(window.innerHeight - 104, Math.round(cy - 210)))}px`
  d.centers.clear()
  for (const opt of d.opts) {
    const id = opt.dataset.sec
    const rad = (SEC_ANGLES[id] * Math.PI) / 180
    const x = cx + Math.cos(rad) * SEC_ARC_R
    const y = cy + Math.sin(rad) * SEC_ARC_R
    opt.style.setProperty('--dx', `${(x - cx).toFixed(1)}px`)
    opt.style.setProperty('--dy', `${(y - cy).toFixed(1)}px`)
    opt.classList.toggle('is-current', id === S.section)
    d.centers.set(id, { x, y })
  }
  d.hot = undefined
  setSecDialHot(S.section)
  d.root.setAttribute('aria-hidden', 'false')
  anchor.setAttribute('aria-expanded', 'true')
  anchor.classList.add('is-holding')
  anchor.closest('.sec-dock')?.classList.add('is-holding')
  document.body.classList.add('sec-holding')
  void d.root.offsetWidth
  d.root.classList.add('is-open')
}

function closeSecDial() {
  const d = secDial
  if (!d) return
  d.root.classList.remove('is-open')
  d.root.setAttribute('aria-hidden', 'true')
  if (d.anchor) {
    d.anchor.classList.remove('is-holding')
    d.anchor.setAttribute('aria-expanded', 'false')
    d.anchor.closest('.sec-dock')?.classList.remove('is-holding')
  }
  d.anchor = null
  d.hot = undefined
  for (const opt of d.opts) opt.classList.remove('is-hot')
  document.body.classList.remove('sec-holding')
}

function beginSecHold(e, anchor) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  if (secHold) endSecHold(true)
  e.preventDefault()
  try { anchor.setPointerCapture(e.pointerId) } catch { /* 忽略 */ }
  anchor.classList.add('is-pressing')
  secHold = {
    pointerId: e.pointerId, anchor, opened: false,
    timer: setTimeout(() => {
      if (!secHold) return
      secHold.opened = true
      secHold.anchor.classList.remove('is-pressing')
      openSecDial(secHold.anchor)
    }, SEC_HOLD_MS),
  }
}

function moveSecHold(e) {
  if (!secHold || e.pointerId !== secHold.pointerId || !secHold.opened) return
  const id = secDialHit(e.clientX, e.clientY)
  if (id !== secDial.hot) setSecDialHot(id)
}

function endSecHold(cancel = false) {
  if (!secHold) return
  const h = secHold
  secHold = null
  clearTimeout(h.timer)
  try { h.anchor.releasePointerCapture(h.pointerId) } catch { /* 忽略 */ }
  h.anchor.classList.remove('is-pressing')
  if (!h.opened) return
  const target = cancel ? null : secDialHit(h._x, h._y)
  closeSecDial()
  if (target && target !== S.section) switchSection(target)
}

function onSecPointerUp(e) {
  if (!secHold || e.pointerId !== secHold.pointerId) return
  secHold._x = e.clientX
  secHold._y = e.clientY
  endSecHold(false)
}

function cancelSecHold() {
  endSecHold(true)
}

window.addEventListener('pointermove', (e) => {
  if (!secHold || e.pointerId !== secHold.pointerId) return
  secHold._x = e.clientX
  secHold._y = e.clientY
  moveSecHold(e)
})
window.addEventListener('pointerup', onSecPointerUp)
window.addEventListener('pointercancel', cancelSecHold)
window.addEventListener('blur', cancelSecHold)
window.addEventListener('resize', cancelSecHold)
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (secHold) { e.preventDefault(); cancelSecHold(); return }
  // 详情页：返回按钮绑定 Esc；输入框聚焦或存在弹窗时先让浮层处理，不触发返回
  if (!S.route || S.route.name !== 'work' || e.defaultPrevented) return
  const t = e.target
  const tag = (t && t.tagName) || ''
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (t && t.isContentEditable)) return
  if (document.querySelector('.om-modal.is-open')) return
  const back = document.querySelector('.detail-page [data-act="back"]')
  if (back) { e.preventDefault(); back.click() }
})

function switchSection(id) {
  if (!SECTIONS[id] || id === S.section) return
  // 切板块时保持当前页面类型：发现→发现、搜索→搜索、设置→设置；
  // 详情 / 播放 / 阅读这类绑定具体作品的页面没有对应板块的同名入口，回落到目标板块书架。
  const current = parseHash()
  S.section = id
  buildSidebar()
  let nextHash = `#/${id}/home`
  // 设置页：保持当前设置一级页（#/settings/<一级>），不把 hash 退回 #/settings
  if (current.name === 'settings') nextHash = /^#\/settings\//.test(location.hash) ? location.hash : '#/settings'
  else if (['home', 'discover', 'search'].includes(current.name) && current.section) {
    nextHash = `#/${id}/${current.name}`
  }
  go(nextHash)
  // 设置页 / 原本没有 hash 时地址不变，侧栏和方块被重建后需要补一次高亮
  if (location.hash === nextHash) markActive(parseHash())
  // 记住上次选的板块（失败不影响使用）
  api('settings:set', { mode: id }).then((saved) => { S.settings = saved }).catch(() => {})
}

function markActive(route) {
  const section = route.section || S.section
  const fab = document.querySelector('.sec-fab')
  if (fab) fab.dataset.section = section
  document.querySelectorAll('.side-nav .side-item').forEach((a) => {
    a.classList.toggle('is-active', !['settings', 'downloads'].includes(route.name) && a.dataset.page === route.name)
  })
  const dl = document.querySelector('.side-downloads')
  if (dl) dl.classList.toggle('is-active', route.name === 'downloads')
  const st = document.querySelector('.side-settings')
  if (st) st.classList.toggle('is-active', route.name === 'settings')
}

function normalizeTrackHash() {
  const raw = location.hash || ''
  const m = raw.match(/^#\/(anime|manga|novel)\/(?:track(?:\/.*)?|local(?:\/.*)?)$/)
  if (!m) return
  try { history.replaceState(null, '', `#/${m[1]}/home`) } catch { /* 忽略 */ }
}

function render() {
  normalizeTrackHash()
  let route = parseHash()
  // 设置页扁平化：一级分类即一页（#/settings/<一级>）；旧二级深链 #/settings/<一级>/<二级> 保留用于定位滚动到对应块
  if (route.name === 'settings') {
    const nav = resolveSettingsRoute(route.settings)
    const canonical = nav.l2 ? `#/settings/${nav.l1}/${nav.l2}` : `#/settings/${nav.l1}`
    if ((location.hash || '') !== canonical) {
      try { history.replaceState(history.state, '', canonical) } catch { /* 忽略 */ }
    }
    route = { name: 'settings', section: null, settings: nav }
    rememberSettingsNav(nav.l1)
  } else {
    // 离开设置页：清掉一级栏的「展开」记忆，下次进设置页回到默认简化态
    resetSettingsRail()
  }
  // 给每一条新的历史记录记下来源页 hash（返回键按真实链路退回；刷新 / 后退时保留原记录）
  const rawHash = location.hash || ''
  if (!(history.state && history.state.__om && typeof history.state.__om.from === 'string')) {
    const from = lastRenderedHash && lastRenderedHash !== rawHash ? lastRenderedHash : ''
    try { history.replaceState({ ...(history.state || {}), __om: { from } }, '', location.href) } catch { /* 忽略 */ }
  }
  lastRenderedHash = rawHash
  S.route = route
  // 播放页 / 阅读页是全屏内容，收起右下角的板块方块，避免挡住播放器和翻页控件。
  const immersive = route.name === 'watch' || route.name === 'read'
  document.body.classList.toggle('sec-dock-hidden', immersive)
  if (immersive && secHold) cancelSecHold()
  if (route.section && route.section !== S.section) {
    S.section = route.section
    buildSidebar()
  }
  markActive(route)
  const routeKey = ['work', 'watch', 'read'].includes(route.name)
    ? `${route.name}:${route.section}:${route.provider}:${route.id}:${route.ep != null ? route.ep : ''}`
    : route.name === 'settings' && route.settings
      ? `settings:${route.settings.l1}`
      : `${route.name}:${route.section || ''}`
  beginAutoLoadRender(routeKey)
  // 离开播放 / 阅读页时停掉视频、HLS、计时器并保存断点
  if (S.renderedKey && S.renderedKey !== routeKey) {
    if (S.renderedKey.startsWith('watch:')) disposeWatch()
    if (S.renderedKey.startsWith('read:')) disposeRead()
  }
  const view = route.name === 'settings'
    ? settingsView(route)
    : route.name === 'downloads'
      ? downloadsView(route)
      : route.name === 'work'
        ? detailView(route)
        : route.name === 'watch'
          ? watchView(route)
          : route.name === 'read'
            ? readView(route)
            : (VIEWS[route.name] || homeView)(route.section || S.section)
  const host = document.getElementById('view')
  const main = document.getElementById('main')
  // 同一页面内的重绘（改设置、改进度、详情加载完成等）保留滚动位置；换页面 / 换作品才回到顶部
  const keepScroll = main && routeKey === S.renderedKey ? main.scrollTop : 0
  // 播放器 / 阅读器自己管理 DOM：同一路由重复渲染时直接保留原来的节点，避免打断 <video>
  if (host && !(host.firstChild === view && host.childNodes.length === 1)) host.replaceChildren(view)
  if (main) main.scrollTop = keepScroll
  S.renderedKey = routeKey
  lastRenderedHash = location.hash || rawHash
  checkAutoLoadAfterRender()
}

async function boot() {
  if (WIN && DS.win) {
    try {
      const info = await DS.win.info()
      if (info && info.titlebarHeight) document.documentElement.style.setProperty('--tb-h', `${info.titlebarHeight}px`)
    } catch { /* 取不到就用 CSS 默认值 */ }
  }

  try {
    S.settings = await api('settings:get')
  } catch {
    S.settings = null
  }
  // 第十五轮：详情页布局移除放送表并落盘（v2→v3 保留顺序 / 开关 / 列宽 / 最大行，仅丢弃 episodes；更早格式仍合并 online/local、行重置 2；以后由 v:3 版本号区分）
  const rawLayout = S.settings && S.settings.detailLayout
  if (rawLayout && !(typeof rawLayout === 'object' && rawLayout.v === DETAIL_LAYOUT_VERSION && Array.isArray(rawLayout.items))) {
    try {
      S.settings = await api('settings:set', { detailLayout: { v: DETAIL_LAYOUT_VERSION, items: normalizeDetailLayout(rawLayout) } })
    } catch { /* 写盘失败也继续用迁移后的内存布局渲染 */ }
  }
  S.section = sectionOf(S.settings && S.settings.mode)
  applyTheme(S.settings || {})

  // 本地库、书架（含本地导入 / 离线下载）、追踪状态：取不到也照常进入界面（各页面按空数据渲染）
  await Promise.allSettled([loadShelf(), loadTrackers()])
  refreshDlBadge()

  buildSidebar()
  setupShortcuts()
  window.addEventListener('hashchange', render)
  window.addEventListener('om:rerender', render)
  // 主题变化（含跟随系统时系统深浅色切换）后重画当前页，让设置页的"当前生效"提示保持准确
  window.addEventListener('om:theme', render)

  if (WIN && DS.win) {
    if (DS.win.onNavigate) DS.win.onNavigate((p) => {
      if (typeof p !== 'string' || !p) return
      go(p.startsWith('#') ? p : `#${p.startsWith('/') ? p : `/${p}`}`)
    })
    if (DS.win.onToast) DS.win.onToast((m) => { if (typeof m === 'string' && m) toast(m) })
    if (DS.win.onUpdate) DS.win.onUpdate((ev) => {
      if (ev && ev.type === 'downloaded') toast(`新版本 ${ev.version || ''} 已下载，下次启动会自动安装`)
    })
    if (DS.win.onOpenFile) DS.win.onOpenFile(async (file) => {
      const p = file && typeof file === 'object' ? file.path : (typeof file === 'string' ? file : '')
      if (!p) return
      const kind = file && typeof file === 'object' ? file.kind : ''
      const section = kind === 'comic' ? 'manga' : kind === 'epub' ? 'novel' : S.section
      try {
        const r = await api('local:import', { paths: [p], section })
        const n = (r.imported || []).length
        const sk = (r.skipped || []).length
        if (n) {
          toast(`已导入到${SECTIONS[section].label}本地库${sk ? `（跳过 ${sk} 项）` : ''}`)
          await loadShelf().catch(() => {})
          const target = `#/${section}/home`
          if (location.hash === target) render()
          else go(target)
        } else {
          toast((r.skipped && r.skipped[0] && r.skipped[0].reason) || '没有可导入的内容（支持 CBZ / EPUB）')
        }
      } catch (err) {
        toast(`导入失败：${(err && err.message) || '未知错误'}`)
      }
    })
    if (DS.win.ready) { try { DS.win.ready() } catch { /* 忽略 */ } }
  }

  // ---- 阶段 5 / 书架：主进程推送（本地文件夹变化 / 下载进度 / 后台更新检查）与全局拖拽导入 ----
  if (DS.onLocal) DS.onLocal(() => {
    window.dispatchEvent(new CustomEvent('om:local'))
    loadShelf().then(() => {
      const onLocalSettings = S.route && S.route.name === 'settings' && S.route.settings && S.route.settings.l1 === 'local'
      if (S.route && S.route.name === 'home' && !onLocalSettings) render()
    }).catch(() => {})
  })
  if (DS.onDownload) DS.onDownload((ev) => {
    const type = ev && ev.type
    // 先广播给当前页（下载管理页 / 下载弹窗 / 播放阅读页状态徽标），再统一处理角标和库同步
    window.dispatchEvent(new CustomEvent('om:dl', { detail: ev }))
    refreshDlBadge()
    if (type === 'batch-done') {
      if (ev.failed) toast(`离线下载结束：${ev.done} 项完成，${ev.failed} 项失败`)
      else toast(`离线下载完成：${ev.done} 项，可到「下载」页离线观看`)
    }
    if (type === 'cleared') {
      toast('已清空全部离线下载')
    }
    const needShelf = (type === 'progress' && (ev.state === 'done' || ev.state === 'removed')) || type === 'removed' || type === 'cleared' || type === 'batch-done'
    if (needShelf) {
      loadShelf().then(() => {
        if (S.route && S.route.name === 'home') render()
      }).catch(() => {})
    }
  })
  if (DS.onUpdates) DS.onUpdates(() => {
    loadShelf().then(() => { if (S.route && S.route.name === 'home') render() }).catch(() => {})
  })
  setupDropImport()

  if (!location.hash) location.hash = `#/${S.section}/home`
  render()
}

// 拖拽文件 / 文件夹进窗口 → local:import（原地引用，不复制文件）→ 自动归类到动画 / 漫画 / 小说
function setupDropImport() {
  let overlay = document.getElementById('drop-overlay')
  if (!overlay) {
    overlay = document.createElement('div')
    overlay.id = 'drop-overlay'
    overlay.className = 'drop-overlay'
    overlay.innerHTML = '<div class="drop-card"><div class="drop-ico">⤓</div><div class="drop-title">松开导入本地库</div><div class="drop-sub">支持视频（MKV / MP4 / WebM）、漫画（CBZ / ZIP）、小说（EPUB / TXT），也可拖整个文件夹</div></div>'
    document.body.append(overlay)
  }
  let depth = 0
  const hasFiles = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files')
  const hide = () => { depth = 0; overlay.classList.remove('is-on') }
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    depth++
    overlay.classList.add('is-on')
  })
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  })
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return
    depth = Math.max(0, depth - 1)
    if (depth === 0) overlay.classList.remove('is-on')
  })
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    hide()
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
    const paths = files.map((f) => (DS && DS.pathForFile ? DS.pathForFile(f) : f.path || '')).filter(Boolean)
    if (!paths.length) {
      toast('没有拿到文件路径，请拖动本地文件或文件夹，而不是网页内容')
      return
    }
    try {
      const r = await api('local:import', { paths, section: S.section })
      const n = (r.imported || []).length
      const sk = (r.skipped || []).length
      if (n) toast(`已导入 ${n} 项到本地库${sk ? `（跳过 ${sk} 项）` : ''}`)
      else toast((r.skipped && r.skipped[0] && r.skipped[0].reason) || '没有可导入的文件（支持视频 / CBZ / EPUB / TXT）')
      await loadShelf().catch(() => {})
      const onLocalSettings = S.route && S.route.name === 'settings' && S.route.settings && S.route.settings.l1 === 'local'
      if (n && S.route && (S.route.name === 'home' || onLocalSettings)) render()
    } catch (err) {
      toast(`导入失败：${(err && err.message) || '未知错误'}`)
    }
  })
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', (e) => e.preventDefault())
}

boot()