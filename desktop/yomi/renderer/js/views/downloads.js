// 下载管理页（第九轮）：侧栏「下载」与「设置 → 本地管理 → 离线下载」入口共用。
// 按作品分组、默认全部折叠、按最近更新时间倒序；顶部筛选（全部 / 下载中 / 已完成 / 失败）与全局操作；
// 展开后显示每章状态 / 进度 / 实际清晰度 / 单项操作；支持整部删除、单章删除、离线观看 / 阅读、自动下载开关。
import { h, S, api, toast, requestRender, go } from '../core.js'
import { icon } from '../icons.js'
import { D, loadShelf, friendlyError } from '../data.js'
import { fmtBytes, unitWord, TYPE_NAME, offlineHref } from '../download-dialog.js'

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '下载中' },
  { id: 'done', label: '已完成' },
  { id: 'error', label: '失败' },
]

const pg = {
  data: null,
  error: '',
  loading: false,
  loaded: false,
  stale: false,
  filter: 'all',
  expanded: new Set(),
  selected: new Set(),
  busy: '',
  autoBusy: '',
}
let hooked = false
let refreshTimer = 0

function hookEvents() {
  if (hooked || typeof window === 'undefined') return
  hooked = true
  window.addEventListener('om:dl', () => {
    if (!S.route || S.route.name !== 'downloads') { pg.stale = true; return }
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => { refreshList(true) }, 160)
  })
}

async function refreshList(quiet = false) {
  if (pg.loading && !quiet) return
  pg.stale = false
  pg.loading = true
  if (!quiet) requestRender()
  try {
    pg.data = await api('dl:list')
    pg.error = ''
    pg.loaded = true
  } catch (e) {
    pg.error = friendlyError(e)
  }
  pg.loading = false
  pg.loaded = true
  if (S.route && S.route.name === 'downloads') requestRender()
}

function stateLabel(c, unit) {
  if (c.state === 'done') return '已下载'
  if (c.state === 'downloading') return `下载中 ${Math.round((c.progress || 0) * 100)}%`
  if (c.state === 'pending') return c.attempt ? `等待重试（第 ${c.attempt} 次）` : '排队中'
  if (c.state === 'paused') return `已暂停 ${Math.round((c.progress || 0) * 100)}%`
  if (c.state === 'error') return '下载失败'
  return c.state || ''
}

function qualityText(c) {
  if (!c || (!c.quality && !c.requestedQuality)) return ''
  const act = c.quality || '默认'
  if (c.requestedQuality && c.requestedQuality !== c.quality) {
    return `实际清晰度 ${act}（偏好 ${c.requestedQuality}${c.fallback ? ' · 缺档已降级' : ''}）`
  }
  return `清晰度 ${act}`
}

function matchFilter(w, filter) {
  if (filter === 'active') return (w.active || 0) + (w.paused || 0) > 0
  if (filter === 'done') return w.total > 0 && w.done === w.total
  if (filter === 'error') return (w.error || 0) > 0
  return true
}

async function act(fn, okMsg) {
  if (pg.busy) return
  pg.busy = 'act'
  try {
    await fn()
    if (okMsg) toast(okMsg)
  } catch (e) {
    toast(`操作失败：${friendlyError(e)}`)
  }
  pg.busy = ''
  await refreshList(true)
}

async function changeChapter(w, index, what) {
  const id = w.id
  if (what === 'pause') return act(() => api('dl:pause', { id, index }))
  if (what === 'resume') return act(() => api('dl:resume', { id, index }))
  if (what === 'retry') return act(() => api('dl:retry', { id, index }), '已重新加入下载队列')
  if (what === 'cancel') {
    if (!window.confirm(`取消「${w.title}」的这一项下载？未完成的临时文件会被清理。`)) return
    return act(async () => {
      await api('dl:cancel', { id, index })
      await loadShelf().catch(() => {})
    }, '已取消该项下载')
  }
  if (what === 'delete') {
    if (!window.confirm(`删除「${w.title}」已缓存的这一项？磁盘文件和离线记录会一起删除。`)) return
    return act(async () => {
      await api('dl:remove', { id, index })
      await loadShelf().catch(() => {})
    }, '已删除该章节缓存')
  }
}

async function removeWork(w) {
  if (!window.confirm(`删除「${w.title}」的全部离线下载？已下载到本机的文件会被删除。`)) return
  await act(async () => {
    await api('dl:remove', { id: w.id })
    pg.expanded.delete(w.id)
    await loadShelf().catch(() => {})
  }, `已删除「${w.title}」的离线下载`)
}

