'use strict'
// 追踪账号中心：Bangumi / AniList / MAL 三个适配器 + 当前启用哪一家（trackers.active = local | bangumi | anilist | mal）。
// 令牌只存在主进程的 settings.json 里，界面只能拿到 connected / user。
const { TrackerError } = require('./util')
const { createBangumi } = require('./bangumi')
const { createMal } = require('./mal')
const { createAniListTracker } = require('./anilist-tracker')

function createTrackerHub({ store, fetchImpl = globalThis.fetch, al } = {}) {
  // 校验令牌期间用的临时令牌：验证通过前不写进 settings，避免界面上短暂出现「已连接」
  let override = null // { provider, token }
  const tokenOf = (provider) =>
    override && override.provider === provider ? override.token : store.settings.trackers[provider].token

  const providers = {
    bangumi: createBangumi({
      getToken: () => tokenOf('bangumi'),
      getUser: () => store.settings.trackers.bangumi.user,
      fetchImpl,
      cache: store.cache,
    }),
    anilist: createAniListTracker({ client: al, getUser: () => store.settings.trackers.anilist.user }),
    mal: createMal({
      getToken: () => tokenOf('mal'),
      getClientId: () => store.settings.trackers.mal.clientId,
      fetchImpl,
    }),
  }
  const IDS = Object.keys(providers)

  const active = () => {
    const a = store.settings.trackers.active
    return IDS.includes(a) ? a : 'local'
  }

  function status() {
    const out = {}
    for (const id of IDS) {
      const t = store.settings.trackers[id] || {}
      out[id] = { id, name: providers[id].name, connected: !!t.token, user: t.user || null }
    }
    return { active: active(), providers: out }
  }

  function setActive(provider) {
    if (provider !== 'local' && !IDS.includes(provider)) throw new TrackerError('未知的追踪来源', 'BAD')
    store.patchSettings({ trackers: { active: provider } })
    return status()
  }

  async function login(provider, { token, clientId } = {}) {
    if (!IDS.includes(provider)) throw new TrackerError('未知的追踪来源', 'BAD')
    const t = String(token || '').trim()
    if (!t) throw new TrackerError('请先粘贴访问令牌', 'BAD')
    const nextClientId = clientId != null && String(clientId).trim() ? String(clientId).trim() : null

    if (provider !== 'anilist') {
      // Bangumi / MAL：先用临时令牌验证，成功后才写入设置
      override = { provider, token: t }
      try {
        const user = await providers[provider].viewer()
        override = null
        store.patchSettings({ trackers: { [provider]: { token: t, user, ...(nextClientId ? { clientId: nextClientId } : {}) } } })
        store.cache.clear()
        return user
      } catch (e) {
        override = null
        store.cache.clear()
        throw e
      }
    }

    // AniList 客户端读取的是 settings 里的令牌：先写入，失败再回滚
    const cur = store.settings.trackers.anilist
    const prev = { token: cur.token, user: cur.user, clientId: cur.clientId }
    store.patchSettings({ trackers: { anilist: { token: t, ...(nextClientId ? { clientId: nextClientId } : {}) } } })
    try {
      const user = await providers.anilist.viewer()
      store.patchSettings({ trackers: { anilist: { user } } })
      store.cache.clear()
      return user
    } catch (e) {
      const restore = { token: prev.token || '', user: prev.user || null }
      if (prev.clientId !== undefined) restore.clientId = prev.clientId
      store.patchSettings({ trackers: { anilist: restore } })
      store.cache.clear()
      throw e
    }
  }

  function logout(provider) {
    if (!IDS.includes(provider)) throw new TrackerError('未知的追踪来源', 'BAD')
    store.patchSettings({ trackers: { [provider]: { token: '', user: null } } })
    store.cache.clear()
    return status()
  }

  return { ids: IDS, providers, get: (id) => providers[id], active, status, setActive, login, logout }
}

module.exports = { createTrackerHub }