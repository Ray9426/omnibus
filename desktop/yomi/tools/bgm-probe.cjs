// Bangumi 详情聚合的端到端验证（走本机代理，只在开发时跑）
const { ProxyAgent, setGlobalDispatcher } = require('undici')
setGlobalDispatcher(new ProxyAgent(process.env.BGM_PROXY || 'http://127.0.0.1:7890'))
const { createBangumi } = require('../main/bangumi.js')

;(async () => {
  const bgm = createBangumi({ fetchImpl: globalThis.fetch, cache: null, getToken: () => '' })
  const id = process.argv[2] || 464376
  const t0 = Date.now()
  const d = await bgm.detail(id, 'anime', { commentLimit: 5 })
  console.log('耗时', Date.now() - t0, 'ms')
  console.log('标题:', d.media?.title?.userPreferred)
  console.log('infobox 字段:', d.media?.bgm?.infobox?.length)
  console.log('评分:', d.media?.bgm?.ratingScore, '排名:', d.media?.bgm?.ratingRank, '评价数:', d.media?.bgm?.ratingTotal)
  console.log('收藏统计:', JSON.stringify(d.media?.bgm?.collection))
  console.log('标签票数:', (d.media?.tags || []).slice(0, 4).map((t) => `${t.name}=${t.count}`).join(' | '))
  console.log('角色:', d.characters?.length, '| 首个:', d.characters?.[0]?.name, d.characters?.[0]?.relation, '| 声优数:', d.characters?.[0]?.actors?.length)
  console.log('制作人员:', d.persons?.length, '| 首个:', d.persons?.[0]?.name, d.persons?.[0]?.relation)
  console.log('关联条目:', d.relations?.length, '|', d.relations?.map((r) => `${r.relation}:${r.name_cn || r.name}`).join(' | '))
  console.log('章节:', d.episodes?.length, '| 首集:', d.episodes?.[0]?.name_cn)
  console.log('评论:', d.comments?.length, '|', d.comments?.[0] && JSON.stringify(d.comments[0]).slice(0, 200))
})().catch((e) => console.log('ERR', e.message, e.cause?.message || ''))
