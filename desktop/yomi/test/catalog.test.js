'use strict'
// 阶段 3：目录适配层（Bangumi / AniList / MAL）单元测试。全部用模拟 fetch，不访问网络。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { createBangumiCatalog, parseComments, keepForMode } = require('../main/catalog/bangumi')
const { createCatalog, FACETS, weekStart } = require('../main/catalog')
const { Store } = require('../main/store')
const { createApi } = require('../main/api')

function mockFetch(routes) {
  const calls = []
  const fn = async (url, opts = {}) => {
    const u = new URL(url)
    const method = (opts.method || 'GET').toUpperCase()
    const call = { url: url.toString(), host: u.host, pathname: u.pathname, search: u.search, method, headers: opts.headers || {}, body: opts.body }
    calls.push(call)
    for (const r of routes) {
      if (r.host && r.host !== u.host) continue
      const key = u.pathname + u.search
      const pathOk = r.match instanceof RegExp ? r.match.test(key) : r.match === u.pathname || r.match === key
      if (!pathOk || (r.method && r.method !== method)) continue
      const out = typeof r.reply === 'function' ? r.reply(call) : r.reply
      if (out instanceof Error) throw out
      if (out && out.network) throw new TypeError('fetch failed')
      const status = out?.status ?? 200
      const payload = out?.text !== undefined ? out.text : out?.json !== undefined ? JSON.stringify(out.json) : ''
      return new Response(status === 204 || status === 304 || !payload ? null : payload, { status, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ message: `unrouted ${method} ${u.host}${u.pathname}` }), { status: 500 })
  }
  fn.calls = calls
  return fn
}

const subj = (o) => ({
  id: o.id,
  type: o.type ?? 2,
  name: o.name || 'Original',
  name_cn: o.name_cn ?? '',
  platform: o.platform ?? 'TV',
  date: o.date || '2023-09-29',
  eps: o.eps ?? 12,
  images: { large: o.cover || `https://lain.bgm.tv/pic/cover/l/${o.id}.jpg` },
  rating: { score: o.score ?? 8.5, rank: o.rank ?? 0, total: 1000 },
  tags: o.tags || [],
  summary: o.summary || '简介',
})

const COMMENT_HTML = `<html><body>
<div id="comment_box" class="comment-box comment_box_lr">
<div class="item clearit" data-item-user="1">
<a href="/user/1" class="avatar"><span class="avatarNeue" style="background-image:url('//lain.bgm.tv/pic/user/l/1.jpg')"></span></a>
<div class="text"><a href="/user/1" class="l">alice</a><span class="starstop-s"><span class="starlight stars9"></span></span><small class="grey"> 看过 </small><small class="grey">@ 15h 32m  ago</small><p class="comment">很好看 &amp; 感动<br>第二行</p></div>
</div>
<div class="item clearit" data-item-user="2">
<a href="/user/2" class="avatar"><span class="avatarNeue" style="background-image:url('//lain.bgm.tv/pic/user/l/2.jpg')"></span></a>
<div class="text"><a href="/user/2" class="l">bob</a><small class="grey"> 在看 </small><small class="grey">@ 2026-12-5 23:22</small><p class="comment">节奏不错</p></div>
</div>
<div class="page_inner"><strong class="p_cur">1</strong><a href="?page=2" class="p">2</a><a href="?page=3" class="p">3</a></div>
</div></body></html>`

