// 第十轮：详情页「内容源」行 + 悬浮源列表 + 章节进度目录。
// 选源只影响本作品（写入 library link + 本机每源进度），并给该类型的源偏好计数 +1；表头可切换全局排序规则。
import { h, api, toast, go, requestRender } from './core.js'
import { icon } from './icons.js'
import { D, friendlyError } from './data.js'
import { offlineHref } from './download-dialog.js'
import {
  srcTypeOf, installedSources, runtimeLabel, normalizeExtDetail, chapterLabel, makeExtLink, parseExtLink,
  linkKeyOf, mediaOfDetail, srcSortMode, setSrcSortMode, bumpSrcPref, rankSourceHits, matchAllSources,
  extDetailOf, readWorkSource, setWorkLastSource, markSourceOpened, syncLibraryProgress, chapterUnit,
  workKeyOfDetail,
} from './sources.js'

const STATES = new Map()
const TYPE_NAME = { anime: '动画', manga: '漫画', novel: '小说' }

function findLibOf(d) {
  return (D.items || []).find((i) => i.mode === d.mode && (
    (i.src === d.provider && String(i.mediaId) === String(d.id)) ||
    (i.ids && i.ids[d.provider] != null && String(i.ids[d.provider]) === String(d.id))
  )) || null
}

function bindGlobal() {
  if (bindGlobal.done || typeof window === 'undefined' || typeof document === 'undefined') return
  bindGlobal.done = true
  // 点浮层和源按钮以外的地方关闭
  document.addEventListener('pointerdown', (ev) => {
    for (const s of STATES.values()) {
      if (!s.panelOpen) continue
      if (s.popEl && s.popEl.contains(ev.target)) continue
      if (s.anchorEl && s.anchorEl.contains(ev.target)) continue
      closePanel(s)
    }
  }, true)
  // Esc 先关浮层，不触发页面返回
  window.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return
    for (const s of STATES.values()) {
      if (!s.panelOpen) continue
      ev.preventDefault()
      ev.stopImmediatePropagation()
      closePanel(s)
      return
    }
  }, true)
  window.addEventListener('hashchange', () => { for (const s of STATES.values()) if (s.panelOpen) closePanel(s) })
  window.addEventListener('resize', () => { for (const s of STATES.values()) if (s.panelOpen) positionPop(s) })
  window.addEventListener('scroll', () => { for (const s of STATES.values()) if (s.panelOpen) positionPop(s) }, true)
}

function stateKey(route) {
  return `${route.section}|${route.provider}|${route.id}`
}

export function isOnlineDetail(d) {
  return !!(d && d.provider !== 'local' && d.provider !== 'offline')
}

export function ensureDetailSource(d, route, detailState) {
  if (!isOnlineDetail(d)) return null
  bindGlobal()
  const key = stateKey(route)
  let s = STATES.get(key)
  if (!s) {
    const lib = findLibOf(d)
    s = {
      key, d, route, detailState, workKey: workKeyOfDetail(d, lib),
      phase: 'idle', loadingText: '', emptyText: '', error: '',
      installed: [], installedLoaded: false,
      resolved: null, chapters: [], currentIndex: -1, openedSet: new Set(),
      rowEl: null, dirEl: null, anchorEl: null, popEl: null,
      dirScrollTop: 0, autoScroll: false, paintedCurrent: -99,
      panelOpen: false, panelMode: 'list', panel: null, panelToken: 0, loadToken: 0,
    }
    STATES.set(key, s)
    bootstrap(s)
  } else {
    s.d = d
    s.route = route
    s.detailState = detailState
    const lib = findLibOf(d)
    if (lib && lib.key) s.workKey = lib.key
    // 从播放 / 阅读页返回时 localStorage 里的每源进度可能已更新，重建节点前先同步回来
    if (s.resolved) loadEntry(s)
  }
  return s
}

