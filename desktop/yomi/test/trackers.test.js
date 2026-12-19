'use strict'
// 阶段 2：追踪适配层（Bangumi / AniList / MAL）与账号中心、API 通道的单元测试。全部用模拟 fetch，不访问网络。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { createBangumi } = require('../main/trackers/bangumi')
const { createMal } = require('../main/trackers/mal')
const { createAniListTracker } = require('../main/trackers/anilist-tracker')
const { createTrackerHub } = require('../main/trackers')
const { Store } = require('../main/store')
const { createApi } = require('../main/api')

// 按路由表返回假响应；reply 可以是对象、函数或 Error（模拟网络错误）。
function mockFetch(routes) {
  const calls = []
  const fn = async (url, opts = {}) => {
    const u = new URL(url)
    const method = (opts.method || 'GET').toUpperCase()
    const call = { url: url.toString(), pathname: u.pathname, search: u.search, method, headers: opts.headers || {}, body: opts.body }
    calls.push(call)
    for (const r of routes) {
      const pathOk = r.match instanceof RegExp ? r.match.test(u.pathname + u.search) : r.match === u.pathname || r.match === u.pathname + u.search
      if (!pathOk || (r.method && r.method !== method)) continue
      const out = typeof r.reply === 'function' ? r.reply(call) : r.reply
      if (out instanceof Error) throw out
      if (out && out.network) throw new TypeError('fetch failed')
      const status = out?.status ?? 200
      const payload = out?.text !== undefined ? out.text : out?.json !== undefined ? JSON.stringify(out.json) : ''
      return new Response(status === 204 || status === 304 || !payload ? null : payload, { status, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ message: `unrouted ${method} ${u.pathname}` }), { status: 500 })
  }
  fn.calls = calls
  return fn
}

// ---------------------------------------------------------------- Bangumi ----
function bangumiFixture(overrides = {}) {
  const anime = [
    { subject_id: 253, subject_type: 2, type: 3, rate: 8, ep_status: 5, vol_status: 0, subject: { id: 253, name: 'Cowboy Bebop', name_cn: '星际牛仔', images: { large: 'L253' }, eps: 26 } },
  ]
  const books = [
    { subject_id: 5397, subject_type: 1, type: 2, rate: 9, ep_status: 0, vol_status: 0, subject: { id: 5397, name: 'ソードアート・オンライン', name_cn: '刀剑神域', images: { large: 'L5397' }, eps: 0 } },
    { subject_id: 8491, subject_type: 1, type: 3, rate: 7, ep_status: 12, vol_status: 3, subject: { id: 8491, name: '進撃の巨人', name_cn: '进击的巨人', images: { large: 'L8491' }, eps: 139 } },
    { subject_id: 515379, subject_type: 1, type: 2, rate: 0, ep_status: 0, vol_status: 0, subject: { id: 515379, name: '画集', name_cn: '孤独摇滚原画集', images: { large: 'L515379' }, eps: 0 } },
  ]
  const routes = [
    { method: 'GET', match: '/v0/me', reply: (c) => (c.headers.Authorization === 'Bearer tok-bgm' ? { json: { id: 1, username: 'alice', nickname: '爱丽丝', avatar: { large: 'A1' } } } : { status: 401, json: { title: 'Unauthorized' } }) },
    { method: 'GET', match: '/v0/users/alice/collections', reply: (c) => ({ json: { total: 1, limit: 50, offset: 0, data: c.search.includes('subject_type=2') ? anime : books } }) },
    { method: 'GET', match: '/v0/subjects/5397', reply: { json: { platform: '小说' } } },
    { method: 'GET', match: '/v0/subjects/8491', reply: { json: { platform: '漫画' } } },
    { method: 'GET', match: '/v0/subjects/515379', reply: { json: { platform: '画集' } } },
    {
      method: 'POST', match: '/v0/search/subjects',
      reply: (c) => {
        const kw = JSON.parse(c.body).keyword
        if (kw === '进击的巨人') return { json: { data: [{ id: 8491, name: '進撃の巨人', name_cn: '进击的巨人' }, { id: 999, name: '别的', name_cn: '别的东西' }] } }
        if (kw === '进击的巨人 漫画') return { json: { data: [{ id: 8491, name: '進撃の巨人', name_cn: '进击的巨人' }] } }
        return { json: { data: [] } }
      },
    },
    {
      method: 'GET', match: '/v0/episodes',
      reply: {
        json: {
          data: [
            { id: 1001, type: 0, sort: 1, ep: 1, name: 'ep1' },
            { id: 1002, type: 0, sort: 2, ep: 2, name: 'ep2' },
            { id: 1004, type: 0, sort: 3, ep: 3, name: 'ep3' },
            { id: 1050, type: 1, sort: 4, ep: 0, name: 'sp' },
          ],
        },
      },
    },
    { method: 'POST', match: /^\/v0\/users\/-\/collections\/\d+$/, reply: { json: {} } },
    { method: 'PATCH', match: /^\/v0\/users\/-\/collections\/\d+\/episodes$/, reply: { status: 204 } },
    { method: 'DELETE', match: /^\/v0\/users\/-\/collections\/\d+$/, reply: { status: 204 } },
  ]
  // 允许覆盖某条路由
  for (const o of overrides.routes || []) {
    const i = routes.findIndex((r) => r.match === o.match && r.method === o.method)
    if (i >= 0) routes[i] = o
    else routes.push(o)
  }
  return routes
}

