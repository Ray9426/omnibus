'use strict'
// Every operation the UI can request. No Electron imports here, so the same handlers run under
// Electron IPC (main.js), the browser dev harness (tools/dev-server.js) and the test-suite.
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const { createClient, modeFilter } = require('./anilist')
const season = require('./season')
const metadataLib = require('./metadata')
const { COLLECTION_STATUS } = require('./bangumi')
const bgmAuth = require('./bangumi-auth')
const demo = require('./demo')
const scanner = require('./scanner')
const epub = require('./epub')
const mangadex = require('./sources/mangadex')
const extensionsManager = require('./extensions/manager')
const sysvolume = require('./sysvolume')
const cloudSync = require('./sync')
const { BUCKETS } = require('./contentcache')

function createApi({ store, zipUrl, proxyUrl, streamUrl = (u) => u, dialogs = {}, fetchImpl, openExternal, safeStorage, autoSync = true, syncFetch, onFreshData }) {
  const al = createClient({ getToken: () => store.settings.trackers.anilist.token, cache: store.cache, fetchImpl })
  const metadata = metadataLib.createMetadata({ fetchImpl, cache: store.cache, getHideAdult: () => store.settings.hideAdult, getClientId: () => store.settings.trackers.mal?.clientId, getBangumiToken: () => store.settings.trackers.bangumi?.token || '' })
  const sources = { mangadex: mangadex.create({ fetchImpl, getHideAdult: () => store.settings.hideAdult }) }
  const ext = extensionsManager.create({ dir: store.dir, store, fetchImpl, proxyUrl })
  const cloud = cloudSync.create({ store, fetchImpl: syncFetch, openExternal, safeStorage, autoStart: autoSync })
  const opened = new Set() // files the user explicitly picked; media protocol may serve them
  let lastScan = null
  const demoLists = {} // in-memory demo tracker lists so the tracking UI can be exercised offline

  const S = () => store.settings
  const isDemo = () => S().demo

  // ---- 内容缓存（stale-while-revalidate）---------------------------------------------
  // 命中就立刻返回（过期也先返回），网络在后台慢慢刷；没命中才阻塞等网络。
  // 这样「第二次点进来」是秒开的，而网络数据随后会自己更新到位。
  const content = store.content
  // 缓存键：把参数排序后序列化，避免对象字段顺序不同导致 miss
  const cacheKey = (prefix, args) => {
    const norm = (v) => {
      if (v === null || typeof v !== 'object') return v
      if (Array.isArray(v)) return v.map(norm)
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]))
    }
    return prefix + ':' + JSON.stringify(norm(args || {}))
  }
  /**
   * 包一个只读数据通道。
   * @param {string} bucket 分桶
   * @param {string} prefix 键前缀（区分同一分桶下的不同通道）
   * @param {object} args   缓存键用的参数
   * @param {() => Promise<any>} fetcher
   * @param {{ ttl?: number }} opts
   */
  const cached = async (bucket, prefix, args, fetcher, opts = {}) => {
    if (isDemo()) return { data: await fetcher(), offline: true, fromCache: false }
    const key = cacheKey(prefix, args)
    const hit = content.get(bucket, key, { allowStale: true })
    if (hit) {
      // 后台刷新；刷完把新值推给渲染层（让已经打开的页面自己更新）
      content.refresh(bucket, key, fetcher, {
        ttl: opts.ttl,
        onDone: (v) => onFresh && onFresh(bucket, prefix, args, v),
      })
      return { data: hit.value, offline: false, fromCache: true, stale: hit.expired }
    }
    const value = await fetcher()
    content.set(bucket, key, value, opts.ttl)
    return { data: value, offline: false, fromCache: false }
  }
  // 渲染层订阅：后台刷新完成后主动推一次新数据（main.js 注入）
  let onFresh = onFreshData || null
  const hasToken = () => !!S().trackers.anilist.token
  const adult = () => (S().hideAdult ? { isAdult: false } : {})

  // Run a live query; when AniList is unreachable fall back to demo data and say so.
  async function live(fn, fallback) {
    if (isDemo()) return { data: fallback(), offline: true }
    try {
      return { data: await fn(), offline: false }
    } catch (e) {
      if (e.code === 'OFFLINE') return { data: fallback(), offline: true }
      throw e
    }
  }
  const demoList = (type) => (demoLists[type] ||= demo.userList(type))
  const serialise = (e) => ({ code: e.code, message: e.message })

  const isSrc = (id) => typeof id === 'string' && (id.startsWith('src-') || id.startsWith('meta-')) // (meta- = a MAL / MangaBaka title with no AniList match) titles opened straight from a source have no tracker id
  const isBangumiId = (id) => typeof id === 'string' && id.startsWith('meta-bangumi-')
  const hasBangumiToken = () => !!S().trackers.bangumi?.token
  // Bangumi 的 slim subject → app 的媒体形状（收藏盒里的条目只有精简字段）
  const bgmSlimMedia = (s, mode) => ({
    id: 'meta-bangumi-' + s.id,
    isMeta: true,
    meta: { provider: 'bangumi', id: s.id, mode, names: [s.name, s.name_cn].filter(Boolean), tags: [], category: null },
    type: mode === 'anime' ? 'ANIME' : 'MANGA',
    format: mode === 'anime' ? 'TV' : 'MANGA',
    status: null,
    siteUrl: `https://bgm.tv/subject/${s.id}`,
    title: { romaji: s.name_cn || s.name, english: s.name_cn || s.name, native: s.name || s.name_cn, userPreferred: s.name_cn || s.name },
    synonyms: [s.name].filter((n) => n && n !== (s.name_cn || s.name)),
    coverImage: { large: s.images?.medium || s.images?.common || s.images?.large || '', extraLarge: s.images?.large || '' },
    bannerImage: null,
    description: s.short_summary || '',
    genres: [], tags: [], averageScore: s.score ? Math.round(s.score * 10) : null,
    popularity: s.collection_total || 0, seasonYear: Number(String(s.date || '').slice(0, 4)) || null,
    startDate: null, isAdult: false,
    episodes: s.eps || null, chapters: s.eps || null, volumes: s.volumes || null,
    studios: { nodes: [] }, characters: { edges: [] }, relations: { edges: [] }, recommendations: { nodes: [] },
  })
  const h = {
    // ---- settings --------------------------------------------------------------------------------------------
    'settings:get': async () => store.publicSettings(),
    'settings:set': async (patch) => {
      // Tokens arrive here only from the Trackers screen.
      store.patchSettings(patch)
      return store.publicSettings()
    },

    // ---- metadata (AniList) ----------------------------------------------------------------------------------
    'anilist:browse': async ({ mode = 'anime', ...o }) => {
      // live() 保住「离线时回落 demo 数据」的语义；cached() 外面再套一层做内容缓存。
      // offline 只在真的走了回落时为 true —— 缓存命中说明之前成功拿到过数据。
      // 注意：这里的 data 必须是 { items, hasNext } 而不是裸数组 —— 渲染层按 r.items / r.hasNext 取值。
      let off = false
      const r = await cached('search', 'anilist:browse', { mode, ...o }, async () => {
        const res = await live(async () => await al.browse({ ...modeFilter(mode), ...adult(), ...o }), () => demo.browse({ ...modeFilter(mode), ...o }))
        off = res.offline
        return res.data
      })
      // data 字段本身就是 { items, hasNext } —— 渲染层用 data() 拆包后直接读 .items / .hasNext。
      // （早期版本返回裸数组，0.1.3 加内容缓存时改成 { data: 数组 }，把 .items 读法打断了。）
      const d = r.data
      const payload = Array.isArray(d) ? { items: d, hasNext: d.length >= (o.perPage || 20) } : (d || { items: [], hasNext: false })
      return { data: payload, offline: off, fromCache: r.fromCache }
    },
    // ---- metadata providers (AniList / MyAnimeList / MangaBaka), the same calls the mobile app makes ---------------------------
    'meta:supports': ({ provider, mode }) => metadata.supports(provider, mode),
    'meta:list': async ({ provider = 'anilist', kind = 'TRENDING', mode = 'anime', perPage = 20, include = [], exclude = [], category }) => {
      if (provider === 'anilist') {
        // SEASON / UPCOMING：本季热门 / 下季待播。季节档期由主进程按当前日期算（main/season.js），
        // 口径与 anilist.co 首页的 Popular this season / Upcoming next season 一致：
        // 本季 = 当前自然季度（AniList 的冬季档跨年），下季 = 再下一个季度。
        const seasonal = kind === 'SEASON' || kind === 'UPCOMING'
        const w = seasonal ? season.window(kind === 'SEASON' ? 0 : 1) : null
        const sort = kind === 'POPULAR' || seasonal ? 'POPULARITY_DESC' : kind === 'RECENT' ? 'START_DATE_DESC' : 'TRENDING_DESC'
        const f = { ...modeFilter(mode), ...adult(), sort, perPage, genre_in: include, genre_not_in: exclude, ...(kind === 'RECENT' ? { status: 'RELEASING' } : {}), ...(seasonal ? { season: w.season, seasonYear: w.seasonYear } : {}), ...(kind === 'UPCOMING' ? { status: 'NOT_YET_RELEASED' } : {}) }
        return live(async () => (await al.browse(f)).items, () => demo.browse({ ...modeFilter(mode), sort, perPage }).items)
      }
      const has = (m, g) => m.genres.some((x) => x.toLowerCase() === g.toLowerCase())
      return cached('home', 'meta:list', { provider, kind, mode, perPage, include, exclude, category }, async () => {
        const items = (await metadata.list({ provider, kind, mode, limit: perPage * (include.length || exclude.length ? 3 : 1), category }))
          .filter((m) => include.every((g) => has(m, g)) && !exclude.some((g) => has(m, g))).slice(0, perPage)
        return items
      })
    },
    'meta:search': async ({ provider = 'anilist', query, mode = 'anime', perPage = 24, category }) => {
      if (provider === 'anilist') return live(async () => (await al.browse({ ...modeFilter(mode), ...adult(), search: query, sort: 'SEARCH_MATCH', perPage })).items, () => [])
      return cached('search', 'meta:search', { provider, query, mode, perPage, category }, async () =>
        await metadata.list({ provider, mode, limit: perPage, search: query, kind: 'POPULAR', category }))
    },
    // 统一的分页搜索：四家 provider 的翻页口径各不相同，这里归一成 { items, hasNext }。
    //   AniList    : page + Page.pageInfo.hasNextPage
    //   MAL        : offset + paging.next
    //   MangaBaka  : page（1 起，传 offset 会被 400 拒）+ pagination.next
    //   Bangumi    : offset，但「关键词 + filter」同时存在时服务端会忽略 offset → 只能一页
    'meta:query': async ({ provider = 'anilist', query = '', mode = 'anime', genre = '', format = '', status = '', sort = '', page = 1, perPage = 30, category = '' }) => {
      const p = Math.max(1, Number(page) || 1)
      const n = Math.max(1, Math.min(Number(perPage) || 30, 100))
      if (provider === 'anilist') {
        const f = { ...modeFilter(mode), ...adult(), sort: sort || (query ? 'SEARCH_MATCH' : 'POPULARITY_DESC'), perPage: n, page: p }
        if (query) f.search = query
        if (genre) f.genre_in = [genre]
        if (format) f.format = format
        if (status) f.status = status
        const r = await live(async () => await al.browse(f), () => demo.browse({ ...modeFilter(mode), sort: f.sort, perPage: n, page: p }))
        return { items: r.data.items, hasNext: !!r.data.hasNext, offline: r.offline }
      }
      // MangaBaka 的 status / format 枚举名与 AniList 不同，映射后再传。
      // MAL 不传 —— 实测它把所有过滤参数都静默忽略，传了也没用（界面上的筛选器已禁用）。
      const MB_STATUS = { RELEASING: 'releasing', FINISHED: 'completed', NOT_YET_RELEASED: 'upcoming', HIATUS: 'hiatus' }
      const MB_FORMAT = { MANGA: 'manga', ONE_SHOT: 'one_shot', NOVEL: 'novel' }
      const isMb = provider === 'mangabaka'
      const r = await metadata.listPage({
        provider, mode, kind: 'POPULAR', limit: n,
        search: query || undefined, category,
        offset: (p - 1) * n, page: p,
        status: isMb ? MB_STATUS[status] : '',
        format: isMb ? MB_FORMAT[format] : '',
      })
      return { items: r.items, hasNext: !!r.hasNext, offline: false }
    },
    // 详情页分页：AniList 角色 / 推荐（都有 page + pageInfo）。
    'meta:characters': async ({ id, page = 1, perPage = 14 }) => {
      const r = await cached('detail', 'meta:characters', { id, page, perPage }, async () => await al.characters(Number(id), page, perPage))
      return { items: r.data.items, hasNext: r.data.hasNext, total: r.data.total }
    },
    'meta:recommendations': async ({ id, page = 1, perPage = 12 }) => {
      const r = await cached('detail', 'meta:recommendations', { id, page, perPage }, async () => await al.recommendations(Number(id), page, perPage))
      return { items: r.data.items, hasNext: r.data.hasNext, total: r.data.total }
    },
    // Bangumi 站内评论分页（网页版 ?page=N，每页 20 条）
    'bgm:commentsPage': async ({ subjectId, page = 1, limit = 20 }) => {
      const r = await metadata.bgmCommentsPage({ provider: 'bangumi', subjectId, limit, page })
      return { items: r.items, hasNext: r.hasNext }
    },
    // 注意：这一通道返回**裸 media**（不是 {data,...} 包）—— 渲染层的 buildMetaMedia 直接用返回值。
    'meta:byId': async ({ provider, id, mode }) => {
      const r = await cached('detail', 'meta:byId', { provider, id, mode }, async () =>
        provider === 'anilist' ? await al.details(Number(id)) : await metadata.byId({ provider, id, mode }))
      return r.data
    },
    // The tracker's entry for a title (opened from a source or a MAL / MangaBaka list): search by each name, rank by name + kind, null when unsure.
    'meta:resolve': async ({ provider = 'anilist', names = [], tags = [], sourceName = '', mode = 'anime' }) => {
      const profile = metadataLib.profileOf({ names, tags, sourceName })
      const pool = new Map()
      for (const name of profile.names.slice(0, 3)) {
        const found = provider === 'anilist'
          ? (await al.browse({ ...modeFilter(mode), search: name, sort: 'SEARCH_MATCH', perPage: 10 }).catch(() => ({ items: [] }))).items
          : await metadata.list({ provider, mode, limit: 10, search: name, kind: 'POPULAR' }).catch(() => [])
        found.forEach((m) => pool.has(m.id) || pool.set(m.id, m))
        if (pool.size >= 3 && metadataLib.bestMatch(profile, [...pool.values()])) break
      }
      return metadataLib.bestMatch(profile, [...pool.values()])
    },
    // ---- 统一追踪层：按当前元数据源分流 ------------------------------------------------
    // 追踪（收藏状态 / 进度 / 评分）现在跟着 metadata provider 走：
    //   bangumi → Bangumi 的 collections（收藏盒），写用 POST/PATCH /v0/users/-/collections/{id}
    //   其它     → AniList 的 mediaListEntry
    // 返回的条目形状统一：{ mediaId, status, progress, score, updatedAt, media }
    'track:list': async ({ mode = 'anime' } = {}) => {
      const provider = S().metadata || 'anilist'
      if (provider === 'bangumi') {
        if (!hasBangumiToken()) return { data: [], needsLogin: true, offline: false, provider }
        const subjectType = mode === 'anime' ? 2 : 1
        const j = await metadata.collections({ provider: 'bangumi', username: '-', subjectType, limit: 100 })
        const entries = (j?.data || []).map((c) => {
          const s = c.subject || {}
          const status = COLLECTION_STATUS[c.type] || 'PLANNING'
          return {
            mediaId: 'meta-bangumi-' + c.subject_id,
            provider: 'bangumi',
            status,
            progress: c.ep_status || 0,
            score: c.rate || 0,
            comment: c.comment || '',
            updatedAt: c.updated_at ? Date.parse(c.updated_at) / 1000 : 0,
            media: bgmSlimMedia(s, mode),
          }
        })
        return { data: entries, offline: false, provider }
      }
      return h['anilist:list']({ mode })
    },
    'track:entry': async ({ mediaId, mode }) => {
      if (isBangumiId(mediaId)) {
        const subjectId = Number(String(mediaId).split('-').pop())
        const c = await metadata.bgmCollectionFor({ provider: 'bangumi', subjectId }).catch(() => null)
        if (!c) return { data: null, provider: 'bangumi' }
        return { data: { mediaId, provider: 'bangumi', status: c.status, progress: c.epStatus, score: c.rate, comment: c.comment, updatedAt: 0 }, provider: 'bangumi' }
      }
      return h['anilist:entry']({ mediaId, mode })
    },
    'track:save': async ({ mediaId, mode, status, progress, score, comment }) => {
      if (isBangumiId(mediaId)) {
        const subjectId = Number(String(mediaId).split('-').pop())
        const existing = await metadata.bgmCollectionFor({ provider: 'bangumi', subjectId }).catch(() => null)
        const fn = existing ? 'bgmPatch' : 'bgmSave'
        return { data: await metadata[fn]({ provider: 'bangumi', subjectId, mode, status, progress, score, comment }), provider: 'bangumi' }
      }
      return h['anilist:save']({ mediaId, mode, status, progress, score })
    },
    'track:remove': async ({ entryId, mediaId, mode }) => {
      if (isBangumiId(mediaId)) {
        // Bangumi 没有「删除收藏」端点，只能置为「抛弃」—— 与其在列表里留下空条目，不如显式标记
        const subjectId = Number(String(mediaId).split('-').pop())
        await metadata.bgmPatch({ provider: 'bangumi', subjectId, mode, status: 'DROPPED' })
        return { data: true, provider: 'bangumi' }
      }
      return h['anilist:remove']({ entryId, mediaId, mode })
    },

    // ---- Bangumi ----
    // 分类列表（双列下拉的左列用）：Bangumi 自己的分类体系。
    'bgm:categories': ({ mode }) => ({ data: metadata.categories({ provider: 'bangumi', mode }) }),
    // 分类浏览：/v0/subjects 端点，一页能拿 100 条（搜索端点上限只有 20）。
    'bgm:browse': async ({ mode = 'anime', category, limit = 50, sort = 'rank', year, offset = 0 }) => {
      const r = await cached('home', 'bgm:browse', { mode, category, limit, sort, year, offset }, async () =>
        await metadata.browse({ provider: 'bangumi', mode, category, limit, sort, year, offset }))
      return { data: r.data, offline: r.offline, fromCache: r.fromCache }
    },
    // 站内评论（吐槽）：v0 API 没有评论端点，走网页端解析
    'bgm:comments': async ({ subjectId, limit = 20 }) => {
      const r = await cached('detail', 'bgm:comments', { subjectId, limit }, async () =>
        await metadata.bgmComments({ provider: 'bangumi', subjectId, limit }))
      return { data: r.data, offline: r.offline, fromCache: r.fromCache }
    },
    // 详情页全量：条目 + 角色（含声优）+ 制作人员 + 关联条目 + 章节 + 站内评论。
    // 六个请求并发跑，任一失败只影响对应区块。
    'bgm:detail': async ({ subjectId, mode = 'anime', commentLimit = 20 }) => {
      const r = await cached('detail', 'bgm:detail', { subjectId, mode, commentLimit }, async () =>
        await metadata.bgmDetail({ provider: 'bangumi', subjectId, mode, commentLimit }))
      return { data: r.data, offline: r.offline, fromCache: r.fromCache }
    },
    // 中文章节名
    'bgm:episodes': async ({ subjectId }) => {
      const r = await cached('episodes', 'bgm:episodes', { subjectId }, async () => await metadata.episodes({ provider: 'bangumi', subjectId }))
      return { data: r.data, offline: r.offline, fromCache: r.fromCache }
    },
    // 收藏盒：公开收藏不需 token，带 token 可见私有收藏
    'bgm:collections': async ({ username = '-', subjectType, collectionType, limit = 50, offset = 0 }) => {
      const r = await cached('collections', 'bgm:collections', { username, subjectType, collectionType, limit, offset }, async () =>
        await metadata.collections({ provider: 'bangumi', username, subjectType, collectionType, limit, offset }))
      const j = r.data
      return { data: j?.data || [], total: j?.total || 0, fromCache: r.fromCache }
    },
    // Bangumi OAuth 登录：本地起回调服务 → 打开系统浏览器 → 用户点「授权」→ 换 token。
    'bgm:login': async ({ clientId, clientSecret } = {}) => {
      const t = S().trackers.bangumi || {}
      const cid = (clientId ?? t.clientId ?? '').trim()
      const secret = (clientSecret ?? t.clientSecret ?? '').trim()
      if (!cid) throw new Error('缺少 Bangumi App ID')
      if (!secret) throw new Error('缺少 Bangumi App Secret')
      const tok = await bgmAuth.login({ clientId: cid, clientSecret: secret, openExternal, fetchImpl })
      store.patchSettings({ trackers: { bangumi: { clientId: cid, clientSecret: secret, token: tok.access_token, refreshToken: tok.refresh_token || '', expiresAt: Date.now() + (tok.expires_in || 604800) * 1000, user: null } } })
      store.cache.clear()
      const u = await metadata.me({ provider: 'bangumi' }).catch(() => null)
      if (u) store.patchSettings({ trackers: { bangumi: { user: { id: u.id, name: u.nickname || u.username, avatar: u.avatar?.large || u.avatar?.medium || '' } } } })
      return { user: (S().trackers.bangumi || {}).user }
    },
    'bgm:logout': async () => {
      store.patchSettings({ trackers: { bangumi: { token: '', refreshToken: '', expiresAt: 0, user: null } } })
      store.cache.clear()
      return true
    },
    'bgm:me': async () => {
      // 没登录就不发请求 —— 否则每次启动都要等一次 401（网络慢时会拖住 splash）
      if (!hasBangumiToken()) return { user: null }
      const u = await metadata.me({ provider: 'bangumi' })
      return { user: u ? { id: u.id, name: u.nickname || u.username, avatar: u.avatar?.large || u.avatar?.medium || '' } : null }
    },
    'anilist:details': async ({ id }) => {
      const r = await cached('detail', 'anilist:details', { id }, async () => await al.details(id))
      return { data: r.data, offline: r.offline, fromCache: r.fromCache }
    },
    'anilist:schedule': async ({ from, to }) => {
      // 日程跟着元数据源走：Bangumi 用 /calendar 的周视图，AniList 用 AiringSchedule
      if ((S().metadata || 'anilist') === 'bangumi') {
        const r = await cached('schedule', 'bgm:schedule', { from, to }, async () => await metadata.bgmSchedule({ provider: 'bangumi', from, to }))
        return { data: r.data, offline: r.offline, fromCache: r.fromCache }
      }
      const r = await cached('schedule', 'anilist:schedule', { from, to }, async () => await al.schedule(from, to))
      return { data: r.data, offline: r.offline, fromCache: r.fromCache }
    },
    'anilist:recent': async () => {
      const now = Math.floor(Date.now() / 1000)
      // 最近更新也跟源走：Bangumi 用 calendar 里今天播的那批
      if ((S().metadata || 'anilist') === 'bangumi') {
        const r = await cached('schedule', 'bgm:recent', {}, async () => await metadata.bgmRecent({ provider: 'bangumi' }))
        return { data: r.data, offline: false, fromCache: r.fromCache }
      }
      const r = await cached('schedule', 'anilist:recent', {}, async () => {
        const items = await al.schedule(now - 3 * 86400, now)
        const seen = new Set()
        return items.filter((i) => !i.media.isAdult || !S().hideAdult).reverse().filter((i) => (seen.has(i.media.id) ? false : seen.add(i.media.id)))
      })
      if (isDemo()) return { data: demo.MEDIA.filter((m) => m.type === 'ANIME' && m.status === 'RELEASING').map((m, i) => ({ airingAt: now - i * 5400, episode: (m.nextAiringEpisode?.episode || 2) - 0, media: m })), offline: true }
      return { data: r.data, offline: false, fromCache: r.fromCache }
    },

    // ---- tracker account -------------------------------------------------------------------------------------
    'anilist:login': async ({ token, clientId }) => {
      const t = S().trackers.anilist
      if (clientId != null) store.patchSettings({ trackers: { anilist: { clientId } } })
      if (!token) return { user: t.user }
      const prev = t.token
      store.patchSettings({ trackers: { anilist: { token: token.trim() } } })
      try {
        const user = await al.viewer()
        store.patchSettings({ trackers: { anilist: { user: { id: user.id, name: user.name, avatar: user.avatar?.large || user.avatar?.medium } } } })
        store.cache.clear()
        return { user: S().trackers.anilist.user }
      } catch (e) {
        store.patchSettings({ trackers: { anilist: { token: prev } } })
        throw e
      }
    },
    'anilist:logout': async () => {
      store.patchSettings({ trackers: { anilist: { token: '', user: null } } })
      store.cache.clear()
      return true
    },
    'anilist:viewer': async () => (isDemo() ? { id: 1, name: 'DemoUser', avatar: demo.viewer().avatar.large } : S().trackers.anilist.user),

    // ---- tracker lists / progress ----------------------------------------------------------------------------
    'anilist:list': async ({ mode = 'anime' }) => {
      const type = mode === 'anime' ? 'ANIME' : 'MANGA'
      let entries
      if (isDemo()) entries = demoList(type)
      else if (!hasToken()) return { data: [], needsLogin: true, offline: false }
      else {
        try {
          entries = await al.userList(S().trackers.anilist.user.id, type)
        } catch (e) {
          if (e.code === 'OFFLINE') return { data: demoList(type).filter((x) => (mode === 'novel') === (x.media.format === 'NOVEL')), offline: true }
          throw e
        }
      }
      return { data: entries.filter((x) => (mode === 'novel' ? x.media.format === 'NOVEL' : mode === 'manga' ? x.media.format !== 'NOVEL' : true)), offline: isDemo() }
    },
    'anilist:entry': async ({ mediaId, mode }) => {
      if (isSrc(mediaId)) return { data: store.progress['src:' + mediaId] ? { mediaId, ...store.progress['src:' + mediaId] } : null }
      if (isDemo()) return { data: demoList(mode === 'anime' ? 'ANIME' : 'MANGA').find((e) => e.mediaId === mediaId) || null }
      if (!hasToken()) return { data: null }
      return { data: await al.entryFor(mediaId) }
    },
    'anilist:save': async ({ mediaId, status, progress, score, mode }) => {
      if (isSrc(mediaId)) {
        const cur = store.progress['src:' + mediaId] || {}
        store.setProgress('src:' + mediaId, { status: status || cur.status || 'CURRENT', ...(progress != null && { progress }), ...(score != null && { score }) })
        return { mediaId, ...store.progress['src:' + mediaId] }
      }
      if (isDemo()) {
        const list = demoList(mode === 'anime' ? 'ANIME' : 'MANGA')
        let e = list.find((x) => x.mediaId === mediaId)
        if (!e) {
          const media = demo.MEDIA.find((m) => m.id === mediaId)
          list.push((e = { id: 9000 + mediaId, mediaId, status: 'PLANNING', progress: 0, score: 0, updatedAt: 0, media }))
        }
        Object.assign(e, { ...(status && { status }), ...(progress != null && { progress }), ...(score != null && { score }), updatedAt: Math.floor(Date.now() / 1000) })
        return e
      }
      return al.saveEntry({ mediaId, status, progress, score })
    },
    'anilist:remove': async ({ entryId, mediaId, mode }) => {
      if (isSrc(mediaId)) { delete store.progress['src:' + mediaId]; return true }
      if (isDemo()) {
        const type = mode === 'anime' ? 'ANIME' : 'MANGA'
        demoLists[type] = demoList(type).filter((e) => e.mediaId !== mediaId)
        return true
      }
      return al.deleteEntry(entryId)
    },
    // Called by the player / readers. Honours incognito and never moves progress backwards.
    'track:progress': async ({ mode, mediaId, progress, total }) => {
      if (S().incognito) return { skipped: 'incognito' }
      store.setProgress(`${mode}:${mediaId}`, { mode, mediaId, progress })
      if (!mediaId || (!isDemo() && !hasToken())) return { skipped: 'signed-out' }
      if (isSrc(mediaId)) return { saved: await h['anilist:save']({ mediaId, mode, status: total && progress >= total ? 'COMPLETED' : 'CURRENT', progress: Math.max(progress, store.progress['src:' + mediaId]?.progress || 0) }) }
      const cur = (await h['anilist:entry']({ mediaId, mode })).data
      if (cur && cur.progress >= progress && cur.status !== 'PLANNING') return { skipped: 'not-newer' }
      const status = total && progress >= total ? 'COMPLETED' : 'CURRENT'
      return { saved: await h['anilist:save']({ mediaId, mode, status, progress }) }
    },
    'progress:list': async () => store.progress,
    'progress:set': async ({ key, value }) => {
      if (S().incognito) return false
      store.setProgress(key, value)
      return true
    },

    // ---- local library ---------------------------------------------------------------------------------------
    'library:scan': async () => {
      lastScan = await scanner.scan(S().libraryPaths)
      return { ...lastScan, links: store.links }
    },
    'library:get': async () => (lastScan ? { ...lastScan, links: store.links } : h['library:scan']()),
    'library:link': async ({ localKey, mediaId }) => (store.setLink(localKey, mediaId), true),
    'library:match': async ({ title, mode }) => {
      if (isDemo()) {
        const m = demo.MEDIA.find((x) => x.title.romaji.toLowerCase() === title.toLowerCase())
        return m ? { media: m, score: 1 } : null
      }
      try {
        return await al.match(title, mode)
      } catch (e) {
        if (e.code === 'OFFLINE') return null
        throw e
      }
    },
    'library:pages': async ({ file }) => {
      if (!isAllowed(file.path)) throw new Error('Path is outside your library folders')
      return scanner.chapterPages(file)
    },
    'epub:open': async ({ path: p }) => (assertAllowed(p), epub.openEpub(p)),
    'epub:chapter': async ({ path: p, href }) => (assertAllowed(p), epub.chapterHtml(p, href, zipUrl)),

    // ---- online sources ----------------------------------------------------------------------------------------
    'sources:list': async () => Object.values(sources).map((s) => ({ id: s.id, name: s.name, enabled: !!S().sources[s.id] })),
    'sources:search': ({ source, query }) => sources[source].search(query),
    'sources:chapters': ({ source, id }) => sources[source].chapters(id),
    'sources:pages': ({ source, id }) => sources[source].pages(id),

    // ---- extensions (Aniyomi/Mihon APKs, run by the AnymeX bridge JAR) -------------------------------------------
    'ext:status': () => ext.status(),
    'ext:progress': () => ({ ...ext.runtime.state }),
    'ext:setup': ({ force } = {}) => ext.ensure({ force }),
    'ext:setJava': async ({ javaPath }) => (store.patchSettings({ extensions: { javaPath: String(javaPath || '') } }), ext.stop(), ext.status()),
    'ext:accept': async () => (store.patchSettings({ extensions: { acceptedRisk: true } }), true),
    'ext:repos': async () => ext.repos(),
    'ext:repoAdd': ({ url }) => ext.addRepo(url),
    'ext:repoRemove': ({ url }) => ext.removeRepo(url),
    'ext:available': ({ type }) => ext.available(type),
    'ext:installed': () => ext.loadInstalled(true),
    'ext:install': (a) => {
      if (!S().extensions.acceptedRisk) throw new Error('Confirm the extension warning first')
      return ext.install(a)
    },
    'ext:uninstall': (a) => ext.uninstall(a),
    'ext:browse': (a) => ext.browse(a),
    'ext:detail': (a) => ext.detail(a),
    'ext:pages': (a) => ext.pages(a),
    'ext:videos': (a) => ext.videos(a),
    'ext:filters': (a) => ext.filters(a),
    'ext:autoMatch': (a) => ext.autoMatch(a),
    'ext:chapterText': (a) => ext.chapterText(a),
    'ext:prefs': ({ sourceId }) => ext.js.prefs(sourceId),
    'ext:setPref': ({ sourceId, key, value }) => ext.js.setPref(sourceId, key, value),
    // Turns an extension video into URLs the built-in player can load (headers applied by our local proxy).
    'ext:stream': ({ video }) => ({
      url: streamUrl(video.url, video.headers),
      hls: /\.m3u8(\?|#|$)/i.test(video.url),
      subtitles: (video.subtitles || []).map((t) => ({ label: t.label, url: streamUrl(t.url, video.headers) })),
      // Sources that keep the sound in its own file (Mangayomi `audios`, Aniyomi `audioTracks`): the player plays it alongside the video.
      audios: (video.audios || []).map((t) => ({ label: t.label || '', url: streamUrl(t.url, video.headers), hls: /\.m3u8(\?|#|$)/i.test(t.url) })),
    }),
    'ext:stop': async () => (ext.stop(), true),

    // ---- system ------------------------------------------------------------------------------------------------
    'system:volume': ({ delta }) => sysvolume.change(delta),
    'player:mpv': ({ file }) => (isAllowed(file) ? launchMpv(['--force-window=yes', ...mpvLangArgs(), file]) : { error: 'Path is outside your library folders' }),
    // Online (extension) video: headers such as Referer/User-Agent are passed through to mpv.
    'ext:streamLog': () => require('./serve').streamLog.slice(-30),
    'ext:mpv': ({ url, headers = {}, subtitles = [], audios = [], title }) => {
      if (!/^https?:\/\//i.test(url || '')) return { error: 'Not a web video address' }
      const args = ['--force-window=yes', ...mpvLangArgs()]
      for (const [k, v] of Object.entries(headers)) {
        if (/[\r\n]/.test(k + v)) continue
        if (/^user-agent$/i.test(k)) args.push('--user-agent=' + v)
        else if (/^referer$/i.test(k)) args.push('--referrer=' + v)
        else args.push('--http-header-fields-append=' + k + ': ' + v)
      }
      for (const t of subtitles) if (/^https?:\/\//i.test(t.url || '')) args.push('--sub-file=' + t.url)
      for (const t of audios) if (/^https?:\/\//i.test(t.url || '')) args.push('--audio-file=' + t.url)
      if (title) args.push('--force-media-title=' + String(title).replace(/[\r\n]/g, ' '))
      return launchMpv([...args, url])
    },

    'cache:clear': async () => (store.cache.clear(), true),
    // ---- 缓存管理（设置页 > 数据与备份 > 缓存管理）--------------------------------
    // 每桶的条目数与占用大小，按项目分开管理。
    'cache:stats': async () => {
      const buckets = store.content.stats()
      return {
        buckets,
        total: {
          entries: buckets.reduce((n, b) => n + b.entries, 0),
          bytes: buckets.reduce((n, b) => n + b.bytes, 0),
        },
      }
    },
    // 只清某一桶；bucket 为空则全清
    'cache:clearBucket': async ({ bucket } = {}) => {
      if (!bucket) return { cleared: store.content.clearAll() }
      const n = store.content.clearBucket(bucket)
      store.cache.clear()
      return { cleared: n, bucket }
    },
    'dialog:folder': async () => {
      const p = await dialogs.folder?.()
      return p || null
    },
    'dialog:file': async ({ kind }) => {
      const p = await dialogs.file?.(kind)
      if (p) opened.add(p)
      return p || null
    },
    'app:openDataDir': async () => (dialogs.openDataDir?.(), true),
    // ---- favourites, categories, history, stats ----------------------------------------------------------------
    'fav:list': async () => ({ categories: store.favourites.categories, items: Object.values(store.favourites.items) }),
    'fav:set': async ({ item, cats }) => (store.setFavourite(item, cats), { items: Object.values(store.favourites.items) }),
    'fav:categories': async ({ categories }) => {
      const clean = (categories || []).filter((c) => c?.id && String(c.name || '').trim()).map((c) => ({ id: String(c.id), name: String(c.name).trim().slice(0, 40) }))
      if (!clean.length) throw new Error('Keep at least one category')
      store.setCategories(clean)
      return { categories: store.favourites.categories }
    },
    'history:list': async () => Object.values(store.history).sort((a, b) => b.at - a.at).slice(0, 500),
    'history:add': async ({ entry }) => {
      if (S().incognito || !entry?.key) return false
      store.addHistory(entry)
      return true
    },
    'history:remove': async ({ key }) => store.removeHistory(key),
    'history:clear': async () => store.removeHistory(null),
    'stats:get': async () => {
      const day = (t) => new Date(t).toISOString().slice(0, 10)
      const byDay = {}, byMode = { anime: 0, manga: 0, novel: 0 }
      for (const a of store.activity) { byDay[day(a.t)] = (byDay[day(a.t)] || 0) + a.n; byMode[a.mode] = (byMode[a.mode] || 0) + a.n }
      let streak = 0
      for (let t = Date.now(); byDay[day(t)]; t -= 86400000) streak++
      if (!streak) for (let t = Date.now() - 86400000; byDay[day(t)]; t -= 86400000) streak++ // today may not have started yet
      const titles = Object.values(store.history)
      return { byDay, byMode, total: store.activity.length, streak, titles: titles.length, favourites: Object.keys(store.favourites.items).length, top: titles.sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 5) }
    },
    ...cloud.handlers,
    'backup:export': async () => ({ settings: store.publicSettings(), progress: store.progress, links: store.links, favourites: store.favourites, history: store.history, activity: store.activity, exportedAt: new Date().toISOString() }),
    'backup:importAndroid': async ({ b64 }) => {
      const { convertBuffer } = require('./android-backup')
      const { favourites, history, report } = await convertBuffer(Buffer.from(String(b64 || ''), 'base64'))
      await h['backup:import']({ data: { favourites, history } })
      return report
    },
    'backup:import': async ({ data }) => {
      if (data.progress) Object.assign(store.progress, data.progress)
      if (data.links) Object.assign(store.links, data.links)
      if (data.favourites) {
        const ids = new Set(store.favourites.categories.map((c) => c.id))
        for (const c of data.favourites.categories || []) if (!ids.has(c.id)) store.favourites.categories.push(c)
        Object.assign(store.favourites.items, data.favourites.items || {})
        store._later('favourites', () => store.favourites)
      }
      if (data.history) { Object.assign(store.history, data.history); store._later('history', () => store.history) }
      if (Array.isArray(data.activity) && !store.activity.length) { store.activity = data.activity; store._later('activity', () => store.activity) }
      if (data.settings) {
        const s = JSON.parse(JSON.stringify(data.settings))
        for (const t of Object.values(s.trackers || {})) delete t.connected
        delete s.trackers // never import accounts
        store.patchSettings(s)
      }
      store.flush()
      return true
    },
  }

  // Same Sub/Dub choice as the built-in player: Sub = original audio + subtitles in your language, Dub = English audio, no subtitles.
  const MPV_LANGS = { en: 'eng,en', es: 'spa,es', pt: 'por,pt', fr: 'fre,fra,fr', de: 'ger,deu,de', it: 'ita,it', ar: 'ara,ar', ru: 'rus,ru', id: 'ind,id', tr: 'tur,tr', vi: 'vie,vi', th: 'tha,th', pl: 'pol,pl', zh: 'chi,zho,zh', ko: 'kor,ko', ja: 'jpn,ja' }
  const mpvLangArgs = () => {
    const pl = S().player || {}
    if (pl.audio === 'dub') return ['--alang=eng,en', '--sid=no']
    const sl = pl.subLang || 'en'
    return ['--alang=jpn,ja,jp', ...(sl === 'off' ? ['--sid=no'] : [`--slang=${MPV_LANGS[sl] || sl}`])]
  }

  // On Windows mpv is rarely on PATH: look next to the app (resources/mpv), then in the usual per-user and package-manager locations.
  function resolveMpv() {
    const set = S().player.mpvPath || 'mpv'
    if (process.platform !== 'win32' || set !== 'mpv') return set
    const env = process.env
    const spots = [
      process.resourcesPath && path.join(process.resourcesPath, 'mpv', 'mpv.exe'),
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'mpv', 'mpv.exe'),
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'mpv.exe'),
      env.ProgramFiles && path.join(env.ProgramFiles, 'mpv', 'mpv.exe'),
      env.USERPROFILE && path.join(env.USERPROFILE, 'scoop', 'shims', 'mpv.exe'),
      env.ProgramData && path.join(env.ProgramData, 'chocolatey', 'bin', 'mpv.exe'),
    ].filter(Boolean)
    return spots.find((f) => fs.existsSync(f)) || 'mpv'
  }
  const MPV_HINT = process.platform === 'win32'
    ? 'mpv was not found. Install it from mpv.io (or `choco install mpv` / `scoop install mpv`), or set its path in Settings > Player.'
    : 'mpv was not found. Install it (e.g. `sudo pacman -S mpv`) or set its path in Settings > Player.'

  function launchMpv(args) {
    return new Promise((resolve) => {
      const p = spawn(resolveMpv(), args, { detached: true, stdio: 'ignore' })
      p.once('error', (e) => resolve({ error: e.code === 'ENOENT' ? MPV_HINT : e.message }))
      p.once('spawn', () => (p.unref(), resolve({ ok: true })))
    })
  }

  // A path is servable if it lives under a library folder or was picked through a dialog.
  function isAllowed(p) {
    if (!p) return false
    let real
    try {
      real = fs.realpathSync(p)
    } catch {
      return false
    }
    if (opened.has(p) || opened.has(real)) return true
    return Object.values(S().libraryPaths)
      .flat()
      .some((root) => {
        try {
          const r = fs.realpathSync(root)
          return real === r || real.startsWith(r + path.sep)
        } catch {
          return false
        }
      })
  }
  const assertAllowed = (p) => {
    if (!isAllowed(p)) throw new Error('Path is outside your library folders')
  }

  async function call(channel, args = {}) {
    try {
      const fn = Object.hasOwn(h, channel) && h[channel]
      if (!fn) throw new Error('Unknown channel: ' + channel)
      return { ok: true, value: await fn(args || {}) }
    } catch (e) {
      return { ok: false, error: serialise(e) }
    }
  }

  return { call, isAllowed, allow: (p) => opened.add(p), handlers: h, ext, shutdown: () => (cloud.shutdown(), ext.stopAll()), cloud }
}

module.exports = { createApi }
