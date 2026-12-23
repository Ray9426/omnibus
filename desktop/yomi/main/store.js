'use strict'
// Small JSON-file store: settings, reading/watching progress, local-library links and an API cache.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

// Settings that follow you between devices (cloud sync). Anything machine-specific (library folders, Java / mpv paths,
// tracker tokens, window chrome) stays out. Nested objects list the keys that must NOT travel.
const SYNCED_SETTINGS = {
  theme: 1, colorMode: 1, amoled: 1, startupAnimation: 1, bannerStyle: 1, autoRotate: 1, titleLanguage: 1, hideAdult: 1, metadata: 1,
  fromTracker: 1, catalogue: 1, catalogueSource: 1, homeFilters: 1, floatingButtons: 1, mode: 1, hiddenCarousels: 1,
  shelf: 1,
  player: ['mpvPath', 'volumeScope'], extensions: ['javaPath', 'bridgeJar', 'acceptedRisk'], danmaku: ['dandanAppSecret'],
}

const DEFAULTS = {
  theme: { light: 'catppuccin-latte', dark: 'catppuccin-mocha' }, // 浅色/深色各自选用的主题（renderer/css/themes.css 的 data-theme id）
  colorMode: 'light', // light | dark | system（重制版默认浅色，可跟随系统）
  amoled: false, // pure-black background in dark mode
  startupAnimation: true, // Yomi splash screen
  bannerStyle: 'spotlight', // spotlight | card | panels  (Yugen "Home layout")
  autoRotate: true,
  titleLanguage: 'romaji', // romaji | english | native
  hideAdult: true,
  metaSource: 'tracker', // legacy (tracker | source); fromTracker below wins once it has been set
  metadata: 'bangumi', // bangumi | anilist | mal: 发现页 / 搜索 / 详情用哪一家元数据（默认 Bangumi，中文标题与简介最全）
  fromTracker: true, // covers and info on a title opened from a source come from the tracker (true) or from the source (false)
  catalogue: false, // Home lists what the installed sources offer instead of the tracker's catalogue
  catalogueSource: { anime: '', manga: '', novel: '' }, // the source whose catalogue Home shows, per mode ('' = every installed source of that kind)
  homeFilters: { include: [], exclude: [] }, // genre filters applied to Home rows
  incognito: false,
  floatingButtons: true, // the floating preferences + mode buttons
  customTitlebar: false,
  mode: 'anime', // anime | manga | novel
  demo: false,
  hiddenCarousels: [], // keys of HomeCarousel rows that are switched off
  // 第十二轮：详情页模块化布局（顺序 / 开关 / 列×行占用）；null 表示用默认布局，渲染层 detail-layout.js 统一补齐与校验
  detailLayout: null,
  libraryPaths: { anime: [], manga: [], novel: [] },
  localFiles: { anime: [], manga: [], novel: [] }, // 拖拽导入的单个文件（原地引用，不复制）
  updates: { auto: true, intervalMin: 30, notify: true }, // 追更检查：后台定时 + Windows 通知
  // 离线下载（第九轮）：dir 为空用默认 userData/downloads；自定义时存实际目录（所选目录下 Omnibus-Downloads）
  downloads: { dir: '', concurrency: 2, notify: false },
  // 书架：每板块独立的筛选 / 排序 / 显示 / 分组设置 + 手动分类定义
  shelf: {
    categories: { anime: [], manga: [], novel: [] }, // [{ id, name, hidden }]
    views: { anime: {}, manga: {}, novel: {} }, // 每板块的排序 / 筛选 / 分组（缺省由渲染层补默认值）
    display: {}, // 全局显示设置：显示模式 + 每行数目 + 其余显示项（缺省由渲染层补默认值）
  },
  player: { mode: 'builtin', mpvPath: 'mpv', autoPick: true, quality: 'auto', audio: 'sub', subLang: 'en', autoNext: true, skipSeconds: 85, endSkip: 85, volumeScope: process.platform === 'win32' ? 'player' : 'system', rememberPerWork: true }, // mode: builtin | mpv；skipSeconds 片头秒数，endSkip 距片尾还剩多少秒时出现「跳过片尾」
  // 弹幕默认值与弹弹play 开放平台凭证（AppSecret 只在主进程，不进 publicSettings）
  danmaku: { show: true, opacity: 1, size: 24, speed: 1, area: 1, dandanAppId: '', dandanAppSecret: '' },
  trackers: {
    active: 'local', // local | bangumi | anilist | mal：当前启用哪一家做追踪同步（local = 只用本地库，不登录也能用）
    conflict: 'local', // local = 本地改动优先（先推后拉）；remote = 远端收藏优先（先拉覆盖本地冲突）
    anilist: { clientId: '56845', token: '', user: null }, // the app's own AniList client (redirect: https://anilist.co/api/v2/oauth/pin)
    bangumi: { token: '', user: null }, // Bangumi Access Token（https://next.bgm.tv/demo/access-token）
    mal: { token: '', clientId: '', user: null }, // MyAnimeList OAuth 访问令牌 + 可选的自家 Client ID
    mangabaka: { token: '' },
  },
  sources: { mangadex: true },
  sourceConfigs: {}, // 按源配置：{ [sourceId]: { referer, userAgent } }（封面 / 图片 / 流代理携带的头）
  localAliases: {}, // 本地库重复项合并：{ "section:id": "keepId" }
  localMeta: {}, // 本地作品手动元数据覆盖：{ "section:id": { title, author } }
  savedSearches: [], // 保存的搜索条件 [{ id, q, mode, provider }]
  shortcuts: {}, // 自定义快捷键：{ action: ['ctrl+k', ...] }；缺省用 renderer/js/shortcuts.js 默认值
  highContrast: false, // 高对比度模式
  backup: { dir: '', auto: false, intervalDays: 3, lastAt: 0, lastFile: '' }, // 本地自动备份
  onboarded: false, // first-run welcome flow has been completed or skipped
  sync: { provider: '', webdav: { url: '', user: '' }, github: { clientId: '' }, dropbox: { appKey: '' }, onedrive: { clientId: '' }, covers: true, auto: true, intervalMin: 15 }, // secrets live in sync-secrets.json, never here
  extensions: { repos: [], javaPath: '', bridgeJar: '', acceptedRisk: false, autoLangs: ['zh', 'all', 'en'], disabled: [] },
  // Windows-only options (Settings > Windows). material: auto | mica | acrylic | tabbed | none
  windows: { material: 'auto', systemAccent: false, closeToTray: false, minimizeToTray: false, startWithWindows: false, notifications: true, taskbarProgress: true, checkUpdates: true },
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)
function merge(base, patch) {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch || {})) {
    out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v
  }
  return out
}

