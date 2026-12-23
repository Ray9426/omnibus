// 在线观看页（阶段 4）：自动匹配源（中文优先 + 记住用过的）→ 选集 → 播放器（线路 / 清晰度 / 倍速 / 字幕 / 跳片头尾 / 弹幕三来源）→ 进度与断点自动记。
// 这个页面自己管理 DOM（不随 requestRender 重建），保证 <video> 不被打断；离开路由时由 app.js 调 disposeWatch()。
import { h, S, api, toast, go, returnToRoute } from '../core.js'
import { icon } from '../icons.js'
import { D, loadShelf, friendlyError } from '../data.js'
import { C, modeLabel } from '../catalog.js'
import {
  resolveSource, ensureLibraryItem, chapterLabel, installedSources, pinSource, linkKeyOf,
  preferredOf, srcTypeOf, danmakuSettings, LS, runtimeLabel, mediaOfDetail,
  readWorkSource, hasWorkSourceState, markSourceOpened, saveSourceResume, syncLibraryProgress,
} from '../sources.js'
import { DanmakuLayer } from '../danmaku.js'
import { attachStream, fmtTime, parseSubtitle, activeCue } from '../player.js'
import { openDownloadDialog, offlineHref, videoLabelOf } from '../download-dialog.js'

const WATCH = new Map()
const SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0]
const WORK_PREFS_KEY = 'om.player.works'
function workKeyOf(st) { return (st.item && st.item.key) || `${st.route.section}:${st.route.provider}:${st.route.id}` }
function readWorkPrefsMap() { try { const m = JSON.parse(localStorage.getItem(WORK_PREFS_KEY) || '{}'); return m && typeof m === 'object' ? m : {} } catch { return {} } }
function getWorkPrefs(st) { const m = readWorkPrefsMap(); return m[workKeyOf(st)] || {} }
function setWorkPrefs(st, patch) {
  const m = readWorkPrefsMap(); const k = workKeyOf(st)
  m[k] = { ...(m[k] || {}), ...patch }
  if (m[k].skipIntro === null) delete m[k].skipIntro
  if (m[k].endSkip === null) delete m[k].endSkip
  try { localStorage.setItem(WORK_PREFS_KEY, JSON.stringify(m)) } catch { /* 忽略 */ }
  st.workPrefs = m[k]
  return m[k]
}
function skipCfg(st) {
  const p = st.workPrefs || {}
  return {
    skip: p.skipIntro != null ? Number(p.skipIntro) : (Number(S.settings?.player?.skipSeconds) || 0),
    endSkip: p.endSkip != null ? Number(p.endSkip) : (Number(S.settings?.player?.endSkip) || 0),
  }
}
function persistWorkVolume() {
  try {
    const v = readWorkPrefsMap(); const k = '__vol'; const cur = v[k] || {}
    v[k] = { ...cur, volume: 1 }
    localStorage.setItem(WORK_PREFS_KEY, JSON.stringify(v))
  } catch { /* 忽略 */ }
}

const routeKeyOf = (r) => `${r.section}|${r.provider}|${r.id}|${r.ep != null ? r.ep : ''}`
const epUnit = (section) => (section === 'anime' ? '集' : '话')

async function loadWorkDetail(route) {
  if (route.provider === 'local') return api('local:detail', { section: route.section, id: route.id })
  if (route.provider === 'offline') return api('dl:detail', { id: route.id })
  const ck = `${route.section}|${route.provider}|${route.id}`
  const cached = C.detail[ck]
  if (cached && cached.data) return cached.data
  const data = await api('catalog:detail', { provider: route.provider, mode: route.section, id: route.id })
  C.detail[ck] = { loading: false, data, error: '' }
  return data
}

function settingDanmakuDefaults() {
  const d = danmakuSettings()
  return { show: d.show, opacity: d.opacity, size: d.size, speed: d.speed, area: d.area }
}

// ---- 构建 DOM -------------------------------------------------------------------------------------------------------------
function build(st) {
  const { route } = st
  const localish = route.provider === 'local' || route.provider === 'offline'
  const detailHref = localish ? `#/${route.section}/home` : `#/${route.section}/work/${route.provider}/${encodeURIComponent(route.id)}`

  // 顶栏
  st.elTitle = h('div', { class: 'pl-top-title' }, '正在加载…')
  st.elBadge = h('span', { class: 'tk-badge' }, '未匹配')
  st.elProgressBadge = h('span', { class: 'tk-badge' }, '')
  const backBtn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'back', onclick: () => returnToRoute(detailHref) }, h('span', null, localish ? '← 返回库' : '← 返回详情'))
  const srcBtn = localish ? null : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'switch-source', onclick: () => openSrcPanel(st) }, icon('refresh', 15), h('span', null, '换源'))
  st.btnDl = localish ? null : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'download', title: '打开下载弹窗（选集 / 清晰度）', onclick: () => downloadCurrent(st) }, icon('download', 15), h('span', null, '下载'))
  st.elTopSource = h('span', { class: 'pl-top-src', 'data-role': 'source-name' }, '')
  const queueBtn = h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'queue', onclick: () => toggleQueue(st) }, icon('list', 15), h('span', null, '队列'))
  const top = h('div', { class: 'pl-top' },
    backBtn,
    h('div', { class: 'pl-top-info' }, st.elTitle, h('div', { class: 'pl-top-sub' }, st.elBadge, st.elProgressBadge, st.elTopSource)),
    h('div', { class: 'pl-top-actions' }, queueBtn, st.btnDl, srcBtn))

  // 播放区
  st.video = h('video', { class: 'pl-video', playsinline: true, preload: 'metadata' })
  st.subEl = h('div', { class: 'pl-sub' })
  st.skipIntroBtn = h('button', { class: 'pl-skip pl-skip-intro', type: 'button', 'data-act': 'skip-intro', onclick: () => skipIntro(st) }, '跳过片头')
  st.skipEndBtn = h('button', { class: 'pl-skip pl-skip-end', type: 'button', 'data-act': 'skip-end', onclick: () => skipEnding(st) }, h('span', null, '跳过片尾 · 下一集'), icon('next', 15))
  st.center = h('div', { class: 'pl-center', 'data-state': 'loading' })
  st.menuEl = h('div', { class: 'pl-menu', 'aria-hidden': 'true' })
  st.controls = buildControls(st)
  st.dmPanel = buildDmPanel(st)
  st.stage = h('div', { class: 'pl-stage', 'data-role': 'stage' },
    st.video, st.subEl, st.center, st.skipIntroBtn, st.skipEndBtn, st.menuEl, st.dmPanel, st.controls)
  st.layer = new DanmakuLayer(st.stage)
  st.layer.setVideo(st.video)
  st.layer.setOptions(st.dmPrefs)
  st.layer.setItems([])
  st.layer.start()

  st.titleEl = h('div', { class: 'pl-ep-title' }, '')
  st.metaLine = h('div', { class: 'pl-ep-meta' }, '')
  st.stageWrap = h('div', { class: 'pl-stage-wrap' }, st.stage, h('div', { class: 'pl-under' }, st.titleEl, st.metaLine))

  // 右侧剧集列表
  st.epCount = h('span', { class: 'pl-side-count' }, '')
  st.epList = h('div', { class: 'pl-eps-list', 'data-role': 'episodes' })
  st.side = h('aside', { class: 'pl-side' },
    h('div', { class: 'pl-side-head' }, h('span', null, epUnit(route.section) + '列表'), st.epCount),
    st.epList)

  st.body = h('div', { class: 'pl-layout' }, st.stageWrap, st.side)
  st.root = h('div', { class: 'page watch-page', 'data-view': 'watch', 'data-state': 'loading', 'data-section': route.section, 'data-id': route.id }, top, st.body)

  // 换源弹窗挂在根节点下（fixed 定位）
  st.srcModal = h('div', { class: 'om-modal', 'data-role': 'src-modal' })
  st.queueModal = h('div', { class: 'om-modal', 'data-role': 'queue-modal' })
  st.root.appendChild(st.srcModal)
  st.root.appendChild(st.queueModal)

  bindVideoEvents(st)
  bindKeys(st)
  setCenter(st, 'loading', '正在加载作品信息…')
}

