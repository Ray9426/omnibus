'use strict'
// 阶段 2：本地库（library.json）与追踪同步合并逻辑的单元测试。运行：node --test test/*.test.js
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { Library, syncLibrary, makeKey } = require('../main/library')

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'om-lib-'))

test('library: 本地新建、改进度自动切状态、落盘后再读回', () => {
  const dir = tmpDir()
  const lib = new Library({ dir })

  // 不登录也能新建作品：默认 state=planned，key 自动生成 anime:local-xxxx
  const a = lib.save({ mode: 'anime', title: '葬送的芙莉莲', total: 28, status: 'planned' })
  assert.match(a.key, /^anime:local-[0-9a-f]{8}$/)
  assert.equal(a.status, 'planned')
  assert.equal(a.progress, 0)
  assert.equal(a.dirty, true)

  // 只写 title 不能建出无标题记录
  assert.equal(lib.save({ mode: 'anime', title: '   ' }), null)

  // 有进度且没指定状态 → 自动变成「在看」
  let b = lib.progress(a.key, 12)
  assert.equal(b.status, 'current')
  assert.equal(b.progress, 12)

  // 进度追平总集数 → 自动变「看过」
  b = lib.progress(a.key, 28)
  assert.equal(b.status, 'completed')

  // 回退进度 → 从「看过」回到「在看」
  b = lib.progress(a.key, 5)
  assert.equal(b.status, 'current')

  // 手动改状态、评分
  b = lib.save({ key: a.key, status: 'onhold', score: 8.5 })
  assert.equal(b.status, 'onhold')
  assert.equal(b.score, 8.5)

  // 评分夹在 0–10，进度取整
  b = lib.save({ key: a.key, score: 99, progress: 7.9 })
  assert.equal(b.score, 10)
  assert.equal(b.progress, 7)

  assert.equal(lib.list('anime').length, 1)
  assert.equal(lib.list('manga').length, 0)

  // 落盘 → 新实例读回
  lib.flush()
  const lib2 = new Library({ dir })
  const back = lib2.get(a.key)
  assert.equal(back.title, '葬送的芙莉莲')
  assert.equal(back.total, 28)
  assert.equal(back.status, 'onhold')
  assert.equal(back.progress, 7)

  // 删除
  assert.equal(lib2.remove(a.key), true)
  assert.equal(lib2.get(a.key), null)
  assert.equal(lib2.remove(a.key), false)
})

test('library: mergeRemote 新建 / 更新 / 不重复建条目', () => {
  const lib = new Library({ dir: tmpDir() })
  const now = 1000
  const r1 = lib.mergeRemote('bangumi', 'anime', { id: 253, title: '星际牛仔', titleNative: 'カウボーイビバップ', cover: 'c', total: 26, status: 'current', progress: 5, score: 8 }, now)
  assert.equal(r1.created, true)
  assert.equal(r1.changed, true)
  const key = makeKey('anime', 'bangumi', 253)
  assert.equal(r1.item.key, key)
  assert.deepEqual(r1.item.ids, { bangumi: 253 })
  assert.equal(r1.item.dirty, false)
  assert.equal(r1.item.syncedAt, now)

  // 同样的远端数据再来一次：不算变化
  const r2 = lib.mergeRemote('bangumi', 'anime', { id: 253, title: '星际牛仔', titleNative: 'カウボーイビバップ', cover: 'c', total: 26, status: 'current', progress: 5, score: 8 }, now + 1)
  assert.equal(r2.created, false)
  assert.equal(r2.changed, false)

  // 远端进度变了 → 覆盖本地
  const r3 = lib.mergeRemote('bangumi', 'anime', { id: 253, title: '星际牛仔', cover: 'c', total: 26, status: 'completed', progress: 26, score: 9 }, now + 2)
  assert.equal(r3.changed, true)
  assert.equal(r3.item.status, 'completed')
  assert.equal(r3.item.progress, 26)

  // 本地新建后绑定过 bangumi id 的条目：合并时复用原记录，不另建一条
  const local = lib.save({ mode: 'anime', title: '本地起家的作品', status: 'current', progress: 1 })
  lib.bind(local.key, 'bangumi', 999)
  const r4 = lib.mergeRemote('bangumi', 'anime', { id: 999, title: '远端正式标题', total: 12, status: 'current', progress: 2, score: 7 }, now + 3)
  assert.equal(r4.created, false)
  assert.equal(r4.item.key, local.key)
  assert.equal(r4.item.title, '远端正式标题')
  assert.equal(r4.item.progress, 2)
  assert.equal(lib.list('anime').length, 2)
})

// 一个可编排的假追踪适配器：记录 push 调用，按标题查 findMap
function fakeAdapter({ remote = { anime: [], manga: [], novel: [] }, findMap = {}, pushImpl } = {}) {
  const calls = { push: [], find: [], remove: [] }
  return {
    calls,
    async find(title, mode) {
      calls.find.push([title, mode])
      return findMap[title] || null
    },
    async push(entry) {
      calls.push.push(entry)
      if (pushImpl) return pushImpl(entry)
      return { status: entry.status, progress: entry.progress, score: entry.score }
    },
    async remove(id, mode) {
      calls.remove.push([id, mode])
      return true
    },
    async list(mode) {
      return remote[mode] || []
    },
  }
}