class TtlCache {
  constructor(max = 200) {
    this.map = new Map()
    this.max = max
    this.dirty = false
  }
  get(key, { stale = false } = {}) {
    const e = this.map.get(key)
    if (!e) return undefined
    if (e.exp < Date.now() && !stale) return undefined
    return e.val
  }
  set(key, val, ttl) {
    this.map.delete(key)
    this.map.set(key, { val, exp: Date.now() + ttl })
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value)
    this.dirty = true
  }
  clear() {
    this.map.clear()
    this.dirty = true
  }
  toJSON() {
    return [...this.map.entries()]
  }
  load(entries) {
    for (const [k, v] of entries || []) this.map.set(k, v)
  }
}

class Store {
  constructor(dir) {
    this.dir = dir
    fs.mkdirSync(dir, { recursive: true })
    this.files = {}
    this.timers = {}
    const saved = this._read('settings', {})
    this.settings = merge(DEFAULTS, saved)
    if (saved.metaSource === 'source' && saved.fromTracker === undefined) this.settings.fromTracker = false // the old Source / Tracker choice carries over
    // An empty saved client ID (older versions) falls back to the app's own.
    if (!this.settings.trackers.anilist.clientId) this.settings.trackers.anilist.clientId = DEFAULTS.trackers.anilist.clientId
    // 旧设置里 autoLangs 只有 en/all：重制版默认中文源优先，自动补上 zh
    const langs = this.settings.extensions && this.settings.extensions.autoLangs
    if (Array.isArray(langs) && !langs.some((l) => String(l).toLowerCase().startsWith('zh'))) this.settings.extensions.autoLangs = ['zh', ...langs]
    this.progress = this._read('progress', {})
    this.links = this._read('links', {})
    this.favourites = this._read('favourites', { categories: [{ id: 'default', name: 'Favourites' }], items: {} })
    this.history = this._read('history', {}) // key -> latest entry for that title
    this.activity = this._read('activity', []) // [{ t, mode, n }] one row per chapter / episode finished (for Stats)
    // Cloud-sync bookkeeping: this device's id, per-record versions where the data has none of its own, and deletion tombstones.
    this.meta = { device: '', linkV: {}, catV: 0, setV: {}, tomb: { fav: {}, hist: {}, link: {}, prog: {} }, cursors: {}, uploaded: '', joined: false, ...this._read('syncmeta', {}) }
    this.meta.tomb = { fav: {}, hist: {}, link: {}, prog: {}, ...this.meta.tomb }
    if (!this.meta.device) { this.meta.device = crypto.randomBytes(5).toString('hex'); this._later('syncmeta', () => this.meta) }
    this.cache = new TtlCache()
    this.cache.load(this._read('cache', []))
    this._cacheTimer = setInterval(() => this._flushCache(), 30000)
    this._cacheTimer.unref?.()
  }

