// 弹幕画布渲染（不依赖第三方库）：滚动 / 顶部 / 底部三种模式，支持开关、透明度、字号、速度、显示区域比例。
// 每条弹幕先按时间排好并预分配轨道（_plan），之后每一帧只按当前播放时间(t)解析式地算位置，所以拖动进度条也能立刻对齐。
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

function colorOf(n) {
  const v = Number(n) || 0
  const c = v > 0 ? v : 0xffffff
  return `#${((c & 0xffffff) | 0x1000000).toString(16).slice(1)}`
}

function lowerBound(items, t) {
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (items[mid].t < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

export class DanmakuLayer {
  constructor(container) {
    this.container = container
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'pl-dm'
    this.canvas.setAttribute('aria-hidden', 'true')
    container.appendChild(this.canvas)
    this.ctx = this.canvas.getContext('2d')
    this.items = []
    this.opts = { show: true, opacity: 1, size: 24, speed: 1, area: 1 }
    this.width = 0
    this.height = 0
    this.dpr = 1
    this.video = null
    this.running = false
    this.raf = 0
    this._maxDur = 12
    this._ro = new ResizeObserver(() => this.resize())
    try { this._ro.observe(container) } catch { /* 老环境忽略 */ }
  }

  get count() { return this.items.length }

  setVideo(video) { this.video = video }

  setItems(items) {
    this.items = (Array.isArray(items) ? items : [])
      .filter((x) => x && Number.isFinite(Number(x.t)) && x.text)
      .map((x) => ({ t: Number(x.t), mode: Number(x.mode) || 1, color: x.color, text: String(x.text).slice(0, 300) }))
      .sort((a, b) => a.t - b.t)
    this._plan()
    this.drawCurrent()
  }

  setOptions(patch) {
    Object.assign(this.opts, patch || {})
    this._plan()
    this.drawCurrent()
  }

  resize() {
    const r = this.container.getBoundingClientRect()
    const w = Math.max(1, Math.round(r.width))
    const h = Math.max(1, Math.round(r.height))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (w === this.width && h === this.height && dpr === this.dpr) return
    this.width = w; this.height = h; this.dpr = dpr
    this.canvas.width = Math.round(w * dpr)
    this.canvas.height = Math.round(h * dpr)
    this.canvas.style.width = w + 'px'
    this.canvas.style.height = h + 'px'
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this._plan()
    this.drawCurrent()
  }

  _fontSize() { return clamp(Number(this.opts.size) || 24, 14, 48) }
  _speed() { return clamp(Number(this.opts.speed) || 1, 0.25, 4) }
  _area() { return clamp(Number(this.opts.area) || 1, 0.25, 1) }

  _font() {
    return `700 ${this._fontSize()}px "Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif`
  }

  // 预计算每条弹幕的文字宽度与轨道号（滚动 / 顶部 / 底部各一套轨道，互不干扰）
  _plan() {
    const { ctx, width, height } = this
    const fs = this._fontSize()
    const lineH = Math.round(fs * 1.4)
    const pad = Math.round(fs * 0.35)
    const speed = this._speed()
    const areaH = height * 0.92 * this._area()
    const scrollLanes = Math.max(1, Math.floor((areaH - lineH) / lineH) + 1)
    const fixedLanes = Math.max(1, Math.floor((height * 0.6 * this._area()) / lineH))
    const laneFree = { 1: new Array(scrollLanes).fill(0), 5: new Array(fixedLanes).fill(0), 4: new Array(fixedLanes).fill(0) }
    const baseV = ((width || 800) + 160) / 7 * speed
    let maxDur = 4
    ctx.font = this._font()
    for (const it of this.items) {
      it._w = ctx.measureText(it.text).width + 4
      const mode = it.mode === 4 ? 4 : it.mode === 5 ? 5 : 1
      it._m = mode
      const v = baseV * (1 + Math.min(0.35, it._w / (width || 800) * 0.12)) // 长弹幕略快一点，避免长时间霸屏
      it._v = v
      if (mode === 1) {
        it._dur = ((width || 800) + it._w) / v
        it._occ = 7.5
      } else {
        it._dur = 4 / speed
        it._occ = it._dur
      }
      if (it._dur > maxDur) maxDur = it._dur
      const free = laneFree[mode]
      let lane = -1
      for (let i = 0; i < free.length; i++) if (free[i] <= it.t) { lane = i; break }
      if (lane < 0) { it._skip = true; continue } // 这一行都满了：直接略过，避免叠字
      it._skip = false
      it._lane = lane
      free[lane] = it.t + (mode === 1 ? Math.max(1.2, (it._w + 48) / v) : it._occ)
    }
    this._lineH = lineH
    this._pad = pad
    this._maxDur = maxDur + 0.5
  }

  drawCurrent() {
    const cur = this.video ? this.video.currentTime || 0 : 0
    this.draw(cur)
  }

  draw(cur) {
    const { ctx, width, height } = this
    if (!width || !height) return
    ctx.clearRect(0, 0, width, height)
    if (!this.opts.show || !this.items.length) return
    const fs = this._fontSize()
    const lineH = this._lineH || Math.round(fs * 1.4)
    const pad = this._pad || 8
    const alpha = clamp(Number(this.opts.opacity), 0, 1)
    if (alpha <= 0) return
    ctx.font = this._font()
    ctx.textBaseline = 'top'
    ctx.lineJoin = 'round'
    ctx.globalAlpha = alpha
    ctx.lineWidth = Math.max(2, Math.round(fs / 8))
    ctx.strokeStyle = 'rgba(0,0,0,0.72)'
    const from = Math.max(0, cur - this._maxDur)
    for (let i = lowerBound(this.items, from); i < this.items.length; i++) {
      const it = this.items[i]
      if (it.t > cur) break
      if (it._skip || it._w == null) continue
      const age = cur - it.t
      if (age > it._dur) continue
      let x, y
      if (it._m === 1) {
        x = width - (age / it._dur) * (width + it._w)
        y = pad + it._lane * lineH
      } else if (it._m === 5) {
        x = (width - it._w) / 2
        y = pad + it._lane * lineH
      } else {
        x = (width - it._w) / 2
        y = height - pad - (it._lane + 1) * lineH
      }
      const text = it.text
      ctx.strokeText(text, x, y)
      ctx.fillStyle = colorOf(it.color)
      ctx.fillText(text, x, y)
    }
    ctx.globalAlpha = 1
  }

  start() {
    if (this.running) return
    this.running = true
    const tick = () => {
      if (!this.running) return
      this.drawCurrent()
      this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)
  }

  stop() {
    this.running = false
    cancelAnimationFrame(this.raf)
  }

  destroy() {
    this.stop()
    try { this._ro.disconnect() } catch { /* 忽略 */ }
    this.items = []
    this.video = null
    this.canvas.remove()
  }
}