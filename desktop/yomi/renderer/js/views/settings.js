// 设置页：两级侧栏（一级 9 类 / 二级 19 页）+ 搜索（宽窗一级栏顶部 / 窄窗浮层）+ 位置记忆 + hash 深链。
import { h, S, api, toast, requestRender, go } from '../core.js'
import { icon } from '../icons.js'
import { themesOfKind } from '../themes.js'
import { MODES, applyTheme, normalizeTheme, resolvedMode } from '../theme.js'
import { D, loadTrackers, friendlyError } from '../data.js'
import { META_SOURCES, currentMeta, setMetaSource } from '../catalog.js'
import { RECOMMENDED_REPOS } from '../sources.js'

const TYPE_LABEL = { anime: '动画', manga: '漫画', novel: '小说' }
const PROJECT_URL = 'https://github.com/Ray9426/omnibus'
const NAV_MEM_KEY = 'om.settingsNav'
const DEFAULT_NAV = { l1: 'appearance', l2: 'color-mode' }

// 一级 9 类 / 二级 19 页（顺序即侧栏顺序）；hash：#/settings/<l1>/<l2>
export const SETTINGS_NAV = [
  { id: 'appearance', label: '外观与主题', icon: 'sun', subs: [
    { id: 'color-mode', label: '颜色模式', sub: '浅色、深色都做了，默认浅色，也可以跟随系统；点一下立刻生效并记住。' },
    { id: 'light-theme', label: '浅色主题', sub: '浅色模式下使用的主题；打勾的那一套就是当前生效的浅色主题。' },
    { id: 'dark-theme', label: '深色主题', sub: '深色模式下使用的主题；打勾的那一套就是当前生效的深色主题。' },
  ] },
  { id: 'metadata', label: '元数据与数据源', icon: 'layers', subs: [
    { id: 'source', label: '数据源选择', sub: '发现页、搜索页和作品详情从哪一家取数据，点一下立刻生效。' },
  ] },
  { id: 'trackers', label: '追踪与账号', icon: 'track', subs: [
    { id: 'source', label: '当前追踪来源', sub: '作品和进度总是先存在本机，不登录也能用；选了哪一家并连接后，本地改动会推送到该账号。' },
    { id: 'bangumi', label: 'Bangumi', sub: '中文番组 / 漫画 / 轻小说的收藏与进度。' },
    { id: 'anilist', label: 'AniList', sub: '动画 / 漫画 / 轻小说（轻小说是 NOVEL 分类）。' },
    { id: 'mal', label: 'MAL', sub: '动画与漫画老牌站点（轻小说在漫画列表里）。' },
  ] },
  { id: 'extensions', label: '扩展与源', icon: 'grid', subs: [
    { id: 'repos', label: '扩展仓库', sub: '先加仓库，才能装源：推荐仓库一键添加，也可以填自定义仓库地址。' },
    { id: 'installed', label: '已安装的源', sub: '已经装好的源；不需要的可以随时卸载。' },
    { id: 'available', label: '可用源', sub: '从已添加的仓库里挑源安装：中文源优先，可按类型、语言和关键词筛选。' },
  ] },
  { id: 'playback', label: '弹幕与播放', icon: 'danmaku', subs: [
    { id: 'skip', label: '跳过片头片尾', sub: '设置跳过片头 / 片尾的秒数，0 表示关闭。' },
    { id: 'danmaku', label: '弹幕默认', sub: '弹幕默认显示与否和字号；播放器里也能随时单独调整。' },
    { id: 'dandanplay', label: '弹弹play 在线弹幕', sub: '弹弹play 开放 API 需要 AppId + AppSecret 才能搜索在线弹幕。' },
  ] },
  { id: 'local', label: '本地文件夹', icon: 'local', subs: [
    { id: 'folders', label: '本地文件夹与自动扫描', sub: '把视频 / CBZ / EPUB / TXT 放进这些文件夹会自动出现在「本地」页，新增文件自动刷新。' },
  ] },
  { id: 'offline', label: '离线下载', icon: 'download', subs: [
    { id: 'downloads', label: '离线下载', sub: '查看已缓存的离线内容与占用空间，打开下载目录或清空全部下载。' },
  ] },
  { id: 'updates', label: '更新', icon: 'refresh', subs: [
    { id: 'check', label: '后台检查更新', sub: '定时检查在追作品有没有新集 / 新话，也可以手动立即检查一次。' },
    { id: 'notify', label: 'Windows 通知', sub: '有更新时弹 Windows 系统通知，点击通知直接打开那部作品。' },
  ] },
  { id: 'about', label: '关于', icon: 'info', subs: [
    { id: 'about', label: '关于', sub: '应用信息、版本号与项目地址。' },
  ] },
]

