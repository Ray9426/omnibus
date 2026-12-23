'use strict'
// 第九轮下载功能：队列并发 / 暂停继续取消 / 自动重试 / 断点续传 / 目录迁移与回滚 / 自动下载新集 / 旧索引兼容
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { createDownloads, chooseVideo, videoLabel, videoRank, AUTO_RETRY_MAX } = require('../main/downloads')
const { Store } = require('../main/store')
const { Library } = require('../main/library')
const { createUpdates } = require('../main/updates')

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-r9-dl-'))
const dirOf = (name) => {
  const d = path.join(tmpRoot, name)
  fs.mkdirSync(d, { recursive: true })
  return d
}
const mmediaUrl = (p) => 'deepsync://media/?p=' + Buffer.from(p).toString('base64url')
const fileOfMedia = (u) => Buffer.from(String(u).split('p=')[1], 'base64url').toString('utf8')

async function serve(handler) {
  const srv = http.createServer(handler)
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${srv.address().port}`
  return {
    base,
    close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r) }),
  }
}
async function waitFor(fn, label = 'condition', ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error('等待超时: ' + label)
}

test('r9 chooseVideo: 无偏好选最高档；缺档自动降最近较低档并保留实际清晰度', () => {
  const vids = [
    { title: '480P', url: 'a' },
    { title: '1080P', url: 'b' },
    { title: '720P', url: 'c' },
  ]
  assert.equal(videoLabel(vids[1]), '1080P')
  assert.ok(videoRank(vids[1]) > videoRank(vids[2]))
  assert.equal(chooseVideo(vids, '').label, '1080P')
  assert.equal(chooseVideo(vids, '720P').label, '720P')
  assert.equal(chooseVideo(vids, '720p').label, '720P', '大小写不同应视为同档')
  assert.equal(chooseVideo(vids, '900P').label, '720P', '缺档应降最近较低档')
  assert.equal(chooseVideo(vids, '360P').label, '480P', '低于所有档时取最低档')
  assert.equal(AUTO_RETRY_MAX, 2)
})

test('r9 直链 Range 续传 + 已完成章节不重复入队', async () => {
  const ranges = []
  const srv = await serve((req, res) => {
    if (req.url.startsWith('/r.mp4')) {
      ranges.push(req.headers.range || '')
      if (req.headers.range === 'bytes=3-') {
        res.writeHead(206, { 'content-type': 'video/mp4', 'content-length': 3, 'content-range': 'bytes 3-5/6' })
        res.end('DEF')
      } else {
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 6 })
        res.end('ABCDEF')
      }
      return
    }
    res.writeHead(404); res.end('no')
  })
  try {
    const store = { dir: dirOf('range'), settings: {} }
    const ext = { videos: async () => [{ title: '1080P', url: `${srv.base}/r.mp4` }, { title: '720P', url: `${srv.base}/r.mp4` }] }
    // 预置半截文件，触发 Range 续传（第十二轮：目录为 <源名>\<作品名>\ch-01\…，id 按 workKey|sourceId 计算）
    const workKey = 'anime:range-1'
    const storeDir = path.join(store.dir, 'downloads')
    const idProbe = require('crypto').createHash('sha1').update(workKey + '|s').digest('hex').slice(0, 10)
    const workDirProbe = path.join(storeDir, 's', '续传')
    fs.mkdirSync(path.join(workDirProbe, 'ch-01'), { recursive: true })
    fs.writeFileSync(path.join(workDirProbe, 'ch-01', 'video.mp4.part'), 'ABC')
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl })
    dl.start({ mode: 'anime', workKey, title: '续传', sourceId: 's', chapters: [{ index: 0, name: '第 1 集', chapter: {} }], qualityPref: '720P' })
    const done = await waitFor(() => {
      const w = dl.workByKey(workKey)
      return w && w.done === 1 ? w : null
    }, 'range done')
    assert.deepEqual(ranges, ['bytes=3-'])
    assert.equal(done.chapters[0].quality, '720P')
    assert.equal(done.id, 'd' + idProbe, 'id 按 workKey|sourceId 计算')
    assert.equal(done.dir, path.join('s', '续传'))
    const file = path.join(workDirProbe, 'ch-01', 'video.mp4')
    assert.equal(fs.readFileSync(file, 'utf8'), 'ABCDEF')
    // 已下载章节再次加入会被去重，不入队
    const again = dl.start({ mode: 'anime', workKey, title: '续传', sourceId: 's', chapters: [{ index: 0, name: '第 1 集', chapter: {} }] })
    assert.equal(again.total, 1)
    assert.equal(again.active, 0)
    assert.equal(again.done, 1)
    dl.shutdown()
  } finally { await srv.close() }
})

test('r9 全局队列并发 1–4 可调 + 暂停/继续 + 取消清理临时目录', async () => {
  let active = 0
  let maxActive = 0
  const hits = new Map()
  const srv = await serve((req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/hang.mp4') {
      active++; maxActive = Math.max(maxActive, active)
      req.on('close', () => { active-- })
      return // 故意不结束
    }
    active++; maxActive = Math.max(maxActive, active)
    hits.set(u.pathname, (hits.get(u.pathname) || 0) + 1)
    setTimeout(() => {
      active--
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 2 })
      res.end('OK')
    }, 140)
  })
  try {
    const store = { dir: dirOf('queue'), settings: {} }
    const ext = {
      videos: async ({ episode }) => [{ title: '默认', url: `${srv.base}/${episode.name}` }],
    }
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl })
    // 并发 1：3 集顺序下载，同时只有 1 个请求
    dl.setConcurrency(1)
    assert.equal(dl.concurrency, 1)
    dl.start({
      mode: 'anime', workKey: 'anime:q1', title: '队列', sourceId: 's', chapters: [
        { index: 0, name: 'a.mp4', chapter: {} }, { index: 1, name: 'b.mp4', chapter: {} }, { index: 2, name: 'c.mp4', chapter: {} },
      ],
    })
    const w1 = await waitFor(() => { const w = dl.workByKey('anime:q1'); return w && w.done === 3 ? w : null }, 'q1 done')
    assert.equal(w1.done, 3)
    assert.equal(maxActive, 1, '并发 1 时不能同时发起两个下载')

    // 并发 2：两集并行
    maxActive = 0
    dl.setConcurrency(2)
    assert.equal(dl.concurrency, 2)
    dl.start({
      mode: 'anime', workKey: 'anime:q2', title: '并发', sourceId: 's', chapters: [
        { index: 0, name: 'd.mp4', chapter: {} }, { index: 1, name: 'e.mp4', chapter: {} },
      ],
    })
    await waitFor(() => { const w = dl.workByKey('anime:q2'); return w && w.done === 2 ? w : null }, 'q2 done')
    assert.equal(maxActive, 2, '并发 2 时应同时下载两集')
    assert.equal(dl.setConcurrency(9), 4, '并发上限 4')
    assert.equal(dl.setConcurrency(0), 2, '非法值回退默认 2')

    // 暂停 → 保持暂停 → 继续完成
    dl.setConcurrency(1)
    dl.start({ mode: 'anime', workKey: 'anime:q3', title: '暂停', sourceId: 's', chapters: [{ index: 0, name: 'f.mp4', chapter: {} }] })
    const id3 = dl.idFor('anime:q3', 's')
    await waitFor(() => { const w = dl.get(id3); return w && w.chapters[0].state === 'downloading' ? w : null }, 'q3 downloading')
    assert.equal(dl.pause(id3, 0), true)
    await waitFor(() => { const w = dl.get(id3); return w && w.chapters[0].state === 'paused' && dl.queue.length === 0 ? w : null }, 'q3 paused')
    await new Promise((r) => setTimeout(r, 260))
    assert.equal(dl.get(id3).chapters[0].state, 'paused')
    assert.equal(dl.resume(id3, 0), true)
    await waitFor(() => { const w = dl.get(id3); return w && w.done === 1 ? w : null }, 'q3 resumed done')

    // 全部暂停 / 全部继续
    dl.setConcurrency(1)
    dl.start({
      mode: 'anime', workKey: 'anime:q4', title: '批量', sourceId: 's', chapters: [
        { index: 0, name: 'g.mp4', chapter: {} }, { index: 1, name: 'h.mp4', chapter: {} },
      ],
    })
    assert.equal(dl.pauseAll(), 2)
    assert.equal(dl.workByKey('anime:q4').paused, 2)
    assert.equal(dl.resumeAll(), 2)
    await waitFor(() => { const w = dl.workByKey('anime:q4'); return w && w.done === 2 ? w : null }, 'q4 all done')

    // 取消：任务中断，临时目录清理，作品无剩余章节时移除
    dl.start({ mode: 'anime', workKey: 'anime:hang', title: '取消', sourceId: 's', chapters: [{ index: 0, name: 'hang.mp4', chapter: {} }] })
    const idH = dl.idFor('anime:hang', 's')
    await waitFor(() => { const w = dl.get(idH); return w && w.chapters[0].state === 'downloading' ? w : null }, 'hang downloading')
    assert.equal(dl.cancel(idH, 0), true)
    assert.equal(dl.get(idH), null)
    await waitFor(() => !fs.existsSync(path.join(dl.root, 's', '取消')), 'hang dir cleaned')
    dl.shutdown()
  } finally { await srv.close() }
})

test('r9 失败自动重试 2 次；仍失败标红保留；手动重试可恢复', async () => {
  let flaky = 0
  let bad = 0
  let badFixed = false
  const srv = await serve((req, res) => {
    if (req.url.startsWith('/flaky.mp4')) {
      flaky++
      if (flaky <= 2) { res.writeHead(500); res.end('boom'); return }
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 2 }); res.end('OK'); return
    }
    if (req.url.startsWith('/bad.mp4')) {
      bad++
      if (!badFixed) { res.writeHead(500); res.end('boom'); return }
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 2 }); res.end('OK'); return
    }
    res.writeHead(404); res.end('no')
  })
  try {
    const store = { dir: dirOf('retry'), settings: {} }
    const ext = { videos: async ({ episode }) => [{ title: '默认', url: `${srv.base}/${episode.name}` }] }
    let t = 0
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl, now: () => (t += 2000) })
    // 前两次失败，第三次成功
    dl.start({ mode: 'anime', workKey: 'anime:flaky', title: '重试', sourceId: 's', chapters: [{ index: 0, name: '第 1 集', chapter: { name: 'flaky.mp4' } }] })
    const wf = await waitFor(() => { const w = dl.workByKey('anime:flaky'); return w && w.done === 1 ? w : null }, 'flaky done')
    assert.equal(flaky, 3)
    assert.equal(wf.done, 1)
    assert.equal(wf.chapters[0].attempt, 0)
    // 始终失败：共请求 3 次（首次 + 2 次自动重试）后标红保留
    dl.start({ mode: 'anime', workKey: 'anime:bad', title: '失败', sourceId: 's', sourceName: '测试源', chapters: [{ index: 0, name: '第 1 集', chapter: { name: 'bad.mp4' } }] })
    const wb = await waitFor(() => { const w = dl.workByKey('anime:bad'); return w && w.chapters[0].state === 'error' ? w : null }, 'bad error')
    assert.equal(bad, 3)
    assert.equal(wb.error, 1)
    assert.match(wb.chapters[0].error, /HTTP 500/)
    assert.equal(wb.chapters[0].progress, 0)
    // 修复后手动重试 → 成功
    badFixed = true
    const idB = dl.idFor('anime:bad', 's')
    assert.equal(dl.retry(idB, 0), true)
    const wb2 = await waitFor(() => { const w = dl.get(idB); return w && w.done === 1 ? w : null }, 'bad retried done')
    assert.equal(wb2.error, 0)
    assert.equal(bad, 4)
    dl.shutdown()
  } finally { await srv.close() }
})

test('r9 目录迁移：自定义目录建 Omnibus-Downloads、合并旧索引、拒绝子目录、失败回滚', async () => {
  const srv = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 4 })
    res.end('DATA')
  })
  try {
    const store = { dir: dirOf('move-src'), settings: {} }
    const ext = { videos: async () => [{ title: '默认', url: `${srv.base}/v.mp4` }] }
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl })
    dl.start({ mode: 'anime', workKey: 'anime:m1', title: '迁移测试', sourceId: 's', chapters: [{ index: 0, name: '第 1 集', chapter: {} }] })
    await waitFor(() => { const w = dl.workByKey('anime:m1'); return w && w.done === 1 ? w : null }, 'm1 done')
    const id = dl.idFor('anime:m1', 's')
    const oldRoot = dl.root
    const oldWorkDir = path.join(oldRoot, 's', '迁移测试')
    const oldFile = path.join(oldWorkDir, 'ch-01', 'video.mp4')
    assert.equal(fs.readFileSync(oldFile, 'utf8'), 'DATA')
    assert.equal(dl.get(id).dir, path.join('s', '迁移测试'))

    // 拒绝选择当前下载目录的子目录
    await assert.rejects(() => dl.changeDir(oldRoot), /不能选择当前下载目录的子目录/)
    assert.equal(dl.root, oldRoot)

    // 目标目录已有其它作品索引 → 迁移后合并（旧记录必须带 dir，无 dir 的会被忽略）
    const base = dirOf('move-target')
    const newRoot = path.join(base, 'Omnibus-Downloads')
    const oldTargetDir = path.join(newRoot, 's', '旧目录作品')
    fs.mkdirSync(path.join(oldTargetDir, 'ch-01'), { recursive: true })
    fs.writeFileSync(path.join(oldTargetDir, 'ch-01', 'video.mp4'), 'OLD')
    fs.writeFileSync(path.join(newRoot, 'index.json'), JSON.stringify({
      version: 2, updatedAt: 1, works: {
        dold: { id: 'dold', mode: 'anime', workKey: 'anime:old', title: '旧目录作品', sourceId: 's', dir: path.join('s', '旧目录作品'), createdAt: 1, updatedAt: 1, chapters: { 0: { index: 0, name: '第 1 集', state: 'done', kind: 'video', file: 'video.mp4', size: 3, progress: 1 } } },
      },
    }))
    const list = await dl.changeDir(base)
    assert.equal(dl.root, newRoot)
    assert.equal(store.settings.downloads.dir, newRoot)
    assert.deepEqual(list.works.map((w) => w.id).sort(), [id, 'dold'].sort())
    assert.equal(fs.readFileSync(path.join(newRoot, 's', '迁移测试', 'ch-01', 'video.mp4'), 'utf8'), 'DATA')
    assert.equal(fs.readFileSync(path.join(oldTargetDir, 'ch-01', 'video.mp4'), 'utf8'), 'OLD')
    assert.equal(fs.existsSync(path.join(oldRoot, 'index.json')), false)
    assert.equal(dl.stream({ id, index: 0 }).hls, false)
    // 选中本身就叫 Omnibus-Downloads 的目录 → 直接使用，不嵌套
    const same = await dl.changeDir(newRoot)
    assert.equal(dl.root, newRoot)
    assert.equal(same.root, newRoot)

    // 失败回滚：目标 index.json 是目录，原子写入必然失败；已移动目录应搬回、设置与索引不变
    const store2 = { dir: dirOf('move-fail-src'), settings: {} }
    const dl2 = createDownloads({ store: store2, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl })
    dl2.start({ mode: 'anime', workKey: 'anime:m2', title: '回滚测试', sourceId: 's', chapters: [{ index: 0, name: '第 1 集', chapter: {} }] })
    await waitFor(() => { const w = dl2.workByKey('anime:m2'); return w && w.done === 1 ? w : null }, 'm2 done')
    const id2 = dl2.idFor('anime:m2', 's')
    const oldRoot2 = dl2.root
    const badBase = dirOf('move-bad-target')
    const badRoot = path.join(badBase, 'Omnibus-Downloads')
    fs.mkdirSync(path.join(badRoot, 'index.json'), { recursive: true })
    const prevDir = store2.settings.downloads.dir
    await assert.rejects(() => dl2.changeDir(badBase))
    assert.equal(dl2.root, oldRoot2)
    assert.equal(store2.settings.downloads.dir, prevDir)
    assert.equal(dl2.workByKey('anime:m2').done, 1)
    assert.equal(fs.readFileSync(path.join(oldRoot2, 's', '回滚测试', 'ch-01', 'video.mp4'), 'utf8'), 'DATA')
    assert.equal(fs.existsSync(path.join(badRoot, 's')), false, '失败后目标目录不应残留来源 / 作品目录')
    dl.shutdown()
    dl2.shutdown()
  } finally { await srv.close() }
})

test('r9 自动下载新集并入更新检查 + 去重 + 清空保留自动下载开关', async () => {
  let chapterCount = 2
  const srv = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 2 })
    res.end('OK')
  })
  try {
    const dir = dirOf('auto')
    const store = new Store(dir)
    const library = new Library({ dir })
    const ext = {
      detail: async () => ({ title: '自动番', chapters: Array.from({ length: chapterCount }, (_, i) => ({ name: `第 ${i + 1} 集`, url: `${srv.base}/ep${i + 1}.mp4` })) }),
      videos: async ({ episode }) => [{ title: '1080P', url: episode.url }],
    }
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl, autoStart: false })
    dl.autoSet({ workKey: 'anime:auto-1', mode: 'anime', title: '自动番', sourceId: 'src1', sourceName: '源', sourceMediaId: 'm1', enabled: true, knownCount: 2 })
    assert.equal(dl.list().works.length, 0, '仅开启自动下载、无章节时不出现在下载列表')
    assert.equal(dl.autoWorks().length, 1)

    const up = createUpdates({ store, library, ext, autoStart: false, downloads: dl })
    const r0 = await up.check({ manual: true })
    assert.equal(r0.checked, 1)
    assert.equal(r0.updated, 0)
    // 新增 1 集 → 自动入队（不受「在看」限制）
    chapterCount = 3
    const r1 = await up.check({ manual: true })
    assert.equal(r1.updated, 1)
    assert.equal(r1.items[0].route, '#/downloads')
    const w1 = await waitFor(() => { const w = dl.workByKey('anime:auto-1'); return w && w.done === 1 ? w : null }, 'auto done')
    assert.equal(w1.total, 1)
    assert.equal(w1.chapters[0].index, 2, '自动下载章节应使用源站真实序号')
    assert.equal(w1.chapters[0].name, '第 3 集')
    assert.equal(w1.chapters[0].quality, '1080P')
    assert.equal(w1.autoDownload, true)
    // 再次检查同一批不重复入队
    await up.check({ manual: true })
    assert.equal(dl.workByKey('anime:auto-1').total, 1)
    // 同一批再次 autoEnqueue 也被去重
    assert.equal(dl.autoEnqueue({ workKey: 'anime:auto-1', chapters: [{ index: 2, name: '第 3 集', chapter: { name: 'x' } }], knownCount: 3 }), 0)

    // 清空全部：删除下载文件与索引章节，但保留自动下载开关（空壳）
    await dl.clear()
    assert.equal(dl.list().works.length, 0)
    assert.equal(dl.autoWorks().length, 1)
    assert.equal(dl.autoWorks()[0].sourceId, 'src1')
    assert.equal(fs.readdirSync(dl.root).filter((n) => n !== 'index.json' && !n.startsWith('.write-test')).length, 0)
    dl.shutdown()
  } finally { await srv.close() }
})

test('r16 换源后更新检查按新源重建基线，不把新源已有章节误报为更新', async () => {
  const dir = dirOf('r16-switch')
  const store = new Store(dir)
  const library = new Library({ dir })
  const counts = { s1: 3, s2: 5 }
  const ext = {
    detail: async ({ sourceId }) => ({
      title: '换源番',
      chapters: Array.from({ length: counts[sourceId] || 0 }, (_, i) => ({ name: `第 ${i + 1} 集`, url: `u://${sourceId}/${i + 1}` })),
    }),
  }
  const key = 'anime:bangumi-9001'
  library.save({ key, mode: 'anime', src: 'bangumi', mediaId: '9001', title: '换源番', status: 'current' })
  store.links = { ['src:' + key]: 'ext:s1:/m1' }
  const up = createUpdates({ store, library, ext, autoStart: false })
  const r0 = await up.check({ manual: true })
  assert.equal(r0.updated, 0, '首次检查只建基线')
  assert.equal(up.works()[key].known, 3)
  assert.equal(up.works()[key].sourceId, 's1')
  // 换到新源，新源已有 5 集：不应把第 4、5 集当成「更新」
  store.links['src:' + key] = 'ext:s2:/m2'
  const r1 = await up.check({ manual: true })
  assert.equal(r1.updated, 0, '换源不误报')
  assert.equal(up.works()[key].known, 5)
  assert.equal(up.works()[key].sourceId, 's2')
  // 新源真正新增第 6 集 → 正常报告
  counts.s2 = 6
  const r2 = await up.check({ manual: true })
  assert.equal(r2.updated, 1)
  assert.deepEqual(r2.items[0].newChapters, ['第 6 集'])
  assert.equal(up.works()[key].known, 6)
})

