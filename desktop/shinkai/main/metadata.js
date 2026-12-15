'use strict'
// Metadata providers beyond AniList, ported from the mobile app (MALRepository.metaList / MangaBakaRepository.metaList /
// MetadataMatcher). Everything is turned into the same shape AniList returns, so Home, the hero, cards and the details page
// work on a MyAnimeList or MangaBaka title exactly like on an AniList one. No Electron imports: testable with a fake fetch.
const { similarity } = require('./anilist')
const { createBangumi, categoriesFor } = require('./bangumi')

const MAL_API = 'https://api.myanimelist.net/v2'
const MAL_WEB = 'https://myanimelist.net'
const MB_API = 'https://api.mangabaka.org/v1'
const MB_WEB = 'https://mangabaka.org'
// The app's own public MAL client id (same one the mobile app ships). It only allows the public, read-only catalogue calls.
const MAL_CLIENT_ID = '6cd8e6349e9a36bc1fc1ab97703c9fd1'
const MIN = 60 * 1000

const NOVEL_TYPES = new Set(['novel', 'light_novel'])
const MAL_STATUS = { currently_airing: 'RELEASING', finished_airing: 'FINISHED', not_yet_aired: 'NOT_YET_RELEASED', currently_publishing: 'RELEASING', finished: 'FINISHED', not_yet_published: 'NOT_YET_RELEASED', on_hiatus: 'HIATUS' }
const MAL_FORMAT = { tv: 'TV', movie: 'MOVIE', ova: 'OVA', ona: 'ONA', special: 'SPECIAL', music: 'MUSIC', manga: 'MANGA', manhwa: 'MANGA', manhua: 'MANGA', one_shot: 'ONE_SHOT', doujinshi: 'MANGA', novel: 'NOVEL', light_novel: 'NOVEL', oel: 'MANGA' }
const MB_STATUS = { releasing: 'RELEASING', ongoing: 'RELEASING', completed: 'FINISHED', finished: 'FINISHED', cancelled: 'CANCELLED', hiatus: 'HIATUS', upcoming: 'NOT_YET_RELEASED' }
const COUNTRY = { manhwa: 'KR', manhua: 'CN' }

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const uniq = (a) => [...new Set(a.filter(Boolean))]
const mediaOf = (provider, mode, id) => `meta-${provider}-${id}`

// Same helper the details page expects: an object shaped like an AniList media.
function shape({ provider, mode, rawId, title, names, cover, genres, adult, score10, url, description, format, status, year, episodes, chapters, country, tags = [], english, native }) {
  const novel = mode === 'novel'
  return {
    id: mediaOf(provider, mode, rawId), isMeta: true, meta: { provider, id: rawId, mode, names: uniq([title, ...names]), country: country || null, tags },
    type: mode === 'anime' ? 'ANIME' : 'MANGA', format: format || (mode === 'anime' ? 'TV' : novel ? 'NOVEL' : 'MANGA'), status: status || null, siteUrl: url,
    title: { romaji: title, english: english || title, native: native || null, userPreferred: title }, synonyms: uniq(names).filter((n) => n !== title),
    coverImage: { large: cover || '', extraLarge: cover || '' }, bannerImage: null, description: description || '', genres, tags: tags.map((t) => ({ name: t, rank: 0 })),
    averageScore: score10 ? Math.round(score10 * 10) : null, seasonYear: year || null, startDate: year ? { year } : null, isAdult: !!adult,
    episodes: mode === 'anime' ? episodes || null : null, chapters: mode === 'anime' ? null : chapters || null,
    studios: { nodes: [] }, characters: { edges: [] }, relations: { edges: [] }, recommendations: { nodes: [] },
  }
}