const NAV_L1 = new Map(SETTINGS_NAV.map((g) => [g.id, g]))

function subDef(l1, l2) {
  const g = NAV_L1.get(l1)
  return g ? (g.subs.find((s) => s.id === l2) || null) : null
}

// ---- 位置记忆（localStorage：上次一级+二级 + 每个一级各自上次的二级）----
function readNavMem() {
  try {
    const raw = JSON.parse(localStorage.getItem(NAV_MEM_KEY) || 'null')
    if (raw && typeof raw === 'object') {
      const byL1 = {}
      if (raw.byL1 && typeof raw.byL1 === 'object') {
        for (const [k, v] of Object.entries(raw.byL1)) if (typeof v === 'string' && subDef(k, v)) byL1[k] = v
      }
      const last = raw.last && subDef(raw.last.l1, raw.last.l2) ? { l1: raw.last.l1, l2: raw.last.l2 } : null
      return { last, byL1 }
    }
  } catch { /* 忽略损坏的本地记忆 */ }
  return { last: null, byL1: {} }
}

function writeNavMem(mem) {
  try { localStorage.setItem(NAV_MEM_KEY, JSON.stringify(mem)) } catch { /* 写不进去就只在本次会话生效 */ }
}

// 把 hash 里的设置子路径解析成合法的一级 / 二级：
// 显式且合法 → 用它；只给了一级（或二级不存在）→ 该一级上次的二级 / 第一项；否则 → 上次位置；首次 → 默认。
export function resolveSettingsRoute(sel) {
  if (sel && sel.l1) {
    if (sel.l2 && subDef(sel.l1, sel.l2)) return { l1: sel.l1, l2: sel.l2 }
    const g = NAV_L1.get(sel.l1)
    if (g) {
      const mem = readNavMem()
      const prev = mem.byL1[g.id]
      return { l1: g.id, l2: g.subs.some((s) => s.id === prev) ? prev : g.subs[0].id }
    }
  }
  const mem = readNavMem()
  if (mem.last) return { ...mem.last }
  return { ...DEFAULT_NAV }
}

export function rememberSettingsNav(l1, l2) {
  if (!subDef(l1, l2)) return
  const mem = readNavMem()
  mem.last = { l1, l2 }
  mem.byL1[l1] = l2
  writeNavMem(mem)
}

// 当前渲染的位置 + 搜索词（模块级，重渲染后保留）
let curNav = { l1: '', l2: '' }
const navState = { q: '' }
// 同页重渲染（改设置 / 异步加载回来）时恢复内容区滚动位置
let lastStg = { key: '', top: 0 }