async function toggleAuto(w) {
  if (pg.autoBusy) return
  pg.autoBusy = w.id
  requestRender()
  try {
    const next = !w.autoDownload
    let knownCount = null
    if (next) {
      try {
        const ed = await api('ext:detail', { sourceId: w.sourceId, media: { title: w.title || '', url: w.sourceMediaId || '', cover: w.cover || '' } })
        const list = Array.isArray(ed && ed.chapters) ? ed.chapters : []
        if (list.length) knownCount = list.length
      } catch { /* 源站暂时取不到时用已有记录估算基线 */ }
      if (knownCount == null) {
        const maxIdx = (w.chapters || []).reduce((m, c) => Math.max(m, Number(c.index) || 0), -1)
        knownCount = Math.max(w.total || 0, maxIdx + 1)
      }
    }
    await api('dl:autoSet', {
      workKey: w.workKey, mode: w.mode, title: w.title, cover: w.cover,
      sourceId: w.sourceId, sourceName: w.sourceName, sourceMediaId: w.sourceMediaId,
      enabled: next, knownCount,
    })
    toast(next ? `已开启「${w.title}」自动下载新${unitWord(w.mode)}（只下载开启后出现的新内容）` : `已关闭「${w.title}」自动下载新${unitWord(w.mode)}`)
  } catch (e) {
    toast(`设置失败：${friendlyError(e)}`)
  }
  pg.autoBusy = ''
  await refreshList(true)
}

function chapterRow(w, c) {
  const unit = unitWord(w.mode)
  const done = c.state === 'done'
  const isActive = c.state === 'downloading' || c.state === 'pending'
  const isPaused = c.state === 'paused'
  const isErr = c.state === 'error'
  const offline = offlineHref(w.mode, w.id, c.index)
  const q = qualityText(c)
  const selKey = `${w.id}:${c.index}`
  const checked = pg.selected.has(selKey)
  return h('div', { class: 'dlm-ch' + (checked ? ' is-selected' : ''), 'data-ch-index': String(c.index), 'data-state': c.state || '', 'data-quality': c.quality || '' },
    h('input', {
      type: 'checkbox', class: 'dlm-ch-check', 'data-role': 'dlm-ch-select', checked: checked ? true : null, title: '选择这一项（批量操作）',
      onchange: (e) => { if (e.target.checked) pg.selected.add(selKey); else pg.selected.delete(selKey); requestRender() },
    }),
    h('div', { class: 'dlm-ch-main' },
      h('span', { class: 'dlm-ch-no' }, String(c.index + 1).padStart(2, '0')),
      h('div', { class: 'dlm-ch-info' },
        h('div', { class: 'dlm-ch-title-line' },
          h('span', { class: 'dlm-ch-name', title: c.name }, c.name || `第 ${c.index + 1} ${unit}`),
          h('span', { class: 'tk-badge dlm-ch-badge' + (done ? ' is-on' : isErr ? ' is-error' : ''), 'data-role': 'dlm-ch-state' }, stateLabel(c, unit))),
        h('div', { class: 'dlm-ch-meta' },
          q ? h('span', { class: 'dlm-ch-quality', 'data-role': 'dlm-ch-quality' }, q) : null,
          done && c.size ? h('span', null, fmtBytes(c.size)) : null,
          isErr && c.error ? h('span', { class: 'dlm-ch-error', title: c.error }, c.error) : null,
          (isActive || isPaused) ? h('span', { class: 'dlm-ch-pct' }, `${Math.round((c.progress || 0) * 100)}%`) : null)) ,
      (isActive || isPaused) ? h('div', { class: 'tr-bar dlm-ch-bar' }, h('div', { class: 'tr-bar-fill', style: { width: `${Math.round((c.progress || 0) * 100)}%` } })) : null),
    h('div', { class: 'dlm-ch-actions' },
      done ? h('a', { class: 'btn btn-accent btn-sm', href: offline, 'data-act': 'dlm-open-chapter' }, icon('play', 13), h('span', null, w.mode === 'anime' ? '离线观看' : '离线阅读')) : null,
      isActive ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-pause', disabled: !!pg.busy, onclick: () => changeChapter(w, c.index, 'pause') }, icon('pause', 13), h('span', null, '暂停')) : null,
      isPaused ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-resume', disabled: !!pg.busy, onclick: () => changeChapter(w, c.index, 'resume') }, icon('play', 13), h('span', null, '继续')) : null,
      isErr ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-retry', disabled: !!pg.busy, onclick: () => changeChapter(w, c.index, 'retry') }, icon('retry', 13), h('span', null, '重试')) : null,
      (isActive || isPaused) ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'dlm-cancel', disabled: !!pg.busy, onclick: () => changeChapter(w, c.index, 'cancel') }, '取消') : null,
      h('button', { class: 'btn btn-ghost btn-sm is-danger', type: 'button', 'data-act': 'dlm-delete-chapter', disabled: !!pg.busy, onclick: () => changeChapter(w, c.index, 'delete') }, icon('trash', 13), h('span', null, '删除'))))
}

