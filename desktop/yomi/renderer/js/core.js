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