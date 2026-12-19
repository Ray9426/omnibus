// 播放器用到的通用小工具：时间格式、字幕解析（SRT / VTT 统一成 cues）、<video> 接流（直连 或 hls.js）。

export function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const p = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`
}

const TIME_RE = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/

// 解析 SRT / WebVTT 文本 → [{ start, end, text }]（按开始时间排序，去掉样式标签）
export function parseSubtitle(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const out = []
  const toSec = (h, mnt, s, ms) => Number(h || 0) * 3600 + Number(mnt) * 60 + Number(s) + Number(String(ms).padEnd(3, '0').slice(0, 3)) / 1000
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n')
    const ti = lines.findIndex((l) => TIME_RE.test(l))
    if (ti < 0) continue
    const m = TIME_RE.exec(lines[ti])
    const start = toSec(m[1], m[2], m[3], m[4])
    const end = toSec(m[5], m[6], m[7], m[8])
    const body = lines.slice(ti + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').trim()
    if (body && Number.isFinite(start) && Number.isFinite(end) && end > start) out.push({ start, end, text: body })
  }
  return out.sort((a, b) => a.start - b.start)
}

// 当前时间对应的字幕文本（字幕可能有短暂重叠，往回找 4 条）
export function activeCue(cues, t) {
  if (!cues || !cues.length) return ''
  let lo = 0, hi = cues.length - 1, best = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].start <= t) { best = mid; lo = mid + 1 } else hi = mid - 1
  }
  for (let i = best; i >= 0 && i > best - 4; i--) {
    if (t < cues[i].end) return cues[i].text
  }
  return ''
}

// 把（代理过的）视频地址接到 <video> 上；hls=true 且浏览器支持 MSE 时用 hls.js，否则直接设 src。
// 返回 { destroy() }。
export function attachStream(video, url, { hls = false, onReady, onError } = {}) {
  let inst = null
  let destroyed = false
  const ready = () => { if (!destroyed && onReady) onReady() }
  const fail = (msg) => { if (!destroyed && onError) onError(msg) }
  if (hls && window.Hls && window.Hls.isSupported()) {
    const Hls = window.Hls
    inst = new Hls({ enableWorker: true, lowLatencyMode: false, maxBufferLength: 30, backBufferLength: 30, manifestLoadingTimeOut: 20000 })
    let retried = false
    inst.on(Hls.Events.MANIFEST_PARSED, ready)
    inst.on(Hls.Events.ERROR, (_ev, data) => {
      if (!data || !data.fatal) return
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !retried) { retried = true; try { inst.startLoad() } catch { /* 忽略 */ } return }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { try { inst.recoverMediaError(); return } catch { /* 忽略 */ } }
      fail(`视频流加载失败（${data.details || data.type || 'HLS 错误'}）`)
    })
    inst.loadSource(url)
    inst.attachMedia(video)
    return { destroy() { destroyed = true; try { inst.destroy() } catch { /* 忽略 */ } } }
  }
  const onMeta = () => ready()
  const onErr = () => fail('视频加载失败，可能是源站地址失效或网络不通')
  video.addEventListener('loadedmetadata', onMeta)
  video.addEventListener('error', onErr)
  video.src = url
  try { video.load() } catch { /* 忽略 */ }
  return {
    destroy() {
      destroyed = true
      video.removeEventListener('loadedmetadata', onMeta)
      video.removeEventListener('error', onErr)
      try { video.pause() } catch { /* 忽略 */ }
      video.removeAttribute('src')
      try { video.load() } catch { /* 忽略 */ }
    },
  }
}

// 简单的节流：每 wait 毫秒最多执行一次，最后一次参数不丢（leading + trailing）
export function throttle(fn, wait) {
  let last = 0, timer = 0, lastArgs = null
  const run = () => {
    last = Date.now(); timer = 0
    const args = lastArgs; lastArgs = null
    fn(...args)
  }
  return (...args) => {
    const now = Date.now()
    lastArgs = args
    if (!timer && now - last >= wait) run()
    else if (!timer) timer = setTimeout(run, wait - (now - last))
  }
}