function workCard(w) {
  const open = pg.expanded.has(w.id)
  const unit = unitWord(w.mode)
  const total = w.total || 0
  const pct = total ? Math.round((w.done / total) * 100) : 0
  const firstDone = (w.chapters || []).find((c) => c.state === 'done')
  const offlineAll = firstDone ? offlineHref(w.mode, w.id, firstDone.index) : ''
  const cover = h('div', { class: 'dlm-cover' + (w.cover ? '' : ' is-ph') },
    w.cover ? h('img', { src: w.cover, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : icon(w.mode === 'anime' ? 'anime' : w.mode === 'manga' ? 'manga' : 'novel', 24))
  const head = h('button', {
    class: 'dlm-work-head', type: 'button', 'data-act': 'dlm-toggle-work', 'aria-expanded': open ? 'true' : 'false',
    onclick: () => { if (open) pg.expanded.delete(w.id); else pg.expanded.add(w.id); requestRender() },
  },
  h('span', { class: 'dlm-caret' + (open ? ' is-open' : '') }, icon('chevronDown', 16)),
  cover,
  h('div', { class: 'dlm-work-info' },
    h('div', { class: 'dlm-work-title-line' },
      h('span', { class: 'dlm-work-title', title: w.title }, w.title),
      h('span', { class: 'tk-badge' }, TYPE_NAME[w.mode] || w.mode),
      w.autoDownload ? h('span', { class: 'tk-badge is-on', 'data-role': 'dlm-auto-badge' }, `自动下载新${unit}已开`) : null,
      w.error ? h('span', { class: 'tk-badge is-error' }, `${w.error} 项失败`) : null),
    h('div', { class: 'dlm-work-meta' },
      h('span', { class: 'dlm-work-source' }, w.sourceName ? `源：${w.sourceName}` : ''),
      h('span', { class: 'dlm-work-nums' }, `已完成 ${w.done} / ${total} ${unit}${w.active ? ` · 进行中 ${w.active}` : ''}${w.paused ? ` · 暂停 ${w.paused}` : ''}${w.error ? ` · 失败 ${w.error}` : ''}`),
      h('span', { class: 'dlm-work-size' }, fmtBytes(w.size || 0))),
    h('div', { class: 'dlm-work-prog' },
      h('div', { class: 'tr-bar' }, h('div', { class: 'tr-bar-fill', style: { width: `${pct}%` } })),
      h('span', { class: 'dlm-work-pct' }, `${pct}%`))))
  const body = open
    ? h('div', { class: 'dlm-work-body', 'data-role': 'dlm-work-body' },
      h('div', { class: 'dlm-work-tools' },
        h('label', { class: 'dlm-auto-btn', title: '选择 / 取消选择这部作品的全部章节', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } },
          h('input', {
            type: 'checkbox', 'data-role': 'dlm-work-select', checked: (w.chapters || []).length > 0 && (w.chapters || []).every((c) => pg.selected.has(`${w.id}:${c.index}`)) ? true : null,
            onchange: (e) => { for (const c of (w.chapters || [])) { const k = `${w.id}:${c.index}`; if (e.target.checked) pg.selected.add(k); else pg.selected.delete(k) } requestRender() },
          }), h('span', null, '全选本章节')),
        w.workKey ? h('button', {
          class: 'dlm-auto-btn' + (w.autoDownload ? ' is-on' : ''), type: 'button', 'data-act': 'dlm-auto',
          disabled: pg.autoBusy === w.id, title: '开启后只自动下载此后出现的新内容；沿用上次手动选择的清晰度',
          onclick: (e) => { e.stopPropagation(); toggleAuto(w) },
        }, icon('bell', 14), h('span', null, w.autoDownload ? `关闭自动下载新${unit}` : `自动下载新${unit}`)) : null,
        offlineAll ? h('a', { class: 'btn btn-accent btn-sm', href: offlineAll, 'data-act': 'dlm-open-work' }, icon('play', 13), h('span', null, w.mode === 'anime' ? '从第一项已下载开始观看' : '从第一项已下载开始阅读')) : null,
        h('span', { class: 'dlm-work-gap' }),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'dlm-delete-work', disabled: !!pg.busy, onclick: (e) => { e.stopPropagation(); removeWork(w) } }, icon('trash', 13), h('span', null, '删除整部'))),
      h('div', { class: 'dlm-chapters', 'data-role': 'dlm-chapters' }, ...(w.chapters || []).map((c) => chapterRow(w, c))))
    : null
  return h('article', { class: 'card dlm-work' + (open ? ' is-open' : ''), 'data-dl-id': w.id, 'data-work-key': w.workKey || '', 'data-auto': w.autoDownload ? '1' : '0' }, head, body)
}