function applyResolved(s, cand) {
  const meta = (s.installed || []).find((x) => x.id === cand.sourceId)
  s.resolved = {
    sourceId: String(cand.sourceId),
    sourceName: cand.sourceName || (meta && meta.name) || String(cand.sourceId),
    sourceLang: cand.sourceLang != null ? cand.sourceLang : ((meta && meta.lang) || ''),
    sourceRuntime: cand.sourceRuntime != null ? cand.sourceRuntime : (meta ? runtimeLabel(meta) : ''),
    mediaId: String(cand.mediaId),
    detail: cand.detail || {},
    matched: cand.matched || '',
  }
  s.chapters = Array.isArray(cand.chapters) ? cand.chapters : ((cand.detail && cand.detail.chapters) || [])
  loadEntry(s)
  s.autoScroll = true
  s.paintedCurrent = -99
}

function loadEntry(s) {
  if (!s.resolved) { s.currentIndex = -1; s.openedSet = new Set(); return }
  const n = s.chapters.length
  const e = readWorkSource(s.workKey, s.resolved.sourceId, s.resolved.mediaId)
  const cur = e.exists && e.current >= 0 && e.current < n ? e.current : -1
  s.currentIndex = cur
  s.openedSet = new Set((e.exists ? e.opened : []).filter((i) => i >= 0 && i < n))
}

async function bootstrap(s) {
  const token = ++s.loadToken
  s.phase = 'loading'
  s.loadingText = '正在读取已安装的源…'
  paint(s)
  const type = srcTypeOf(s.d.mode)
  let installed = []
  try { installed = await installedSources(type) } catch { installed = [] }
  if (token !== s.loadToken) return
  s.installed = installed
  s.installedLoaded = true
  if (!installed.length) {
    s.phase = 'empty'
    s.emptyText = `还没有安装${TYPE_NAME[type] || ''}源，请到设置安装源`
    paint(s)
    return
  }

  // 1) 优先沿用上次保存的源（直接用，不重新匹配全部源）
  let raw = null
  try { raw = await api('library:linkGet', { localKey: linkKeyOf({ key: s.workKey }) }) } catch { raw = null }
  const link = parseExtLink(raw)
  const linkMeta = link ? installed.find((x) => x.id === link.sourceId) : null
  if (link && linkMeta) {
    s.loadingText = '正在读取上次选择的源…'
    paint(s)
    try {
      const detail = normalizeExtDetail(await extDetailOf(link.sourceId, { mediaId: link.mediaId }, s.d.title || '', s.d.cover || ''))
      if (token !== s.loadToken) return
      if (detail && Array.isArray(detail.chapters) && detail.chapters.length) {
        applyResolved(s, {
          sourceId: link.sourceId, sourceName: linkMeta.name || link.sourceId, sourceLang: linkMeta.lang || '',
          sourceRuntime: runtimeLabel(linkMeta), mediaId: link.mediaId, detail, chapters: detail.chapters, matched: 'saved',
        })
        s.phase = 'ready'
        setWorkLastSource(s.workKey, link.sourceId, link.mediaId)
        paint(s)
        syncProgress(s)
        return
      }
    } catch { /* 关联失效：继续自动匹配 */ }
  }

  // 2) 首次打开：全部同类型已装源自动匹配（无视语言过滤），默认最佳匹配源
  s.loadingText = `正在匹配全部内容源… 0 / ${installed.length}`
  paint(s)
  let res
  try {
    res = await matchAllSources(s.d, {
      onProgress: ({ done, total }) => {
        if (token !== s.loadToken || s.phase !== 'loading') return
        s.loadingText = `正在匹配全部内容源… ${done} / ${total}`
        paintLoadingText(s)
      },
    })
  } catch {
    res = { list: [] }
  }
  if (token !== s.loadToken) return
  const list = (res && res.list) || []
  if (!list.length) {
    s.phase = 'empty'
    s.emptyText = '没有匹配到可用源'
    paint(s)
    return
  }
  const best = rankSourceHits(list, type)[0]
  const cand = {
    sourceId: best.sourceId, sourceName: best.sourceName, sourceLang: best.lang, sourceRuntime: best.runtime,
    mediaId: best.item.url, detail: best.detail, chapters: best.chapters, matched: 'auto',
  }
  applyResolved(s, cand)
  s.phase = 'ready'
  setWorkLastSource(s.workKey, cand.sourceId, cand.mediaId)
  api('library:link', { localKey: linkKeyOf({ key: s.workKey }), mediaId: makeExtLink(cand.sourceId, cand.mediaId) }).catch(() => {})
  paint(s)
  syncProgress(s)
}