// 本地 / 离线 / 更新区块的异步状态
const lg = { dl: null, loading: false, loaded: false, checking: false }
async function loadStorage() {
  if (lg.loading) return
  lg.loading = true
  try { lg.dl = await api('dl:list') } catch { lg.dl = null }
  lg.loading = false
  lg.loaded = true
  requestRender()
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

function extReposPage(accepted) {
  return [h('div', { class: 'card set-card ext-card' },
    ...extNotice(accepted),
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

function extInstalledPage(accepted) {
  const installed = ex.installed || []
  const installedNodes = installed.length
    ? installed.map((s) => {
      const busyKey = 'uninstall:' + (s.pkgName || s.id)
      return h('div', { class: 'ext-row', 'data-source': s.id },
        h('div', { class: 'ext-row-main' },
          h('div', { class: 'tk-name-line' },
            h('span', { class: 'ext-row-name' }, s.name || s.id),
            h('span', { class: 'tk-badge is-on' }, TYPE_LABEL[s.type] || s.type),
            h('span', { class: 'tk-badge' }, s.lang || '?'),
            h('span', { class: 'tk-badge' }, s.runtime === 'mangayomi' ? 'Mangayomi' : s.runtime === 'lnreader' ? 'LNReader' : s.runtime === 'js' ? 'JS 扩展' : 'Java 扩展'),
            h('span', { class: 'ext-row-ver' }, s.version ? `v${s.version}` : '')),
          h('div', { class: 'tk-desc' }, `${s.id}${s.baseUrl ? ` · ${s.baseUrl}` : ''}`)),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'ext-uninstall', disabled: ex.busy === busyKey || !!ex.busy, onclick: () => uninstallExt(s) }, ex.busy === busyKey ? '卸载中…' : '卸载'))
    })
    : [h('div', { class: 'set-hint', 'data-role': 'ext-installed-empty' }, ex.installedError && !ex.loading ? `读取已安装源失败：${ex.installedError}` : '还没有安装任何源。添加仓库后，到「可用源」里挑中文源安装（推荐：360资源 / 漫画柜 / 全本）。')]
  return [h('div', { class: 'card set-card ext-card' },
    ...extNotice(accepted),
    installed.length
      ? h('div', { class: 'set-hint', 'data-role': 'ext-installed-count' }, `已安装 ${installed.length} 个源；不需要的可以随时卸载。`)
      : null,
    h('div', { class: 'ext-list', 'data-role': 'ext-installed' }, ...installedNodes))]
}

function extAvailablePage(accepted) {
  const { zhCount } = filteredAvailable()
  const avail = availListContent()
  return [h('div', { class: 'card set-card ext-card' },
    ...extNotice(accepted),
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

async function addFolder(section) {
  try {
    const p = await api('dialog:folder')
    if (!p) return
    await api('local:addFolder', { section, path: p })
    S.settings = await api('settings:get')
    toast('已添加本地文件夹，文件会自动扫描')
    requestRender()
  } catch (e) {
    toast(`添加失败：${friendlyError(e)}`)
  }
}
async function removeFolder(section, p) {
  try {
    await api('local:removeFolder', { section, path: p })
    S.settings = await api('settings:get')
    toast('已从本地库移除这个位置')
    requestRender()
  } catch (e) {
    toast(`移除失败：${friendlyError(e)}`)
  }
}
async function clearDl() {
  if (!window.confirm('确定清空全部离线下载吗？已下载到本机的文件会被删除。')) return
  try {
    await api('dl:clear')
    lg.dl = await api('dl:list')
    toast('已清空离线下载')
    requestRender()
  } catch (e) {
    toast(`清空失败：${friendlyError(e)}`)
  }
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

function localPage() {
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
            h('button', { class: 'lc-chip-x', type: 'button', 'aria-label': '移除', title: '从本地库移除', onclick: () => removeFolder(sec, p) }, icon('x', 12))))
          : h('span', { class: 'stg-local-empty' }, '还没有设置文件夹（也可以把文件直接拖进窗口）')),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': `add-local-${sec}`, onclick: () => addFolder(sec) }, icon('plus', 14), h('span', null, '添加文件夹')))
  })
  return [h('div', { class: 'card set-card' },
    h('div', { class: 'set-hint' }, '把视频 / CBZ / EPUB / TXT 放进这些文件夹会自动出现在「本地」页；文件夹里新增文件会自动刷新。也可以把文件或整个文件夹拖进窗口导入（原地引用，不复制文件）。'),
    h('div', { class: 'stg-local-rows' }, ...localRows))]
}

function offlinePage() {
  if (!lg.loaded && !lg.loading) loadStorage()
  const dl = lg.dl || { works: [], usageBytes: 0 }
  return [h('div', { class: 'card set-card' },
    h('div', { class: 'set-hint' }, `已缓存 ${dl.works.length} 部 · ${fmtBytes(dl.usageBytes)}。在播放 / 阅读页右上角点「下载本集 / 缓存本话 / 缓存本章」，下载完成后在「本地」页离线观看或阅读，断网也能用。`),
    h('div', { class: 'ext-inline-fields' },
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'open-downloads', onclick: () => api('app:openDownloads').catch(() => {}) }, '打开下载目录'),
      dl.works.length ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'clear-downloads', onclick: clearDl }, '清空全部下载') : null))]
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
async function save(patch) {
  let next
  try {
    next = await api('settings:set', patch)
  } catch {
    const prev = S.settings || {}
    next = { ...prev, ...patch, theme: { ...(prev.theme || {}), ...(patch.theme || {}) } }
    toast('设置未能保存到磁盘，本次仅临时生效')
  }
  S.settings = next
  applyTheme(next)
  requestRender()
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

function pageNodes(l1, l2, accepted) {
  if (l1 === 'appearance') {
    const pages = appearancePages()
    return pages[l2] || []
  }
  if (l1 === 'metadata') return metadataPage()
  if (l1 === 'trackers') return l2 === 'source' ? trackerSourcePage() : trackerProviderPage(l2)
  if (l1 === 'extensions') {
    if (l2 === 'repos') return extReposPage(accepted)
    if (l2 === 'installed') return extInstalledPage(accepted)
    return extAvailablePage(accepted)
  }
  if (l1 === 'playback') {
    const pages = playbackPages()
    return pages[l2] || []
  }
  if (l1 === 'local') return localPage()
  if (l1 === 'offline') return offlinePage()
  if (l1 === 'updates') {
    const pages = updatesPages()
    return pages[l2] || []
  }
  if (l1 === 'about') return aboutPage()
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
    return
  }
  navEl.hidden = true
  resEl.hidden = false
  resEl.replaceChildren(...searchResultNodes(navState.q))
}