test('bangumi: viewer / list 三种板块映射与书籍按平台区分', async () => {
  const fetchImpl = mockFetch(bangumiFixture())
  const bgm = createBangumi({ getToken: () => 'tok-bgm', getUser: () => ({ username: 'alice' }), fetchImpl })

  const me = await bgm.viewer()
  assert.deepEqual(me, { id: 1, name: '爱丽丝', username: 'alice', avatar: 'A1' })

  const anime = await bgm.list('anime')
  assert.equal(anime.length, 1)
  assert.deepEqual(anime[0], { id: 253, title: '星际牛仔', titleNative: 'Cowboy Bebop', cover: 'L253', total: 26, status: 'current', progress: 5, score: 8 })

  // 漫画：只要 platform=漫画 的（画集、小说都被排除）
  const manga = await bgm.list('manga')
  assert.deepEqual(manga.map((x) => x.id), [8491])
  assert.equal(manga[0].status, 'current')
  assert.equal(manga[0].progress, 12)
  assert.equal(manga[0].total, 139)

  // 轻小说：只要 platform=小说 的
  const novel = await bgm.list('novel')
  assert.deepEqual(novel.map((x) => x.id), [5397])
  assert.equal(novel[0].status, 'completed')
  assert.equal(novel[0].title, '刀剑神域')
  assert.equal(novel[0].score, 9)
})

test('bangumi: push 动画 = 收藏 + 单集进度；书籍 = ep_status', async () => {
  const fetchImpl = mockFetch(bangumiFixture())
  const bgm = createBangumi({ getToken: () => 'tok-bgm', getUser: () => ({ username: 'alice' }), fetchImpl })

  await bgm.push({ id: 253, mode: 'anime', status: 'current', progress: 2, score: 9 })
  const post = fetchImpl.calls.find((c) => c.method === 'POST' && c.pathname === '/v0/users/-/collections/253')
  assert.deepEqual(JSON.parse(post.body), { type: 3, rate: 9 })
  const patches = fetchImpl.calls.filter((c) => c.method === 'PATCH' && c.pathname === '/v0/users/-/collections/253/episodes')
  assert.equal(patches.length, 2)
  assert.deepEqual(JSON.parse(patches[0].body), { episode_id: [1001, 1002], type: 2 }) // 前 2 集标看过（SP 不算）
  assert.deepEqual(JSON.parse(patches[1].body), { episode_id: [1004], type: 0 }) // 后面的集清掉看过

  // 「想看」只改收藏状态，不动单集
  fetchImpl.calls.length = 0
  await bgm.push({ id: 253, mode: 'anime', status: 'planned', progress: 0, score: 0 })
  assert.equal(fetchImpl.calls.filter((c) => c.pathname.endsWith('/episodes')).length, 0)
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].body), { type: 1, rate: 0 })

  // 书籍：ep_status = 进度
  fetchImpl.calls.length = 0
  await bgm.push({ id: 5397, mode: 'novel', status: 'completed', progress: 0, score: 0 })
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].body), { type: 2, rate: 0, ep_status: 0 })
  assert.equal(fetchImpl.calls[0].pathname, '/v0/users/-/collections/5397')

  // 删除
  fetchImpl.calls.length = 0
  assert.equal(await bgm.remove(253), true)
  assert.equal(fetchImpl.calls[0].method, 'DELETE')
  assert.equal(fetchImpl.calls[0].pathname, '/v0/users/-/collections/253')
})

