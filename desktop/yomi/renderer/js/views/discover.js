// 发现页：热门 / 排行 / 分类 / 标签 / 新番时间表（仅动画）。数据来自当前元数据源（默认 Bangumi）。
import { h, SECTIONS, api, requestRender } from '../core.js'
import { icon } from '../icons.js'
import { C, currentMeta, metaName, sourceBar, workCard, workGridNode, workOf, shelfEntryFor, addedBadge, bindWorkLongPress, skeletonGrid, errorBlock, fmtCount, fmtScore, friendlyError } from '../catalog.js'
import { registerAutoLoad, resetAutoLoadBlock } from '../autoload.js'

const BASE_TABS = [
  { id: 'hot', label: '热门' },
  { id: 'rank', label: '排行' },
  { id: 'category', label: '分类' },
  { id: 'tag', label: '标签' },
  { id: 'archive', label: '季度归档' },
]
const ANIME_EXTRA = { id: 'schedule', label: '新番时间表' }
const SEASONS = [['WINTER', '冬'], ['SPRING', '春'], ['SUMMER', '夏'], ['FALL', '秋']]

function ensure(section) {
  const provider = currentMeta()
  let st = C.discover[section]
  if (!st || st.provider !== provider) {
    st = C.discover[section] = {
      provider, tab: 'hot', topic: '',
      items: [], page: 0, hasMore: false, loading: false, loaded: false, error: '', moreError: '', total: 0, note: '',
      facets: null, facetsLoading: false, facetsError: '',
      days: null, today: 0, schedLoaded: false, schedLoading: false, schedError: '', schedNote: '',
      archYear: new Date().getFullYear(), archSeason: 'WINTER', filterQ: '', minScore: 0,
    }
  }
  return st
}

async function loadList(section, { append = false } = {}) {
  const st = ensure(section)
  if (st.loading) return
  if (append && (!st.hasMore || st.moreError)) return
  const page = append ? st.page + 1 : 0
  const tab = st.tab
  const topic = tab === 'category' || tab === 'tag' ? st.topic : ''
  if (!append) { st.items = []; st.page = 0; st.hasMore = false; st.note = ''; st.loaded = false; st.error = ''; st.moreError = '' }
  else st.moreError = ''
  st.loading = true
  requestRender()
  try {
    const r = await api('catalog:discover', { provider: st.provider, mode: section, tab, topic, page })
    // 请求回来时用户可能已经切了标签页 / 数据源：只在状态没变时写入
    if (st.tab === tab && st.provider === currentMeta() && (tab !== 'category' && tab !== 'tag' || st.topic === topic)) {
      st.items = append ? [...st.items, ...(r.items || [])] : (r.items || [])
      st.page = page
      st.hasMore = !!r.hasMore
      st.total = r.total || st.items.length
      st.note = r.note || ''
      st.loaded = true
      st.error = ''
      st.moreError = ''
    }
  } catch (e) {
    if (st.tab === tab && st.provider === currentMeta() && (tab !== 'category' && tab !== 'tag' || st.topic === topic)) {
      // 追加失败只在底部显示重试按钮，已加载的卡片继续保留；首次加载失败仍用整块错误态
      if (append) st.moreError = friendlyError(e)
      else st.error = friendlyError(e)
      st.loaded = true
    }
  }
  st.loading = false
  requestRender()
}

async function loadArchive(section, { append = false } = {}) {
  const st = ensure(section)
  if (st.loading) return
  if (append && (!st.hasMore || st.moreError)) return
  const page = append ? st.page + 1 : 0
  const year = st.archYear, season = st.archSeason, provider = st.provider
  if (!append) { st.items = []; st.page = 0; st.hasMore = false; st.note = ''; st.loaded = false; st.error = ''; st.moreError = '' }
  else st.moreError = ''
  st.loading = true
  requestRender()
  try {
    const r = await api('catalog:archive', { provider, mode: section, year, season, page })
    if (st.tab === 'archive' && st.provider === currentMeta() && st.archYear === year && st.archSeason === season) {
      st.items = append ? [...st.items, ...(r.items || [])] : (r.items || [])
      st.page = page
      st.hasMore = !!r.hasMore
      st.total = (r.total || 0) + (append ? (st.total || 0) : 0)
      st.note = r.note || ''
      st.loaded = true
      st.error = ''
      st.moreError = ''
    }
  } catch (e) {
    if (st.tab === 'archive') {
      if (append) st.moreError = friendlyError(e); else st.error = friendlyError(e)
      st.loaded = true
    }
  }
  st.loading = false
  requestRender()
}

