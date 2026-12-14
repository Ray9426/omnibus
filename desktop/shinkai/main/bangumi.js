'use strict'
// Bangumi (bgm.tv) v0 API client — 第四个元数据源。
//
// 为什么是 Bangumi：AniList 官方 GraphQL 没有中文字段（MediaTitle 只有 romaji/english/native/userPreferred），
// 中文化得靠社区表 + synonyms；而 Bangumi 是中文社区，中文名（name_cn）、中文简介（summary）、中文标签
// 都是原生字段 —— 覆盖率实测 97%。
//
// 分类体系按 Bangumi 自己的来，不套 AniList 的：
//   type=1 书籍 → cat 1001 漫画 / 1002 小说 / 1003 画集
//   type=2 动画 → cat 1 TV / 2 OVA / 3 剧场版 / 5 WEB
//   type=6 三次元 → cat 6002 电影 / 6004 综艺 …
// 过滤用 filter.meta_tags（值是中文，如「漫画」「小说」「TV」「剧场版」），已实测有效。
//
// UA 必须按官方要求带「开发者 ID + 应用名 + 版本号 + 项目地址」，否则可能被拒。
const BGM_API = 'https://api.bgm.tv/v0'
const BGM_WEB = 'https://bgm.tv'
const APP_UA = 'Ray9426/Omnibus/0.1.2 (https://github.com/Ray9426/omnibus)'
const MIN = 60 * 1000

// Bangumi tag → AniList genre。与渲染层 zh-data.js 的 BGM_GENRE 同源（由 gen_zh_data.py 生成）。
const BGM_GENRE = {
  '动作': 'Action', '战斗': 'Action', '剑': 'Action', '武术': 'Action', '枪械': 'Action', '格斗': 'Action',
  '冒险': 'Adventure', '异世界': 'Adventure', '穿越': 'Adventure', '旅行': 'Adventure', '生存': 'Adventure', '探索': 'Adventure',
  '喜剧': 'Comedy', '搞笑': 'Comedy', '吐槽': 'Comedy',
  '日常': 'Slice of Life', '校园': 'Slice of Life', '职场': 'Slice of Life', '家庭': 'Slice of Life', '群像': 'Slice of Life',
  '剧情': 'Drama', '催泪': 'Drama', '成长': 'Drama', '青春': 'Drama', '热血': 'Drama', '励志': 'Drama',
  '后宫': 'Ecchi', '擦边': 'Ecchi', '萌': 'Ecchi',
  '奇幻': 'Fantasy', '魔法': 'Fantasy', '神魔': 'Fantasy', '龙': 'Fantasy', '精灵': 'Fantasy',
  '恐怖': 'Horror', '惊悚': 'Horror', '血腥': 'Horror', '丧尸': 'Horror', '恶魔': 'Horror',
  '魔法少女': 'Mahou Shoujo', '百合': 'Mahou Shoujo', '少女': 'Mahou Shoujo',
  '机甲': 'Mecha', '机器人': 'Mecha', '高达': 'Mecha',
  '音乐': 'Music', '乐队': 'Music', '偶像': 'Music', '歌姬': 'Music', '音乐剧': 'Music',
  '推理': 'Mystery', '悬疑': 'Mystery', '侦探': 'Mystery', '解谜': 'Mystery',
  '心理': 'Psychological', '精神': 'Psychological', '犯罪': 'Psychological',
  '恋爱': 'Romance', '爱情': 'Romance', '言情': 'Romance', '纯爱': 'Romance',
  '科幻': 'Sci-Fi', '未来': 'Sci-Fi', '太空': 'Sci-Fi', '赛博朋克': 'Sci-Fi',
  '运动': 'Sports', '体育': 'Sports', '球赛': 'Sports', '赛车': 'Sports',
  '超自然': 'Supernatural', '灵异': 'Supernatural', '幽灵': 'Supernatural', '吸血鬼': 'Supernatural', '死神': 'Supernatural',
  '谍战': 'Thriller', '追凶': 'Thriller',
}

// ---- 分类表：按 Bangumi 自己的内容划分 ------------------------------------------------------------------
// 每项 = 一个「平台内的分类」。mode 是 app 侧的粗分类（anime/manga/novel），用于决定走哪个界面。
const TYPE_ANIME = 2, TYPE_BOOK = 1, TYPE_REAL = 6

