'use strict'
// 阶段 5 单测：本地文件（TXT / 扫描 / 导入与监听）、离线下载（直链 / HLS / 漫画 / 小说）、更新检查与通知。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const zlib = require('zlib')

const { Store } = require('../main/store')
const { createApi } = require('../main/api')
const { createDownloads } = require('../main/downloads')
const { createUpdates } = require('../main/updates')
const { Library } = require('../main/library')
const localText = require('../main/localtext')
const scanner = require('../main/scanner')
const { b64 } = require('../main/serve')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-stage5-'))
let seq = 0
const dirOf = (name) => { const d = path.join(tmp, name + '-' + (++seq)); fs.mkdirSync(d, { recursive: true }); return d }
const w = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); return file }

function makeZip(entries) {
  const crc = (buf) => {
    let c, crc = 0xffffffff
    for (const b of buf) {
      c = (crc ^ b) & 0xff
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crc = (crc >>> 8) ^ c
    }
    return (crc ^ 0xffffffff) >>> 0
  }
  const locals = [], centrals = []
  let off = 0
  for (const [name, data] of entries) {
    const raw = Buffer.from(data)
    const body = zlib.deflateRawSync(raw)
    const n = Buffer.from(name)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(crc(raw), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26)
    locals.push(lh, n, body)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10)
    ch.writeUInt32LE(crc(raw), 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42)
    centrals.push(ch, n)
    off += 30 + n.length + body.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
  return Buffer.concat([...locals, cd, end])
}
const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

function makeEpub() {
  return makeZip([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'],
    ['OEBPS/content.opf', '<package><metadata xmlns:dc="x"><dc:title>本地 EPUB 测试书</dc:title><dc:creator>内置作者</dc:creator></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>'],
    ['OEBPS/ch1.xhtml', '<html><body><h1>第一章</h1><p>EPUB 正文一</p></body></html>'],
    ['OEBPS/ch2.xhtml', '<html><body><h1>第二章</h1><p>EPUB 正文二</p></body></html>'],
  ])
}

test('localtext: 拆分「第 X 章」并安全输出正文，GBK 自动识别', () => {
  const f = w(path.join(tmp, 'novels', '测试小说.txt'), '书名：测试\n\n第一章 开端\n这是第一段。\n\n第二段。\n\n第二章 发展\n进入第二章。\n')
  const info = localText.openTxt(f)
  assert.equal(info.title, '测试小说')
  assert.deepEqual(info.chapters.map((c) => c.title), ['第一章 开端', '第二章 发展'])
  const h1 = localText.chapterHtml(f, 0)
  assert.match(h1.html, /<p>这是第一段。<\/p>/)
  assert.match(h1.html, /<p>第二段。<\/p>/)
  assert.doesNotMatch(h1.html, /第一章 开端/)
  assert.match(localText.chapterHtml(f, 1).html, /进入第二章。/)
  // UTF-8 带 BOM
  const f2 = w(path.join(tmp, 'novels', 'bom.txt'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('第一章 起\n内容A\n第二章 承\n内容B')]))
  assert.deepEqual(localText.openTxt(f2).chapters.map((c) => c.title), ['第一章 起', '第二章 承'])
})

test('scanner: 支持 TXT / 单文件 roots，并给出稳定本地 id', async () => {
  const root = dirOf('scan-lib')
  const txt = w(path.join(root, 'novel', '我的书.txt'), '第一章 甲\n内容\n第二章 乙\n内容\n')
  const epub = w(path.join(root, 'novel', 'book.epub'), makeEpub())
  const cbz = w(path.join(root, 'manga', '单卷短篇 - Chapter 1.cbz'), makeZip([['1.png', PNG], ['2.png', PNG]]))
  const vid = w(path.join(root, 'anime', '本地动画 - 01.mp4'), 'x')
  const r = await scanner.scan({ anime: [vid], manga: [cbz], novel: [path.join(root, 'novel')] })
  assert.equal(r.anime.length, 1)
  assert.equal(r.anime[0].title, '本地动画')
  assert.ok(/^l[0-9a-f]{12}$/.test(r.anime[0].id))
  assert.equal(r.manga.length, 1)
  assert.equal(r.manga[0].files[0].kind, 'cbz')
  assert.equal(r.novel.length, 2)
  assert.ok(r.novel.some((g) => g.files[0].kind === 'txt' && g.title === '我的书'))
  assert.ok(r.novel.some((g) => g.files[0].kind === 'epub' && g.title === '本地 EPUB 测试书'))
  const again = await scanner.scan({ anime: [vid], manga: [cbz], novel: [path.join(root, 'novel')] })
  assert.deepEqual(again.anime[0].id, r.anime[0].id, '重新扫描后 id 不变')
  assert.ok(txt && epub)
})