function fromMal(node, mode) {
  const alt = node.alternative_titles || {}
  const type = String(node.media_type || '')
  const names = [alt.en, alt.ja, ...(alt.synonyms || [])].filter(text)
  return shape({
    provider: 'mal', mode, rawId: node.id, title: node.title, names, english: text(alt.en), native: text(alt.ja),
    cover: node.main_picture?.large || node.main_picture?.medium, genres: (node.genres || []).map((g) => g.name).filter(Boolean), adult: node.nsfw === 'black',
    score10: node.mean > 0 ? node.mean : null, url: `${MAL_WEB}/${mode === 'anime' ? 'anime' : 'manga'}/${node.id}`, description: text(node.synopsis),
    format: MAL_FORMAT[type], status: MAL_STATUS[node.status], year: Number(String(node.start_date || '').slice(0, 4)) || null,
    episodes: node.num_episodes, chapters: node.num_chapters, country: COUNTRY[type] || (type === 'manga' || type === 'light_novel' || type === 'novel' ? 'JP' : null),
  })
}

function fromMangaBaka(j, mode) {
  const labels = (a) => (Array.isArray(a) ? a : []).map((x) => (typeof x === 'string' ? x : x?.name)).filter((x) => text(x) && !String(x).startsWith('{'))
  const secondary = (Array.isArray(j.secondary_titles) ? j.secondary_titles : []).map((x) => (typeof x === 'string' ? x : x?.title)).filter(text)
  // MangaBaka 有些条目的 title 字段本身就是占位符 'unknown title (please report on Discord)'
  // （实测 id 69746 / 47720 / 62492 都是），但 romanized_title 有真名 —— 占位符要跳过。
  const placeholder = (v) => (typeof v === 'string' && /^unknown title/i.test(v.trim()) ? null : text(v))
  const title = placeholder(j.title) || placeholder(j.romanized_title) || placeholder(j.native_title) || `#${j.id}`
  const rating = String(j.content_rating || '')
  const type = String(j.type || '')
  return shape({
    provider: 'mangabaka', mode, rawId: j.id, title, names: [j.romanized_title, j.native_title, ...secondary].map(placeholder).filter(Boolean), native: placeholder(j.native_title),
    cover: j.cover?.x250?.x1 || j.cover?.raw?.url || null, genres: labels(j.genres), tags: labels(j.tags), adult: rating === 'pornographic' || rating === 'erotica',
    score10: j.rating > 0 ? j.rating / 10 : null, url: `${MB_WEB}/${j.id}`, description: text(j.description), format: type === 'novel' ? 'NOVEL' : 'MANGA',
    status: MB_STATUS[String(j.status || '').toLowerCase()], year: Number(j.year) || null, chapters: Number(j.final_chapter || j.total_chapters) || null,
    country: COUNTRY[type] || null,
  })
}

// ---- matching a source title to a tracker entry (MetadataMatcher) -----------------------------------------------------------------
const hangul = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/
const kana = /[\u3040-\u30FF]/
const BL = /boys'? love|\bbl\b|yaoi|shounen ai/i
const GL = /girls'? love|\bgl\b|yuri|shoujo ai/i

// Facts that tell same-named titles apart: every name, country (KR manhwa / CN manhua / JP manga) and BL / GL.
function profileOf({ names = [], tags = [], sourceName = '' }) {
  const labels = tags.map((t) => String(t).trim().toLowerCase())
  const sn = String(sourceName).toLowerCase()
  const country = labels.some((l) => l === 'manhwa' || l === 'korean') || sn.includes('manhwa') ? 'KR'
    : labels.some((l) => l === 'manhua' || l === 'chinese' || l === 'donghua') || sn.includes('manhua') ? 'CN'
      : labels.some((l) => l === 'manga' || l === 'japanese') ? 'JP' : null
  const first = names[0] || ''
  return { names: uniq(names).slice(0, 8), country, scriptCountry: hangul.test(first) ? 'KR' : kana.test(first) ? 'JP' : null, boysLove: tags.some((t) => BL.test(t)), girlsLove: tags.some((t) => GL.test(t)), hasTags: tags.length > 0 }
}