function closeSearchPop() {
  const veil = document.querySelector('[data-role="stg-search-veil"]')
  if (veil) veil.remove()
}

function paintSearchPop() {
  const input = document.querySelector('[data-role="stg-search-pop-input"]')
  const host = document.querySelector('[data-role="stg-search-pop-results"]')
  if (!input || !host) return
  const q = String(input.value || '').trim()
  if (!q) {
    host.replaceChildren(h('div', { class: 'stg-search-empty' }, '输入关键词搜索设置项'))
    return
  }
  const items = navSearchItems(q)
  host.replaceChildren(...(items.length
    ? items.map(({ g, sub }) => h('button', {
      class: 'stg-result', type: 'button', 'data-result-l1': g.id, 'data-result-l2': sub.id,
      onclick: () => { closeSearchPop(); gotoSettingsSub(g.id, sub.id) },
    },
    h('span', { class: 'stg-result-l1' }, g.label),
    h('span', { class: 'stg-result-sep', 'aria-hidden': 'true' }, '›'),
    h('span', { class: 'stg-result-l2' }, sub.label)))
    : [h('div', { class: 'stg-search-empty' }, '没有匹配的设置项')]))
}

// 窄窗（一级栏收成图标栏）点放大镜：浮层搜索
function openSearchPop() {
  if (document.querySelector('[data-role="stg-search-veil"]')) return
  const input = h('input', {
    class: 'input stg-search-pop-input', type: 'search', placeholder: '搜索设置…', autocomplete: 'off', 'aria-label': '搜索设置项', 'data-role': 'stg-search-pop-input',
    onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearchPop() } },
  })
  input.addEventListener('input', () => paintSearchPop())
  const host = h('div', { class: 'stg-search-pop-results', 'data-role': 'stg-search-pop-results' })
  const pop = h('div', { class: 'stg-search-pop', 'data-role': 'stg-search-pop', role: 'dialog', 'aria-label': '搜索设置' }, input, host)
  pop.addEventListener('click', (e) => e.stopPropagation())
  const veil = h('div', { class: 'stg-search-veil', 'data-role': 'stg-search-veil', onclick: () => closeSearchPop() }, pop)
  document.body.append(veil)
  paintSearchPop()
  input.focus()
}

function gotoSettingsSub(l1, l2) {
  navState.q = ''
  const target = `#/settings/${l1}/${l2}`
  if (location.hash === target) requestRender()
  else go(target)
}

function pickL1(id) {
  if (id === curNav.l1) return
  const g = NAV_L1.get(id)
  if (!g) return
  const mem = readNavMem()
  const prev = mem.byL1[id]
  const l2 = g.subs.some((s) => s.id === prev) ? prev : g.subs[0].id
  gotoSettingsSub(id, l2)
}

