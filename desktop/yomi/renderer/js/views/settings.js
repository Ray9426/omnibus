// 设置页：一级分类 + 内容区（2026-12-22 第六轮去掉二级列表整列：一级即一页，二级项按顺序分块平铺）+ 搜索 + 位置记忆 + hash 深链。
import { h, S, api, toast, requestRender, go, wireRailExpand } from '../core.js'
import { icon } from '../icons.js'
import { themesOfKind } from '../themes.js'
import { MODES, applyTheme, normalizeTheme, resolvedMode } from '../theme.js'
import { D, loadTrackers, friendlyError, loadShelf } from '../data.js'
import { META_SOURCES, currentMeta, setMetaSource } from '../catalog.js'
import { RECOMMENDED_REPOS } from '../sources.js'
import { pageNodesMore } from './settings-more.js'
import {
  DETAIL_GRID_COLS, DETAIL_MAX_ROWS, DETAIL_MIN_ROWS, DETAIL_MIN_HEIGHT, DETAIL_LAYOUT_VERSION, detailRowsPx,
  normalizeDetailLayout, detailDefaultLayout, detailBlockDef, moveDetailBlock, patchDetailBlock,
} from '../detail-layout.js'

const TYPE_LABEL = { anime: '动画', manga: '漫画', novel: '小说' }
const PROJECT_URL = 'https://github.com/Ray9426/omnibus'
const NAV_MEM_KEY = 'om.settingsNav'
const DEFAULT_NAV = { l1: 'appearance' }

// 一级 9 类 / 二级 20 块（顺序即侧栏与页内分块顺序）；一级页 hash：#/settings/<l1>，旧深链 #/settings/<l1>/<l2> 定位到对应块
// 2026-12-22 第六轮：原独立「离线下载」一级并入「本地管理」，本地文件夹与离线下载都在这一页
// 2026-12-23 第十二轮：新增「详情页」一级 → 模块与顺序（拖拽排序 / 开关 / 列×行占位）
export const SETTINGS_NAV = [
  { id: 'appearance', label: '外观与主题', icon: 'sun', subs: [
    { id: 'color-mode', label: '颜色模式', sub: '浅色、深色都做了，默认浅色，也可以跟随系统；点一下立刻生效并记住。' },
    { id: 'light-theme', label: '浅色主题', sub: '浅色模式下使用的主题；打勾的那一套就是当前生效的浅色主题。' },
    { id: 'dark-theme', label: '深色主题', sub: '深色模式下使用的主题；打勾的那一套就是当前生效的深色主题。' },
    { id: 'contrast', label: '高对比度', sub: '提高文字、边框与强调色的对比度，适合强光环境或视力不佳时使用。' },
  ] },
  { id: 'detail', label: '详情页', icon: 'layout', subs: [
    { id: 'modules', label: '模块与顺序', sub: '拖动调整详情页各模块的先后顺序，开关控制显示与否，列 / 行决定每块占多大；超出的内容在块内滚动。' },
  ] },
  { id: 'metadata', label: '元数据与数据源', icon: 'layers', subs: [
    { id: 'source', label: '数据源选择', sub: '发现页、搜索页和作品详情从哪一家取数据，点一下立刻生效。' },
  ] },
  { id: 'trackers', label: '追踪与账号', icon: 'track', subs: [
    { id: 'source', label: '当前追踪来源', sub: '作品和进度总是先存在本机，不登录也能用；选了哪一家并连接后，本地改动会推送到该账号。' },
    { id: 'bangumi', label: 'Bangumi', sub: '中文番组 / 漫画 / 轻小说的收藏与进度。' },
    { id: 'anilist', label: 'AniList', sub: '动画 / 漫画 / 轻小说（轻小说是 NOVEL 分类）。' },
    { id: 'mal', label: 'MAL', sub: '动画与漫画老牌站点（轻小说在漫画列表里）。' },
    { id: 'bindings', label: '收藏同步与作品绑定', sub: '立即同步追踪站收藏、切换冲突策略，按作品手动绑定或解绑追踪站条目 ID。' },
  ] },
  { id: 'reader', label: '阅读器', icon: 'novel', subs: [
    { id: 'manga', label: '漫画阅读默认', sub: '单页 / 双页 / 条漫、整页或宽度适应、章节预加载与默认缩放。' },
    { id: 'novel', label: '小说阅读默认', sub: '字号、行距、版心宽度、阅读底色与章节进度条。' },
  ] },
  { id: 'extensions', label: '扩展与源', icon: 'grid', subs: [
    { id: 'repos', label: '扩展仓库', sub: '先加仓库，才能装源：推荐仓库一键添加，也可以填自定义仓库地址（镜像仓库同样可用）。' },
    { id: 'installed', label: '已安装的源', sub: '已经装好的源；可以停用 / 启用、卸载，或一键更新全部有更新的扩展。' },
    { id: 'available', label: '可用源', sub: '从已添加的仓库里挑源安装：中文源优先，可按类型、语言和关键词筛选。' },
    { id: 'health', label: '健康检测与日志', sub: '逐个检测已启用源是否能正常响应，并查看最近扩展安装 / 更新 / 错误日志。' },
    { id: 'sourcecfg', label: '按源请求头配置', sub: '为单个源单独设置 Referer 与 User-Agent（封面、图片与流代理生效）。' },
  ] },
  { id: 'playback', label: '弹幕与播放', icon: 'danmaku', subs: [
    { id: 'skip', label: '跳过片头片尾', sub: '设置跳过片头 / 片尾的秒数，0 表示关闭。' },
    { id: 'extra', label: '播放器扩展', sub: '按作品记忆线路 / 清晰度 / 字幕 / 倍速，连播队列与在线字幕搜索说明。' },
    { id: 'danmaku', label: '弹幕默认', sub: '弹幕默认显示与否和字号；播放器里也能随时单独调整。' },
    { id: 'dandanplay', label: '弹弹play 在线弹幕', sub: '弹弹play 开放 API 需要 AppId + AppSecret 才能搜索在线弹幕。' },
  ] },
  { id: 'windows', label: 'Windows 集成', icon: 'monitor', subs: [
    { id: 'integration', label: '系统集成', sub: '窗口材质、跟随系统主题色、关闭 / 最小化到托盘、开机自启、通知、任务栏进度与更新检查。' },
    { id: 'window', label: '窗口尺寸预设', sub: '记住上次窗口位置和大小，并提供常用尺寸一键预设。' },
  ] },
  { id: 'local', label: '本地管理', icon: 'local', subs: [
    { id: 'folders', label: '本地文件夹', sub: '管理动画 / 漫画 / 轻小说的文件夹与单个文件，可重新扫描并查看上次扫描结果。' },
    { id: 'downloads', label: '离线下载', sub: '下载管理页入口与占用空间；设置同时下载数、下载目录（迁移旧缓存）以及下载完成时的 Windows 系统通知。' },
    { id: 'maintain', label: '增量维护与重复项', sub: '查看上次扫描的新增 / 变化 / 移除摘要，合并同名重复作品，手动覆盖本地作品标题与作者。' },
  ] },
  { id: 'backup', label: '备份与同步', icon: 'refresh', subs: [
    { id: 'local', label: '本地备份', sub: '立即备份、自动定时备份与备份目录；导出为 JSON 文件或从备份文件恢复。' },
    { id: 'cloud', label: '云同步', sub: 'WebDAV 或 GitHub 作为同步后端，查看连接状态并立即同步。' },
  ] },
  { id: 'data', label: '数据与记录', icon: 'list', subs: [
    { id: 'timeline', label: '观看 / 阅读时间线', sub: '按时间倒序查看书架进度与历史记录，点击回到对应作品。' },
  ] },
  { id: 'updates', label: '更新', icon: 'refresh', subs: [
    { id: 'check', label: '后台检查更新', sub: '定时检查在追作品有没有新集 / 新话，也可以手动立即检查一次。' },
    { id: 'notify', label: 'Windows 通知', sub: '有更新时弹 Windows 系统通知，点击通知直接打开那部作品。' },
  ] },
  { id: 'shortcuts', label: '快捷键与命令', icon: 'settings', subs: [
    { id: 'keys', label: '快捷键自定义', sub: '为命令面板、全局搜索、页面切换、主题切换、检查更新与同步等动作自定义组合键。' },
  ] },
  { id: 'about', label: '关于', icon: 'info', subs: [
    { id: 'about', label: '关于', sub: '应用信息、版本号与项目地址。' },
    { id: 'changelog', label: '更新日志', sub: '应用内查看各版本的主要变化。' },
    { id: 'diag', label: '诊断与数据目录', sub: '一键导出诊断信息用于反馈问题，或打开应用数据目录。' },
  ] },
]

const NAV_L1 = new Map(SETTINGS_NAV.map((g) => [g.id, g]))

function subDef(l1, l2) {
  const g = NAV_L1.get(l1)
  return g ? (g.subs.find((s) => s.id === l2) || null) : null
}

// ---- 位置记忆（localStorage：只记上次的一级分类；二级列表已取消）----
function readNavMem() {
  try {
    const raw = JSON.parse(localStorage.getItem(NAV_MEM_KEY) || 'null')
    if (raw && typeof raw === 'object' && raw.last && NAV_L1.has(raw.last.l1)) {
      return { last: { l1: raw.last.l1 } }
    }
  } catch { /* 忽略损坏的本地记忆 */ }
  return { last: null }
}

function writeNavMem(mem) {
  try { localStorage.setItem(NAV_MEM_KEY, JSON.stringify(mem)) } catch { /* 写不进去就只在本次会话生效 */ }
}

// 把 hash 里的设置子路径解析成合法的一级 + 可选定位二级：
// 显式且合法 → 用它（旧 /settings/<一级>/<二级> 保留，用于进入后滚动高亮到对应块）；只给一级 → 一级页顶部；
// 旧 /settings/offline(/downloads) 兼容映射到「本地管理」的离线下载块；否则 → 上次一级；首次 → 默认。
export function resolveSettingsRoute(sel) {
  if (sel && sel.l1) {
    let l1 = sel.l1
    let l2 = sel.l2 || null
    if (l1 === 'offline') { l1 = 'local'; l2 = l2 && subDef('local', l2) ? l2 : 'downloads' }
    const g = NAV_L1.get(l1)
    if (g) {
      if (l2 && subDef(l1, l2)) return { l1, l2 }
      return { l1, l2: null }
    }
  }
  const mem = readNavMem()
  return { l1: mem.last ? mem.last.l1 : DEFAULT_NAV.l1, l2: null }
}