function buildControls(st) {
  st.btnPlay = h('button', { class: 'pl-btn pl-btn-main', type: 'button', 'data-act': 'play', title: '播放 / 暂停（空格）', onclick: () => togglePlay(st) }, icon('play', 20))
  st.timeEl = h('span', { class: 'pl-time' }, '00:00 / 00:00')

  st.seek = h('input', { class: 'pl-seek', type: 'range', min: '0', max: '1000', step: '1', value: '0', 'aria-label': '播放进度' })
  st.seek.addEventListener('pointerdown', () => { st.seeking = true })
  st.seek.addEventListener('input', () => {
    const v = st.video
    if (!st.ready || !Number.isFinite(v.duration) || v.duration <= 0) return
    v.currentTime = (Number(st.seek.value) / 1000) * v.duration
    st.timeEl.textContent = `${fmtTime(v.currentTime)} / ${fmtTime(v.duration)}`
  })
  const doneSeek = () => { st.seeking = false }
  st.seek.addEventListener('change', doneSeek)
  st.seek.addEventListener('pointerup', doneSeek)

  st.btnSpeed = h('button', { class: 'pl-btn pl-btn-text', type: 'button', 'data-act': 'speed', title: '倍速', onclick: () => openMenu(st, 'speed') }, '1.0x')
  st.btnQuality = h('button', { class: 'pl-btn pl-btn-text', type: 'button', 'data-act': 'quality', title: '线路 / 清晰度', onclick: () => openMenu(st, 'quality') }, '线路')
  st.btnSub = h('button', { class: 'pl-btn pl-btn-text', type: 'button', 'data-act': 'subtitle', title: '字幕', onclick: () => openMenu(st, 'sub') }, '字幕')
  st.btnDm = h('button', { class: 'pl-btn', type: 'button', 'data-act': 'danmaku-panel', title: '弹幕', onclick: () => toggleDmPanel(st) }, icon('danmaku', 19))
  st.btnVol = h('button', { class: 'pl-btn', type: 'button', 'data-act': 'mute', title: '静音（M）', onclick: () => toggleMute(st) }, icon('volume', 19))
  st.volRange = h('input', { class: 'pl-vol', type: 'range', min: '0', max: '100', step: '1', value: '100', 'aria-label': '音量' })
  st.volRange.addEventListener('input', () => {
    const val = Math.max(0, Math.min(100, Number(st.volRange.value))) / 100
    st.video.volume = val
    st.video.muted = val === 0
    st.volRange.style.setProperty('--p', `${Math.round(val * 100)}%`)
    updateVolIcon(st)
    LS.set('om.player.vol', String(val))
  })
  st.btnFs = h('button', { class: 'pl-btn', type: 'button', 'data-act': 'fullscreen', title: '全屏（F）', onclick: () => toggleFullscreen(st) }, icon('fullscreen', 19))

  return h('div', { class: 'pl-controls' },
    h('div', { class: 'pl-progress-row' }, st.seek),
    h('div', { class: 'pl-buttons-row' },
      st.btnPlay, st.timeEl,
      h('div', { class: 'pl-spacer' }),
      st.btnSpeed, st.btnQuality, st.btnSub, st.btnDm, st.btnVol, st.volRange, st.btnFs))
}

function buildDmPanel(st) {
  const closeBtn = h('button', { class: 'pl-btn', type: 'button', 'aria-label': '关闭弹幕面板', onclick: () => toggleDmPanel(st, false) }, icon('x', 16))
  st.dmSw = h('button', { class: 'om-switch', type: 'button', 'data-act': 'dm-show', 'aria-pressed': 'true', onclick: () => toggleDmShow(st) }, h('span'))
  st.dmStatus = h('span', { class: 'pl-dm-status', 'data-role': 'dm-status' }, '还没有加载弹幕')
  st.dmMsgEl = h('div', { class: 'pl-dm-msg', 'data-role': 'dm-msg' })
  st.dmSrcBtns = {}
  const srcRow = h('div', { class: 'pl-dm-sources' },
    ...[
      ['site', '源站自带', '扩展提供的弹幕轨'],
      ['dandan', '弹弹play', '在线匹配弹幕库'],
      ['local', '本地文件', 'B 站 XML / JSON'],
    ].map(([id, label, desc]) => {
      const b = h('button', {
        class: 'pl-dm-src', type: 'button', 'data-dm-src': id, title: desc,
        onclick: () => pickDmSource(st, id),
      }, h('span', { class: 'pl-dm-src-name' }, label), h('span', { class: 'pl-dm-src-desc' }, desc))
      st.dmSrcBtns[id] = b
      return b
    }))
  st.fileInput = h('input', { class: 'pl-file', type: 'file', accept: '.xml,.json,application/xml,application/json', tabindex: '-1', 'aria-hidden': 'true' })
  st.fileInput.addEventListener('change', () => onLocalDanmakuPicked(st))

  // 弹弹play 子面板
  st.ddTitle = h('input', { class: 'input', type: 'text', placeholder: '番剧名（如：葬送的芙莉莲）', 'data-role': 'dd-title' })
  st.ddEp = h('input', { class: 'input pl-dd-ep', type: 'text', placeholder: '集数', 'data-role': 'dd-ep' })
  st.ddSearchBtn = h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'dd-search', onclick: () => searchDandan(st) }, '搜索弹幕')
  st.ddNote = h('div', { class: 'pl-dd-note', 'data-role': 'dd-note' })
  st.ddResults = h('div', { class: 'pl-dd-results', 'data-role': 'dd-results' })
  st.ddBox = h('div', { class: 'pl-dd' },
    h('div', { class: 'pl-dd-row' }, st.ddTitle, st.ddEp, st.ddSearchBtn),
    st.ddNote, st.ddResults)

  // 滑杆：透明度 / 字号 / 速度 / 区域
  const sliders = []
  const mkSlider = (key, label, min, max, step) => {
    const val = h('span', { class: 'pl-slider-val' }, String(st.dmPrefs[key]))
    const input = h('input', { class: 'pl-range', type: 'range', min: String(min), max: String(max), step: String(step), value: String(st.dmPrefs[key]), 'data-dm-opt': key, 'aria-label': label })
    const paint = () => {
      const p = ((Number(input.value) - min) / (max - min)) * 100
      input.style.setProperty('--p', `${p}%`)
    }
    input.addEventListener('input', () => {
      st.dmPrefs[key] = Number(input.value)
      val.textContent = String(input.value)
      paint()
      st.layer.setOptions(st.dmPrefs)
    })
    input.addEventListener('change', () => saveDmPrefs(st))
    paint()
    sliders.push(h('div', { class: 'pl-slider-row' }, h('span', { class: 'pl-slider-label' }, label), input, val))
  }
  mkSlider('opacity', '透明度', 0.2, 1, 0.05)
  mkSlider('size', '字号', 16, 40, 1)
  mkSlider('speed', '速度', 0.5, 2, 0.25)
  mkSlider('area', '显示区域', 0.25, 1, 0.05)

  return h('div', { class: 'pl-dm-panel', 'data-role': 'dm-panel' },
    h('div', { class: 'pl-dm-head' }, h('span', null, '弹幕'), closeBtn),
    h('div', { class: 'pl-dm-row' }, h('span', null, '显示弹幕'), st.dmSw),
    h('div', { class: 'pl-dm-row pl-dm-row-status' }, h('span', null, '当前弹幕'), st.dmStatus),
    srcRow,
    st.dmMsgEl,
    st.ddBox,
    h('div', { class: 'pl-dm-sliders' }, ...sliders),
    st.fileInput)
}

