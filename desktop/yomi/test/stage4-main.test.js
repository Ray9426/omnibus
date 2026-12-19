'use strict'
// 阶段 4 主进程：断点续（library.resume）、弹幕设置（publicSettings 脱敏）、api 新通道、ext:stream 透传弹幕地址。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { Store } = require('../main/store')
const { Library, cleanResume } = require('../main/library')
const { createApi } = require('../main/api')

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'om-s4-'))

test('library.setResume: 只写 resume，不改 updatedAt / dirty；落盘后重启能读回', () => {
  const dir = tmpDir()
  const lib = new Library({ dir })
  const a = lib.save({ mode: 'anime', title: '葬送的芙莉莲', total: 28, status: 'current', progress: 2 })
  lib.flush()
  const before = lib.get(a.key)
  assert.equal(before.resume, null)
  const saved = lib.setResume(a.key, { ep: 1, pos: 1234.56, dur: 1440, bogus: 'x' })
  assert.deepEqual(saved.resume.ep, 1)
  assert.equal(saved.resume.pos, 1234.6)
  assert.equal(saved.resume.dur, 1440)
  assert.equal(saved.resume.bogus, undefined)
  assert.equal(typeof saved.resume.at, 'number')
  assert.equal(saved.updatedAt, before.updatedAt, '断点不改 updatedAt')
  assert.equal(saved.dirty, before.dirty, '断点不算待同步改动')
  assert.equal(saved.progress, 2)
  assert.equal(lib.setResume('anime:nope', { ep: 1 }), null)

  // 空对象 / 非对象 → null；不合法数值被夹住
  assert.equal(cleanResume(null), null)
  assert.equal(cleanResume({}), null)
  assert.deepEqual({ ...cleanResume({ ch: -3, page: 2, pct: 9.9, pos: -5 }) }, { ch: 0, pos: 0, page: 2, pct: 1, at: cleanResume({ pct: 0 }).at })

  lib.flush()
  const again = new Library({ dir })
  assert.equal(again.get(a.key).resume.pos, 1234.6, 'resume 写进 library.json，重启读回')
  assert.equal(again.get(a.key).resume.ep, 1)
  const b = again.save({ mode: 'manga', title: '药屋少女的呢喃' })
  const c = again.save({ key: b.key, resume: { ch: 3, page: 12, total: 41 } })
  assert.equal(c.resume.page, 12, 'save 也接受 resume 字段')
})

test('store: 弹幕默认值与弹弹play 凭证脱敏；autoLangs 默认含 zh 且旧设置自动补 zh', () => {
  const dir = tmpDir()
  const s = new Store(dir)
  assert.deepEqual(s.settings.extensions.autoLangs, ['zh', 'all', 'en'])
  assert.equal(s.settings.player.skipSeconds, 85)
  assert.equal(s.settings.player.endSkip, 85)
  assert.deepEqual(s.settings.danmaku, { show: true, opacity: 1, size: 24, speed: 1, area: 1, dandanAppId: '', dandanAppSecret: '' })

  s.patchSettings({ danmaku: { dandanAppId: 'app1', dandanAppSecret: 'sec1' } })
  const pub = s.publicSettings()
  assert.equal(pub.danmaku.dandanAppId, 'app1')
  assert.equal(pub.danmaku.dandanAppSecret, undefined, 'AppSecret 不离开主进程')
  assert.equal(pub.danmaku.dandanConfigured, true)
  assert.equal(s.settings.danmaku.dandanAppSecret, 'sec1', '主进程里仍保留')

  // 模拟阶段 3 之前的老设置文件：autoLangs 只有 en/all
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ extensions: { autoLangs: ['en', 'all'] } }))
  const old = new Store(dir)
  assert.deepEqual(old.settings.extensions.autoLangs, ['zh', 'en', 'all'], '老设置补上 zh 且不重复')
})

test('api: lib:resume / danmaku:local / ext:stream 透传弹幕地址', async () => {
  const dir = tmpDir()
  const store = new Store(dir)
  const api = createApi({ store, zipUrl: () => '', streamUrl: (u, h) => `deepsync://stream?u=${encodeURIComponent(u)}`, fetchImpl: async () => ({ ok: false, status: 500 }) })

  const saved = await api.call('lib:save', { mode: 'novel', title: '无职转生', total: 262 })
  assert.ok(saved.ok)
  const key = saved.value.key
  const r = await api.call('lib:resume', { key, resume: { ch: 4, pct: 0.42 } })
  assert.ok(r.ok)
  assert.equal(r.value.resume.ch, 4)
  assert.equal(r.value.resume.pct, 0.42)
  assert.equal((await api.call('lib:resume', { key: 'novel:none', resume: { ch: 1 } })).ok, false)
  assert.equal((await api.call('library:linkGet', { localKey: 'src:novel:abc' })).value, null)
  await api.call('library:link', { localKey: 'src:novel:abc', mediaId: 'ext:lnr.quanben:https://x/1' })
  assert.equal((await api.call('library:linkGet', { localKey: 'src:novel:abc' })).value, 'ext:lnr.quanben:https://x/1')

  // 隐身模式不记断点
  store.patchSettings({ incognito: true })
  assert.equal((await api.call('lib:resume', { key, resume: { ch: 9 } })).value, null)
  store.patchSettings({ incognito: false })

  const local = await api.call('danmaku:local', { content: '<i><d p="1.5,1,25,16777215,0,0,a,1">你好</d></i>', name: 'a.xml' })
  assert.ok(local.ok)
  assert.equal(local.value.count, 1)
  assert.deepEqual(local.value.items[0], { t: 1.5, mode: 1, color: 16777215, text: '你好' })

  // 没配凭证 → 通道返回可读错误，不去请求弹弹play
  const denied = await api.call('danmaku:dandanSearch', { title: '葬送的芙莉莲' })
  assert.equal(denied.ok, false)
  assert.match(denied.error.message, /AppId/)

  const stream = await api.call('ext:stream', { video: { url: 'https://v/a.m3u8', headers: { Referer: 'https://r/' }, subtitles: [], audios: [], danmaku: 'https://v/d.xml' } })
  assert.ok(stream.ok)
  assert.match(stream.value.url, /^deepsync:\/\/stream\?u=/)
  assert.match(stream.value.danmaku, /^deepsync:\/\/stream\?u=.*d\.xml/)
  const noD = await api.call('ext:stream', { video: { url: 'https://v/a.m3u8', headers: {}, subtitles: [] } })
  assert.equal(noD.value.danmaku, '')
})