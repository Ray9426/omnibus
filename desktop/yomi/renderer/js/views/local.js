// 「本地」页（阶段 5）：本地文件库（指定文件夹 / 拖拽导入，自动扫描）+ 离线下载（下载后可断网播放 / 阅读）。
import { h, S, api, toast, requestRender, go } from '../core.js'
import { icon } from '../icons.js'
import { D, friendlyError } from '../data.js'

const L = {
  scan: null,
  dls: null,
  loading: false,
  loaded: false,
  error: '',
  busy: '',
  dlBusy: '',
}

export function invalidateLocal() {
  L.loaded = false
  L.scan = null
  L.dls = null
}

const fmtBytes = (n) => {
  const v = Number(n) || 0
  if (v >= 1073741824) return `${(v / 1073741824).toFixed(1)} GB`
  if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`
  if (v >= 1024) return `${Math.round(v / 1024)} KB`
  return `${v} B`
}
const fmtTime = (t) => {
  if (!t) return '还没检查过'
  const d = new Date(t)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function loadAll({ quiet = false } = {}) {
  if (L.loading) return
  L.loading = true
  if (!quiet) requestRender()
  try {
    const [scan, dls] = await Promise.all([api('library:scan'), api('dl:list')])
    L.scan = scan
    L.dls = dls
    L.error = ''
    L.loaded = true
  } catch (e) {
    L.error = friendlyError(e)
    L.loaded = true
  } finally {
    L.loading = false
    if (S.route && S.route.name === 'local') requestRender()
  }
}

async function refreshDl() {
  try {
    L.dls = await api('dl:list')
    if (S.route && S.route.name === 'local') requestRender()
  } catch { /* 忽略 */ }
}

let dlHooked = false
function hookDl() {
  if (dlHooked) return
  dlHooked = true
  window.addEventListener('om:dl', (ev) => {
    if (!L.loaded) return
    const e = ev.detail || {}
    if (L.dlBusy) return
    refreshDl()
    if (S.route && S.route.name === 'watch' && e.type === 'progress' && e.state === 'done') {
      // 播放页的下载按钮自己也会提示；这里不重复处理
    }
  })
}

async function addFolder(section) {
  if (L.busy) return
  L.busy = 'add'
  try {
    const p = await api('dialog:folder')
    if (!p) return
    await api('local:addFolder', { section, path: p })
    toast('已添加文件夹，文件会自动出现在这里')
    L.loaded = false
    await loadAll()
  } catch (e) {
    toast(`添加失败：${friendlyError(e)}`)
  } finally {
    L.busy = ''
    requestRender()
  }
}

async function addFile(section) {
  if (L.busy) return
  L.busy = 'file'
  try {
    const kind = { anime: 'video', manga: 'comic', novel: 'epub' }[section]
    const p = await api('dialog:file', { kind })
    if (!p) return
    const r = await api('local:import', { paths: [p], section })
    toast((r.imported || []).length ? '已加入本地库' : '这个文件不支持或已经添加过')
    L.loaded = false
    await loadAll()
  } catch (e) {
    toast(`添加失败：${friendlyError(e)}`)
  } finally {
    L.busy = ''
    requestRender()
  }
}

async function removePath(section, p) {
  try {
    await api('local:removeFolder', { section, path: p })
    toast('已从本地库移除这个位置')
    L.loaded = false
    await loadAll()
  } catch (e) {
    toast(`移除失败：${friendlyError(e)}`)
  }
}

async function scanNow() {
  if (L.busy) return
  L.busy = 'scan'
  requestRender()
  try {
    const res = await api('local:scan')
    L.scan = res
    toast(`扫描完成：动画 ${res.anime.length} 部 · 漫画 ${res.manga.length} 部 · 小说 ${res.novel.length} 部`)
  } catch (e) {
    toast(`扫描失败：${friendlyError(e)}`)
  } finally {
    L.busy = ''
    await loadAll({ quiet: true })
    requestRender()
  }
}

async function removeDownload(id, title) {
  L.dlBusy = 'remove'
  try {
    await api('dl:remove', { id })
    toast(`已删除离线缓存「${title}」`)
    await refreshDl()
  } catch (e) {
    toast(`删除失败：${friendlyError(e)}`)
  } finally {
    L.dlBusy = ''
  }
}

function folderBlock(section) {
  const folders = ((S.settings && S.settings.libraryPaths && S.settings.libraryPaths[section]) || []).slice()
  const files = ((S.settings && S.settings.localFiles && S.settings.localFiles[section]) || []).slice()
  const chips = [
    ...folders.map((p) => h('div', { class: 'lc-chip', title: p },
      icon('local', 14), h('span', { class: 'lc-chip-txt' }, p),
      h('button', { class: 'lc-chip-x', type: 'button', 'aria-label': '移除文件夹', title: '从本地库移除', onclick: () => removePath(section, p) }, icon('x', 12)))),
    ...files.map((p) => h('div', { class: 'lc-chip is-file', title: p },
      icon('play', 13), h('span', { class: 'lc-chip-txt' }, p),
      h('button', { class: 'lc-chip-x', type: 'button', 'aria-label': '移除文件', title: '从本地库移除', onclick: () => removePath(section, p) }, icon('x', 12)))),
  ]
  return h('div', { class: 'lc-paths' },
    chips.length ? h('div', { class: 'lc-chips' }, ...chips) : null,
    h('div', { class: 'lc-path-actions' },
      h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'add-folder', disabled: !!L.busy, onclick: () => addFolder(section) }, icon('plus', 15), h('span', null, L.busy === 'add' ? '正在选择…' : '添加文件夹')),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'add-file', disabled: !!L.busy, onclick: () => addFile(section) }, icon('plus', 15), h('span', null, '添加单个文件')),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'rescan', disabled: !!L.busy, onclick: scanNow }, icon('refresh', 15), h('span', null, L.busy === 'scan' ? '扫描中…' : '重新扫描'))))
}

function localWorkCard(section, g) {
  const itemKey = `${section}:local-${g.id}`
  const item = (D.items || []).find((x) => x.key === itemKey)
  const total = g.files.length
  const unit = section === 'anime' ? '集' : section === 'manga' ? '话' : '章'
  const size = g.files.reduce((n, f) => n + (Number(f.size) || 0), 0)
  const sub = section === 'anime'
    ? `${total} 集${size ? ` · ${fmtBytes(size)}` : ''}`
    : section === 'manga'
      ? `${total} 话${size ? ` · ${fmtBytes(size)}` : ''}`
      : `${g.author ? `${g.author} · ` : ''}${g.files.map((f) => String(f.kind || '').toUpperCase()).filter(Boolean).join(' / ') || '小说文件'}`
  const pct = item && item.total > 0 ? Math.min(100, Math.round((item.progress / item.total) * 100)) : 0
  const route = `#/${section}/${section === 'anime' ? 'watch' : 'read'}/local/${encodeURIComponent(g.id)}`
  return h('article', { class: 'card lc-card', 'data-local-id': g.id },
    h('div', { class: 'lc-cover', 'aria-hidden': 'true' }, h('span', null, (g.title || '?').slice(0, 1))),
    h('div', { class: 'lc-info' },
      h('div', { class: 'lc-title', title: g.title }, g.title),
      h('div', { class: 'lc-sub' }, sub),
      item && item.progress > 0
        ? h('div', { class: 'lc-prog' }, h('div', { class: 'tr-bar' }, h('div', { class: 'tr-bar-fill', style: { width: `${pct}%` } })), h('span', { class: 'lc-prog-txt' }, `已${section === 'anime' ? '看' : '读'} ${item.progress} / ${total} ${unit}`))
        : null,
      h('div', { class: 'lc-files' }, ...g.files.slice(0, 3).map((f) => h('span', { class: 'lc-file', title: f.name }, f.name)), g.files.length > 3 ? h('span', { class: 'lc-file is-more' }, `+${g.files.length - 3}`) : null),
      h('div', { class: 'lc-actions' },
        h('a', { class: 'btn btn-accent btn-sm', href: route, 'data-act': 'open-local' }, icon(section === 'anime' ? 'play' : 'list', 15), h('span', null, section === 'anime' ? '播放' : '阅读')))))
}

