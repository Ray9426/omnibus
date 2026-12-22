// 核心小工具：全局状态、DOM 构造、IPC 调用、提示条、hash 路由解析。
export const SECTION_ORDER = ['anime', 'manga', 'novel']

export const SECTIONS = {
  anime: { id: 'anime', label: '动画', trackLabel: '我的追番' },
  manga: { id: 'manga', label: '漫画', trackLabel: '我的追漫' },
  novel: { id: 'novel', label: '轻小说', trackLabel: '我的追书' },
}

// 每个板块下的页面（原「我的追番 / 我的追漫 / 我的追书」已并入书架）
export const PAGES = [
  { id: 'home', label: '书架', icon: 'shelf' },
  { id: 'discover', label: '发现', icon: 'discover' },
  { id: 'search', label: '搜索', icon: 'search' },
  { id: 'local', label: '本地', icon: 'local' },
]
export const PAGE_IDS = PAGES.map((p) => p.id)

export const S = {
  settings: null,
  section: 'anime',
  route: { name: 'home', section: 'anime' },
}

// 去书架页定位：长按已在书架的作品 →「去书架页」时写入 key，home.js 渲染后滚动到该卡片并短暂高亮（2026-12-22 第三轮）
export const shelfFocus = { key: '' }

// h('div', { class: 'x', onclick: fn, dataset: { page: 'home' } }, ...children)
export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'dataset') Object.assign(el.dataset, v)
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v)
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
      else if (v === true) el.setAttribute(k, '')
      else el.setAttribute(k, v)
    }
  }
  append(el, children)
  return el
}

function append(el, kids) {
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false || kid === '') continue
    if (Array.isArray(kid)) append(el, kid)
    else if (kid instanceof Node) el.appendChild(kid)
    else el.appendChild(document.createTextNode(String(kid)))
  }
}

// 用新内容替换容器里的所有子节点
export function mount(el, ...kids) {
  el.replaceChildren()
  append(el, kids)
}

// 调主进程：约定返回 { ok, value } 或 { ok: false, error }
export async function api(channel, args) {
  const ds = window.deepsync
  if (!ds || typeof ds.call !== 'function') throw new Error('主进程通道不可用')
  const res = await ds.call(channel, args)
  if (res && res.ok) return res.value
  const err = new Error((res && res.error && res.error.message) || `调用 ${channel} 失败`)
  err.code = res && res.error && res.error.code
  throw err
}

export function sectionOf(mode) {
  return SECTIONS[mode] ? mode : 'anime'
}

// '#/anime/home' / '#/settings' / '#/settings/trackers/bangumi' / '#/anime/work/bangumi/400602' → { name, section, provider?, id?, settings? }
export function parseHash() {
  const parts = (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean)
  if (parts[0] === 'settings') {
    // 设置页两级侧栏：settings = { l1, l2 }；缺省或非法子路径由 settings.js 归一后再 replace 成规范地址
    if (!parts[1]) return { name: 'settings', section: null, settings: null }
    return {
      name: 'settings', section: null,
      settings: { l1: decodeURIComponent(parts[1]), l2: parts[2] ? decodeURIComponent(parts[2]) : null },
    }
  }
  if (SECTIONS[parts[0]]) {
    if (parts[1] === 'work' && parts[2] && parts[3] != null) {
      return { name: 'work', section: parts[0], provider: decodeURIComponent(parts[2]), id: decodeURIComponent(parts[3]) }
    }
    if ((parts[1] === 'watch' || parts[1] === 'read') && parts[2] && parts[3] != null) {
      return { name: parts[1], section: parts[0], provider: decodeURIComponent(parts[2]), id: decodeURIComponent(parts[3]) }
    }
    // 旧追踪页地址统一落回书架
    if (parts[1] === 'track') return { name: 'home', section: parts[0] }
    return { name: PAGE_IDS.includes(parts[1]) ? parts[1] : 'home', section: parts[0] }
  }
  return { name: 'home', section: S.section }
}

export function go(hash) {
  if (hash === location.hash) return
  location.hash = hash
}

// 路由来源：app.js 在每次新历史记录渲染时把上一页的 hash 记进 history.state.__om.from
export function routeOrigin() {
  const st = history.state
  return st && st.__om && typeof st.__om.from === 'string' ? st.__om.from : ''
}

const normHash = (h) => {
  try { return decodeURIComponent(String(h || '')) } catch { return String(h || '') }
}