function syncProgress(s) {
  if (!s.resolved) return
  syncLibraryProgress(s.workKey, s.openedSet.size).catch(() => {})
}

// ---- 行与目录的绘制 -------------------------------------------------------------------------------------------

export function detailPlayLabel(d, libItem, s) {
  const unit = chapterUnit(d.mode)
  if (s && s.phase === 'ready' && s.resolved && s.currentIndex >= 0) {
    return d.mode === 'anime' ? `继续观看 · 第 ${s.currentIndex + 1} ${unit}` : `继续阅读 · 第 ${s.currentIndex + 1} ${unit}`
  }
  return d.mode === 'anime' ? '开始观看' : '开始阅读'
}

function updateHeroLabel(s) {
  if (typeof document === 'undefined') return
  const btn = document.querySelector('.detail-page [data-act="watch"] .dt-play-label')
  if (btn) btn.textContent = detailPlayLabel(s.d, null, s)
}

function fillRow(s) {
  const el = s.rowEl
  if (!el) return
  el.replaceChildren()
  el.dataset.phase = s.phase || ''
  if (s.phase === 'ready' && s.resolved) {
    const r = s.resolved
    const btn = h('button', {
      class: 'ds-src-btn', type: 'button', 'data-act': 'ds-open-sources', 'data-source-id': r.sourceId,
      'aria-haspopup': 'dialog', onclick: () => togglePanel(s, btn),
    },
    h('span', { class: 'ds-src-name' }, r.sourceName),
    r.sourceLang ? h('span', { class: 'tk-badge' }, r.sourceLang) : null,
    r.sourceRuntime ? h('span', { class: 'tk-badge ds-src-runtime' }, r.sourceRuntime) : null,
    h('span', { class: 'ds-src-count' }, `${s.chapters.length} ${chapterUnit(s.d.mode)}`),
    h('span', { class: 'ds-src-caret', 'aria-hidden': 'true' }, '▾'))
    s.anchorEl = btn
    el.append(btn,
      h('span', { class: 'ds-total', 'data-role': 'ds-total' }, `已看 ${s.openedSet.size} / ${s.chapters.length} ${chapterUnit(s.d.mode)}`))
  } else if (s.phase === 'empty') {
    s.anchorEl = null
    el.append(h('span', { class: 'ds-state-text', 'data-role': 'ds-state' }, s.emptyText || '没有匹配到可用源'))
  } else {
    el.append(h('span', { class: 'ds-state-text', 'data-role': 'ds-state' }, s.loadingText || '正在匹配源…'))
  }
  if (s.panelOpen && s.popEl) positionPop(s)
}

function paintLoadingText(s) {
  const el = s.rowEl && s.rowEl.querySelector('[data-role="ds-state"]')
  if (el) el.textContent = s.loadingText
}

function filledRecords(detailState) {
  if (!detailState) return []
  if (Array.isArray(detailState.dlWorks) && detailState.dlWorks.length) return detailState.dlWorks
  return detailState.dlWork ? [detailState.dlWork] : []
}