// 中央浮层：loading / play / error / next / ended / retry
function setCenter(st, mode, text) {
  const c = st.center
  c.dataset.state = mode
  c.replaceChildren()
  if (mode === 'hidden') return
  if (mode === 'loading') {
    c.append(h('div', { class: 'pl-spin', 'aria-hidden': 'true' }), h('div', { class: 'pl-center-text' }, text || '加载中…'))
  } else if (mode === 'play') {
    c.append(h('button', { class: 'pl-bigplay', type: 'button', 'data-act': 'big-play', onclick: () => { st.video.play().catch(() => {}) } }, icon('play', 30)))
  } else if (mode === 'error') {
    c.append(h('div', { class: 'pl-error' },
      icon('info', 24),
      h('div', { class: 'pl-error-title' }, st.errTitle || '播放失败'),
      h('div', { class: 'pl-error-sub' }, text || '请稍后重试'),
      h('div', { class: 'pl-error-actions' },
        st.errCode === 'NO_SOURCES'
          ? h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'go-settings', onclick: () => go('#/settings') }, '去设置添加源 →')
          : null,
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'retry', onclick: () => startWatch(st, true) }, '重试'),
        st.route.provider === 'local' || st.route.provider === 'offline' ? null : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'open-src', onclick: () => openSrcPanel(st) }, '换源'))))
  } else if (mode === 'next') {
    c.append(h('div', { class: 'pl-center-text pl-next-hint' }, text || '即将播放下一集…'))
  } else if (mode === 'ended') {
    c.append(h('div', { class: 'pl-error' },
      icon('check', 26),
      h('div', { class: 'pl-error-title' }, st.route.section === 'anime' ? '已经是最后一集了' : '已经是最后一话了'),
      h('div', { class: 'pl-error-sub' }, `本作共 ${st.chapters.length} ${epUnit(st.route.section)}，进度与断点都已保存。`),
      h('div', { class: 'pl-error-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => playEpisode(st, st.chapters.length - 1, { startPos: 0 }) }, '重看最后一集'),
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', onclick: () => returnToRoute(`#/${st.route.section}/work/${st.route.provider}/${encodeURIComponent(st.route.id)}`) }, '返回详情'))))
  }
}

// ---- 视频事件与循环 -----------------------------------------------------------------------------------------------------
function bindVideoEvents(st) {
  const v = st.video
  v.addEventListener('play', () => {
    st.btnPlay.replaceChildren(icon('pause', 20))
    if (!st.errorShown) setCenter(st, 'hidden')
  })
  v.addEventListener('pause', () => {
    st.btnPlay.replaceChildren(icon('play', 20))
    if (st.ready && !v.ended && !st.finished) setCenter(st, 'play')
    saveResume(st, true)
  })
  v.addEventListener('waiting', () => { if (st.ready && !st.finished) st.root.dataset.buffering = '1' })
  v.addEventListener('playing', () => { delete st.root.dataset.buffering })
  v.addEventListener('loadedmetadata', () => onVideoMeta(st))
  v.addEventListener('durationchange', () => { if (st.ready) st.timeEl.textContent = `${fmtTime(v.currentTime)} / ${fmtTime(v.duration)}` })
  v.addEventListener('ended', () => finishEpisode(st))
  v.addEventListener('error', () => { if (!st.hlsObj) failEpisode(st, '视频加载失败，可能是源站地址失效或网络不通') })
  v.addEventListener('click', () => { closeMenu(st); togglePlay(st) })
  v.addEventListener('dblclick', () => toggleFullscreen(st))
  const tick = () => {
    if (st.destroyed) return
    if (st.ready && !st.finished) updateTickUI(st)
    st.raf = requestAnimationFrame(tick)
  }
  st.raf = requestAnimationFrame(tick)
}

function blurInside(rootEl) {
  const ae = document.activeElement
  if (ae && rootEl && rootEl.contains(ae) && typeof ae.blur === 'function') { try { ae.blur() } catch { /* 忽略 */ } }
}

function bindKeys(st) {
  st.onKey = (e) => {
    if (st.destroyed) return
    const tag = (e.target && e.target.tagName) || ''
    if (e.key === 'Escape') {
      // 浮层优先：全屏先交浏览器退出；换源弹窗 / 弹幕面板 / 播放菜单依次关闭；输入框聚焦时不触发返回
      if (document.fullscreenElement) return
      if (st.srcModal && st.srcModal.classList.contains('is-open')) { e.preventDefault(); closeSrcPanel(st); blurInside(st.srcModal); return }
      if (st.dmPanel && st.dmPanel.classList.contains('is-open')) { e.preventDefault(); toggleDmPanel(st, false); blurInside(st.dmPanel); return }
      if (st.menuEl && st.menuEl.classList.contains('is-open')) { e.preventDefault(); closeMenu(st); blurInside(st.menuEl); return }
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable)) return
      const back = st.root && st.root.querySelector('[data-act="back"]')
      if (back) { e.preventDefault(); back.click() }
      return
    }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return
    if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); togglePlay(st) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(st, -5) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(st, 5) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); nudgeVol(st, 0.1) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); nudgeVol(st, -0.1) }
    else if (e.key.toLowerCase() === 'f') toggleFullscreen(st)
    else if (e.key.toLowerCase() === 'm') toggleMute(st)
  }
  window.addEventListener('keydown', st.onKey)
  st.onFsChange = () => {
    if (st.destroyed) return
    st.btnFs.replaceChildren(icon(document.fullscreenElement === st.stage ? 'shrink' : 'fullscreen', 19))
  }
  document.addEventListener('fullscreenchange', st.onFsChange)
}