test('local + API：拖拽导入 / 文件夹 / 详情 / 页面 / TXT / EPUB / 自动监听', async () => {
  const storeDir = dirOf('api-local')
  const store = new Store(storeDir)
  const events = []
  const api = createApi({
    store, dialogs: {}, fetchImpl: async () => { throw new Error('offline') }, autoSync: false, autoUpdates: false,
    zipUrl: (file, entry) => `deepsync://zip/?p=${b64(file)}&e=${encodeURIComponent(entry)}`,
    mediaUrl: (p) => `deepsync://media/?p=${b64(p)}`,
    push: (channel, payload) => events.push({ channel, payload }),
  })
  const root = dirOf('import-src')
  const video = w(path.join(root, 'video', '短片 - 01.mp4'), 'video')
  const cbzDir = path.join(root, 'comic')
  const cbz = w(path.join(cbzDir, '本地漫画 - Chapter 1.cbz'), makeZip([['10.png', PNG], ['2.png', PNG]]))
  const epub = w(path.join(root, 'books', 'book.epub'), makeEpub())
  const txt = w(path.join(root, 'books', '文本小说.txt'), '第一章 开始\n正文一\n\n第二章 继续\n正文二\n')
  // 导入单个文件 + 文件夹（section 兜底）
  let r = await api.call('local:import', { paths: [video, cbz, epub, txt], section: 'anime' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.value.imported.length, 4)
  assert.deepEqual(r.value.imported.map((x) => x.type).sort(), ['anime', 'manga', 'novel', 'novel'])
  const scan = r.value.scan
  assert.equal(scan.anime.length, 1)
  assert.equal(scan.manga.length, 1)
  assert.equal(scan.novel.length, 2)
  const st = store.settings
  assert.equal(st.localFiles.anime.length, 1)
  assert.equal(st.localFiles.manga.length, 1)
  assert.equal(st.localFiles.novel.length, 2)

  // 动画详情 + 本地流地址
  const aId = scan.anime[0].id
  const ad = (await api.call('local:detail', { section: 'anime', id: aId })).value
  assert.equal(ad.provider, 'local')
  assert.equal(ad.chapters.length, 1)
  assert.equal(ad.chapters[0].file, video)
  const as = (await api.call('local:stream', { path: video })).value
  assert.match(as.url, /^deepsync:\/\/media\/\?p=/)
  assert.equal(as.hls, false)
  // 越权路径拒绝
  const bad = await api.call('local:stream', { path: path.join(os.tmpdir(), 'not-allowed.mp4') })
  assert.equal(bad.ok, false)

  // 漫画详情 + 页面 URL（zip）
  const mId = scan.manga[0].id
  const md = (await api.call('local:detail', { section: 'manga', id: mId })).value
  assert.equal(md.chapters.length, 1)
  const mp = (await api.call('local:pages', { file: md.chapters[0].file })).value
  assert.equal(mp.length, 2)
  assert.match(mp[0], /^deepsync:\/\/zip\/\?p=/)

  // TXT 小说
  const txtGroup = scan.novel.find((g) => g.files[0].kind === 'txt')
  const td = (await api.call('local:detail', { section: 'novel', id: txtGroup.id })).value
  assert.equal(td.chapters.length, 2)
  const tc = (await api.call('local:txtChapter', { path: td.chapters[0].file, index: 0 })).value
  assert.match(tc.html, /正文一/)

  // EPUB 小说
  const epubGroup = scan.novel.find((g) => g.files[0].kind === 'epub')
  const ed = (await api.call('local:detail', { section: 'novel', id: epubGroup.id })).value
  assert.equal(ed.title, '本地 EPUB 测试书')
  assert.equal(ed.chapters.length, 2)
  assert.equal(ed.chapters[0].href, 'OEBPS/ch1.xhtml')
  const eh = (await api.call('epub:chapter', { path: ed.chapters[0].file, href: ed.chapters[0].href })).value
  assert.match(eh, /EPUB 正文一/)

  // 添加文件夹 + fs.watch 自动发现新增文件
  const folder = dirOf('watch-anime')
  w(path.join(folder, '自动监听 - 01.mp4'), 'a')
  const add = await api.call('local:addFolder', { section: 'anime', path: folder })
  assert.equal(add.ok, true)
  assert.equal(add.value.anime.length, 2)
  events.length = 0
  w(path.join(folder, '自动监听 - 02.mp4'), 'b')
  await new Promise((r2) => setTimeout(r2, 2600))
  const watchEv = events.find((e) => e.channel === 'ds:local' && e.payload && e.payload.reason === 'watch')
  assert.ok(watchEv, '新增文件后应通过 ds:local 推送 watch 事件')
  const s2 = (await api.call('local:scan')).value
  const g2 = s2.anime.find((g) => g.title === '自动监听')
  assert.equal(g2.files.length, 2)
  api.shutdown()
})

test('local：manual 扫描无变化不再推送 ds:local；library:get 读到最新缓存（om:local 死循环修复）', async () => {
  const storeDir = dirOf('api-local-loop')
  const store = new Store(storeDir)
  const events = []
  const api = createApi({
    store, dialogs: {}, fetchImpl: async () => { throw new Error('offline') }, autoSync: false, autoUpdates: false,
    zipUrl: (file, entry) => `deepsync://zip/?p=${b64(file)}&e=${encodeURIComponent(entry)}`,
    mediaUrl: (p) => `deepsync://media/?p=${b64(p)}`,
    push: (channel, payload) => events.push({ channel, payload }),
  })
  try {
    // 首次 library:get：无缓存 → 主进程扫一次（空库，不推送）
    const g0 = (await api.call('library:get')).value
    assert.equal(g0.manga.length, 0)
    assert.equal(events.filter((e) => e.channel === 'ds:local').length, 0)
    // 添加文件夹（manual 扫描结果有变化）→ 推送 1 次 ds:local
    const folder = dirOf('loop-manga')
    w(path.join(folder, '循环测试漫画 01.cbz'), makeZip([['1.png', PNG]]))
    const add = await api.call('local:addFolder', { section: 'manga', path: folder })
    assert.equal(add.ok, true)
    assert.equal(add.value.manga.length, 1)
    const addEv = events.filter((e) => e.channel === 'ds:local')
    assert.equal(addEv.length, 1)
    assert.equal(addEv[0].payload.reason, 'manual')
    assert.equal(addEv[0].payload.changed, true)
    // library:get 不重扫也拿到最新结果（localHub.lastScan，而不是只由 library:scan 写入的旧缓存）
    const g1 = (await api.call('library:get')).value
    assert.equal(g1.manga.length, 1)
    assert.equal(g1.manga[0].files.length, 1)
    // 无变化的 manual 扫描（local:scan / library:scan）不再推送 ds:local ——
    // 否则渲染层收到 om:local 再发 local:scan 会死循环
    events.length = 0
    await api.call('local:scan')
    await api.call('library:scan')
    assert.equal(events.filter((e) => e.channel === 'ds:local').length, 0, '无变化的 manual 扫描不应推送 ds:local')
    // 结果有变化（文件夹里新增一话）→ manual 扫描仍推送
    w(path.join(folder, '循环测试漫画 02.cbz'), makeZip([['2.png', PNG]]))
    const s2 = (await api.call('local:scan')).value
    assert.equal(s2.manga[0].files.length, 2)
    const pushed = events.filter((e) => e.channel === 'ds:local')
    assert.equal(pushed.length, 1)
    assert.equal(pushed[0].payload.reason, 'manual')
    assert.equal(pushed[0].payload.changed, true)
    // 再扫一次（无变化）不推送
    events.length = 0
    await api.call('local:scan')
    assert.equal(events.filter((e) => e.channel === 'ds:local').length, 0)
  } finally {
    api.shutdown()
  }
})

test('downloads: HLS / 直链视频 / 漫画 / 小说下载后可离线读取', async () => {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1')
    const routes = {
      '/master.m3u8': ['#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nlow.m3u8\n', 'application/vnd.apple.mpegurl'],
      '/high.m3u8': ['#EXTM3U\n#EXTINF:1,\nsegH.ts\n#EXT-X-ENDLIST\n', 'application/vnd.apple.mpegurl'],
      '/low.m3u8': ['#EXTM3U\n#EXTINF:1,\nseg0.ts\n#EXTINF:1,\nseg1.ts\n#EXT-X-ENDLIST\n', 'application/vnd.apple.mpegurl'],
      '/segH.ts': [Buffer.from('HIGH-SHOULD-NOT-DOWNLOAD'), 'video/mp2t'],
      '/seg0.ts': [Buffer.from('SEG-ZERO'), 'video/mp2t'],
      '/seg1.ts': [Buffer.from('SEG-ONE'), 'video/mp2t'],
      '/direct.mp4': [Buffer.from('DIRECT-MP4-BYTES'), 'video/mp4'],
      '/p1.png': [PNG, 'image/png'],
      '/p2.jpg': [Buffer.from('JPEG-BYTES'), 'image/jpeg'],
    }
    const hit = routes[u.pathname]
    if (!hit) { res.writeHead(404); res.end('no'); return }
    res.writeHead(200, { 'content-type': hit[1], 'content-length': Buffer.byteLength(hit[0]) })
    res.end(hit[0])
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${srv.address().port}`
  const store = { dir: dirOf('dl'), settings: {} }
  const events = []
  const ext = {
    videos: async ({ episode }) => [{ title: '测试', url: episode.kind === 'hls' ? `${base}/master.m3u8` : `${base}/direct.mp4`, headers: {} }],
    pages: async () => [
      { url: `deepsync://proxy/?u=${encodeURIComponent(b64(base + '/p1.png'))}&h=${encodeURIComponent(b64('{}'))}` },
      { url: `${base}/p2.jpg` },
    ],
    chapterText: async () => ({ html: '<p>离线正文 Hello</p>' }),
  }
  const mediaUrl = (p) => 'deepsync://media/?p=' + Buffer.from(p).toString('base64url')
  const dl = createDownloads({ store, ext, fetchImpl: globalThis.fetch, mediaUrl, push: (ch, ev) => events.push(ev) })
  // 动画：第 0 集 HLS（应选低码率 low.m3u8），第 1 集直链 MP4
  const w1 = dl.start({ mode: 'anime', workKey: 'anime:bangumi-1', title: '测试动画', sourceId: 's', sourceName: '测试源', chapters: [{ index: 0, name: '第 1 集', chapter: { kind: 'hls' } }, { index: 1, name: '第 2 集', chapter: { kind: 'direct' } }] })
  // 漫画
  dl.start({ mode: 'manga', workKey: 'manga:bangumi-2', title: '测试漫画', sourceId: 's', sourceName: '测试源', chapters: [{ index: 0, name: '第 1 话', chapter: {} }] })
  // 小说
  dl.start({ mode: 'novel', workKey: 'novel:bangumi-3', title: '测试小说', sourceId: 's', sourceName: '测试源', chapters: [{ index: 0, name: '第 1 章', chapter: {} }] })
  const waitDone = async () => {
    for (let i = 0; i < 120; i++) {
      const l = dl.list()
      if (l.works.length >= 3 && l.works.every((w) => w.active === 0 && w.error === 0)) return l
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error('download timeout: ' + JSON.stringify(dl.list()))
  }
  const list = await waitDone()
  assert.equal(list.works.length, 3)
  assert.equal(w1.mode, 'anime')
  // HLS 离线流
  const a = list.works.find((w) => w.mode === 'anime')
  assert.equal(a.done, 2)
  assert.equal(a.id, dl.idFor('anime:bangumi-1', 's'))
  const st0 = dl.stream({ id: a.id, index: 0 })
  assert.equal(st0.hls, true)
  assert.match(st0.url, /^deepsync:\/\/media\/\?p=/)
  const playlistPath = Buffer.from(st0.url.split('p=')[1], 'base64url').toString('utf8')
  const pl = fs.readFileSync(playlistPath, 'utf8')
  assert.doesNotMatch(pl, new RegExp('http://127\\.0\\.0\\.1'))
  assert.match(pl, /deepsync:\/\/media\/\?p=/)
  assert.doesNotMatch(pl, /HIGH-SHOULD-NOT-DOWNLOAD/)
  const segs = pl.split('\n').filter((l) => l && !l.startsWith('#'))
  assert.equal(segs.length, 2)
  const seg0 = Buffer.from(segs[0].split('p=')[1], 'base64url').toString('utf8')
  assert.equal(fs.readFileSync(seg0, 'utf8'), 'SEG-ZERO')
  // 直链视频
  const st1 = dl.stream({ id: a.id, index: 1 })
  assert.equal(st1.hls, false)
  const mp4Path = Buffer.from(st1.url.split('p=')[1], 'base64url').toString('utf8')
  assert.equal(fs.readFileSync(mp4Path, 'utf8'), 'DIRECT-MP4-BYTES')
  // 漫画
  const m = list.works.find((w) => w.mode === 'manga')
  const pages = dl.pages({ id: m.id, index: 0 })
  assert.equal(pages.length, 2)
  assert.match(pages[0], /^deepsync:\/\/media\/\?p=/)
  const p0 = Buffer.from(pages[0].split('p=')[1], 'base64url').toString('utf8')
  assert.equal(fs.readFileSync(p0).subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  // 小说
  const n = list.works.find((w) => w.mode === 'novel')
  assert.match(dl.chapterText({ id: n.id, index: 0 }).html, /离线正文 Hello/)
  const detail = dl.detail(a.id)
  assert.equal(detail.provider, 'offline')
  assert.equal(detail.chapters.length, 2)
  assert.equal(detail.chapters[0].sourceIndex, 0)
  // 删除后消失
  assert.equal(dl.remove({ id: m.id }), true)
  assert.equal(dl.list().works.length, 2)
  dl.shutdown()
  await new Promise((r) => srv.close(r))
})

test('updates: 首次只记基线；章节数增加 → 更新列表 + 通知 + 落盘', async () => {
  const dir = dirOf('updates')
  const store = new Store(dir)
  const library = new Library({ dir })
  const item = library.save({ mode: 'anime', src: 'bangumi', mediaId: '400602', title: '葬送的芙莉莲', status: 'current', progress: 1 })
  store.setLink('src:' + item.key, 'ext:mgy-750729164:&ids=57133')
  library.save({ mode: 'manga', src: 'bangumi', mediaId: '9', title: '没有关联源的作品', status: 'current' })
  let count = 28
  const ext = { detail: async () => ({ title: '葬送的芙莉莲', chapters: Array.from({ length: count }, (_, i) => ({ name: `第 ${i + 1} 集` })) }) }
  const notifications = []
  const events = []
  const up = createUpdates({ store, library, ext, autoStart: false, push: (ch, p) => events.push(p), notify: (n) => { notifications.push(n); return true }, now: () => 1700000000000 })
  const r1 = await up.check({ manual: true })
  assert.equal(r1.checked, 1)
  assert.equal(r1.updated, 0)
  assert.equal(notifications.length, 0, '首次只建立基线，不通知')
  assert.equal(up.list().items.length, 0)
  assert.equal(events.length, 1)
  assert.deepEqual(events[0].eventKeys, [], '首次基线事件不带更新')
  events.length = 0
  count = 30
  const r2 = await up.check({ manual: false })
  assert.equal(r2.updated, 1)
  assert.equal(notifications.length, 1)
  assert.match(notifications[0].title, /葬送的芙莉莲/)
  assert.match(notifications[0].body, /第 30 集/)
  assert.match(notifications[0].route, /^#\/anime\/watch\/bangumi\/400602$/)
  const list = up.list()
  assert.equal(list.items.length, 1)
  assert.equal(list.items[0].unit, '集')
  assert.equal(list.items[0].chapterCount, 30)
  assert.deepEqual(list.items[0].newChapters, ['第 29 集', '第 30 集'])
  assert.equal(events.length, 1)
  // 没有变化不会重复通知 / 重复产生「有更新」事件
  await up.check({ manual: false })
  assert.equal(notifications.length, 1)
  assert.equal(events.filter((e) => e.eventKeys.length).length, 1)
  assert.equal(events.length, 2)
  assert.deepEqual(events[1].eventKeys, [])
  events.length = 0
  // 重新加载能读回落盘结果
  const up2 = createUpdates({ store, library, ext, autoStart: false })
  assert.equal(up2.list().items.length, 1)
  assert.equal(up2.list().items[0].newChapters.length, 2)
  // 章节数变少不算更新
  count = 20
  const r3 = await up2.check({ manual: false })
  assert.equal(r3.updated, 0)
  assert.equal(up2.list().items.length, 0)
  // 通知开关关闭时不发通知
  store.patchSettings({ updates: { notify: false } })
  count = 22
  const r4 = await up2.check({ manual: true })
  assert.equal(r4.updated, 1)
  assert.equal(notifications.length, 1)
  // 清除某条更新
  up2.dismiss({ key: item.key })
  assert.equal(up2.list().items.length, 0)
})