export function rememberSettingsNav(l1) {
  if (!NAV_L1.has(l1)) return
  writeNavMem({ last: { l1 } })
}

// 当前渲染的位置 + 搜索词（模块级，重渲染后保留）
let curNav = { l1: '' }
const navState = { q: '' }
// 一级栏展开态（模块级：一级栏每次渲染都重建，重建后按上次展开态还原；右键展开 / 移出即收）
let l1RailOpen = false
let l1Rail = null
export function resetSettingsRail() {
  l1RailOpen = false
}
// 同页重渲染（改设置 / 异步加载回来）时恢复内容区滚动位置
let lastStg = { key: '', top: 0 }

// 本地 / 离线 / 更新区块的异步状态
const lg = {
  dl: null, dlError: '', loading: false, loaded: false,
  scan: null, scanError: '', scanLoading: false, scanLoaded: false,
  busy: '', checking: false,
}
async function loadStorage({ quiet = false } = {}) {
  if (lg.loading) return
  lg.loading = true
  if (!quiet) requestRender()
  try { lg.dl = await api('dl:list'); lg.dlError = '' } catch (e) { lg.dl = null; lg.dlError = friendlyError(e) }
  lg.loading = false
  lg.loaded = true
  if (S.route && S.route.name === 'settings' && S.route.settings && S.route.settings.l1 === 'local') requestRender()
}
async function loadLocalScan(force = false) {
  if (lg.scanLoading) return
  if (!force && lg.scanLoaded) return
  lg.scanLoading = true
  lg.scanError = ''
  try {
    lg.scan = await api(force ? 'local:scan' : 'library:get')
  } catch (e) {
    lg.scanError = friendlyError(e)
  } finally {
    lg.scanLoading = false
    lg.scanLoaded = true
    if (S.route && S.route.name === 'settings' && S.route.settings && S.route.settings.l1 === 'local') requestRender()
  }
}

// 主进程推送 ds:local（本地文件夹监听 / 导入 / 增删文件夹）后，只读它已缓存的最新扫描结果。
// 这里绝不能发 local:scan：local:scan（manual）会再推 ds:local → om:local → 又发 local:scan，
// 形成 om:local ↔ local:scan 死循环（书架约 100 次/秒整页重渲染、点击被吞）。
async function refreshLocalScan() {
  if (lg.scanLoading) return
  lg.scanLoading = true
  try {
    const r = await api('library:get')
    if (r && Array.isArray(r.anime)) { lg.scan = r; lg.scanError = '' }
  } catch { /* 保留上次结果 */ }
  lg.scanLoading = false
  if (S.route && S.route.name === 'settings' && S.route.settings && S.route.settings.l1 === 'local') requestRender()
}

let localHooked = false
function hookLocalEvents() {
  if (localHooked || typeof window === 'undefined') return
  localHooked = true
  window.addEventListener('om:dl', (ev) => {
    const e = ev.detail || {}
    if (!lg.loaded) return
    const type = e.type
    if ((type === 'progress' && (e.state === 'done' || e.state === 'removed')) || type === 'removed' || type === 'cleared' || type === 'moved') loadStorage({ quiet: true })
  })
  window.addEventListener('om:local', () => {
    if (!lg.scanLoaded) return
    api('settings:get').then((s) => { if (s) S.settings = s }).catch(() => {})
    refreshLocalScan()
  })
}

// 扩展与源区域的临时界面状态（仓库 / 已安装 / 可用源）
const ex = {
  loaded: false, loading: false,
  repos: [], installed: [], installedError: '',
  available: [], availErrors: [],
  type: 'all', query: '', zhOnly: true, showAll: false,
  busy: '', error: '', msg: '', repoInput: '',
}
// 弹弹play 凭证草稿（输入到一半的值；保存成功后清空，回到设置里的值）
const dd = { appId: null, secret: '' }
// 关于区块：应用版本号（从主进程取一次）
const ab = { version: '', loaded: false }

function loadAbout() {
  if (ab.loaded) return
  ab.loaded = true
  try {
    const fn = window.deepsync && window.deepsync.win && window.deepsync.win.info
    if (!fn) return
    Promise.resolve(fn()).then((x) => {
      if (x && x.version && ab.version !== x.version) { ab.version = x.version; requestRender() }
    }).catch(() => {})
  } catch { /* 取不到版本号就只显示名称 */ }
}

function openProject() {
  api('app:openExternal', { url: PROJECT_URL }).catch(() => toast('打不开外部链接'))
}

async function loadExtensions() {
  if (ex.loading) return
  ex.loading = true
  ex.error = ''
  try {
    try { const r = await api('ext:repos'); ex.repos = Array.isArray(r) ? r : [] } catch { ex.repos = [] }
    try { ex.installed = await api('ext:installed'); ex.installedError = '' } catch (e) { ex.installed = []; ex.installedError = friendlyError(e) }
    await refreshAvailable()
    ex.loaded = true
  } finally {
    ex.loading = false
    requestRender()
  }
}

async function refreshAvailable() {
  try {
    const av = await api('ext:available', {})
    ex.available = (av && Array.isArray(av.list)) ? av.list : []
    ex.availErrors = (av && av.errors) || []
  } catch (e) {
    ex.available = []
    ex.availErrors = [{ repo: '', message: friendlyError(e) }]
  }
}

async function addRepo(url) {
  const u = String(url || '').trim()
  if (!u) { ex.error = '请输入仓库地址'; requestRender(); return }
  ex.busy = 'repo:' + u
  ex.error = ''
  ex.msg = ''
  requestRender()
  try {
    ex.repos = await api('ext:repoAdd', { url: u })
    ex.msg = '仓库已添加，正在刷新可用源…'
    requestRender()
    await refreshAvailable()
    ex.msg = `仓库已添加：${u}`
    ex.repoInput = ''
    toast('仓库已添加')
  } catch (e) {
    ex.error = `添加仓库失败：${friendlyError(e)}`
  }
  ex.busy = ''
  requestRender()
}

async function removeRepo(url) {
  ex.busy = 'repo:' + url
  ex.error = ''
  ex.msg = ''
  requestRender()
  try {
    ex.repos = await api('ext:repoRemove', { url })
    await refreshAvailable()
    ex.msg = '仓库已移除'
  } catch (e) {
    ex.error = `移除仓库失败：${friendlyError(e)}`
  }
  ex.busy = ''
  requestRender()
}

async function acceptRisk() {
  try {
    await api('ext:accept')
    S.settings = await api('settings:get')
    toast('已启用扩展安装')
    requestRender()
  } catch (e) {
    toast(`操作失败：${friendlyError(e)}`)
  }
}

async function installExt(e) {
  ex.busy = 'install:' + e.pkg
  ex.error = ''
  ex.msg = ''
  requestRender()
  try {
    await api('ext:install', { pkg: e.pkg, repo: e.repo, version: e.version })
    ex.msg = `已安装「${e.name}」`
    try { ex.installed = await api('ext:installed'); ex.installedError = '' } catch { /* 保留旧列表 */ }
    await refreshAvailable()
    toast(`已安装 ${e.name}`)
  } catch (err) {
    ex.error = `安装「${e.name}」失败：${friendlyError(err)}`
  }
  ex.busy = ''
  requestRender()
}

async function uninstallExt(s) {
  const pkg = s.pkgName || s.id
  ex.busy = 'uninstall:' + pkg
  ex.error = ''
  ex.msg = ''
  requestRender()
  try {
    await api('ext:uninstall', { pkg })
    ex.msg = `已卸载「${s.name}」`
    try { ex.installed = await api('ext:installed'); ex.installedError = '' } catch { ex.installed = ex.installed.filter((x) => x.pkgName !== pkg) }
    await refreshAvailable()
    toast(`已卸载 ${s.name}`)
  } catch (err) {
    ex.error = `卸载「${s.name}」失败：${friendlyError(err)}`
  }
  ex.busy = ''
  requestRender()
}

function filteredAvailable() {
  const q = ex.query.trim().toLowerCase()
  const zhCount = ex.available.filter((e) => /^zh/i.test(String(e.lang || ''))).length
  const list = ex.available.filter((e) => {
    if (ex.type !== 'all' && e.type !== ex.type) return false
    if (ex.zhOnly && !ex.showAll && !/^zh/i.test(String(e.lang || ''))) return false
    if (q) {
      const text = `${e.name || ''} ${e.pkg || ''} ${e.lang || ''} ${(e.sources || []).map((s) => s.name).join(' ')}`.toLowerCase()
      if (!text.includes(q)) return false
    }
    return true
  })
  list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'))
  return { list, zhCount }
}

function availListContent() {
  const { list, zhCount } = filteredAvailable()
  const limit = 80
  const shown = list.slice(0, limit)
  const installedPkgs = new Set((ex.installed || []).map((s) => s.pkgName))
  const nodes = []
  if (!ex.repos.length) {
    nodes.push(h('div', { class: 'set-hint' }, '还没有添加任何仓库：先到「扩展仓库」里把推荐仓库一键加进来，才能装源。'))
    return { nodes, count: 0, zhCount }
  }
  if (ex.availErrors.length) {
    nodes.push(h('div', { class: 'form-error' }, `有 ${ex.availErrors.length} 个仓库读取失败：${ex.availErrors.map((x) => x.message).join('；')}`))
  }
  if (!list.length) {
    nodes.push(h('div', { class: 'set-hint' }, '没有符合条件的源。可以清空搜索词，或点「显示全部语言」。'))
    return { nodes, count: 0, zhCount }
  }
  nodes.push(h('div', { class: 'set-hint', 'data-role': 'ext-avail-note' }, `符合条件 ${list.length} 个${list.length > limit ? `，只显示前 ${limit} 个（输入关键词缩小范围）` : ''}；中文源 ${zhCount} 个。`))
  const rows = shown.map((e) => {
    const isInstalled = installedPkgs.has(e.pkg)
    const busyKey = 'install:' + e.pkg
    return h('div', { class: 'ext-row', 'data-pkg': e.pkg },
      h('div', { class: 'ext-row-main' },
        h('div', { class: 'tk-name-line' },
          h('span', { class: 'ext-row-name' }, e.name),
          h('span', { class: 'tk-badge' }, TYPE_LABEL[e.type] || e.type),
          h('span', { class: 'tk-badge' + (/^zh/i.test(String(e.lang || '')) ? ' is-on' : '') }, e.lang || '?'),
          e.runtime === 'lnreader' ? h('span', { class: 'tk-badge' }, 'LNReader') : e.runtime === 'mangayomi' ? h('span', { class: 'tk-badge' }, 'Mangayomi') : null,
          e.nsfw ? h('span', { class: 'tk-badge' }, 'NSFW') : null,
          h('span', { class: 'ext-row-ver' }, `v${e.version || ''}`)),
        h('div', { class: 'tk-desc' }, `${e.pkg}${(e.sources && e.sources.length) ? ` · 入口源：${e.sources.map((s) => s.name).join(' / ')}` : ''}`)),
      isInstalled
        ? h('span', { class: 'tk-badge is-on' }, '已安装')
        : h('button', {
          class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'ext-install', 'data-pkg': e.pkg, disabled: ex.busy === busyKey || !!ex.busy,
          onclick: () => installExt(e),
        }, ex.busy === busyKey ? '安装中…' : '安装'))
  })
  nodes.push(h('div', { class: 'ext-list' }, ...rows))
  return { nodes, count: list.length, zhCount }
}

