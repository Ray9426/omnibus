'use strict'
// 目录适配层：把 Bangumi / AniList / MAL 三家元数据统一成同一种卡片与详情结构，给发现页、搜索页、详情页用。
// 默认 Bangumi（中文标题、简介、角色、制作、章节、短评最全）；AniList / MAL 作为可切换的备选。
const { createBangumiCatalog } = require('./bangumi')
const { modeFilter } = require('../anilist')

const DAY = 24 * 3600 * 1000

const FORMAT_CN = {
  TV: 'TV', TV_SHORT: '短片', MOVIE: '剧场版', SPECIAL: '特别篇', OVA: 'OVA', ONA: '网络动画', MUSIC: '音乐', MANGA: '漫画', NOVEL: '轻小说', ONE_SHOT: '短篇',
  tv: 'TV', movie: '剧场版', ova: 'OVA', ona: '网络动画', special: '特别篇', music: '音乐', manga: '漫画', novel: '轻小说', light_novel: '轻小说', one_shot: '短篇', manhwa: '韩漫', manhua: '国漫',
}
const STATUS_CN = { FINISHED: '完结', RELEASING: '连载中', NOT_YET_RELEASED: '未播出', HIATUS: '休载', CANCELLED: '已取消' }
const RELATION_CN = { SEQUEL: '续集', PREQUEL: '前传', SIDE_STORY: '外传', SPIN_OFF: '衍生', ALTERNATIVE: '不同版本', PARENT: '本篇', SUMMARY: '总集篇', CHARACTER: '客串', ADAPTATION: '改编', SOURCE: '原作', COMPILATION: '总集篇', CONTAINS: '收录', OTHER: '其他' }
const ROLE_CN = { MAIN: '主角', SUPPORTING: '配角', BACKGROUND: '背景' }
const WEEK_CN = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

const genLabel = (id, label) => ({ id, label })

const ANILIST_GENRES = [
  ['Action', '动作'], ['Adventure', '冒险'], ['Comedy', '搞笑'], ['Drama', '剧情'], ['Fantasy', '奇幻'], ['Horror', '恐怖'], ['Mahou Shoujo', '魔法少女'],
  ['Mecha', '机战'], ['Music', '音乐'], ['Mystery', '悬疑'], ['Psychological', '心理'], ['Romance', '恋爱'], ['Sci-Fi', '科幻'], ['Slice of Life', '日常'],
  ['Sports', '运动'], ['Supernatural', '超自然'], ['Thriller', '惊悚'],
]
const ANILIST_TAGS = [
  ['Isekai', '异世界'], ['Reincarnation', '转生'], ['School', '校园'], ['Magic', '魔法'], ['Demons', '恶魔'], ['Military', '军事'], ['Historical', '历史'],
  ['Samurai', '武士'], ['Idol', '偶像'], ['Band', '乐队'], ['Vampire', '吸血鬼'], ['Survival', '生存'], ['Detective', '推理'], ['Iyashikei', '治愈'],
  ['Post-Apocalyptic', '末世'], ['Robots', '机器人'], ['Cyberpunk', '赛博朋克'],
]

