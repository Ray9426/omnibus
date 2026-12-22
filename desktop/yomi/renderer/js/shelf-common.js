// 书架公共定义：默认视图设置、分类/语言/完结/更新频率映射，书架页与详情页管理共用。
import { S, api } from './core.js'

export const SORT_OPTIONS = [
  { id: 'name', label: '名称', defaultDir: 'asc' },
  { id: 'chapters', label: '章节数', defaultDir: 'desc' },
  { id: 'recent', label: '最近阅读', defaultDir: 'desc' },
  { id: 'checked', label: '检查更新时间', defaultDir: 'desc' },
  { id: 'unread', label: '未读章数', defaultDir: 'desc' },
  { id: 'workUpdated', label: '作品更新时间', defaultDir: 'desc' },
  { id: 'chapterFetched', label: '章节获取时间', defaultDir: 'desc' },
  { id: 'addedAt', label: '收藏日期', defaultDir: 'desc' },
  { id: 'random', label: '随机', defaultDir: 'desc' },
]

export const DISPLAY_MODES = [
  { id: 'cover', label: '封面网格', desc: '封面为主，标题压底，桌面默认' },
  { id: 'compact', label: '紧凑网格', desc: '小封面高密度，一屏放更多' },
  { id: 'comfy', label: '疏松网格', desc: '大封面大间距，留白更舒服' },
  { id: 'list', label: '列表', desc: '每行一部，标题、进度、分类一眼看清' },
  { id: 'panorama', label: '全景疏松网格', desc: '宽幅横裁封面，每行 2–3 张' },
]

export const DISPLAY_DEFAULT = {
  downloadedCount: false,
  unreadCount: true,
  localSource: true,
  language: true,
  languageIcon: true,
  sourceIcon: true,
  continueBtn: false,
  categoryTag: true,
  hiddenCategory: false,
  workCount: false,
}

export const FILTER_DEFAULT = {
  downloaded: false,
  unread: false,
  read: false,
  bookmarked: false,
  completed: false,
  customFreq: false,
  r18: 'any', // any | only | exclude
  categories: [], // 'id:<分类id>' | 'tag:<标签>' | 'none'
}

export const GROUP_MODES = [
  { id: 'status', label: '按状态', desc: '全部 / 在看 / 想看 / 已看完 / 搁置 / 抛弃' },
  { id: 'source', label: '按来源', desc: '全部 / 在线收藏 / 本地导入 / 离线下载' },
  { id: 'category', label: '按分类', desc: '手动分类 + 自动题材标签，支持多选合并' },
]

export const VIEW_DEFAULT = {
  mode: 'cover',
  cols: 0, // 0 = 自动；2–12 = 手动每行列数
  sort: 'addedAt',
  sortDir: 'desc',
  group: 'status',
  groupSel: [], // 空数组 = 全部
  filters: FILTER_DEFAULT,
  display: DISPLAY_DEFAULT,
}

// 显示设置全局唯一一份（2026-12-22 第五轮）：显示模式 + 每行数目同步到发现页 / 搜索 / 详情关联作品；
// 其余 10 项 DISPLAY_DEFAULT 只作用于三个板块的书架卡片。升级时旧版按板块保存的 mode/cols/display 一律忽略，
// 因此老数据第一次使用新版本时自动回到默认值（一次性重置），各板块的排序 / 筛选 / 分组仍按板块保留。

export const FREQ_OPTIONS = [
  { value: 'default', label: '跟随全局' },
  { value: '15m', label: '15 分钟' },
  { value: '1h', label: '每小时' },
  { value: '6h', label: '每 6 小时' },
  { value: '12h', label: '每 12 小时' },
  { value: '1d', label: '每天' },
  { value: '3d', label: '每 3 天' },
  { value: '1w', label: '每周' },
  { value: 'manual', label: '仅手动检查' },
]
export const FREQ_LABEL = Object.fromEntries(FREQ_OPTIONS.map((x) => [x.value, x.label]))

export const PUB_OPTIONS = [
  { value: 'unknown', label: '未知 / 未标' },
  { value: 'ongoing', label: '连载中' },
  { value: 'completed', label: '已完结' },
]
export const PUB_LABEL = Object.fromEntries(PUB_OPTIONS.map((x) => [x.value, x.label]))