test('bangumi: find 按标题匹配并核对书籍平台；错误码映射', async () => {
  const fetchImpl = mockFetch(bangumiFixture())
  const bgm = createBangumi({ getToken: () => 'tok-bgm', getUser: () => ({ username: 'alice' }), fetchImpl })
  assert.deepEqual(await bgm.find('进击的巨人', 'manga'), { id: 8491 })
  assert.equal(await bgm.find('没人听过的东西', 'anime'), null)
  // 小说板块搜到漫画条目的标题：平台不符 → null（这里 search 返回 8491 漫画，与 novel 不符）
  assert.equal(await bgm.find('进击的巨人 漫画', 'novel'), null)

  // 未登录 → AUTH
  const noToken = createBangumi({ getToken: () => '', getUser: () => null, fetchImpl })
  await assert.rejects(() => noToken.list('anime'), (e) => e.code === 'AUTH')
  await assert.rejects(() => noToken.push({ id: 1, status: 'current', progress: 0, score: 0 }), (e) => e.code === 'AUTH')

  // 401 → AUTH；网络错误 → OFFLINE；429 → RATE
  const bad = createBangumi({ getToken: () => 'bad', getUser: () => null, fetchImpl: mockFetch([{ method: 'GET', match: '/v0/me', reply: { status: 401, json: { title: 'Unauthorized' } } }]) })
  await assert.rejects(() => bad.viewer(), (e) => e.code === 'AUTH')
  const down = createBangumi({ getToken: () => 'x', getUser: () => null, fetchImpl: mockFetch([{ method: 'GET', match: '/v0/me', reply: { network: true } }]) })
  await assert.rejects(() => down.viewer(), (e) => e.code === 'OFFLINE')
  const slow = createBangumi({ getToken: () => 'x', getUser: () => null, fetchImpl: mockFetch([{ method: 'GET', match: '/v0/me', reply: { status: 429, json: { title: 'Too Many Requests' } } }]) })
  await assert.rejects(() => slow.viewer(), (e) => e.code === 'RATE')
})

// ---------------------------------------------------------------- MAL ----
function malFixture() {
  return [
    { method: 'GET', match: '/v2/users/@me', reply: (c) => (c.headers.Authorization === 'Bearer tok-mal' ? { json: { id: 9, name: 'bob', picture: 'P9' } } : { status: 401, json: { error: 'invalid_token' } }) },
    {
      method: 'GET', match: /^\/v2\/users\/@me\/animelist/,
      reply: {
        json: {
          data: [{ node: { id: 1, title: 'Cowboy Bebop', main_picture: { large: 'M1' }, alternative_titles: { ja: 'カウボーイビバップ', synonyms: ['星际牛仔'] }, media_type: 'tv', num_episodes: 26 }, list_status: { status: 'watching', score: 8, num_episodes_watched: 5 } }],
          paging: {},
        },
      },
    },
    {
      method: 'GET', match: /^\/v2\/users\/@me\/mangalist/,
      reply: {
        json: {
          data: [
            { node: { id: 2, title: 'Manga A', main_picture: { medium: 'M2' }, alternative_titles: {}, media_type: 'manga', num_chapters: 50 }, list_status: { status: 'reading', score: 7, num_chapters_read: 10, num_volumes_read: 2 } },
            { node: { id: 3, title: 'Novel B', alternative_titles: {}, media_type: 'light_novel', num_chapters: 12 }, list_status: { status: 'completed', score: 9, num_chapters_read: 12, num_volumes_read: 3 } },
            { node: { id: 4, title: 'One Shot C', media_type: 'one_shot', num_chapters: 1 }, list_status: { status: 'plan_to_read', score: 0, num_chapters_read: 0 } },
          ],
          paging: {},
        },
      },
    },
    { method: 'PATCH', match: '/v2/anime/1/my_list_status', reply: { json: { status: 'watching', score: 8, num_episodes_watched: 6 } } },
    { method: 'PATCH', match: '/v2/manga/2/my_list_status', reply: { json: { status: 'plan_to_read', score: 0, num_chapters_read: 0 } } },
    { method: 'DELETE', match: '/v2/anime/1/my_list_status', reply: { status: 204 } },
    {
      method: 'GET', match: /^\/v2\/anime\?/,
      reply: { json: { data: [{ node: { id: 1, title: 'Cowboy Bebop', alternative_titles: { synonyms: ['星际牛仔'] }, num_episodes: 26 } }] } },
    },
  ]
}

