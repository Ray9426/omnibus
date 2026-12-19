'use strict'
// Bangumi 适配（https://api.bgm.tv v0）。
// 收藏类型：1 想看 2 看过 3 在看 4 搁置 5 抛弃；条目类型：1 书籍 2 动画。
// 书籍（subject_type=1）用条目详情的 platform（漫画 / 小说 / 画集…）区分漫画与轻小说。
// 动画进度：v0 的收藏接口不能直接写 ep_status，要先把正片章节标为「看过」（PATCH .../episodes）。
const { TrackerError, clampInt, clampScore, requestJson, mapLimit, chunks } = require('./util')
const { similarity } = require('../anilist')

const BASE = 'https://api.bgm.tv'
const UA = 'Omnibus-W/0.2 (Windows; personal use)'

const BGM_STATUS = { planned: 1, completed: 2, current: 3, onhold: 4, dropped: 5 }
const FROM_BGM = { 1: 'planned', 2: 'completed', 3: 'current', 4: 'onhold', 5: 'dropped' }
const BOOK = 1
const ANIME = 2
const DAY = 24 * 3600 * 1000

const coverOf = (images) => images?.large || images?.common || images?.medium || images?.small || images?.grid || ''

function createBangumi({ getToken = () => '', getUser = () => null, fetchImpl = globalThis.fetch, cache } = {}) {
  async function cached(key, ttl, fn) {
    if (cache) {
      const hit = cache.get(key)
      if (hit !== undefined) return hit
    }
    const val = await fn()
    if (cache) cache.set(key, val, ttl)
    return val
  }

  async function req(path, { method = 'GET', body, auth = false, query } = {}) {
    const url = new URL(BASE + path)
    for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, String(v))
    const headers = { 'User-Agent': UA, Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (auth) {
      if (!getToken()) throw new TrackerError('还没有连接 Bangumi 账号', 'AUTH')
      headers.Authorization = 'Bearer ' + getToken()
    }
    return requestJson(fetchImpl, url.toString(), { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
  }

  const detailOf = (id) => cached('bgm:subject:' + id, 6 * 3600 * 1000, () => req('/v0/subjects/' + id))

  const episodesOf = (id) =>
    cached('bgm:eps:' + id, 6 * 3600 * 1000, async () => {
      const all = []
      for (let offset = 0; offset < 5000; offset += 100) {
        const page = await req('/v0/episodes', { query: { subject_id: id, type: 0, limit: 100, offset } })
        const data = page?.data || []
        all.push(...data)
        if (data.length < 100) break
      }
      return all
        .filter((e) => e.type === 0)
        .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0))
        .map((e) => e.id)
        .filter((x) => x != null)
    })

  async function viewer() {
    const me = await req('/v0/me', { auth: true })
    return {
      id: me.id,
      name: me.nickname || me.username || String(me.id),
      username: me.username || '',
      avatar: me.avatar?.large || me.avatar?.medium || '',
    }
  }

  async function list(mode = 'anime') {
    const user = getUser()
    if (!user || !user.username) throw new TrackerError('还没有连接 Bangumi 账号', 'AUTH')
    const subjectType = mode === 'anime' ? ANIME : BOOK
    const rows = []
    for (let offset = 0; offset < 10000; offset += 50) {
      const page = await req(`/v0/users/${encodeURIComponent(user.username)}/collections`, {
        query: { subject_type: subjectType, limit: 50, offset },
      })
      const data = page?.data || []
      rows.push(...data)
      if (data.length < 50 || offset + 50 >= (page?.total || 0)) break
    }

    // 书籍条目没有平台字段，逐条看详情（有缓存）；网络失败时退回按漫画处理，至少不丢收藏。
    let platforms = null
    if (mode !== 'anime') {
      platforms = await mapLimit(rows, 4, async (c) => {
        try {
          return (await detailOf(c.subject_id))?.platform || ''
        } catch {
          return ''
        }
      })
    }

    const out = []
    rows.forEach((c, i) => {
      const s = c.subject || {}
      if (mode !== 'anime') {
        const platform = platforms[i] || ''
        const isNovel = platform.includes('小说')
        const isManga = platform ? platform.includes('漫画') : true
        if (mode === 'novel' ? !isNovel : !isManga) return
      }
      out.push({
        id: c.subject_id,
        title: s.name_cn || s.name || `#${c.subject_id}`,
        titleNative: s.name || '',
        cover: coverOf(s.images),
        total: Number(s.eps) || 0,
        status: FROM_BGM[c.type] || 'current',
        progress: Math.max(0, Number(c.ep_status) || 0),
        score: clampScore(c.rate),
      })
    })
    return out
  }

  // 把本地的状态/进度/评分写到 Bangumi。返回规范化后的远端结果。
  async function push({ id, mode = 'anime', status, progress, score }) {
    const subjectId = Number(id)
    const type = BGM_STATUS[status] || 3
    const body = { type }
    if (score != null) body.rate = clampInt(score, 0, 10)
    const prog = Math.max(0, Math.floor(Number(progress) || 0))

    if (mode !== 'anime') {
      body.ep_status = prog
      await req(`/v0/users/-/collections/${subjectId}`, { method: 'POST', auth: true, body })
      return { status, progress: prog, score: body.rate ?? 0 }
    }

    await req(`/v0/users/-/collections/${subjectId}`, { method: 'POST', auth: true, body })
    // 想看 / 搁置 / 抛弃 只改收藏状态，不动单集进度；正在看 / 看过 才把前 N 集标为看过。
    if (type === 3 || type === 2) {
      const eps = await episodesOf(subjectId)
      const done = eps.slice(0, Math.min(prog, eps.length))
      const rest = eps.slice(done.length)
      for (const chunk of chunks(done, 100)) {
        await req(`/v0/users/-/collections/${subjectId}/episodes`, { method: 'PATCH', auth: true, body: { episode_id: chunk, type: 2 } })
      }
      for (const chunk of chunks(rest, 100)) {
        await req(`/v0/users/-/collections/${subjectId}/episodes`, { method: 'PATCH', auth: true, body: { episode_id: chunk, type: 0 } })
      }
    }
    return { status, progress: prog, score: body.rate ?? 0 }
  }

  async function remove(id) {
    await req(`/v0/users/-/collections/${Number(id)}`, { method: 'DELETE', auth: true })
    return true
  }

  // 用标题找最像的 Bangumi 条目；相似度不够返回 null。
  async function find(title, mode = 'anime') {
    const keyword = String(title || '').trim()
    if (!keyword) return null
    const subjectType = mode === 'anime' ? ANIME : BOOK
    const res = await req('/v0/search/subjects', { method: 'POST', query: { limit: 6 }, body: { keyword, filter: { type: [subjectType] } } })
    let best = null
    for (const s of res?.data || []) {
      const names = [s.name_cn, s.name].filter(Boolean)
      const score = Math.max(0, ...names.map((n) => similarity(keyword, n)))
      if (!best || score > best.score) best = { id: s.id, score }
    }
    if (!best || best.score < 0.6) return null
    if (mode !== 'anime') {
      // 小说和漫画在 Bangumi 都是「书籍」，再按平台确认一次，避免配错。
      try {
        const platform = (await detailOf(best.id))?.platform || ''
        if (mode === 'novel' && !platform.includes('小说')) return null
        if (mode === 'manga' && !platform.includes('漫画')) return null
      } catch {
        /* 查不到详情就信任搜索结果 */
      }
    }
    return { id: best.id }
  }

  return { id: 'bangumi', name: 'Bangumi', viewer, list, push, remove, find }
}

module.exports = { createBangumi, BGM_STATUS, FROM_BGM }