function downloadCard(w) {
  const section = w.mode
  const unit = section === 'anime' ? '集' : section === 'manga' ? '话' : '章'
  const route = `#/${section}/${section === 'anime' ? 'watch' : 'read'}/offline/${encodeURIComponent(w.id)}`
  const doneCurrent = w.chapters.filter((c) => c.state === 'done')
  const active = w.chapters.find((c) => c.state === 'downloading' || c.state === 'pending')
  const err = w.chapters.find((c) => c.state === 'error')
  const pct = w.total ? Math.round((w.done / w.total) * 100) : 0
  return h('article', { class: 'card lc-card lc-dl-card', 'data-dl-id': w.id },
    h('div', { class: 'lc-cover is-dl', 'aria-hidden': 'true' }, icon(section === 'anime' ? 'anime' : section === 'manga' ? 'manga' : 'novel', 26)),
    h('div', { class: 'lc-info' },
      h('div', { class: 'lc-title-line' },
        h('div', { class: 'lc-title', title: w.title }, w.title),
        h('span', { class: 'tk-badge is-on' }, w.done >= w.total ? '已缓存' : w.active ? '下载中' : '部分缓存')),
      h('div', { class: 'lc-sub' }, `${w.sourceName ? `${w.sourceName} · ` : ''}已缓存 ${w.done} / ${w.total} ${unit} · ${fmtBytes(w.size)}`),
      h('div', { class: 'lc-prog' },
        h('div', { class: 'tr-bar' }, h('div', { class: 'tr-bar-fill', style: { width: `${pct}%` } })),
        h('span', { class: 'lc-prog-txt' }, active ? (active.state === 'downloading' ? `正在下载第 ${active.index + 1} 项 ${Math.round((active.progress || 0) * 100)}%` : `排队中（${w.done}/${w.total}）`) : err ? `失败：${err.error || '未知错误'}` : `${pct}%`)),
      h('div', { class: 'lc-files' }, ...doneCurrent.slice(0, 4).map((c) => h('span', { class: 'lc-file', title: c.name }, c.name)), doneCurrent.length > 4 ? h('span', { class: 'lc-file is-more' }, `+${doneCurrent.length - 4}`) : null),
      h('div', { class: 'lc-actions' },
        w.done > 0 ? h('a', { class: 'btn btn-accent btn-sm', href: route, 'data-act': 'open-offline' }, icon(section === 'anime' ? 'play' : 'list', 15), h('span', null, section === 'anime' ? '离线观看' : '离线阅读')) : null,
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dl-remove', onclick: () => removeDownload(w.id, w.title) }, icon('trash', 14), h('span', null, '删除')))),
    )
}

export function localView(section) {
  hookDl()
  if (!L.loaded && !L.loading) loadAll()
  if (!L.scan && !L.loading) loadAll()
  const secLabel = section === 'anime' ? '动画' : section === 'manga' ? '漫画' : '轻小说'
  const works = (L.scan && L.scan[section]) || []
  const dls = ((L.dls && L.dls.works) || []).filter((w) => w.mode === section)
  const hasPaths = !!((S.settings && S.settings.libraryPaths && S.settings.libraryPaths[section] || []).length + (S.settings && S.settings.localFiles && S.settings.localFiles[section] || []).length)

  const loading = !L.loaded && L.loading
  const worksBlock = loading
    ? h('div', { class: 'lc-loading' }, '正在扫描本地文件夹…')
    : L.error
      ? h('div', { class: 'empty' }, icon('info', 26), h('div', { class: 'empty-title' }, '读取本地库失败'), h('div', { class: 'empty-sub' }, L.error), h('button', { class: 'btn btn-soft', type: 'button', onclick: () => { L.loaded = false; loadAll() } }, '重试'))
      : works.length
        ? h('div', { class: 'lc-grid' }, ...works.map((g) => localWorkCard(section, g)))
        : h('div', { class: 'empty lc-empty' }, icon('local', 28),
          h('div', { class: 'empty-title' }, hasPaths ? '这些位置里还没扫描到可用的文件' : `还没有本地${secLabel}文件`),
          h('div', { class: 'empty-sub' }, '点「添加文件夹」选一个目录，或把视频 / CBZ / EPUB / TXT 文件（或整个文件夹）直接拖进窗口。放进文件夹的新文件会自动出现，不用手动刷新。'),
          h('div', { class: 'lc-empty-actions' },
            h('button', { class: 'btn btn-accent', type: 'button', onclick: () => addFolder(section) }, icon('plus', 16), h('span', null, '添加文件夹')),
            h('button', { class: 'btn btn-soft', type: 'button', onclick: () => addFile(section) }, icon('plus', 16), h('span', null, '添加单个文件'))))

  return h('div', { class: 'page local-page' },
    h('p', { class: 'eyebrow' }, `${secLabel} · 本地`),
    h('h1', { class: 'page-title' }, '本地文件与离线缓存'),
    h('p', { class: 'page-sub' }, '指定文件夹自动扫描、拖拽文件直接入库；下载好的动画 / 漫画 / 小说存在本机，断网也能继续看。'),
    h('section', { class: 'card lc-panel' },
      h('div', { class: 'hm-head' }, icon('local', 18), h('span', null, '本地文件'),
        h('span', { class: 'lc-count' }, `${works.length} 部`)),
      folderBlock(section),
      h('div', { class: 'lc-drop-hint' }, icon('plus', 14), h('span', null, '也可以把文件或文件夹直接拖进窗口任意位置导入；文件夹内容变化会自动刷新。')),
      worksBlock),
    h('section', { class: 'card lc-panel lc-dl-panel' },
      h('div', { class: 'hm-head' }, icon('download', 18), h('span', null, '离线下载'),
        h('span', { class: 'lc-count' }, dls.length ? `${dls.length} 部 · ${fmtBytes(dls.reduce((n, w) => n + (Number(w.size) || 0), 0))}` : '暂无缓存')),
      dls.length
        ? h('div', { class: 'lc-dl-list' }, ...dls.map((w) => downloadCard(w)))
        : h('div', { class: 'lc-dl-empty' }, icon('download', 22), h('div', null, h('div', { class: 'lc-dl-empty-title' }, '还没有离线下载'), h('div', { class: 'lc-sub' }, section === 'anime' ? '在播放页点右上角「下载本集」，缓存完成后就能离线观看。' : section === 'manga' ? '在阅读页点右上角「缓存本话」，缓存完成后就能离线阅读。' : '在阅读页点右上角「缓存本章」，缓存完成后就能离线阅读。')))))
}

// 供设置页等复用
export { fmtBytes, fmtTime }