test('r12 旧版记录无 dir 不再兼容：加载时直接丢弃、不续传；带 dir 的记录保留', async () => {
  let hits = 0
  const srv = await serve((req, res) => {
    hits++
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 3 })
    res.end('OLD')
  })
  try {
    const dir = dirOf('v1')
    const root = path.join(dir, 'downloads')
    const id = require('crypto').createHash('sha1').update('anime:v1').digest('hex').slice(0, 10)
    fs.mkdirSync(path.join(root, 'd' + id, 'ch-0'), { recursive: true })
    fs.writeFileSync(path.join(root, 'd' + id, 'ch-0', 'video.mp4'), 'OLD')
    fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({
      version: 2, updatedAt: 1, works: {
        ['d' + id]: {
          id: 'd' + id, mode: 'anime', workKey: 'anime:v1', title: '旧版动画', sourceId: 's', sourceName: '旧源',
          createdAt: 1, updatedAt: 1, chapters: {
            0: { index: 0, name: '第 1 集', sourceChapter: { name: 'ep1' }, state: 'downloading', progress: 0.4 },
          },
        },
        dkeep: {
          id: 'dkeep', mode: 'anime', workKey: 'anime:v2', title: '新版动画', sourceId: 's', sourceName: '旧源',
          dir: path.join('旧源', '新版动画'), createdAt: 1, updatedAt: 1, chapters: {
            0: { index: 0, name: '第 1 集', sourceChapter: { name: 'ep1' }, state: 'paused', progress: 0.2 },
          },
        },
      },
    }))
    const store = { dir, settings: {} }
    const ext = { videos: async () => [{ title: '默认', url: `${srv.base}/v.mp4` }] }
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl })
    assert.equal(dl.get('d' + id), null, '无 dir 的旧记录应被丢弃')
    assert.equal(dl.workByKey('anime:v1'), null)
    assert.equal(dl.get('dkeep').dir, path.join('旧源', '新版动画'))
    assert.equal(dl.get('dkeep').chapters[0].state, 'paused', '手动暂停状态保持不变')
    await new Promise((r) => setTimeout(r, 350))
    assert.equal(hits, 0, '被丢弃的旧记录不应触发续传请求')
    dl.shutdown()
  } finally { await srv.close() }
})

