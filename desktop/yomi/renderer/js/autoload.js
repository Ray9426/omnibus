// 主滚动容器 #main 触底自动加载（2026-12-22 第五轮）
// 发现页（热门 / 排行 / 分类 / 标签）、搜索结果、详情页短评共用：不再渲染「加载更多」按钮，
// 滚到底部自动追加下一页；首屏内容撑不出滚动条时自动连续加载；失败后只显示重试按钮，
// 失败状态在用户离开底部（或手动重试）前不会自动连发，避免死循环。
const THRESHOLD = 120 // 距离底部多少像素内视为“到达底部”
const REARM = 80 // 失败后需向上滚离底部 THRESHOLD + REARM 像素才重新允许自动重试
const SCROLL_UP_REARM = 24 // 失败后向上滚 24px 即重新允许自动重试

let active = null // { key, spec, blocked, blockedTop, running }
let boundMain = null
let pending = false

function mainEl() {
  return typeof document !== 'undefined' ? document.getElementById('main') : null
}

function hasScrollbar() {
  const m = mainEl()
  return !!m && m.scrollHeight > m.clientHeight + 1
}

function distanceToBottom() {
  const m = mainEl()
  return m ? m.scrollHeight - m.scrollTop - m.clientHeight : Infinity
}

function onScroll() {
  const m = mainEl()
  if (!m || !active) return
  const dist = distanceToBottom()
  if (active.blocked) {
    // 失败后用户离开底部（向上滚）→ 重新允许自动加载；再次滚到底部会再次自动重试
    if (m.scrollTop < active.blockedTop - SCROLL_UP_REARM || dist > THRESHOLD + REARM) active.blocked = false
  }
  if (dist <= THRESHOLD && !active.blocked) scheduleAttempt()
}

export function initAutoLoad() {
  const m = mainEl()
  if (!m || m === boundMain) return
  boundMain = m
  m.addEventListener('scroll', onScroll, { passive: true })
}

// app.js 每次 render 开始时调用：路由变化时清掉上一页的自动加载注册
export function beginAutoLoadRender(routeKey) {
  initAutoLoad()
  if (active && active.key !== routeKey && !String(active.key).startsWith(routeKey + ':')) {
    // routeKey 为页面级前缀；发现 / 搜索 / 详情的注册 key 以 routeKey 开头（含标签 / 查询词），同页换标签由 register 覆盖
    active = null
  }
}

// 页面视图渲染时调用；同 key 重绘保留 blocked / running 状态，换标签 / 换关键词 / 换作品则重置
export function registerAutoLoad(key, spec) {
  initAutoLoad()
  if (!active || active.key !== key) {
    active = { key, spec, blocked: false, blockedTop: 0, running: false }
  } else {
    active.spec = spec
  }
}

// 手动点重试时解除失败锁
export function resetAutoLoadBlock() {
  if (active) {
    active.blocked = false
    active.blockedTop = 0
  }
}

function scheduleAttempt() {
  if (pending) return
  pending = true
  Promise.resolve().then(() => {
    pending = false
    attempt()
  })
}

async function attempt() {
  const a = active
  if (!a || a.running || a.blocked) return
  const spec = a.spec
  if (!spec || typeof spec.hasMore !== 'function' || !spec.hasMore()) return
  if (typeof spec.isLoading === 'function' && spec.isLoading()) return
  if (typeof spec.hasError === 'function' && spec.hasError()) {
    a.blocked = true
    a.blockedTop = mainEl() ? mainEl().scrollTop : 0
    return
  }
  if (hasScrollbar() && distanceToBottom() > THRESHOLD) return
  const before = typeof spec.itemCount === 'function' ? spec.itemCount() : 0
  a.running = true
  try {
    await spec.load()
  } catch {
    /* 页面自己的加载函数会记录 moreError；这里统一按 hasError 判断 */
  } finally {
    a.running = false
  }
  if (active !== a) return
  if (typeof spec.hasError === 'function' && spec.hasError()) {
    a.blocked = true
    a.blockedTop = mainEl() ? mainEl().scrollTop : 0
    return
  }
  const after = typeof spec.itemCount === 'function' ? spec.itemCount() : 0
  if (after <= before) {
    // 没有追加任何新内容却仍声称 hasMore：停住自动循环，避免无限请求
    if (typeof spec.hasMore === 'function' && spec.hasMore()) {
      a.blocked = true
      a.blockedTop = mainEl() ? mainEl().scrollTop : 0
    }
    return
  }
  // 首屏 / 缓存结果仍撑不出滚动条时继续自动加载，直到出现滚动条或没有更多
  if (typeof spec.hasMore === 'function' && spec.hasMore() && !hasScrollbar()) scheduleAttempt()
}

// 每次 render 替换完 DOM 后调用：首屏底部已在视口内且没有滚动条时自动续载
export function checkAutoLoadAfterRender() {
  initAutoLoad()
  if (!active || active.running || active.blocked) return
  const spec = active.spec
  if (!spec || typeof spec.hasMore !== 'function' || !spec.hasMore()) return
  if (typeof spec.isLoading === 'function' && spec.isLoading()) return
  if (typeof spec.hasError === 'function' && spec.hasError()) return
  if (!hasScrollbar()) scheduleAttempt()
}