function fillDir(s) {
  const el = s.dirEl
  if (!el) return
  el.replaceChildren()
  if (!(s.phase === 'ready' && s.resolved) || !s.chapters.length) return
  // 第十二轮：同一部作品可能从不同源各下了一份，任一来源已下载的章节都标「已下载」
  const doneMap = new Map()
  for (const w of filledRecords(s.detailState)) {
    for (const c of (w.chapters || [])) if (c.state === 'done' && !doneMap.has(Number(c.index))) doneMap.set(Number(c.index), { workId: w.id, chapter: c })
  }
  const list = h('div', {
    class: 'ds-dir', role: 'list', 'data-role': 'ds-dir', tabindex: '0',
    onscroll: (e) => { s.dirScrollTop = e.target.scrollTop },
  }, ...s.chapters.map((c, i) => {
    const watched = s.openedSet.has(i)
    const current = s.currentIndex === i
    const dl = doneMap.get(i)
    return h('button', {
      class: 'ds-dir-item' + (current ? ' is-current' : '') + (watched ? ' is-watched' : '') + (dl ? ' is-downloaded' : ''),
      type: 'button', role: 'listitem', 'data-ds-chapter': String(i), 'data-index': String(i),
      'data-downloaded': dl ? '1' : '0',
      title: chapterLabel(c),
      onclick: () => pickChapter(s, i, !!dl),
    },
    h('span', { class: 'ds-dir-no' }, watched ? '✓' : String(i + 1)),
    h('span', { class: 'ds-dir-title' }, chapterLabel(c)),
    dl ? h('span', { class: 'ds-dir-dl', 'data-role': 'ds-chapter-downloaded' }, '已下载') : null)
  }))
  el.append(list)
  const curChanged = s.paintedCurrent !== s.currentIndex
  s.paintedCurrent = s.currentIndex
  const needCenter = s.autoScroll || curChanged
  s.autoScroll = false
  const scrollTop = s.dirScrollTop || 0
  setTimeout(() => {
    if (!list.isConnected) return
    if (needCenter && s.currentIndex >= 0) {
      const cur = list.querySelector('.is-current')
      if (cur) {
        const lr = list.getBoundingClientRect()
        const cr = cur.getBoundingClientRect()
        list.scrollTop += (cr.top - lr.top) - (list.clientHeight / 2) + (cur.offsetHeight / 2)
        s.dirScrollTop = list.scrollTop
        return
      }
    }
    list.scrollTop = scrollTop
  }, 0)
}

export function paint(s) {
  if (!s) return
  fillRow(s)
  fillDir(s)
  updateHeroLabel(s)
}

export function sourceRowNode(s) {
  const el = h('div', { class: 'ds-row', 'data-role': 'ds-source-row', 'data-ds-key': s.key })
  s.rowEl = el
  fillRow(s)
  return el
}

export function sourceDirNode(s) {
  const el = h('div', { class: 'ds-dir-shell', 'data-role': 'ds-source-dir' })
  s.dirEl = el
  fillDir(s)
  return el
}

export function sourceStandaloneBlock(d, route, s) {
  return h('section', { class: 'dt-sec mg-block ds-standalone', 'data-block': 'source' },
    h('div', { class: 'dt-h2-row' }, h('h2', { class: 'dt-h2' }, '内容源')),
    sourceRowNode(s),
    sourceDirNode(s))
}

async function pickChapter(s, idx, downloaded) {
  if (!s.resolved || s.phase !== 'ready') return
  const src = s.resolved
  const prev = readWorkSource(s.workKey, src.sourceId, src.mediaId)
  const sameCurrent = prev.exists && prev.current === idx
  const entry = markSourceOpened(s.workKey, src.sourceId, src.mediaId, idx)
  s.currentIndex = entry.current
  s.openedSet = new Set(entry.opened)
  s.paintedCurrent = -99
  paint(s)
  syncProgress(s)
  closePanel(s)
  if (downloaded) {
    // 哪个来源的记录里有这一集的完成章节就去哪份离线播放 / 阅读
    const rec = filledRecords(s.detailState).find((w) => (w.chapters || []).some((c) => c.state === 'done' && Number(c.index) === idx))
    if (rec && rec.id) { go(offlineHref(s.d.mode, rec.id, idx)); return }
  }
  const act = s.d.mode === 'anime' ? 'watch' : 'read'
  const base = `#/${s.d.mode}/${act}/${s.d.provider}/${encodeURIComponent(s.d.id)}`
  go(sameCurrent ? base : `${base}/${idx}`)
}

// ---- 悬浮源列表 -----------------------------------------------------------------------------------------------

function togglePanel(s, btn) {
  if (s.panelOpen) { closePanel(s); return }
  openPanel(s, btn)
}

