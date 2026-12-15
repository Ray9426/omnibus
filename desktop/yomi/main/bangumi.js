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
const season = require('./season')
const BGM_WEB = 'https://bgm.tv'
const APP_UA = 'Ray9426/Omnibus/0.1.6 (https://github.com/Ray9426/omnibus)'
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
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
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

// ---- 收藏（追踪）映射 ------------------------------------------------------------------
// Bangumi 的 CollectionType：1 想看 / 2 看过 / 3 在看 / 4 搁置 / 5 抛弃
// AniList 的 MediaListStatus：CURRENT / PLANNING / COMPLETED / PAUSED / DROPPED
const BGM_COLLECTION = { PLANNING: 1, COMPLETED: 2, CURRENT: 3, PAUSED: 4, DROPPED: 5 }
const COLLECTION_STATUS = { 1: 'PLANNING', 2: 'COMPLETED', 3: 'CURRENT', 4: 'PAUSED', 5: 'DROPPED' }
const BGM_TYPE = { anime: 2, manga: 1, novel: 1 }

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
  // 标签票数：Bangumi 给的是 count（该标签下有多少人打标），网页版显示的就是这个数字。
  // 之前写死 rank: 0，界面上每个标签都显示「0%」，那是错的。
  const tagCounts = (s.tags || []).map((x) => ({ name: x.name, count: x.count || 0 }))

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
    // 开播日还没到的，是「未开播」而不是「在播」——
    // Date.now() - 未来日期 是负数，原来那个 < 400 天判断会把下季待播的作品全标成 RELEASING。
    else if (s.date) {
      const diff = Date.now() - Date.parse(s.date)
      status = diff < 0 ? 'NOT_YET_RELEASED' : diff < 400 * 86400_000 ? 'RELEASING' : 'FINISHED'
    }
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
    // 标签带票数。AniList 的 rank 是百分比（0-100），Bangumi 是绝对人数；
    // 显示层按 provider 分支处理，AniList 仍显百分比，Bangumi 显「N 人标注」。
    tags: tagCounts.map((x) => ({ name: x.name, rank: 0, count: x.count })),
    averageScore: s.rating?.score ? Math.round(s.rating.score * 10) : null,
    popularity: s.collection?.collect || 0,
    seasonYear: year, startDate: year ? { year } : null,
    isAdult: !!s.nsfw,
    episodes: !isBook && eps ? eps : null,
    chapters: isBook ? (eps || null) : null,
    volumes: s.volumes || null,
    studios: { nodes: [] }, characters: { edges: [] }, relations: { edges: [] }, recommendations: { nodes: [] },
    // ---- Bangumi 独有的信息（详情页展示用）----
    // infobox：条目在该作品里写的全部字段（中文名/别名/话数/放送开始/导演/制作…）
    //   值的形态有三种：字符串、字符串数组、{v: 值} 数组（别名就是后者）
    bgm: {
      infobox: (s.infobox || []).map((i) => ({ key: i.key, values: infoboxValues(i.value) })),
      // 站内评分分布：1–10 分各多少人
      ratingCount: s.rating?.count || null,
      ratingTotal: s.rating?.total || 0,
      // 站内评分：Bangumi 的 score 是 0-10 的一位小数（8.1），网页版按这个显示
      ratingScore: s.rating?.score ?? null,
      // 站内排名（第几名）与总评价人数
      ratingRank: s.rating?.rank || null,
      // 收藏统计：想看/在看/看过/搁置/抛弃
      collection: s.collection || null,
      // 标签（带投票数）
      tagList: (s.tags || []).map((x) => ({ name: x.name, count: x.count || 0 })),
      // 条目类型的中文名
      typeLabel: TYPE_LABEL[s.type] || '',
      // 关联作品（书籍/续集/片头曲…）在 byId 时拿不到，用 relations 端点补
      relations: [],
    },
  }
}

