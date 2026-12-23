'use strict'
// Every operation the UI can request. No Electron imports here, so the same handlers run under
// Electron IPC (main.js), the browser dev harness (tools/dev-server.js) and the test-suite.
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const { createClient, modeFilter } = require('./anilist')
const metadataLib = require('./metadata')
const demo = require('./demo')
const scanner = require('./scanner')
const epub = require('./epub')
const mangadex = require('./sources/mangadex')
const extensionsManager = require('./extensions/manager')
const sysvolume = require('./sysvolume')
const cloudSync = require('./sync')
const { Library, syncLibrary } = require('./library')
const { createTrackerHub } = require('./trackers')
const { createCatalog } = require('./catalog')
const { createDanmaku } = require('./danmaku')
const { createLocal } = require('./local')
const { createDownloads } = require('./downloads')
const { createUpdates } = require('./updates')

function createApi({ store, zipUrl, proxyUrl, streamUrl = (u) => u, mediaUrl, dialogs = {}, fetchImpl, openExternal, safeStorage, autoSync = true, syncFetch, push = () => {}, notify = () => false, autoUpdates = true }) {
  const al = createClient({ getToken: () => store.settings.trackers.anilist.token, cache: store.cache, fetchImpl })
  const library = new Library({ dir: store.dir })
  const trackers = createTrackerHub({ store, fetchImpl, al })
  const metadata = metadataLib.createMetadata({ fetchImpl, cache: store.cache, getHideAdult: () => store.settings.hideAdult, getClientId: () => store.settings.trackers.mal?.clientId })
  const catalog = createCatalog({ fetchImpl, cache: store.cache, al, metadata, getHideAdult: () => store.settings.hideAdult })
  const sources = { mangadex: mangadex.create({ fetchImpl, getHideAdult: () => store.settings.hideAdult }) }
  const ext = extensionsManager.create({ dir: store.dir, store, fetchImpl, proxyUrl })
  const danmaku = createDanmaku({ fetchImpl, getConfig: () => ({ appId: store.settings.danmaku?.dandanAppId, appSecret: store.settings.danmaku?.dandanAppSecret }) })
  const toMediaUrl = mediaUrl || ((p) => 'deepsync://media/?p=' + Buffer.from(String(p)).toString('base64url'))
  const downloads = createDownloads({ store, ext, fetchImpl, mediaUrl: toMediaUrl, push, notify })
  const localHub = createLocal({ store, scan: scanner.scan, zipUrl, mediaUrl: toMediaUrl, isAllowed: (p) => isAllowed(p), onChange: (info) => push('ds:local', info) })
  const updates = createUpdates({ store, library, ext, push, notify, autoStart: autoUpdates, downloads })
  const cloud = cloudSync.create({ store, fetchImpl: syncFetch, openExternal, safeStorage, autoStart: autoSync })
  const opened = new Set() // files the user explicitly picked; media protocol may serve them
  const demoLists = {} // in-memory demo tracker lists so the tracking UI can be exercised offline

  const S = () => store.settings
  // 离线缓存被删除时，把没有在线作品挂靠的离线书架条目一起摘掉；挂了在线作品的只去掉离线角标来源。
  function pruneOfflineShelfItem(w) {
    if (!w || !w.mode || w.id == null) return
    const owner = w.workKey ? library.get(w.workKey) : null
    if (owner && owner.mode === w.mode) return
    const key = `${w.mode}:offline-${w.id}`
    const item = library.get(key)
    if (item && item.origin === 'offline') library.remove(key)
  }
  const isDemo = () => S().demo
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
  async function buildBackup() {
    return { app: 'Omnibus-W', version: require('../package.json').version, settings: store.publicSettings(), progress: store.progress, links: store.links, favourites: store.favourites, history: store.history, activity: store.activity, library: library.list(), exportedAt: new Date().toISOString() }
  }
  const backupDir = () => {
    const dir = S().backup?.dir
    return dir ? String(dir) : require('path').join(store.dir, 'backups')
  }
  async function writeBackupFile(targetPath, payload) {
    const fs = require('fs'), path = require('path')
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    fs.writeFileSync(targetPath, JSON.stringify(payload, null, 2), 'utf8')
    return targetPath
  }
  async function backupNow(opts = {}) {
    const path = require('path'), fs = require('fs')
    const base = opts.dir ? String(opts.dir) : backupDir()
    fs.mkdirSync(base, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const file = path.join(base, `omnibus-backup-${stamp}.json`)
    await writeBackupFile(file, await buildBackup())
    store.patchSettings({ backup: { lastAt: Date.now(), lastFile: file } })
    try {
      const files = fs.readdirSync(base).filter((f) => /^omnibus-backup-.*\.json$/.test(f)).sort()
      for (const old of files.slice(0, Math.max(0, files.length - 10))) fs.rmSync(path.join(base, old), { force: true })
    } catch { /* 忽略 */ }
    return { path: file, at: Date.now() }
  }
  async function backupImport(data) {
    if (!data || typeof data !== 'object') throw new Error('备份文件格式不正确')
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
    let libReport = { added: 0, updated: 0 }
    if (Array.isArray(data.library)) libReport = library.importItems(data.library)
    if (data.settings) {
      const s = JSON.parse(JSON.stringify(data.settings))
      delete s.trackers // never import accounts
      delete s.sync // sync provider/secrets live in this device's secrets file
      store.patchSettings(s)
    }
    store.flush()
    return { library: libReport, ok: true }
  }
  const h = {
    // ---- settings --------------------------------------------------------------------------------------------
    'settings:get': async () => store.publicSettings(),
    'settings:set': async (patch) => {
      // Tokens arrive here only from the Trackers screen.
      store.patchSettings(patch)
      if (patch && patch.updates) updates.reschedule()
      if (patch && patch.libraryPaths || patch && patch.localFiles) localHub.refreshWatchers()
      if (patch && patch.downloads && patch.downloads.concurrency != null) downloads.setConcurrency(patch.downloads.concurrency)
      return store.publicSettings()
    },

    // ---- 本地库 + 追踪（阶段 2）：本地优先，不登录也能用；绑定 Bangumi / AniList / MAL 后同步 ----
    'tracker:status': async () => trackers.status(),
    'tracker:setActive': async ({ provider }) => trackers.setActive(provider),
    'tracker:login': async ({ provider, token, clientId }) => ({ user: await trackers.login(provider, { token, clientId }), status: trackers.status() }),
    'tracker:logout': async ({ provider }) => trackers.logout(provider),
    'lib:list': async ({ mode } = {}) => ({ items: library.list(mode) }),
    // 按作品手动绑定追踪站 ID（导入 / 修正匹配）：{ key, provider, id }；id 为空则解绑
    'lib:bind': async ({ key, provider, id } = {}) => {
      const item = library.get(key)
      if (!item) throw new Error('本地库里没有这条记录')
      if (!['bangumi', 'anilist', 'mal'].includes(provider)) throw new Error('不支持的追踪站')
      item.ids = { ...(item.ids || {}) }
      if (id) item.ids[provider] = String(id).trim()
      else delete item.ids[provider]
      library._later()
      return { ...item, ids: { ...item.ids } }
    },
    'lib:save': async (patch = {}) => {
      const saved = library.save(patch)
      if (!saved) throw new Error('标题不能为空')
      return saved
    },
    'lib:progress': async ({ key, progress }) => {
      if (S().incognito) return null
      const saved = library.progress(key, progress)
      if (!saved) throw new Error('本地库里没有这条记录')
      return saved
    },
    // 断点续：只记看到 / 读到哪（秒 / 页 / 百分比），不算进度改动、不触发同步
    'lib:resume': async ({ key, resume }) => {
      if (S().incognito) return null
      const saved = library.setResume(key, resume)
      if (!saved) throw new Error('本地库里没有这条记录')
      return saved
    },
    'lib:remove': async ({ key } = {}) => {
      const item = library.get(key)
      if (!item) return { deleted: false }
      const active = trackers.active()
      library.remove(key)
      // 当前绑定的追踪站上有这条收藏的话，一起删掉；删失败就恢复本地，避免下次同步又拉回来
      if (active !== 'local' && item.ids && item.ids[active] != null && S().trackers[active]?.token) {
        try {
          await trackers.get(active).remove(item.ids[active], item.mode)
        } catch (e) {
          library.restore(item)
          throw e
        }
      }
      return { deleted: true }
    },
    'lib:sync': async () => {
      const active = trackers.active()
      if (active === 'local') return { provider: 'local', pulled: 0, pushed: 0, created: 0, unmatched: [], failed: [] }
      const conf = trackers.status().providers[active]
      if (!conf.connected) throw new Error(`还没有连接 ${conf.name} 账号`)
      return syncLibrary({ library, provider: active, adapter: trackers.get(active), policy: S().trackers?.conflict === 'remote' ? 'remote' : 'local' })
    },
    // 书架专用字段（书签 / 分类 / 标签 / 完结 / R18 / 更新频率 / 语言）：只落本地，不算追踪站待同步改动
    'lib:shelfMeta': async ({ key, patch } = {}) => {
      const saved = library.setMeta(key, patch || {})
      if (!saved) throw new Error('本地库里没有这条记录')
      return saved
    },
    'shelf:categoryDelete': async ({ mode, id } = {}) => {
      if (!['anime', 'manga', 'novel'].includes(mode) || !id) return { touched: 0 }
      return { touched: library.removeCategory(mode, id) }
    },
    // 书架快照：顺带把本地导入和离线下载补成书架条目，返回库 + 离线 + 追更元数据
    'shelf:reconcile': async () => {
      let scan = null
      try { scan = await localHub.ensureScan() } catch { /* 文件夹不可用时照常返回书架 */ }
      if (scan) {
        const seenLocal = new Set()
        for (const mode of ['anime', 'manga', 'novel']) {
          for (const g of scan[mode] || []) {
            if (!g || g.id == null) continue
            seenLocal.add(`${mode}|${g.id}`)
            library.upsertDerived({
              mode, src: 'local', mediaId: g.id,
              title: g.title || '未命名', cover: '',
              total: Array.isArray(g.files) ? g.files.length : 0, origin: 'local',
            })
          }
        }
        // 文件 / 文件夹已经删掉的本地导入条目从书架摘掉（历史 manual 手动添加记录已在 Library 加载时清理）。
        for (const item of library.list()) {
          if (item.origin !== 'local' || item.src !== 'local') continue
          if (!/^l[0-9a-f]{12}$/i.test(String(item.mediaId))) continue
          if (!seenLocal.has(`${item.mode}|${item.mediaId}`)) library.remove(item.key)
        }
      }
      const dl = downloads.list()
      for (const w of dl.works || []) {
        if (!w || !w.mode) continue
        const owner = w.workKey ? library.get(w.workKey) : null
        if (owner && owner.mode === w.mode) continue
        library.upsertDerived({
          mode: w.mode, src: 'offline', mediaId: w.id,
          title: w.title || '未命名', cover: w.cover || '', total: w.total || 0, origin: 'offline',
        })
      }
      return {
        items: library.list(),
        downloads: dl,
        updates: { ...updates.list(), works: updates.works() },
      }
    },

    // ---- 目录（阶段 3）：发现 / 搜索 / 详情 / 短评，Bangumi / AniList / MAL 可切 ----
    'catalog:providers': async () => catalog.providers(),
    'catalog:facets': async ({ provider, mode } = {}) => catalog.facets({ provider, mode }),
    'catalog:discover': async (args = {}) => catalog.discover(args),
    'catalog:archive': async (args = {}) => catalog.archive(args),
    'catalog:schedule': async (args = {}) => catalog.schedule(args),
    'catalog:search': async (args = {}) => catalog.search(args),
    'catalog:detail': async (args = {}) => catalog.detail(args),
    'catalog:comments': async (args = {}) => catalog.comments(args),

    // ---- metadata (AniList) ----------------------------------------------------------------------------------
    'anilist:browse': ({ mode = 'anime', ...o }) =>
      live(() => al.browse({ ...modeFilter(mode), ...adult(), ...o }), () => demo.browse({ ...modeFilter(mode), ...o })),
    // ---- metadata providers (AniList / MyAnimeList / MangaBaka), the same calls the mobile app makes ---------------------------
    'meta:supports': ({ provider, mode }) => metadata.supports(provider, mode),
    'meta:list': async ({ provider = 'anilist', kind = 'TRENDING', mode = 'anime', perPage = 20, include = [], exclude = [] }) => {
      if (provider === 'anilist') {
        const sort = kind === 'POPULAR' ? 'POPULARITY_DESC' : kind === 'RECENT' ? 'START_DATE_DESC' : 'TRENDING_DESC'
        const f = { ...modeFilter(mode), ...adult(), sort, perPage, genre_in: include, genre_not_in: exclude, ...(kind === 'RECENT' ? { status: 'RELEASING' } : {}) }
        return live(async () => (await al.browse(f)).items, () => demo.browse({ ...modeFilter(mode), sort, perPage }).items)
      }
      const has = (m, g) => m.genres.some((x) => x.toLowerCase() === g.toLowerCase())
      const items = (await metadata.list({ provider, kind, mode, limit: perPage * (include.length || exclude.length ? 3 : 1) }))
        .filter((m) => include.every((g) => has(m, g)) && !exclude.some((g) => has(m, g))).slice(0, perPage)
      return { data: items, offline: false }
    },
    'meta:search': async ({ provider = 'anilist', query, mode = 'anime', perPage = 24 }) => {
      if (provider === 'anilist') return live(async () => (await al.browse({ ...modeFilter(mode), ...adult(), search: query, sort: 'SEARCH_MATCH', perPage })).items, () => [])
      return { data: await metadata.list({ provider, mode, limit: perPage, search: query, kind: 'POPULAR' }), offline: false }
    },
    'meta:byId': async ({ provider, id, mode }) => (provider === 'anilist' ? al.details(Number(id)) : metadata.byId({ provider, id, mode })),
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
    'anilist:details': ({ id }) => live(() => al.details(id), () => demo.details(id)),
    'anilist:schedule': ({ from, to }) => live(() => al.schedule(from, to), () => demo.schedule(from, to)),
    'anilist:recent': async () => {
      const now = Math.floor(Date.now() / 1000)
      return live(
        async () => {
          const items = await al.schedule(now - 3 * 86400, now)
          const seen = new Set()
          return items.filter((i) => !i.media.isAdult || !S().hideAdult).reverse().filter((i) => (seen.has(i.media.id) ? false : seen.add(i.media.id)))
        },
        () => demo.MEDIA.filter((m) => m.type === 'ANIME' && m.status === 'RELEASING').map((m, i) => ({ airingAt: now - i * 5400, episode: (m.nextAiringEpisode?.episode || 2) - 0, media: m })),
      )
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
    // 只读缓存：localHub.lastScan 每次扫描（启动 / 导入 / 增删文件夹 / 监听）后都会更新，
    // 不用过去那份只由 library:scan 写入的旧缓存（否则本地变化后 library:get 仍是旧结果）。
    'library:scan': async () => {
      const s = await localHub.scanNow({ reason: 'manual' })
      return { ...s, links: store.links }
    },
    'library:get': async () => {
      const s = localHub.lastScan || (await h['library:scan']())
      return { ...s, links: store.links }
    },
    // ---- 本地文件（阶段 5）：文件夹 / 拖拽导入 / TXT / 自动监听 ----
    'local:scan': async () => localHub.scanNow({ reason: 'manual' }),
    'local:addFolder': (a) => localHub.addFolder(a),
    'local:removeFolder': (a) => localHub.removeFolder(a),
    'local:import': (a) => localHub.importPaths(a),
    'local:detail': ({ section, id }) => localHub.detail(section, id),
    'local:stream': (a) => localHub.streamOf(a),
    'local:pages': (a) => localHub.pagesOf(a),
    'local:txtChapter': (a) => localHub.txtChapterOf(a),
    'local:duplicates': () => localHub.duplicates(),
    'local:mergeDuplicates': (a) => localHub.mergeDuplicates(a),
    'local:unmergeAll': () => localHub.unmergeAll(),
    'local:setMeta': (a) => localHub.setLocalMeta(a),
    // ---- 离线下载（第九轮完善：队列 / 续传 / 目录迁移 / 自动下载 / 单章删除） ----
    'dl:list': async () => downloads.list(),
    'dl:start': (a) => downloads.start(a),
    'dl:get': ({ id }) => downloads.get(id),
    'dl:workGet': ({ workKey, sourceId } = {}) => downloads.workByKey(workKey, sourceId || ''),
    'dl:worksByKey': ({ workKey } = {}) => downloads.worksByKey(workKey),
    'dl:detail': ({ id }) => downloads.detail(id),
    'dl:stream': (a) => downloads.stream(a),
    'dl:pages': (a) => downloads.pages(a),
    'dl:chapterText': (a) => downloads.chapterText(a),
    'dl:pause': ({ id, index }) => downloads.pause(id, Number(index)),
    'dl:resume': ({ id, index }) => downloads.resume(id, Number(index)),
    'dl:retry': ({ id, index }) => downloads.retry(id, Number(index)),
    'dl:pauseAll': async () => ({ count: downloads.pauseAll(), list: downloads.list() }),
    'dl:resumeAll': async () => ({ count: downloads.resumeAll(), list: downloads.list() }),
    'dl:retryAllFailed': async () => ({ count: downloads.retryAllFailed(), list: downloads.list() }),
    'dl:cancel': async (a = {}) => {
      const before = downloads.get(a.id)
      const done = downloads.cancel(a.id, a.index)
      const after = downloads.get(a.id)
      if (before && (!after || after.total === 0)) pruneOfflineShelfItem(before)
      return done
    },
    'dl:remove': async (a = {}) => {
      const before = downloads.get(a.id)
      const done = await downloads.remove(a)
      if (a.index !== undefined && a.index !== null) {
        const after = downloads.get(a.id)
        if (!after || after.total === 0) pruneOfflineShelfItem(before)
      } else pruneOfflineShelfItem(before)
      return done
    },
    'dl:clear': async () => {
      const before = downloads.list().works || []
      const done = await downloads.clear()
      for (const w of before) pruneOfflineShelfItem(w)
      return done
    },
    'dl:autoSet': (a) => downloads.autoSet(a),
    'dl:batch': (a) => downloads.batch(a),
    'dl:setConcurrency': async ({ value } = {}) => ({ concurrency: downloads.setConcurrency(value), list: downloads.list() }),
    'dl:changeDir': async ({ baseDir } = {}) => downloads.changeDir(baseDir),
    // ---- 更新提醒（阶段 5） ----
    'updates:list': async () => updates.list(),
    'updates:works': async () => ({ works: updates.works() }),
    'updates:check': async () => updates.check({ manual: true }),
    'updates:dismiss': ({ key } = {}) => updates.dismiss({ key }),
    'library:link': async ({ localKey, mediaId }) => (store.setLink(localKey, mediaId), true),
    // 只查一条关联（播放器 / 阅读器解析已保存的源用，不触发本地文件夹扫描）
    'library:linkGet': async ({ localKey }) => store.links[localKey] || null,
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
    'ext:installed': async () => {
      // 只装了 JS 源 / 什么都没装且本机没有 Java 时，扩展管理器会按上游约定抛 NO_RUNTIME；
      // 对界面来说这等价于「还没有安装任何源」，不该显示成读取失败。
      try { return await ext.loadInstalled(true) } catch (e) { if (e && e.code === 'NO_RUNTIME') return []; throw e }
    },
    'ext:install': (a) => {
      if (!S().extensions.acceptedRisk) throw new Error('Confirm the extension warning first')
      return ext.install(a)
    },
    'ext:uninstall': (a) => ext.uninstall(a),
    'ext:updateAll': () => ext.updateAll(),
    'ext:health': () => ext.health(),
    'ext:logs': () => ext.getLogs(),
    'ext:setDisabled': ({ id, disabled } = {}) => ext.setDisabled(id, !!disabled),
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
      // 源站自带弹幕（若扩展给了 danmaku 或标了弹幕字幕轨）；没有就是空串
      danmaku: video.danmaku ? streamUrl(video.danmaku, video.headers) : '',
    }),
    'ext:stop': async () => (ext.stop(), true),

    // ---- 弹幕（阶段 4）：弹弹play 匹配 + 本地文件解析 ----
    'danmaku:dandanSearch': (a) => danmaku.search(a),
    'danmaku:dandanComments': (a) => danmaku.comments(a),
    'danmaku:local': (a) => danmaku.local(a),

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
    'app:openDownloads': async () => (dialogs.openDownloads?.(), true),
    'app:openExternal': async ({ url } = {}) => {
      const u = String(url || '')
      if (!/^https?:\/\//i.test(u)) throw new Error('只能打开 http/https 链接')
      if (openExternal) await openExternal(u)
      return true
    },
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
    'backup:export': async () => buildBackup(),
    // 站内备份到本地：立即生成一份带时间戳的 JSON；dir 可覆盖设置里的备份目录
    'backup:now': async ({ dir } = {}) => backupNow({ dir }),
    'backup:saveFile': async () => {
      const payload = await buildBackup()
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      const defaultName = `omnibus-backup-${stamp}.json`
      if (dialogs.saveText) {
        const p = await dialogs.saveText({ defaultName, content: JSON.stringify(payload, null, 2) })
        if (!p) return null
        store.patchSettings({ backup: { lastAt: Date.now(), lastFile: p } })
        return { path: p, at: Date.now() }
      }
      return backupNow({})
    },
    'backup:autoCheck': async () => {
      const cfg = S().backup || {}
      if (!cfg.auto) return { skipped: true }
      const days = Math.max(1, Number(cfg.intervalDays) || 3)
      if (cfg.lastAt && Date.now() - cfg.lastAt < days * 86400000) return { skipped: true }
      try { return await backupNow({}) } catch (e) { return { error: e.message } }
    },
    'backup:importFile': async () => {
      const p = await dialogs.file?.('backup')
      if (!p) return null
      const data = JSON.parse(require('fs').readFileSync(p, 'utf8'))
      const report = await backupImport(data)
      return { path: p, report }
    },
    'backup:importAndroid': async ({ b64 }) => {
      const { convertBuffer } = require('./android-backup')
      const { favourites, history, report } = await convertBuffer(Buffer.from(String(b64 || ''), 'base64'))
      await backupImport({ favourites, history })
      return report
    },
    'backup:import': async ({ data }) => backupImport(data),
    // 诊断信息导出（崩溃 / 反馈用）：版本、平台、运行状态与偏好摘要，不包含密码 / token
    'diag:export': async () => {
      const pkg = require('../package.json')
      const payload = {
        app: 'Omnibus-W', version: pkg.version, at: new Date().toISOString(),
        platform: process.platform, arch: process.arch, electron: process.versions.electron, node: process.versions.node,
        settings: { theme: S().theme, colorMode: S().colorMode, highContrast: !!S().highContrast, player: S().player, detailLayout: S().detailLayout, backup: { dir: S().backup?.dir || '', auto: !!S().backup?.auto, lastAt: S().backup?.lastAt || 0 } },
        libraryCount: Object.keys(library.items || {}).length,
        downloads: (() => { try { const l = downloads.list(); return { works: (l.works || l || []).length } } catch { return null } })(),
        extensions: (() => { try { return ext.getLogs().slice(0, 30) } catch { return [] } })(),
      }
      const text = JSON.stringify(payload, null, 2)
      if (dialogs.saveText) {
        const p = await dialogs.saveText({ defaultName: `omnibus-diagnostics-${Date.now()}.json`, content: text })
        return p ? { path: p } : null
      }
      return { text }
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
    const roots = [
      ...Object.values(S().libraryPaths || {}).flat(),
      ...Object.values(S().localFiles || {}).flat(),
      downloads.root,
    ]
    return roots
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

  localHub.start()
  updates.start()

  return {
    call, isAllowed, allow: (p) => opened.add(p), handlers: h, ext,
    shutdown: () => { updates.stop(); localHub.stop(); downloads.shutdown(); library.flush(); cloud.shutdown(); ext.stopAll() },
    cloud, library, trackers, local: localHub, downloads, updates,
  }
}

module.exports = { createApi }