function bgmRoutes() {
  return [
    {
      host: 'api.bgm.tv', method: 'POST', match: '/v0/search/subjects',
      reply: (c) => {
        const body = JSON.parse(c.body)
        if (body.keyword) {
          // 搜书时混进小说和漫画
          return { json: { total: 42, data: [subj({ id: 1, type: 1, name_cn: '测测小说', platform: '小说', eps: 120 }), subj({ id: 2, type: 1, name_cn: '测测漫画', platform: '漫画', eps: 0 }), subj({ id: 3, type: 2, name_cn: '测测动画', eps: 12 })] } }
        }
        const tag = body.filter?.tag || []
        const items = [
          subj({ id: 10, name_cn: '热门一号', rank: 5 }),
          ...tag.map((t, i) => subj({ id: 20 + i, name_cn: `带标签${t}`, rank: 0 })),
        ]
        return { json: { total: 41, data: items } }
      },
    },
    { host: 'api.bgm.tv', method: 'GET', match: '/calendar', reply: { json: [{ weekday: { id: 1, cn: '星期一' }, items: [subj({ id: 30, name_cn: '周一新番', images: { large: 'http://lain.bgm.tv/pic/cover/l/30.jpg' } })] }, { weekday: { id: 6, cn: '星期六' }, items: [subj({ id: 31, name_cn: '周六新番' })] }] } },
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/400602', reply: { json: { id: 400602, type: 2, name: '葬送のフリーレン', name_cn: '葬送的芙莉莲', platform: 'TV', date: '2023-09-29', eps: 28, images: { large: 'https://lain.bgm.tv/pic/cover/l/a.jpg' }, summary: '简 介', tags: [{ name: '治愈', count: 100 }], rating: { score: 8.5, rank: 43, total: 37000, count: { 9: 100 } }, infobox: [{ key: '中文名', value: '葬送的芙莉莲' }, { key: '别名', value: [{ v: 'Frieren' }, { v: '葬送的芙莉蓮' }] }, { key: '官方网站', value: 'https://example.com' }] } } },
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/400602/characters', reply: { json: [{ name: 'フリーレン', relation: '主角', images: { large: 'https://lain.bgm.tv/pic/crt/l/c1.jpg' }, actors: [{ name: '種﨑敦美', images: { large: 'https://lain.bgm.tv/pic/crt/l/a1.jpg' } }] }, { name: 'フェルン', relation: '配角', images: { large: 'https://lain.bgm.tv/pic/crt/l/c2.jpg' }, actors: [] }] } },
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/400602/persons', reply: { json: [{ name: '斎藤圭一郎', relation: '导演', images: { large: 'https://lain.bgm.tv/pic/crt/l/p1.jpg' } }] } },
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/400602/subjects', reply: { json: [{ id: 459398, type: 1, name: 'Guide', name_cn: '', relation: '其他', images: { large: 'https://lain.bgm.tv/pic/cover/l/r1.jpg' } }, { id: 400603, type: 2, name: 'S2', name_cn: '第二季', relation: '续集', images: { large: 'https://lain.bgm.tv/pic/cover/l/r2.jpg' } }] } },
    { host: 'api.bgm.tv', method: 'GET', match: /^\/v0\/episodes\?subject_id=124785/, reply: { json: { total: 0, data: [] } } },
    { host: 'api.bgm.tv', method: 'GET', match: /^\/v0\/episodes\?/, reply: { json: { total: 28, data: [{ id: 1, type: 0, sort: 1, name: '冒険の終わり', name_cn: '冒险结束', airdate: '2023-09-29', duration: '00:26:00', desc: '第一话' }, { id: 2, type: 1, sort: 2, name: 'SP', name_cn: '' }, { id: 3, type: 0, sort: 2, name: 'Ep2', name_cn: '', airdate: '2023-10-06' }] } } },
    { host: 'bgm.tv', method: 'GET', match: /^\/subject\/400602\/comments/, reply: { text: COMMENT_HTML } },
    // 书籍详情：platform=小说
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/124785', reply: { json: { id: 124785, type: 1, name: '転スラ', name_cn: '转生史莱姆', platform: '小说', date: '2014-05-30', eps: 249, volumes: 23, images: { large: 'https://lain.bgm.tv/pic/cover/l/b.jpg' }, rating: { score: 6.3, rank: 9608, total: 100 }, tags: [], summary: '书' } } },
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/124785/characters', reply: { json: [] } },
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/124785/persons', reply: { status: 500, json: { message: 'boom' } } },
    { host: 'api.bgm.tv', method: 'GET', match: '/v0/subjects/124785/subjects', reply: { json: [] } },
    { host: 'bgm.tv', method: 'GET', match: /^\/subject\/124785\/comments/, reply: { text: '<html><body>没有评论</body></html>' } },
  ]
}