// /calendar 的条目形状与 /v0/subjects 不同（没有 infobox/tags），单独转
function fromCalendarItem(it, mode) {
  if (!it || !it.id) return null
  const nameCn = text(it.name_cn)
  const name = text(it.name)
  const title = nameCn || name || `#${it.id}`
  return {
    id: mediaOf('bangumi', mode, it.id),
    isMeta: true,
    meta: { provider: 'bangumi', id: it.id, mode, names: [name, nameCn].filter(Boolean), tags: [], category: null },
    type: 'ANIME',
    format: 'TV',
    status: 'RELEASING',
    siteUrl: `${BGM_WEB}/subject/${it.id}`,
    title: { romaji: title, english: title, native: name || title, userPreferred: title },
    synonyms: names2(name, title),
    coverImage: { large: it.images?.medium || it.images?.common || it.images?.large || '', extraLarge: it.images?.large || '' },
    bannerImage: null,
    description: text(it.summary) || '',
    genres: [], tags: [],
    averageScore: it.rating?.score ? Math.round(it.rating.score * 10) : null,
    popularity: it.collection?.doing || 0,
    seasonYear: null, startDate: null, isAdult: false,
    episodes: null, chapters: null, volumes: null,
    studios: { nodes: [] }, characters: { edges: [] }, relations: { edges: [] }, recommendations: { nodes: [] },
    bgm: { infobox: [], ratingCount: it.rating?.count || null, ratingTotal: it.rating?.total || 0, collection: it.collection || null, tagList: [], typeLabel: TYPE_LABEL[it.type] || '' },
  }
}
const names2 = (name, title) => (name && name !== title ? [name] : [])

// infobox 的 value 有多种形态，统一成字符串数组
function infoboxValues(v) {
  if (v == null) return []
  if (typeof v === 'string') return [v]
  if (Array.isArray(v)) return v.flatMap((x) => (x && typeof x === 'object' && 'v' in x ? [String(x.v)] : infoboxValues(x)))
  if (typeof v === 'object' && 'v' in v) return [String(v.v)]
  return [String(v)]
}

// Bangumi 的 SubjectType → 中文
const TYPE_LABEL = { 1: '书籍', 2: '动画', 3: '音乐', 4: '游戏', 6: '影视' }

