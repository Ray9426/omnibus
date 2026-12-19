// 入口：读设置 → 套主题 → 画侧栏 → 按 hash 路由渲染页面；处理板块切换与主进程发来的事件。
import { h, S, SECTIONS, SECTION_ORDER, PAGES, api, toast, parseHash, sectionOf, mount, go } from './core.js'
import { applyTheme } from './theme.js'
import { icon } from './icons.js'
import { loadLibrary, loadTrackers, loadUpdates } from './data.js'
import { homeView } from './views/home.js'
import { discoverView } from './views/discover.js'
import { searchView } from './views/search.js'
import { trackView } from './views/track.js'
import { localView, invalidateLocal } from './views/local.js'
import { detailView } from './views/detail.js'
import { settingsView } from './views/settings.js'
import { watchView, disposeWatch } from './views/watch.js'
import { readView, disposeRead } from './views/read.js'

const VIEWS = { home: homeView, discover: discoverView, search: searchView, track: trackView, local: localView }
const DS = window.deepsync
const WIN = !!(DS && DS.platform === 'win32')

// 侧栏：品牌 → 三个板块 → 当前板块的五个页面 → 设置
function buildSidebar() {
  const side = document.getElementById('sidebar')
  if (!side) return
  const sec = SECTIONS[S.section]

  const brand = h('div', { class: 'side-brand' },
    h('div', { class: 'brand-mark', 'aria-hidden': 'true' }, h('span', { class: 'brand-glyph' })),
    h('div', null,
      h('div', { class: 'brand-name' }, 'Omnibus'),
      h('div', { class: 'brand-sub' }, '追番 · 追漫 · 追轻小说')))

  const secBtns = SECTION_ORDER.map((id) => h('button', {
    class: 'sec-btn' + (id === S.section ? ' is-active' : ''),
    type: 'button',
    'data-section': id,
    onclick: () => switchSection(id),
  }, icon(id, 18), h('span', null, SECTIONS[id].label)))

  const navItems = PAGES.map((p) => h('a', {
    class: 'side-item',
    'data-page': p.id,
    href: `#/${S.section}/${p.id}`,
  }, icon(p.icon, 18), h('span', null, p.label || sec.trackLabel)))

  const settingsLink = h('a', { class: 'side-item side-settings', 'data-page': 'settings', href: '#/settings' },
    icon('settings', 18), h('span', null, '设置'))

  mount(side,
    brand,
    h('div', { class: 'side-label' }, '板块'),
    h('div', { class: 'sections' }, secBtns),
    h('div', { class: 'side-sep' }),
    h('div', { class: 'side-label' }, '导航'),
    h('nav', { class: 'side-nav', 'aria-label': '板块页面' }, navItems),
    h('div', { class: 'side-spacer' }),
    h('div', { class: 'side-sep' }),
    settingsLink)
}

function switchSection(id) {
  if (!SECTIONS[id] || id === S.section) {
    if (!SECTIONS[id]) return
  }
  S.section = id
  buildSidebar()
  go(`#/${id}/home`)
  // 记住上次选的板块（失败不影响使用）
  api('settings:set', { mode: id }).then((next) => { S.settings = next }).catch(() => {})
}

function markActive(route) {
  const section = route.section || S.section
  document.querySelectorAll('.sec-btn').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.section === section)
  })
  document.querySelectorAll('.side-nav .side-item').forEach((a) => {
    a.classList.toggle('is-active', route.name !== 'settings' && a.dataset.page === route.name)
  })
  const st = document.querySelector('.side-settings')
  if (st) st.classList.toggle('is-active', route.name === 'settings')
}

function render() {
  const route = parseHash()
  S.route = route
  if (route.section && route.section !== S.section) {
    S.section = route.section
    buildSidebar()
  }
  markActive(route)
  const routeKey = ['work', 'watch', 'read'].includes(route.name)
    ? `${route.name}:${route.section}:${route.provider}:${route.id}`
    : `${route.name}:${route.section || ''}`
  // 离开播放 / 阅读页时停掉视频、HLS、计时器并保存断点
  if (S.renderedKey && S.renderedKey !== routeKey) {
    if (S.renderedKey.startsWith('watch:')) disposeWatch()
    if (S.renderedKey.startsWith('read:')) disposeRead()
  }
  const view = route.name === 'settings'
    ? settingsView()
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
  S.section = sectionOf(S.settings && S.settings.mode)
  applyTheme(S.settings || {})

  // 本地库、追踪状态、更新列表：取不到也照常进入界面（各页面按空数据渲染）
  await Promise.allSettled([loadLibrary(), loadTrackers(), loadUpdates()])

  buildSidebar()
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
    if (DS.win.ready) { try { DS.win.ready() } catch { /* 忽略 */ } }
  }

  // ---- 阶段 5：主进程推送（本地文件夹变化 / 下载进度 / 后台更新检查）与全局拖拽导入 ----
  if (DS.onLocal) DS.onLocal(() => {
    invalidateLocal()
    if (S.route && S.route.name === 'local') render()
  })
  if (DS.onDownload) DS.onDownload((ev) => {
    if (ev && ev.type === 'progress' && ev.state === 'done') invalidateLocal()
    window.dispatchEvent(new CustomEvent('om:dl', { detail: ev }))
  })
  if (DS.onUpdates) DS.onUpdates(() => {
    loadUpdates().then(() => { if (S.route && S.route.name === 'home') render() }).catch(() => {})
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
      invalidateLocal()
      if (n) toast(`已导入 ${n} 项到「本地」库${sk ? `（跳过 ${sk} 项）` : ''}`)
      else toast((r.skipped && r.skipped[0] && r.skipped[0].reason) || '没有可导入的文件（支持视频 / CBZ / EPUB / TXT）')
      if (n && S.route && S.route.name === 'local') render()
    } catch (err) {
      toast(`导入失败：${(err && err.message) || '未知错误'}`)
    }
  })
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', (e) => e.preventDefault())
}

boot()