test('mal: viewer / list 三种板块 / push / remove / find', async () => {
  const fetchImpl = mockFetch(malFixture())
  const mal = createMal({ getToken: () => 'tok-mal', getClientId: () => '', fetchImpl })

  assert.deepEqual(await mal.viewer(), { id: 9, name: 'bob', avatar: 'P9' })
  assert.equal(fetchImpl.calls[0].headers.Authorization, 'Bearer tok-mal')

  const anime = await mal.list('anime')
  assert.equal(anime.length, 1)
  assert.deepEqual(anime[0], { id: 1, title: 'Cowboy Bebop', titleNative: 'カウボーイビバップ', cover: 'M1', total: 26, status: 'current', progress: 5, score: 8 })

  // 漫画排除 light_novel（Novel B）但保留 one_shot
  const manga = await mal.list('manga')
  assert.deepEqual(manga.map((x) => x.id), [2, 4])
  assert.equal(manga[0].progress, 10)
  assert.equal(manga[0].total, 50)
  assert.equal(manga[1].status, 'planned')

  // 轻小说只要 light_novel
  const novel = await mal.list('novel')
  assert.deepEqual(novel.map((x) => x.id), [3])
  assert.equal(novel[0].status, 'completed')
  assert.equal(novel[0].total, 12)

  // 改进度：表单编码
  fetchImpl.calls.length = 0
  await mal.push({ id: 1, mode: 'anime', status: 'current', progress: 6, score: 8 })
  assert.equal(fetchImpl.calls[0].method, 'PATCH')
  assert.equal(fetchImpl.calls[0].pathname, '/v2/anime/1/my_list_status')
  assert.equal(fetchImpl.calls[0].headers['Content-Type'], 'application/x-www-form-urlencoded')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(fetchImpl.calls[0].body)), { status: 'watching', score: '8', num_watched_episodes: '6' })

  await mal.push({ id: 2, mode: 'manga', status: 'planned', progress: 0, score: 0 })
  assert.equal(fetchImpl.calls[1].pathname, '/v2/manga/2/my_list_status')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(fetchImpl.calls[1].body)), { status: 'plan_to_read', score: '0', num_chapters_read: '0' })

  // 删除
  fetchImpl.calls.length = 0
  assert.equal(await mal.remove(1, 'anime'), true)
  assert.equal(fetchImpl.calls[0].method, 'DELETE')
  assert.equal(fetchImpl.calls[0].pathname, '/v2/anime/1/my_list_status')

  // 按标题找条目（公共 Client ID 请求头，回退到内置 ID）
  fetchImpl.calls.length = 0
  assert.deepEqual(await mal.find('Cowboy Bebop', 'anime'), { id: 1 })
  const searchCall = fetchImpl.calls[0]
  assert.ok(searchCall.search.includes('q=Cowboy')) // URLSearchParams 把空格编成 +
  assert.ok(searchCall.headers['X-MAL-CLIENT-ID'])
  assert.equal(await mal.find('完全不存在的名字', 'anime'), null)
})