function paintAvail() {
  const hostEl = document.querySelector('[data-role="ext-avail"]')
  if (!hostEl) return
  const { nodes } = availListContent()
  hostEl.replaceChildren(...nodes)
  const { zhCount } = filteredAvailable()
  document.querySelectorAll('[data-ext-type]').forEach((b) => b.classList.toggle('is-active', b.dataset.extType === ex.type))
  const zhBtn = document.querySelector('[data-act="ext-zh-toggle"]')
  if (zhBtn) zhBtn.textContent = ex.showAll ? `只看中文（${zhCount}）` : '显示全部语言'
}

function extRepoRow(r) {
  const has = ex.repos.includes(r.url)
  const busy = ex.busy === 'repo:' + r.url
  return h('div', { class: 'ext-repo', 'data-repo': r.url },
    h('div', { class: 'ext-repo-main' },
      h('div', { class: 'tk-name-line' },
        h('span', { class: 'ext-row-name' }, r.name),
        h('span', { class: 'tk-badge' }, TYPE_LABEL[r.type] || r.type),
        has ? h('span', { class: 'tk-badge is-on' }, '已添加') : null),
      h('div', { class: 'tk-desc' }, r.note),
      h('div', { class: 'ext-repo-url' }, r.url)),
    has
      ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'repo-remove', disabled: !!ex.busy, onclick: () => removeRepo(r.url) }, '移除')
      : h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'repo-add', 'data-url': r.url, disabled: !!ex.busy, onclick: () => addRepo(r.url) }, busy ? '添加中…' : '一键添加'))
}

// ---- 扩展与源：3 个二级页共用的提示条（风险提示未接受时 + 操作结果 / 错误）----
function extNotice(accepted) {
  const out = []
  if (!accepted) {
    out.push(h('div', { class: 'ext-risk', 'data-role': 'ext-risk' },
      icon('info', 18),
      h('div', { class: 'ext-risk-main' },
        h('div', { class: 'ext-risk-title' }, '安装扩展前请了解'),
        h('div', { class: 'ext-risk-text' }, '扩展来自第三方仓库，本质是会自动访问外部网站抓取内容的脚本，内容和可用性不受 Omnibus 控制。只在了解来源的情况下安装。'),
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'ext-accept', onclick: () => acceptRisk() }, '我已了解，启用扩展安装'))))
  }
  if (ex.error) out.push(h('div', { class: 'form-error', 'data-role': 'ext-error' }, ex.error))
  if (ex.msg) out.push(h('div', { class: 'ext-msg', 'data-role': 'ext-msg' }, ex.msg))
  return out
}

function extReposPage(accepted, withNotice = true) {
  return [h('div', { class: 'card set-card ext-card' },
    ...(withNotice ? extNotice(accepted) : []),
    h('div', { class: 'set-hint' }, '源是第三方站点的抓取扩展（Mangayomi 动画/漫画、LNReader 小说，均为 JS 扩展，不需要装 Java）。装好源以后，详情页的「开始观看 / 开始阅读」会自动匹配源：中文源优先、你手动选过的源会记住。'),
    h('div', { class: 'ext-repos' }, ...RECOMMENDED_REPOS.map(extRepoRow)),
    (ex.repos || []).filter((u) => !RECOMMENDED_REPOS.some((r) => r.url === u)).map((u) => h('div', { class: 'ext-repo', 'data-repo': u },
      h('div', { class: 'ext-repo-main' },
        h('div', { class: 'tk-name-line' }, h('span', { class: 'ext-row-name' }, '自定义仓库'), h('span', { class: 'tk-badge is-on' }, '已添加')),
        h('div', { class: 'ext-repo-url' }, u)),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', disabled: !!ex.busy, onclick: () => removeRepo(u) }, '移除'))),
    h('div', { class: 'ext-repo-add' },
      h('input', {
        class: 'input', type: 'text', placeholder: '自定义仓库地址（index.json / index.min.json / plugins.min.json）', value: ex.repoInput, 'data-role': 'ext-repo-input',
        oninput: (e) => { ex.repoInput = e.target.value },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addRepo(ex.repoInput) } },
      }),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'repo-add-custom', disabled: !!ex.busy, onclick: () => addRepo(ex.repoInput) }, '添加仓库')))]
}

function extInstalledPage(accepted, withNotice = true) {
  const installed = ex.installed || []
  const installedNodes = installed.length
    ? installed.map((s) => {
      const busyKey = 'uninstall:' + (s.pkgName || s.id)
      const dis = !!(S.settings && S.settings.extensions && (S.settings.extensions.disabled || []).map(String).includes(String(s.id)))
      return h('div', { class: 'ext-row' + (dis ? ' is-off' : ''), 'data-source': s.id },
        h('div', { class: 'ext-row-main' },
          h('div', { class: 'tk-name-line' },
            h('span', { class: 'ext-row-name' }, s.name || s.id),
            h('span', { class: 'tk-badge is-on' }, TYPE_LABEL[s.type] || s.type),
            h('span', { class: 'tk-badge' }, s.lang || '?'),
            h('span', { class: 'tk-badge' }, s.runtime === 'mangayomi' ? 'Mangayomi' : s.runtime === 'lnreader' ? 'LNReader' : s.runtime === 'js' ? 'JS 扩展' : 'Java 扩展'),
            dis ? h('span', { class: 'tk-badge' }, '已停用') : null,
            h('span', { class: 'ext-row-ver' }, s.version ? `v${s.version}` : '')),
          h('div', { class: 'tk-desc' }, `${s.id}${s.baseUrl ? ` · ${s.baseUrl}` : ''}`)),
        h('div', { class: 'ext-inline-fields' },
          h('button', {
            class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'ext-toggle-disabled', 'data-source-id': s.id,
            onclick: async () => {
              try {
                await api('ext:setDisabled', { id: s.id, disabled: !dis })
                toast(dis ? `已启用「${s.name || s.id}」` : `已停用「${s.name || s.id}」`)
                try { ex.installed = await api('ext:installed') } catch { /* 保留旧列表 */ }
                requestRender()
              } catch (e) { toast(`操作失败：${friendlyError(e)}`) }
            },
          }, dis ? '启用' : '停用'),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'ext-uninstall', disabled: ex.busy === busyKey || !!ex.busy, onclick: () => uninstallExt(s) }, ex.busy === busyKey ? '卸载中…' : '卸载')))
    })
    : [h('div', { class: 'set-hint', 'data-role': 'ext-installed-empty' }, ex.installedError && !ex.loading ? `读取已安装源失败：${ex.installedError}` : '还没有安装任何源。添加仓库后，到「可用源」里挑中文源安装（推荐：360资源 / 漫画柜 / 全本）。')]
  return [h('div', { class: 'card set-card ext-card' },
    ...(withNotice ? extNotice(accepted) : []),
    installed.length
      ? h('div', { class: 'ext-inline-fields', style: { marginBottom: '8px' } },
        h('div', { class: 'set-hint', 'data-role': 'ext-installed-count', style: { flex: '1' } }, `已安装 ${installed.length} 个源；不需要的可以随时停用或卸载。`),
        h('button', {
          class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'ext-update-all', disabled: ex.busy === 'update-all',
          onclick: async () => {
            ex.busy = 'update-all'; ex.error = ''; ex.msg = ''; requestRender()
            try {
              const r = await api('ext:updateAll')
              ex.msg = `检查更新完成：更新 ${r.done.length} 个${r.failed.length ? `，失败 ${r.failed.length} 个` : ''}`
              toast(ex.msg)
              try { ex.installed = await api('ext:installed') } catch { /* 忽略 */ }
              await refreshAvailable()
            } catch (e) { ex.error = `批量更新失败：${friendlyError(e)}` }
            ex.busy = ''; requestRender()
          },
        }, icon('refresh', 14), h('span', null, ex.busy === 'update-all' ? '更新中…' : '一键更新有更新的扩展')))
      : null,
    ex.msg ? h('div', { class: 'set-hint' }, ex.msg) : null,
    ex.error ? h('div', { class: 'set-hint', style: { color: 'var(--danger, #c33)' } }, ex.error) : null,
    h('div', { class: 'ext-list', 'data-role': 'ext-installed' }, ...installedNodes))]
}

function extAvailablePage(accepted, withNotice = true) {
  const { zhCount } = filteredAvailable()
  const avail = availListContent()
  return [h('div', { class: 'card set-card ext-card' },
    ...(withNotice ? extNotice(accepted) : []),
    h('div', { class: 'ext-avail-bar' },
      h('div', { class: 'seg', role: 'group', 'aria-label': '按类型筛选' },
        ...[['all', '全部'], ['anime', '动画'], ['manga', '漫画'], ['novel', '小说']].map(([id, label]) => h('button', {
          class: 'seg-btn' + (ex.type === id ? ' is-active' : ''), type: 'button', 'data-ext-type': id,
          onclick: () => { ex.type = id; paintAvail() },
        }, label))),
      h('input', {
        class: 'input ext-search', type: 'search', placeholder: '搜索源名称 / 语言 / 包名', value: ex.query, 'data-role': 'ext-search',
        oninput: (e) => { ex.query = e.target.value; paintAvail() },
      }),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'ext-zh-toggle', onclick: () => { ex.showAll = !ex.showAll; paintAvail() } },
        ex.showAll ? `只看中文（${zhCount}）` : '显示全部语言')),
    h('div', { class: 'ext-avail' },
      h('div', { 'data-role': 'ext-avail' }, ...avail.nodes)))]
}