function updateTickUI(st) {
  const v = st.video
  const cur = v.currentTime || 0
  const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0
  if (dur > 0) {
    if (!st.seeking) {
      const pct = Math.max(0, Math.min(1, cur / dur))
      st.seek.value = String(Math.round(pct * 1000))
      st.seek.style.setProperty('--p', `${(pct * 100).toFixed(2)}%`)
    }
    st.timeEl.textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`
  }
  // 字幕
  const cue = st.subIdx >= 0 ? activeCue(st.subCues, cur) : ''
  if (cue !== st.lastCue) { st.lastCue = cue; st.subEl.textContent = cue; st.subEl.classList.toggle('is-on', !!cue) }
  // 跳过片头 / 片尾
  const { skip, endSkip } = skipCfg(st)
  st.skipIntroBtn.classList.toggle('is-show', skip > 0 && cur > 0.4 && cur < skip - 1 && dur > skip + 10)
  st.skipEndBtn.classList.toggle('is-show', endSkip > 0 && dur > 60 && cur > dur - endSkip && cur < dur - 1 && !st.epDone)
  saveResume(st, false)
}

function onVideoMeta(st) {
  const v = st.video
  st.ready = true
  st.finished = false
  st.errorShown = false
  if (st.pendingSeek && st.pendingSeek > 3 && Number.isFinite(v.duration) && st.pendingSeek < v.duration - 1) {
    const pos = st.pendingSeek
    try { v.currentTime = pos } catch { /* 忽略 */ }
    toast(`已从上次 ${fmtTime(pos)} 继续播放`)
  }
  st.pendingSeek = 0
  setCenter(st, 'hidden')
  st.timeEl.textContent = `${fmtTime(v.currentTime)} / ${fmtTime(v.duration)}`
  v.play().catch(() => { if (!st.destroyed && v.paused) setCenter(st, 'play') })
}

function failEpisode(st, msg) {
  st.errorShown = true
  st.errTitle = '播放失败'
  st.errCode = ''
  setCenter(st, 'error', msg)
}

// ---- 播放控制 ----------------------------------------------------------------------------------------------------------
function togglePlay(st) {
  if (!st.ready) return
  if (st.video.paused) st.video.play().catch(() => {})
  else st.video.pause()
}
function seekBy(st, delta) {
  const v = st.video
  if (!st.ready || !Number.isFinite(v.duration)) return
  v.currentTime = Math.max(0, Math.min(v.duration - 0.2, (v.currentTime || 0) + delta))
}
function nudgeVol(st, delta) {
  const v = st.video
  v.muted = false
  v.volume = Math.max(0, Math.min(1, Math.round(((v.volume || 0) + delta) * 100) / 100))
  syncVolUI(st)
}
function toggleMute(st) {
  st.video.muted = !st.video.muted
  syncVolUI(st)
}
function syncVolUI(st) {
  const v = st.video
  const val = v.muted ? 0 : v.volume
  st.volRange.value = String(Math.round(val * 100))
  st.volRange.style.setProperty('--p', `${Math.round(val * 100)}%`)
  updateVolIcon(st)
}
function updateVolIcon(st) {
  st.btnVol.replaceChildren(icon(st.video.muted || st.video.volume === 0 ? 'mute' : 'volume', 19))
}
function toggleFullscreen(st) {
  try {
    if (document.fullscreenElement) document.exitFullscreen()
    else st.stage.requestFullscreen().catch(() => toast('当前窗口不支持全屏'))
  } catch { toast('当前窗口不支持全屏') }
}
function skipIntro(st) {
  const skip = skipCfg(st).skip
  const v = st.video
  if (!skip || !st.ready || !Number.isFinite(v.duration)) return
  v.currentTime = Math.min(Math.max(0, v.duration - 1), skip)
  toast(`已跳过片头（${skip} 秒）`)
}
function skipEnding(st) {
  if (st.epDone) return
  try { st.video.pause() } catch { /* 忽略 */ }
  finishEpisode(st)
}

// 菜单（倍速 / 线路 / 字幕）
function openMenu(st, kind) {
  if (st.menuKind === kind) { closeMenu(st); return }
  st.menuKind = kind
  const m = st.menuEl
  m.replaceChildren()
  const add = (label, active, onClick, sub) => m.append(h('button', {
    class: 'pl-menu-item' + (active ? ' is-active' : ''), type: 'button',
    onclick: (e) => { e.stopPropagation(); onClick() },
  }, h('span', null, label), active ? icon('check', 14) : (sub ? h('span', { class: 'pl-menu-sub' }, sub) : null)))
  if (kind === 'speed') {
    const cur = st.video.playbackRate || 1
    for (const sp of SPEEDS) add(`${sp === 1 ? '1.0' : sp}x`, Math.abs(cur - sp) < 0.01, () => { st.video.playbackRate = sp; st.btnSpeed.textContent = sp === 1 ? '1.0x' : `${sp}x`; setWorkPrefs(st, { rate: sp }); closeMenu(st) })
  } else if (kind === 'quality') {
    if (!st.videos.length) add('暂无可用线路', false, () => closeMenu(st))
    st.videos.forEach((v, i) => add(v.title || v.quality || `线路 ${i + 1}`, i === st.videoIdx, () => { closeMenu(st); switchVideo(st, i) }, v.quality || ''))
    if (st.ready && Number.isFinite(st.video.duration) && st.video.duration > 0) {
      const curT = Math.floor(st.video.currentTime || 0)
      const p = st.workPrefs || {}
      add(`将 ${fmtTime(curT)} 设为本片片头跳过点${p.skipIntro != null ? `（当前 ${p.skipIntro}s）` : ''}`, false, () => { setWorkPrefs(st, { skipIntro: curT }); closeMenu(st); toast(`已记住本片片头跳过点：${curT} 秒`) })
      add(`将 ${fmtTime(curT)} 设为本片片尾开始点${p.endSkip != null ? `（当前 ${p.endSkip}s）` : ''}`, false, () => { setWorkPrefs(st, { endSkip: curT }); closeMenu(st); toast(`已记住本片片尾开始点：${curT} 秒`) })
      if (p.skipIntro != null || p.endSkip != null) add('恢复全局片头 / 片尾设置', false, () => { const m = readWorkPrefsMap(); const k = workKeyOf(st); if (m[k]) { delete m[k].skipIntro; delete m[k].endSkip; try { localStorage.setItem(WORK_PREFS_KEY, JSON.stringify(m)) } catch { /* 忽略 */ } st.workPrefs = m[k] } closeMenu(st); toast('已恢复全局跳过设置') })
    }
  } else if (kind === 'sub') {
    add('关闭字幕', st.subIdx === -1, () => { st.subIdx = -1; st.subCues = []; st.lastCue = null; st.btnSub.textContent = '字幕'; setWorkPrefs(st, { subLabel: '' }); closeMenu(st) })
    if (!st.subs.length) add('当前源没有字幕', false, () => closeMenu(st))
    st.subs.forEach((t, i) => add(t.label || `字幕 ${i + 1}`, st.subIdx === i, () => {
      st.subIdx = i; st.subCues = t.cues || []; st.btnSub.textContent = t.label || '字幕'
      setWorkPrefs(st, { subLabel: t.label || '' })
      if (!t.loaded) loadSubs(st, i)
      closeMenu(st)
    }, t.loaded ? `${t.cues.length} 条` : '加载中…'))
    add('在线搜索字幕（OpenSubtitles 浏览器搜索）', false, () => {
      const q = encodeURIComponent(`${(st.detail && st.detail.title) || st.item?.title || ''} ${(st.currentEp || 0) + 1}`)
      api('app:openExternal', { url: `https://www.opensubtitles.org/zh/search2/sublanguageid-all/moviename-${q}` }).then(() => toast('已在浏览器打开字幕搜索')).catch(() => toast('打不开外部链接'))
      closeMenu(st)
    }, '在线')
  }
  m.classList.add('is-open')
  m.setAttribute('aria-hidden', 'false')
}
// 连播队列面板：展示从当前集开始的播放顺序，可直接点播任意一集
function toggleQueue(st, force) {
  const open = force === undefined ? !st.queueModal.classList.contains('is-open') : !!force
  st.queueModal.classList.toggle('is-open', open)
  if (!open) { st.queueModal.replaceChildren(); return }
  const eps = (st.chapters || []).map((c, i) => ({ c, i }))
  const cur = st.currentEp
  st.queueModal.replaceChildren(h('div', { class: 'om-modal-card pl-src-card' },
    h('div', { class: 'om-modal-head' }, h('span', null, `播放队列 · 共 ${eps.length} ${epUnit(st.route.section)}`),
      h('button', { class: 'pl-btn', type: 'button', 'aria-label': '关闭', onclick: () => toggleQueue(st, false) }, icon('x', 16))),
    h('div', { class: 'om-modal-body' },
      h('div', { class: 'pl-src-note' }, '按顺序连播；点任意一集立即切过去。'),
      h('div', { class: 'pl-src-list' }, ...eps.map(({ c, i }) => h('button', {
        class: 'pl-src-item' + (i === cur ? ' is-active' : '') + (i < cur ? ' is-current' : ''), type: 'button', 'data-queue-ep': String(i),
        onclick: () => { toggleQueue(st, false); if (i !== cur) playEpisode(st, i, { startPos: 0 }) },
      }, h('span', { class: 'pl-src-item-name' }, `${String(epNo(st, i)).padStart(2, '0')} · ${chapterLabel(c)}`),
      i === cur ? h('span', { class: 'tk-badge is-on' }, '正在播放') : (i < cur ? h('span', { class: 'tk-badge' }, '已过') : null)))))))
}

function closeMenu(st) {
  st.menuKind = null
  st.menuEl.classList.remove('is-open')
  st.menuEl.setAttribute('aria-hidden', 'true')
}

async function loadSubs(st, i) {
  const t = st.subs[i]
  if (!t || t.loading || t.loaded) return
  t.loading = true
  try {
    const r = await fetch(t.url)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const txt = await r.text()
    t.cues = parseSubtitle(txt)
    t.loaded = true
    if (st.subIdx === i && !st.destroyed) st.subCues = t.cues
    toast(`字幕「${t.label}」已载入（${t.cues.length} 条）`)
  } catch (e) {
    t.loading = false
    if (st.subIdx === i && !st.destroyed) st.subCues = []
    toast(`字幕加载失败：${friendlyError(e)}`)
  }
}

// ---- 播放流程 ----------------------------------------------------------------------------------------------------------
function resetPlayer(st) {
  if (st.hlsObj) { try { st.hlsObj.destroy() } catch { /* 忽略 */ } st.hlsObj = null }
  if (st.nextTimer) { clearTimeout(st.nextTimer); st.nextTimer = 0 }
  st.ready = false
  st.finished = false
  st.epDone = false
  st.subs = []
  st.subIdx = -1
  st.subCues = []
  st.lastCue = null
  st.subEl.classList.remove('is-on')
  st.btnSub.textContent = '字幕'
  st.videos = []
  st.videoIdx = 0
  st.btnQuality.textContent = '线路'
  st.dmMsg = ''
}

async function startWatch(st, force = false) {
  st.root.dataset.state = 'loading'
  st.errorShown = false
  setCenter(st, 'loading', force ? '正在重试…' : '正在加载作品信息…')
  try {
    const d = await loadWorkDetail(st.route)
    st.detail = d
    st.elTitle.textContent = d.title || '未命名'
    st.item = await ensureLibraryItem(d)
    if (!st.item) throw new Error('无法建立本地库记录')
    updateLibraryBadges(st)
    st.resolveText = ''
    if (st.route.provider === 'local' || st.route.provider === 'offline') {
      const local = st.route.provider === 'local'
      const res = { sourceId: st.route.provider, sourceName: local ? '本地文件' : '离线缓存', sourceLang: '', detail: d, matched: st.route.provider }
      if (st.destroyed) return
      applyResolved(st, res, { initial: true })
      return
    }
    const res = await resolveSource(st.item, d, {
      ignoreSaved: force && st.forceReauto,
      onProgress: ({ text }) => { st.resolveText = text; setCenter(st, 'loading', text) },
    })
    if (st.destroyed) return
    applyResolved(st, res, { initial: true })
  } catch (e) {
    if (st.destroyed) return
    st.errTitle = e.code === 'NO_SOURCES' ? '还没有可用的源' : e.code === 'NO_MATCH' ? '自动匹配没有找到' : '加载失败'
    st.errCode = e.code || ''
    setCenter(st, 'error', friendlyError(e))
    st.root.dataset.state = 'error'
  }
}