// ---- 客户端 ------------------------------------------------------------------------------------------------
function createBangumi({ fetchImpl = globalThis.fetch, cache, getToken = () => '' }) {
  const headers = () => ({ accept: 'application/json', 'User-Agent': APP_UA, ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) })

  const getJson = async (url, tries = 3) => {
    const key = 'bgm:' + url
    const hit = cache?.get(key)
    if (hit) return hit
    // Bangumi 的边缘节点会掐断并发 TLS 握手（首次请求直接 ECONNRESET，重试即成功）。
    // 六个子请求并发打过去时必踩，所以这里带退避重试。
    let last = null
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetchImpl(url, { headers: headers() })
        if (!r.ok) { const e = new Error(`bangumi.tv answered ${r.status}`); e.code = 'HTTP'; throw e }
        const j = await r.json()
        cache?.set(key, j, 15 * MIN)
        return j
      } catch (e) {
        last = e
        // 4xx 是真错误（端点不存在 / 参数错），重试没有意义
        if (e.code === 'HTTP') throw e
        await new Promise((res) => setTimeout(res, 400 * (i + 1)))
      }
    }
    throw last || new Error('bangumi.tv unreachable')
  }
  // 搜索是 POST，规范要求 sort 放 body
  const postSearch = async (body, limit, offset = 0) => {
    const url = `${BGM_API}/search/subjects?limit=${limit}&offset=${offset}`
    const key = 'bgm:' + url + JSON.stringify(body)
    const hit = cache?.get(key)
    if (hit) return hit
    let last = null
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetchImpl(url, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        if (!r.ok) { const e = new Error(`bangumi.tv answered ${r.status}`); e.code = 'HTTP'; throw e }
        const j = await r.json()
        cache?.set(key, j, 15 * MIN)
        return j
      } catch (e) {
        last = e
        if (e.code === 'HTTP') throw e
        await new Promise((res) => setTimeout(res, 400 * (i + 1)))
      }
    }
    throw last || new Error('bangumi.tv unreachable')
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
    // SEASON / UPCOMING：本季热门 / 下季待播。Bangumi 没有 season 字段，
    // 用首播日期落在哪个季度窗口来等价（口径见 main/season.js）。
    else if (kind === 'SEASON' || kind === 'UPCOMING') {
      const w = season.window(kind === 'SEASON' ? 0 : 1)
      filter.air_date = [`>=${w.from}`, `<=${w.to}`]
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

  // ---- 角色（含声优）---------------------------------------------------------------
  // /v0/subjects/{id}/characters 给的是「角色 + 该角色的配音演员」。
  // relation 是角色定位：主角 / 配角 / 闲角 / 旁白。
  // 注意：这三个子端点返回的是**裸数组**，不像 /v0/subjects 那样包一层 data。
  const characters = async (subjectId) => {
    const j = await getJson(`${BGM_API}/subjects/${subjectId}/characters`)
    return Array.isArray(j) ? j : (j?.data || [])
  }

  // ---- 制作人员 --------------------------------------------------------------------
  // /v0/subjects/{id}/persons：relation 是职位（导演 / 脚本 / 分镜 / 原画 …）。
  // 一部动画有几百条，这里按职位分组返回，前端按组展示。
  const persons = async (subjectId) => {
    const j = await getJson(`${BGM_API}/subjects/${subjectId}/persons`)
    return Array.isArray(j) ? j : (j?.data || [])
  }

  // ---- 关联条目 --------------------------------------------------------------------
  // /v0/subjects/{id}/subjects：relation 是关系类型（书籍 / 续集 / 片头曲 / 广播剧 …）。
  // 这个端点只给 type（1=书籍 2=动画 3=音乐 6=三次元），不给 platform ——
  // 书籍到底是漫画还是小说（app 的 manga / novel 两个模式）要再查一次条目本体。
  // 只对书籍类补 platform：动画与音乐的归属由 type 就够了。
  const relations = async (subjectId) => {
    const j = await getJson(`${BGM_API}/subjects/${subjectId}/subjects`)
    const list = Array.isArray(j) ? j : (j?.data || [])
    const books = list.filter((r) => r.type === TYPE_BOOK).map((r) => r.id)
    if (!books.length) return list
    // 批量补：逐个拉条目本体取 platform（并发会被 Bangumi 边缘节点掐断，串行）。
    const platforms = new Map()
    for (const id of books) {
      const s = await getJson(`${BGM_API}/subjects/${id}`).catch(() => null)
      if (s?.platform) platforms.set(id, s.platform)
    }
    return list.map((r) => (platforms.has(r.id) ? { ...r, platform: platforms.get(r.id) } : r))
  }

  // ---- 日程（周视图）---------------------------------------------------------------
  // /calendar 给的是「现在在播的番 + 每周哪一天播」（weekday 1=周一 … 7=周日），
  // 这是 Bangumi 上唯一准确的播出表数据源。每条带 air_date（最近一集的播出日）。
  // 目标周不是本周时，用 air_date 区间搜索补上首播落在那周的条目。
  const calendar = async () => {
    const j = await getJson(`${BGM_API.replace('/v0', '')}/calendar`)
    return Array.isArray(j) ? j : []
  }

  // from/to 是 unix 秒。返回 [{ media, airingAt, episode }]，形状与 AniList 的 schedule 对齐。
  const schedule = async ({ from, to } = {}) => {
    const days = await calendar()
    const start = from ? new Date(from * 1000) : new Date()
    start.setHours(0, 0, 0, 0)
    const end = to ? new Date(to * 1000) : new Date(start.getTime() + 7 * 864e5)
    const out = []
    // 本周：用 calendar 的 weekday 分组，映射到目标周的具体日期
    for (const day of days) {
      const wd = day?.weekday?.id || 0
      if (!wd) continue
      const date = new Date(start)
      date.setDate(date.getDate() + ((wd - 1 + 7) % 7))
      if (date < start || date >= end) continue
      for (const it of day.items || []) {
        const m = fromCalendarItem(it, 'anime')
        if (!m) continue
        out.push({ media: m, airingAt: Math.floor(date.getTime() / 1000), episode: 0, weekday: wd })
      }
    }
    // 目标周不在本周时，补上首播日期落在区间内的番
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)
    const thisWeekEnd = new Date(todayStart.getTime() + 7 * 864e5)
    if (start < todayStart || start >= thisWeekEnd) {
      const d1 = isoDate(start)
      const d2 = isoDate(new Date(end.getTime() - 864e5))
      const j = await postSearch({ keyword: '', sort: 'heat', filter: { type: [TYPE_ANIME], air_date: [`>=${d1}`, `<=${d2}`] } }, 20)
      for (const it of j.data || []) {
        const m = fromBangumi(it, 'anime', null)
        const d = new Date(String(it.date || d1) + 'T00:00:00')
        if (Number.isNaN(d.getTime())) continue
        out.push({ media: m, airingAt: Math.floor(d.getTime() / 1000), episode: 0, weekday: ((d.getDay() + 6) % 7) + 1 })
      }
    }
    return out
  }

  // 最近更新：calendar 里 air_weekday 等于今天星期数的那批
  const recent = async () => {
    const days = await calendar()
    const today = ((new Date().getDay() + 6) % 7) + 1
    const out = []
    for (const day of days) {
      if ((day?.weekday?.id || 0) !== today) continue
      for (const it of day.items || []) {
        const m = fromCalendarItem(it, 'anime')
        if (!m) continue
        out.push({ media: m, airingAt: Math.floor(Date.now() / 1000), episode: 0 })
      }
    }
    return out
  }

  // ---- 站内评论（吐槽）-------------------------------------------------------------
  // Bangumi 的 v0 API 没有评论端点，评论只在网页端（/subject/{id}/comments）。
  // 页面是服务端渲染的 HTML，这里解析出：用户名、评分、收藏状态、时间、正文。
  // 网页版评论分页：?page=N，每页 20 条，末页有总页数（实测某条目 373 页）。
  // 返回 { items, hasNext }：hasNext 取自分页控件里还有没有更大的页码。
  const comments = async (subjectId, limit = 20, page = 1) => {
    const url = `${BGM_WEB}/subject/${subjectId}/comments${page > 1 ? `?page=${page}` : ''}`
    const r = await fetchImpl(url, { headers: { 'User-Agent': APP_UA, accept: 'text/html' } })
    if (!r.ok) return { items: [], hasNext: false }
    const html = await r.text()
    // 分页控件的最后一页号（形如 ?page=373）
    let lastPage = 1
    for (const m of html.matchAll(/\?page=(\d+)/g)) lastPage = Math.max(lastPage, Number(m[1]))
    const out = []
    // 每条评论是一个 <div class="item clearit" data-item-user="..."> 块
    const re = /<div class="item clearit" data-item-user="([^"]*)"([\s\S]*?)(?=<div class="item clearit"|<\/div>\s*<\/div>\s*<\/div>)/g
    let m
    while ((m = re.exec(html)) && out.length < limit) {
      const [, user, block] = m
      const stars = (block.match(/stars(\d+)/) || [])[1]
      // 用户名在指向 /user/ 的 <a class="l"> 里（显示名）；data-item-user 只是内部 id。
      // 注意页面里还有指向作品的 class="l" 链接，必须按 /user/ 路径收紧，否则会抓到作品名。
      const name = (block.match(/<a[^>]*href="\/user\/[^"]*"[^>]*class="l"[^>]*>([\s\S]*?)<\/a>/) || [])[1]
      const display = name ? name.replace(/<[^>]+>/g, '').trim() : user
      const status = (block.match(/<small class="grey">\s*([^<]+?)\s*<\/small>/) || [])[1]
      const time = (block.match(/<small class="grey">\s*@\s*([^<]+?)\s*<\/small>/) || [])[1]
      const body = (block.match(/<p class="comment">([\s\S]*?)<\/p>/) || [])[1]
      const text = body ? body.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : ''
      if (!text) continue
      out.push({ user: display, userId: user, score: stars ? Number(stars) : 0, status: status || '', time: time || '', text })
    }
    return { items: out, hasNext: page < lastPage }
  }

  // ---- 写操作：收藏（追踪）--------------------------------------------------------
  // POST /v0/users/-/collections/{subject_id} —— 新增或修改收藏
  // 官方 OAuth 的 scope 参数标注「尚未实现」，但服务端仍会校验 write:collection。
  // 没授权时接口返回 401/403，调用方据此提示用户，而不是静默失败。
  const writeJson = async (url, body, method = 'POST') => {
    if (!getToken()) { const e = new Error('Bangumi 未登录'); e.code = 'NO_TOKEN'; throw e }
    const r = await fetchImpl(url, { method, headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (r.status === 401 || r.status === 403) {
      const e = new Error('Bangumi 拒绝了写入操作：账号没有 write:collection 权限')
      e.code = 'NO_SCOPE'
      throw e
    }
    if (!r.ok && r.status !== 204) { const e = new Error(`bangumi.tv answered ${r.status}`); e.code = 'HTTP'; throw e }
    return r.status === 204 ? true : r.json().catch(() => true)
  }

  // 收藏一个条目：status 是 AniList 的枚举（CURRENT/PLANNING/…）
  const saveCollection = async ({ subjectId, mode = 'anime', status, progress, score, comment, type }) => {
    const payload = {}
    const t = BGM_COLLECTION[status]
    if (t) payload.type = t
    if (score != null && score > 0) payload.rate = Math.min(10, Math.round(score))
    if (progress != null) {
      // 进度只有书籍类能写（ep_status = 已读话数 / vol_status = 已读卷数）
      const st = type ?? BGM_TYPE[mode] ?? 2
      if (st === 1) payload.ep_status = Math.max(0, Math.floor(progress))
    }
    if (comment) payload.comment = String(comment).slice(0, 500)
    await writeJson(`${BGM_API}/users/-/collections/${subjectId}`, payload, 'POST')
    return { subjectId, status, progress, score: score ?? null, comment: comment || null }
  }

  // 修改已有收藏（PATCH 只改给定的字段）
  const patchCollection = async ({ subjectId, mode = 'anime', status, progress, score, comment, type }) => {
    const payload = {}
    const t = BGM_COLLECTION[status]
    if (t) payload.type = t
    if (score != null) payload.rate = Math.max(0, Math.min(10, Math.round(score)))
    if (progress != null) {
      const st = type ?? BGM_TYPE[mode] ?? 2
      if (st === 1) payload.ep_status = Math.max(0, Math.floor(progress))
    }
    if (comment != null) payload.comment = String(comment).slice(0, 500)
    await writeJson(`${BGM_API}/users/-/collections/${subjectId}`, payload, 'PATCH')
    return { subjectId, status, progress, score: score ?? null }
  }

  // 单个条目的收藏状态（用于详情页判断「已收藏 / 在看」）
  const collectionFor = async (subjectId) => {
    if (!getToken()) return null
    const r = await fetchImpl(`${BGM_API}/users/-/collections/${subjectId}`, { headers: headers() })
    if (r.status === 404) return null
    if (!r.ok) return null
    const j = await r.json().catch(() => null)
    if (!j) return null
    return { status: COLLECTION_STATUS[j.type] || null, rate: j.rate || 0, epStatus: j.ep_status || 0, comment: j.comment || '', private: !!j.private }
  }

  // 章节收藏（动画的「已看到第几集」）：Bangumi 用 episode_id 数组 + type
  const saveEpisodes = async ({ subjectId, episodeIds, type = 2 }) => {
    await writeJson(`${BGM_API}/users/-/collections/${subjectId}/episodes`, { episode_id: episodeIds, type }, 'PATCH')
    return true
  }
  const episodesFor = async (subjectId) => {
    if (!getToken()) return []
    const r = await fetchImpl(`${BGM_API}/users/-/collections/${subjectId}/episodes?limit=1000`, { headers: headers() })
    if (!r.ok) return []
    const j = await r.json().catch(() => null)
    return j?.data || []
  }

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

  // ---- 详情页全量 ------------------------------------------------------------------
  // 网页版 Bangumi 一个页面上的东西，这里一次全拿回来：
  //   条目本体（infobox / 标签票数 / 评分分布 / 收藏统计）+ 角色（含声优）+ 制作人员 + 关联条目
  //   + 章节（中文名）+ 站内评论。
  //
  // 关键：这些请求必须串行。Bangumi 的边缘节点会掐断并发 TLS 握手（首个请求直接 ECONNRESET，
  // 重试一次能过，但三个并发就都过不去）。getJson 内部带退避重试兜底，这里再串起来，
  // 耗时可接受（实测 ~4s），换来的是六个区块全都拿得到。
  // 任一子块失败只影响该块（catch 后给空数组），页面不会因一个区块挂掉。
  const detail = async (id, mode = 'anime', opts = {}) => {
    const subjectId = Number(id)
    const media = await byIdWithDesc(subjectId, mode)
    if (!media) return null
    const safe = async (fn, fallback) => { try { return await fn() } catch { return fallback } }
    const chars = await safe(() => characters(subjectId), [])
    const staff = await safe(() => persons(subjectId), [])
    const rels = await safe(() => relations(subjectId), [])
    const eps = await safe(() => episodes(subjectId), [])
    // comments 现在返回 { items, hasNext }（网页版分页），这里拆成两半带出去。
    const cm = opts.withComments === false ? { items: [], hasNext: false } : await safe(() => comments(subjectId, opts.commentLimit || 20, opts.commentPage || 1), { items: [], hasNext: false })
    return { media, characters: chars, persons: staff, relations: rels, episodes: eps, comments: cm.items, commentsHasNext: cm.hasNext, commentsPage: opts.commentPage || 1 }
  }

  return { list, browse, byId: byIdWithDesc, detail, episodes, collections, me, comments, schedule, recent, calendar, categories: CATEGORIES, categoriesFor, isJapanese, saveCollection, patchCollection, collectionFor, saveEpisodes, episodesFor, characters, persons, relations }
}

module.exports = { createBangumi, fromBangumi, CATEGORIES, categoriesFor, APP_UA, BGM_COLLECTION, COLLECTION_STATUS, BGM_TYPE }