export const LANG_OPTIONS = [
  { value: '', label: '自动识别' },
  { value: 'zh', label: '中文' },
  { value: 'ja', label: '日文' },
  { value: 'en', label: '英文' },
  { value: 'ko', label: '韩文' },
  { value: 'other', label: '其他' },
]
export const LANG_LABEL = { zh: '中文', ja: '日文', en: '英文', ko: '韩文', other: '其他' }
export const LANG_SHORT = { zh: '中', ja: '日', en: 'EN', ko: '韩', other: '文' }

export const ORIGIN_LABEL = { tracker: '在线收藏', manual: '在线收藏', local: '本地导入', offline: '离线下载' }
export const SOURCE_BADGE = { bangumi: 'B', anilist: 'A', mal: 'M', local: '本', offline: '离' }

export const newCategoryId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

function clone(v) { return JSON.parse(JSON.stringify(v)) }

export function normalizeDisplay(raw) {
  const v = raw && typeof raw === 'object' ? raw : {}
  const out = { mode: 'cover', cols: 0, display: clone(DISPLAY_DEFAULT) }
  if (DISPLAY_MODES.some((m) => m.id === v.mode)) out.mode = v.mode
  if (Number.isFinite(Number(v.cols))) out.cols = Math.max(0, Math.min(12, Math.floor(Number(v.cols))))
  if (v.display && typeof v.display === 'object') {
    for (const k of Object.keys(DISPLAY_DEFAULT)) out.display[k] = !!v.display[k]
  }
  return out
}

// 当前全局显示设置（书架三个板块、发现页、搜索、详情关联作品共用这一份）
export function shelfDisplay() {
  const shelf = (S.settings && S.settings.shelf) || {}
  return normalizeDisplay(shelf.display)
}

export function normalizeView(raw) {
  const v = raw && typeof raw === 'object' ? raw : {}
  const base = clone(VIEW_DEFAULT)
  if (DISPLAY_MODES.some((m) => m.id === v.mode)) base.mode = v.mode
  if (Number.isFinite(Number(v.cols))) base.cols = Math.max(0, Math.min(12, Math.floor(Number(v.cols))))
  if (SORT_OPTIONS.some((s) => s.id === v.sort)) base.sort = v.sort
  if (v.sortDir === 'asc' || v.sortDir === 'desc') base.sortDir = v.sortDir
  if (GROUP_MODES.some((g) => g.id === v.group)) base.group = v.group
  if (Array.isArray(v.groupSel)) base.groupSel = v.groupSel.map(String)
  if (v.filters && typeof v.filters === 'object') {
    for (const k of ['downloaded', 'unread', 'read', 'bookmarked', 'completed', 'customFreq']) base.filters[k] = !!v.filters[k]
    if (['any', 'only', 'exclude'].includes(v.filters.r18)) base.filters.r18 = v.filters.r18
    if (Array.isArray(v.filters.categories)) base.filters.categories = v.filters.categories.map(String)
  }
  if (v.display && typeof v.display === 'object') {
    for (const k of Object.keys(DISPLAY_DEFAULT)) base.display[k] = !!v.display[k]
  }
  return base
}

export function shelfView(section) {
  const shelf = (S.settings && S.settings.shelf) || {}
  const views = shelf.views || {}
  const saved = views[section] && typeof views[section] === 'object' ? views[section] : {}
  // 只从板块存储读排序 / 筛选 / 分组；旧版遗留的 mode / cols / display 字段故意不再读取
  const view = normalizeView({
    sort: saved.sort, sortDir: saved.sortDir, group: saved.group, groupSel: saved.groupSel, filters: saved.filters,
  })
  const disp = shelfDisplay()
  view.mode = disp.mode
  view.cols = disp.cols
  view.display = disp.display
  return view
}

export function shelfCategories(section) {
  const shelf = (S.settings && S.settings.shelf) || {}
  const cats = shelf.categories || {}
  const list = Array.isArray(cats[section]) ? cats[section] : []
  return list
    .filter((c) => c && typeof c === 'object' && c.id && c.name)
    .map((c) => ({ id: String(c.id), name: String(c.name), hidden: !!c.hidden }))
}