function applyResolved(st, res, { initial = false } = {}) {
  const prevSourceId = st.resolved && st.resolved.sourceId
  st.resolved = res
  st.chapters = res.detail.chapters || []
  if (prevSourceId && prevSourceId !== res.sourceId) st.dlWork = null
  if (st.route.provider !== 'local') refreshDlWork(st)
  st.elBadge.textContent = `${res.sourceName}${res.sourceLang ? ` · ${res.sourceLang}` : ''}`
  st.elBadge.className = 'tk-badge is-on'
  st.elTopSource.textContent = res.matched === 'local' ? '直接读取本机文件' : res.matched === 'offline' ? '离线缓存 · 断网也能看' : res.matched === 'saved' ? '上次保存的源' : res.matched === 'manual' ? '手动换源（已记住）' : '自动匹配'
  st.epCount.textContent = `共 ${st.chapters.length} ${epUnit(st.route.section)}`
  if (!st.chapters.length) {
    st.errTitle = '这个源里没有可播放的条目'
    st.errCode = 'NO_CHAPTERS'
    setCenter(st, 'error', `「${res.sourceName}」返回了 0 ${epUnit(st.route.section)}，试试换源。`)
    st.root.dataset.state = 'error'
    return
  }
  renderEpList(st)
  const online = st.route.provider !== 'local' && st.route.provider !== 'offline'
  const resume = st.item.resume || null
  const curProgress = Number(st.item.progress) || 0
  const hasPerSource = online && st.item && hasWorkSourceState(st.item.key)
  const srcEntry = hasPerSource ? readWorkSource(st.item.key, res.sourceId, res.mediaId) : null
  let ep = 0
  let pos = 0
  if (initial) {
    const routeEp = st.route.ep != null ? Number(st.route.ep) : NaN
    const epPos = Number.isFinite(routeEp)
      ? (routeEp >= 0 && routeEp < st.chapters.length ? routeEp : st.chapters.findIndex((c) => Number(c && (c.sourceIndex != null ? c.sourceIndex : c.index)) === routeEp))
      : -1
    if (epPos >= 0) {
      // 点其他章节：显式指定集数，从头开始；点当前话 / 继续按钮走 route 无 ep，下面从该源断点续
      ep = epPos
    } else if (hasPerSource) {
      if (srcEntry && srcEntry.exists && srcEntry.current >= 0 && srcEntry.current < st.chapters.length) {
        ep = srcEntry.current
        const r = srcEntry.resume
        pos = r && Number(r.ep) === ep ? Math.max(0, Number(r.pos) || 0) : 0
      }
    } else if (resume && resume.ep != null && resume.ep >= 0 && resume.ep < st.chapters.length) {
      ep = resume.ep
      pos = Number(resume.pos) || 0
    } else if (curProgress > 0 && curProgress < st.chapters.length) {
      ep = curProgress
    }
  } else {
    ep = Math.max(0, Math.min(st.currentEp || 0, st.chapters.length - 1))
  }
  st.root.dataset.state = 'ready'
  st.root.dataset.source = res.sourceId
  playEpisode(st, ep, { startPos: pos })
}

function noteEpisodeOpened(st, idx) {
  if (!st.item || !st.resolved) return
  if (st.route.provider === 'local' || st.route.provider === 'offline') return
  const entry = markSourceOpened(st.item.key, st.resolved.sourceId, st.resolved.mediaId, idx)
  const count = entry.opened.length
  st.item = { ...st.item, progress: count }
  updateLibraryBadges(st)
  syncLibraryProgress(st.item.key, count).then((saved) => {
    if (!saved || st.destroyed || !st.item) return
    st.item = { ...st.item, ...saved }
    updateLibraryBadges(st)
  }).catch(() => {})
}

function dlInfoOf(st, idx) {
  const list = (st.dlWork && st.dlWork.chapters) || []
  return list.find((c) => Number(c.index) === Number(idx)) || null
}
// 剧集序号：在线 / 本地按列表位置，离线按下载记录里的原始集序号（部分下载时不显示成 1、2…）
function epNo(st, i) {
  const c = st.chapters && st.chapters[i]
  if (st.route.provider === 'offline' && c) {
    const n = Number(c.number)
    if (Number.isFinite(n) && n > 0) return n
    return Number(c.sourceIndex != null ? c.sourceIndex : i) + 1
  }
  return i + 1
}
function dlIndexOf(st, i) {
  const c = st.chapters && st.chapters[i]
  return st.route.provider === 'offline' && c && c.sourceIndex != null ? Number(c.sourceIndex) : i
}
async function refreshDlWork(st) {
  if (st.route.provider === 'offline') {
    try {
      const w = await api('dl:get', { id: st.route.id })
      if (st.destroyed) return
      const prevKey = JSON.stringify(st.dlWork ? st.dlWork.chapters : null)
      st.dlWork = w
      const nextKey = JSON.stringify(w ? w.chapters : null)
      if (prevKey !== nextKey && st.chapters && st.chapters.length) { renderEpList(st); highlightEp(st) }
    } catch { /* 忽略 */ }
    return
  }
  if (!st.item || !st.item.key || !st.resolved) return
  const sourceId = st.resolved.sourceId || ''
  if (!sourceId) return
  try {
    const w = await api('dl:workGet', { workKey: st.item.key, sourceId })
    if (st.destroyed) return
    const prevKey = JSON.stringify(st.dlWork ? st.dlWork.chapters : null)
    st.dlWork = w
    const nextKey = JSON.stringify(w ? w.chapters : null)
    if (prevKey !== nextKey && st.chapters && st.chapters.length) {
      renderEpList(st)
      highlightEp(st)
    }
  } catch { /* 忽略 */ }
}

function renderEpList(st) {
  const list = st.epList
  list.replaceChildren()
  const resume = st.item && st.item.resume
  const online = st.route.provider !== 'local' && st.route.provider !== 'offline'
  st.chapters.forEach((c, i) => {
    const label = chapterLabel(c)
    const no = epNo(st, i)
    const isResume = resume && resume.ep === i && resume.pos > 3
    const dlIdx = dlIndexOf(st, i)
    const dl = online ? dlInfoOf(st, dlIdx) : null
    const done = online && !!(dl && dl.state === 'done')
    list.append(h('button', {
      class: 'pl-ep' + (i === st.currentEp ? ' is-active' : '') + (done ? ' is-downloaded' : ''), type: 'button', 'data-ep': String(i), title: label,
      onclick: () => {
        if (done && st.dlWork && st.dlWork.id) { go(offlineHref('anime', st.dlWork.id, dlIdx)); return }
        playEpisode(st, i, { startPos: 0 })
      },
    },
    h('span', { class: 'pl-ep-no' }, String(no).padStart(2, '0')),
    h('span', { class: 'pl-ep-name' }, label),
    done ? h('span', { class: 'pl-ep-dl', 'data-role': 'ep-downloaded', title: '已下载，点击离线播放' }, '已下载') : null,
    isResume ? h('span', { class: 'pl-ep-resume', title: '上次看到这里' }, fmtTime(resume.pos)) : null))
  })
  highlightEp(st)
}

function highlightEp(st) {
  st.epList.querySelectorAll('.pl-ep').forEach((b) => {
    const on = Number(b.dataset.ep) === st.currentEp
    b.classList.toggle('is-active', on)
    if (on && b.scrollIntoView) { try { b.scrollIntoView({ block: 'nearest' }) } catch { /* 忽略 */ } }
  })
}

function updateLibraryBadges(st) {
  const item = st.item
  if (!item) return
  const unit = epUnit(st.route.section)
  const total = (st.chapters && st.chapters.length) || item.total || 0
  st.elProgressBadge.textContent = `进度 ${item.progress || 0}${total ? ` / ${total}` : ''} ${unit}`
}