test('bangumi 目录：搜索按板块筛选并规范化卡片', async () => {
  const f = mockFetch(bgmRoutes())
  const bgm = createBangumiCatalog({ fetchImpl: f })
  const r = await bgm.search({ mode: 'manga', keyword: '测测' })
  // 书籍搜索带「漫画」公共标签筛选；结果再按 platform 只留漫画
  const body = JSON.parse(f.calls[0].body)
  assert.equal(body.keyword, '测测')
  assert.deepEqual(body.filter, { type: [1], meta_tags: ['漫画'] })
  assert.equal(body.sort, 'match')
  assert.match(f.calls[0].search, /limit=20&offset=0/)
  assert.deepEqual(r.items.map((x) => x.id), [2])
  assert.equal(r.items[0].title, '测测漫画')
  assert.equal(r.items[0].badge, '漫画')
  assert.equal(r.items[0].mode, 'manga')
  assert.equal(r.hasMore, false) // 这一页原始只回了 3 条，不足一页
  assert.equal(r.total, 42)
  // 翻页：page=2 → offset=40
  await bgm.search({ mode: 'anime', keyword: '翻页', page: 2 })
  assert.match(f.calls.at(-1).search, /limit=20&offset=40/)

  // 轻小说搜索带「轻小说」标签
  const f2 = mockFetch(bgmRoutes())
  const bgm2 = createBangumiCatalog({ fetchImpl: f2 })
  const n = await bgm2.search({ mode: 'novel', keyword: '测测' })
  assert.deepEqual(JSON.parse(f2.calls[0].body).filter, { type: [1], tag: ['轻小说'] })
  assert.deepEqual(n.items.map((x) => x.id), [1])
  assert.equal(n.items[0].mode, 'novel')
  assert.equal(n.items[0].total, 120)

  // 动画搜索：type=2，卡片字段规范化
  const f3 = mockFetch(bgmRoutes())
  const a = await createBangumiCatalog({ fetchImpl: f3 }).search({ mode: 'anime', keyword: '测测' })
  assert.deepEqual(JSON.parse(f3.calls[0].body).filter, { type: [2] })
  assert.deepEqual(a.items.map((x) => x.id), [3])
  const c = a.items[0]
  assert.equal(c.provider, 'bangumi')
  assert.equal(c.title, '测测动画')
  assert.equal(c.score, 8.5)
  assert.equal(c.year, 2023)
  assert.equal(c.total, 12)
  assert.equal(c.badge, 'TV')

  // 空关键词不发请求
  const f4 = mockFetch(bgmRoutes())
  const empty = await createBangumiCatalog({ fetchImpl: f4 }).search({ mode: 'anime', keyword: '   ' })
  assert.deepEqual(empty, { items: [], hasMore: false, total: 0 })
  assert.equal(f4.calls.length, 0)
})

test('bangumi 目录：发现页 热门 / 排行 / 标签', async () => {
  const f = mockFetch(bgmRoutes())
  const bgm = createBangumiCatalog({ fetchImpl: f })

  await bgm.discover({ mode: 'anime', tab: 'hot' })
  let body = JSON.parse(f.calls.at(-1).body)
  assert.equal(body.sort, 'heat')
  assert.deepEqual(body.filter, { type: [2] })

  const rank = await bgm.discover({ mode: 'anime', tab: 'rank' })
  body = JSON.parse(f.calls.at(-1).body)
  assert.equal(body.sort, 'rank')
  assert.deepEqual(body.filter, { type: [2], rank: ['>0'] })
  assert.equal(rank.items[0].rank, 5)

  const topic = await bgm.discover({ mode: 'anime', tab: 'category', topic: '恋爱' })
  body = JSON.parse(f.calls.at(-1).body)
  assert.equal(body.sort, 'heat')
  assert.deepEqual(body.filter, { type: [2], tag: ['恋爱'] })
  assert.equal(topic.items.some((x) => x.title === '带标签恋爱'), true)
  assert.equal(topic.hasMore, false) // 样例只回了 2 条；真实接口满 20 条才标还有下一页
  // 翻页：page=1 → offset=20
  await bgm.discover({ mode: 'anime', tab: 'hot', page: 1 })
  assert.match(f.calls.at(-1).search, /limit=20&offset=20/)

  await bgm.discover({ mode: 'novel', tab: 'tag', topic: '转生' })
  body = JSON.parse(f.calls.at(-1).body)
  assert.deepEqual(body.filter, { type: [1], tag: ['轻小说', '转生'] })

  await bgm.discover({ mode: 'manga', tab: 'hot' })
  body = JSON.parse(f.calls.at(-1).body)
  assert.deepEqual(body.filter, { type: [1], meta_tags: ['漫画'] })

  // 分类/标签没选时直接返回空，不请求
  const n = f.calls.length
  const none = await bgm.discover({ mode: 'anime', tab: 'tag', topic: '' })
  assert.deepEqual(none.items, [])
  assert.equal(f.calls.length, n)

  // keepForMode 过滤规则
  assert.equal(keepForMode('novel', { type: 1, platform: '小说' }), true)
  assert.equal(keepForMode('novel', { type: 1, platform: '漫画' }), false)
  assert.equal(keepForMode('manga', { type: 1, platform: '画集' }), false)
})