export function downloadsView() {
  hookEvents()
  if ((!pg.loaded && !pg.loading) || (pg.stale && !pg.loading)) refreshList(false)
  const data = pg.data || { works: [], usageBytes: 0, root: '', activeCount: 0 }
  const works = (data.works || []).slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  const counts = {
    all: works.length,
    active: works.filter((w) => matchFilter(w, 'active')).length,
    done: works.filter((w) => matchFilter(w, 'done')).length,
    error: works.filter((w) => matchFilter(w, 'error')).length,
  }
  const shown = works.filter((w) => matchFilter(w, pg.filter))
  const pausedAll = works.reduce((n, w) => n + (w.paused || 0), 0)
  const activeNow = works.reduce((n, w) => n + (w.active || 0), 0)
  const errorsAll = works.reduce((n, w) => n + (w.error || 0), 0)

  const tabs = h('div', { class: 'seg dlm-tabs', role: 'tablist', 'aria-label': '下载筛选' },
    ...FILTERS.map((f) => h('button', {
      class: 'seg-btn' + (pg.filter === f.id ? ' is-active' : ''), type: 'button', role: 'tab', 'data-filter': f.id,
      'aria-selected': pg.filter === f.id ? 'true' : 'false',
      onclick: () => {
        pg.filter = f.id
        // 切筛选后默认折叠，避免一次展开所有匹配作品
        pg.expanded.clear()
        requestRender()
      },
    }, h('span', null, f.label), h('span', { class: 'dlm-tab-count' }, String(counts[f.id])))))

  const header = h('div', { class: 'dlm-head' },
    h('div', { class: 'dlm-head-top' },
      h('div', null,
        h('h1', { class: 'page-title' }, '下载'),
        h('div', { class: 'dlm-sub', 'data-role': 'dlm-summary' }, pg.error && !pg.data
          ? `读取失败：${pg.error}`
          : `已下载 ${works.length} 部 · ${fmtBytes(data.usageBytes || 0)}${data.root ? ` · 保存位置：${data.root}` : ''}`)),
      h('div', { class: 'dlm-head-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-open-dir', onclick: () => api('app:openDownloads').catch(() => {}) }, icon('folder', 14), h('span', null, '打开下载目录')),
        h('a', { class: 'btn btn-ghost btn-sm', href: '#/settings/local/downloads', 'data-act': 'dlm-go-settings' }, icon('settings', 14), h('span', null, '下载设置')))),
    h('div', { class: 'dlm-toolbar' },
      tabs,
      h('div', { class: 'dlm-global-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-pause-all', disabled: !!pg.busy || !activeNow, onclick: () => act(() => api('dl:pauseAll'), '已暂停全部下载任务') }, icon('pause', 13), h('span', null, '全部暂停')),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-resume-all', disabled: !!pg.busy || !pausedAll, onclick: () => act(() => api('dl:resumeAll'), '已继续全部暂停的任务') }, icon('play', 13), h('span', null, '全部继续')),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-retry-all', disabled: !!pg.busy || !errorsAll, onclick: () => act(() => api('dl:retryAllFailed'), '已重试全部失败任务') }, icon('retry', 13), h('span', null, '重试全部失败')),
        h('button', {
          class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'dlm-clear-all', disabled: !!pg.busy || !works.length,
          onclick: () => { if (!window.confirm('确定清空全部离线下载吗？已下载到本机的文件会被删除。')) return; act(async () => { await api('dl:clear'); pg.expanded.clear(); await loadShelf().catch(() => {}) }) },
        }, icon('trash', 13), h('span', null, '清空全部')))))

  if (!pg.loaded && pg.loading) {
    return h('div', { class: 'page dlm-page', 'data-view': 'downloads', 'data-state': 'loading' }, header,
      h('div', { class: 'card dlm-empty' }, h('div', { class: 'dlm-empty-title' }, '正在读取下载列表…')))
  }
  if (pg.error && !pg.data) {
    return h('div', { class: 'page dlm-page', 'data-view': 'downloads', 'data-state': 'error' }, header,
      h('div', { class: 'card dlm-empty' }, icon('info', 22), h('div', { class: 'dlm-empty-title' }, '读取下载列表失败'),
        h('div', { class: 'dlm-empty-sub' }, pg.error),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-retry-load', onclick: () => { pg.loaded = false; refreshList(false) } }, '重试')))
  }
  if (!works.length) {
    return h('div', { class: 'page dlm-page', 'data-view': 'downloads', 'data-state': 'empty' }, header,
      h('div', { class: 'card dlm-empty', 'data-role': 'dlm-empty' }, icon('download', 24),
        h('div', { class: 'dlm-empty-title' }, '还没有离线下载'),
        h('div', { class: 'dlm-empty-sub' }, '在作品详情页点「下载」，或在播放 / 阅读页右上角、库卡片右键 / 长按菜单里点「下载」，选好章节后就会出现在这里；下载完成可离线观看 / 阅读。')))
  }
  if (!shown.length) {
    return h('div', { class: 'page dlm-page', 'data-view': 'downloads', 'data-state': 'empty' }, header,
      h('div', { class: 'card dlm-empty', 'data-role': 'dlm-filter-empty' }, icon('filter', 22),
        h('div', { class: 'dlm-empty-title' }, `没有「${(FILTERS.find((f) => f.id === pg.filter) || {}).label}」的作品`),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => { pg.filter = 'all'; requestRender() } }, '查看全部')))
  }
  const batchAction = async (action, label) => {
    if (!pg.selected.size) return
    if ((action === 'cancel' || action === 'remove') && !window.confirm(`确定对选中的 ${pg.selected.size} 项执行「${label}」吗？未完成的缓存 / 已下载文件会被清理。`)) return
    const items = []
    for (const k of pg.selected) { const [id, idx] = k.split(':'); const index = Number(idx); if (id && Number.isFinite(index)) items.push({ id, index }) }
    if (!items.length) return
    pg.busy = 'batch'; requestRender()
    try {
      const r = await api('dl:batch', { action, items })
      toast(`${label}完成：${r && typeof r.done === 'number' ? r.done : items.length} 项`)
      pg.selected.clear()
      await loadShelf().catch(() => {})
    } catch (e) { toast(`${label}失败：${friendlyError(e)}`) }
    pg.busy = ''; await refreshList(true)
  }
  const batchBar = pg.selected.size ? h('div', { class: 'card', 'data-role': 'dlm-batch-bar', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '10px 12px', marginBottom: '10px' } },
    h('span', { style: { fontWeight: 600 } }, `已选 ${pg.selected.size} 项`),
    h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-batch-pause', disabled: !!pg.busy, onclick: () => batchAction('pause', '批量暂停') }, icon('pause', 13), h('span', null, '暂停')),
    h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-batch-resume', disabled: !!pg.busy, onclick: () => batchAction('resume', '批量继续') }, icon('play', 13), h('span', null, '继续')),
    h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlm-batch-retry', disabled: !!pg.busy, onclick: () => batchAction('retry', '批量重试') }, icon('retry', 13), h('span', null, '重试')),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'dlm-batch-cancel', disabled: !!pg.busy, onclick: () => batchAction('cancel', '批量取消') }, '取消任务'),
    h('button', { class: 'btn btn-ghost btn-sm is-danger', type: 'button', 'data-act': 'dlm-batch-delete', disabled: !!pg.busy, onclick: () => batchAction('remove', '批量删除') }, icon('trash', 13), h('span', null, '删除缓存')),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { pg.selected.clear(); requestRender() } }, '清空选择')) : null
  return h('div', { class: 'page dlm-page', 'data-view': 'downloads', 'data-state': 'ready' }, header,
    batchBar,
    h('div', { class: 'dlm-list', 'data-role': 'dlm-list' }, ...shown.map((w) => workCard(w))))
}