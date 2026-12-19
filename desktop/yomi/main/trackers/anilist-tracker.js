'use strict'
// AniList 适配：把上游 main/anilist.js 的 AniList 客户端包成和 Bangumi / MAL 一样的统一接口。
// 状态：CURRENT / REPEATING → current，PLANNING → planned，COMPLETED → completed，PAUSED → onhold，DROPPED → dropped。
const { TrackerError, clampScore } = require('./util')

const FROM_ANILIST = { CURRENT: 'current', REPEATING: 'current', PLANNING: 'planned', COMPLETED: 'completed', PAUSED: 'onhold', DROPPED: 'dropped' }
const TO_ANILIST = { current: 'CURRENT', planned: 'PLANNING', completed: 'COMPLETED', onhold: 'PAUSED', dropped: 'DROPPED' }

function createAniListTracker({ client, getUser = () => null } = {}) {
  const inMode = (media, mode) => (mode === 'novel' ? media?.format === 'NOVEL' : mode === 'manga' ? media?.format !== 'NOVEL' : true)

  async function viewer() {
    const u = await client.viewer()
    return { id: u.id, name: u.name || String(u.id), avatar: u.avatar?.large || u.avatar?.medium || '' }
  }

  async function list(mode = 'anime') {
    const user = getUser()
    if (!user || user.id == null) throw new TrackerError('还没有连接 AniList 账号', 'AUTH')
    const entries = await client.userList(user.id, mode === 'anime' ? 'ANIME' : 'MANGA')
    const out = []
    for (const e of entries) {
      const m = e.media || {}
      if (!inMode(m, mode)) continue
      const total = mode === 'anime' ? Number(m.episodes) || 0 : Number(m.chapters) || Number(m.volumes) || 0
      out.push({
        id: m.id ?? e.mediaId,
        title: m.title?.userPreferred || m.title?.romaji || m.title?.native || `#${e.mediaId}`,
        titleNative: m.title?.native || '',
        cover: m.coverImage?.extraLarge || m.coverImage?.large || '',
        total,
        status: FROM_ANILIST[e.status] || 'current',
        progress: Math.max(0, Number(e.progress) || 0),
        score: clampScore(e.score),
      })
    }
    return out
  }

  async function push({ id, status, progress, score }) {
    const st = TO_ANILIST[status] || 'CURRENT'
    const prog = Math.max(0, Math.floor(Number(progress) || 0))
    const saved = await client.saveEntry({ mediaId: Number(id), status: st, progress: prog, score: score != null ? Number(score) || 0 : undefined })
    return { status: FROM_ANILIST[saved?.status] || status, progress: saved?.progress ?? prog, score: saved?.score != null ? clampScore(saved.score) : Number(score) || 0 }
  }

  async function remove(id) {
    const entry = await client.entryFor(Number(id))
    if (!entry || entry.id == null) return true
    await client.deleteEntry(entry.id)
    return true
  }

  async function find(title, mode = 'anime') {
    const hit = await client.match(String(title || '').trim(), mode)
    return hit && hit.media ? { id: hit.media.id } : null
  }

  return { id: 'anilist', name: 'AniList', viewer, list, push, remove, find }
}

module.exports = { createAniListTracker, FROM_ANILIST, TO_ANILIST }