// ---------------------------------------------------------------- AniList ----
test('anilist 适配层：把上游客户端包成统一接口', async () => {
  const pushed = []
  const deleted = []
  const client = {
    viewer: async () => ({ id: 5, name: 'carol', avatar: { large: 'AV' } }),
    userList: async (userId, type) => {
      assert.equal(userId, 5)
      assert.equal(type, 'ANIME')
      return [
        { id: 11, mediaId: 100, status: 'CURRENT', progress: 3, score: 8.5, media: { id: 100, format: 'TV', episodes: 12, title: { userPreferred: 'Frieren', native: '葬送のフリーレン' }, coverImage: { extraLarge: 'C100' } } },
        { id: 12, mediaId: 101, status: 'REPEATING', progress: 1, score: 0, media: { id: 101, format: 'TV', episodes: 24, title: { romaji: 'Show 2' }, coverImage: {} } },
        { id: 13, mediaId: 102, status: 'PAUSED', progress: 0, score: 0, media: { id: 102, format: 'TV', title: { romaji: 'Paused Show' } } },
      ]
    },
    saveEntry: async (e) => { pushed.push(e); return { id: 11, status: 'CURRENT', progress: 5, score: 9 } },
    entryFor: async (id) => ({ id: 777, mediaId: id }),
    deleteEntry: async (id) => { deleted.push(id); return true },
    match: async (title) => (title === 'Frieren' ? { media: { id: 100 }, score: 1 } : null),
  }
  const al = createAniListTracker({ client, getUser: () => ({ id: 5 }) })

  assert.deepEqual(await al.viewer(), { id: 5, name: 'carol', avatar: 'AV' })
  const list = await al.list('anime')
  assert.equal(list.length, 3)
  assert.deepEqual(list[0], { id: 100, title: 'Frieren', titleNative: '葬送のフリーレン', cover: 'C100', total: 12, status: 'current', progress: 3, score: 8.5 })
  assert.equal(list[1].status, 'current') // REPEATING 归到在看
  assert.equal(list[2].status, 'onhold')

  const res = await al.push({ id: 100, status: 'current', progress: 5, score: 9 })
  assert.deepEqual(pushed[0], { mediaId: 100, status: 'CURRENT', progress: 5, score: 9 })
  assert.deepEqual(res, { status: 'current', progress: 5, score: 9 })

  assert.equal(await al.remove(100), true)
  assert.deepEqual(deleted, [777])
  assert.deepEqual(await al.find('Frieren', 'anime'), { id: 100 })
  assert.equal(await al.find('别的', 'anime'), null)

  const anon = createAniListTracker({ client, getUser: () => null })
  await assert.rejects(() => anon.list('anime'), (e) => e.code === 'AUTH')
})

// ---------------------------------------------------------------- Hub + API ----
test('tracker hub: 登录校验令牌、失败回滚、切换启用方、令牌不出主进程', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'om-hub-'))
  const store = new Store(dir)
  const fetchImpl = mockFetch(bangumiFixture())
  const al = { viewer: async () => { throw new Error('not used') } }
  const hub = createTrackerHub({ store, fetchImpl, al })

  // 初始：local，三家都未连接
  let st = hub.status()
  assert.equal(st.active, 'local')
  assert.equal(st.providers.bangumi.connected, false)
  assert.deepEqual(Object.keys(st.providers), ['bangumi', 'anilist', 'mal'])

  // 令牌无效：报错且不改动设置
  await assert.rejects(() => hub.login('bangumi', { token: 'bad-token' }), (e) => e.code === 'AUTH')
  assert.equal(store.settings.trackers.bangumi.token, '')
  assert.equal(store.settings.trackers.bangumi.user, null)

  // 令牌有效：保存用户，令牌留在主进程，publicSettings 不含令牌
  const user = await hub.login('bangumi', { token: '  tok-bgm  ' })
  assert.equal(user.name, '爱丽丝')
  assert.equal(store.settings.trackers.bangumi.token, 'tok-bgm')
  st = hub.status()
  assert.equal(st.providers.bangumi.connected, true)
  assert.equal(st.providers.bangumi.user.name, '爱丽丝')
  const pub = store.publicSettings()
  assert.equal(pub.trackers.bangumi.token, undefined)
  assert.equal(pub.trackers.bangumi.connected, true)
  assert.equal(pub.trackers.active, 'local')

  // 之前已连接时换了个坏令牌：回滚到旧令牌和旧用户
  fetchImpl.calls.length = 0
  await assert.rejects(() => hub.login('bangumi', { token: 'oops' }), (e) => e.code === 'AUTH')
  assert.equal(store.settings.trackers.bangumi.token, 'tok-bgm')
  assert.equal(store.settings.trackers.bangumi.user.name, '爱丽丝')

  // 切换启用方
  assert.equal(hub.setActive('bangumi').active, 'bangumi')
  assert.equal(store.settings.trackers.active, 'bangumi')
  assert.throws(() => hub.setActive('nope'), (e) => e.code === 'BAD')

  // 登出
  st = hub.logout('bangumi')
  assert.equal(st.providers.bangumi.connected, false)
  assert.equal(store.settings.trackers.bangumi.token, '')
})