// Bangumi 分类 → app mode
const CATEGORIES = [
  // 动画
  { id: 'anime-tv',     mode: 'anime', type: TYPE_ANIME, cat: 1,    label: 'TV 动画',   meta: 'TV' },
  { id: 'anime-ova',    mode: 'anime', type: TYPE_ANIME, cat: 2,    label: 'OVA',       meta: 'OVA' },
  { id: 'anime-movie',  mode: 'anime', type: TYPE_ANIME, cat: 3,    label: '剧场版',    meta: '剧场版' },
  { id: 'anime-web',    mode: 'anime', type: TYPE_ANIME, cat: 5,    label: '网络动画',  meta: 'WEB' },
  // 书籍
  { id: 'book-manga',   mode: 'manga', type: TYPE_BOOK,  cat: 1001, label: '漫画',      meta: '漫画' },
  { id: 'book-novel',   mode: 'novel', type: TYPE_BOOK,  cat: 1002, label: '小说',      meta: '小说' },
  // 轻小说在 Bangumi 里是「小说」+ 「轻小说」标签的交集：只用其中一个都会跟「小说」分类完全重合
  // （实测 meta_tags=小说 → 10327 条，tag=轻小说 → 15816 条，两者叠加 → 1095 条真正的轻小说）。
  { id: 'book-light',   mode: 'novel', type: TYPE_BOOK,  cat: 1002, meta: '小说', tag: '轻小说', label: '轻小说' },
  { id: 'book-art',     mode: 'manga', type: TYPE_BOOK,  cat: 1003, label: '画集',      meta: '画集' },
  // 三次元
  { id: 'real-movie',   mode: 'anime', type: TYPE_REAL,  cat: 6002, label: '电影',      meta: '电影' },
  { id: 'real-tv',      mode: 'anime', type: TYPE_REAL,  cat: 6001, label: '电视剧',    meta: '电视剧' },
  { id: 'real-show',    mode: 'anime', type: TYPE_REAL,  cat: 6004, label: '综艺',      meta: '综艺' },
]

const byId = (id) => CATEGORIES.find((c) => c.id === id) || null
const categoriesFor = (mode) => CATEGORIES.filter((c) => c.mode === mode)

// Bangumi cat 枚举 → AniList format（显示层用）
const CAT_FORMAT = {
  1: 'TV', 2: 'OVA', 3: 'MOVIE', 5: 'ONA',
  1001: 'MANGA', 1002: 'NOVEL', 1003: 'ONE_SHOT',
  6001: 'TV', 6002: 'MOVIE', 6003: 'SPECIAL', 6004: 'TV',
}
// 书籍按 platform 再细分：小说里混着轻小说
const BOOK_FORMAT = { 漫画: 'MANGA', 小说: 'NOVEL', 轻小说: 'NOVEL', 画集: 'ONE_SHOT', 衍生小说: 'NOVEL' }
// meta_tags / platform → AniList status
const STATUS_BY_META = { 已完结: 'FINISHED', 连载中: 'RELEASING', 暂停更新: 'HIATUS', 未开始: 'NOT_YET_RELEASED' }

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const uniq = (a) => [...new Set(a.filter(Boolean))]
const mediaOf = (provider, mode, id) => `meta-${provider}-${id}`