  _file(name) {
    return path.join(this.dir, name + '.json')
  }
  _read(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(this._file(name), 'utf8'))
    } catch {
      return fallback
    }
  }
  _write(name, value) {
    const f = this._file(name)
    const tmp = f + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(value))
    fs.renameSync(tmp, f)
  }
  _later(name, getter) {
    clearTimeout(this.timers[name])
    this.timers[name] = setTimeout(() => this._write(name, getter()), 400)
  }
  _flushCache() {
    if (this.cache.dirty) {
      this.cache.dirty = false
      try {
        this._write('cache', this.cache)
      } catch {}
    }
  }

  patchSettings(patch, { remote = false } = {}) {
    this.settings = merge(this.settings, patch)
    this._later('settings', () => this.settings)
    if (!remote) {
      for (const k of Object.keys(patch || {})) if (SYNCED_SETTINGS[k]) this.meta.setV[k] = Date.now()
      this._later('syncmeta', () => this.meta)
    }
    return this.settings
  }
  _tomb(table, key, on = true) {
    if (on) this.meta.tomb[table][key] = Date.now()
    else delete this.meta.tomb[table][key]
    this._later('syncmeta', () => this.meta)
  }
  // Renderer-safe copy: tokens never leave the main process.
  publicSettings() {
    const s = JSON.parse(JSON.stringify(this.settings))
    for (const t of Object.values(s.trackers)) {
      if (!t || typeof t !== 'object') continue // active 是字符串，跳过
      t.connected = !!t.token
      delete t.token
    }
    if (s.danmaku) {
      s.danmaku.dandanConfigured = !!(s.danmaku.dandanAppId && s.danmaku.dandanAppSecret)
      delete s.danmaku.dandanAppSecret
    }
    return s
  }
  setProgress(key, value) {
    this.progress[key] = { ...(this.progress[key] || {}), ...value, updatedAt: Date.now() }
    this._later('progress', () => this.progress)
    if (this.meta.tomb.prog[key]) this._tomb('prog', key, false)
  }
  setLink(localKey, mediaId) {
    if (mediaId == null) { delete this.links[localKey]; this._tomb('link', localKey) }
    else { this.links[localKey] = mediaId; this._tomb('link', localKey, false) }
    this.meta.linkV[localKey] = Date.now()
    this._later('links', () => this.links)
    this._later('syncmeta', () => this.meta)
  }
  setFavourite(item, cats) {
    if (!cats || !cats.length) { delete this.favourites.items[item.key]; this._tomb('fav', item.key) }
    else { this.favourites.items[item.key] = { ...(this.favourites.items[item.key] || {}), ...item, cats, at: Date.now() }; this._tomb('fav', item.key, false) }
    this._later('favourites', () => this.favourites)
  }
  setCategories(categories) {
    const ids = new Set(categories.map((c) => c.id))
    this.favourites.categories = categories
    this.meta.catV = Date.now()
    this._later('syncmeta', () => this.meta)
    for (const it of Object.values(this.favourites.items)) it.cats = it.cats.filter((c) => ids.has(c))
    this._later('favourites', () => this.favourites)
  }
  addHistory(e) {
    const prev = this.history[e.key]
    const changed = !prev || prev.number !== e.number || prev.label !== e.label
    this.history[e.key] = { ...(prev || {}), ...e, count: (prev?.count || 0) + (changed ? 1 : 0), at: Date.now() }
    if (this.meta.tomb.hist[e.key]) this._tomb('hist', e.key, false)
    if (changed) this.activity.push({ t: Date.now(), mode: e.mode, n: 1 })
    if (this.activity.length > 20000) this.activity = this.activity.slice(-15000)
    this._later('history', () => this.history)
    this._later('activity', () => this.activity)
  }
  removeHistory(key) {
    if (key == null) { for (const k of Object.keys(this.history)) this._tomb('hist', k); this.history = {} }
    else { delete this.history[key]; this._tomb('hist', key) }
    this._later('history', () => this.history)
    return true
  }
  flush() {
    for (const [name, getter] of [
      ['syncmeta', () => this.meta],
      ['favourites', () => this.favourites],
      ['history', () => this.history],
      ['activity', () => this.activity],
      ['settings', () => this.settings],
      ['progress', () => this.progress],
      ['links', () => this.links],
    ]) {
      clearTimeout(this.timers[name])
      this._write(name, getter())
    }
    this.cache.dirty = true
    this._flushCache()
  }
}

module.exports = { Store, DEFAULTS, SYNCED_SETTINGS, merge, TtlCache }