function candidateInfo(m) {
  const names = uniq([m.title?.romaji, m.title?.english, m.title?.native, m.title?.userPreferred, ...(m.synonyms || [])])
  const tagNames = [...(m.genres || []), ...(m.tags || []).map((t) => t.name)]
  const co = m.countryOfOrigin || m.meta?.country || null
  const country = co === 'TW' || co === 'HK' ? 'CN' : co
  return { names, country, boysLove: tagNames.some((t) => BL.test(t)), girlsLove: tagNames.some((t) => GL.test(t)), labelled: tagNames.length > 0 }
}

const conflicts = (p, c) => {
  if (p.country && c.country && p.country !== c.country) return true
  if (p.boysLove && c.labelled && !c.boysLove) return true
  if (!p.boysLove && p.hasTags && c.boysLove) return true
  if (p.girlsLove && c.labelled && !c.girlsLove) return true
  if (!p.girlsLove && p.hasTags && c.girlsLove) return true
  return false
}

// Best candidate for the profile, or null. A name alone is not enough: the entry must also confirm the other names, and agree on kind.
function bestMatch(profile, candidates) {
  const ranked = candidates.map((m) => {
    const c = candidateInfo(m)
    if (!profile.names.length || !c.names.length) return null
    const scores = profile.names.map((n) => Math.max(...c.names.map((x) => similarity(n, x))))
    const nameScore = Math.max(...scores)
    if (nameScore < 0.85 || conflicts(profile, c)) return null
    const coverage = scores.filter((s) => s >= 0.95).length / profile.names.length
    let score = nameScore * 0.55 + coverage * 0.3
    if (profile.country && c.country === profile.country) score += 0.1
    else if (!profile.country && profile.scriptCountry && c.country === profile.scriptCountry) score += 0.05
    if (profile.boysLove && c.boysLove) score += 0.05
    return { m, score }
  }).filter(Boolean).sort((a, b) => b.score - a.score)
  return ranked[0]?.m || null
}

