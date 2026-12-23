// 统一离线下载弹窗（第九轮）：详情页 / 播放页 / 阅读页 / 库卡片右键长按菜单共用。
// 自动匹配或沿用保存的源（可换源）→ 选集（多选 + 范围快捷 + 起止下拉 + 范围表达式）→ 清晰度/线路（动画）→ 自动下载新集开关 → 入队。
import { h, api, toast, go } from './core.js'
import { icon } from './icons.js'
import {
  installedSources, chapterLabel, normalizeExtDetail, parseExtLink, makeExtLink, linkKeyOf,
  mediaOfDetail, preferredOf, setPreferred, srcTypeOf, srcPrefCounts, srcSortMode, readWorkSource, readWorkLast,
} from './sources.js'

export const unitWord = (mode) => (mode === 'anime' ? '集' : mode === 'manga' ? '话' : '章')
export const TYPE_NAME = { anime: '动画', manga: '漫画', novel: '小说' }
export function fmtBytes(n) {
  n = Number(n) || 0
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`
  return `${(n / 1073741824).toFixed(2)} GB`
}
export function offlineHref(mode, id, index) {
  const sec = mode === 'anime' ? 'watch' : 'read'
  const tail = index != null && Number.isFinite(Number(index)) ? `/${Number(index)}` : ''
  return `#/${mode}/${sec}/offline/${encodeURIComponent(id)}${tail}`
}
// 与后端 downloads.js 的 videoLabel / rankFromText 保持一致：源线路 / 清晰度的显示名与档位估算
export const videoLabelOf = (v) => String((v && (v.title || v.quality)) || '默认').trim() || '默认'
export function rankOfText(text) {
  const s = String(text || '')
  let height = 0
  let m = /(\d{3,4})\s*[pP]\b/.exec(s)
  if (m) height = Number(m[1])
  if (!height) {
    m = /\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/.exec(s)
    if (m) height = Math.min(Number(m[1]), Number(m[2]))
  }
  if (!height) {
    m = /(?:^|[^\d])(2160|1440|1080|720|540|480|360|240)(?:[^\d]|$)/.exec(s)
    if (m) height = Number(m[1])
  }
  if (!height) {
    m = /(\d+(?:\.\d+)?)\s*k\b/i.exec(s)
    if (m) height = Math.round(Number(m[1]) * 360)
  }
  let bw = 0
  m = /(\d{4,9})\s*kbps/i.exec(s)
  if (m) bw = Number(m[1])
  return height ? height * 1e6 + bw : bw
}
export function parseRangeExpr(raw, total) {
  const s = String(raw || '').trim()
  if (!s) throw new Error('请输入范围表达式，如 1-12,15,20-24')
  const tokens = s.split(/[,，\s]+/).filter(Boolean)
  const out = new Set()
  for (const tok of tokens) {
    const m = /^(\d+)(?:\s*[-~—–]\s*(\d+))?$/.exec(tok)
    if (!m) throw new Error(`无法识别「${tok}」，格式应为 1-12,15,20-24`)
    const a = Number(m[1])
    const b = m[2] != null ? Number(m[2]) : a
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b < 1) throw new Error('序号必须是正整数')
    if (b < a) throw new Error(`范围「${tok}」起点大于终点`)
    if (b > total) throw new Error(`范围「${tok}」超出总数（共 ${total} 项）`)
    for (let i = a; i <= b; i++) out.add(i - 1)
  }
  if (!out.size) throw new Error('没有解析出任何章节')
  return [...out].sort((a, b) => a - b)
}

let active = null
export function closeDownloadDialog() {
  if (active) active.close()
}