test('bangumi 目录：新番时间表按星期分组并统一成 https 封面', async () => {
  const f = mockFetch(bgmRoutes())
  const days = await createBangumiCatalog({ fetchImpl: f }).calendar()
  assert.equal(days.length, 2)
  assert.deepEqual(days.map((d) => d.label), ['周一', '周六'])
  assert.equal(days[0].items[0].title, '周一新番')
  assert.equal(days[0].items[0].cover, 'https://lain.bgm.tv/pic/cover/l/30.jpg') // http → https
  assert.equal(days[0].items[0].mode, 'anime')
})

test('bangumi 目录：详情（动画）字段齐全，单个子请求失败不影响整页', async () => {
  const f = mockFetch(bgmRoutes())
  const bgm = createBangumiCatalog({ fetchImpl: f })
  const d = await bgm.detail({ mode: 'anime', id: 400602 })
  assert.equal(d.title, '葬送的芙莉莲')
  assert.deepEqual(d.titleAlt, ['葬送のフリーレン'])
  assert.equal(d.mode, 'anime')
  assert.equal(d.score, 8.5)
  assert.equal(d.scoreCount, 37000)
  assert.equal(d.rank, 43)
  assert.equal(d.total, 28)
  assert.equal(d.platform, 'TV')
  assert.deepEqual(d.tags, [{ name: '治愈', count: 100 }])
  assert.equal(d.summary, '简 介')
  // info：基础字段 + 信息框（别名数组拼成 /）
  const info = Object.fromEntries(d.info.map((x) => [x.label, x.value]))
  assert.equal(info['放送日期'], '2023-09-29')
  assert.equal(info['集数'], '28')
  assert.equal(info['别名'], 'Frieren / 葬送的芙莉蓮')
  assert.equal(info['官方网站'], 'https://example.com')
  // 角色 / 制作 / 关联 / 章节
  assert.equal(d.characters.length, 2)
  assert.deepEqual(d.characters[0].actors, [{ name: '種﨑敦美', image: 'https://lain.bgm.tv/pic/crt/l/a1.jpg' }])
  assert.equal(d.staff[0].relation, '导演')
  assert.equal(d.relations.length, 2)
  assert.equal(d.relations[1].mode, 'anime')
  assert.equal(d.relations[0].mode, 'book')
  assert.deepEqual(d.episodes.map((e) => e.sort), [1, 2]) // 跳过 type=1 的 SP
  assert.equal(d.episodes[0].title, '冒险结束')
  assert.equal(d.episodeTotal, 28)
  // 短评
  assert.equal(d.comments.items.length, 2)
  assert.equal(d.comments.items[0].stars, 9)
  assert.equal(d.comments.items[0].avatar, 'https://lain.bgm.tv/pic/user/l/1.jpg')
  assert.equal(d.comments.items[0].text, '很好看 & 感动\n第二行')
  assert.equal(d.comments.items[1].stars, 0)
  assert.equal(d.comments.hasMore, true)
  assert.equal(d.comments.totalPages, 3)
  assert.equal(d.sourceUrl, 'https://bgm.tv/subject/400602')
})

test('bangumi 目录：书籍详情按 platform 归到轻小说；persons 失败时 staff 为空但其余照常', async () => {
  const f = mockFetch(bgmRoutes())
  const d = await createBangumiCatalog({ fetchImpl: f }).detail({ mode: 'manga', id: 124785 })
  assert.equal(d.mode, 'novel')
  assert.equal(d.platform, '小说')
  assert.equal(d.volumes, 23)
  assert.deepEqual(d.staff, [])
  assert.deepEqual(d.characters, [])
  assert.deepEqual(d.episodes, [])
  assert.deepEqual(d.comments, { items: [], page: 1, hasMore: false, totalPages: 1 })
  const info = Object.fromEntries(d.info.map((x) => [x.label, x.value]))
  assert.equal(info['话数'], '249')
  assert.equal(info['卷数'], '23')
})

