'use strict'
// 阶段 4：弹幕（签名 / 搜索 / 评论规范化 / 本地 XML+JSON 解析）单元测试。运行：node --test test/*.test.js
const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('crypto')

const { createDanmaku, sign, parseLocal, parseXml, normalizeList, decodeEntities } = require('../main/danmaku')

const okJson = (obj) => ({ ok: true, status: 200, headers: new Map(), json: async () => obj })

test('danmaku: 签名 = base64(sha256(AppId + Timestamp + Path + AppSecret))', () => {
  const expect = crypto.createHash('sha256').update('app1231700000000/api/v2/search/episodessecret').digest('base64')
  assert.equal(sign('app123', 1700000000, '/api/v2/search/episodes', 'secret'), expect)
})

test('danmaku: 搜索 / 评论带正确请求头并规范化结果；结果有缓存', async () => {
  const seen = []
  const longText = '弹'.repeat(400)
  const d = createDanmaku({
    now: () => 1700000000000,
    getConfig: () => ({ appId: 'id1', appSecret: 'sec1' }),
    fetchImpl: async (url, opts) => {
      seen.push({ url, headers: opts.headers })
      if (url.includes('/api/v2/search/episodes')) return okJson({ animes: [
        { animeId: 1, animeTitle: '葬送的芙莉莲', typeDescription: 'TV动画', episodes: [{ episodeId: 111, episodeTitle: '第1话' }, { episodeId: 112, episodeTitle: '第2话' }] },
        { animeId: 2, animeTitle: '无职转生', typeDescription: 'TV动画', episodes: [{ episodeId: 222, episodeTitle: '第1话' }] },
      ] })
      if (url.includes('/api/v2/comment/111')) return okJson({ count: 3, comments: [
        { cid: 1, p: '12.5,1,16777215,abc', m: '来了' },
        { cid: 2, p: '3.25,5,16711680,def', m: '顶部' },
        { cid: 3, p: '0,4,#00ff00,ghi', m: longText },
        { cid: 4, p: 'bad,1,0,xx', m: '坏时间' },
        { cid: 5, p: '9,1,0,xx', m: '   ' },
      ] })
      throw new Error('unexpected ' + url)
    },
  })
  assert.equal(d.configured(), true)

  const s = await d.search({ title: '葬送的芙莉莲', episode: 1 })
  assert.equal(s.items.length, 3)
  assert.deepEqual(s.items[0], { animeId: 1, animeTitle: '葬送的芙莉莲', typeDescription: 'TV动画', episodeId: '111', episodeTitle: '第1话' })
  assert.ok(!seen[0].url.includes(' '), '空格被编码')
  assert.match(seen[0].url, /anime=%E8%91%AC%E9%80%81%E7%9A%84%E8%8A%99%E8%8E%89%E8%8E%B2&episode=1$/)
  const path = new URL(seen[0].url).pathname
  const h = seen[0].headers
  assert.equal(h['X-AppId'], 'id1')
  assert.equal(h['X-Timestamp'], '1700000000')
  assert.equal(h['X-Signature'], sign('id1', 1700000000, path, 'sec1'))
  await d.search({ title: '葬送的芙莉莲', episode: 1 })
  assert.equal(seen.length, 1, '第二次搜索命中缓存')

  const c = await d.comments({ episodeId: 111 })
  assert.equal(c.count, 3)
  assert.deepEqual(c.items.map((x) => x.t), [0, 3.25, 12.5], '按时间排序，丢弃坏时间与空文字')
  assert.deepEqual(c.items[0], { t: 0, mode: 4, color: 0x00ff00, text: longText.slice(0, 300) })
  assert.deepEqual(c.items[1], { t: 3.25, mode: 5, color: 16711680, text: '顶部' })
  assert.deepEqual(c.items[2], { t: 12.5, mode: 1, color: 16777215, text: '来了' })
  assert.match(seen[1].url, /\/api\/v2\/comment\/111\?withRelated=true&chConvert=1$/)
  assert.equal(seen[1].headers['X-Signature'], sign('id1', 1700000000, '/api/v2/comment/111', 'sec1'))
  await d.comments({ episodeId: 111 })
  assert.equal(seen.length, 2, '第二次拉评论命中缓存')

  await assert.rejects(d.comments({ episodeId: 'abc' }), /剧集 ID 无效/)
  await assert.rejects(d.search({ title: '  ' }), /番剧名/)
})

