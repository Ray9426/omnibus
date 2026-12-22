// 详情页角色 / 制作人员头像预览浮层（2026-12-22 第八轮）
// 单例、无遮罩、不阻断滚动；点击空白 / Esc / 再次点击当前头像 / 滚动 / 切页关闭，点另一个头像直接切换。
import { h } from './core.js'

const GAP = 10
const MARGIN = 8
const IMG_MAX = 420

let state = null // { anchor, pop, cleanup: [fn], observer }

function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) } catch { return false }
}

function fitImage(img) {
  const nw = Number(img.naturalWidth) || 0
  const nh = Number(img.naturalHeight) || 0
  if (!nw || !nh) return false
  const maxW = Math.max(120, Math.min(IMG_MAX, window.innerWidth - 64))
  const maxH = Math.max(120, Math.min(IMG_MAX, window.innerHeight - 190))
  // 小图等比放大到接近 420，大图等比缩小到最长边 420；同时不超过当前视口可用范围
  const fit = Math.min(IMG_MAX / Math.max(nw, nh), maxW / nw, maxH / nh)
  img.style.width = `${Math.max(1, Math.round(nw * fit))}px`
  img.style.height = `${Math.max(1, Math.round(nh * fit))}px`
  return true
}

function place(anchor, pop) {
  if (!anchor || !anchor.isConnected || !pop || !pop.isConnected) return
  const r = anchor.getBoundingClientRect()
  const pw = pop.offsetWidth || 1
  const ph = pop.offsetHeight || 1
  const vw = window.innerWidth
  const vh = window.innerHeight
  const space = {
    right: vw - r.right - GAP - MARGIN,
    left: r.left - GAP - MARGIN,
    top: r.top - GAP - MARGIN,
    bottom: vh - r.bottom - GAP - MARGIN,
  }
  const need = { right: pw, left: pw, top: ph, bottom: ph }
  let dirs = ['right', 'left', 'top', 'bottom']
  const fitting = dirs.filter((d) => space[d] >= need[d])
  const pool = fitting.length ? fitting : dirs
  const side = pool.slice().sort((a, b) => space[b] - space[a] || dirs.indexOf(a) - dirs.indexOf(b))[0]

  let x = 0
  let y = 0
  if (side === 'right') {
    x = r.right + GAP
    y = r.top + r.height / 2 - ph / 2
  } else if (side === 'left') {
    x = r.left - GAP - pw
    y = r.top + r.height / 2 - ph / 2
  } else if (side === 'top') {
    x = r.left + r.width / 2 - pw / 2
    y = r.top - GAP - ph
  } else {
    x = r.left + r.width / 2 - pw / 2
    y = r.bottom + GAP
  }
  x = Math.max(MARGIN, Math.min(vw - MARGIN - pw, x))
  y = Math.max(MARGIN, Math.min(vh - MARGIN - ph, y))
  pop.style.left = `${Math.round(x)}px`
  pop.style.top = `${Math.round(y)}px`
  pop.dataset.side = side
}

function clearState(st, removeNow) {
  for (const fn of st.cleanup) { try { fn() } catch { /* 忽略 */ } }
  try { st.observer && st.observer.disconnect() } catch { /* 忽略 */ }
  try { st.anchor.classList.remove('is-open'); st.anchor.setAttribute('aria-expanded', 'false') } catch { /* 忽略 */ }
  if (removeNow) {
    st.pop.remove()
    return
  }
  st.pop.classList.add('is-closing')
  let done = false
  const finish = () => {
    if (done) return
    done = true
    st.pop.remove()
  }
  st.pop.addEventListener('animationend', finish, { once: true })
  setTimeout(finish, 150)
}

export function closeAvatarPreview(opts = {}) {
  if (!state) return
  const st = state
  state = null
  clearState(st, !!opts.immediate || reducedMotion())
}

export function toggleAvatarPreview(anchor, data) {
  if (!anchor || !anchor.isConnected) return
  if (state && state.anchor === anchor) {
    closeAvatarPreview()
    return
  }
  openAvatarPreview(anchor, data)
}