export async function saveShelfView(section, view) {
  const next = normalizeView(view)
  // 每板块只落盘排序 / 筛选 / 分组；显示模式、每行数目与其余显示项写入全局 shelf.display
  const sectionData = {
    sort: next.sort, sortDir: next.sortDir, group: next.group, groupSel: next.groupSel,
    filters: clone(next.filters),
  }
  const globalDisplay = { mode: next.mode, cols: next.cols, display: clone(next.display) }
  // 先写内存里的设置，保证紧接着的重绘立刻读到新值；再异步落盘
  if (!S.settings) S.settings = {}
  if (!S.settings.shelf) S.settings.shelf = { categories: { anime: [], manga: [], novel: [] }, views: { anime: {}, manga: {}, novel: {} } }
  if (!S.settings.shelf.views) S.settings.shelf.views = { anime: {}, manga: {}, novel: {} }
  S.settings.shelf.views[section] = sectionData
  S.settings.shelf.display = globalDisplay
  try {
    const s = await api('settings:set', { shelf: { views: { [section]: sectionData }, display: globalDisplay } })
    if (s) S.settings = s
  } catch { /* 设置存失败不影响本次界面 */ }
  return next
}

export async function saveShelfCategories(section, list) {
  const clean = (Array.isArray(list) ? list : [])
    .filter((c) => c && c.id && String(c.name || '').trim())
    .map((c) => ({ id: String(c.id), name: String(c.name).trim().slice(0, 30), hidden: !!c.hidden }))
  if (!S.settings) S.settings = {}
  if (!S.settings.shelf) S.settings.shelf = { categories: { anime: [], manga: [], novel: [] }, views: { anime: {}, manga: {}, novel: {} } }
  if (!S.settings.shelf.categories) S.settings.shelf.categories = { anime: [], manga: [], novel: [] }
  S.settings.shelf.categories[section] = clean
  try {
    const s = await api('settings:set', { shelf: { categories: { [section]: clean } } })
    if (s) S.settings = s
  } catch { /* 忽略 */ }
  return clean
}

export function guessLanguage(src = {}) {
  const explicit = typeof src.language === 'string' ? src.language : ''
  if (LANG_OPTIONS.some((x) => x.value === explicit) && explicit) return explicit
  const country = String(src.countryOfOrigin || '').toUpperCase()
  if (country === 'JP') return 'ja'
  if (country === 'CN' || country === 'TW' || country === 'HK') return 'zh'
  if (country === 'KR') return 'ko'
  if (country === 'US' || country === 'GB' || country === 'AU' || country === 'CA') return 'en'
  const nat = String(src.titleNative || (Array.isArray(src.titleAlt) ? src.titleAlt[0] : src.titleAlt) || '')
  if (/[\u3040-\u30ff]/.test(nat)) return 'ja'
  if (/[\uac00-\ud7af]/.test(nat)) return 'ko'
  const sample = nat || String(src.title || '')
  if (sample && /^[\x00-\x7F\s]+$/.test(sample)) return 'en'
  if (/[\u4e00-\u9fff]/.test(sample)) return 'zh'
  return 'other'
}

export function effectiveLanguage(item) {
  if (item && item.language) return item.language
  return guessLanguage(item || {})
}

export function publicationFromDetail(d = {}) {
  const raw = String(d.statusRaw || '').toUpperCase()
  if (/FINISH|COMPLETE|FINISHED|已完结|完结/.test(raw)) return 'completed'
  if (/RELEAS|PUBLISH|ONGOING|连载/.test(raw)) return 'ongoing'
  return 'unknown'
}

export function tagsFromDetail(d = {}) {
  const list = Array.isArray(d.tags) ? d.tags.map((t) => (typeof t === 'string' ? t : t && t.name)) : []
  const out = []
  for (const x of list) {
    const s = String(x || '').trim().slice(0, 30)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= 20) break
  }
  return out
}

export function r18FromDetail(d = {}, tags = []) {
  if (d.isAdult) return true
  const all = [...tags, ...((Array.isArray(d.tags) ? d.tags : []).map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean))]
  return all.some((x) => /r-?18|nsfw|18禁|里番|成人|色情|adult/i.test(String(x)))
}

export function shelfFieldsFromDetail(d = {}) {
  const tags = tagsFromDetail(d)
  return {
    tags,
    publicationStatus: publicationFromDetail(d),
    r18: r18FromDetail(d, tags),
    language: guessLanguage(d),
  }
}