test('tracker hub: 验证令牌期间不把未验证的令牌写进设置', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'om-hub2-'))
  const store = new Store(dir)
  let seenToken = 'unset'
  const fetchImpl = mockFetch([{
    method: 'GET', match: '/v0/me',
    reply: () => { seenToken = store.settings.trackers.bangumi.token; return { json: { id: 1, username: 'a', nickname: 'A', avatar: {} } } },
  }])
  const hub = createTrackerHub({ store, fetchImpl, al: {} })
  await hub.login('bangumi', { token: 'fresh' })
  assert.equal(seenToken, '') // 验证请求发出时，设置里还没有这个令牌
  assert.equal(store.settings.trackers.bangumi.token, 'fresh') // 验证通过后才写入
})

test('api 通道：本地库 lib:* 不登录可用；tracker:* 切换与未连接报错', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'om-api-lib-'))
  const store = new Store(dir)
  const offline = async () => { throw new Error('down') }
  const api = createApi({ store, zipUrl: (f, e) => e, fetchImpl: offline })

  let r = await api.call('tracker:status')
  assert.equal(r.ok, true)
  assert.equal(r.value.active, 'local')
  assert.equal(r.value.providers.bangumi.connected, false)

  // 本地新建 → 列表 → 改进度（自动看完）→ 删除
  r = await api.call('lib:save', { mode: 'manga', title: '测测漫画', total: 10, status: 'planned' })
  assert.equal(r.ok, true)
  const key = r.value.key
  assert.match(key, /^manga:local-/)

  r = await api.call('lib:list', { mode: 'manga' })
  assert.equal(r.value.items.length, 1)
  r = await api.call('lib:list', { mode: 'anime' })
  assert.equal(r.value.items.length, 0)

  r = await api.call('lib:progress', { key, progress: 10 })
  assert.equal(r.ok, true)
  assert.equal(r.value.status, 'completed')

  // 未绑定（local）：sync 直接返回，不报错
  r = await api.call('lib:sync')
  assert.equal(r.ok, true)
  assert.equal(r.value.provider, 'local')
  assert.equal(r.value.pulled, 0)

  // 切到 Bangumi 但还没连账号：sync 报错，引导去连接
  r = await api.call('tracker:setActive', { provider: 'bangumi' })
  assert.equal(r.ok, true)
  assert.equal(r.value.active, 'bangumi')
  r = await api.call('lib:sync')
  assert.equal(r.ok, false)
  assert.match(r.error.message, /还没有连接 Bangumi 账号/)

  // 空标题保存失败
  r = await api.call('lib:save', { mode: 'anime', title: '  ' })
  assert.equal(r.ok, false)

  // 删除
  r = await api.call('lib:remove', { key })
  assert.equal(r.ok, true)
  assert.equal(r.value.deleted, true)

  // 落盘文件存在
  api.shutdown()
  assert.ok(fs.existsSync(path.join(dir, 'library.json')))
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8'))
  assert.equal(saved.items[key], undefined) // 删掉的条目不会复活
})