// ---- 条目 → app 统一的 AniList 形状 ---------------------------------------------------------------------
// 卡片、详情页、Hero 全部吃这个形状，所以 Bangumi 的条目能像 AniList 条目一样显示。
function fromBangumi(s, mode, categoryId) {
  const cat = categoryId ? byId(categoryId) : null
  const platform = text(s.platform)
  const meta = s.meta_tags || []
  const nameCn = text(s.name_cn)
  const name = text(s.name)
  // 中文名优先；Bangumi 的 name_cn 有 97% 覆盖，name 是原语言名（也可作别名）
  const title = nameCn || name || `#${s.id}`
  const names = uniq([name, nameCn].filter(Boolean))
  const tags = (s.tags || []).map((t) => t.name).filter(Boolean)

  let format = cat ? CAT_FORMAT[cat.cat] : null
  if (s.type === TYPE_BOOK) format = BOOK_FORMAT[platform] || format || 'MANGA'
  if (!format && s.type === TYPE_ANIME) format = 'TV'

  // 状态：Bangumi 没有 status 字段。三条线索依次用：
  //   1) meta_tags 里的「已完结」/「暂停更新」标记（书籍类最准）
  //   2) eps < total_episodes —— 实际集数少于总集数，说明还在播
  //      （葬送的芙莉莲 eps=28 / total=36 → 连载中；命运石之门 eps=26 / total=26 → 完结）
  //   3) 开始日期在最近一年内 → 视作在播
  let status = null
  for (const m of meta) if (STATUS_BY_META[m]) { status = STATUS_BY_META[m]; break }
  if (!status) {
    const eps = s.eps || 0, total = s.total_episodes || 0
    if (eps && total && eps < total) status = 'RELEASING'
    else if (s.type === TYPE_BOOK) status = (eps || s.volumes) ? 'FINISHED' : 'NOT_YET_RELEASED'
    else if (s.date) status = (Date.now() - Date.parse(s.date) < 400 * 86400_000) ? 'RELEASING' : 'FINISHED'
  }

  const year = Number(String(s.date || '').slice(0, 4)) || null
  const eps = s.total_episodes || s.eps || 0
  const isBook = s.type === TYPE_BOOK

  return {
    id: mediaOf('bangumi', mode, s.id),
    isMeta: true,
    meta: { provider: 'bangumi', id: s.id, mode, names, country: null, tags, category: categoryId || null },
    type: mode === 'anime' ? 'ANIME' : 'MANGA',
    format: format || (mode === 'anime' ? 'TV' : 'MANGA'),
    status: status || null,
    siteUrl: `${BGM_WEB}/subject/${s.id}`,
    title: { romaji: title, english: title, native: name || title, userPreferred: title },
    // Bangumi 的中文名放进 synonyms，zhTitleOf 能取到；原名也在里面
    synonyms: names.filter((n) => n !== title),
    // 封面用 medium（800px）：Bangumi 的 large 是无压缩原图（实测 1.1 MB/张），
    // 首页一次 24 张会把这台机器的带宽吃满。extraLarge 仍给 large（原图）。
    coverImage: { large: s.images?.medium || s.images?.common || s.images?.large || '', extraLarge: s.images?.large || s.images?.medium || '' },
    bannerImage: null,
    description: text(s.summary) || '',
    // genres 走 AniList 的 18 个官方 genre（显示层翻中文、筛选器也能用）；
    // 映射不上的 Bangumi tag 留在 tags 里当补充信息。
    genres: uniq(tags.map((t) => BGM_GENRE[t]).filter(Boolean)),
    tags: tags.map((t) => ({ name: t, rank: 0 })),
    averageScore: s.rating?.score ? Math.round(s.rating.score * 10) : null,
    popularity: s.collection?.collect || 0,
    seasonYear: year, startDate: year ? { year } : null,
    isAdult: !!s.nsfw,
    episodes: !isBook && eps ? eps : null,
    chapters: isBook ? (eps || null) : null,
    volumes: s.volumes || null,
    studios: { nodes: [] }, characters: { edges: [] }, relations: { edges: [] }, recommendations: { nodes: [] },
  }
}