test('danmaku: 未配置凭证报 DANMAKU_AUTH 且不发请求；401/403 与 429 有可读错误', async () => {
  let calls = 0
  const none = createDanmaku({ getConfig: () => ({ appId: '', appSecret: '' }), fetchImpl: async () => { calls++; return okJson({}) } })
  assert.equal(none.configured(), false)
  await assert.rejects(none.search({ title: 'x' }), (e) => e.code === 'DANMAKU_AUTH' && /设置/.test(e.message))
  assert.equal(calls, 0, '缺凭证时不发网络请求')

  const denied = createDanmaku({
    getConfig: () => ({ appId: 'bad', appSecret: 'bad' }),
    fetchImpl: async () => ({ ok: false, status: 403, headers: new Map([['x-error-message', 'Invalid AppId']]) }),
  })
  await assert.rejects(denied.search({ title: 'x' }), (e) => e.code === 'DANMAKU_AUTH' && /Invalid AppId/.test(e.message))
  const limited = createDanmaku({
    getConfig: () => ({ appId: 'a', appSecret: 'b' }),
    fetchImpl: async () => ({ ok: false, status: 429, headers: new Map() }),
  })
  await assert.rejects(limited.search({ title: 'x' }), (e) => e.code === 'RATE')
  const offline = createDanmaku({
    getConfig: () => ({ appId: 'a', appSecret: 'b' }),
    fetchImpl: async () => { throw new Error('ECONNREFUSED') },
  })
  await assert.rejects(offline.search({ title: 'x' }), (e) => e.code === 'OFFLINE' && /弹弹play/.test(e.message))
})

test('danmaku: 本地 B 站 XML 解析（实体解码 / CDATA / 模式色彩 / 过滤坏行）', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><i>
    <d p="12.345,1,25,16777215,1700000000,0,abc,1">第一条 &amp; 弹幕</d>
    <d p="3.5,5,25,16711680,1700000000,0,abc,2"><![CDATA[顶部 & 高能]]></d>
    <d p="7,4,25,255,1700000000,0,abc,3">底部 &#x2764;</d>
    <d p="8,6,25,16776960,1700000000,0,abc,4">逆向按滚动</d>
    <d p="oops,1,25,0,0,0,a,5">坏时间</d>
    <d p="9,1,25,0,0,0,a,6">   </d>
  </i>`
  const items = parseXml(xml)
  assert.equal(items.length, 4)
  assert.deepEqual(items[0], { t: 3.5, mode: 5, color: 16711680, text: '顶部 & 高能' })
  assert.deepEqual(items[1], { t: 7, mode: 4, color: 255, text: '底部 ❤' })
  assert.deepEqual(items[2], { t: 8, mode: 1, color: 16776960, text: '逆向按滚动' })
  assert.deepEqual(items[3], { t: 12.35, mode: 1, color: 16777215, text: '第一条 & 弹幕' })
  assert.equal(decodeEntities('a &lt;b&gt; &quot;c&quot; &#39;d&#39; &#65;'), `a <b> "c" 'd' A`)

  const r = parseLocal('\uFEFF' + xml)
  assert.equal(r.format, 'xml')
  assert.equal(r.items.length, 4)
})

test('danmaku: 本地 JSON 解析（规范化数组 / 弹弹play p+m / 包装对象），空与坏文件给可读错误', () => {
  const a = parseLocal(JSON.stringify([{ t: 5, mode: 4, color: '#ff0000', text: '红' }, { time: 1.2, text: '来' }]))
  assert.equal(a.format, 'json')
  assert.deepEqual(a.items, [{ t: 1.2, mode: 1, color: 16777215, text: '来' }, { t: 5, mode: 4, color: 16711680, text: '红' }])
  const b = parseLocal(JSON.stringify({ comments: [{ p: '2,5,255,uid', m: '顶' }] }))
  assert.deepEqual(b.items, [{ t: 2, mode: 5, color: 255, text: '顶' }])
  assert.equal(parseLocal(JSON.stringify({ items: [{ t: 1, text: 'x' }] })).items[0].text, 'x')
  assert.throws(() => parseLocal(''), /空/)
  assert.throws(() => parseLocal('{not json'), /无法识别/)
  assert.throws(() => parseLocal('{"foo":1}'), /没有找到弹幕/)
  assert.throws(() => parseLocal('<i></i>'), /没有找到弹幕/)
  assert.throws(() => parseLocal('[]'), /没有可用的弹幕/)

  const d = createDanmaku().local({ content: JSON.stringify([{ t: 1, text: '从 api 通道来' }]) })
  assert.equal(d.count, 1)
  assert.equal(d.format, 'json')
  assert.equal(d.items[0].text, '从 api 通道来')
})

test('danmaku: normalizeList 兼容数字模式 / 时间上限 / 数量上限', () => {
  assert.deepEqual(normalizeList(null), [])
  const items = normalizeList([{ t: 1, mode: 7, color: 'white', text: '高级按滚动' }, { t: 999999, text: '太久' }])
  assert.deepEqual(items, [{ t: 1, mode: 1, color: 16777215, text: '高级按滚动' }])
})