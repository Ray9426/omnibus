'use strict'
// MyAnimeList 适配（https://api.myanimelist.net/v2）。
// 列表 / 改进度需要用户自己的 OAuth 访问令牌（Authorization: Bearer）；按标题搜索走公共 Client ID。
// 动画列表 = /users/@me/animelist；漫画与轻小说都在 /users/@me/mangalist，用 media_type 区分（light_novel = 轻小说）。
const { TrackerError, clampInt, clampScore, requestJson } = require('./util')
const { similarity } = require('../anilist')
const { MAL_CLIENT_ID } = require('../metadata')

const BASE = 'https://api.myanimelist.net/v2'

const FROM_MAL = {
  watching: 'current', reading: 'current',
  completed: 'completed',
  on_hold: 'onhold',
  dropped: 'dropped',
  plan_to_watch: 'planned', plan_to_read: 'planned',
}
const TO_MAL = {
  anime: { current: 'watching', completed: 'completed', onhold: 'on_hold', dropped: 'dropped', planned: 'plan_to_watch' },
  manga: { current: 'reading', completed: 'completed', onhold: 'on_hold', dropped: 'dropped', planned: 'plan_to_read' },
}

function createMal({ getToken = () => '', getClientId = () => '', fetchImpl = globalThis.fetch } = {}) {
  async function req(pathOrUrl, { method = 'GET', auth = false, form, client = false } = {}) {
    const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : BASE + pathOrUrl
    const headers = { Accept: 'application/json' }
    if (auth) {
      if (!getToken()) throw new TrackerError('还没有连接 MyAnimeList 账号', 'AUTH')
      headers.Authorization = 'Bearer ' + getToken()
    } else if (client) {
      headers['X-MAL-CLIENT-ID'] = getClientId() || MAL_CLIENT_ID
    }
    let body
    if (form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      body = new URLSearchParams(Object.entries(form).map(([k, v]) => [k, String(v)])).toString()
    }
    return requestJson(fetchImpl, url, { method, headers, body })
  }

  async function viewer() {
    const me = await req('/users/@me', { auth: true })
    return { id: me.id, name: me.name || String(me.id), avatar: me.picture || '' }
  }

  async function list(mode = 'anime') {
    const anime = mode === 'anime'
    const fields = anime
      ? 'list_status{status,score,num_episodes_watched},main_picture,alternative_titles,media_type,num_episodes'
      : 'list_status{status,score,num_chapters_read,num_volumes_read},main_picture,alternative_titles,media_type,num_chapters'
    let url = `/users/@me/${anime ? 'animelist' : 'mangalist'}?fields=${encodeURIComponent(fields)}&limit=1000&nsfw=true`
    const out = []
    let guard = 0
    while (url && guard++ < 50) {
      const page = await req(url, { auth: true })
      for (const row of page?.data || []) {
        const node = row.node || {}
        const ls = row.list_status || {}
        if (!anime) {
          const type = node.media_type || ''
          if (mode === 'novel' ? type !== 'light_novel' : type === 'light_novel') continue
        }
        out.push({
          id: node.id,
          title: node.title || `#${node.id}`,
          titleNative: node.alternative_titles?.ja || '',
          cover: node.main_picture?.large || node.main_picture?.medium || '',
          total: Number(anime ? node.num_episodes : node.num_chapters) || 0,
          status: FROM_MAL[ls.status] || 'current',
          progress: Math.max(0, Number(anime ? ls.num_episodes_watched : ls.num_chapters_read) || 0),
          score: clampScore(ls.score),
        })
      }
      url = page?.paging?.next || ''
    }
    return out
  }

  async function push({ id, mode = 'anime', status, progress, score }) {
    const anime = mode === 'anime'
    const form = { status: (TO_MAL[anime ? 'anime' : 'manga'])[status] || (anime ? 'watching' : 'reading') }
    if (score != null) form.score = clampInt(score, 0, 10)
    const prog = Math.max(0, Math.floor(Number(progress) || 0))
    form[anime ? 'num_watched_episodes' : 'num_chapters_read'] = prog
    await req(`/${anime ? 'anime' : 'manga'}/${Number(id)}/my_list_status`, { method: 'PATCH', auth: true, form })
    return { status, progress: prog, score: form.score ?? 0 }
  }

  async function remove(id, mode = 'anime') {
    await req(`/${mode === 'anime' ? 'anime' : 'manga'}/${Number(id)}/my_list_status`, { method: 'DELETE', auth: true })
    return true
  }

  async function find(title, mode = 'anime') {
    const keyword = String(title || '').trim()
    if (!keyword) return null
    const anime = mode === 'anime'
    const q = new URLSearchParams({
      q: keyword, limit: '6',
      fields: anime ? 'id,title,alternative_titles,num_episodes' : 'id,title,alternative_titles,media_type,num_chapters',
    })
    let page
    try {
      page = await req(`/${anime ? 'anime' : 'manga'}?${q}`, { client: true })
    } catch (e) {
      // 公共搜索不可用时（没配 Client ID / 被限流）不阻断同步，只当作没匹配到。
      if (e.code === 'AUTH' || e.code === 'HTTP' || e.code === 'BAD') return null
      throw e
    }
    let best = null
    for (const row of page?.data || []) {
      const node = row.node || {}
      if (!anime) {
        const type = node.media_type || ''
        if (mode === 'novel' ? type !== 'light_novel' : type === 'light_novel') continue
      }
      const alt = node.alternative_titles || {}
      const names = [node.title, alt.en, alt.ja, ...(alt.synonyms || [])].filter(Boolean)
      const score = Math.max(0, ...names.map((n) => similarity(keyword, n)))
      if (!best || score > best.score) best = { id: node.id, score }
    }
    return best && best.score >= 0.6 ? { id: best.id } : null
  }

  return { id: 'mal', name: 'MyAnimeList', viewer, list, push, remove, find }
}

module.exports = { createMal, FROM_MAL, TO_MAL }