// ---- 弹幕与播放：3 个二级页 ----
function playbackPages() {
  const st = S.settings || {}
  const player = st.player || {}
  const dm = st.danmaku || {}
  const configured = !!dm.dandanConfigured
  const appIdVal = dd.appId != null ? dd.appId : (dm.dandanAppId || '')

  const savePlayerField = (key, raw, max) => {
    const n = Math.max(0, Math.min(max, Math.floor(Number(raw) || 0)))
    save({ player: { [key]: n } })
  }
  const skipIn = h('input', { class: 'input ext-num', type: 'number', min: '0', max: '600', step: '1', value: String(Number(player.skipSeconds) || 0), 'data-role': 'skip-seconds' })
  skipIn.addEventListener('change', () => savePlayerField('skipSeconds', skipIn.value, 600))
  const endIn = h('input', { class: 'input ext-num', type: 'number', min: '0', max: '600', step: '1', value: String(Number(player.endSkip) || 0), 'data-role': 'skip-end' })
  endIn.addEventListener('change', () => savePlayerField('endSkip', endIn.value, 600))

  const dmShow = dm.show !== false
  const sizeVal = Number(dm.size) || 24
  const appIdIn = h('input', { class: 'input', type: 'text', autocomplete: 'off', placeholder: 'AppId（dev.dandanplay.com 创建应用后获得）', value: appIdVal, 'data-role': 'dd-appid', oninput: (e) => { dd.appId = e.target.value } })
  const secretIn = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: configured ? 'AppSecret 已保存（留空表示不改）' : 'AppSecret', value: dd.secret, 'data-role': 'dd-secret', oninput: (e) => { dd.secret = e.target.value } })

  async function saveDandan(clear = false) {
    try {
      let patch
      if (clear) patch = { danmaku: { dandanAppId: '', dandanAppSecret: '' } }
      else {
        const appId = String(appIdIn.value || '').trim()
        const secret = String(secretIn.value || '').trim()
        if (!appId) { toast('请先填写 AppId'); return }
        if (!secret && !configured) { toast('请同时填写 AppId 和 AppSecret'); return }
        patch = { danmaku: { dandanAppId: appId, ...(secret ? { dandanAppSecret: secret } : {}) } }
      }
      S.settings = await api('settings:set', patch)
      dd.appId = null
      dd.secret = ''
      toast(clear ? '已清除弹弹play 凭证' : '弹弹play 凭证已保存')
      requestRender()
    } catch (e) {
      toast(`保存失败：${friendlyError(e)}`)
    }
  }

  return {
    skip: [h('div', { class: 'card set-card' },
      h('div', { class: 'set-hint' }, '播放时显示「跳过片头」，点一下直接跳到这个秒数；临近片尾时显示「跳过片尾 · 下一集」（0 表示关闭）。'),
      h('div', { class: 'ext-inline-fields' },
        h('span', { class: 'ext-inline-label' }, '片头'),
        skipIn, h('span', { class: 'ext-inline-unit' }, '秒'),
        h('span', { class: 'ext-inline-label' }, '片尾'),
        endIn, h('span', { class: 'ext-inline-unit' }, '秒')))],
    danmaku: [h('div', { class: 'card set-card' },
      h('div', { class: 'set-hint' }, '播放器里也可以随时打开弹幕面板单独调整；这里改的是默认值。'),
      h('div', { class: 'ext-inline-fields' },
        h('div', { class: 'seg', role: 'group', 'aria-label': '默认显示弹幕' },
          h('button', { class: 'seg-btn' + (dmShow ? ' is-active' : ''), type: 'button', 'data-dm-default': 'show', onclick: () => save({ danmaku: { show: true } }) }, '显示'),
          h('button', { class: 'seg-btn' + (!dmShow ? ' is-active' : ''), type: 'button', 'data-dm-default': 'hide', onclick: () => save({ danmaku: { show: false } }) }, '隐藏')),
        h('span', { class: 'ext-inline-label' }, '字号'),
        h('div', { class: 'seg', role: 'group', 'aria-label': '默认弹幕字号' },
          ...[['小', 18], ['中', 24], ['大', 30]].map(([label, px]) => h('button', {
            class: 'seg-btn' + (sizeVal === px ? ' is-active' : ''), type: 'button', 'data-dm-size': String(px),
            onclick: () => save({ danmaku: { size: px } }),
          }, label)))))],
    dandanplay: [h('div', { class: 'card set-card' },
      h('div', { class: 'ext-dandan' },
        h('div', { class: 'tk-name-line' },
          h('span', { class: 'set-label' }, '弹弹play 在线弹幕'),
          configured ? h('span', { class: 'tk-badge is-on' }, '已配置凭证') : h('span', { class: 'tk-badge' }, '未配置')),
        h('div', { class: 'set-hint' }, '弹弹play 开放 API 自 2025 年起强制签名鉴权（AppId + AppSecret），没有凭证搜索一律返回 403。到 dev.dandanplay.com 免费注册应用后，把 AppId 和 AppSecret 填到这里；不配置也能用「源站自带」和「本地文件」两种弹幕。'),
        h('div', { class: 'ext-dandan-row' }, appIdIn, secretIn),
        h('div', { class: 'ext-dandan-actions' },
          h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'dd-save', onclick: () => saveDandan(false) }, '保存凭证'),
          configured ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'dd-clear', onclick: () => saveDandan(true) }, '清除凭证') : null,
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'dd-open-dev', onclick: () => api('app:openExternal', { url: 'https://dev.dandanplay.com' }).catch(() => toast('打不开外部链接')) }, '打开 dev.dandanplay.com ↗'))))],
  }
}