test('parseComments：解析星星 / 状态 / 时间 / 头像 / 实体', () => {
  const r = parseComments(COMMENT_HTML)
  assert.equal(r.items.length, 2)
  assert.deepEqual(r.items[0], { user: 'alice', avatar: 'https://lain.bgm.tv/pic/user/l/1.jpg', stars: 9, status: '看过', time: '15h 32m  ago', text: '很好看 & 感动\n第二行' })
  assert.equal(r.items[1].status, '在看')
  assert.equal(r.items[1].time, '2026-12-5 23:22')
  assert.equal(r.totalPages, 3)
  assert.deepEqual(parseComments('<html>nothing</html>'), { items: [], totalPages: 1 })
})

test('目录适配层：AniList 分支（标签 / 分类 / 详情映射 / 新番表）', async () => {
  const calls = []
  const media = (id, o = {}) => ({
    id, type: 'ANIME', format: o.format || 'TV', status: 'FINISHED', season: 'FALL', seasonYear: 2023, episodes: 28, chapters: null, volumes: null, duration: 24,
    averageScore: 89, popularity: 1000, isAdult: false, genres: ['Fantasy', 'Adventure'], tags: [{ name: 'Travel', rank: 96, isMediaSpoiler: false }, { name: 'Spoil', rank: 5, isMediaSpoiler: true }],
    countryOfOrigin: 'JP', synonyms: ['Frieren'], siteUrl: 'https://anilist.co/anime/' + id, bannerImage: '',
    coverImage: { extraLarge: 'https://img/xl.jpg', large: 'https://img/l.jpg' }, title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", native: '葬送のフリーレン', userPreferred: 'Sousou no Frieren' },
    startDate: { year: 2023 }, description: 'A <b>mage</b><br>story ~!spoiler!~',
    studios: { nodes: [{ name: 'MADHOUSE' }] },
    characters: { edges: [{ role: 'MAIN', node: { id: 1, name: { userPreferred: 'Frieren' }, image: { large: 'https://img/c1.jpg' } } }, { role: 'SUPPORTING', node: { id: 2, name: { userPreferred: 'Fern' }, image: { large: 'https://img/c2.jpg' } } }] },
    relations: { edges: [{ relationType: 'ADAPTATION', node: { id: 9, type: 'MANGA', format: 'MANGA', title: { userPreferred: 'Frieren (Manga)' }, coverImage: { large: 'https://img/r.jpg' } } }] },
  })
  const fakeAl = {
    browse: async (args) => { calls.push(args); return { items: [media(154587)], hasNext: true } },
    details: async (id) => { calls.push({ id }); return media(id) },
    schedule: async () => [{ airingAt: Math.floor(new Date(2026, 11, 14, 22, 30).getTime() / 1000), episode: 5, media: media(154587) }, { airingAt: Math.floor(new Date(2026, 11, 14, 23, 0).getTime() / 1000), episode: 6, media: media(154587) }],
  }
  const fakeMeta = { list: async () => [], byId: async () => null }
  const cat = createCatalog({ fetchImpl: mockFetch([]), al: fakeAl, metadata: fakeMeta })

  // 发现：标签 / 分类各走 tag_in / genre_in；热门 TRENDING；排行 SCORE_DESC
  let r = await cat.discover({ provider: 'anilist', mode: 'anime', tab: 'tag', topic: 'Isekai' })
  assert.deepEqual(calls.at(-1).tag_in, ['Isekai'])
  assert.equal(calls.at(-1).sort, 'TRENDING_DESC')
  assert.equal(calls.at(-1).page, 1)
  assert.equal(r.items[0].provider, 'anilist')
  assert.equal(r.items[0].score, 8.9)
  assert.equal(r.items[0].titleAlt, '葬送のフリーレン')
  assert.equal(r.hasMore, true)

  await cat.discover({ provider: 'anilist', mode: 'manga', tab: 'category', topic: 'Romance' })
  assert.deepEqual(calls.at(-1).genre_in, ['Romance'])
  assert.equal(calls.at(-1).type, 'MANGA')
  assert.equal(calls.at(-1).format_not, 'NOVEL')

  await cat.discover({ provider: 'anilist', mode: 'anime', tab: 'rank', page: 1 })
  assert.equal(calls.at(-1).sort, 'SCORE_DESC')
  assert.equal(calls.at(-1).page, 2)

  // 搜索
  r = await cat.search({ provider: 'anilist', mode: 'anime', query: 'Frieren' })
  assert.equal(calls.at(-1).search, 'Frieren')
  assert.equal(calls.at(-1).sort, 'SEARCH_MATCH')
  assert.equal(r.items.length, 1)

  // 详情映射
  const d = await cat.detail({ provider: 'anilist', mode: 'anime', id: 154587 })
  assert.equal(d.title, 'Sousou no Frieren')
  assert.equal(d.score, 8.9)
  assert.equal(d.summary, 'A mage\nstory （剧透已隐藏）')
  assert.deepEqual(d.characters.map((c) => c.relation), ['主角', '配角'])
  assert.equal(d.relations[0].relation, '改编')
  assert.equal(d.relations[0].mode, 'manga')
  assert.equal(d.staff[0].name, 'MADHOUSE')
  assert.equal(d.tags.some((t) => t.name === 'Spoil'), false) // 剧透标签不展示
  const info = Object.fromEntries(d.info.map((x) => [x.label, x.value]))
  assert.equal(info['制作公司'], 'MADHOUSE')
  assert.equal(info['状态'], '完结')
  assert.ok(d.note.includes('短评'))
  assert.equal(d.episodes.length, 0)

  // 新番表：同一部作品同一天只留一条，按周一..周日排
  const sch = await cat.schedule({ provider: 'anilist', mode: 'anime' })
  assert.equal(sch.days.length, 7)
  assert.deepEqual(sch.days.map((x) => x.weekday), [1, 2, 3, 4, 5, 6, 7])
  const mon = sch.days[0].items
  assert.equal(mon.length, 1)
  assert.equal(mon[0].time, '22:30')
  assert.equal(mon[0].episode, 5)
})