async function playEpisode(st, idx, { startPos = 0 } = {}) {
  if (st.destroyed) return
  if (idx < 0 || idx >= st.chapters.length) return
  closeMenu(st)
  resetPlayer(st)
  st.currentEp = idx
  highlightEp(st)
  st.workPrefs = getWorkPrefs(st)
  noteEpisodeOpened(st, idx)
  const c = st.chapters[idx]
  const label = chapterLabel(c)
  st.titleEl.textContent = `第 ${epNo(st, idx)} ${epUnit(st.route.section)} · ${label}`
  const localish = st.route.provider === 'local' || st.route.provider === 'offline'
  st.metaLine.textContent = localish
    ? (st.route.provider === 'local' ? '正在读取本机视频文件…' : '正在读取离线缓存…')
    : `正在获取「${st.resolved.sourceName}」的播放地址…`
  setCenter(st, 'loading', localish ? '正在打开…' : '正在获取播放地址…')
  st.root.dataset.state = 'playing'
  try {
    let s
    if (st.route.provider === 'local') {
      if (!c.file) throw new Error('这条本地记录没有文件路径')
      st.videos = [{ title: '本地文件', url: c.file }]
      st.videoIdx = 0
      st.btnQuality.textContent = '本地文件'
      s = await api('local:stream', { path: c.file })
    } else if (st.route.provider === 'offline') {
      st.videos = [{ title: '离线缓存', url: '' }]
      st.videoIdx = 0
      st.btnQuality.textContent = '离线缓存'
      s = await api('dl:stream', { id: st.route.id, index: c.sourceIndex != null ? c.sourceIndex : c.index })
    } else {
      const videos = await api('ext:videos', { sourceId: st.resolved.sourceId, episode: c })
      if (!Array.isArray(videos) || !videos.length) throw new Error('这个源没有返回可播放的地址')
      st.videos = videos
      const want = st.workPrefs && st.workPrefs.videoLabel
      const pickIdx = want ? Math.max(0, videos.findIndex((x) => (x.title || x.quality || '') === want)) : 0
      st.videoIdx = pickIdx
      st.btnQuality.textContent = `线路·${videos[pickIdx].title || videos[pickIdx].quality || '默认'}`
      s = await api('ext:stream', { video: videos[pickIdx] })
    }
    if (st.destroyed) return
    applyStream(st, s, { startPos })
  } catch (e) {
    if (st.destroyed) return
    failEpisode(st, friendlyError(e))
  }
}

// ---- 打开统一下载弹窗（第九轮） -------------------------------------------------------------------------------------------
function downloadCurrent(st) {
  if (!st.item || st.currentEp < 0 || !st.chapters || !st.chapters.length) return
  if (st.route.provider === 'local' || st.route.provider === 'offline') return
  const idx = st.currentEp
  const curVideo = st.videos[st.videoIdx] || st.videos[0]
  openDownloadDialog({
    mode: 'anime', workKey: st.item.key,
    title: st.detail.title || st.item.title, cover: st.item.cover || st.detail.cover || '',
    sourceId: st.resolved.sourceId, sourceName: st.resolved.sourceName, sourceMediaId: st.resolved.mediaId || '',
    chapters: st.chapters, prefillIndices: [idx], currentIndex: idx,
    currentQuality: curVideo ? videoLabelOf(curVideo) : '',
    media: mediaOfDetail(st.detail || { title: st.detail.title || st.item.title, id: st.route.id, provider: st.route.provider }),
    progress: Number(st.item.progress) || 0,
  })
}
function applyStream(st, s, { startPos = 0 } = {}) {
  st.stream = s
  const v = st.video
  const localish = st.route.provider === 'local' || st.route.provider === 'offline'
  const epCur = st.chapters && st.chapters[st.currentEp]
  const title = localish
    ? ((epCur && epCur.name) || (epCur && epCur.file ? String(epCur.file).split(/[\\/]/).pop() : '') || '')
    : ((st.videos[st.videoIdx] && (st.videos[st.videoIdx].title || st.videos[st.videoIdx].quality)) || '')
  st.metaLine.textContent = `${st.resolved.sourceName}${title ? ` · ${title}` : ''} · ${st.resolved.detail.title || ''}`
  // 字幕轨（排除标成弹幕的轨道）
  st.subs = (s.subtitles || []).filter((t) => t && t.url && !/弹幕|danmaku|comment/i.test(t.label || '')).map((t) => ({ label: t.label || '字幕', url: t.url, cues: [], loaded: false, loading: false }))
  const wp = st.workPrefs || {}
  const hasSubPref = Object.prototype.hasOwnProperty.call(wp, 'subLabel')
  let subIdx = st.subs.length ? 0 : -1
  if (hasSubPref) {
    if (!wp.subLabel) subIdx = -1
    else { const hit = st.subs.findIndex((t) => (t.label || '') === wp.subLabel); if (hit >= 0) subIdx = hit }
  }
  st.subIdx = subIdx
  st.subCues = []
  st.lastCue = null
  st.btnSub.textContent = st.subIdx >= 0 ? (st.subs[st.subIdx].label || '字幕') : '字幕'
  if (st.subIdx >= 0) loadSubs(st, st.subIdx)
  // 按作品记忆倍速
  const rate = Number(wp.rate) || 0
  if (rate > 0) {
    try { st.video.playbackRate = rate } catch { /* 忽略 */ }
    st.btnSpeed.textContent = rate === 1 ? '1.0x' : `${rate}x`
  } else {
    try { st.video.playbackRate = 1 } catch { /* 忽略 */ }
    st.btnSpeed.textContent = '1.0x'
  }
  // 源站自带弹幕
  if (s.danmaku) loadSiteDanmaku(st, s.danmaku)
  else setDanmaku(st, { items: [], source: 'none', label: '' })
  // 接流
  st.pendingSeek = startPos > 3 ? startPos : 0
  setCenter(st, 'loading', '正在缓冲视频…')
  st.hlsObj = attachStream(v, s.url, {
    hls: !!s.hls,
    onError: (msg) => { if (!st.destroyed) failEpisode(st, msg) },
  })
}

async function switchVideo(st, i) {
  if (i === st.videoIdx || !st.videos[i]) return
  const pos = st.video.currentTime || 0
  const wasPlaying = !st.video.paused
  if (st.hlsObj) { try { st.hlsObj.destroy() } catch { /* 忽略 */ } st.hlsObj = null }
  st.videoIdx = i
  const chosen = st.videos[i]
  setWorkPrefs(st, { videoLabel: chosen.title || chosen.quality || '' })
  st.btnQuality.textContent = `线路·${chosen.title || chosen.quality || '默认'}`
  setCenter(st, 'loading', '正在切换线路…')
  try {
    const s = await api('ext:stream', { video: st.videos[i] })
    if (st.destroyed) return
    applyStream(st, s, { startPos: pos })
    if (!wasPlaying && st.ready) { /* 保持暂停即可 */ }
  } catch (e) {
    failEpisode(st, friendlyError(e))
  }
}

async function finishEpisode(st) {
  if (st.epDone || st.destroyed) return
  st.epDone = true
  const idx = st.currentEp
  st.skipEndBtn.classList.remove('is-show')
  saveResume(st, true)
  if (st.destroyed) return
  const autoNext = S.settings?.player?.autoNext !== false
  if (idx + 1 < st.chapters.length) {
    if (autoNext) {
      setCenter(st, 'next', `即将播放第 ${epNo(st, idx + 1)} ${epUnit(st.route.section)}…`)
      st.nextTimer = setTimeout(() => { if (!st.destroyed) playEpisode(st, idx + 1, { startPos: 0 }) }, 1200)
    } else {
      st.finished = true
      setCenter(st, 'ended')
    }
  } else {
    st.finished = true
    setCenter(st, 'ended')
  }
}

// 断点续：节流写 lib:resume（隐身模式由主进程返回 null）
function saveResume(st, force) {
  if (!st.item || !st.ready) return
  const v = st.video
  if (!v || v.ended) return
  const pos = Number(v.currentTime) || 0
  const dur = Number.isFinite(v.duration) ? v.duration : 0
  const now = Date.now()
  if (!force) {
    if (now - (st.resumeAt || 0) < 1000) return
    if (pos < 1 && !st.currentEp) return
  }
  st.resumeAt = now
  const resume = { ep: st.currentEp, pos: Math.round(pos * 10) / 10, dur: Math.round(dur * 10) / 10 }
  st.item.resume = { ...resume, at: now }
  if (st.resolved && st.route.provider !== 'local' && st.route.provider !== 'offline') {
    saveSourceResume(st.item.key, st.resolved.sourceId, st.resolved.mediaId, resume)
  }
  api('lib:resume', { key: st.item.key, resume }).catch(() => {})
}