test('r12 safePathSeg：非法字符 / 首尾空格句点 / 保留名 / 空值 / 长度', () => {
  const { safePathSeg } = require('../main/downloads')
  assert.equal(safePathSeg('a\\b/c:d*e?f"g<h>i|j'), 'a_b_c_d_e_f_g_h_i_j')
  assert.equal(safePathSeg('  名称. '), '_名称_')
  assert.equal(safePathSeg('...'), '_')
  assert.equal(safePathSeg('CON'), 'CON_')
  assert.equal(safePathSeg('lpt1'), 'lpt1_')
  assert.equal(safePathSeg(''), '未命名')
  assert.equal(safePathSeg('   '), '_')
  assert.equal(safePathSeg('x'.repeat(100)).length, 80)
})

test('r12 多来源下载：<源名>\<作品名>\ch-01 落盘、同源重名 (2)、worksByKey 倒序、按来源取记录', async () => {
  const srv = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 2 })
    res.end('OK')
  })
  try {
    const store = { dir: dirOf('r12-multi'), settings: {} }
    const ext = { videos: async ({ episode }) => [{ title: '1080P', url: `${srv.base}/${encodeURIComponent(episode.name)}` }] }
    let t = 1000
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl, now: () => (t += 1000) })
    const workKey = 'anime:multi-1'
    dl.start({ mode: 'anime', workKey, title: '同名:作品?', sourceId: 'sA', sourceName: '源站 A', chapters: [{ index: 0, name: '第 1 集', chapter: {} }] })
    const a = await waitFor(() => { const w = dl.workByKey(workKey, 'sA'); return w && w.done === 1 ? w : null }, 'A done')
    assert.equal(a.dir, path.join('源站 A', '同名_作品_'))
    assert.ok(fs.existsSync(path.join(dl.root, '源站 A', '同名_作品_', 'ch-01', 'video.mp4')))
    dl.start({ mode: 'anime', workKey, title: '另一标题', sourceId: 'sB', sourceName: '源站 B', chapters: [{ index: 0, name: '第 1 集', chapter: {} }] })
    const b = await waitFor(() => { const w = dl.workByKey(workKey, 'sB'); return w && w.done === 1 ? w : null }, 'B done')
    assert.notEqual(a.id, b.id, '同作品不同来源各自独立记录')
    assert.equal(b.dir, path.join('源站 B', '另一标题'))
    // 同源下重名作品 → 第二个加 (2)
    dl.start({ mode: 'anime', workKey: 'anime:multi-2', title: '同名:作品?', sourceId: 'sA', sourceName: '源站 A', chapters: [{ index: 0, name: '第 1 集', chapter: {} }] })
    const c = await waitFor(() => { const w = dl.workByKey('anime:multi-2', 'sA'); return w && w.done === 1 ? w : null }, 'C done')
    assert.equal(c.dir, path.join('源站 A', '同名_作品_ (2)'))
    // worksByKey：两条记录按最后完成时间倒序（sB 更晚）
    const all = dl.worksByKey(workKey)
    assert.deepEqual(all.map((x) => x.sourceId), ['sB', 'sA'])
    assert.ok(all[0].lastDoneAt >= all[1].lastDoneAt)
    assert.equal(all[0].dir, path.join('源站 B', '另一标题'))
    assert.equal(all[0].chapters[0].state, 'done')
    // 不带 sourceId 取最近更新那条；带 sourceId 精确取
    assert.equal(dl.workByKey(workKey).sourceId, 'sB')
    assert.equal(dl.workByKey(workKey, 'sA').sourceId, 'sA')
    assert.equal(dl.workByKey(workKey, 'nope'), null)
    // 没下完任何章节的作品不进 worksByKey
    assert.deepEqual(dl.worksByKey('anime:none'), [])
    dl.shutdown()
  } finally { await srv.close() }
})