async function loadFacets(section) {
  const st = ensure(section)
  if (st.facets || st.facetsLoading) return
  st.facetsLoading = true
  st.facetsError = ''
  try {
    const f = await api('catalog:facets', { provider: st.provider, mode: section })
    st.facets = { categories: (f && f.categories) || [], tags: (f && f.tags) || [] }
  } catch (e) {
    st.facetsError = friendlyError(e)
  }
  st.facetsLoading = false
  requestRender()
}

async function loadSchedule(section) {
  const st = ensure(section)
  if (st.schedLoading) return
  st.schedLoading = true
  st.schedError = ''
  requestRender()
  try {
    const r = await api('catalog:schedule', { provider: st.provider, mode: 'anime' })
    if (st.provider === currentMeta()) {
      st.days = r.days || []
      st.today = r.today || 0
      st.schedNote = r.note || ''
      st.schedLoaded = true
    }
  } catch (e) {
    if (st.provider === currentMeta()) { st.schedError = friendlyError(e); st.schedLoaded = true }
  }
  st.schedLoading = false
  requestRender()
}

function setTab(section, tab) {
  const st = ensure(section)
  if (st.tab === tab) return
  st.tab = tab
  st.topic = ''
  st.items = []
  st.page = 0
  st.hasMore = false
  st.loaded = false
  st.error = ''
  st.moreError = ''
  st.note = ''
  resetAutoLoadBlock()
  requestRender()
}

function pickTopic(section, topic) {
  const st = ensure(section)
  st.topic = topic
  st.items = []
  st.page = 0
  st.hasMore = false
  st.loaded = false
  st.error = ''
  st.moreError = ''
  st.note = ''
  resetAutoLoadBlock()
  requestRender()
}

function retryTab(section) {
  const st = ensure(section)
  if (st.tab === 'schedule') { st.schedError = ''; st.schedLoaded = false } else { st.error = ''; st.moreError = ''; st.loaded = false }
  resetAutoLoadBlock()
  requestRender()
}

function moreStatusNode(section, st) {
  if (st.moreError) {
    return h('div', { class: 'dc-more is-error', 'data-auto-load': 'error' },
      h('button', {
        class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'more-retry',
        onclick: () => { st.moreError = ''; resetAutoLoadBlock(); loadList(section, { append: true }) },
      }, '重试'))
  }
  if (st.loading && st.items.length) {
    return h('div', { class: 'dc-more is-loading', 'data-auto-load': 'loading' },
      h('span', { class: 'dc-spinner', role: 'status', 'aria-label': '正在加载更多' }))
  }
  return null
}