function pickL2(l1, id) {
  if (l1 === curNav.l1 && id === curNav.l2) return
  gotoSettingsSub(l1, id)
}

export function settingsView(route) {
  const nav = resolveSettingsRoute(route && route.settings ? route.settings : null)
  const g = NAV_L1.get(nav.l1) || SETTINGS_NAV[0]
  const sub = g.subs.find((s) => s.id === nav.l2) || g.subs[0]

  // 换了页面就清空搜索词；同页重渲染（改设置 / 异步加载完成）保留输入
  if (curNav.l1 !== g.id || curNav.l2 !== sub.id) navState.q = ''
  curNav = { l1: g.id, l2: sub.id }

  if (!D.trackers) loadTrackers().then(() => requestRender()).catch(() => {})
  loadAbout()
  const accepted = !!(S.settings && S.settings.extensions && S.settings.extensions.acceptedRisk)
  if (g.id === 'extensions' && !ex.loaded && !ex.loading) loadExtensions()

  const hasQuery = !!navState.q.trim()

  const l1Buttons = SETTINGS_NAV.map((it) => h('button', {
    class: 'stg-l1-item' + (it.id === g.id ? ' is-active' : ''),
    type: 'button', 'data-l1': it.id, 'data-label': it.label, title: it.label,
    'aria-current': it.id === g.id ? 'page' : null,
    onclick: () => pickL1(it.id),
  }, icon(it.icon, 18), h('span', { class: 'stg-l1-label' }, it.label)))

  const l2Buttons = g.subs.map((s) => h('button', {
    class: 'stg-l2-item' + (s.id === sub.id ? ' is-active' : ''),
    type: 'button', 'data-l2': s.id, 'aria-current': s.id === sub.id ? 'page' : null,
    onclick: () => pickL2(g.id, s.id),
  }, s.label))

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
        clearBtn),
      h('button', { class: 'stg-search-btn', type: 'button', 'data-role': 'stg-search-open', 'aria-label': '搜索设置项', title: '搜索设置', onclick: () => openSearchPop() }, icon('search', 18))),
    h('nav', { class: 'stg-l1-nav', 'data-role': 'stg-l1-nav', 'aria-label': '设置分类', hidden: hasQuery }, l1Buttons),
    h('div', { class: 'stg-search-results', 'data-role': 'stg-search-results', hidden: !hasQuery }, hasQuery ? searchResultNodes(navState.q) : []))

  const l2Col = h('aside', { class: 'stg-col stg-l2', 'aria-label': `${g.label} 子项` },
    h('nav', { class: 'stg-l2-nav', 'data-role': 'stg-l2-nav', 'aria-label': `${g.label} 子项` }, l2Buttons))

  const mainEl = h('section', { class: 'stg-main', 'data-role': 'stg-main', 'aria-label': '设置内容' },
    h('div', { class: 'stg-inner' },
      h('header', { class: 'stg-head' },
        h('p', { class: 'eyebrow stg-crumb' },
          h('span', null, '设置'),
          h('span', { class: 'stg-crumb-sep', 'aria-hidden': 'true' }, '/'),
          h('span', { 'data-role': 'stg-crumb-l1' }, g.label)),
        h('h1', { class: 'page-title', 'data-role': 'stg-title' }, sub.label),
        h('p', { class: 'page-sub', 'data-role': 'stg-sub' }, sub.sub || '')),
      h('div', { class: 'stg-body', 'data-stg': `${g.id}/${sub.id}` }, pageNodes(g.id, sub.id, accepted))))

  const key = `${g.id}/${sub.id}`
  mainEl.addEventListener('scroll', () => { if (lastStg.key === key) lastStg.top = mainEl.scrollTop }, { passive: true })
  if (lastStg.key === key) {
    const top = lastStg.top
    if (top > 0) requestAnimationFrame(() => { if (mainEl.isConnected) mainEl.scrollTop = top })
  } else {
    lastStg = { key, top: 0 }
  }

  return h('div', { class: 'stg-shell', 'data-role': 'stg-shell', 'data-l1': g.id, 'data-l2': sub.id }, l1Col, l2Col, mainEl)
}