export function openDownloadDialog(opts = {}) {
  closeDownloadDialog()
  const mode = ['anime', 'manga', 'novel'].includes(opts.mode) ? opts.mode : 'anime'
  const unit = unitWord(mode)
  const workKey = String(opts.workKey || '')
  const workTitle = String(opts.title || '未命名')
  const cover = String(opts.cover || '')
  const media = opts.media || mediaOfDetail({
    id: opts.id || '', title: workTitle, titleAlt: opts.titleAlt || [], titleNative: opts.titleNative || '',
  })

  const state = {
    sourceId: opts.sourceId || '',
    sourceName: opts.sourceName || opts.sourceId || '',
    sourceMediaId: opts.sourceMediaId || '',
    chapters: Array.isArray(opts.chapters) ? opts.chapters.slice() : [],
    loading: !Array.isArray(opts.chapters) || !opts.sourceId,
    error: '',
    sourceOpen: false,
    sources: [],
    selected: new Set(),
    summary: null,
    workId: '',
    qualityOptions: [],
    quality: opts.currentQuality || '',
    qualityLoading: false,
    qualityError: '',
    startSel: 1,
    endSel: 1,
    expr: '',
    note: '',
    sourceError: '',
    exprError: '',
    starting: false,
    rangeStart: 1,
    rangeEnd: 1,
  }
  const initialPrefill = Array.isArray(opts.prefillIndices) ? opts.prefillIndices.map(Number).filter(Number.isFinite) : []
  if (initialPrefill.length && state.chapters.length) {
    for (const i of initialPrefill) if (i >= 0 && i < state.chapters.length) state.selected.add(i)
  }
  if (state.chapters.length) {
    state.startSel = 1
    state.endSel = state.chapters.length
  }

  let closed = false
  let refreshTimer = 0

  // ---- DOM 外壳 -----------------------------------------------------------------------------------------------------------
  const elSource = h('span', { class: 'dlg-source-name', 'data-role': 'dlg-source' }, state.sourceName || '未匹配到源')
  const elSourcePanel = h('div', { class: 'dlg-source-panel', 'data-role': 'dlg-source-panel', hidden: true })
  const elStatus = h('div', { class: 'dlg-status', 'data-role': 'dlg-status' })
  const elAutoBtn = h('button', { class: 'om-switch', type: 'button', 'data-role': 'dlg-auto-toggle', 'aria-pressed': 'false', onclick: () => toggleAuto() }, h('span'))
  const elSelSummary = h('span', { class: 'dlg-sel-count', 'data-role': 'dlg-selected-count' }, '已选 0 项')
  const elNote = h('div', { class: 'dlg-note', 'data-role': 'dlg-note' })
  const elExprInput = h('input', {
    class: 'input dlg-expr', type: 'text', placeholder: '范围表达式，如 1-12,15,20-24', 'data-role': 'dlg-expr', value: '',
    oninput: (e) => { state.expr = e.target.value; state.exprError = ''; state.sourceError = ''; paintNote() },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); applyExpr() } },
  })
  const elStartSel = h('select', { class: 'input dlg-range-sel', 'data-role': 'dlg-range-start', 'aria-label': '起始' })
  const elEndSel = h('select', { class: 'input dlg-range-sel', 'data-role': 'dlg-range-end', 'aria-label': '结束' })
  elStartSel.addEventListener('change', () => { state.rangeStart = Number(elStartSel.value) || 1 })
  elEndSel.addEventListener('change', () => { state.rangeEnd = Number(elEndSel.value) || 1 })
  const elChapterList = h('div', { class: 'dlg-chapters', 'data-role': 'dlg-chapters' })
  const elQualityBox = h('div', { class: 'dlg-quality', 'data-role': 'dlg-quality' })
  const elSubmit = h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'dlg-start', disabled: true, onclick: () => submit() }, icon('download', 15), h('span', { 'data-role': 'dlg-start-label' }, '开始下载'))
  const elCancel = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlg-cancel', onclick: () => close() }, '取消')
  const elClose = h('button', { class: 'btn btn-ghost btn-sm dlg-close', type: 'button', 'aria-label': '关闭', 'data-act': 'dlg-close', onclick: () => close() }, icon('x', 16))
  const elSourceBtn = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlg-change-source', onclick: () => openSourcePanel() }, icon('refresh', 14), h('span', null, '换源'))

  const card = h('div', { class: 'om-modal-card dlg-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': `下载 · ${workTitle}`, 'data-mode': mode, 'data-work-key': workKey },
    h('div', { class: 'om-modal-head dlg-head' },
      h('div', { class: 'dlg-title-wrap' },
        h('div', { class: 'om-modal-title dlg-title', title: workTitle }, `下载 · ${workTitle}`),
        h('div', { class: 'dlg-source-row' }, h('span', { class: 'dlg-source-label' }, '当前源：'), elSource, elSourceBtn)),
      elClose),
    h('div', { class: 'om-modal-body dlg-body' },
      elSourcePanel,
      h('div', { class: 'dlg-status-row' }, elStatus, h('div', { class: 'dlg-auto' },
        h('span', { class: 'dlg-auto-label' }, `自动下载新${unit}`), elAutoBtn)),
      h('div', { class: 'dlg-section dlg-range-box' },
        h('div', { class: 'dlg-range-quick' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlg-quick-current', onclick: () => quickSelect('current') }, '当前到最新'),
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlg-quick-undone', onclick: () => quickSelect('undone') }, '未下载全部'),
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlg-quick-watched', onclick: () => quickSelect('watched') }, '仅已看'),
          h('span', { class: 'dlg-range-gap' }),
          elStartSel,
          h('span', { class: 'dlg-range-dash' }, '至'),
          elEndSel,
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlg-range-apply', onclick: () => applyRangeSel() }, '应用起止')),
        h('div', { class: 'dlg-range-expr-row' },
          h('span', { class: 'dlg-range-expr-label' }, '范围表达式'),
          elExprInput,
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dlg-expr-apply', onclick: () => applyExpr() }, '应用')),
        h('div', { class: 'dlg-sel-bar' },
          h('span', { class: 'dlg-sel-hint' }, `集数为上表序号（共 ${state.chapters.length || '…'} ${unit}），已下载的不会重复入队`),
          elSelSummary)),
      elChapterList,
      elQualityBox,
      h('div', { class: 'dlg-foot' },
        elNote,
        h('div', { class: 'dlg-foot-actions' }, elCancel, elSubmit))))

  const root = h('div', { class: 'om-modal is-open dlg-modal', 'data-role': 'download-dialog' }, card)
  root.addEventListener('mousedown', (e) => { if (e.target === root) close() })
  document.body.append(root)

  function onKey(e) {
    if (closed) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (state.sourceOpen) { state.sourceOpen = false; renderSourcePanel() } else close()
    }
  }
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('om:dl', onDlEvent)

  function close() {
    if (closed) return
    closed = true
    clearTimeout(refreshTimer)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('om:dl', onDlEvent)
    root.remove()
    if (active && active.close === close) active = null
    if (typeof opts.onClose === 'function') { try { opts.onClose() } catch { /* 忽略 */ } }
  }
  active = { close }

  // ---- 状态刷新 -----------------------------------------------------------------------------------------------------------
  function doneSet() {
    const s = new Set()
    for (const c of (state.summary && state.summary.chapters) || []) if (c.state === 'done') s.add(Number(c.index))
    return s
  }
  function chapterInfo(index) {
    return ((state.summary && state.summary.chapters) || []).find((c) => Number(c.index) === Number(index)) || null
  }
  function onDlEvent(ev) {
    if (closed) return
    const e = ev.detail || {}
    if (e.type === 'progress' && state.workId && e.id !== state.workId) return
    if (e.type === 'batch-done' || e.type === 'moved') { refreshWork(); return }
    if (e.type === 'progress' || e.type === 'queued' || e.type === 'removed' || e.type === 'cleared' || e.type === 'auto') {
      clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => refreshWork(), 120)
    }
  }
  async function refreshWork() {
    if (closed) return
    if (!state.workId && (state.summary === null)) {
      // 首次刷新尝试取已有记录
    }
    try {
      // 第十二轮：同一部作品不同来源各有独立下载记录，弹窗按当前选中的源取对应记录
      const s = await api('dl:workGet', { workKey, sourceId: state.sourceId || '' })
      if (closed) return
      state.summary = s && s.chapters && s.chapters.length >= 0 && (s.total > 0 || s.autoDownload) ? s : null
      state.workId = state.summary ? state.summary.id : ''
    } catch { /* 忽略 */ }
    renderStatus()
    renderChapterList()
    paintFoot()
  }

  // ---- 源 -----------------------------------------------------------------------------------------------------------------
  async function findSourceName(id) {
    if (!id) return ''
    const list = await getSources()
    const hit = list.find((s) => s.id === id)
    return (hit && hit.name) || id
  }
  async function getSources() {
    if (state.sources.length) return state.sources
    try { state.sources = await installedSources(srcTypeOf(mode)) } catch { state.sources = [] }
    return state.sources
  }
  function setSource(id, name, mediaId) {
    state.sourceId = id || ''
    state.sourceName = name || id || ''
    state.sourceMediaId = mediaId || ''
    elSource.textContent = state.sourceName || '未匹配到源'
  }
  async function saveLink() {
    if (!state.sourceId || !state.sourceMediaId) return
    try { await api('library:link', { localKey: `src:${workKey}`, mediaId: makeExtLink(state.sourceId, state.sourceMediaId) }) } catch { /* 忽略 */ }
    setPreferred(srcTypeOf(mode), state.sourceId)
  }
  async function resolveInitialSource() {
    if (state.sourceId && state.chapters.length) {
      if (!state.sourceName) setSource(state.sourceId, await findSourceName(state.sourceId), state.sourceMediaId)
      state.loading = false
      afterSourceReady()
      return
    }
    state.loading = true
    state.error = ''
    renderAll()
    // 1) 沿用上次保存的源（本作品库关联或下载记录）
    let link = null
    try { link = parseExtLink(await api('library:linkGet', { localKey: `src:${workKey}` })) } catch { link = null }
    if (opts.sourceMediaId && opts.sourceId) {
      link = { sourceId: opts.sourceId, mediaId: opts.sourceMediaId }
    } else if (!link && state.summary && state.summary.sourceId && state.summary.sourceMediaId) {
      link = { sourceId: state.summary.sourceId, mediaId: state.summary.sourceMediaId }
    }
    if (link && link.sourceId && link.mediaId) {
      try {
        const ed = await api('ext:detail', { sourceId: link.sourceId, media: { title: workTitle, url: link.mediaId, cover } })
        const chapters = (normalizeExtDetail(ed).chapters) || []
        if (chapters.length) {
          setSource(link.sourceId, await findSourceName(link.sourceId), link.mediaId)
          state.chapters = chapters
          state.loading = false
          afterSourceReady()
          return
        }
      } catch { /* 保存的源失效，继续自动匹配 */ }
    }
    // 2) 现有规则自动匹配（中文优先 + 记住用过的源）
    try {
      const m = await api('ext:autoMatch', { media, mode, preferred: preferredOf(srcTypeOf(mode)) || undefined, prefCounts: srcPrefCounts(srcTypeOf(mode)), sortMode: srcSortMode() })
      if (!m || !m.best) throw new Error('没有找到匹配的源，可以点「换源」手动选择')
      const best = m.best
      const ed = await api('ext:detail', { sourceId: best.sourceId, media: { title: workTitle, url: best.item.url, cover } })
      const chapters = (normalizeExtDetail(ed).chapters) || []
      if (!chapters.length) throw new Error('这个源没有返回章节')
      setSource(best.sourceId, best.sourceName || await findSourceName(best.sourceId), best.item.url)
      state.chapters = chapters
      await saveLink()
      state.loading = false
      afterSourceReady()
    } catch (e) {
      state.loading = false
      state.error = `读取章节失败：${(e && e.message) || e}`
      renderAll()
    }
  }
  async function openSourcePanel() {
    state.sourceOpen = !state.sourceOpen
    if (state.sourceOpen) await getSources()
    renderSourcePanel()
  }
  async function pickSource(src) {
    if (!src || !src.id) return
    const prevSourceId = state.sourceId
    const prevSourceMediaId = state.sourceMediaId
    state.sourceOpen = false
    state.loading = true
    state.error = ''
    state.sourceError = ''
    renderSourcePanel()
    renderAll()
    try {
      let mediaId = ''
      let sourceName = src.name || src.id
      if (state.sourceId === src.id && state.sourceMediaId) {
        mediaId = state.sourceMediaId
      } else {
        const m = await api('ext:autoMatch', { media, mode, sourceIds: [src.id] })
        if (!m || !m.best) throw new Error(`「${sourceName}」里没有匹配到这部作品`)
        mediaId = m.best.item.url
        sourceName = m.best.sourceName || sourceName
      }
      const ed = await api('ext:detail', { sourceId: src.id, media: { title: workTitle, url: mediaId, cover } })
      const chapters = (normalizeExtDetail(ed).chapters) || []
      if (!chapters.length) throw new Error(`「${sourceName}」没有返回章节`)
      const changed = prevSourceId !== src.id || prevSourceMediaId !== mediaId
      if (changed) { state.summary = null; state.workId = '' }
      setSource(src.id, sourceName, mediaId)
      state.chapters = chapters
      state.selected = new Set()
      state.qualityOptions = []
      state.quality = ''
      state.rangeStart = 1
      state.rangeEnd = chapters.length
      state.startSel = 1
      state.endSel = chapters.length
      state.note = ''
      state.sourceError = ''
      await saveLink()
      state.loading = false
      afterSourceReady()
      toast(`已切换源：${sourceName}`)
    } catch (e) {
      state.loading = false
      state.sourceError = `换源失败：${(e && e.message) || e}`
      state.error = state.sourceError
      renderAll()
      toast(state.sourceError)
    }
  }
  function renderSourcePanel() {
    elSourcePanel.hidden = !state.sourceOpen
    if (!state.sourceOpen) { elSourcePanel.replaceChildren(); return }
    const list = state.sources || []
    elSourcePanel.replaceChildren(
      h('div', { class: 'dlg-source-panel-head' }, h('span', null, '选择源（将重新匹配这部作品并获取章节）'),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { state.sourceOpen = false; renderSourcePanel() } }, '收起')),
      list.length
        ? h('div', { class: 'dlg-source-list' }, ...list.map((s) => h('button', {
          class: 'dlg-source-item' + (s.id === state.sourceId ? ' is-active' : ''), type: 'button',
          'data-source-id': s.id, onclick: () => pickSource(s),
        }, h('span', { class: 'dlg-source-item-name' }, s.name || s.id), h('span', { class: 'dlg-source-item-lang' }, s.lang || ''))))
        : h('div', { class: 'dlg-note' }, '还没有安装可用源，请先到「设置 → 扩展与源」安装。'))
  }

  function resetChapterRange() {
    const n = state.chapters.length
    state.rangeStart = 1
    state.rangeEnd = Math.max(1, n)
    state.startSel = 1
    state.endSel = Math.max(1, n)
    for (const sel of [elStartSel, elEndSel]) {
      sel.replaceChildren(...state.chapters.map((_, i) => h('option', { value: String(i + 1) }, String(i + 1))))
      sel.disabled = !n
    }
    elStartSel.value = String(state.rangeStart)
    elEndSel.value = String(state.rangeEnd)
  }
  function afterSourceReady() {
    // 源变了 / 首次解析完源：重新按当前源取下载记录（已下载标记跟随源）
    refreshWork()
    resetChapterRange()
    state.qualityOptions = []
    state.qualityError = ''
    // 预选：只有播放/阅读页传了 prefillIndices；详情页 / 库卡片保持全不选
    const done = doneSet()
    if (initialPrefill.length) {
      state.selected = new Set(initialPrefill.filter((i) => i >= 0 && i < state.chapters.length && !done.has(i)))
    } else if (!opts.keepSelection) {
      state.selected = new Set()
    } else {
      for (const i of [...state.selected]) if (i >= state.chapters.length || done.has(i)) state.selected.delete(i)
    }
    renderAll()
    if (mode === 'anime') loadQuality()
  }

  // ---- 清晰度 / 线路 -------------------------------------------------------------------------------------------------------
  async function loadQuality() {
    if (mode !== 'anime' || !state.sourceId || !state.chapters.length) { renderQuality(); return }
    state.qualityLoading = true
    state.qualityError = ''
    renderQuality()
    try {
      const sel = [...state.selected].filter((i) => !doneSet().has(i)).sort((a, b) => a - b)
      const sampleIdx = sel.length ? sel[0] : 0
      const sample = state.chapters[sampleIdx]
      const videos = await api('ext:videos', { sourceId: state.sourceId, episode: sample })
      if (closed) return
      const labels = []
      for (const v of (Array.isArray(videos) ? videos : [])) {
        if (!v || !v.url) continue
        const label = videoLabelOf(v)
        if (labels.includes(label)) continue
        labels.push(label)
      }
      state.qualityOptions = labels
      if (!labels.length) {
        state.qualityError = '这个源没有返回可选清晰度，将使用源默认线路'
        state.quality = ''
      } else if (opts.currentQuality && labels.includes(opts.currentQuality)) {
        state.quality = opts.currentQuality
      } else {
        // 详情页 / 库卡片打开默认最高档（按清晰度文字估算，识别不了取第一个）
        let best = labels[0]
        let bestRank = -1
        for (const label of labels) {
          const r = rankOfText(label)
          if (r > bestRank) { bestRank = r; best = label }
        }
        state.quality = best
      }
    } catch (e) {
      if (closed) return
      state.qualityOptions = []
      state.quality = opts.currentQuality || ''
      state.qualityError = `读取清晰度失败（${(e && e.message) || e}），将使用源默认线路`
    }
    state.qualityLoading = false
    renderQuality()
    paintFoot()
  }
  function renderQuality() {
    if (mode !== 'anime') { elQualityBox.hidden = true; elQualityBox.replaceChildren(); return }
    elQualityBox.hidden = false
    const head = h('div', { class: 'dlg-quality-label' }, '清晰度 / 线路')
    let body
    if (state.qualityLoading) {
      body = h('span', { class: 'dlg-quality-note', 'data-role': 'dlg-quality-note' }, '正在读取可用清晰度…')
    } else if (state.qualityOptions.length) {
      const sel = h('select', { class: 'input dlg-quality-sel', 'data-role': 'dlg-quality-select', onchange: (e) => { state.quality = e.target.value } },
        ...state.qualityOptions.map((label) => h('option', { value: label, selected: label === state.quality || null }, label)))
      body = sel
    } else {
      body = h('span', { class: 'dlg-quality-note', 'data-role': 'dlg-quality-note' }, state.quality || (state.qualityError || '默认线路'))
    }
    elQualityBox.replaceChildren(head, body,
      h('span', { class: 'dlg-quality-hint' }, '整批任务统一用这里的偏好；源里缺这个档时会自动降到最接近的较低档，并在任务上标明实际清晰度'),
      state.qualityError && state.qualityOptions.length ? h('div', { class: 'dlg-note' }, state.qualityError) : null)
  }

  // ---- 渲染：状态 / 章节 / 底栏 --------------------------------------------------------------------------------------------
  function renderStatus() {
    const s = state.summary
    const autoOn = !!(s && s.autoDownload)
    elAutoBtn.setAttribute('aria-pressed', autoOn ? 'true' : 'false')
    elAutoBtn.classList.toggle('is-on', autoOn)
    elAutoBtn.disabled = state.loading || !state.sourceId || !state.chapters.length
    elAutoBtn.title = autoOn ? `关闭：不再自动下载新${unit}` : `开启：以后出现新${unit}时自动下载`
    if (!s || (!s.total && !s.autoDownload)) {
      elStatus.replaceChildren(h('span', { class: 'dlg-status-empty', 'data-role': 'dlg-work-progress' }, `还没有这部作品的下载任务${autoOn ? '（自动下载已开启）' : ''}`))
      return
    }
    const total = s.total || 0
    const pct = total ? Math.round((s.done / total) * 100) : 0
    elStatus.replaceChildren(
      h('div', { class: 'dlg-work-progress', 'data-role': 'dlg-work-progress' },
        h('span', { class: 'dlg-status-title' }, '当前任务'),
        h('span', { class: 'dlg-status-nums' }, `已完成 ${s.done}${total ? ` / ${total}` : ''} · 下载中 ${s.active} · 暂停 ${s.paused} · 失败 ${s.error}`),
        total ? h('span', { class: 'dlg-status-pct' }, `${pct}%`) : null),
      total ? h('div', { class: 'tr-bar dlg-status-bar' }, h('div', { class: 'tr-bar-fill', style: { width: `${pct}%` } })) : null)
  }
  function renderChapterRow(i) {
    const c = state.chapters[i] || {}
    const info = chapterInfo(i)
    const st = info ? info.state : ''
    const done = st === 'done'
    const checked = done || state.selected.has(i)
    const cb = h('input', {
      type: 'checkbox', class: 'dlg-ch-check', 'data-ch-index': String(i), checked: checked || null, disabled: done || null,
      onchange: (e) => {
        if (e.target.checked) state.selected.add(i)
        else state.selected.delete(i)
        state.sourceError = ''
        paintSelCount()
        paintFoot()
      },
    })
    let badge = null
    if (done) badge = h('span', { class: 'tk-badge is-on dlg-ch-badge', 'data-state': 'done' }, '已下载')
    else if (st === 'downloading') badge = h('span', { class: 'tk-badge dlg-ch-badge', 'data-state': 'downloading' }, `下载中 ${Math.round((info.progress || 0) * 100)}%`)
    else if (st === 'pending') badge = h('span', { class: 'tk-badge dlg-ch-badge', 'data-state': 'pending' }, info.attempt ? '重试中' : '等待中')
    else if (st === 'paused') badge = h('span', { class: 'tk-badge dlg-ch-badge', 'data-state': 'paused' }, '已暂停')
    else if (st === 'error') badge = h('span', { class: 'tk-badge dlg-ch-badge is-error', 'data-state': 'error', title: info.error || '' }, '失败')
    return h('label', { class: 'dlg-ch-row' + (done ? ' is-done' : ''), 'data-ch': String(i), 'data-state': st || '' },
      cb,
      h('span', { class: 'dlg-ch-no' }, String(i + 1).padStart(2, '0')),
      h('span', { class: 'dlg-ch-name', title: chapterLabel(c) }, chapterLabel(c)),
      badge)
  }
  function renderChapterList() {
    if (state.loading) {
      elChapterList.replaceChildren(h('div', { class: 'dlg-empty', 'data-role': 'dlg-chapters-empty' }, '正在读取章节列表…'))
      return
    }
    if (state.error && !state.chapters.length) {
      elChapterList.replaceChildren(h('div', { class: 'dlg-empty is-error', 'data-role': 'dlg-chapters-empty' }, icon('info', 20), h('div', null, state.error)))
      return
    }
    if (!state.chapters.length) {
      elChapterList.replaceChildren(h('div', { class: 'dlg-empty', 'data-role': 'dlg-chapters-empty' }, '没有可下载的章节'))
      return
    }
    const keepScroll = elChapterList.scrollTop
    const rows = state.chapters.map((_, i) => renderChapterRow(i))
    elChapterList.replaceChildren(...rows)
    elChapterList.scrollTop = keepScroll
  }
  function paintSelCount() {
    const done = doneSet()
    let n = 0
    for (const i of state.selected) if (i >= 0 && i < state.chapters.length && !done.has(i)) n++
    elSelSummary.textContent = `已选 ${n} 项`
    return n
  }
  function paintNote() {
    const sourceErr = state.chapters.length ? state.sourceError : ''
    const msg = state.exprError || state.note || sourceErr || ''
    elNote.textContent = msg
    elNote.classList.toggle('is-error', !!(state.exprError || (!state.note && sourceErr)))
  }
  function paintFoot() {
    const done = doneSet()
    const n = [...state.selected].filter((i) => i >= 0 && i < state.chapters.length && !done.has(i)).length
    elSubmit.disabled = state.starting || state.loading || !n || !state.sourceId
    paintSelCount()
    paintNote()
  }
  function renderAll() {
    renderSourcePanel()
    renderStatus()
    renderChapterList()
    renderQuality()
    paintFoot()
  }

  // ---- 选区操作 -----------------------------------------------------------------------------------------------------------
  function selectOnly(indices) {
    const done = doneSet()
    state.selected = new Set(indices.filter((i) => i >= 0 && i < state.chapters.length && !done.has(i)))
    state.note = ''
    state.sourceError = ''
    state.exprError = ''
    renderChapterList()
    paintFoot()
  }
  function quickSelect(kind) {
    const n = state.chapters.length
    if (!n) return
    if (kind === 'current') {
      const start = opts.currentIndex != null && Number.isFinite(Number(opts.currentIndex))
        ? Math.max(0, Math.min(n - 1, Number(opts.currentIndex))) : 0
      selectOnly(Array.from({ length: n - start }, (_, k) => start + k))
      state.note = `已勾选第 ${start + 1} 到第 ${n} ${unit}`
    } else if (kind === 'undone') {
      const done = doneSet()
      selectOnly(Array.from({ length: n }, (_, i) => i).filter((i) => !done.has(i)))
      state.note = `已勾选未下载的 ${state.selected.size} ${unit}`
    } else if (kind === 'watched') {
      // 第十轮：优先按「当前源实际打开过的章节集合」勾选；老数据回退到连续进度
      const last = workKey ? readWorkLast(workKey) : null
      const ent = last ? readWorkSource(workKey, last.sourceId, last.mediaId) : null
      let picked = null
      if (ent && ent.exists && ent.opened.length) picked = ent.opened.filter((i) => i >= 0 && i < n)
      else if (ent && ent.exists && !ent.opened.length) picked = []
      if (picked) {
        if (!picked.length) { selectOnly([]); state.note = `当前源还没有打开过的章节，无法使用「仅已看」`; paintFoot(); return }
        selectOnly(picked)
        state.note = `已勾选当前源实际打开过的 ${state.selected.size} ${unit}`
      } else {
        const watched = Math.max(0, Math.floor(Number(opts.progress) || 0))
        if (!watched) { selectOnly([]); state.note = `还没有看过记录，无法使用「仅已看」（当前进度 0 ${unit}）`; paintFoot(); return }
        selectOnly(Array.from({ length: Math.min(n, watched) }, (_, i) => i))
        state.note = `已勾选已看的第 1 到第 ${Math.min(n, watched)} ${unit}`
      }
    }
    paintFoot()
  }
  function applyRangeSel() {
    const n = state.chapters.length
    if (!n) return
    state.sourceError = ''
    let a = Math.max(1, Math.min(n, Number(elStartSel.value) || 1))
    let b = Math.max(1, Math.min(n, Number(elEndSel.value) || n))
    if (b < a) [a, b] = [b, a]
    state.rangeStart = a
    state.rangeEnd = b
    selectOnly(Array.from({ length: b - a + 1 }, (_, k) => a - 1 + k))
    state.note = `已按起止应用：第 ${a} 至第 ${b} ${unit}`
    paintFoot()
  }
  function applyExpr() {
    const n = state.chapters.length
    if (!n) return
    state.expr = elExprInput.value
    state.sourceError = ''
    try {
      const picked = parseRangeExpr(state.expr, n)
      state.exprError = ''
      selectOnly(picked)
      state.note = `已按表达式勾选 ${state.selected.size} ${unit}`
    } catch (e) {
      state.exprError = `范围表达式错误：${(e && e.message) || e}`
    }
    paintFoot()
  }

  // ---- 自动下载 / 提交 -----------------------------------------------------------------------------------------------------
  async function toggleAuto() {
    if (!state.sourceId || !state.chapters.length) { toast('先选好源并读取章节'); return }
    const next = !(state.summary && state.summary.autoDownload)
    try {
      const s = await api('dl:autoSet', {
        workKey, mode, title: workTitle, cover,
        sourceId: state.sourceId, sourceName: state.sourceName, sourceMediaId: state.sourceMediaId,
        enabled: next, knownCount: state.chapters.length,
      })
      state.summary = s
      state.workId = s && s.id ? s.id : state.workId
      renderStatus()
      toast(next ? `已开启：以后出现新${unit}自动下载（沿用上次手动选的清晰度）` : `已关闭自动下载新${unit}`)
    } catch (e) {
      toast(`设置失败：${(e && e.message) || e}`)
    }
  }
  async function submit() {
    if (state.starting) return
    const done = doneSet()
    const picked = [...state.selected].filter((i) => i >= 0 && i < state.chapters.length && !done.has(i)).sort((a, b) => a - b)
    if (!picked.length) { state.exprError = ''; state.note = `请至少勾选一个未下载的${unit}`; paintFoot(); return }
    state.starting = true
    state.note = '正在加入下载队列…'
    elSubmit.disabled = true
    renderAll()
    try {
      const chapters = picked.map((i) => ({ index: i, name: chapterLabel(state.chapters[i]), chapter: state.chapters[i] }))
      const res = await api('dl:start', {
        mode, workKey, title: workTitle, cover,
        sourceId: state.sourceId, sourceName: state.sourceName, sourceMediaId: state.sourceMediaId,
        chapters, qualityPref: mode === 'anime' ? (state.quality || '') : '',
      })
      if (res && res.id) state.workId = res.id
      toast(`已加入下载队列：${picked.length} ${unit}`)
      close()
    } catch (e) {
      state.starting = false
      state.note = `开始下载失败：${(e && e.message) || e}`
      renderAll()
    }
  }

  // 初始：拉一次已有任务状态 + 解析源
  ;(async () => {
    await refreshWork()
    await resolveInitialSource()
  })()

  return { close }
}