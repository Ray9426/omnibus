'use strict'
// Bangumi 目录客户端（https://api.bgm.tv v0 + 网页短评）：发现、搜索、条目详情。
// 只读公开数据，不需要登录；带 User-Agent（Bangumi 要求）。
const { requestJson } = require('../trackers/util')

const BASE = 'https://api.bgm.tv'
const WEB = 'https://bgm.tv'
const UA = 'Omnibus-W/0.2 (Windows; personal use)'
const MIN = 60 * 1000
const HOUR = 60 * MIN

const SUBJECT_ANIME = 2
const SUBJECT_BOOK = 1
const PAGE_SIZE = 20

const httpsUrl = (u) => {
  const s = typeof u === 'string' ? u.trim() : ''
  if (!s) return ''
  if (s.startsWith('//')) return 'https:' + s
  return s.replace(/^http:\/\//i, 'https://')
}
const coverOf = (images) => httpsUrl(images?.large || images?.common || images?.medium || images?.small || images?.grid || '')

const textOf = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '')

function platformMode(platform) {
  const p = String(platform || '')
  if (p.includes('小说')) return 'novel'
  return 'manga'
}

function modeOfSubject(s) {
  if (s?.type === SUBJECT_ANIME) return 'anime'
  if (s?.type === SUBJECT_BOOK) return platformMode(s.platform)
  return 'anime'
}

// 书籍条目在搜索里动画/漫画/小说混在一起：按 platform 字段筛出当前板块要的那类。
function keepForMode(mode, s) {
  if (mode === 'anime') return s?.type === SUBJECT_ANIME
  if (s?.type !== SUBJECT_BOOK) return false
  const p = String(s.platform || '')
  if (mode === 'novel') return p.includes('小说')
  if (mode === 'manga') return p.includes('漫画')
  return true
}

function card(s, mode) {
  const total = Number(s.eps) || Number(s.total_episodes) || null
  const date = String(s.date || s.air_date || '')
  return {
    provider: 'bangumi',
    id: s.id,
    mode: mode || modeOfSubject(s),
    title: s.name_cn || s.name || `#${s.id}`,
    titleAlt: s.name_cn && s.name && s.name_cn !== s.name ? s.name : '',
    cover: coverOf(s.images),
    score: Number(s.rating?.score) > 0 ? Number(s.rating.score) : null,
    rank: Number(s.rating?.rank) > 0 ? Number(s.rating.rank) : null,
    year: Number(date.slice(0, 4)) || null,
    total: total || null,
    badge: textOf(s.platform),
  }
}