function gridBlock(section, st) {
  if (st.error) return errorBlock(st.error, () => retryTab(section))
  if (st.loading && !st.items.length) return h('div', null, h('p', { class: 'dc-loading' }, `正在从 ${metaName(st.provider)} 加载…`), skeletonGrid(12))
  if (!st.items.length) {
    return h('div', { class: 'empty dc-state' }, icon('info', 22),
      h('div', { class: 'empty-title' }, '这里暂时没有内容'),
      h('div', { class: 'empty-sub' }, st.note || '换一个标签或稍后再试。'))
  }
  const ranked = st.tab === 'rank'
  const fq = String(st.filterQ || '').trim().toLowerCase()
  const minScore = Number(st.minScore) || 0
  const shown = st.items.filter((c) => {
    if (fq && !String(c.title || '').toLowerCase().includes(fq)) return false
    if (minScore > 0 && !(Number(c.score) >= minScore)) return false
    return true
  })
  const filterBar = h('div', { class: 'dc-filter', style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', margin: '6px 0 10px' } },
    h('input', {
      class: 'input ext-search', type: 'search', placeholder: '在结果中按标题筛选…', value: st.filterQ || '', 'data-role': 'dc-filter-q',
      oninput: (e) => { st.filterQ = e.target.value; requestRender() },
    }),
    h('div', { class: 'seg', role: 'group', 'aria-label': '按评分筛选' },
      ...[0, 7, 8, 8.5].map((v) => h('button', {
        class: 'seg-btn' + (minScore === v ? ' is-active' : ''), type: 'button', 'data-dc-score': String(v),
        onclick: () => { st.minScore = v; requestRender() },
      }, v === 0 ? '全部评分' : `≥ ${v}`))))
  if (!shown.length) {
    return h('div', null, filterBar,
      h('div', { class: 'empty dc-state' }, icon('filter', 22), h('div', { class: 'empty-title' }, '筛选后没有匹配的作品'),
        h('div', { class: 'empty-sub' }, '清空关键词或把评分门槛调低试试。')))
  }
  return h('div', null,
    filterBar,
    st.note ? h('div', { class: 'notice' }, icon('info', 16), h('span', null, st.note)) : null,
    (fq || minScore) ? h('p', { class: 'dc-note' }, `筛选后 ${shown.length} / ${st.items.length} 条`) : null,
    workGridNode(...shown.map((c, i) => workCard(c, { section, rank: ranked ? (c.rank != null ? c.rank : i + 1) : null }))),
    moreStatusNode(section, st))
}

function archiveBlock(section, st) {
  const y = st.archYear
  const years = Array.from({ length: 27 }, (_, i) => new Date().getFullYear() - i)
  const bar = h('div', { class: 'ext-inline-fields', style: { margin: '6px 0 10px', flexWrap: 'wrap' } },
    h('span', { class: 'ext-inline-label' }, '年份'),
    h('select', { class: 'input', 'data-role': 'arch-year', onchange: (e) => { st.archYear = Number(e.target.value); st.items = []; st.loaded = false; resetAutoLoadBlock(); requestRender() } },
      ...years.map((v) => h('option', { value: String(v), selected: v === y }, `${v} 年`))),
    h('span', { class: 'ext-inline-label' }, '季度'),
    h('div', { class: 'seg', role: 'group', 'aria-label': '季度' },
      ...SEASONS.map(([id, label]) => h('button', {
        class: 'seg-btn' + (st.archSeason === id ? ' is-active' : ''), type: 'button', 'data-arch-season': id,
        onclick: () => { st.archSeason = id; st.items = []; st.loaded = false; resetAutoLoadBlock(); requestRender() },
      }, `${label}番`))))
  return h('div', null, bar, gridBlock(section, st))
}

function topicBlock(section, st) {
  if (st.facetsError) return errorBlock(st.facetsError, () => { st.facetsError = ''; requestRender() })
  if (!st.facets) {
    loadFacets(section)
    return h('div', null, h('p', { class: 'dc-loading' }, '正在加载分类…'), h('div', { class: 'chips dc-topics' }, ...Array.from({ length: 8 }, () => h('span', { class: 'chip dc-chip-ph sk' }))))
  }
  const list = st.tab === 'category' ? st.facets.categories : st.facets.tags
  if (!list.length) {
    return h('div', { class: 'empty dc-state' }, icon('info', 22),
      h('div', { class: 'empty-title' }, `当前数据源（${metaName(st.provider)}）不支持${st.tab === 'category' ? '分类' : '标签'}筛选`),
      h('div', { class: 'empty-sub' }, '切到 Bangumi 或 AniList 可用；上方「数据源」可以直接换。'))
  }
  const chips = h('div', { class: 'chips dc-topics', role: 'group', 'aria-label': st.tab === 'category' ? '分类' : '标签' },
    ...list.map((x) => h('button', {
      class: 'chip' + (st.topic === x.id ? ' chip-active' : ''),
      type: 'button', 'data-topic': x.id, 'aria-pressed': st.topic === x.id ? 'true' : 'false',
      onclick: () => pickTopic(section, x.id),
    }, x.label)))
  if (!st.topic) {
    return h('div', null, chips,
      h('div', { class: 'empty dc-state' }, icon('discover', 22),
        h('div', { class: 'empty-title' }, st.tab === 'category' ? '选一个分类看看' : '选一个标签看看'),
        h('div', { class: 'empty-sub' }, `点上面的${st.tab === 'category' ? '分类' : '标签'}，下面会按热度列出${SECTIONS[section].label}作品。`)))
  }
  return h('div', null, chips, gridBlock(section, st))
}

function scheduleBlock(section, st) {
  if (st.schedError) return errorBlock(st.schedError, () => retryTab(section))
  if (st.schedLoading || !st.schedLoaded) {
    loadSchedule(section)
    return h('div', null,
      h('p', { class: 'dc-loading' }, `正在从 ${metaName(st.provider)} 加载本周新番时间表…`),
      h('div', { class: 'sched-grid' }, ...Array.from({ length: 7 }, () => h('div', { class: 'sched-col' },
        h('div', { class: 'sched-head' }, h('span', { class: 'sk', style: { width: '54px' } })),
        ...Array.from({ length: 3 }, () => h('div', { class: 'sched-item sched-ph' }))))))
  }
  if (st.schedNote) {
    return h('div', { class: 'empty dc-state' }, icon('info', 22),
      h('div', { class: 'empty-title' }, `当前数据源（${metaName(st.provider)}）没有新番时间表`),
      h('div', { class: 'empty-sub' }, st.schedNote))
  }
  const days = st.days || []
  if (!days.length) return h('div', { class: 'empty dc-state' }, h('div', { class: 'empty-title' }, '这周的时间表是空的'))

  const itemNode = (c) => {
    const sub = c.time
      ? `${c.time}${c.episode ? ` · 第 ${c.episode} 话` : ''}`
      : c.score != null ? `★ ${fmtScore(c.score)}` : (c.badge || '')
    // 长按封面加书架（2026-12-22 第三轮）：新番表的小封面同样支持；已在书架显示 ✓ 角标
    const work = workOf({ ...c, mode: 'anime' }, 'anime')
    const inShelf = !!shelfEntryFor(work)
    const cover = h('div', { class: 'sched-cover', title: inShelf ? '已在库' : null },
      h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(c.title || '?').slice(0, 1)),
      c.cover ? h('img', { src: c.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null,
      inShelf ? addedBadge() : null)
    const meta = h('div', { class: 'sched-meta' },
      h('div', { class: 'sched-title' }, c.title),
      h('div', { class: 'sched-sub' }, sub))
    const link = h('a', {
      class: 'sched-item', href: `#/${work.mode}/work/${c.provider}/${encodeURIComponent(c.id)}`,
      title: c.title, 'data-work': `${c.provider}-${c.id}`, 'data-in-shelf': inShelf ? '1' : null,
    }, cover, meta)
    bindWorkLongPress(link, work)
    return link
  }

  const dayNode = (d) => {
    const isToday = d.weekday === st.today
    const head = h('div', { class: 'sched-head' },
      h('span', { class: 'sched-day' }, d.label || `周${d.weekday}`),
      isToday ? h('span', { class: 'sched-today' }, '今天') : null,
      h('span', { class: 'sched-count' }, String(d.items.length)))
    const list = h('div', { class: 'sched-list' }, ...d.items.map(itemNode))
    return h('section', { class: 'sched-col' + (isToday ? ' is-today' : '') }, head, list)
  }

  return h('div', null,
    h('p', { class: 'dc-note' }, '按周一到周日排；当天那一列会有高亮。点封面进详情，可以直接加入追番。'),
    h('div', { class: 'sched-grid' }, ...days.map(dayNode)))
}

export function discoverView(section) {
  const sec = SECTIONS[section]
  const st = ensure(section)
  const tabs = section === 'anime' ? [...BASE_TABS, ANIME_EXTRA] : BASE_TABS

  // 触底自动加载：注册当前标签页列表（新番时间表保持原样，不参与自动加载）
  if (st.tab !== 'schedule') {
    registerAutoLoad(`discover:${section}:${st.provider}:${st.tab}:${st.topic}:${st.tab === 'archive' ? `${st.archYear}-${st.archSeason}` : ''}`, {
      hasMore: () => st.hasMore,
      isLoading: () => st.loading,
      hasError: () => !!st.moreError || !!st.error,
      itemCount: () => st.items.length,
      load: () => (st.tab === 'archive' ? loadArchive(section, { append: true }) : loadList(section, { append: true })),
    })
  }

  // 渲染时按当前标签页按需触发加载（最多触发一次，状态里有 loading / loaded 守卫）
  if (st.tab === 'schedule') {
    if (!st.schedLoaded && !st.schedLoading && !st.schedError) loadSchedule(section)
  } else if (st.tab === 'archive') {
    if (!st.loaded && !st.loading && !st.error) loadArchive(section)
  } else if (st.tab === 'category' || st.tab === 'tag') {
    if (!st.facets && !st.facetsLoading && !st.facetsError) loadFacets(section)
    else if (st.topic && !st.loaded && !st.loading && !st.error) loadList(section)
  } else if (!st.loaded && !st.loading && !st.error) {
    loadList(section)
  }

  let body
  if (st.tab === 'schedule') body = scheduleBlock(section, st)
  else if (st.tab === 'archive') body = archiveBlock(section, st)
  else if (st.tab === 'category' || st.tab === 'tag') body = topicBlock(section, st)
  else body = gridBlock(section, st)

  const ranked = st.tab === 'rank' && !st.loading && st.items.length > 0
  return h('div', { class: 'page discover-page', 'data-view': 'discover', 'data-section': section },
    h('div', { class: 'dc-head' },
      h('h1', { class: 'page-title' }, '发现'),
      sourceBar()),
    h('div', { class: 'chips dc-tabs', role: 'tablist', 'aria-label': '发现页板块' },
      ...tabs.map((t) => h('button', {
        class: 'chip' + (st.tab === t.id ? ' chip-active' : ''),
        type: 'button', role: 'tab', 'data-tab': t.id, 'aria-selected': st.tab === t.id ? 'true' : 'false',
        onclick: () => setTab(section, t.id),
      }, t.label))),
    body,
    ranked ? h('p', { class: 'dc-foot' }, `排行按 ${metaName(st.provider)} 的评分排名生成，只列有排名的条目；共 ${fmtCount(st.total)} 条。`) : null)
}