test('目录适配层：MAL 分支与不支持的模块给出说明；未知数据源报 BAD', async () => {
  const malItem = (id, mode) => ({
    id: 'meta-mal-' + id, meta: { provider: 'mal', id },
    title: { romaji: 'Sousou no Frieren ' + id, english: 'Frieren EN' }, coverImage: { large: 'https://img/m.jpg' }, averageScore: 88,
    seasonYear: 2023, episodes: mode === 'anime' ? 28 : null, chapters: mode === 'anime' ? null : 100, format: mode === 'anime' ? 'TV' : 'MANGA',
    genres: ['Adventure', 'Fantasy'], description: 'mal summary', synonyms: ['Alt'], status: 'FINISHED', siteUrl: 'https://myanimelist.net/anime/' + id,
  })
  let listArgs = null
  const fakeMeta = {
    list: async (a) => { listArgs = a; return [malItem(52991, a.mode)] },
    byId: async () => malItem(52991, 'anime'),
  }
  const cat = createCatalog({ fetchImpl: mockFetch([]), al: null, metadata: fakeMeta })

  // 热门
  let r = await cat.discover({ provider: 'mal', mode: 'anime', tab: 'hot' })
  assert.deepEqual(listArgs, { provider: 'mal', mode: 'anime', kind: 'TRENDING', limit: 24 })
  assert.equal(r.items[0].provider, 'mal')
  assert.equal(r.items[0].id, 52991)
  assert.equal(r.items[0].score, 8.8)
  assert.equal(r.items[0].titleAlt, 'Frieren EN')
  assert.equal(r.hasMore, false)

  // 排行走 POPULAR
  await cat.discover({ provider: 'mal', mode: 'anime', tab: 'rank' })
  assert.equal(listArgs.kind, 'POPULAR')

  // 分类 / 标签 / 新番表：不请求，给说明
  for (const tab of ['category', 'tag']) {
    r = await cat.discover({ provider: 'mal', mode: 'anime', tab, topic: 'Romance' })
    assert.deepEqual(r.items, [])
    assert.ok(r.note.includes('不支持'))
  }
  r = await cat.discover({ provider: 'mal', mode: 'anime', tab: 'schedule' })
  assert.ok(r.note.includes('时间表'))

  // 搜索
  r = await cat.search({ provider: 'mal', mode: 'anime', query: 'Frieren' })
  assert.equal(listArgs.search, 'Frieren')
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].badge, 'TV')

  // 详情：只有基础信息，带 limited 标记与说明
  const d = await cat.detail({ provider: 'mal', mode: 'anime', id: 52991 })
  assert.equal(d.limited, true)
  assert.equal(d.title, 'Sousou no Frieren 52991')
  assert.deepEqual(d.tags.map((t) => t.name), ['Adventure', 'Fantasy'])
  assert.equal(d.characters.length, 0)
  assert.ok(d.note.includes('基础资料'))
  const info = Object.fromEntries(d.info.map((x) => [x.label, x.value]))
  assert.equal(info['状态'], '完结')
  assert.equal(info['集数'], '28')

  // 短评：非 Bangumi 数据源不请求
  const c = await cat.comments({ provider: 'mal', id: 1 })
  assert.deepEqual(c.items, [])
  assert.ok(c.note.includes('Bangumi'))

  // 未知数据源
  await assert.rejects(() => cat.search({ provider: 'nope', query: 'x' }), (e) => e.code === 'BAD')
  await assert.rejects(() => cat.detail({ provider: 'bangumi', id: '' }), (e) => e.code === 'BAD')

  // 分类 / 标签清单
  assert.ok(FACETS.bangumi.anime.categories.length >= 8)
  assert.ok(FACETS.bangumi.manga.tags.length >= 6)
  assert.deepEqual(cat.facets({ provider: 'mal', mode: 'anime' }), { categories: [], tags: [] })
  assert.deepEqual(cat.facets({ provider: 'nope', mode: 'anime' }), { categories: [], tags: [] })
  assert.equal(cat.providers().length, 3)
  assert.equal(cat.providers()[0].id, 'bangumi')
})