function decodeHtml(s) {
  return String(s || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
    .trim()
}

// 把 bgm.tv/subject/{id}/comments 的网页拆成短评列表（v0 API 没有短评接口）。
function parseComments(html) {
  const src = String(html || '')
  const start = src.indexOf('comment_box')
  const body = start >= 0 ? src.slice(start) : src
  const chunks = body.split('<div class="item clearit"').slice(1)
  const items = []
  for (const raw of chunks) {
    const chunk = raw.split('<div class="item clearit"')[0]
    const user = decodeHtml((chunk.match(/<a href="\/user\/[^"]+" class="l">([\s\S]*?)<\/a>/) || [])[1] || '')
    const textM = chunk.match(/<p class="comment">([\s\S]*?)<\/p>/)
    if (!user && !textM) continue
    const text = decodeHtml(textM ? textM[1] : '')
    if (!text) continue
    const starsM = chunk.match(/starlight\s+stars(\d+)/)
    const statusM = chunk.match(/<small class="grey">\s*([^<@]+?)\s*<\/small>/) // 时间那条带 @，这里排除掉
    const timeM = chunk.match(/<small class="grey">@\s*([^<]+?)<\/small>/)
    const avatarM = chunk.match(/background-image:url\('([^']+)'\)/)
    items.push({
      user,
      avatar: httpsUrl(avatarM ? avatarM[1].replace(/^\/\//, '//') : ''),
      stars: starsM ? Number(starsM[1]) : 0,
      status: decodeHtml(statusM ? statusM[1] : ''),
      time: decodeHtml(timeM ? timeM[1] : ''),
      text,
    })
  }
  const pages = [...src.matchAll(/\?page=(\d+)/g)].map((m) => Number(m[1]))
  const totalPages = Math.max(1, ...(pages.length ? pages : [1]))
  return { items, totalPages }
}

const INFO_KEYS_ORDER = ['中文名', '别名', '话数', '册数', '页数', '出版社', '连载杂志', '文库', '作者', '原作', '作画', '脚本', '导演', '原作', '音乐', '动画制作', '官方网站', '播放电视台', '播放结束', '其他电视台', 'Copyright']

function infoValue(v) {
  if (typeof v === 'string') return v.trim()
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : x?.v || '')).filter(Boolean).join(' / ')
  if (v && typeof v === 'object') return String(v.v || v.k || '').trim()
  return v == null ? '' : String(v)
}

function buildInfo(subject) {
  const out = []
  const seen = new Set()
  const push = (label, value) => {
    const v = textOf(String(value ?? ''))
    if (!v || seen.has(label + v)) return
    seen.add(label + v)
    out.push({ label, value: v })
  }
  const isAnime = subject.type === SUBJECT_ANIME
  push(isAnime ? '放送日期' : '发售日期', subject.date || subject.air_date)
  if (isAnime) push('集数', subject.eps ?? subject.total_episodes)
  else {
    push('话数', subject.eps)
    push('卷数', subject.volumes)
  }
  push('平台', subject.platform)
  for (const box of subject.infobox || []) {
    const label = textOf(box?.key)
    if (!label) continue
    push(label, infoValue(box?.value))
    if (out.length >= 22) break
  }
  return out
}

function createBangumiCatalog({ fetchImpl = globalThis.fetch, cache } = {}) {
  async function cached(key, ttl, fn) {
    if (cache) {
      const hit = cache.get(key)
      if (hit !== undefined) return hit
    }
    const val = await fn()
    if (cache) cache.set(key, val, ttl)
    return val
  }

  async function req(path, { method = 'GET', query, body } = {}) {
    const url = new URL(BASE + path)
    for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, String(v))
    const headers = { 'User-Agent': UA, Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    return requestJson(fetchImpl, url.toString(), { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, timeout: 15000 })
  }

  async function html(path) {
    const url = WEB + path
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 12000)
    let res
    try {
      res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: ctl.signal })
    } catch {
      const e = new Error('网络不可用，连不上服务器')
      e.code = 'OFFLINE'
      throw e
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) {
      const e = new Error(`Bangumi 网页返回 ${res.status}`)
      e.code = res.status === 404 ? 'NOT_FOUND' : 'HTTP'
      throw e
    }
    return res.text()
  }

  function baseFilter(mode) {
    if (mode === 'anime') return { type: [SUBJECT_ANIME] }
    if (mode === 'manga') return { type: [SUBJECT_BOOK], meta_tags: ['漫画'] }
    return { type: [SUBJECT_BOOK], tag: ['轻小说'] } // novel：Bangumi 书籍没有平台筛选，用最常用的「轻小说」标签圈定
  }

  async function searchSubjects(body, { limit = PAGE_SIZE, offset = 0 } = {}) {
    return req('/v0/search/subjects', { method: 'POST', query: { limit, offset }, body })
  }

  async function search({ mode = 'anime', keyword = '', page = 0 } = {}) {
    const q = String(keyword || '').trim()
    if (!q) return { items: [], hasMore: false, total: 0 }
    const limit = PAGE_SIZE
    const offset = Math.max(0, Number(page) || 0) * limit
    const key = `bgmcat:search:${mode}:${q}:${offset}`
    return cached(key, 10 * MIN, async () => {
      // 书籍用板块专属筛选（漫画：公共标签「漫画」；轻小说：标签「轻小说」），比只按 type=1 混搜相关得多
      const filter = baseFilter(mode)
      const res = await searchSubjects({ keyword: q, sort: 'match', filter }, { limit, offset })
      const raw = Array.isArray(res?.data) ? res.data : []
      const items = raw.filter((s) => keepForMode(mode, s)).map((s) => card(s, mode))
      return { items, hasMore: raw.length >= limit && offset + limit < Number(res?.total || 0), total: Number(res?.total) || items.length }
    })
  }

  // tab: hot（热门）/ rank（排行）/ category（分类）/ tag（标签），后两者都按标签筛，topic 传标签名
  async function discover({ mode = 'anime', tab = 'hot', topic = '', page = 0 } = {}) {
    const limit = PAGE_SIZE
    const offset = Math.max(0, Number(page) || 0) * limit
    const tag = String(topic || '').trim()
    const kind = tab === 'rank' ? 'rank' : tab === 'category' || tab === 'tag' || tab === 'topic' ? 'topic' : 'hot'
    const key = `bgmcat:discover:${mode}:${kind}:${tag}:${offset}`
    return cached(key, 15 * MIN, async () => {
      const filter = baseFilter(mode)
      let sort = 'heat'
      if (kind === 'rank') {
        sort = 'rank'
        filter.rank = ['>0'] // 只排有排名的条目，否则会混进一大堆无排名冷门
      }
      if (kind === 'topic') {
        if (!tag) return { items: [], hasMore: false, total: 0 }
        filter.tag = [...(filter.tag || []), tag]
      }
      const res = await searchSubjects({ sort, filter }, { limit, offset })
      const raw = Array.isArray(res?.data) ? res.data : []
      const items = raw.filter((s) => keepForMode(mode, s)).map((s) => card(s, mode))
      return { items, hasMore: raw.length >= limit && offset + limit < Number(res?.total || 0), total: Number(res?.total) || raw.length }
    })
  }

  // 新番时间表：https://api.bgm.tv/calendar 按星期 1~7 分组。
  async function calendar() {
    return cached('bgmcat:calendar', 30 * MIN, async () => {
      const res = await req('/calendar')
      const labels = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
      const days = (Array.isArray(res) ? res : []).map((d) => {
        const weekday = Number(d.weekday?.id) || 0
        const items = (d.items || [])
          .filter((s) => s.type === SUBJECT_ANIME)
          .map((s) => {
            const c = card({ ...s, eps: s.eps ?? null }, 'anime')
            if (!c.cover) c.cover = coverOf(s.images)
            return c
          })
        return { weekday, label: labels[weekday] || d.weekday?.cn || '', items }
      })
      days.sort((a, b) => a.weekday - b.weekday)
      return days
    })
  }

  const detailOf = (id) => cached('bgmcat:subject:' + id, 6 * HOUR, () => req('/v0/subjects/' + id))

  async function comments({ id, page = 1 } = {}) {
    const p = Math.max(1, Number(page) || 1)
    return cached(`bgmcat:comments:${id}:${p}`, 10 * MIN, async () => {
      const res = parseComments(await html(`/subject/${id}/comments?page=${p}`))
      return { items: res.items, page: p, hasMore: p < res.totalPages, totalPages: res.totalPages }
    })
  }

  async function detail({ id, mode = 'anime' } = {}) {
    const sid = Number(id)
    if (!Number.isFinite(sid)) {
      const e = new Error('条目编号不对')
      e.code = 'BAD'
      throw e
    }
    // 六个请求一起发（api.bgm.tv 与 bgm.tv 首次连接各要几秒，串行会白等一遍）
    const subjectP = detailOf(sid)
    const othersP = Promise.allSettled([
      cached('bgmcat:chars:' + sid, 6 * HOUR, () => req(`/v0/subjects/${sid}/characters`)),
      cached('bgmcat:persons:' + sid, 6 * HOUR, () => req(`/v0/subjects/${sid}/persons`)),
      cached('bgmcat:rels:' + sid, 6 * HOUR, () => req(`/v0/subjects/${sid}/subjects`)),
      cached('bgmcat:eps2:' + sid, 6 * HOUR, () => req('/v0/episodes', { query: { subject_id: sid, type: 0, limit: 200, offset: 0 } })),
      comments({ id: sid, page: 1 }).catch(() => ({ items: [], page: 1, hasMore: false, totalPages: 1 })),
    ])
    const subject = await subjectP
    const settled = await othersP
    const val = (i, fallback) => (settled[i].status === 'fulfilled' && settled[i].value != null ? settled[i].value : fallback)

    const charsRaw = val(0, [])
    const personsRaw = val(1, [])
    const relsRaw = val(2, [])
    const epsRes = val(3, { data: [] })
    const commentsData = val(4, { items: [], page: 1, hasMore: false, totalPages: 1 })

    const realMode = modeOfSubject(subject) || mode
    const isAnime = subject.type === SUBJECT_ANIME
    const characters = (Array.isArray(charsRaw) ? charsRaw : []).slice(0, 30).map((c) => ({
      name: textOf(c.name),
      relation: textOf(c.relation),
      image: coverOf(c.images),
      actors: (c.actors || []).slice(0, 3).map((a) => ({ name: textOf(a.name), image: coverOf(a.images) })),
    }))
    const staff = (Array.isArray(personsRaw) ? personsRaw : []).slice(0, 40).map((p) => ({
      name: textOf(p.name),
      relation: textOf(p.relation),
      image: coverOf(p.images),
    }))
    const relations = (Array.isArray(relsRaw) ? relsRaw : []).map((r) => ({
      provider: 'bangumi',
      id: r.id,
      type: r.type,
      title: r.name_cn || r.name || `#${r.id}`,
      titleAlt: r.name_cn && r.name && r.name_cn !== r.name ? r.name : '',
      cover: coverOf(r.images),
      relation: textOf(r.relation),
      mode: r.type === SUBJECT_ANIME ? 'anime' : r.type === SUBJECT_BOOK ? 'book' : '',
    }))
    const epsRaw = Array.isArray(epsRes?.data) ? epsRes.data : []
    const episodes = epsRaw
      .filter((e) => e.type === 0 || e.type == null)
      .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0))
      .map((e) => ({
        id: e.id,
        sort: Number(e.sort) || 0,
        title: e.name_cn || e.name || `第 ${e.sort || '?'} 话`,
        titleAlt: e.name_cn && e.name && e.name_cn !== e.name ? e.name : '',
        airDate: textOf(e.airdate),
        duration: textOf(e.duration),
        desc: textOf(e.desc),
      }))

    const tags = (subject.tags || []).slice(0, 20).map((t) => ({ name: textOf(t.name), count: Number(t.count) || 0 }))

    return {
      provider: 'bangumi',
      id: sid,
      mode: realMode,
      title: subject.name_cn || subject.name || `#${sid}`,
      titleAlt: [subject.name_cn && subject.name && subject.name_cn !== subject.name ? subject.name : '', subject.name_cn ? '' : subject.name].filter(Boolean),
      cover: coverOf(subject.images),
      score: Number(subject.rating?.score) > 0 ? Number(subject.rating.score) : null,
      scoreCount: Number(subject.rating?.total) || 0,
      ratingCounts: subject.rating?.count || null,
      rank: Number(subject.rating?.rank) > 0 ? Number(subject.rating.rank) : null,
      total: Number(subject.eps) || Number(subject.total_episodes) || null,
      volumes: Number(subject.volumes) || null,
      date: textOf(subject.date || subject.air_date),
      platform: textOf(subject.platform),
      tags,
      genres: tags.map((t) => t.name),
      isAdult: tags.some((t) => /r-?18|nsfw|18禁|里番|成人|色情/i.test(t.name)) || /r-?18|18禁/i.test(subject.name || ''),
      statusRaw: '',
      summary: textOf(subject.summary),
      info: buildInfo(subject),
      characters,
      characterTotal: Array.isArray(charsRaw) ? charsRaw.length : 0,
      staff,
      staffTotal: Array.isArray(personsRaw) ? personsRaw.length : 0,
      relations,
      episodes,
      episodeTotal: Number(epsRes?.total) || episodes.length,
      comments: commentsData,
      isAnime,
      sourceUrl: `${WEB}/subject/${sid}`,
    }
  }

  return { id: 'bangumi', name: 'Bangumi', search, discover, calendar, detail, comments }
}

module.exports = { createBangumiCatalog, parseComments, buildInfo, keepForMode, card, decodeHtml }