// ---- 弹幕面板 ----------------------------------------------------------------------------------------------------------
function toggleDmPanel(st, open) {
  const next = open === undefined ? !st.dmPanel.classList.contains('is-open') : !!open
  st.dmPanel.classList.toggle('is-open', next)
  if (next) refreshDmPanel(st)
}
function toggleDmShow(st) {
  st.dmPrefs.show = !st.dmPrefs.show
  st.layer.setOptions(st.dmPrefs)
  saveDmPrefs(st)
  refreshDmPanel(st)
}
function saveDmPrefs(st) {
  const p = st.dmPrefs
  api('settings:set', { danmaku: { show: p.show, opacity: p.opacity, size: p.size, speed: p.speed, area: p.area } })
    .then((next) => { if (next) S.settings = next })
    .catch(() => {})
}
function pickDmSource(st, id) {
  if (id === 'site') {
    if (st.stream && st.stream.danmaku) loadSiteDanmaku(st, st.stream.danmaku, true)
    else {
      st.dmMsg = '当前源站没有提供弹幕轨（扩展视频条目里既没有 danmaku 地址，也没有标成「弹幕」的字幕轨）。可以换用弹弹play 或本地文件。'
      refreshDmPanel(st)
    }
  } else if (id === 'dandan') {
    st.dmDandanOpen = true
    if (!st.ddTitle.value) st.ddTitle.value = (st.detail && st.detail.title) || ''
    if (!st.ddEp.value) st.ddEp.value = String((st.currentEp || 0) + 1)
    refreshDmPanel(st)
    try { st.ddTitle.focus() } catch { /* 忽略 */ }
  } else if (id === 'local') {
    st.fileInput.click()
  }
}

function setDanmaku(st, { items, source, label, loading = false }) {
  st.dm = { items: items || [], source: source || 'none', label: label || '', loading }
  st.layer.setItems(st.dm.items)
  refreshDmPanel(st)
}

async function onLocalDanmakuPicked(st) {
  const file = st.fileInput.files && st.fileInput.files[0]
  if (!file) return
  st.dmMsg = ''
  setDanmaku(st, { items: [], source: 'local', label: `本地弹幕 · ${file.name}`, loading: true })
  try {
    const content = await file.text()
    const r = await api('danmaku:local', { content, name: file.name })
    if (st.destroyed) return
    setDanmaku(st, { items: r.items, source: 'local', label: `本地弹幕 · ${file.name}` })
    st.dmMsg = `已载入「${file.name}」：${r.count} 条（${String(r.format || '').toUpperCase()}），时间轴按本视频重新对齐前请确认是同一集。`
    toast(`已载入本地弹幕 ${r.count} 条`)
  } catch (e) {
    if (st.destroyed) return
    setDanmaku(st, { items: [], source: 'none', label: '' })
    st.dmMsg = `弹幕载入失败：${friendlyError(e)}`
    toast(`弹幕载入失败：${friendlyError(e)}`)
  }
  refreshDmPanel(st)
  try { st.fileInput.value = '' } catch { /* 忽略 */ }
}

async function loadSiteDanmaku(st, url, announce = false) {
  setDanmaku(st, { items: [], source: 'site', label: '源站自带弹幕', loading: true })
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const content = await r.text()
    const res = await api('danmaku:local', { content, name: 'source' })
    if (st.destroyed) return
    setDanmaku(st, { items: res.items, source: 'site', label: '源站自带弹幕' })
    st.dmMsg = `源站自带弹幕：${res.count} 条`
    if (announce) toast(`已载入源站自带弹幕 ${res.count} 条`)
  } catch (e) {
    if (st.destroyed) return
    setDanmaku(st, { items: [], source: 'none', label: '' })
    st.dmMsg = `源站弹幕加载失败：${friendlyError(e)}`
    if (announce) toast(`源站弹幕加载失败：${friendlyError(e)}`)
  }
}

async function searchDandan(st) {
  const title = String(st.ddTitle.value || '').trim()
  const ep = String(st.ddEp.value || '').trim()
  if (!title) { st.dmMsg = '请先填写番剧名'; refreshDmPanel(st); return }
  st.ddBusy = true
  st.dmMsg = ''
  refreshDmPanel(st)
  try {
    const r = await api('danmaku:dandanSearch', { title, episode: ep })
    if (st.destroyed) return
    st.ddResultsList = r.items || []
    st.dmMsg = st.ddResultsList.length ? `弹弹play 找到 ${st.ddResultsList.length} 个剧集，点一个拉取弹幕` : '弹弹play 没有找到匹配的剧集'
  } catch (e) {
    if (st.destroyed) return
    st.ddResultsList = []
    st.dmMsg = friendlyError(e)
  }
  st.ddBusy = false
  refreshDmPanel(st)
}

async function pickDandanResult(st, r) {
  st.dmMsg = `正在拉取「${r.animeTitle} · ${r.episodeTitle}」的弹幕…`
  setDanmaku(st, { items: [], source: 'dandan', label: `弹弹play · ${r.animeTitle} ${r.episodeTitle}`, loading: true })
  try {
    const res = await api('danmaku:dandanComments', { episodeId: r.episodeId })
    if (st.destroyed) return
    setDanmaku(st, { items: res.items, source: 'dandan', label: `弹弹play · ${r.animeTitle} ${r.episodeTitle}` })
    st.dmMsg = `已载入弹弹play 弹幕 ${res.items.length} 条（服务端统计 ${res.count} 条）`
    toast(`已载入弹弹play 弹幕 ${res.items.length} 条`)
  } catch (e) {
    if (st.destroyed) return
    setDanmaku(st, { items: [], source: 'none', label: '' })
    st.dmMsg = friendlyError(e)
    toast(`弹弹play 弹幕加载失败：${friendlyError(e)}`)
  }
  refreshDmPanel(st)
}

function refreshDmPanel(st) {
  const dm = st.dm || { items: [], source: 'none', label: '', loading: false }
  st.dmSw.classList.toggle('is-on', !!st.dmPrefs.show)
  st.dmSw.setAttribute('aria-pressed', st.dmPrefs.show ? 'true' : 'false')
  st.dmStatus.textContent = dm.loading ? `${dm.label || '弹幕'} · 加载中…` : (dm.items.length ? `${dm.label} · ${dm.items.length} 条` : '还没有加载弹幕')
  for (const [id, b] of Object.entries(st.dmSrcBtns)) b.classList.toggle('is-active', dm.source === id)
  st.dmMsgEl.textContent = st.dmMsg || ''
  st.dmMsgEl.classList.toggle('is-error', !!st.dmMsg && /失败|没有|无效|鉴权|错误|AppId|AppSecret/.test(st.dmMsg))
  st.ddBox.classList.toggle('is-open', !!st.dmDandanOpen)
  const conf = !!(S.settings && S.settings.danmaku && S.settings.danmaku.dandanConfigured)
  st.ddNote.replaceChildren()
  if (!conf) {
    st.ddNote.append(
      h('div', { class: 'pl-dd-warn' }, '还没有配置弹弹play AppId / AppSecret：2025 年起弹弹play 开放 API 强制要求开发者凭证（无凭证一律 403）。'),
      h('div', { class: 'pl-dd-warn-sub' }, '到 dev.dandanplay.com 免费注册应用拿到 AppId 与 AppSecret，填进「设置 → 弹幕与播放」后即可在这里搜索。'),
      h('div', { class: 'pl-dd-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dd-open-dev', onclick: () => api('app:openExternal', { url: 'https://dev.dandanplay.com' }).catch(() => toast('打不开外部链接')) }, '打开 dev.dandanplay.com ↗'),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'dd-go-settings', onclick: () => go('#/settings') }, '去设置填写 →')))
  }
  st.ddSearchBtn.disabled = !!st.ddBusy
  st.ddSearchBtn.textContent = st.ddBusy ? '搜索中…' : '搜索弹幕'
  const list = st.ddResultsList || []
  st.ddResults.replaceChildren()
  if (st.dmDandanOpen && list.length) {
    for (const r of list.slice(0, 14)) {
      st.ddResults.append(h('button', {
        class: 'pl-dd-item', type: 'button', 'data-episode-id': r.episodeId, title: `${r.animeTitle} · ${r.episodeTitle}`,
        onclick: () => pickDandanResult(st, r),
      }, h('span', { class: 'pl-dd-item-main' }, r.animeTitle), h('span', { class: 'pl-dd-item-sub' }, `${r.episodeTitle}${r.typeDescription ? ` · ${r.typeDescription}` : ''}`)))
    }
  }
}