// ---- 本地 / 离线 / 更新的动作 ----
const fmtBytes = (n) => {
  const v = Number(n) || 0
  if (v >= 1073741824) return `${(v / 1073741824).toFixed(1)} GB`
  if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`
  if (v >= 1024) return `${Math.round(v / 1024)} KB`
  return `${v} B`
}

const scanCounts = (r) => ({
  anime: ((r && r.anime) || []).length,
  manga: ((r && r.manga) || []).length,
  novel: ((r && r.novel) || []).length,
})

async function addFolder(section) {
  if (lg.busy) return
  try {
    const p = await api('dialog:folder')
    if (!p) return
    lg.busy = 'add:' + section
    const r = await api('local:addFolder', { section, path: p })
    if (r && Array.isArray(r.anime)) { lg.scan = r; lg.scanLoaded = true; lg.scanError = '' }
    S.settings = await api('settings:get')
    toast('已添加本地文件夹')
    await loadShelf().catch(() => {})
    requestRender()
  } catch (e) {
    toast(`添加失败：${friendlyError(e)}`)
  } finally {
    lg.busy = ''
  }
}
async function addLocalFile(section) {
  if (lg.busy) return
  try {
    const kind = { anime: 'video', manga: 'comic', novel: 'epub' }[section]
    const p = await api('dialog:file', { kind })
    if (!p) return
    lg.busy = 'file:' + section
    const r = await api('local:import', { paths: [p], section })
    if (r && r.scan && Array.isArray(r.scan.anime)) { lg.scan = r.scan; lg.scanLoaded = true; lg.scanError = '' }
    S.settings = await api('settings:get')
    const n = ((r && r.imported) || []).length
    if (n) toast('已加入本地库')
    else toast((r && r.skipped && r.skipped[0] && r.skipped[0].reason) || '这个文件不支持或已经添加过')
    await loadShelf().catch(() => {})
    requestRender()
  } catch (e) {
    toast(`添加失败：${friendlyError(e)}`)
  } finally {
    lg.busy = ''
  }
}
async function removeFolder(section, p) {
  try {
    lg.busy = 'remove:' + section
    const r = await api('local:removeFolder', { section, path: p })
    if (r && Array.isArray(r.anime)) { lg.scan = r; lg.scanLoaded = true; lg.scanError = '' }
    S.settings = await api('settings:get')
    toast('已从本地库移除这个位置')
    await loadShelf().catch(() => {})
    requestRender()
  } catch (e) {
    toast(`移除失败：${friendlyError(e)}`)
  } finally {
    lg.busy = ''
  }
}
async function rescanLocal() {
  if (lg.scanLoading) return
  lg.scanLoading = true
  lg.scanError = ''
  requestRender()
  try {
    const r = await api('local:scan')
    lg.scan = r
    const c = scanCounts(r)
    toast(`扫描完成：动画 ${c.anime} 部 · 漫画 ${c.manga} 部 · 小说 ${c.novel} 部`)
    await loadShelf().catch(() => {})
  } catch (e) {
    lg.scanError = friendlyError(e)
    toast(`扫描失败：${lg.scanError}`)
  } finally {
    lg.scanLoading = false
    lg.scanLoaded = true
    requestRender()
  }
}
async function clearDl() {
  if (!window.confirm('确定清空全部离线下载吗？已下载到本机的文件会被删除。')) return
  try {
    await api('dl:clear')
    lg.dl = await api('dl:list')
    lg.dlError = ''
    await loadShelf().catch(() => {})
    toast('已清空离线下载')
    requestRender()
  } catch (e) {
    toast(`清空失败：${friendlyError(e)}`)
  }
}
async function removeDownload(id, title) {
  try {
    await api('dl:remove', { id })
    lg.dl = await api('dl:list')
    await loadShelf().catch(() => {})
    toast(`已删除离线缓存「${title}」`)
  } catch (e) {
    toast(`删除失败：${friendlyError(e)}`)
  }
  requestRender()
}
async function checkNow() {
  if (lg.checking) return
  lg.checking = true
  requestRender()
  try {
    const r = await api('updates:check')
    toast(r && r.updated ? `发现 ${r.updated} 部作品有更新，已写入首页更新列表` : `检查完成：检查了 ${r ? r.checked : 0} 部在追作品，暂无新更新`)
  } catch (e) {
    toast(`检查更新失败：${friendlyError(e)}`)
  } finally {
    lg.checking = false
    requestRender()
  }
}

function localScanSummary() {
  const c = scanCounts(lg.scan)
  if (lg.scanError) return `扫描失败：${lg.scanError}`
  if (lg.scanLoading && !lg.scan) return '正在扫描本地文件夹…'
  if (!lg.scan) return '上次扫描：暂无结果'
  return `上次扫描：动画 ${c.anime} 部 · 漫画 ${c.manga} 部 · 小说 ${c.novel} 部`
}

function localFoldersPage() {
  if (!lg.scanLoaded && !lg.scanLoading) loadLocalScan()
  const st = S.settings || {}
  const paths = st.libraryPaths || {}
  const files = st.localFiles || {}
  const localRows = ['anime', 'manga', 'novel'].map((sec) => {
    const list = [...(paths[sec] || []).map((p) => ({ p, kind: 'dir' })), ...(files[sec] || []).map((p) => ({ p, kind: 'file' }))]
    return h('div', { class: 'stg-local-row', 'data-local-sec': sec },
      h('div', { class: 'stg-local-label' }, TYPE_LABEL[sec]),
      h('div', { class: 'stg-local-paths' },
        list.length
          ? list.map(({ p, kind }) => h('span', { class: 'stg-path-chip', title: p },
            icon(kind === 'dir' ? 'local' : 'play', 13),
            h('span', { class: 'stg-path-txt' }, p),
            h('button', { class: 'lc-chip-x', type: 'button', 'aria-label': `移除${kind === 'dir' ? '文件夹' : '文件'}`, title: '从本地库移除', onclick: () => removeFolder(sec, p) }, icon('x', 12))))
          : h('span', { class: 'stg-local-empty' }, '还没有添加位置（也可以把文件直接拖进窗口）')),
      h('div', { class: 'stg-local-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': `add-local-${sec}`, disabled: !!lg.busy, onclick: () => addFolder(sec) }, icon('plus', 14), h('span', null, '添加文件夹')),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': `add-file-local-${sec}`, disabled: !!lg.busy, onclick: () => addLocalFile(sec) }, icon('plus', 14), h('span', null, '添加单个文件'))))
  })
  return [
    h('div', { class: 'card set-card stg-local-scan' },
      h('div', { class: 'set-row stg-local-scan-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '扫描本地库'),
          h('div', { class: 'set-hint', 'data-role': 'local-scan-summary' }, localScanSummary())),
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'rescan-local', disabled: lg.scanLoading, onclick: rescanLocal },
          icon('refresh', 14), h('span', null, lg.scanLoading ? '扫描中…' : '重新扫描')))),
    h('div', { class: 'card set-card' },
      h('div', { class: 'set-hint' }, '把视频 / CBZ / EPUB / TXT 放进这些文件夹或添加单个文件，会作为本地导入出现在库；文件夹里新增文件会自动刷新。也可以把文件或整个文件夹拖进窗口（原地引用，不复制文件）。'),
      h('div', { class: 'stg-local-rows' }, ...localRows)),
  ]
}

async function changeDownloadDir() {
  if (lg.busy) return
  try {
    const p = await api('dialog:folder')
    if (!p) return
    lg.busy = 'dl-dir'
    toast('正在暂停活动任务并迁移下载目录…')
    requestRender()
    const dl = await api('dl:changeDir', { baseDir: p })
    lg.dl = dl
    lg.dlError = ''
    S.settings = await api('settings:get')
    await loadShelf().catch(() => {})
    toast(`下载目录已切换并迁移：${dl.root}`)
  } catch (e) {
    toast(`切换目录失败（已回滚原目录与任务）：${friendlyError(e)}`)
  } finally {
    lg.busy = ''
    requestRender()
  }
}

function localDownloadsPage() {
  if (!lg.loaded && !lg.loading) loadStorage()
  if (lg.loading && !lg.loaded) {
    return [h('div', { class: 'card set-card lc-dl-panel' }, h('div', { class: 'lc-loading' }, '正在读取离线下载…'))]
  }
  const dl = lg.dl || { works: [], usageBytes: 0, root: '' }
  const works = Array.isArray(dl.works) ? dl.works : []
  const active = works.reduce((n, w) => n + (w.active || 0), 0)
  const paused = works.reduce((n, w) => n + (w.paused || 0), 0)
  const errors = works.reduce((n, w) => n + (w.error || 0), 0)
  const st = S.settings || {}
  const cfg = { concurrency: 2, notify: false, ...(st.downloads || {}) }
  const dirText = dl.root || cfg.dir || '默认（应用数据目录下的 downloads）'
  const conc = Math.max(1, Math.min(4, Number(cfg.concurrency) || 2))
  const segPair = (on, onPick) => h('div', { class: 'seg', role: 'group' },
    h('button', { class: 'seg-btn' + (on ? ' is-active' : ''), type: 'button', 'data-dl-notify': 'on', onclick: () => onPick(true) }, '开'),
    h('button', { class: 'seg-btn' + (!on ? ' is-active' : ''), type: 'button', 'data-dl-notify': 'off', onclick: () => onPick(false) }, '关'))
  return [
    h('div', { class: 'card set-card lc-dl-panel' },
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '下载管理页'),
          h('div', { class: 'set-hint', 'data-role': 'dl-summary' }, lg.dlError && !lg.dl
            ? `读取离线下载失败：${lg.dlError}`
            : `已下载 ${works.length} 部 · ${fmtBytes(dl.usageBytes)}${active || paused || errors ? ` · 进行中 ${active} · 暂停 ${paused} · 失败 ${errors}` : ''}。`)),
        h('div', { class: 'ext-inline-fields' },
          h('a', { class: 'btn btn-accent btn-sm', href: '#/downloads', 'data-act': 'go-downloads' }, icon('download', 14), h('span', null, '打开下载管理页')),
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'open-downloads', onclick: () => api('app:openDownloads').catch(() => {}) }, icon('folder', 14), h('span', null, '打开下载目录')))),
      h('div', { class: 'set-hint' }, '在作品详情页操作区、播放 / 阅读页右上角、库卡片右键 / 长按菜单里点「下载」都会弹出统一下载弹窗；下载管理页集中查看队列、暂停继续、删除与离线入口。')),
    h('div', { class: 'card set-card lc-dl-settings' },
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '同时下载数'),
          h('div', { class: 'set-hint' }, '全局下载队列同时运行的任务数，默认 2，可选 1–4；不限制单任务速度。')),
        h('div', { class: 'seg', role: 'group', 'data-role': 'dl-concurrency' },
          ...[1, 2, 3, 4].map((n) => h('button', {
            class: 'seg-btn' + (conc === n ? ' is-active' : ''), type: 'button', 'data-concurrency': String(n),
            disabled: lg.busy === 'dl-dir',
            onclick: () => { if (conc !== n) save({ downloads: { concurrency: n } }).then(() => toast(`同时下载数已设为 ${n}`)).catch(() => {}) },
          }, String(n))))),
      h('div', { class: 'set-row' },
        h('div', { class: 'set-dir-info' },
          h('div', { class: 'set-label' }, '下载目录'),
          h('div', { class: 'set-hint', 'data-role': 'dl-dir-path', title: dirText }, `当前：${dirText}`),
          h('div', { class: 'set-hint' }, '更改时会先暂停活动任务，再迁移旧缓存到所选目录下的「Omnibus-Downloads」文件夹；迁移失败会回滚原目录并恢复任务。')),
        h('div', { class: 'ext-inline-fields' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'change-dl-dir', disabled: lg.busy === 'dl-dir', onclick: changeDownloadDir },
            icon('folder', 14), h('span', null, lg.busy === 'dl-dir' ? '正在迁移…' : '更改目录…')))),
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '下载完成系统通知'),
          h('div', { class: 'set-hint' }, '整批下载完成时弹 Windows 系统通知（默认关；应用内 Toast 始终提示，点击通知打开下载管理页）。')),
        segPair(cfg.notify === true, (on) => save({ downloads: { notify: on } }).then(() => toast(on ? '已开启下载完成系统通知' : '已关闭下载完成系统通知')).catch(() => {})))),
    h('div', { class: 'set-hint', style: { marginTop: '4px' } }, '旧版离线缓存和索引会在首次启动新版本时自动按新结构兼容读取；按作品开启「自动下载新集」后，发现新集 / 新话 / 新章会并入后台更新检查并自动入队，只下载开启之后出现的新内容。'),
  ]
}

function updatesPages() {
  const st = S.settings || {}
  const upd = { auto: true, intervalMin: 30, notify: true, ...(st.updates || {}) }
  const segPair = (on, onPick) => h('div', { class: 'seg', role: 'group' },
    h('button', { class: 'seg-btn' + (on ? ' is-active' : ''), type: 'button', onclick: () => onPick(true) }, '开'),
    h('button', { class: 'seg-btn' + (!on ? ' is-active' : ''), type: 'button', onclick: () => onPick(false) }, '关'))
  const intervals = [[15, '15 分钟'], [30, '30 分钟'], [60, '1 小时'], [120, '2 小时']]
  return {
    check: [h('div', { class: 'card set-card' },
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '后台检查更新'),
          h('div', { class: 'set-hint' }, '定时检查「在看」的已追踪作品：对比源站章节数变化，发现新集 / 新话就写入首页「更新提醒」。首次检查只记录基线，不会误报。')),
        h('div', { class: 'ext-inline-fields' },
          segPair(upd.auto !== false, (on) => save({ updates: { auto: on } })),
          h('span', { class: 'ext-inline-label' }, '间隔'),
          h('div', { class: 'seg', role: 'group' },
            ...intervals.map(([m, label]) => h('button', {
              class: 'seg-btn' + (Number(upd.intervalMin || 30) === m ? ' is-active' : ''), type: 'button', 'data-upd-interval': String(m),
              onclick: () => save({ updates: { intervalMin: m } }),
            }, label))))),
      h('div', { class: 'set-sep' }),
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '立即检查'),
          h('div', { class: 'set-hint' }, '马上检查一次在追作品有没有新集 / 新话，并弹一次通知（方便确认通知是否正常）。')),
        h('div', { class: 'ext-inline-fields' },
          h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'check-updates-now', disabled: lg.checking, onclick: checkNow }, icon('refresh', 14), h('span', null, lg.checking ? '检查中…' : '立即检查更新')))))],
    notify: [h('div', { class: 'card set-card' },
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '更新时弹 Windows 系统通知'),
          h('div', { class: 'set-hint' }, '有更新时弹系统通知（点击通知直接打开那部作品）。手动点「后台检查更新」页里的「立即检查更新」同样会弹通知，方便确认通知是否正常。')),
        h('div', { class: 'ext-inline-fields' },
          segPair(upd.notify !== false, (on) => save({ updates: { notify: on } })))))],
  }
}

const PROVIDERS = [
  {
    id: 'bangumi', name: 'Bangumi', short: 'Bangumi',
    tagline: '中文番组 / 漫画 / 轻小说的收藏与进度',
    help: '打开 next.bgm.tv/demo/access-token ，用 Bangumi 账号登录后复制 Access Token，粘贴到下面。',
    placeholder: '粘贴 Bangumi Access Token',
  },
  {
    id: 'anilist', name: 'AniList', short: 'AniList',
    tagline: '动画 / 漫画 / 轻小说（轻小说是 NOVEL 分类）',
    help: '在 AniList 设置 → Developer 新建 Client（Redirect URL 填 https://anilist.co/api/v2/oauth/pin），再按官方 Pin 流程换取 Token 后粘贴到这里。',
    placeholder: '粘贴 AniList Access Token',
  },
  {
    id: 'mal', name: 'MyAnimeList', short: 'MAL',
    tagline: '动画与漫画老牌站点（轻小说在漫画列表里）',
    help: '在 myanimelist.net/apiconfig 创建应用并完成授权，把拿到的 access_token 粘贴到下面（有效期约一个月，过期后重新粘贴）。',
    placeholder: '粘贴 MAL access_token',
  },
]

// 追踪账号区域的临时界面状态（输入到一半的令牌、展开的是哪一家）
const tk = { open: null, draft: {}, busy: false, error: '' }

function modeButton(m, active, onPick) {
  return h('button', {
    class: 'seg-btn' + (active ? ' is-active' : ''),
    type: 'button',
    'data-mode': m.id,
    'aria-pressed': active ? 'true' : 'false',
    onclick: onPick,
  }, icon(m.icon, 16), h('span', null, m.label))
}

function themeCard(t, active, onPick) {
  return h('button', {
    class: 'theme-card' + (active ? ' is-active' : ''),
    type: 'button',
    'data-theme-id': t.id,
    'data-kind': t.kind,
    'aria-pressed': active ? 'true' : 'false',
    title: t.name,
    onclick: onPick,
  },
  h('div', { class: 'sw', 'data-theme': t.id, 'aria-hidden': 'true' },
    h('div', { class: 'sw-side' }),
    h('div', { class: 'sw-main' },
      h('span', { class: 'sw-line' }),
      h('span', { class: 'sw-line short' }),
      h('span', { class: 'sw-dot' }))),
  h('div', { class: 'theme-meta' },
    h('div', null,
      h('div', { class: 'theme-name' }, t.name),
      h('div', { class: 'theme-desc' }, t.desc)),
    active ? icon('check', 16) : null))
}

// 保存设置并立刻套用主题；IPC 失败时也先在界面上生效
function mergeSettings(base, extra) {
  if (extra === null || typeof extra !== 'object') return extra
  if (Array.isArray(extra)) return extra.slice()
  const out = base && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {}
  for (const k of Object.keys(extra)) out[k] = mergeSettings(out[k], extra[k])
  return out
}

async function save(patch) {
  let next
  try {
    next = await api('settings:set', patch)
  } catch {
    const prev = S.settings || {}
    next = mergeSettings(prev, patch)
    toast('设置未能保存到磁盘，本次仅临时生效')
  }
  const hasThemePatch = !!(patch && (patch.colorMode != null || patch.theme != null || patch.highContrast != null))
  S.settings = next
  if (hasThemePatch) applyTheme(next)
  else requestRender()
}

async function setActive(provider) {
  try {
    D.trackers = await api('tracker:setActive', { provider })
    S.settings = await api('settings:get')
    toast(provider === 'local' ? '已切换为仅本地记录' : `当前追踪来源：${(D.trackers.providers[provider] || {}).name || provider}`)
    requestRender()
  } catch (e) {
    toast(`切换失败：${friendlyError(e)}`)
  }
}

async function connect(provider) {
  const token = String(tk.draft[provider] || '').trim()
  if (!token) {
    tk.error = '请先粘贴访问令牌'
    requestRender()
    return
  }
  tk.busy = true
  tk.error = ''
  requestRender()
  try {
    const res = await api('tracker:login', { provider, token })
    D.trackers = res.status
    tk.busy = false
    tk.open = null
    tk.draft[provider] = ''
    let switched = false
    // 当前还是「仅本地」的话，连上后顺手切到这家，省一步
    if (D.trackers.active === 'local') {
      D.trackers = await api('tracker:setActive', { provider })
      switched = true
    }
    S.settings = await api('settings:get')
    const p = D.trackers.providers[provider] || {}
    toast(`已连接 ${p.name || provider}${res.user && res.user.name ? `（${res.user.name}）` : ''}${switched ? '，并设为当前追踪来源' : ''}`)
    requestRender()
  } catch (e) {
    tk.busy = false
    tk.error = friendlyError(e)
    try { D.trackers = await api('tracker:status') } catch { /* 保留旧状态 */ }
    requestRender()
  }
}

async function disconnect(provider) {
  try {
    D.trackers = await api('tracker:logout', { provider })
    S.settings = await api('settings:get')
    tk.open = null
    tk.error = ''
    toast(`已断开 ${(D.trackers.providers[provider] || {}).name || provider}`)
    requestRender()
  } catch (e) {
    toast(`断开失败：${friendlyError(e)}`)
  }
}

// ---- 各二级页的内容 ----

// 外观与主题：颜色模式 / 浅色主题 / 深色主题
function appearancePages() {
  const st = normalizeTheme(S.settings || {})
  const resolved = resolvedMode(st.colorMode)

  const modeRow = h('div', { class: 'seg', role: 'group', 'aria-label': '颜色模式' },
    ...MODES.map((m) => modeButton(m, st.colorMode === m.id, () => save({ colorMode: m.id }))))

  // 勾选只标在当前生效的那一套上（浅色模式标浅色卡，深色模式标深色卡）
  const lightCards = themesOfKind('light').map((t) =>
    themeCard(t, resolved === 'light' && st.light === t.id, () => save({ colorMode: 'light', theme: { light: t.id } })))
  const darkCards = themesOfKind('dark').map((t) =>
    themeCard(t, resolved === 'dark' && st.dark === t.id, () => save({ colorMode: 'dark', theme: { dark: t.id } })))

  const resolvedLabel = resolved === 'dark' ? '深色' : '浅色'
  const themeName = (resolved === 'dark' ? themesOfKind('dark') : themesOfKind('light'))
    .find((t) => t.id === (resolved === 'dark' ? st.dark : st.light))?.name || ''
  const hintText = st.colorMode === 'system'
    ? `当前生效：${themeName}（${resolvedLabel}，跟随系统）`
    : `当前生效：${themeName}（${resolvedLabel}主题）`

  return {
    'color-mode': [
      h('div', { class: 'card set-card' },
        h('div', { class: 'set-row' }, modeRow),
        h('div', { class: 'set-hint', 'data-role': 'mode-hint' }, hintText)),
    ],
    'light-theme': [h('div', { class: 'theme-grid' }, lightCards)],
    'dark-theme': [h('div', { class: 'theme-grid' }, darkCards)],
    contrast: [h('div', { class: 'card set-card' },
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '高对比度模式'),
          h('div', { class: 'set-hint' }, '加大文字 / 边框 / 强调色的反差；浅色和深色模式下各自有一套高对比配色。')),
        h('div', { class: 'seg', role: 'group', 'aria-label': '高对比度模式' },
          h('button', { class: 'seg-btn' + (S.settings && S.settings.highContrast ? ' is-active' : ''), type: 'button', 'data-hc': 'on', onclick: () => save({ highContrast: true }) }, '开启'),
          h('button', { class: 'seg-btn' + (!(S.settings && S.settings.highContrast) ? ' is-active' : ''), type: 'button', 'data-hc': 'off', onclick: () => save({ highContrast: false }) }, '关闭'))))],
  }
}

// 元数据与数据源：数据源选择（发现页 / 搜索页 / 作品详情从哪一家取数据，默认 Bangumi）
function metadataPage() {
  const cur = currentMeta()
  const cards = META_SOURCES.map((s) => h('button', {
    class: 'tk-item meta-item' + (cur === s.id ? ' is-active' : ''),
    type: 'button', 'data-meta': s.id, 'aria-pressed': cur === s.id ? 'true' : 'false',
    onclick: () => setMetaSource(s.id),
  },
  h('div', { class: 'tk-row' },
    h('div', { class: 'tk-info' },
      h('div', { class: 'tk-name-line' },
        h('span', { class: 'tk-name' }, s.name),
        cur === s.id ? h('span', { class: 'tk-badge is-on' }, '当前数据源') : null),
      h('div', { class: 'tk-desc' }, s.desc)),
    cur === s.id ? h('span', { class: 'meta-check' }, icon('check', 16)) : null)))
  return [h('div', { class: 'card set-card tk-card' },
    h('div', { class: 'tk-list meta-list' }, ...cards),
    h('div', { class: 'set-hint' }, '发现页、搜索页和作品详情从这一家取数据，点一下立刻生效；它和「追踪与账号」选哪家同步互不影响，可以混着用。'))]
}

// 追踪与账号：当前追踪来源
function trackerSourcePage() {
  const info = D.trackers || { active: 'local', providers: {} }
  const active = info.active || 'local'
  const options = [{ id: 'local', label: '仅本地' }, ...PROVIDERS.map((p) => ({ id: p.id, label: p.short }))]
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': '当前追踪来源' },
    ...options.map((o) => h('button', {
      class: 'seg-btn' + (active === o.id ? ' is-active' : ''), type: 'button', disabled: tk.busy,
      'data-tracker': o.id, 'aria-pressed': active === o.id ? 'true' : 'false',
      onclick: () => setActive(o.id),
    }, h('span', null, o.label))))
  return [h('div', { class: 'card set-card tk-card' },
    h('div', { class: 'set-row' }, seg),
    h('div', { class: 'set-hint' }, '作品和进度总是先存在本机，不登录也能用。选了某一家并连接后，本地改动会推送到该账号，账号里的收藏也会拉回来（以绑定方为准）。'))]
}

// 追踪与账号：Bangumi / AniList / MAL 各自的账号卡
function trackerProviderPage(pid) {
  const p = PROVIDERS.find((x) => x.id === pid) || PROVIDERS[0]
  const info = D.trackers || { active: 'local', providers: {} }
  const active = info.active || 'local'
  const st = info.providers[p.id] || { connected: false, user: null }
  const open = tk.open === p.id
  const item = h('div', { class: 'tk-item', 'data-provider': p.id },
    h('div', { class: 'tk-row' },
      h('div', { class: 'tk-info' },
        h('div', { class: 'tk-name-line' },
          h('span', { class: 'tk-name' }, p.name),
          st.connected
            ? h('span', { class: 'tk-badge is-on' }, `已连接${st.user && st.user.name ? ` · ${st.user.name}` : ''}`)
            : h('span', { class: 'tk-badge' }, '未连接'),
          active === p.id ? h('span', { class: 'tk-badge is-active' }, '当前来源') : null),
        h('div', { class: 'tk-desc' }, p.tagline)),
      h('div', { class: 'tk-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'connect', onclick: () => { tk.open = open ? null : p.id; tk.error = ''; requestRender() } },
          h('span', null, st.connected ? '更换令牌' : '连接')),
        st.connected
          ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'disconnect', onclick: () => disconnect(p.id) }, h('span', null, '断开'))
          : null)),
    open
      ? h('form', { class: 'tk-form', 'data-form': 'token', onsubmit: (e) => { e.preventDefault(); connect(p.id) } },
        h('div', { class: 'tk-help' }, p.help),
        h('div', { class: 'tk-form-row' },
          h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: p.placeholder, value: tk.draft[p.id] || '', oninput: (e) => { tk.draft[p.id] = e.target.value } }),
          h('button', { class: 'btn btn-accent btn-sm', type: 'submit', 'data-act': 'save-token', disabled: tk.busy }, tk.busy ? '验证中…' : '保存并连接')),
        tk.error ? h('div', { class: 'form-error' }, tk.error) : null)
      : null)
  return [h('div', { class: 'card set-card tk-card' }, h('div', { class: 'tk-list' }, item))]
}

// 关于
function aboutPage() {
  return [h('div', { class: 'card set-card about-card', 'data-block': 'about' },
    h('div', { class: 'about-head' },
      h('div', { class: 'about-brand' },
        h('div', { class: 'about-mark' }, icon('book', 20)),
        h('div', null,
          h('div', { class: 'about-name' }, 'Omnibus-W', ab.version ? h('span', { class: 'about-ver' }, `v${ab.version}`) : null),
          h('div', { class: 'set-hint' }, '追番 · 追漫 · 追轻小说 · Windows 桌面端'))),
      h('span', { class: 'about-license' }, 'GPL-3.0')),
    h('div', { class: 'set-row about-row' },
      h('div', { class: 'about-link-info' },
        h('div', { class: 'set-label' }, '项目地址'),
        h('code', { class: 'about-url' }, PROJECT_URL)),
      h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'open-project', title: '在浏览器打开 GitHub 项目主页', onclick: openProject },
        icon('info', 14), h('span', null, '打开 GitHub ↗'))),
    h('div', { class: 'set-hint' }, '源码、版本说明和问题反馈都在 GitHub；点右侧按钮会用系统默认浏览器打开。'))]
}

// ---- 详情页 → 模块与顺序（第十二轮；第十四轮：高度按内容自适应、最大行 1–6、在线 / 本地合并；第十五轮：移除放送表，共 8 个模块）---------------
// 每行：拖拽手柄 + 块名（含最大高度）+ 说明 + 开关 + 列步进器（最小列–4）+ 行步进器（最大行 1–6）；底部「恢复默认」。
// 全局一份布局（动画 / 漫画 / 小说共用），存 settings.detailLayout = { v: 3, items }，回到详情页立即按新布局渲染。
let dlsDrag = { id: '', overId: '', where: '' }

function detailLayoutPage() {
  const items = normalizeDetailLayout(S.settings && S.settings.detailLayout)
  const persist = (next) => save({ detailLayout: { v: DETAIL_LAYOUT_VERSION, items: next } })
  const clearDropMarks = () => {
    if (typeof document === 'undefined') return
    for (const el of document.querySelectorAll('.dls-row.is-drop-before, .dls-row.is-drop-after')) el.classList.remove('is-drop-before', 'is-drop-after')
  }
  const endDrag = () => {
    dlsDrag = { id: '', overId: '', where: '' }
    if (typeof document === 'undefined') return
    for (const el of document.querySelectorAll('.dls-row.is-dragging, .dls-row.is-drop-before, .dls-row.is-drop-after')) el.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after')
  }

  const makeRow = (it) => {
    const def = detailBlockDef(it.id)
    const stepBtn = (kind, dir, disabled, cur, step) => h('button', {
      class: 'dls-step-btn', type: 'button', disabled: disabled ? true : null,
      'data-act': `dls-${kind === 'c' ? 'col' : 'row'}-${dir < 0 ? 'dec' : 'inc'}`, 'data-block-id': it.id,
      'aria-label': `${def.name} ${kind === 'c' ? '列数' : '最大高度行数'}${dir < 0 ? '减一' : '加一'}`,
      title: `${kind === 'c' ? '列' : '最大行'}${dir < 0 ? ' −1' : ' +1'}`,
      onclick: () => {
        if (disabled) return
        persist(patchDetailBlock(items, it.id, kind === 'c' ? { c: cur + dir * step } : { r: cur + dir * step }))
      },
    }, dir < 0 ? '−' : '+')
    const stepper = (kind, label, value, min, max) => h('div', { class: 'dls-stepper dls-stepper-' + kind, 'data-kind': kind, title: kind === 'c' ? `列：${value}（范围 ${min}–${max}）` : `最大高度：${value} 行 · ${detailRowsPx(value)}px（范围 ${min}–${max} 行）` },
      h('span', { class: 'dls-step-label' }, label),
      stepBtn(kind, -1, value <= min, value, 1),
      h('span', { class: 'dls-step-val', 'data-role': `dls-${kind}-val` }, String(value)),
      stepBtn(kind, 1, value >= max, value, 1))
    return h('div', {
      class: 'dls-row' + (it.on ? '' : ' is-off'), draggable: 'true',
      'data-block-id': it.id, 'data-on': it.on ? '1' : '0',
      ondragstart: (e) => {
        dlsDrag = { id: it.id, overId: '', where: '' }
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.id) } catch { /* 忽略 */ }
        e.currentTarget.classList.add('is-dragging')
      },
      ondragover: (e) => {
        if (!dlsDrag.id) return
        e.preventDefault()
        try { e.dataTransfer.dropEffect = 'move' } catch { /* 忽略 */ }
        const r = e.currentTarget.getBoundingClientRect()
        const where = e.clientY < r.top + r.height / 2 ? 'before' : 'after'
        clearDropMarks()
        e.currentTarget.classList.add(where === 'before' ? 'is-drop-before' : 'is-drop-after')
        dlsDrag.overId = it.id
        dlsDrag.where = where
      },
      ondragleave: (e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return
        e.currentTarget.classList.remove('is-drop-before', 'is-drop-after')
      },
      ondrop: (e) => {
        e.preventDefault()
        const dragId = dlsDrag.id
        const r = e.currentTarget.getBoundingClientRect()
        const where = e.clientY < r.top + r.height / 2 ? 'before' : 'after'
        endDrag()
        if (!dragId || dragId === it.id) return
        persist(moveDetailBlock(items, dragId, it.id, where))
      },
      ondragend: () => { endDrag() },
    },
    h('span', { class: 'dls-handle', title: '按住拖动调整顺序', 'aria-hidden': 'true' }, icon('grip', 16)),
    h('div', { class: 'dls-main' },
      h('div', { class: 'dls-name' }, def.name, h('span', { class: 'dls-min', 'data-role': 'dls-min' }, `最大 ${it.r} 行 · ${detailRowsPx(it.r)}px`)),
      h('div', { class: 'dls-desc' }, def.desc)),
    h('button', {
      class: 'dls-switch' + (it.on ? ' is-on' : ''), type: 'button', role: 'switch',
      'aria-checked': it.on ? 'true' : 'false', 'aria-label': `${def.name} 显示开关`,
      'data-act': 'dls-toggle', 'data-block-id': it.id, title: it.on ? '点击关闭该模块' : '点击开启该模块',
      onclick: () => persist(patchDetailBlock(items, it.id, { on: !it.on })),
    }, h('span', { class: 'dls-switch-dot' })),
    stepper('c', '列', it.c, def.minC, DETAIL_GRID_COLS),
    stepper('r', '行', it.r, DETAIL_MIN_ROWS, DETAIL_MAX_ROWS))
  }

  const onCount = items.filter((x) => x.on).length
  return [
    h('div', { class: 'card set-card dls-card', 'data-block': 'detail-layout' },
      h('div', { class: 'dls-head' },
        h('div', { class: 'dls-hint' }, '拖动左侧手柄调整模块顺序；右侧开关控制是否显示；列 / 行决定模块在详情页网格里占多宽、最多多高。'),
        h('div', { class: 'dls-hint-sub' }, `最低 ${DETAIL_MIN_HEIGHT}px，按内容自动伸缩；行数决定最大高度（1–6 行，每行 180px、间距 16px），超出最大高度在块内滚动。最多 ${DETAIL_GRID_COLS} 列等宽，每列不足 300px 时自动变为单列。全局一份布局，动画 / 漫画 / 小说共用；改完回到详情页立即生效。`)),
      h('div', { class: 'dls-list', 'data-role': 'dls-list' }, ...items.map(makeRow)),
      h('div', { class: 'dls-foot' },
        h('span', { class: 'set-hint', 'data-role': 'dls-count' }, `当前显示 ${onCount} / ${items.length} 个模块`),
        h('button', {
          class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dls-reset',
          onclick: () => { persist(detailDefaultLayout()); toast('已恢复默认详情页布局') },
        }, icon('refresh', 14), h('span', null, '恢复默认')))),
  ]
}

function pageNodes(l1, l2, accepted) {
  if (l1 === 'appearance') {
    const pages = appearancePages()
    return pages[l2] || []
  }
  if (l1 === 'detail') return detailLayoutPage()
  if (l1 === 'metadata') return metadataPage()
  if (l1 === 'trackers') return l2 === 'source' ? trackerSourcePage() : (l2 === 'bindings' ? (pageNodesMore(l1, l2) || []) : trackerProviderPage(l2))
  if (l1 === 'extensions') {
    if (l2 === 'repos') return extReposPage(accepted, false)
    if (l2 === 'installed') return extInstalledPage(accepted, false)
    if (l2 === 'health' || l2 === 'sourcecfg') return pageNodesMore(l1, l2) || []
    return extAvailablePage(accepted, false)
  }
  if (l1 === 'playback') {
    const pages = playbackPages()
    return pages[l2] || (l2 === 'extra' ? pageNodesMore(l1, l2) || [] : [])
  }
  if (l1 === 'local') return l2 === 'folders' ? localFoldersPage() : (l2 === 'maintain' ? pageNodesMore(l1, l2) : localDownloadsPage())
  if (l1 === 'updates') {
    const pages = updatesPages()
    return pages[l2] || []
  }
  if (l1 === 'about') {
    if (l2 === 'about') return aboutPage()
    return pageNodesMore(l1, l2) || []
  }
  const more = pageNodesMore(l1, l2)
  if (more) return more
  return []
}

// ---- 搜索：一级名 / 二级名（含英文名与 slug，大小写不敏感）；命中一级 → 该一级全部二级 ----
function navSearchItems(q) {
  const s = String(q || '').trim().toLowerCase()
  if (!s) return []
  const out = []
  for (const g of SETTINGS_NAV) {
    const gHit = g.label.toLowerCase().includes(s) || g.id.toLowerCase().includes(s)
    for (const sub of g.subs) {
      if (gHit || sub.label.toLowerCase().includes(s) || sub.id.toLowerCase().includes(s)) out.push({ g, sub })
    }
  }
  return out
}

function searchResultNodes(q) {
  const items = navSearchItems(q)
  if (!items.length) return [h('div', { class: 'stg-search-empty' }, '没有匹配的设置项')]
  return items.map(({ g, sub }) => h('button', {
    class: 'stg-result', type: 'button', 'data-result-l1': g.id, 'data-result-l2': sub.id,
    onclick: () => gotoSettingsSub(g.id, sub.id),
  },
  h('span', { class: 'stg-result-l1' }, g.label),
  h('span', { class: 'stg-result-sep', 'aria-hidden': 'true' }, '›'),
  h('span', { class: 'stg-result-l2' }, sub.label)))
}

function paintSearch() {
  const navEl = document.querySelector('[data-role="stg-l1-nav"]')
  const resEl = document.querySelector('[data-role="stg-search-results"]')
  const clearBtn = document.querySelector('[data-role="stg-search-clear"]')
  if (!navEl || !resEl) return
  const q = navState.q.trim()
  if (clearBtn) clearBtn.hidden = !q
  if (!q) {
    navEl.hidden = false
    resEl.hidden = true
    resEl.replaceChildren()
  } else {
    navEl.hidden = true
    resEl.hidden = false
    resEl.replaceChildren(...searchResultNodes(navState.q))
  }
  // 搜索词变化后刷新一级栏的展开判定（有词保持展开，清空后按右键展开 / 键盘焦点决定是否收回）
  if (l1Rail && l1Rail.refresh) l1Rail.refresh()
}

function gotoSettingsSub(l1, l2) {
  navState.q = ''
  const target = l2 ? `#/settings/${l1}/${l2}` : `#/settings/${l1}`
  if (location.hash === target) requestRender()
  else go(target)
}