test('r15 detail-layout：8 块（已移除放送表）、高度自适应行数 1–6、v3 归一化、v2 与旧存档迁移', async () => {
  const { pathToFileURL } = require('node:url')
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'detail-layout.js'), 'utf8')
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'omni-dl-')), 'detail-layout.mjs')
  fs.writeFileSync(tmp, src)
  const m = await import(pathToFileURL(tmp).href)
  assert.equal(m.DETAIL_GRID_COLS, 4)
  assert.equal(m.DETAIL_MAX_ROWS, 6)
  assert.equal(m.DETAIL_MIN_ROWS, 1)
  assert.equal(m.DETAIL_MIN_HEIGHT, 120)
  assert.equal(m.DETAIL_LAYOUT_VERSION, 3)
  // 行数 → 最大高度：196r − 16
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((r) => m.detailRowsPx(r)), [180, 376, 572, 768, 964, 1160])
  assert.equal(m.detailRowsPx(0), 180); assert.equal(m.detailRowsPx(99), 1160)

  const def = m.detailDefaultLayout()
  assert.deepEqual(def.map((x) => x.id), ['hero', 'media', 'manage', 'info', 'chars', 'staff', 'comments', 'relations'])
  assert.ok(def.every((x) => x.on === true))
  assert.ok(def.every((x) => x.r === 2), '所有块默认最大 2 行')
  assert.equal(m.DETAIL_BLOCKS.length, 8)
  assert.equal(m.detailBlockDef('episodes'), null, '放送表块已移除')
  assert.deepEqual(m.DETAIL_BLOCKS.find((x) => x.id === 'media'), {
    id: 'media', name: '在线 / 本地', desc: '左栏在线内容源切换与章节列表，右栏下载 / 本地来源切换与章节列表', minC: 2, defC: 4, minR: 1, defR: 2,
  })
  assert.equal(def[0].c, 4); assert.equal(def[1].c, 4); assert.equal(def[1].r, 2)
  assert.ok(m.DETAIL_BLOCKS.every((x) => x.minR === 1 && x.defR === 2))

  // 当前格式 { v: 3, items }：未知 / 已移除（episodes）/ 重复丢弃，缺的按默认顺序补末尾；越界夹到该块合法范围
  const norm = m.normalizeDetailLayout({ v: 3, items: [
    { id: 'info', on: false, c: 99, r: 0 },
    { id: 'info', on: true, c: 1, r: 1 },
    { id: 'nope', c: 1, r: 1 },
    { id: 'episodes', on: true, c: 2, r: 2 },
    { id: 'hero', on: true, c: 1, r: 9 },
  ] })
  assert.equal(norm.length, 8)
  assert.deepEqual(norm[0], { id: 'info', on: false, c: 4, r: 1 })
  assert.deepEqual(norm[1], { id: 'hero', on: true, c: 4, r: 6 })
  assert.deepEqual(norm.slice(2).map((x) => x.id), ['media', 'manage', 'chars', 'staff', 'comments', 'relations'])
  assert.ok(!norm.some((x) => x.id === 'episodes'), '放送表被丢弃')
  assert.deepEqual(m.normalizeDetailLayout(null), def, 'null 回到默认布局')
  assert.deepEqual(m.normalizeDetailLayout({ items: [{ id: 'hero', on: true, c: 4, r: 2 }] }).map((x) => x.id), def.map((x) => x.id))

  // 当前格式保留自定义列 / 最大行；media 列夹在 2–4，行 1–6
  const custom = m.normalizeDetailLayout({ v: 3, items: [
    { id: 'hero', on: true, c: 4, r: 5 },
    { id: 'media', on: false, c: 1, r: 9 },
    { id: 'info', on: true, c: 1, r: 3 },
  ] })
  assert.deepEqual(custom[0], { id: 'hero', on: true, c: 4, r: 5 })
  assert.deepEqual(custom[1], { id: 'media', on: false, c: 2, r: 6 })
  assert.deepEqual(custom[2], { id: 'info', on: true, c: 1, r: 3 })
  assert.equal(custom.length, 8)
  assert.deepEqual(m.patchDetailBlock(def, 'media', { c: 9, r: 0 }).find((x) => x.id === 'media'), { id: 'media', on: true, c: 4, r: 1 })
  assert.deepEqual(m.patchDetailBlock(def, 'episodes', { on: false }), def, '已移除块无法 patch')
  // 0.6.0：c / r 为非数字脏数据时回退默认值，不再产生 NaN
  const dirty = m.normalizeDetailLayout({ v: 3, items: [
    { id: 'hero', on: true, c: 'abc', r: 'x' },
    { id: 'media', c: null, r: {} },
  ] })
  assert.deepEqual(dirty[0], { id: 'hero', on: true, c: 4, r: 2 })
  assert.deepEqual(dirty[1], { id: 'media', on: true, c: 4, r: 2 })
  assert.ok(dirty.every((x) => Number.isFinite(x.c) && Number.isFinite(x.r)))
  const dirtyLegacy = m.normalizeDetailLayout([{ id: 'info', c: 'bad', r: 4 }])
  assert.equal(dirtyLegacy[0].c, 2)
  assert.equal(dirtyLegacy[0].r, 2)

  // 第十四轮 v2 格式 { v: 2, items }：保留顺序 / 开关 / 列宽 / 最大行，仅丢弃 episodes 并补齐缺块
  const v2 = m.normalizeDetailLayout({ v: 2, items: [
    { id: 'hero', on: true, c: 4, r: 5 },
    { id: 'episodes', on: true, c: 2, r: 4 },
    { id: 'media', on: false, c: 3, r: 3 },
    { id: 'info', on: true, c: 1, r: 6 },
  ] })
  assert.equal(v2.length, 8)
  assert.deepEqual(v2.map((x) => x.id), ['hero', 'media', 'info', 'manage', 'chars', 'staff', 'comments', 'relations'])
  assert.deepEqual(v2[0], { id: 'hero', on: true, c: 4, r: 5 }, 'v2 最大行保留')
  assert.deepEqual(v2[1], { id: 'media', on: false, c: 3, r: 3 }, 'v2 列宽 / 开关 / 行保留')
  assert.deepEqual(v2[2], { id: 'info', on: true, c: 1, r: 6 })
  assert.equal(v2[3].on, true); assert.equal(v2[3].c, 2); assert.equal(v2[3].r, 2)

  // 旧格式（第十三轮 10 块数组 / 无版本 {items}）一次性迁移：
  // 保留顺序 / 开关 / 列宽，移除放送表，旧行数全部重置 2；online/local 合并为 media（位置取靠前、任一开则开、固定 4 列）
  const legacy = [
    { id: 'hero', on: true, c: 4, r: 4 },
    { id: 'local', on: false, c: 2, r: 3 },
    { id: 'info', on: true, c: 1, r: 5 },
    { id: 'online', on: true, c: 2, r: 5 },
    { id: 'episodes', on: false, c: 2, r: 3 },
  ]
  const mig = m.normalizeDetailLayout(legacy)
  assert.equal(mig.length, 8)
  assert.deepEqual(mig.map((x) => x.id), ['hero', 'media', 'info', 'manage', 'chars', 'staff', 'comments', 'relations'])
  assert.deepEqual(mig[0], { id: 'hero', on: true, c: 4, r: 2 })
  assert.deepEqual(mig[1], { id: 'media', on: true, c: 4, r: 2 }, '靠前位置 + 任一开启 + 4 列 + 2 行')
  assert.deepEqual(mig[2], { id: 'info', on: true, c: 1, r: 2 })
  assert.ok(!mig.some((x) => x.id === 'episodes'), '旧存档放送表被移除')
  assert.ok(mig.every((x) => x.r === 2), '旧行数全部重置 2')
  const bothOff = m.normalizeDetailLayout({ items: [
    { id: 'hero', on: true, c: 4, r: 3 },
    { id: 'online', on: false, c: 2, r: 4 },
    { id: 'local', on: false, c: 2, r: 4 },
    { id: 'info', on: true, c: 2, r: 4 },
  ] })
  assert.deepEqual(bothOff.slice(0, 3).map((x) => x.id), ['hero', 'media', 'info'])
  assert.equal(bothOff[1].on, false)
  assert.equal(bothOff[1].c, 4); assert.equal(bothOff[1].r, 2)
  // 旧 10 块默认顺序迁移后 = 新 8 块默认（放送表丢弃）
  const oldDef = ['hero', 'online', 'local', 'episodes', 'manage', 'info', 'chars', 'staff', 'comments', 'relations']
    .map((id) => ({ id, on: true, c: id === 'hero' ? 4 : 2, r: id === 'online' || id === 'local' ? 3 : 2 }))
  assert.deepEqual(m.normalizeDetailLayout(oldDef), def)

  // 拖拽：hero 拖到 info 后面
  const moved = m.moveDetailBlock(def, 'hero', 'info', 'after')
  assert.deepEqual(moved.map((x) => x.id).slice(0, 8), ['media', 'manage', 'info', 'hero', 'chars', 'staff', 'comments', 'relations'])
  assert.equal(def[0].id, 'hero', '不修改原数组')
  assert.equal(m.moveDetailBlock(def, 'hero', 'hero', 'before'), def, '拖到自己身上原样返回')
  const before = m.moveDetailBlock(def, 'relations', 'media', 'before')
  assert.equal(before[1].id, 'relations')
  // 开关 / 占位
  const off = m.patchDetailBlock(def, 'comments', { on: false })
  assert.equal(off.find((x) => x.id === 'comments').on, false)
  assert.equal(def.find((x) => x.id === 'comments').on, true, '不修改原数组')
  const clamped = m.patchDetailBlock(def, 'hero', { c: 3, r: 99 })
  assert.equal(clamped[0].c, 4, 'hero 最小 4 列夹回')
  assert.equal(clamped[0].r, 6, '行上限 6')
  assert.equal(m.patchDetailBlock(def, 'nope', { on: false }), def)
})