const FACETS = {
  bangumi: {
    anime: {
      categories: ['热血', '恋爱', '奇幻', '科幻', '悬疑', '日常', '校园', '机战', '治愈', '搞笑', '运动', '音乐'].map((x) => genLabel(x, x)),
      tags: ['冒险', '战斗', '异世界', '穿越', '原创', '漫画改', '小说改', '游戏改', '偶像', '历史', '职场', '美食', '百合', '致郁', '推理'].map((x) => genLabel(x, x)),
    },
    manga: {
      categories: ['少年', '青年', '少女', '恋爱', '奇幻', '冒险', '热血', '战斗', '悬疑', '推理', '恐怖', '治愈'].map((x) => genLabel(x, x)),
      tags: ['日常', '搞笑', '校园', '运动', '音乐', '美食', '历史', '职场', '异世界', '百合'].map((x) => genLabel(x, x)),
    },
    novel: {
      categories: ['轻小说', '奇幻', '恋爱', '校园', '冒险', '战斗', '悬疑', '治愈', '日常', '搞笑', '科幻', '异世界'].map((x) => genLabel(x, x)),
      tags: ['穿越', '转生', '后宫', '历史', '推理', '致郁', '龙傲天', '妹妹'].map((x) => genLabel(x, x)),
    },
  },
  anilist: {
    anime: { categories: ANILIST_GENRES.map(([id, label]) => genLabel(id, label)), tags: ANILIST_TAGS.map(([id, label]) => genLabel(id, label)) },
    manga: { categories: ANILIST_GENRES.filter(([id]) => !['Music', 'Sports', 'Mahou Shoujo', 'Mecha'].includes(id)).map(([id, label]) => genLabel(id, label)), tags: ANILIST_TAGS.filter(([id]) => !['Band', 'Idol'].includes(id)).map(([id, label]) => genLabel(id, label)) },
    novel: { categories: ANILIST_GENRES.filter(([id]) => ['Drama', 'Fantasy', 'Romance', 'Adventure', 'Comedy', 'Mystery', 'Sci-Fi', 'Slice of Life', 'Supernatural', 'Psychological'].includes(id)).map(([id, label]) => genLabel(id, label)), tags: ANILIST_TAGS.filter(([id]) => !['Band', 'Idol', 'Robots', 'Cyberpunk'].includes(id)).map(([id, label]) => genLabel(id, label)) },
  },
  mal: {
    anime: { categories: [], tags: [] },
    manga: { categories: [], tags: [] },
    novel: { categories: [], tags: [] },
  },
}

const PROVIDERS = [
  { id: 'bangumi', name: 'Bangumi', desc: '中文标题与简介最全；角色、制作、章节、短评都有', modes: ['anime', 'manga', 'novel'], caps: { facets: true, schedule: true, comments: true, fullDetail: true } },
  { id: 'anilist', name: 'AniList', desc: '英文圈大站；动画 / 漫画 / 轻小说都有，排版偏英文名', modes: ['anime', 'manga', 'novel'], caps: { facets: true, schedule: true, comments: false, fullDetail: true } },
  { id: 'mal', name: 'MyAnimeList', desc: '老牌站点；只有基础资料，不支持分类 / 标签 / 新番表 / 短评', modes: ['anime', 'manga', 'novel'], caps: { facets: false, schedule: false, comments: false, fullDetail: false } },
]

const text = (s) => (typeof s === 'string' ? s.trim() : '')
const cleanSummary = (s) =>
  String(s || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/~!.*?!~/gs, '（剧透已隐藏）')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

function alCard(m, mode) {
  const t = m.title || {}
  const title = t.userPreferred || t.romaji || t.english || t.native || `#${m.id}`
  const alt = [t.native, t.english, t.romaji].find((x) => x && x !== title) || ''
  return {
    provider: 'anilist',
    id: m.id,
    mode,
    title,
    titleAlt: alt,
    cover: m.coverImage?.extraLarge || m.coverImage?.large || '',
    score: m.averageScore ? Math.round(m.averageScore) / 10 : null,
    rank: null,
    year: m.seasonYear || m.startDate?.year || null,
    total: mode === 'anime' ? m.episodes || null : m.chapters || m.volumes || null,
    badge: FORMAT_CN[m.format] || m.format || '',
  }
}

function malCard(m, mode) {
  const t = m.title || {}
  const title = t.romaji || t.english || t.native || `#${m.meta?.id}`
  const alt = [t.native, t.english].find((x) => x && x !== title) || ''
  return {
    provider: 'mal',
    id: m.meta?.id ?? m.id,
    mode,
    title,
    titleAlt: alt,
    cover: m.coverImage?.large || m.coverImage?.extraLarge || '',
    score: m.averageScore ? Math.round(m.averageScore) / 10 : null,
    rank: null,
    year: m.seasonYear || m.startDate?.year || null,
    total: mode === 'anime' ? m.episodes || null : m.chapters || null,
    badge: FORMAT_CN[m.format] || m.format || '',
  }
}

// 某一天的本地 00:00（周一为一周开始）
function weekStart(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const dow = (d.getDay() + 6) % 7 // 周一=0
  d.setDate(d.getDate() - dow)
  return d
}