// ---- provider client --------------------------------------------------------------------------------------------------------------
function createMetadata({ fetchImpl = globalThis.fetch, cache, getHideAdult = () => true, getClientId = () => MAL_CLIENT_ID, getBangumiToken = () => '' }) {
  const getJson = async (url, headers = {}) => {
    const key = 'meta:' + url
    const hit = cache?.get(key)
    if (hit) return hit
    const r = await fetchImpl(url, { headers: { accept: 'application/json', ...headers } })
    if (!r.ok) { const e = new Error(`${new URL(url).host} answered ${r.status}`); e.code = 'HTTP'; throw e }
    const j = await r.json()
    cache?.set(key, j, 15 * MIN)
    return j
  }
  const mal = (path, params) => getJson(`${MAL_API}${path}?${new URLSearchParams(params)}`, { 'X-MAL-CLIENT-ID': getClientId() || MAL_CLIENT_ID })

  // MAL 的分页用 offset（实测 paging.next 存在即还有下一页）。
  // limit 上限 100，超出 MAL 会报错，所以这里夹住。
  //
  // 过滤能力（实测）：**MAL 一个筛选器都不支持** —— genre / status / type / media_type
  // 全部被静默忽略（同一请求只改一个参数，结果集完全相同）。genre id 映射端点 404。
  // 只有 limit + offset 分页是真的。所以这里不接 status / format。
  const malList = async ({ kind, mode, limit, search, offset = 0 }) => {
    const seg = mode === 'anime' ? 'anime' : 'manga', hideAdult = getHideAdult()
    const params = { limit: String(Math.min(limit, 100)), offset: String(Math.max(0, offset)), nsfw: String(!hideAdult), fields: 'alternative_titles,synopsis,genres,mean,nsfw,media_type,start_date,status,num_episodes,num_chapters' }
    let path
    if (search) { path = `/${seg}`; params.q = search }
    else if (mode === 'anime' && kind === 'RECENT') {
      const d = new Date(), season = ['winter', 'spring', 'summer', 'fall'][Math.floor(d.getMonth() / 3)]
      path = `/anime/season/${d.getFullYear()}/${season}`; params.sort = 'anime_num_list_users'
    } else if (kind === 'RECENT') return { items: [], hasNext: false } // MAL has no recently-started manga list
    else { path = `/${seg}/ranking`; params.ranking_type = mode === 'anime' ? (kind === 'TRENDING' ? 'airing' : 'bypopularity') : mode === 'novel' ? 'novels' : kind === 'TRENDING' ? 'favorite' : 'bypopularity' }
    const j = await mal(path, params)
    const items = (j.data || []).map((e) => e.node).filter(Boolean)
      .filter((n) => mode === 'anime' || NOVEL_TYPES.has(String(n.media_type || '')) === (mode === 'novel'))
      .map((n) => fromMal(n, mode)).filter((m) => !(hideAdult && m.isAdult))
    return { items, hasNext: !!j.paging?.next }
  }
  const malById = async (id, mode) => {
    const j = await mal(`/${mode === 'anime' ? 'anime' : 'manga'}/${id}`, { fields: 'alternative_titles,synopsis,genres,mean,nsfw,media_type,start_date,status,num_episodes,num_chapters,main_picture' })
    return j?.id ? fromMal(j, mode) : null
  }

  // MangaBaka 用 page（1 起）而不是 offset —— 传 offset 会被它 400 拒掉。
  // 响应里的 pagination.next 存在即还有下一页；limit 上限 100。
  // status 与 type 在 q 与无 q 下都生效（实测）。genre 只认一部分英文值，
  // 且它的 genre 名表与 AniList 不同 —— 界面上直接不给 genre 筛选器。
  const mbList = async ({ mode, limit, search, page = 1, status, format }) => {
    if (mode === 'anime') return { items: [], hasNext: false }
    const hideAdult = getHideAdult()
    const params = new URLSearchParams(search ? { q: search } : { sort_by: 'popularity_desc' })
    // 显式的 format 优先（type 会覆盖 type_not —— 实测两者同时给时 count 与只给 type 相同）。
    if (format) params.set('type', format)
    else params.set(mode === 'novel' ? 'type' : 'type_not', 'novel')
    if (status) params.set('status', status)
    params.set('limit', String(Math.min(limit, 100)))
    params.set('page', String(Math.max(1, page)))
    const j = await getJson(`${MB_API}/series/search?${params}`)
    const items = (j.data || []).map((x) => fromMangaBaka(x, mode)).filter((m) => !(hideAdult && m.isAdult))
    return { items, hasNext: !!j.pagination?.next }
  }
  const mbById = async (id, mode) => {
    const j = await getJson(`${MB_API}/series/${id}`)
    const x = j?.data || (j?.id ? j : null)
    return x ? fromMangaBaka(x, mode) : null
  }

  // Bangumi：中文原生数据源。分类按它自己的体系走（见 bangumi.js 的 CATEGORIES）。
  const bgm = createBangumi({ fetchImpl, cache, getToken: getBangumiToken })

  // Bangumi 的 POST /v0/search/subjects 单页上限 20 条（实测传 50/100 也只回 20）。
  // offset 在「关键词 + filter」同时存在时会被服务端忽略（实测 offset=5 直接回 0 条），
  // 所以只有无关键词时才能真正翻页 —— 有关键词时最多一页，hasNext 直接为 false。
  const bgmList = async ({ kind, mode, limit, search, category, offset = 0 }) => {
    const hideAdult = getHideAdult()
    const per = Math.min(limit, 20)
    const items = await bgm.list({ categoryId: category, kind, mode, limit: per, search, offset })
    const visible = items.filter((m) => !(hideAdult && m.isAdult))
    // 有关键词时 offset 无效（服务端忽略），只能取到第一页。
    const canPage = !search
    return { items: visible, hasNext: canPage && visible.length >= per }
  }
  const bgmById = async (id, mode) => bgm.byId(Number(id), mode)
  const bgmBrowse = async ({ mode, limit, sort = 'rank', category, year, offset = 0 }) =>
    bgm.browse({ categoryId: category, mode, limit: Math.min(limit, 100), sort, year, offset })

  return {
    supports: (provider, mode) => provider === 'anilist' || provider === 'mal' || (provider === 'mangabaka' && mode !== 'anime') || provider === 'bangumi',
    list: async ({ provider, ...o }) => {
      if (provider === 'mal') return (await malList(o)).items
      if (provider === 'mangabaka') return (await mbList(o)).items
      if (provider === 'bangumi') return (await bgmList(o)).items
      return []
    },
    // 分页版：返回 { items, hasNext }，供搜索页「加载更多」用。
    listPage: async ({ provider, ...o }) => {
      if (provider === 'mal') return malList(o)
      if (provider === 'mangabaka') return mbList(o)
      if (provider === 'bangumi') return bgmList(o)
      return { items: [], hasNext: false }
    },
    byId: ({ provider, id, mode }) => (provider === 'mal' ? malById(id, mode) : provider === 'mangabaka' ? mbById(id, mode) : provider === 'bangumi' ? bgmById(id, mode) : Promise.resolve(null)),
    browse: ({ provider, ...o }) => (provider === 'bangumi' ? bgmBrowse(o) : Promise.resolve([])),
    categories: ({ provider, mode = 'anime' }) => (provider === 'bangumi' ? categoriesFor(mode) : []),
    episodes: ({ provider, subjectId }) => (provider === 'bangumi' ? bgm.episodes(Number(subjectId)) : Promise.resolve([])),
    collections: ({ provider, ...o }) => (provider === 'bangumi' ? bgm.collections(o) : Promise.resolve(null)),
    // Bangumi 收藏盒的读写与查询（追踪层用）
    bgmSave: ({ provider, ...o }) => (provider === 'bangumi' ? bgm.saveCollection(o) : Promise.reject(new Error('not bangumi'))),
    bgmPatch: ({ provider, ...o }) => (provider === 'bangumi' ? bgm.patchCollection(o) : Promise.reject(new Error('not bangumi'))),
    bgmCollectionFor: ({ provider, subjectId }) => (provider === 'bangumi' ? bgm.collectionFor(subjectId) : Promise.resolve(null)),
    bgmEpisodesFor: ({ provider, subjectId }) => (provider === 'bangumi' ? bgm.episodesFor(subjectId) : Promise.resolve([])),
    bgmSaveEpisodes: ({ provider, ...o }) => (provider === 'bangumi' ? bgm.saveEpisodes(o) : Promise.reject(new Error('not bangumi'))),
    // Bangumi 站内评论（吐槽）：网页端解析（可分页）
    bgmComments: ({ provider, subjectId, limit = 20, page = 1 }) => (provider === 'bangumi' ? bgm.comments(subjectId, limit, page).then((r) => r.items) : Promise.resolve([])),
    // 同上，但带 hasNext（渲染层「加载更多」要靠它判断还有没有下一页）
    bgmCommentsPage: ({ provider, subjectId, limit = 20, page = 1 }) => (provider === 'bangumi' ? bgm.comments(subjectId, limit, page) : Promise.resolve({ items: [], hasNext: false })),
    // Bangumi 详情页全量：条目 + 角色（含声优）+ 制作人员 + 关联条目 + 章节 + 评论
    bgmDetail: ({ provider, subjectId, mode = 'anime', commentLimit = 20 }) =>
      (provider === 'bangumi' ? bgm.detail(Number(subjectId), mode, { commentLimit }) : Promise.resolve(null)),
    // Bangumi 日程（周视图）与最近更新
    bgmSchedule: ({ provider, ...o }) => (provider === 'bangumi' ? bgm.schedule(o) : Promise.resolve([])),
    bgmRecent: ({ provider }) => (provider === 'bangumi' ? bgm.recent() : Promise.resolve([])),
    me: ({ provider }) => (provider === 'bangumi' ? bgm.me() : Promise.resolve(null)),
  }
}

module.exports = { createMetadata, bestMatch, profileOf, fromMal, fromMangaBaka, MAL_CLIENT_ID }