// 详情页「← 返回」：沿真实链路退回上一页（书架 / 搜索 / 发现 / 本地 / 上一个详情）；不退回阅读 / 播放页
export function backInChain(fallback) {
  const from = routeOrigin()
  if (from && !/^#\/(?:anime|manga|novel)\/(?:read|watch)(?:\/|$)/.test(from)) {
    history.back()
    return
  }
  go(fallback)
}

// 阅读 / 播放页回详情：上一页就是目标页时直接后退（保留原详情页的返回链路）；否则用替换，不把阅读页压进返回链
export function returnToRoute(hash) {
  if (!hash) return
  const from = routeOrigin()
  if (from && normHash(from) === normHash(hash)) { history.back(); return }
  if (normHash(location.hash) === normHash(hash)) return
  try {
    history.replaceState({ ...(history.state || {}), __om: { from } }, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } catch {
    location.replace(hash)
  }
}

let toastTimer = 0
export function toast(message) {
  const el = document.getElementById('toast')
  if (!el) return
  el.textContent = message
  el.classList.add('is-show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('is-show'), 2600)
}

// 让 app.js 重新渲染当前页（设置页改完主题后调用；用事件避免模块循环引用）
export function requestRender() {
  window.dispatchEvent(new Event('om:rerender'))
}

// ---- 两列「默认简化 + 悬停/聚焦展开」（2026-12-22）----
// 简化态（无 is-expanded 类）是默认态；鼠标移入延迟 delay 毫秒加 is-expanded 展开成完整态，移开立即收回；
// 键盘聚焦（focusin）立即展开，焦点离开后收回；opt.keepOpen() 为真时（如设置搜索框有词）移开/失焦也不收回。
// 设置页一级栏每次渲染都会重建 DOM：重建出的元素用 opt.open 传回上次状态，并在挂载后按最近的指针位置还原悬停态。
let _lastPtr = null
if (typeof window !== 'undefined' && window.addEventListener) {
  const trackPtr = (e) => { _lastPtr = { x: e.clientX, y: e.clientY } }
  window.addEventListener('pointermove', trackPtr, { passive: true, capture: true })
  window.addEventListener('pointerdown', trackPtr, { passive: true, capture: true })
}

export function wireRailExpand(el, opt = {}) {
  const delay = opt.delay == null ? 120 : opt.delay
  const keepOpen = typeof opt.keepOpen === 'function' ? opt.keepOpen : () => false
  // 只有键盘焦点（Tab / :focus-visible）才算「聚焦展开」；鼠标点击按钮顺带产生的焦点不占用展开态，
  // 这样「移开立即收回」在点击菜单项后依然生效（搜索框是文本输入，:focus-visible 恒为真，仍按搜索聚焦保持展开）
  const isKbdFocus = (node) => {
    if (!node || typeof node.matches !== 'function') return false
    try { return node.matches(':focus-visible') } catch { return false }
  }
  let hovered = false
  let focused = false
  let timer = 0
  let open = !!opt.open
  const apply = () => {
    const want = hovered || focused || !!keepOpen()
    if (want === open) return
    open = want
    el.classList.toggle('is-expanded', open)
    if (typeof opt.onChange === 'function') opt.onChange(open)
  }
  const clear = () => { if (timer) { clearTimeout(timer); timer = 0 } }
  el.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'touch') return
    hovered = true
    if (open || timer) return
    timer = setTimeout(() => { timer = 0; if (hovered || focused) apply() }, delay)
  })
  el.addEventListener('pointerleave', () => {
    hovered = false
    clear()
    apply()
  })
  el.addEventListener('focusin', (e) => {
    if (!isKbdFocus(e.target)) return
    focused = true
    clear()
    apply()
  })
  el.addEventListener('focusout', (e) => {
    focused = isKbdFocus(e.relatedTarget) && el.contains(e.relatedTarget)
    if (focused) return
    setTimeout(() => {
      const ae = document.activeElement
      focused = !!(ae && el.contains(ae) && isKbdFocus(ae))
      apply()
    }, 0)
  })
  if (open) el.classList.add('is-expanded')
  // 挂载后按最近指针位置还原悬停态：设置页点一级项 / 改设置会重建一级栏，指针还在栏上时不闪回简化态
  if (opt.restoreHover !== false) {
    requestAnimationFrame(() => {
      if (!el.isConnected || !_lastPtr) return
      const r = el.getBoundingClientRect()
      if (_lastPtr.x >= r.left && _lastPtr.x <= r.right && _lastPtr.y >= r.top && _lastPtr.y <= r.bottom) {
        hovered = true
        apply()
      }
    })
  }
  return { refresh: apply }
}