// ---- 换源弹窗 ----------------------------------------------------------------------------------------------------------
function openSrcPanel(st) {
  const type = srcTypeOf(st.route.section)
  st.src = { pick: null, query: (st.detail && st.detail.title) || '', results: [], loading: false, busy: false, error: '', list: null }
  st.srcModal.classList.add('is-open')
  st.srcModal.replaceChildren(h('div', { class: 'om-modal-card pl-src-card' },
    h('div', { class: 'om-modal-head' }, h('span', null, '换源'),
      h('button', { class: 'pl-btn', type: 'button', 'aria-label': '关闭', onclick: () => closeSrcPanel(st) }, icon('x', 16))),
    h('div', { class: 'om-modal-body' }, h('div', { class: 'pl-src-loading' }, '正在读取已安装的源…'))))
  installedSources(type).then((list) => {
    if (st.destroyed || !st.srcModal.classList.contains('is-open')) return
    st.src.list = list
    if (!list.length) {
      st.srcModal.querySelector('.om-modal-body').replaceChildren(
        h('div', { class: 'pl-src-empty' }, `还没有安装${modeLabel(st.route.section)}源。`),
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', onclick: () => { closeSrcPanel(st); go('#/settings') } }, '去设置安装源 →'))
      return
    }
    if (st.resolved) { st.src.pick = st.resolved.sourceId; st.src.query = (st.detail && st.detail.title) || '' }
    renderSrcPanel(st)
  }).catch((e) => {
    if (st.destroyed) return
    const b = st.srcModal.querySelector('.om-modal-body')
    if (b) b.textContent = `读取源列表失败：${friendlyError(e)}`
  })
}
function closeSrcPanel(st) {
  st.srcModal.classList.remove('is-open')
  st.srcModal.replaceChildren()
}
function renderSrcPanel(st) {
  const s = st.src
  const body = st.srcModal.querySelector('.om-modal-body')
  if (!body) return
  const srcList = h('div', { class: 'pl-src-list' }, ...(s.list || []).map((src) => h('button', {
    class: 'pl-src-item' + (s.pick === src.id ? ' is-active' : '') + (st.resolved && st.resolved.sourceId === src.id ? ' is-current' : ''),
    type: 'button', 'data-src-id': src.id,
    onclick: () => { s.pick = src.id; s.results = []; s.error = ''; renderSrcPanel(st) },
  },
  h('span', { class: 'pl-src-item-name' }, src.name || src.id),
  h('span', { class: 'tk-badge' }, src.lang || '?'),
  st.resolved && st.resolved.sourceId === src.id ? h('span', { class: 'tk-badge is-on' }, '当前') : null,
  h('span', { class: 'pl-src-item-kind' }, runtimeLabel(src)))))

  const searchRow = h('div', { class: 'pl-src-search' },
    h('input', { class: 'input', type: 'text', placeholder: '输入标题搜索（默认填作品名）', value: s.query, 'data-role': 'src-query', oninput: (e) => { s.query = e.target.value } }),
    h('button', { class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'src-search', disabled: s.busy || !s.pick, onclick: () => doSrcSearch(st) }, s.busy ? '搜索中…' : '搜索'))

  const results = h('div', { class: 'pl-src-results' })
  if (s.loading) results.append(h('div', { class: 'pl-src-loading' }, '正在搜索…'))
  else if (s.results.length) {
    for (const r of s.results.slice(0, 30)) {
      results.append(h('button', {
        class: 'pl-src-result', type: 'button', 'data-url': r.url, title: r.title,
        onclick: () => pickSrcResult(st, r),
      },
      h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(r.title || '?').slice(0, 1)),
      r.cover ? h('img', { src: r.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null,
      h('span', { class: 'pl-src-result-title' }, r.title || '未命名')))
    }
  } else if (s.searched) results.append(h('div', { class: 'pl-src-loading' }, '这个源里没有搜到结果，换个关键词试试。'))
  else results.append(h('div', { class: 'pl-src-loading' }, '选一个源，点「搜索」后挑一个条目作为它的播放源。'))

  body.replaceChildren(
    h('div', { class: 'pl-src-note' }, '手动选过的源会被记住：下次打开这部作品直接用这个源，自动匹配时也会优先它。'),
    srcList,
    searchRow,
    s.error ? h('div', { class: 'form-error' }, s.error) : '',
    results,
    h('div', { class: 'pl-src-foot' },
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'src-reauto', disabled: s.busy, onclick: () => reautoSrc(st) }, '清除关联并重新自动匹配')))
}
async function doSrcSearch(st) {
  const s = st.src
  const src = (s.list || []).find((x) => x.id === s.pick)
  const query = String(s.query || '').trim()
  if (!src) { s.error = '先选一个源'; renderSrcPanel(st); return }
  if (!query) { s.error = '请输入搜索关键词'; renderSrcPanel(st); return }
  s.busy = true; s.loading = true; s.searched = false; s.results = []; s.error = ''
  renderSrcPanel(st)
  try {
    const r = await api('ext:browse', { sourceId: src.id, kind: 'search', query })
    if (st.destroyed) return
    s.results = (r && r.list) || []
    s.searched = true
  } catch (e) {
    s.error = `搜索失败：${friendlyError(e)}`
  }
  s.busy = false; s.loading = false
  if (!st.destroyed) renderSrcPanel(st)
}
async function pickSrcResult(st, r) {
  const s = st.src
  const src = (s.list || []).find((x) => x.id === s.pick)
  if (!src || !st.item) return
  s.busy = true; s.error = ''
  renderSrcPanel(st)
  try {
    const res = await pinSource(st.item, src, r)
    if (st.destroyed) return
    closeSrcPanel(st)
    toast(`已换到「${src.name}」，并记住这个源`)
    applyResolved(st, res, { initial: false })
    st.elTopSource.textContent = '手动换源（已记住）'
  } catch (e) {
    s.busy = false
    s.error = `换源失败：${friendlyError(e)}`
    if (!st.destroyed) renderSrcPanel(st)
  }
}
async function reautoSrc(st) {
  const s = st.src
  s.busy = true; s.error = ''
  renderSrcPanel(st)
  try {
    await api('library:link', { localKey: linkKeyOf(st.item), mediaId: null })
    st.forceReauto = true
    const res = await resolveSource(st.item, st.detail, { ignoreSaved: true })
    st.forceReauto = false
    if (st.destroyed) return
    closeSrcPanel(st)
    toast(`已重新自动匹配：${res.sourceName}`)
    applyResolved(st, res, { initial: false })
  } catch (e) {
    st.forceReauto = false
    s.busy = false
    s.error = friendlyError(e)
    if (!st.destroyed) renderSrcPanel(st)
  }
}

// ---- 入口与清理 --------------------------------------------------------------------------------------------------------
export function watchView(route) {
  const key = routeKeyOf(route)
  let st = WATCH.get(key)
  if (!st) {
    st = {
      route, key, destroyed: false, root: null, raf: 0, nextTimer: 0,
      ready: false, finished: false, epDone: false, seeking: false, errorShown: false,
      currentEp: -1, chapters: [], videos: [], videoIdx: 0, subs: [], subIdx: -1, subCues: [], lastCue: null,
      dmPrefs: settingDanmakuDefaults(), dm: { items: [], source: 'none', label: '', loading: false }, dmMsg: '', dmDandanOpen: false, ddResultsList: [], ddBusy: false,
      src: null, resumeAt: 0,
    }
    WATCH.set(key, st)
    build(st)
    // 下载状态变化时刷新剧集列表的「已下载」徽标
    st.onDlWork = (e) => {
      const ev = e.detail || {}
      if (ev.type === 'progress' && ev.state === 'downloading') return
      refreshDlWork(st)
    }
    window.addEventListener('om:dl', st.onDlWork)
    // 音量记住上次
    const vol = Number(LS.get('om.player.vol', '1'))
    if (Number.isFinite(vol)) { st.video.volume = Math.max(0, Math.min(1, vol)) }
    syncVolUI(st)
    refreshDmPanel(st)
    startWatch(st)
  }
  return st.root
}

export function disposeWatch() {
  for (const st of WATCH.values()) {
    st.destroyed = true
    if (st.raf) cancelAnimationFrame(st.raf)
    if (st.nextTimer) clearTimeout(st.nextTimer)
    window.removeEventListener('keydown', st.onKey)
    if (st.onDlWork) window.removeEventListener('om:dl', st.onDlWork)
    document.removeEventListener('fullscreenchange', st.onFsChange)
    try { saveResume(st, true) } catch { /* 忽略 */ }
    if (st.hlsObj) { try { st.hlsObj.destroy() } catch { /* 忽略 */ } }
    if (st.layer) { try { st.layer.destroy() } catch { /* 忽略 */ } }
  }
  WATCH.clear()
}