test('syncLibrary: 推送本地改动 → 拉取远端 → 未匹配的记入 unmatched', async () => {
  const lib = new Library({ dir: tmpDir() })

  // 本地新建一部，能按标题匹配到远端条目 100
  const f = lib.save({ mode: 'anime', title: 'Frieren', total: 28, status: 'current', progress: 3, score: 9 })
  // 本地新建一部，匹配不到
  const orig = lib.save({ mode: 'anime', title: '我的原创番', status: 'planned' })
  // 本地已绑定 id 123 的改动，直接推
  lib.mergeRemote('bangumi', 'anime', { id: 123, title: '已绑定作品', status: 'current', progress: 1, score: 0 }, 1)
  const bound = lib.list('anime').find((x) => x.title === '已绑定作品')
  assert.equal(bound.dirty, false)
  lib.progress(bound.key, 4)
  assert.equal(lib.get(bound.key).dirty, true)

  const adapter = fakeAdapter({
    findMap: { Frieren: { id: 100 } },
    remote: {
      anime: [
        { id: 100, title: '葬送的芙莉莲', titleNative: '葬送のフリーレン', cover: 'c100', total: 28, status: 'current', progress: 3, score: 9 },
        { id: 200, title: '远端新番', cover: 'c200', total: 12, status: 'current', progress: 1, score: 0 },
      ],
    },
  })

  const report = await syncLibrary({ library: lib, provider: 'bangumi', adapter, now: 5000 })
  assert.equal(report.pushed, 2)
  assert.equal(report.created, 1) // 远端新番 200
  assert.ok(report.pulled >= 1)
  assert.deepEqual(report.unmatched, ['我的原创番'])
  assert.deepEqual(report.failed, [])

  // 推送内容正确
  const pushedF = adapter.calls.push.find((p) => p.id === 100)
  assert.deepEqual(pushedF, { id: 100, mode: 'anime', status: 'current', progress: 3, score: 9 })
  const pushedBound = adapter.calls.push.find((p) => p.id === 123)
  assert.equal(pushedBound.progress, 4)

  // Frieren 绑定了远端 id 并清掉 dirty；标题被远端中文名覆盖
  const merged = lib.get(f.key)
  assert.equal(merged.ids.bangumi, 100)
  assert.equal(merged.dirty, false)
  assert.equal(merged.title, '葬送的芙莉莲')
  assert.equal(merged.cover, 'c100')
  assert.equal(merged.syncedAt, 5000)

  // 未匹配到的仍留 dirty，等下次再试
  assert.equal(lib.get(orig.key).dirty, true)

  // 远端新番进了本地库
  const fresh = lib.findByProvider('bangumi', 'anime', 200)
  assert.ok(fresh)
  assert.equal(fresh.title, '远端新番')
  assert.equal(fresh.src, 'bangumi')
})

test('syncLibrary: 推送失败保留本地改动，不被随后拉取覆盖', async () => {
  const lib = new Library({ dir: tmpDir() })
  lib.mergeRemote('bangumi', 'anime', { id: 7, title: '原样', status: 'current', progress: 1, score: 0 }, 1)
  const key = makeKey('anime', 'bangumi', 7)
  lib.progress(key, 9) // 本地改到 9，dirty

  const adapter = fakeAdapter({
    pushImpl: async () => { throw new Error('network down') },
    remote: { anime: [{ id: 7, title: '原样', status: 'current', progress: 1, score: 0 }] },
  })
  const report = await syncLibrary({ library: lib, provider: 'bangumi', adapter, now: 6000 })
  assert.equal(report.pushed, 0)
  assert.equal(report.failed.length, 1)
  assert.equal(report.failed[0].key, key)
  // 拉取环节跳过 dirty 条目：本地进度 9 还在
  assert.equal(lib.get(key).progress, 9)
  assert.equal(lib.get(key).dirty, true)
})

test('syncLibrary: list 抛错时记入 failed 但不影响其它板块', async () => {
  const lib = new Library({ dir: tmpDir() })
  lib.save({ mode: 'manga', title: '某漫画', status: 'current', progress: 2 })
  const adapter = fakeAdapter({})
  adapter.list = async (mode) => {
    if (mode === 'anime') throw new Error('boom')
    return mode === 'manga' ? [{ id: 55, title: '某漫画', total: 10, status: 'current', progress: 2, score: 0 }] : []
  }
  const report = await syncLibrary({ library: lib, provider: 'mal', adapter, now: 7000 })
  assert.ok(report.failed.some((f) => f.mode === 'anime' && /boom/.test(f.error)))
  // 漫画那条没绑定到 mal（find 没匹配）→ 仍 dirty；但远端 id 55 会被拉进来成为新条目
  assert.ok(lib.findByProvider('mal', 'manga', 55))
})