function openPanel(s, btn) {
  if (!s.resolved) return
  s.anchorEl = btn || s.anchorEl
  s.panelOpen = true
  s.panelMode = 'list'
  const token = ++s.panelToken
  const first = (s.installed || [])[0]
  s.panel = {
    token, hits: [], matching: true, done: 0, total: (s.installed || []).length, error: '',
    search: {
      sourceId: (s.installed || []).some((x) => x.id === s.resolved.sourceId) ? s.resolved.sourceId : (first ? first.id : ''),
      query: s.d.title || '', results: [], loading: false, searched: false, error: '', busy: false,
    },
  }
  if (!s.popEl) {
    s.popEl = h('div', { class: 'ds-pop', role: 'dialog', 'aria-label': '内容源列表', 'data-role': 'ds-source-pop' })
    document.body.append(s.popEl)
  }
  positionPop(s)
  paintPanel(s)
  runPanelMatch(s, token)
}

function closePanel(s) {
  s.panelOpen = false
  s.panelMode = 'list'
  s.panelToken = (s.panelToken || 0) + 1
  if (s.popEl) { s.popEl.remove(); s.popEl = null }
}

function positionPop(s) {
  if (!s.popEl || !s.anchorEl) return
  const r = s.anchorEl.getBoundingClientRect()
  const vw = window.innerWidth || 1200
  const vh = window.innerHeight || 800
  const width = Math.min(430, Math.max(280, vw - 16))
  const left = Math.max(8, Math.min(r.left, vw - width - 8))
  const top = Math.max(8, Math.min(r.bottom + 6, vh - 160))
  s.popEl.style.width = `${width}px`
  s.popEl.style.left = `${left}px`
  s.popEl.style.top = `${top}px`
  s.popEl.style.maxHeight = `${Math.max(180, Math.min(430, vh - top - 12))}px`
}

async function runPanelMatch(s, token) {
  try {
    await matchAllSources(s.d, {
      onProgress: ({ done, total }) => {
        if (!s.panelOpen || !s.panel || s.panel.token !== token) return
        s.panel.done = done
        s.panel.total = total
        if (s.panelMode === 'list') paintPanel(s)
      },
      onHit: (hit) => {
        if (!s.panelOpen || !s.panel || s.panel.token !== token) return
        if (s.resolved && hit.sourceId === s.resolved.sourceId) return
        if (s.panel.hits.some((x) => x.sourceId === hit.sourceId)) return
        s.panel.hits.push(hit)
        if (s.panelMode === 'list') paintPanel(s)
      },
    })
  } catch { /* 单源失败忽略 */ }
  if (!s.panelOpen || !s.panel || s.panel.token !== token) return
  s.panel.matching = false
  s.panel.done = s.panel.total || s.panel.done
  if (s.panelMode === 'list') paintPanel(s)
}

function currentSourceItem(s) {
  const r = s.resolved
  return h('button', {
    class: 'ds-pop-item is-current', type: 'button', 'data-current': '1',
    onclick: () => closePanel(s),
  },
  h('span', { class: 'ds-pop-item-name' }, r.sourceName),
  r.sourceLang ? h('span', { class: 'tk-badge' }, r.sourceLang) : null,
  r.sourceRuntime ? h('span', { class: 'tk-badge' }, r.sourceRuntime) : null,
  h('span', { class: 'ds-pop-item-count' }, `${s.chapters.length} ${chapterUnit(s.d.mode)}`),
  h('span', { class: 'tk-badge is-on' }, '当前'))
}

function hitItem(s, hit) {
  return h('button', {
    class: 'ds-pop-item', type: 'button', 'data-source-id': hit.sourceId,
    onclick: () => selectSource(s, {
      sourceId: hit.sourceId, sourceName: hit.sourceName, sourceLang: hit.lang, sourceRuntime: hit.runtime,
      mediaId: hit.item.url, detail: hit.detail, chapters: hit.chapters, matched: 'manual',
    }, true),
  },
  h('span', { class: 'ds-pop-item-name' }, hit.sourceName),
  hit.lang ? h('span', { class: 'tk-badge' }, hit.lang) : null,
  hit.runtime ? h('span', { class: 'tk-badge' }, hit.runtime) : null,
  h('span', { class: 'ds-pop-item-count' }, `${hit.count} ${chapterUnit(s.d.mode)}`))
}

