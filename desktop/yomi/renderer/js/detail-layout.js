// 第十五轮：移除「放送表」模块，共 8 个模块；在线内容源与本地下载为「在线 / 本地」左右双栏块。
// 高度按内容自适应：最低 120px，最高由「行」决定（1 行 = 180px、间距 16px，k 行 = 196k − 16 px），超出在块内滚动。
// 宽度仍为列 × 行网格：最多 4 列等宽；每列不足 300px（内容区 < 1248px）时整页自动变单列。

export const DETAIL_GRID_COLS = 4
export const DETAIL_MAX_ROWS = 6
export const DETAIL_MIN_ROWS = 1
export const DETAIL_MIN_HEIGHT = 120
export const DETAIL_LAYOUT_VERSION = 3

// 第 k 行的卡片最大高度（px）：1→180、2→376、3→572、4→768、5→964、6→1160
export function detailRowsPx(rows) {
  const r = Math.max(DETAIL_MIN_ROWS, Math.min(DETAIL_MAX_ROWS, Math.round(Number(rows) || 1)))
  return 196 * r - 16
}

// 顺序即默认顺序：hero、online+local 合并块、库管理、信息、角色、制作人员、短评、关联条目
export const DETAIL_BLOCKS = [
  { id: 'hero', name: '封面与标题', desc: '封面、标题与原名、评分行、简介与标签、库状态切换、开始阅读 / 下载 / 入库按钮', minC: 4, defC: 4, minR: 1, defR: 2 },
  { id: 'media', name: '在线 / 本地', desc: '左栏在线内容源切换与章节列表，右栏下载 / 本地来源切换与章节列表', minC: 2, defC: 4, minR: 1, defR: 2 },
  { id: 'manage', name: '库管理', desc: '进度步进、评分、书签、R18、分类与 4 项元信息', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'info', name: '信息', desc: '作品资料表', minC: 1, defC: 2, minR: 1, defR: 2 },
  { id: 'chars', name: '角色', desc: '角色与声优，全量展示', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'staff', name: '制作人员', desc: '制作人员名单，全量展示', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'comments', name: '短评', desc: 'Bangumi 网页版短评，滚到底自动加载下一页', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'relations', name: '关联条目', desc: '关联作品卡片', minC: 1, defC: 2, minR: 1, defR: 2 },
]

const BY_ID = new Map(DETAIL_BLOCKS.map((b) => [b.id, b]))

export function detailBlockDef(id) {
  return BY_ID.get(id) || null
}

const clampInt = (v, a, b, fallback = a) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : fallback
}

export function detailDefaultLayout() {
  return DETAIL_BLOCKS.map((b) => ({ id: b.id, on: true, c: b.defC, r: b.defR }))
}

const isCurrentFormat = (raw) => !!raw && typeof raw === 'object' && raw.v === DETAIL_LAYOUT_VERSION && Array.isArray(raw.items)

function normalizeCurrent(src) {
  const seen = new Set()
  const out = []
  for (const it of src) {
    const id = it && typeof it === 'object' ? String(it.id || '') : (typeof it === 'string' ? it : '')
    const def = BY_ID.get(id)
    if (!def || seen.has(id)) continue
    seen.add(id)
    const obj = it && typeof it === 'object' ? it : {}
    out.push({
      id,
      on: obj.on !== false,
      c: clampInt(obj.c != null ? obj.c : def.defC, def.minC, DETAIL_GRID_COLS, def.defC),
      r: clampInt(obj.r != null ? obj.r : def.defR, DETAIL_MIN_ROWS, DETAIL_MAX_ROWS, def.defR),
    })
  }
  for (const def of DETAIL_BLOCKS) {
    if (seen.has(def.id)) continue
    out.push({ id: def.id, on: true, c: def.defC, r: def.defR })
  }
  return out
}