function createCatalog({ fetchImpl = globalThis.fetch, cache, al, metadata, getHideAdult = () => true }) {
  const bangumi = createBangumiCatalog({ fetchImpl, cache })
  const adult = () => (getHideAdult() ? { isAdult: false } : {})

  function assertProvider(provider) {
    const id = provider || 'bangumi'
    if (!['bangumi', 'anilist', 'mal'].includes(id)) {
      const e = new Error('没有这个数据源：' + id)
      e.code = 'BAD'
      throw e
    }
    return id
  }

  // ---- 发现页 ----
  async function discover({ provider = 'bangumi', mode = 'anime', tab = 'hot', topic = '', page = 0 } = {}) {
    const id = assertProvider(provider)
    const p = Math.max(0, Number(page) || 0)
    if (id === 'bangumi') {
      return bangumi.discover({ mode, tab, topic, page: p })
    }
    if (id === 'anilist') {
      const perPage = 24
      const want = tab === 'category' ? { genre_in: [topic] } : tab === 'tag' ? { tag_in: [topic] } : {}
      if ((tab === 'category' || tab === 'tag') && !topic) return { items: [], hasMore: false, total: 0 }
      const sort = tab === 'rank' ? 'SCORE_DESC' : 'TRENDING_DESC'
      const r = await al.browse({ ...modeFilter(mode), ...adult(), ...want, sort, page: p + 1, perPage })
      return { items: r.items.map((m) => alCard(m, mode)), hasMore: !!r.hasNext, total: r.items.length }
    }
    // MAL
    if (tab === 'category' || tab === 'tag') {
      return { items: [], hasMore: false, total: 0, note: 'MAL 不支持按分类或标签筛选，切到 Bangumi 或 AniList 可用。' }
    }
    if (tab === 'rank') {
      const list = await metadata.list({ provider: 'mal', mode, kind: 'POPULAR', limit: 24 })
      return { items: list.map((m) => malCard(m, mode)), hasMore: false, total: list.length }
    }
    if (tab === 'schedule') return { days: [], note: 'MAL 没有新番时间表，切到 Bangumi 或 AniList 可用。' }
    const list = await metadata.list({ provider: 'mal', mode, kind: 'TRENDING', limit: 24 })
    return { items: list.map((m) => malCard(m, mode)), hasMore: false, total: list.length }
  }

  // ---- 新番时间表（周一到周日） ----
  async function schedule({ provider = 'bangumi', mode = 'anime' } = {}) {
    const id = assertProvider(provider)
    const today = new Date()
    const todayWeekday = ((today.getDay() + 6) % 7) + 1 // 周一=1 … 周日=7
    if (id === 'bangumi') {
      const days = await bangumi.calendar()
      return { days, today: todayWeekday }
    }
    if (id === 'anilist') {
      const start = weekStart(today)
      const from = Math.floor(start.getTime() / 1000)
      const to = from + 7 * 24 * 3600
      const rows = await al.schedule(from, to)
      const buckets = new Map()
      for (const r of rows) {
        if (!r?.media || (getHideAdult() && r.media.isAdult)) continue
        const d = new Date(r.airingAt * 1000)
        const wk = ((d.getDay() + 6) % 7) + 1
        if (!buckets.has(wk)) buckets.set(wk, [])
        buckets.get(wk).push({ at: r.airingAt, episode: r.episode, card: alCard(r.media, 'anime') })
      }
      const days = []
      for (let wk = 1; wk <= 7; wk++) {
        const list = (buckets.get(wk) || []).sort((a, b) => a.at - b.at)
        // 同一部作品一天只留一条
        const seen = new Set()
        const items = []
        for (const x of list) {
          if (seen.has(x.card.id)) continue
          seen.add(x.card.id)
          const hhmm = new Date(x.at * 1000).toTimeString().slice(0, 5)
          items.push({ ...x.card, episode: x.episode, time: hhmm })
        }
        days.push({ weekday: wk, label: WEEK_CN[wk], items })
      }
      return { days, today: todayWeekday }
    }
    return { days: [], today: todayWeekday, note: 'MAL 没有新番时间表，切到 Bangumi 或 AniList 可用。' }
  }

  // ---- 搜索 ----
  async function search({ provider = 'bangumi', mode = 'anime', query = '', page = 0 } = {}) {
    const id = assertProvider(provider)
    const q = String(query || '').trim()
    if (!q) return { items: [], hasMore: false, total: 0 }
    const p = Math.max(0, Number(page) || 0)
    if (id === 'bangumi') return bangumi.search({ mode, keyword: q, page: p })
    if (id === 'anilist') {
      const r = await al.browse({ ...modeFilter(mode), ...adult(), search: q, sort: 'SEARCH_MATCH', perPage: 24, page: p + 1 })
      return { items: r.items.map((m) => alCard(m, mode)), hasMore: !!r.hasNext, total: r.items.length }
    }
    const list = await metadata.list({ provider: 'mal', mode, limit: 24, search: q, kind: 'POPULAR' })
    // metadata.list 的 MAL 分支按 popularity 搜索返回，顺序不一定按相关度；这里只取一页
    return { items: list.map((m) => malCard(m, mode)).filter((c) => c.id != null), hasMore: false, total: list.length }
  }

  // ---- 详情 ----
  async function detail({ provider = 'bangumi', mode = 'anime', id } = {}) {
    const pid = assertProvider(provider)
    if (id == null || id === '') {
      const e = new Error('缺少条目编号')
      e.code = 'BAD'
      throw e
    }
    if (pid === 'bangumi') return bangumi.detail({ id, mode })
    if (pid === 'anilist') {
      const m = await al.details(Number(id))
      if (!m) {
        const e = new Error('没有找到这个条目')
        e.code = 'NOT_FOUND'
        throw e
      }
      const t = m.title || {}
      const title = t.userPreferred || t.romaji || t.english || t.native || `#${m.id}`
      const titleAlt = [...new Set([t.native, t.english, t.romaji, ...(m.synonyms || [])].filter((x) => x && x !== title))].slice(0, 6)
      const genres = m.genres || []
      const tags = [...genres.map((g) => ({ name: g, count: 0 })), ...(m.tags || []).filter((x) => !x.isMediaSpoiler).slice(0, 12).map((x) => ({ name: x.name, count: x.rank || 0 }))]
      const info = []
      const push = (label, value) => value != null && value !== '' && info.push({ label, value: String(value) })
      push('集数', m.episodes)
      push('话数', m.chapters)
      push('卷数', m.volumes)
      push('时长', m.duration ? `${m.duration} 分钟` : '')
      push('状态', STATUS_CN[m.status] || m.status)
      push('放送季度', m.season && m.seasonYear ? `${m.seasonYear} ${m.season}` : m.seasonYear || '')
      push('制作公司', (m.studios?.nodes || []).map((s) => s.name).join(' / '))
      push('国家/地区', m.countryOfOrigin)
      push('别名', titleAlt.slice(0, 5).join(' / '))
      const characters = (m.characters?.edges || []).map((e) => ({
        name: e.node?.name?.userPreferred || '',
        relation: ROLE_CN[e.role] || e.role || '',
        image: e.node?.image?.large || '',
        actors: [],
      }))
      const staff = (m.studios?.nodes || []).map((s) => ({ name: s.name, relation: '动画制作', image: '' }))
      const relations = (m.relations?.edges || []).map((e) => ({
        provider: 'anilist',
        id: e.node?.id,
        type: e.node?.type === 'ANIME' ? 2 : 1,
        title: e.node?.title?.userPreferred || `#${e.node?.id}`,
        titleAlt: '',
        cover: e.node?.coverImage?.large || '',
        relation: RELATION_CN[e.relationType] || e.relationType || '',
        mode: e.node?.type === 'ANIME' ? 'anime' : e.node?.format === 'NOVEL' ? 'novel' : 'manga',
      }))
      return {
        provider: 'anilist', id: m.id, mode: m.type === 'ANIME' ? 'anime' : String(m.format) === 'NOVEL' ? 'novel' : 'manga',
        title, titleAlt, cover: m.coverImage?.extraLarge || m.coverImage?.large || '', banner: m.bannerImage || '',
        score: m.averageScore ? Math.round(m.averageScore) / 10 : null, scoreCount: 0, rank: null,
        total: m.episodes || m.chapters || null, date: m.startDate?.year ? String(m.startDate.year) : '',
        platform: FORMAT_CN[m.format] || m.format || '', tags: tags.slice(0, 20), summary: cleanSummary(m.description),
        genres, isAdult: !!m.isAdult, statusRaw: String(m.status || ''),
        info, characters, characterTotal: characters.length, staff, staffTotal: staff.length, relations,
        episodes: [], episodeTotal: 0, comments: null, hasSchedule: false,
        note: 'AniList 不提供章节表和站内短评；这些内容在 Bangumi 数据源里有。',
        sourceUrl: m.siteUrl || `https://anilist.co/${m.type === 'ANIME' ? 'anime' : 'manga'}/${m.id}`,
      }
    }
    // MAL：只有基础信息
    const m = await metadata.byId({ provider: 'mal', id, mode })
    if (!m) {
      const e = new Error('没有找到这个条目')
      e.code = 'NOT_FOUND'
      throw e
    }
    const c = malCard(m, mode)
    const info = []
    const push = (label, value) => value != null && value !== '' && info.push({ label, value: String(value) })
    push('类型', FORMAT_CN[String(m.format || '').toLowerCase()] || m.format)
    push('状态', STATUS_CN[m.status] || m.status)
    push('年份', m.seasonYear || m.startDate?.year)
    push('集数', m.episodes)
    push('话数', m.chapters)
    push('别名', [...new Set((m.synonyms || []).filter((x) => x && x !== c.title))].slice(0, 4).join(' / '))
    return {
      provider: 'mal', id: c.id, mode, title: c.title, titleAlt: [...new Set([c.titleAlt, ...(m.synonyms || [])].filter((x) => x && x !== c.title))].slice(0, 4), cover: c.cover,
      score: c.score, scoreCount: 0, rank: null, total: c.total, date: c.year ? String(c.year) : '', platform: c.badge,
      tags: (m.genres || []).map((g) => ({ name: g, count: 0 })), summary: text(m.description),
      genres: m.genres || [], isAdult: !!m.isAdult, statusRaw: String(m.status || ''),
      info, characters: [], characterTotal: 0, staff: [], staffTotal: 0, relations: [], episodes: [], episodeTotal: 0, comments: null,
      limited: true,
      note: 'MAL 数据源只有基础资料（简介 / 评分 / 题材）；角色、制作、章节和短评请切到 Bangumi 或 AniList 查看。',
      sourceUrl: m.siteUrl || `https://myanimelist.net/${mode === 'anime' ? 'anime' : 'manga'}/${c.id}`,
    }
  }

  async function comments({ provider = 'bangumi', id, page = 1 } = {}) {
    if (provider !== 'bangumi') return { items: [], page: 1, hasMore: false, totalPages: 1, note: '当前数据源没有站内短评，切到 Bangumi 可看。' }
    return bangumi.comments({ id, page })
  }

  // ---- 季度归档（按年 + 季度浏览当季作品，仅 AniList 支持）----
  async function archive({ provider = 'anilist', mode = 'anime', year, season = 'WINTER', page = 0 } = {}) {
    const id = assertProvider(provider)
    if (id !== 'anilist') return { items: [], hasMore: false, total: 0, note: '季度归档目前由 AniList 提供，请在设置里把数据源切到 AniList。' }
    const y = Math.max(1970, Math.min(2100, Number(year) || new Date().getFullYear()))
    const s = ['WINTER', 'SPRING', 'SUMMER', 'FALL'].includes(String(season)) ? String(season) : 'WINTER'
    const p = Math.max(0, Number(page) || 0)
    const r = await al.browse({ ...modeFilter(mode), ...adult(), season: s, seasonYear: y, sort: 'POPULARITY_DESC', page: p + 1, perPage: 24 })
    return { items: r.items.map((m) => alCard(m, mode)), hasMore: !!r.hasNext, total: r.items.length, year: y, season: s }
  }

  return {
    providers: () => PROVIDERS,
    facets: ({ provider = 'bangumi', mode = 'anime' } = {}) => {
      const f = FACETS[provider]?.[mode] || { categories: [], tags: [] }
      return { categories: f.categories, tags: f.tags }
    },
    discover,
    archive,
    schedule,
    search,
    detail,
    comments,
  }
}

module.exports = { createCatalog, FACETS, PROVIDERS, alCard, malCard, cleanSummary, weekStart }