function paintPanel(s) {
  const pop = s.popEl
  if (!pop) return
  pop.replaceChildren()
  if (s.panelMode === 'search') { paintSearchPanel(s, pop); positionPop(s); return }
  const p = s.panel || { hits: [], matching: false, done: 0, total: 0 }
  const sortLabel = srcSortMode() === 'rule' ? '匹配优先' : '偏好优先'
  const head = h('div', { class: 'ds-pop-head' },
    h('span', { class: 'ds-pop-title' }, `可用源${p.matching ? ` · 匹配中 ${p.done}/${p.total}` : ''}`),
    h('button', {
      class: 'ds-sort-btn', type: 'button', 'data-act': 'ds-sort-toggle', title: '点击切换排序规则（全局记住）',
      onclick: () => { setSrcSortMode(srcSortMode() === 'rule' ? 'pref' : 'rule'); paintPanel(s) },
    }, `排序：${sortLabel} ⇅`),
    h('button', { class: 'ds-pop-x', type: 'button', 'aria-label': '关闭', onclick: () => closePanel(s) }, icon('x', 14)))
  const body = h('div', { class: 'ds-pop-body' })
  if (s.resolved) body.append(currentSourceItem(s))
  if (p.matching) {
    body.append(h('div', { class: 'ds-pop-progress', 'data-role': 'ds-panel-progress' }, `正在匹配可用源… ${p.done} / ${p.total}`))
  }
  const hits = rankSourceHits((p.hits || []).filter((x) => !s.resolved || x.sourceId !== s.resolved.sourceId), srcTypeOf(s.d.mode))
  for (const hit of hits) body.append(hitItem(s, hit))
  if (!p.matching && !hits.length) body.append(h('div', { class: 'ds-pop-empty' }, '没有匹配到其他可用源'))
  const foot = h('div', { class: 'ds-pop-foot' },
    h('button', {
      class: 'btn btn-soft btn-sm ds-manual-btn', type: 'button', 'data-act': 'ds-manual-search',
      disabled: !(s.installed || []).length,
      onclick: () => {
        if (s.panel) s.panelMode = 'search'
        paintPanel(s)
        setTimeout(() => { const i = s.popEl && s.popEl.querySelector('[data-role="ds-search-query"]'); if (i) { try { i.focus() } catch { /* */ } } }, 0)
      },
    }, '手动搜索'))
  pop.append(head, body, foot)
  positionPop(s)
}

function paintSearchPanel(s, pop) {
  const q = s.panel.search
  const installed = s.installed || []
  const head = h('div', { class: 'ds-pop-head' },
    h('button', { class: 'ds-pop-back', type: 'button', 'data-act': 'ds-search-back', onclick: () => { if (s.panel) s.panelMode = 'list'; paintPanel(s) } }, '← 返回'),
    h('span', { class: 'ds-pop-title' }, '手动搜索'),
    h('button', { class: 'ds-pop-x', type: 'button', 'aria-label': '关闭', onclick: () => closePanel(s) }, icon('x', 14)))
  const sel = h('select', {
    class: 'select ds-search-src', 'data-role': 'ds-search-source', 'aria-label': '选择源', value: q.sourceId,
    onchange: (e) => { q.sourceId = e.target.value; q.results = []; q.searched = false; q.error = '' },
  }, ...installed.map((x) => h('option', { value: x.id, selected: x.id === q.sourceId ? true : null }, `${x.name || x.id}${x.lang ? ` · ${x.lang}` : ''}`)))
  const input = h('input', {
    class: 'input ds-search-input', type: 'text', 'data-role': 'ds-search-query', placeholder: '输入作品名搜索',
    value: q.query, oninput: (e) => { q.query = e.target.value },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); doManualSearch(s) } },
  })
  const btn = h('button', {
    class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'ds-search-go',
    disabled: q.loading || q.busy || !q.sourceId,
    onclick: () => doManualSearch(s),
  }, q.loading ? '搜索中…' : '搜索')
  const body = h('div', { class: 'ds-pop-body ds-search-body' },
    h('div', { class: 'ds-search-row' }, sel),
    h('div', { class: 'ds-search-row' }, input, btn),
    q.error ? h('div', { class: 'form-error' }, q.error) : null)
  const results = h('div', { class: 'ds-search-results' })
  if (q.loading) results.append(h('div', { class: 'ds-pop-progress' }, '正在搜索…'))
  else if (q.results.length) {
    for (const r of q.results.slice(0, 40)) {
      results.append(h('button', {
        class: 'ds-search-result', type: 'button', 'data-url': r.url, title: r.title, disabled: q.busy,
        onclick: () => pickSearchResult(s, r),
      },
      h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(r.title || '?').slice(0, 1)),
      r.cover ? h('img', { src: r.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null,
      h('span', { class: 'ds-search-result-title' }, r.title || '未命名')))
    }
  } else if (q.searched) results.append(h('div', { class: 'ds-pop-empty' }, '这个源里没有搜到结果，换个关键词试试'))
  else results.append(h('div', { class: 'ds-pop-hint' }, '选一个源并输入关键词搜索；点结果即切换并记住'))
  body.append(results)
  pop.append(head, body)
}

