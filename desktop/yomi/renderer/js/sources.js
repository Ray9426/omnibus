// 扩展源与作品的衔接（阶段 4）：推荐仓库、找到 / 记住作品对应的源、把扩展详情整理成可用的章节列表。
import { api, S } from './core.js'
import { D, loadShelf } from './data.js'
import { shelfFieldsFromDetail } from './shelf-common.js'

// 实测可用的三个仓库（GitHub raw 直连；漫画索引含 361 条、动画索引 61 条、LNReader 出厂索引 394 条含 8 个中文小说源）
export const RECOMMENDED_REPOS = [
  { type: 'manga', name: 'Mangayomi 漫画扩展仓库', note: '361 个源，含漫画柜 / MangaDex / Comick 等中文源', url: 'https://raw.githubusercontent.com/kashrtx/yomi-extensions/main/index.json' },
  { type: 'anime', name: 'Mangayomi 动画扩展仓库', note: '61 个源，含 360资源 / 非凡资源 / 极速资源等中文源', url: 'https://raw.githubusercontent.com/kashrtx/yomi-extensions/main/anime_index.json' },
  { type: 'novel', name: 'LNReader 小说插件仓库', note: '394 个插件，含全本 / linovel 等 8 个中文小说源', url: 'https://raw.githubusercontent.com/LNReader/lnreader-plugins/plugins/v3.0.0/.dist/plugins.min.json' },
]

const LS = {
  get(key, fallback = '') {
    try { return localStorage.getItem(key) ?? fallback } catch { return fallback }
  },
  set(key, val) {
    try { localStorage.setItem(key, val) } catch { /* 隐私模式忽略 */ }
  },
  getJson(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback } catch { return fallback }
  },
  setJson(key, val) { this.set(key, JSON.stringify(val)) },
}
export { LS }

export const srcTypeOf = (mode) => (mode === 'anime' ? 'anime' : mode === 'novel' ? 'novel' : 'manga')

export function preferredOf(type) {
  return LS.get(`om.src.${type}`) || ''
}
export function setPreferred(type, sourceId) {
  if (sourceId) LS.set(`om.src.${type}`, sourceId)
}

// 保存在本地库 links 里的值：ext:<sourceId>:<mediaId>（mediaId 可能含冒号，只切第一段）
export function parseExtLink(raw) {
  const s = typeof raw === 'string' ? raw : ''
  if (!s.startsWith('ext:')) return null
  const rest = s.slice(4)
  const i = rest.indexOf(':')
  if (i <= 0 || i >= rest.length - 1) return null
  return { sourceId: rest.slice(0, i), mediaId: rest.slice(i + 1) }
}
export const makeExtLink = (sourceId, mediaId) => `ext:${sourceId}:${mediaId}`
export const linkKeyOf = (item) => `src:${item.key}`

// 目录详情 → autoMatch 认识的 media 形状（英文 / 罗马音 / 首选名 / 原名 + 别名）
export function mediaOfDetail(d) {
  const alt = (Array.isArray(d.titleAlt) ? d.titleAlt : []).filter(Boolean)
  const main = d.title || ''
  return {
    id: d.id,
    title: {
      english: main,
      romaji: alt[0] || main,
      userPreferred: alt[1] || main,
      native: d.titleNative || alt[0] || main,
    },
    synonyms: alt,
  }
}

export async function installedSources(type) {
  try {
    const list = await api('ext:installed')
    return (Array.isArray(list) ? list : []).filter((s) => !type || s.type === type)
  } catch {
    return []
  }
}

// 源右侧的小标签：Mangayomi / LNReader 是 JS 扩展，别误标成 Java
export function runtimeLabel(s) {
  const r = s && s.runtime
  if (r === 'mangayomi') return 'Mangayomi'
  if (r === 'lnreader') return 'LNReader'
  if (r === 'js') return 'JS 扩展'
  return 'Java'
}

// 把 catalog 详情对应到本地库条目；没有就新建（状态「在看」），返回最新条目
export function findLibraryItem(d) {
  return (D.items || []).find((i) => i.mode === d.mode && (
    (i.ids && i.ids[d.provider] != null && String(i.ids[d.provider]) === String(d.id)) ||
    (i.src === d.provider && String(i.mediaId) === String(d.id)))) || null
}

export async function ensureLibraryItem(d) {
  const found = findLibraryItem(d)
  if (found) return found
  // 离线播放 / 阅读：若这份下载属于库里已有的在线作品（workKey 对应），直接复用在线条目，
  // 不再额外创建一张「离线作品」卡片，也避免进度 / 断点被分到两份记录上。
  if (d.provider === 'offline' && d.workKey) {
    const owner = (D.items || []).find((i) => i.key === d.workKey)
    if (owner) return owner
  }
  const origin = d.provider === 'offline' ? 'offline' : d.provider === 'local' ? 'local' : 'tracker'
  await api('lib:save', {
    mode: d.mode, src: d.provider, mediaId: String(d.id), origin,
    title: d.title || '', titleNative: (d.titleAlt && d.titleAlt[0]) || '', cover: d.cover || '',
    total: d.total || 0, status: 'current',
    ...(origin === 'tracker' ? shelfFieldsFromDetail(d) : {}),
  })
  await loadShelf()
  return findLibraryItem(d) || (D.items || []).find((i) => i.src === d.provider && String(i.mediaId) === String(d.id)) || null
}