// 旧存档（第十三轮及以前的数组 / 无版本 {items}）：保留顺序 / 开关 / 列宽，移除放送表，所有块行数重置为 2；
// online 与 local 合并为 media，位置取靠前的一个，任一开启则新块开启，列数固定 4。
function normalizeLegacy(src) {
  const seen = new Set()
  const out = []
  let hasMedia = false
  let mediaOn = false
  let mediaAt = -1
  for (const it of src) {
    const id = it && typeof it === 'object' ? String(it.id || '') : (typeof it === 'string' ? it : '')
    if (id === 'online' || id === 'local' || id === 'media') {
      hasMedia = true
      if (it && typeof it === 'object' ? it.on !== false : true) mediaOn = true
      if (mediaAt < 0) mediaAt = out.length
      continue
    }
    const def = BY_ID.get(id)
    if (!def || seen.has(id)) continue
    seen.add(id)
    const obj = it && typeof it === 'object' ? it : {}
    out.push({
      id,
      on: obj.on !== false,
      c: clampInt(obj.c != null ? obj.c : def.defC, def.minC, DETAIL_GRID_COLS, def.defC),
      r: 2,
    })
  }
  if (hasMedia) {
    out.splice(Math.max(0, Math.min(out.length, mediaAt < 0 ? out.length : mediaAt)), 0, { id: 'media', on: mediaOn, c: DETAIL_GRID_COLS, r: 2 })
  }
  for (const def of DETAIL_BLOCKS) {
    if (seen.has(def.id)) continue
    if (def.id === 'media' && hasMedia) continue
    out.push({ id: def.id, on: true, c: def.defC, r: 2 })
  }
  return out
}

// 把磁盘 / 设置里的原始值整理成完整合法的布局：
// - 当前格式 { v: 3, items }：未知 id（含已移除的 episodes）丢弃、缺的块按默认顺序补在末尾、越界占位夹回合法范围；
// - 第十四轮 v2 格式 { v: 2, items }：保留顺序 / 开关 / 列宽 / 最大行，仅丢弃 episodes 并补齐缺块；
// - 更早格式：一次性迁移（合并 online+local、移除 episodes、行数全部重置 2、列宽保留）。
export function normalizeDetailLayout(raw) {
  if (isCurrentFormat(raw)) return normalizeCurrent(raw.items)
  if (raw && typeof raw === 'object' && raw.v === 2 && Array.isArray(raw.items)) return normalizeCurrent(raw.items)
  if (Array.isArray(raw)) return normalizeLegacy(raw)
  if (raw && Array.isArray(raw.items)) return normalizeLegacy(raw.items)
  return detailDefaultLayout()
}

// 把 dragId 拖到 overId 的前 / 后（where: 'before' | 'after'），返回新数组；非法操作原样返回
export function moveDetailBlock(items, dragId, overId, where) {
  const list = Array.isArray(items) ? items : []
  if (!dragId || !overId || dragId === overId) return list
  const from = list.findIndex((x) => x.id === dragId)
  if (from < 0) return list
  const rest = list.map((x) => ({ ...x }))
  const [moved] = rest.splice(from, 1)
  let to = rest.findIndex((x) => x.id === overId)
  if (to < 0) return list
  if (where === 'after') to += 1
  rest.splice(to, 0, moved)
  return rest
}

// 改某块的开关 / 占位（列 c、行 r 夹回该块合法范围）
export function patchDetailBlock(items, id, patch) {
  const def = BY_ID.get(id)
  if (!def) return items
  return (items || []).map((x) => {
    if (x.id !== id) return x
    const next = { ...x }
    if (patch.on != null) next.on = !!patch.on
    if (patch.c != null) next.c = clampInt(patch.c, def.minC, DETAIL_GRID_COLS, x.c != null ? x.c : def.defC)
    if (patch.r != null) next.r = clampInt(patch.r, def.minR, DETAIL_MAX_ROWS, x.r != null ? x.r : def.defR)
    return next
  })
}