test('weekStart：周一是这一周的第一天', () => {
  const sat = new Date(2026, 11, 19, 15, 0) // 2026-12-19 周六
  const s = weekStart(sat)
  assert.equal(s.getDay(), 1)
  assert.equal(s.getDate(), 14) // 周一 12-14
  assert.equal(s.getHours(), 0)
})

test('api 通道：catalog:discover / catalog:search / catalog:detail / catalog:schedule / catalog:facets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-cat-'))
  const store = new Store(dir)
  const fetchImpl = mockFetch(bgmRoutes())
  const api = createApi({ store, zipUrl: (f, e) => e, fetchImpl })
  try {
    assert.equal(store.settings.metadata, 'bangumi') // 默认数据源是 Bangumi

    let r = await api.call('catalog:providers')
    assert.equal(r.ok, true)
    assert.deepEqual(r.value.map((p) => p.id), ['bangumi', 'anilist', 'mal'])

    r = await api.call('catalog:facets', { provider: 'bangumi', mode: 'anime' })
    assert.equal(r.ok, true)
    assert.ok(r.value.categories.includes('恋爱') || r.value.categories.some((c) => c.label === '恋爱'))

    r = await api.call('catalog:discover', { provider: 'bangumi', mode: 'anime', tab: 'hot' })
    assert.equal(r.ok, true)
    assert.equal(r.value.items[0].id, 10)

    r = await api.call('catalog:schedule', { provider: 'bangumi', mode: 'anime' })
    assert.equal(r.ok, true)
    assert.equal(r.value.days.length, 2)
    assert.equal(typeof r.value.today, 'number')

    r = await api.call('catalog:search', { provider: 'bangumi', mode: 'anime', query: '测测' })
    assert.equal(r.ok, true)
    assert.deepEqual(r.value.items.map((x) => x.id), [3])

    r = await api.call('catalog:detail', { provider: 'bangumi', mode: 'anime', id: 400602 })
    assert.equal(r.ok, true)
    assert.equal(r.value.title, '葬送的芙莉莲')
    assert.equal(r.value.characters.length, 2)

    r = await api.call('catalog:comments', { provider: 'bangumi', id: 400602, page: 1 })
    assert.equal(r.ok, true)
    assert.equal(r.value.items.length, 2)

    // 网络错误 → 统一错误码 OFFLINE
    const offline = createApi({ store: new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'omni-cat-'))), zipUrl: (f, e) => e, fetchImpl: async () => { throw new TypeError('fetch failed') } })
    r = await offline.call('catalog:discover', { provider: 'bangumi', mode: 'anime', tab: 'hot' })
    assert.equal(r.ok, false)
    assert.equal(r.error.code, 'OFFLINE')
  } finally {
    clearInterval(store._cacheTimer)
    store.flush()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})