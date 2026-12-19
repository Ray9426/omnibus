'use strict'
// 阶段 7：书架数据层（library 扩展字段 / setMeta / upsertDerived / removeCategory / 设置默认值）。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { Library, makeKey, PUB_STATUSES, UPDATE_FREQS, LANGUAGES, shelfDefaults } = require('../main/library')

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'om-shelf-'))

test('shelf: 常量与新建条目默认书架字段', () => {
  assert.deepEqual(PUB_STATUSES, ['unknown', 'ongoing', 'completed'])
  assert.ok(UPDATE_FREQS.includes('manual') && UPDATE_FREQS.includes('6h') && UPDATE_FREQS.includes('default'))
  assert.deepEqual(LANGUAGES, ['', 'zh', 'ja', 'en', 'ko', 'other'])

  const lib = new Library({ dir: tmpDir() })
  const it = lib.save({
    mode: 'manga', title: '测试漫画', total: 10,
    publicationStatus: 'ongoing', r18: true, updateFreq: '6h', language: 'ja',
  })
  assert.equal(it.origin, 'manual') // src local 且无 origin → 手动添加归在线收藏
  assert.equal(it.bookmarked, false)
  assert.deepEqual(it.categories, [])
  assert.deepEqual(it.tags, [])
  assert.equal(it.publicationStatus, 'ongoing')
  assert.equal(it.r18, true)
  assert.equal(it.updateFreq, '6h')
  assert.equal(it.language, 'ja')

  // 非法值回头默认、进度会记录最近阅读时间
  const it2 = lib.save({ key: it.key, publicationStatus: 'bad', updateFreq: '2m', language: 'fr', progress: 3 })
  assert.equal(it2.publicationStatus, 'unknown')
  assert.equal(it2.updateFreq, 'default')
  assert.equal(it2.language, '')
  assert.ok(it2.lastReadAt > 0)
})

test('shelf: setMeta 只改书架字段，不置 dirty、不改 updatedAt', () => {
  const lib = new Library({ dir: tmpDir() })
  const it = lib.save({ mode: 'anime', title: '芙莉莲', total: 28, status: 'current' })
  const before = { ...lib.get(it.key) }
  assert.equal(before.dirty, true) // 新建默认 dirty，先清掉以验证 setMeta 不再置脏
  lib.get(it.key).dirty = false
  const updatedBefore = lib.get(it.key).updatedAt

  const r = lib.setMeta(it.key, {
    bookmarked: true, categories: ['c1', 'c2', 'c1', '  '], tags: ['奇幻', '冒险'],
    publicationStatus: 'ongoing', r18: true, updateFreq: '12h', language: 'ja',
  })
  assert.equal(r.bookmarked, true)
  assert.deepEqual(r.categories, ['c1', 'c2'])
  assert.deepEqual(r.tags, ['奇幻', '冒险'])
  assert.equal(r.publicationStatus, 'ongoing')
  assert.equal(r.r18, true)
  assert.equal(r.updateFreq, '12h')
  assert.equal(r.language, 'ja')
  const after = lib.get(it.key)
  assert.equal(after.dirty, false)
  assert.equal(after.updatedAt, updatedBefore)
  assert.equal(lib.setMeta('missing', { bookmarked: true }), null)
})

test('shelf: upsertDerived 建立本地导入 / 离线下载条目，重复调用只补齐不新建', () => {
  const lib = new Library({ dir: tmpDir() })
  const key = makeKey('anime', 'local', 'l0123456789ab')
  const d1 = lib.upsertDerived({ mode: 'anime', src: 'local', mediaId: 'l0123456789ab', title: '本地番', cover: 'c.jpg', total: 12 })
  assert.equal(d1.key, key)
  assert.equal(d1.origin, 'local')
  assert.equal(d1.status, 'planned')
  assert.equal(d1.dirty, false)
  assert.equal(d1.total, 12)

  const d2 = lib.upsertDerived({ mode: 'anime', src: 'local', mediaId: 'l0123456789ab', title: '本地番改名', total: 14 })
  assert.equal(d2.key, key)
  assert.equal(d2.title, '本地番改名')
  assert.equal(d2.total, 14)
  assert.equal(d2.origin, 'local')
  assert.equal(lib.list('anime').length, 1)

  const off = lib.upsertDerived({ mode: 'manga', src: 'offline', mediaId: 'd1234567', title: '离线漫', total: 3 })
  assert.equal(off.key, 'manga:offline-d1234567')
  assert.equal(off.origin, 'offline')
  assert.equal(off.dirty, false)

  // 非法参数不建条目
  assert.equal(lib.upsertDerived({ mode: 'music', src: 'local', mediaId: 'x', title: 'x' }), null)
  assert.equal(lib.upsertDerived({ mode: 'anime', src: 'bangumi', mediaId: 'x', title: 'x' }), null)
})

test('shelf: removeCategory 从该板块条目摘掉分类，不影响其他板块', () => {
  const lib = new Library({ dir: tmpDir() })
  const a = lib.save({ mode: 'anime', title: 'A', categories: ['c1', 'c2'] })
  const m = lib.save({ mode: 'manga', title: 'M', categories: ['c1'] })
  lib.setMeta(a.key, { categories: ['c1', 'c2'] })
  lib.setMeta(m.key, { categories: ['c1'] })
  const touched = lib.removeCategory('anime', 'c1')
  assert.equal(touched, 1)
  assert.deepEqual(lib.get(a.key).categories, ['c2'])
  assert.deepEqual(lib.get(m.key).categories, ['c1'])
  assert.equal(lib.removeCategory('anime', 'nope'), 0)
})

test('shelf: 旧库加载时补齐默认字段，不清旧数据', () => {
  const dir = tmpDir()
  fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({
    version: 1, updatedAt: 1,
    items: {
      'anime:bangumi-253': {
        key: 'anime:bangumi-253', mode: 'anime', src: 'bangumi', mediaId: '253', ids: { bangumi: 253 },
        title: '星际牛仔', cover: 'c', total: 26, status: 'current', progress: 5, score: 8,
        addedAt: 100, updatedAt: 200, syncedAt: 200, dirty: false, resume: null,
      },
    },
  }))
  const lib = new Library({ dir })
  const old = lib.get('anime:bangumi-253')
  assert.equal(old.title, '星际牛仔')
  assert.equal(old.progress, 5)
  assert.equal(old.origin, 'tracker')
  assert.equal(old.bookmarked, false)
  assert.deepEqual(old.categories, [])
  assert.equal(old.publicationStatus, 'unknown')
  assert.equal(old.r18, false)
  assert.equal(old.updateFreq, 'default')
  assert.equal(old.language, '')
  assert.equal(old.lastReadAt, 0)

  // 直接调用 shelfDefaults 时幂等
  const once = { ...old }
  shelfDefaults(once)
  assert.deepEqual(once, old)
})