// 扩展详情里的章节可能倒序（如 360资源 第10集→第1集）：按 number 判断后统一成升序
export function normalizeExtDetail(ed) {
  const chapters = Array.isArray(ed && ed.chapters) ? ed.chapters.slice() : []
  if (chapters.length > 1) {
    const nums = chapters.map((c) => Number(c && c.number)).filter((n) => Number.isFinite(n))
    if (nums.length >= 2 && nums[0] > nums[nums.length - 1]) chapters.reverse()
  }
  return { ...(ed || {}), chapters }
}

// 章节显示名：去掉漫画源前缀的「|单话|」之类标签
export function chapterLabel(c) {
  const raw = String((c && (c.name || c.title)) || '').trim()
  const cleaned = raw.replace(/^\s*(\|[^|]*\|)+\s*/, '').trim()
  return cleaned || raw || '未命名'
}

async function fetchExtDetail(sourceId, item, fallbackTitle, cover) {
  const ed = await api('ext:detail', { sourceId, media: { title: fallbackTitle || '', url: item.mediaId, cover: cover || '' } })
  return normalizeExtDetail(ed)
}

// 解析作品的源：先看保存过的关联（手动换源 / 上次自动匹配），失效或没有时再自动匹配（中文优先 + 记住用过的源）
export async function resolveSource(item, d, { onProgress, ignoreSaved = false } = {}) {
  const say = (step, text) => { try { onProgress && onProgress({ step, text }) } catch { /* 忽略 */ } }
  const type = srcTypeOf(item.mode)
  const title = (d && d.title) || item.title || ''
  const cover = (d && d.cover) || item.cover || ''

  if (!ignoreSaved) {
    let raw = null
    try { raw = await api('library:linkGet', { localKey: linkKeyOf(item) }) } catch { raw = null }
    const link = parseExtLink(raw)
    if (link) {
      say('saved', '正在读取上次保存的源…')
      try {
        const detail = await fetchExtDetail(link.sourceId, link, title, cover)
        if (detail && detail.chapters && detail.chapters.length) {
          const have = await installedSources(type)
          const s = have.find((x) => x.id === link.sourceId)
          return { sourceId: link.sourceId, sourceName: (s && s.name) || link.sourceId, sourceLang: (s && s.lang) || '', mediaId: link.mediaId, detail, matched: 'saved' }
        }
      } catch { /* 关联失效：继续自动匹配 */ }
    }
  }

  say('auto', '正在自动匹配源…')
  const preferred = preferredOf(type) || undefined
  const m = await api('ext:autoMatch', { media: mediaOfDetail(d), mode: item.mode, preferred })
  if (!m || !m.best) {
    const have = await installedSources(type)
    const noun = type === 'anime' ? '动画' : type === 'manga' ? '漫画' : '小说'
    if (!have.length) {
      throw Object.assign(new Error(`还没有安装${noun}源。请到「设置 → 扩展与源」一键添加推荐仓库，再安装一个中文源。`), { code: 'NO_SOURCES' })
    }
    throw Object.assign(new Error(`试了 ${(m && m.tried) || have.length} 个源、${(m && (m.queries || m.names)) || 1} 个关键词，没有找到匹配的条目。可以点「换源」手动搜索。`), { code: 'NO_MATCH' })
  }
  const best = m.best
  say('detail', `已匹配到「${best.sourceName}」，正在读取章节…`)
  const detail = await fetchExtDetail(best.sourceId, { mediaId: best.item.url }, title, cover)
  try { await api('library:link', { localKey: linkKeyOf(item), mediaId: makeExtLink(best.sourceId, best.item.url) }) } catch { /* 保存失败不影响本次播放 */ }
  return { sourceId: best.sourceId, sourceName: best.sourceName || best.sourceId, sourceLang: best.lang || '', mediaId: best.item.url, detail, matched: 'auto', score: best.score }
}

// 手动换源：锁定某个源里的某个条目，并记住这个源（下次自动匹配优先它）
export async function pinSource(item, source, hit) {
  const raw = makeExtLink(source.id, hit.url)
  await api('library:link', { localKey: linkKeyOf(item), mediaId: raw })
  setPreferred(srcTypeOf(item.mode), source.id)
  const detail = await fetchExtDetail(source.id, { mediaId: hit.url }, item.title || '', item.cover || '')
  return { sourceId: source.id, sourceName: source.name || source.id, sourceLang: source.lang || '', mediaId: hit.url, detail, matched: 'manual' }
}

// 弹幕相关设置（来自 S.settings.danmaku，主进程脱敏后 AppSecret 不在里面）
export function danmakuSettings() {
  const d = (S.settings && S.settings.danmaku) || {}
  return {
    show: d.show !== false, opacity: Number.isFinite(d.opacity) ? d.opacity : 1, size: d.size || 24,
    speed: d.speed || 1, area: d.area || 1, dandanAppId: d.dandanAppId || '', dandanConfigured: !!d.dandanConfigured,
  }
}