export function openAvatarPreview(anchor, data) {
  if (!anchor || !anchor.isConnected) return
  closeAvatarPreview({ immediate: true })
  // 兜底：清掉任何残留的浮层节点，保证始终只显示一个
  document.querySelectorAll('.dt-avatar-pop').forEach((n) => n.remove())

  const name = String((data && data.name) || '未命名')
  const role = String((data && data.role) || '')
  const cv = String((data && data.cv) || '')
  const image = String((data && data.image) || '')
  const kind = data && data.kind === 'staff' ? 'staff' : 'character'

  const media = h('div', { class: 'dt-av-media' })
  const pop = h('div', {
    class: 'dt-avatar-pop', role: 'dialog', 'aria-label': `${name} 头像原图`,
    'data-avatar-pop': kind, 'data-for': name,
  },
  media,
  h('div', { class: 'dt-av-meta' },
    h('div', { class: 'dt-av-name' }, name),
    role ? h('span', { class: 'dt-av-role' }, role) : null,
    cv ? h('div', { class: 'dt-av-cv' }, cv) : null))

  const showNoImage = () => {
    media.replaceChildren(h('div', { class: 'dt-av-noimg' }, '暂无图片'))
    place(anchor, pop)
  }

  if (image) {
    const img = h('img', {
      class: 'dt-av-img', src: image, alt: name, referrerpolicy: 'no-referrer',
      draggable: 'false',
    })
    let settled = false
    const settle = (ok) => {
      if (settled) return
      settled = true
      if (!ok) { showNoImage(); return }
      fitImage(img)
      place(anchor, pop)
    }
    img.addEventListener('load', () => settle(true))
    img.addEventListener('error', () => settle(false))
    media.appendChild(img)
    if (img.complete) settle(!!img.naturalWidth)
  } else {
    media.appendChild(h('div', { class: 'dt-av-noimg' }, '暂无图片'))
  }

  document.body.appendChild(pop)
  anchor.classList.add('is-open')
  anchor.setAttribute('aria-expanded', 'true')
  requestAnimationFrame(() => { if (state && state.pop === pop) place(anchor, pop) })

  const onDocClick = (e) => {
    if (!state) return
    const t = e.target
    if (!(t instanceof Element)) return
    if (state.pop.contains(t)) return
    if (t.closest('[data-avatar-trigger]')) return // 交给头像按钮自己切换 / 关闭
    closeAvatarPreview()
  }
  const onScroll = () => { if (state) closeAvatarPreview() }
  const onEscape = (e) => {
    if (!state || e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    const back = state.anchor
    closeAvatarPreview()
    try { if (back && back.isConnected) back.focus({ preventScroll: true }) } catch { /* 忽略 */ }
  }
  const onResize = () => { if (state) closeAvatarPreview() }
  const onHash = () => { if (state) closeAvatarPreview({ immediate: true }) }

  document.addEventListener('click', onDocClick, true)
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('keydown', onEscape, true)
  window.addEventListener('resize', onResize)
  window.addEventListener('hashchange', onHash)
  const main = document.getElementById('main')
  if (main) main.addEventListener('scroll', onScroll, { passive: true })

  const cleanup = [
    () => document.removeEventListener('click', onDocClick, true),
    () => document.removeEventListener('scroll', onScroll, true),
    () => window.removeEventListener('scroll', onScroll, true),
    () => window.removeEventListener('keydown', onEscape, true),
    () => window.removeEventListener('resize', onResize),
    () => window.removeEventListener('hashchange', onHash),
    () => { if (main) main.removeEventListener('scroll', onScroll) },
  ]

  // 详情页重渲染 / 路由切走导致锚点头像脱离文档时自动收起
  let observer = null
  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(() => {
      if (state && state.anchor && !state.anchor.isConnected) closeAvatarPreview({ immediate: true })
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }

  state = { anchor, pop, cleanup, observer }
  place(anchor, pop)
}