function pickL1(id) {
  if (id === curNav.l1) return
  if (!NAV_L1.get(id)) return
  navState.q = ''
  go(`#/settings/${id}`)
}

export function settingsView(route) {
  const nav = resolveSettingsRoute(route && route.settings ? route.settings : null)
  const g = NAV_L1.get(nav.l1) || SETTINGS_NAV[0]
  const targetL2 = nav.l2 && subDef(g.id, nav.l2) ? nav.l2 : ''

  // 换了页面就清空搜索词；同页重渲染（改设置 / 异步加载完成）保留输入
  if (curNav.l1 !== g.id) navState.q = ''
  curNav = { l1: g.id }

  if (!D.trackers) loadTrackers().then(() => requestRender()).catch(() => {})
  loadAbout()
  hookLocalEvents()
  const accepted = !!(S.settings && S.settings.extensions && S.settings.extensions.acceptedRisk)
  if (g.id === 'extensions' && !ex.loaded && !ex.loading) loadExtensions()
  if (g.id === 'local') {
    if (!lg.scanLoaded && !lg.scanLoading) loadLocalScan()
    if (!lg.loaded && !lg.loading) loadStorage({ quiet: true })
  }

  const hasQuery = !!navState.q.trim()

  const l1Buttons = SETTINGS_NAV.map((it) => h('button', {
    class: 'stg-l1-item' + (it.id === g.id ? ' is-active' : ''),
    type: 'button', 'data-l1': it.id, 'data-label': it.label, title: it.label,
    'aria-current': it.id === g.id ? 'page' : null,
    onclick: () => pickL1(it.id),
  }, icon(it.icon, 18), h('span', { class: 'stg-l1-label' }, it.label)))

  const searchInput = h('input', {
    class: 'stg-search-input', type: 'search', placeholder: '搜索设置…', autocomplete: 'off', 'aria-label': '搜索设置项', 'data-role': 'stg-search', value: navState.q,
    oninput: (e) => { navState.q = e.target.value; paintSearch() },
    onkeydown: (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.target.value = ''
        navState.q = ''
        paintSearch()
      }
    },
  })
  const clearBtn = h('button', {
    class: 'stg-search-clear', type: 'button', 'data-role': 'stg-search-clear', 'aria-label': '清空搜索', title: '清空搜索', hidden: !hasQuery,
    onclick: () => {
      const input = document.querySelector('[data-role="stg-search"]')
      navState.q = ''
      if (input) { input.value = ''; input.focus() }
      paintSearch()
    },
  }, icon('x', 12))

  const l1Col = h('aside', { class: 'stg-col stg-l1', 'aria-label': '设置分类' },
    h('div', { class: 'stg-l1-top' },
      h('div', { class: 'stg-search' },
        h('span', { class: 'stg-search-ico' }, icon('search', 14)),
        searchInput,
        clearBtn)),
    h('nav', { class: 'stg-l1-nav', 'data-role': 'stg-l1-nav', 'aria-label': '设置分类', hidden: hasQuery }, l1Buttons),
    h('div', { class: 'stg-search-results', 'data-role': 'stg-search-results', hidden: !hasQuery }, hasQuery ? searchResultNodes(navState.q) : []))
  // 一级栏默认 60px 简化图标栏：右键单击展开 208px、鼠标移出立即收回；键盘聚焦仍自动展开；搜索词非空时保持展开
  l1Rail = wireRailExpand(l1Col, {
    open: l1RailOpen,
    keepOpen: () => !!navState.q.trim(),
    onChange: (v) => { l1RailOpen = v },
  })

  // 平铺内容：一级页标题 + 原二级项按顺序分块（小标题 + 说明 + 内容）；扩展风险提示只出现一次
  const blocks = []
  if (g.id === 'extensions') {
    const notices = extNotice(accepted)
    if (notices.length) blocks.push(h('div', { class: 'stg-ext-notice', 'data-role': 'ext-notice-block' }, ...notices))
  }
  for (const sub of g.subs) {
    blocks.push(h('section', {
      class: 'stg-block', 'data-stg-sub': sub.id, 'data-stg': `${g.id}/${sub.id}`, id: `stg-${g.id}-${sub.id}`,
    },
    h('div', { class: 'stg-block-head' },
      h('h2', { class: 'stg-block-title' }, sub.label),
      sub.sub ? h('p', { class: 'stg-block-sub' }, sub.sub) : null),
    h('div', { class: 'stg-block-body' }, ...pageNodes(g.id, sub.id, accepted))))
  }

  const mainEl = h('section', { class: 'stg-main', 'data-role': 'stg-main', 'aria-label': '设置内容' },
    h('div', { class: 'stg-inner' },
      h('header', { class: 'stg-head' },
        h('p', { class: 'eyebrow stg-crumb' }, h('span', null, '设置')),
        h('h1', { class: 'page-title', 'data-role': 'stg-title' }, g.label)),
      h('div', { class: 'stg-body', 'data-stg': g.id }, ...blocks)))

  const key = g.id
  mainEl.addEventListener('scroll', () => { if (lastStg.key === key) lastStg.top = mainEl.scrollTop }, { passive: true })
  if (targetL2) {
    // 旧深链 / 设置搜索命中：滚到对应二级块并短暂高亮；随后把 hash 收回一级页，避免后续改设置反复跳回该块
    requestAnimationFrame(() => {
      if (!mainEl.isConnected) return
      const block = Array.from(mainEl.querySelectorAll('[data-stg-sub]')).find((el) => el.dataset.stgSub === targetL2)
      if (!block) return
      const top = block.getBoundingClientRect().top - mainEl.getBoundingClientRect().top + mainEl.scrollTop - 12
      mainEl.scrollTop = Math.max(0, top)
      lastStg = { key, top: mainEl.scrollTop }
      block.classList.add('is-flash')
      setTimeout(() => block.classList.remove('is-flash'), 1600)
    })
    try {
      if (typeof location !== 'undefined' && location.hash === `#/settings/${g.id}/${targetL2}` && typeof history !== 'undefined' && history.replaceState) {
        history.replaceState(history.state, '', `#/settings/${g.id}`)
      }
    } catch { /* 忽略 */ }
  } else if (lastStg.key === key) {
    const top = lastStg.top
    if (top > 0) requestAnimationFrame(() => { if (mainEl.isConnected) mainEl.scrollTop = top })
  } else {
    lastStg = { key, top: 0 }
  }

  return h('div', { class: 'stg-shell', 'data-role': 'stg-shell', 'data-l1': g.id, 'data-l2': targetL2 }, l1Col, mainEl)
}