async function doManualSearch(s) {
  if (!s.panel || s.panelMode !== 'search') return
  const q = s.panel.search
  const src = (s.installed || []).find((x) => x.id === q.sourceId)
  if (!src) { q.error = '先选择一个源'; paintPanel(s); return }
  const query = String(q.query || '').trim()
  if (!query) { q.error = '请输入搜索关键词'; paintPanel(s); return }
  const token = s.panel.token
  q.loading = true; q.error = ''; q.results = []; q.searched = false
  paintPanel(s)
  try {
    const r = await api('ext:browse', { sourceId: src.id, kind: 'search', query })
    if (!s.panelOpen || !s.panel || s.panel.token !== token || s.panelMode !== 'search') return
    q.results = (r && r.list) || []
    q.searched = true
  } catch (e) {
    if (!s.panelOpen || !s.panel || s.panel.token !== token) return
    q.error = `搜索失败：${friendlyError(e)}`
  }
  q.loading = false
  if (s.panelOpen && s.panelMode === 'search') paintPanel(s)
}

async function pickSearchResult(s, r) {
  if (!s.panel || !s.panel.search || s.panel.search.busy) return
  const q = s.panel.search
  const src = (s.installed || []).find((x) => x.id === q.sourceId)
  if (!src) return
  q.busy = true; q.error = ''
  paintPanel(s)
  try {
    const detail = await extDetailOf(src.id, { mediaId: r.url }, r.title || s.d.title || '', r.cover || s.d.cover || '')
    if (!detail || !Array.isArray(detail.chapters) || !detail.chapters.length) throw new Error('这个条目没有章节')
    if (!s.panelOpen || !s.panel || s.panelMode !== 'search') return
    await selectSource(s, {
      sourceId: src.id, sourceName: src.name || src.id, sourceLang: src.lang || '', sourceRuntime: runtimeLabel(src),
      mediaId: r.url, detail, chapters: detail.chapters, matched: 'manual',
    }, true)
  } catch (e) {
    q.busy = false
    q.error = `读取条目失败：${friendlyError(e)}`
    if (s.panelOpen && s.panelMode === 'search') paintPanel(s)
  }
}

async function selectSource(s, cand, manual) {
  if (!s.resolved) return
  if (s.resolved.sourceId === String(cand.sourceId) && String(s.resolved.mediaId) === String(cand.mediaId)) {
    closePanel(s)
    return
  }
  try {
    await api('library:link', { localKey: linkKeyOf({ key: s.workKey }), mediaId: makeExtLink(cand.sourceId, cand.mediaId) })
  } catch { /* 保存失败不影响本次切换 */ }
  setWorkLastSource(s.workKey, cand.sourceId, cand.mediaId)
  if (manual) bumpSrcPref(srcTypeOf(s.d.mode), cand.sourceId)
  applyResolved(s, cand)
  s.phase = 'ready'
  closePanel(s)
  paint(s)
  syncProgress(s)
  toast(`已切换到「${s.resolved.sourceName}」`)
}

// 详情页下载按钮用：当前选中源对应的媒体信息（便于下载弹窗沿用当前源）
export function detailSourceContext(s) {
  if (!s || !s.resolved) return null
  return {
    sourceId: s.resolved.sourceId, sourceName: s.resolved.sourceName, mediaId: s.resolved.mediaId,
    chapters: s.chapters, currentIndex: s.currentIndex, opened: [...s.openedSet],
  }
}