// ---- 客户端 ------------------------------------------------------------------------------------------------
function createBangumi({ fetchImpl = globalThis.fetch, cache, getToken = () => '' }) {
  const headers = () => ({ accept: 'application/json', 'User-Agent': APP_UA, ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) })

  const getJson = async (url) => {
    const key = 'bgm:' + url
    const hit = cache?.get(key)
    if (hit) return hit
    const r = await fetchImpl(url, { headers: headers() })
    if (!r.ok) { const e = new Error(`bangumi.tv answered ${r.status}`); e.code = 'HTTP'; throw e }
    const j = await r.json()
    cache?.set(key, j, 15 * MIN)
    return j
  }
  // 搜索是 POST，规范要求 sort 放 body
  const postSearch = async (body, limit, offset = 0) => {
    const url = `${BGM_API}/search/subjects?limit=${limit}&offset=${offset}`
    const key = 'bgm:' + url + JSON.stringify(body)
    const hit = cache?.get(key)
    if (hit) return hit
    const r = await fetchImpl(url, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) { const e = new Error(`bangumi.tv answered ${r.status}`); e.code = 'HTTP'; throw e }
    const j = await r.json()
    cache?.set(key, j, 15 * MIN)
    return j
  }

  // 分类 + 排序 + 关键词 → 搜索。sort 必须在 body 里（放 query 会静默退回默认序）。
  //   kind: TRENDING → heat（收藏人数，最接近「热门」）；POPULAR → 同 heat；RECENT → 按 air_date 窗口。
  const list = async ({ categoryId, kind = 'POPULAR', mode = 'anime', limit = 20, search, offset = 0 }) => {
    const cat = byId(categoryId) || categoriesFor(mode)[0]
    if (!cat) return []
    const filter = { type: [cat.type] }
    if (cat.meta) filter.meta_tags = [cat.meta]
    if (cat.tag) filter.tag = [cat.tag]
    if (kind === 'RECENT') {
      const since = new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10)
      filter.air_date = [`>=${since}`]
    }
    const body = { keyword: search || '', sort: 'heat', filter }
    const j = await postSearch(body, Math.min(limit, 20), offset)
    return (j.data || []).map((s) => fromBangumi(s, mode, categoryId))
  }

  // 浏览端点：分类浏览（可拿到 100 条 / 页），比搜索更适合「按分类看全部」。
  const browse = async ({ categoryId, mode = 'anime', limit = 20, sort = 'rank', year, offset = 0 }) => {
    const cat = byId(categoryId) || categoriesFor(mode)[0]
    if (!cat) return []
    const q = new URLSearchParams({ type: String(cat.type), sort, limit: String(Math.min(limit, 100)), offset: String(offset) })
    if (cat.cat) q.set('cat', String(cat.cat))
    if (year) q.set('year', String(year))
    const j = await getJson(`${BGM_API}/subjects?${q}`)
    return (j.data || []).map((s) => fromBangumi(s, mode, categoryId))
  }

  const byIdRaw = async (id, mode = 'anime') => {
    const s = await getJson(`${BGM_API}/subjects/${id}`)
    if (!s || !s.id) return null
    // 详情接口不返回 platform 分类推断所需的全部字段，shape 里已有回退
    return fromBangumi(s, mode, null)
  }

  // 章节：Bangumi 的章节名是中文的
  const episodes = async (subjectId, limit = 100, offset = 0) => {
    const j = await getJson(`${BGM_API}/episodes?subject_id=${subjectId}&limit=${limit}&offset=${offset}`)
    return j.data || []
  }

  // 收藏列表：公开收藏不需要 token，带 token 可见私有收藏。
  // username 传 '-' 表示当前 token 对应的用户。
  const collections = async ({ username = '-', subjectType, collectionType, limit = 50, offset = 0 } = {}) => {
    const q = new URLSearchParams({ limit: String(Math.min(limit, 50)), offset: String(offset) })
    if (subjectType) q.set('subject_type', String(subjectType))
    if (collectionType) q.set('type', String(collectionType))
    const j = await getJson(`${BGM_API}/users/${username}/collections?${q}`)
    return j
  }

  const me = async () => getJson(`${BGM_API}/me`)

  // ---- 日文简介回落：Bangumi 有 20%（书籍）/ 3%（动画）的简介是日文原文 ----------------
  // 中文界面下显示日文正文比没有正文更糟 —— 用 AniList 的英文简介顶上。
  // Bangumi 与 AniList 没有官方 id 关联，只能靠原名匹配（实测命中率约 75%）。
  const KANA_RE = /[\u3040-\u30FF]/g
  const HAN_RE = /[\u3400-\u9FFF]/g
  const isJapanese = (txt) => {
    if (!txt) return false
    const kana = (txt.match(KANA_RE) || []).length
    const han = (txt.match(HAN_RE) || []).length
    if (!kana) return false
    if (!han) return true
    return kana >= 12 && kana > han
  }
  const nz = (txt) => String(txt || '').normalize('NFKC').toLowerCase().replace(/[^0-9a-z\u3400-\u9fff\u3040-\u30ff]+/g, '')

  // 按 Bangumi 原名在 AniList 里找同一部作品，取其英文简介。
  const anilistDescription = async (nativeName) => {
    if (!nativeName) return null
    try {
      const r = await fetchImpl('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          query: 'query ($s: String) { Page(perPage: 5) { media(search: $s) { id title { romaji native } synonyms } } }',
          variables: { s: nativeName },
        }),
      })
      const j = await r.json()
      const cands = j?.data?.Page?.media || []
      const want = nz(nativeName)
      for (const c of cands) {
        const names = [c.title?.romaji, c.title?.native, ...(c.synonyms || [])]
        if (names.some((x) => nz(x) === want)) {
          const d = await fetchImpl('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ query: 'query ($id: Int) { Media(id: $id) { description(asHtml: false) } }', variables: { id: c.id } }),
          })
          const dj = await d.json()
          const desc = dj?.data?.Media?.description
          return desc && !isJapanese(desc) ? desc : null
        }
      }
    } catch { /* AniList 不可达就用原文 */ }
    return null
  }

  // 详情：日文简介 → 回落 AniList 英文；再不行保留原文（显示层会过滤掉）
  const byIdWithDesc = async (id, mode) => {
    const m = await byIdRaw(id, mode)
    if (!m) return null
    if (isJapanese(m.description)) {
      const alt = await anilistDescription(m.title?.native)
      if (alt) m.description = alt
    }
    return m
  }

  return { list, browse, byId: byIdWithDesc, episodes, collections, me, categories: CATEGORIES, categoriesFor, isJapanese }
}

module.exports = { createBangumi, fromBangumi, CATEGORIES, categoriesFor, APP_UA }
