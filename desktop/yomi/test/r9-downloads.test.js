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
    // 预置半截文件，触发 Range 续传
    const workKey = 'anime:range-1'
    const storeDir = path.join(store.dir, 'downloads')
    const idProbe = require('crypto').createHash('sha1').update(workKey).digest('hex').slice(0, 10)
    fs.mkdirSync(path.join(storeDir, 'd' + idProbe, 'ch-0'), { recursive: true })
    fs.writeFileSync(path.join(storeDir, 'd' + idProbe, 'ch-0', 'video.mp4.part'), 'ABC')
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl })
    dl.start({ mode: 'anime', workKey, title: '续传', sourceId: 's', chapters: [{ index: 0, name: '第 1 集', chapter: {} }], qualityPref: '720P' })
    const done = await waitFor(() => {
      const w = dl.workByKey(workKey)
      return w && w.done === 1 ? w : null
    }, 'range done')
    assert.deepEqual(ranges, ['bytes=3-'])
    assert.equal(done.chapters[0].quality, '720P')
    const file = path.join(storeDir, 'd' + idProbe, 'ch-0', 'video.mp4')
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
    const id3 = dl.idFor('anime:q3')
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
    const idH = dl.idFor('anime:hang')
    await waitFor(() => { const w = dl.get(idH); return w && w.chapters[0].state === 'downloading' ? w : null }, 'hang downloading')
    assert.equal(dl.cancel(idH, 0), true)
    assert.equal(dl.get(idH), null)
    await waitFor(() => !fs.existsSync(path.join(dl.root, idH)), 'hang dir cleaned')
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
    const idB = dl.idFor('anime:bad')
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
    const id = dl.idFor('anime:m1')
    const oldRoot = dl.root
    const oldFile = path.join(oldRoot, id, 'ch-0', 'video.mp4')
    assert.equal(fs.readFileSync(oldFile, 'utf8'), 'DATA')

    // 拒绝选择当前下载目录的子目录
    await assert.rejects(() => dl.changeDir(oldRoot), /不能选择当前下载目录的子目录/)
    assert.equal(dl.root, oldRoot)

    // 目标目录已有其它作品索引 → 迁移后合并
    const base = dirOf('move-target')
    const newRoot = path.join(base, 'Omnibus-Downloads')
    fs.mkdirSync(path.join(newRoot, 'dold', 'ch-0'), { recursive: true })
    fs.writeFileSync(path.join(newRoot, 'dold', 'ch-0', 'video.mp4'), 'OLD')
    fs.writeFileSync(path.join(newRoot, 'index.json'), JSON.stringify({
      version: 2, updatedAt: 1, works: {
        dold: { id: 'dold', mode: 'anime', workKey: 'anime:old', title: '旧目录作品', sourceId: 's', createdAt: 1, updatedAt: 1, chapters: { 0: { index: 0, name: '第 1 集', state: 'done', kind: 'video', file: 'video.mp4', size: 3, progress: 1 } } },
      },
    }))
    const list = await dl.changeDir(base)
    assert.equal(dl.root, newRoot)
    assert.equal(store.settings.downloads.dir, newRoot)
    assert.deepEqual(list.works.map((w) => w.id).sort(), [id, 'dold'].sort())
    assert.equal(fs.readFileSync(path.join(newRoot, id, 'ch-0', 'video.mp4'), 'utf8'), 'DATA')
    assert.equal(fs.readFileSync(path.join(newRoot, 'dold', 'ch-0', 'video.mp4'), 'utf8'), 'OLD')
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
    const id2 = dl2.idFor('anime:m2')
    const oldRoot2 = dl2.root
    const badBase = dirOf('move-bad-target')
    const badRoot = path.join(badBase, 'Omnibus-Downloads')
    fs.mkdirSync(path.join(badRoot, 'index.json'), { recursive: true })
    const prevDir = store2.settings.downloads.dir
    await assert.rejects(() => dl2.changeDir(badBase))
    assert.equal(dl2.root, oldRoot2)
    assert.equal(store2.settings.downloads.dir, prevDir)
    assert.equal(dl2.workByKey('anime:m2').done, 1)
    assert.equal(fs.readFileSync(path.join(oldRoot2, id2, 'ch-0', 'video.mp4'), 'utf8'), 'DATA')
    assert.equal(fs.existsSync(path.join(badRoot, id2)), false, '失败后目标目录不应残留作品目录')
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

test('r9 旧版 v1 索引兼容：downloading 归为 pending 并重启自动续传；shutdown 不改变手动暂停', async () => {
  const srv = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 3 })
    res.end('OLD')
  })
  try {
    const dir = dirOf('v1')
    const root = path.join(dir, 'downloads')
    fs.mkdirSync(root, { recursive: true })
    const id = require('crypto').createHash('sha1').update('anime:v1').digest('hex').slice(0, 10)
    fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({
      version: 1, updatedAt: 1, works: {
        ['d' + id]: {
          id: 'd' + id, mode: 'anime', workKey: 'anime:v1', title: '旧版动画', sourceId: 's', sourceName: '旧源',
          createdAt: 1, updatedAt: 1, chapters: {
            0: { index: 0, name: '第 1 集', sourceChapter: { name: 'ep1' }, state: 'downloading', progress: 0.4 },
            1: { index: 1, name: '第 2 集', sourceChapter: { name: 'ep2' }, state: 'paused', progress: 0.2 },
          },
        },
      },
    }))
    const store = { dir, settings: {} }
    const ext = { videos: async () => [{ title: '默认', url: `${srv.base}/v.mp4` }] }
    const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl })
    // 第 1 集重启后自动续传完成；第 2 集保持手动暂停
    await waitFor(() => { const w = dl.get('d' + id); return w && w.chapters[0].state === 'done' ? w : null }, 'v1 resume')
    const w = dl.get('d' + id)
    assert.equal(w.chapters[0].state, 'done')
    assert.equal(w.chapters[1].state, 'paused')
    const saved = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8'))
    assert.equal(saved.version, 2)
    // 暂停状态下 shutdown / 重新加载仍为 paused
    dl.shutdown()
    const dl2 = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl: mmediaUrl, autoStart: false })
    assert.equal(dl2.get('d' + id).chapters[1].state, 'paused')
    const idx = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8'))
    assert.equal(idx.works['d' + id].chapters[1].state, 'paused')
    dl2.shutdown()
  } finally { await srv.close() }
})