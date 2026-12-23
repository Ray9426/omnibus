// 第十二轮：详情页模块化布局 —— 11 个模块的默认占位、顺序与开关；详情页（views/detail.js）与设置页（views/settings.js）共用。
// 占位单位：列 × 行；最多 4 列等宽，1 行 = 180px、块间距 16px（k 行 = 196k − 16 px）；每列不足 300px（内容区 < 1248px）时整页自动变单列。

export const DETAIL_GRID_COLS = 4
export const DETAIL_MAX_ROWS = 6

// 顺序即默认顺序：用户初稿 10 块 + 放送表（episodes）单独成块、默认排在本地后
export const DETAIL_BLOCKS = [
  { id: 'hero', name: '封面与标题', desc: '封面、标题与原名、评分行、开始阅读 / 下载 / 入库按钮', minC: 4, defC: 4, minR: 1, defR: 2 },
  { id: 'summary', name: '简介与标签', desc: '作品简介全文与题材标签', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'online', name: '在线内容源', desc: '在线源切换与所选源的章节列表', minC: 2, defC: 2, minR: 2, defR: 3 },
  { id: 'local', name: '本地下载', desc: '下载来源切换与已下载章节（本地扫描作品显示文件夹来源）', minC: 2, defC: 2, minR: 2, defR: 3 },
  { id: 'episodes', name: '放送表', desc: 'Bangumi 放送表与每集播出信息', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'manage', name: '库管理', desc: '状态、进度步进、评分、书签、R18、分类与 4 项元信息', minC: 2, defC: 2, minR: 2, defR: 3 },
  { id: 'info', name: '信息', desc: '作品资料表', minC: 1, defC: 2, minR: 1, defR: 2 },
  { id: 'chars', name: '角色', desc: '角色与声优，全量展示', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'staff', name: '制作人员', desc: '制作人员名单，全量展示', minC: 2, defC: 2, minR: 1, defR: 2 },
  { id: 'comments', name: '短评', desc: 'Bangumi 网页版短评，滚到底自动加载下一页', minC: 2, defC: 2, minR: 2, defR: 2 },
  { id: 'relations', name: '关联条目', desc: '关联作品卡片', minC: 1, defC: 2, minR: 1, defR: 2 },
]

const BY_ID = new Map(DETAIL_BLOCKS.map((b) => [b.id, b]))

export function detailBlockDef(id) {
  return BY_ID.get(id) || null
}

const clampInt = (v, a, b) => Math.max(a, Math.min(b, Math.round(Number(v))))

export function detailDefaultLayout() {
  return DETAIL_BLOCKS.map((b) => ({ id: b.id, on: true, c: b.defC, r: b.defR }))
}

// 把磁盘 / 设置里的原始值整理成完整合法的布局：未知 id 丢弃、缺的块按默认顺序补在末尾、越界占位夹回合法范围
export function normalizeDetailLayout(raw) {
  const src = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : null)
  if (!src) return detailDefaultLayout()
  const seen = new Set()
  const out = []
  for (const it of src) {
    const id = it && typeof it === 'object' ? String(it.id || '') : (typeof it === 'string' ? it : '')
    const def = BY_ID.get(id)
    if (!def || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      on: it && typeof it === 'object' ? it.on !== false : true,
      c: clampInt(it && typeof it === 'object' && it.c != null ? it.c : def.defC, def.minC, DETAIL_GRID_COLS),
      r: clampInt(it && typeof it === 'object' && it.r != null ? it.r : def.defR, def.minR, DETAIL_MAX_ROWS),
    })
  }
  for (const def of DETAIL_BLOCKS) {
    if (seen.has(def.id)) continue
    out.push({ id: def.id, on: true, c: def.defC, r: def.defR })
  }
  return out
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
    if (patch.c != null) next.c = clampInt(patch.c, def.minC, DETAIL_GRID_COLS)
    if (patch.r != null) next.r = clampInt(patch.r, def.minR, DETAIL_MAX_ROWS)
    return next
  })
}