// 书架首页：封面优先的个人书架。在线收藏、本地导入、离线下载统一上架；
// 顶栏 添加 / 同步 / 就地搜索 / 四页签菜单（筛选 / 排序 / 显示 / 分组），每个板块独立记忆设置。
import { h, S, SECTIONS, api, toast, requestRender, go, mount, shelfFocus } from '../core.js'
import { icon } from '../icons.js'
import { attachLongPress } from '../catalog.js'
import {
  D, itemsOf, trackerInfo, runSync, syncSummary, friendlyError,
  STATUS_ORDER, statusLabel, unitLabel, loadShelf,
} from '../data.js'
import {
  SORT_OPTIONS, DISPLAY_MODES, DISPLAY_DEFAULT, FILTER_DEFAULT, GROUP_MODES,
  FREQ_OPTIONS, FREQ_LABEL, PUB_OPTIONS, PUB_LABEL, LANG_OPTIONS, LANG_LABEL, LANG_SHORT,
  SOURCE_BADGE, newCategoryId, normalizeView, shelfView, shelfCategories, saveShelfView, saveShelfCategories,
  effectiveLanguage, shelfFieldsFromDetail,
} from '../shelf-common.js'

// 书架闪屏修复（2026-12-22）：卡片入场动画只在「首次进入书架页」播放一次，页内控件触发的重渲染不再重放；
// panelOpenPrev 用来判断四页签菜单是「刚打开」还是「已打开后切页签 / 改选项」，后者不重放菜单入场动画。
const panelOpenPrev = {}

const UI = {}
function uiOf(section) {
  if (!UI[section]) {
    UI[section] = {
      panel: false, tab: 'filter', searchOpen: false, query: '', moreOpen: false,
      addOpen: false, catEdit: false, catDel: '', catInput: '', syncing: false, checking: false,
      ctx: null, randOrder: null, focusSearch: false, addError: '',
    }
  }
  return UI[section]
}

let escBound = false
function bindEsc() {
  if (escBound || typeof document === 'undefined') return
  escBound = true
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    let changed = false
    for (const u of Object.values(UI)) {
      if (u.ctx) { u.ctx = null; changed = true }
      else if (u.moreOpen) { u.moreOpen = false; changed = true }
      else if (u.addOpen) { u.addOpen = false; changed = true }
      else if (u.panel) {
        if (u.catEdit) { u.catEdit = false; u.catDel = '' } else u.panel = false
        changed = true
      }
    }
    if (changed) requestRender()
  })
}

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
const fmtTime = (t) => {
  if (!t) return '还没检查过'
  const d = new Date(t)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const pctOf = (progress, total) => (total > 0 ? Math.max(4, Math.min(100, Math.round((progress / total) * 100))) : 0)

function applyView(section, next) {
  saveShelfView(section, next).catch(() => {})
  requestRender()
}

function updateDItem(key, patch) {
  const item = (D.items || []).find((x) => x.key === key)
  if (item) Object.assign(item, patch)
}

function fieldsOfDetail(d) {
  return shelfFieldsFromDetail(d)
}

// ---------------------------------------------------------------------------------------------------------------
// 数据装饰：把库条目 + 更新元数据 + 离线下载 + 分类设置合并成书架卡片模型
// ---------------------------------------------------------------------------------------------------------------

function downloadsOf(section, item) {
  const works = ((D.downloads && D.downloads.works) || []).filter((w) => w && w.mode === section)
  const out = []
  for (const w of works) {
    if (w.workKey && w.workKey === item.key) out.push(w)
    else if (item.origin === 'offline' && String(w.id) === String(item.mediaId)) out.push(w)
    else if (item.src === 'offline' && String(w.id) === String(item.mediaId)) out.push(w)
  }
  return out
}

function decorateItem(section, item, view, allCats) {
  const dls = downloadsOf(section, item)
  const dlDone = dls.reduce((n, w) => n + (Number(w.done) || 0), 0)
  const dlTotal = dls.reduce((n, w) => n + (Number(w.total) || 0), 0)
  const dlActive = dls.reduce((n, w) => n + (Number(w.active) || 0), 0)
  const dlLatest = dls.reduce((n, w) => Math.max(n, Number(w.updatedAt) || 0), 0)
  const upd = (D.updateWorks && D.updateWorks[item.key]) || null
  const knownTotal = Math.max(Number(item.total) || 0, Number(upd && upd.chapterCount) || 0)
  const progress = Math.max(0, Number(item.progress) || 0)
  const unread = knownTotal > 0 ? Math.max(0, knownTotal - progress) : 0
  const hasUnread = unread > 0 || (knownTotal === 0 && progress === 0 && item.status !== 'completed')
  const readBefore = progress > 0 || !!item.resume || !!item.lastReadAt || item.status === 'completed'
  const origin = item.origin || (item.src === 'local' ? 'manual' : item.src === 'offline' ? 'offline' : 'tracker')
  const isLocal = origin === 'local'
  const isOfflineOnly = origin === 'offline' || item.src === 'offline'
  const sources = new Set()
  if (isLocal) sources.add('local')
  else if (isOfflineOnly) sources.add('offline')
  else sources.add('online')
  if (dlDone > 0 || dlTotal > 0) sources.add('offline')
  const manualCats = allCats.filter((c) => (item.categories || []).includes(c.id))
  const autoTags = Array.isArray(item.tags) ? item.tags : []
  const catChips = [
    ...manualCats.map((c) => ({ token: 'id:' + c.id, name: c.name, hidden: !!c.hidden, manual: true })),
    ...autoTags.map((t) => ({ token: 'tag:' + t, name: String(t), hidden: false, manual: false })),
  ]
  const visibleCatChips = view.display.hiddenCategory ? catChips : catChips.filter((c) => !c.hidden)
  const newChapters = Array.isArray(upd && upd.newChapters) ? upd.newChapters : []
  const lang = effectiveLanguage(item)
  const haystack = [item.title, item.titleNative, ...manualCats.map((c) => c.name), ...autoTags].join(' ').toLowerCase()
  return {
    item, key: item.key, section,
    title: item.title || '未命名',
    cover: item.cover || '',
    mode: item.mode,
    origin, isLocal, isOfflineOnly, sources,
    dl: { works: dls, done: dlDone, total: dlTotal, active: dlActive, latest: dlLatest },
    upd, newChapters,
    knownTotal, progress, unread, hasUnread, readBefore,
    pub: item.publicationStatus || 'unknown',
    r18: !!item.r18,
    bookmarked: !!item.bookmarked,
    updateFreq: item.updateFreq || 'default',
    customFreq: !!item.updateFreq && item.updateFreq !== 'default',
    lang,
    catChips, visibleCatChips,
    haystack,
    lastReadAt: Number(item.lastReadAt) || 0,
    resumeAt: Number(item.resume && item.resume.at) || 0,
  }
}

function decorateSection(section, view) {
  const allCats = shelfCategories(section)
  return itemsOf(section).map((item) => decorateItem(section, item, view, allCats))
}

// ---------------------------------------------------------------------------------------------------------------
// 筛选 / 搜索 / 排序 / 分组
// ---------------------------------------------------------------------------------------------------------------

function passesFilters(d, f, query) {
  if (query) {
    const q = query.trim().toLowerCase()
    if (q && !d.haystack.includes(q)) return false
  }
  if (f.downloaded && d.dl.done <= 0) return false
  if (f.unread && !d.hasUnread) return false
  if (f.read && !d.readBefore) return false
  if (f.bookmarked && !d.bookmarked) return false
  if (f.completed && d.pub !== 'completed') return false
  if (f.customFreq && !d.customFreq) return false
  if (f.r18 === 'only' && !d.r18) return false
  if (f.r18 === 'exclude' && d.r18) return false
  if (f.categories && f.categories.length) {
    const tokens = new Set(d.visibleCatChips.map((c) => c.token))
    if (!d.visibleCatChips.length) tokens.add('none')
    if (!f.categories.some((t) => tokens.has(t))) return false
  }
  return true
}

function passesGroup(d, group, sel) {
  if (!sel || !sel.length) return true
  if (group === 'status') return sel.includes(d.item.status)
  if (group === 'source') return Array.from(d.sources).some((s) => sel.includes(s))
  if (group === 'category') {
    const tokens = d.visibleCatChips.map((c) => c.token)
    if (!tokens.length) return sel.includes('none')
    return tokens.some((t) => sel.includes(t))
  }
  return true
}

function sortValue(d, sort) {
  switch (sort) {
    case 'chapters': return d.knownTotal || 0
    case 'recent': return Math.max(d.lastReadAt, d.resumeAt)
    case 'checked': return Number(d.upd && d.upd.lastCheckedAt) || 0
    case 'unread': return d.unread
    case 'workUpdated': return Number(d.upd && d.upd.updatedAt) || Number(d.item.updatedAt) || 0
    case 'chapterFetched': return Math.max(Number(d.dl.latest) || 0, Number(d.upd && d.upd.lastCheckedAt) || 0)
    case 'addedAt': return Number(d.item.addedAt) || 0
    default: return 0
  }
}

function sortDecorated(list, view, ui) {
  if (view.sort === 'random') {
    if (!Array.isArray(ui.randOrder)) {
      const keys = decorateSection(view._section, view).map((d) => d.key)
      for (let i = keys.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[keys[i], keys[j]] = [keys[j], keys[i]]
      }
      ui.randOrder = keys
    }
    const pos = new Map(ui.randOrder.map((k, i) => [k, i]))
    return list.slice().sort((a, b) => (pos.get(a.key) ?? 1e9) - (pos.get(b.key) ?? 1e9))
  }
  const dir = view.sortDir === 'asc' ? 1 : -1
  return list.slice().sort((a, b) => {
    let cmp = 0
    if (view.sort === 'name') cmp = collator.compare(a.title, b.title)
    else cmp = sortValue(a, view.sort) - sortValue(b, view.sort)
    if (cmp === 0) cmp = (Number(b.item.addedAt) || 0) - (Number(a.item.addedAt) || 0)
    return cmp * dir
  })
}

function groupValuesFor(section, list, view) {
  if (view.group === 'status') {
    return STATUS_ORDER.map((st) => ({ value: st, label: statusLabel(st, section) }))
  }
  if (view.group === 'source') {
    return [
      { value: 'online', label: '在线收藏' },
      { value: 'local', label: '本地导入' },
      { value: 'offline', label: '离线下载' },
    ]
  }
  const cats = shelfCategories(section)
    .filter((c) => view.display.hiddenCategory || !c.hidden)
    .map((c) => ({ value: 'id:' + c.id, label: c.name }))
  const tagCount = new Map()
  for (const d of list) for (const t of (d.item.tags || [])) tagCount.set(t, (tagCount.get(t) || 0) + 1)
  const tags = Array.from(tagCount.entries())
    .sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))
    .slice(0, 60)
    .map(([t]) => ({ value: 'tag:' + t, label: t }))
  const out = [...cats, ...tags]
  if (list.some((d) => d.visibleCatChips.length === 0)) out.push({ value: 'none', label: '未分类' })
  return out
}

function filterCategoryTokens(section, list, view) {
  const cats = shelfCategories(section)
    .filter((c) => view.display.hiddenCategory || !c.hidden)
    .map((c) => ({ token: 'id:' + c.id, label: c.name }))
  const tagCount = new Map()
  for (const d of list) for (const t of (d.visibleCatChips.filter((c) => !c.manual).map((c) => c.name))) tagCount.set(t, (tagCount.get(t) || 0) + 1)
  const tags = Array.from(tagCount.entries())
    .sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))
    .slice(0, 40)
    .map(([t]) => ({ token: 'tag:' + t, label: t }))
  const out = [...cats, ...tags]
  if (list.some((d) => d.visibleCatChips.length === 0)) out.push({ token: 'none', label: '未分类' })
  return out
}

function activeFilterCount(f) {
  let n = 0
  for (const k of ['downloaded', 'unread', 'read', 'bookmarked', 'completed', 'customFreq']) if (f[k]) n++
  if (f.r18 && f.r18 !== 'any') n++
  if (Array.isArray(f.categories)) n += f.categories.length
  return n
}

// ---------------------------------------------------------------------------------------------------------------
// 路由拼装
// ---------------------------------------------------------------------------------------------------------------

function detailHref(d) {
  const it = d.item
  if (it.src === 'local') return `#/${it.mode}/work/local/${encodeURIComponent(it.mediaId)}`
  if (it.src === 'offline') return `#/${it.mode}/work/offline/${encodeURIComponent(it.mediaId)}`
  return `#/${it.mode}/work/${encodeURIComponent(it.src)}/${encodeURIComponent(it.mediaId)}`
}

function playRoute(d) {
  const it = d.item
  const act = it.mode === 'anime' ? 'watch' : 'read'
  if (it.src === 'local') return `#/${it.mode}/${act}/local/${encodeURIComponent(it.mediaId)}`
  if (it.src === 'offline') return `#/${it.mode}/${act}/offline/${encodeURIComponent(it.mediaId)}`
  if (['bangumi', 'anilist', 'mal'].includes(it.src)) return `#/${it.mode}/${act}/${it.src}/${encodeURIComponent(it.mediaId)}`
  return ''
}

function sourceBadgeOf(d, view) {
  if (!view.display.sourceIcon) return null
  const it = d.item
  if (d.origin === 'local') {
    if (view.display.localSource) return null
    return { text: '本', title: '本地导入' }
  }
  if (it.src === 'offline') return { text: '离', title: '离线下载' }
  if (it.src === 'bangumi') return { text: 'B', title: 'Bangumi' }
  if (it.src === 'anilist') return { text: 'A', title: 'AniList' }
  if (it.src === 'mal') return { text: 'M', title: 'MyAnimeList' }
  return { text: '手', title: '手动添加' }
}

function cardNode(section, d, view, idx, ui) {
  const it = d.item
  const href = detailHref(d)
  const pRoute = playRoute(d)
  const disp = view.display
  const cover = h('div', { class: 'sh-cover' },
    d.cover
      ? h('img', { src: d.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } })
      : null,
    h('span', { class: 'sh-cover-ph', 'aria-hidden': 'true' }, String(d.title || '?').slice(0, 1)))

  const left = h('div', { class: 'sh-badges-left' })
  if (d.newChapters.length) {
    left.append(h('span', { class: 'sh-badge sh-badge-upd', title: `新增 ${d.newChapters.length} ${unitLabel(section)}` }, `新${d.newChapters.length}`))
  }
  if (disp.unreadCount && d.unread > 0) {
    left.append(h('span', { class: 'sh-badge sh-badge-unread', title: `未读 ${d.unread} ${unitLabel(section)}` }, String(d.unread)))
  }
  if (disp.downloadedCount && d.dl.done > 0) {
    left.append(h('span', { class: 'sh-badge sh-badge-dl', title: `已下载 ${d.dl.done} 项` }, `↓${d.dl.done}`))
  }

  const right = h('div', { class: 'sh-badges-right' })
  if (disp.language || disp.languageIcon) {
    const label = disp.languageIcon
      ? (LANG_SHORT[d.lang] || '文')
      : (LANG_LABEL[d.lang] || '未知')
    right.append(h('span', { class: 'sh-badge sh-badge-lang', title: `${LANG_LABEL[d.lang] || '其他'}语言` }, label))
  }
  if (disp.localSource && d.origin === 'local') {
    right.append(h('span', { class: 'sh-badge sh-badge-local', title: '本地导入' }, '本地'))
  }
  const sb = sourceBadgeOf(d, view)
  if (sb) right.append(h('span', { class: `sh-badge sh-badge-src sh-src-${it.src || 'manual'}`, title: sb.title }, sb.text))
  if (d.r18) right.append(h('span', { class: 'sh-badge sh-badge-r18', title: 'R18 / 色情标记' }, 'R18'))

  const menuBtn = h('button', {
    class: 'sh-card-menu', type: 'button', title: '作品快捷菜单', 'aria-label': `打开「${d.title}」快捷菜单`,
    'data-act': 'card-menu',
    onclick: (e) => {
      e.stopPropagation()
      const r = e.currentTarget.getBoundingClientRect()
      ui.ctx = { key: d.key, x: Math.max(8, Math.min(window.innerWidth - 224, r.right - 204)), y: Math.min(window.innerHeight - 330, r.bottom + 6), sub: '', confirm: false }
      requestRender()
    },
  }, icon('more', 16))

  right.append(menuBtn)
  cover.append(left, right)

  // 分类标签
  let catsEl = null
  if (disp.categoryTag && d.visibleCatChips.length) {
    const shown = d.visibleCatChips.slice(0, 2)
    catsEl = h('div', { class: 'sh-cats' },
      ...shown.map((c) => h('span', { class: `sh-cat${c.manual ? ' is-manual' : ''}` }, c.name)),
      d.visibleCatChips.length > 2 ? h('span', { class: 'sh-cat is-more' }, `+${d.visibleCatChips.length - 2}`) : null)
  }

  const progPct = pctOf(d.progress, d.knownTotal)
  cover.append(
    h('div', { class: 'sh-cover-foot' },
      h('div', { class: 'sh-title', title: d.title }, d.title),
      catsEl,
      progPct ? h('div', { class: 'sh-prog' }, h('span', { style: { width: `${progPct}%` } })) : null),
    disp.continueBtn && pRoute
      ? h('button', {
        class: 'sh-cont', type: 'button', title: section === 'anime' ? '继续观看' : '继续阅读',
        'data-act': 'continue', 'aria-label': section === 'anime' ? `继续观看 ${d.title}` : `继续阅读 ${d.title}`,
        onclick: (e) => { e.stopPropagation(); go(pRoute) },
      }, icon(section === 'anime' ? 'play' : 'book', 17))
      : null)

  const updText = d.newChapters.length
    ? `更新到第 ${d.upd.chapterCount} ${unitLabel(section)}（新增 ${d.newChapters.length}）`
    : (d.upd && d.upd.lastCheckedAt ? `上次检查 ${fmtTime(d.upd.lastCheckedAt)}` : '')
  const metaBits = [
    statusLabel(it.status, section),
    `${d.progress}${d.knownTotal ? ` / ${d.knownTotal}` : ''} ${unitLabel(section)}`,
    d.dl.done > 0 ? `已下载 ${d.dl.done}` : '',
    updText,
  ].filter(Boolean)

  const card = h('article', {
    class: 'sh-card', tabindex: '0', role: 'button', 'data-key': d.key, 'data-origin': d.origin, 'data-status': it.status,
    'aria-label': `${d.title}，${metaBits[0]}`,
    onclick: () => go(href),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(href) } },
    oncontextmenu: (e) => {
      e.preventDefault()
      ui.ctx = { key: d.key, x: Math.max(8, Math.min(window.innerWidth - 230, e.clientX)), y: Math.max(8, Math.min(window.innerHeight - 360, e.clientY)), sub: '', confirm: false }
      requestRender()
    },
  }, cover, h('div', { class: 'sh-list-meta' },
    h('span', { class: 'sh-list-title', title: d.title }, d.title),
    h('span', { class: 'sh-list-sub' }, metaBits.join(' · '))))
  card.style.setProperty('--i', String(Math.min(idx, 20)))
  // 长按封面（2026-12-22 第三轮）：书架卡片长按 = 右键，呼出现有完整快捷菜单（查看详情 / 继续 / 进度 +1 / 改状态 / 书签 / 归类 / 移出）
  attachLongPress(card, {
    onTrigger: ({ x, y }) => {
      ui.ctx = { key: d.key, x: Math.max(8, Math.min(window.innerWidth - 230, x)), y: Math.max(8, Math.min(window.innerHeight - 360, y)), sub: '', confirm: false }
      requestRender()
    },
  })
  return card
}

// ---------------------------------------------------------------------------------------------------------------
// 结果区（分组标签排 + 网格 / 空态）
// ---------------------------------------------------------------------------------------------------------------

function buildResults(section, view, ui, animate = false) {
  const viewWithSec = { ...view, _section: section }
  const all = decorateSection(section, view)
  const filtered = all.filter((d) => passesFilters(d, view.filters, ui.query))
  const groupValues = groupValuesFor(section, all, view)
  const beforeGroup = filtered
  const shown = sortDecorated(filtered.filter((d) => passesGroup(d, view.group, view.groupSel)), viewWithSec, ui)

  // 每个分组标签的作品数（按当前搜索 + 筛选后统计，不受当前分组勾选影响）
  const counts = new Map()
  for (const v of groupValues) counts.set(v.value, beforeGroup.filter((d) => passesGroup(d, view.group, [v.value])).length)
  counts.set('__all__', beforeGroup.length)

  const chips = []
  const allActive = !Array.isArray(view.groupSel) || view.groupSel.length === 0
  chips.push(h('button', {
    class: `sh-gchip${allActive ? ' is-active' : ''}`, type: 'button', 'data-group': '__all__',
    'aria-pressed': allActive ? 'true' : 'false',
    onclick: () => {
      view.groupSel = []
      applyView(section, view)
    },
  }, '全部', view.display.workCount ? h('span', { class: 'sh-gcount' }, String(counts.get('__all__') || 0)) : null))
  for (const v of groupValues) {
    const active = Array.isArray(view.groupSel) && view.groupSel.includes(v.value)
    chips.push(h('button', {
      class: `sh-gchip${active ? ' is-active' : ''}`, type: 'button', 'data-group': v.value,
      'aria-pressed': active ? 'true' : 'false',
      title: v.label,
      onclick: () => {
        const list = Array.isArray(view.groupSel) ? [...view.groupSel] : []
        const i = list.indexOf(v.value)
        if (i >= 0) list.splice(i, 1)
        else list.push(v.value)
        view.groupSel = list
        applyView(section, view)
      },
    }, v.label, view.display.workCount ? h('span', { class: 'sh-gcount' }, String(counts.get(v.value) || 0)) : null))
  }
  const groupBar = h('div', { class: 'sh-groups', role: 'group', 'aria-label': '分组标签（可多选合并）' }, ...chips)

  if (!shown.length) {
    const hasBase = all.length > 0
    const hasConds = activeFilterCount(view.filters) > 0 || !!ui.query || (view.groupSel && view.groupSel.length > 0)
    if (!hasBase) {
      const { active, provider } = trackerInfo()
      const empty = h('div', { class: 'shelf-empty', 'data-state': 'empty-shelf' },
        h('div', { class: 'shelf-empty-ico' }, icon('shelf', 34)),
        h('div', { class: 'shelf-empty-title' }, `这个板块的书架还是空的`),
        h('div', { class: 'shelf-empty-sub' }, `把在追的${SECTIONS[section].label}加进来，或者导入本地文件、同步追踪站收藏，都会出现在这里。`),
        h('div', { class: 'shelf-empty-actions' },
          h('button', { class: 'btn btn-accent', type: 'button', onclick: () => go(`#/${section}/discover`) }, icon('discover', 16), h('span', null, '去发现')),
          h('button', { class: 'btn btn-soft', type: 'button', 'data-act': 'empty-add', onclick: () => { ui.addOpen = true; requestRender() } }, icon('plus', 16), h('span', null, '添加作品')),
          h('button', { class: 'btn btn-soft', type: 'button', onclick: () => go(`#/${section}/local`) }, icon('local', 16), h('span', null, '去本地导入'))),
        h('div', { class: 'shelf-empty-hint' },
          active !== 'local' && provider && provider.connected
            ? '后台会自动同步你已连接追踪站的收藏。'
            : '也可以先到设置里连接 Bangumi / AniList / MyAnimeList，把在线收藏同步进来。',
          h('button', { class: 'sh-link', type: 'button', onclick: () => go('#/settings') }, '去设置 →')))
      return [groupBar, empty]
    }
    const empty = h('div', { class: 'empty shelf-filter-empty', 'data-state': 'empty-filter' },
      icon('search', 28),
      h('h3', { class: 'empty-title' }, '当前条件下没有作品'),
      h('p', { class: 'empty-sub' }, hasConds ? '作品还在书架里，只是被筛选、分组或搜索藏起来了。' : '这个分组标签下暂时没有作品。'),
      h('div', { class: 'shelf-empty-actions' },
        h('button', {
          class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'reset-all',
          onclick: () => {
            view.filters = JSON.parse(JSON.stringify(FILTER_DEFAULT))
            view.groupSel = []
            ui.query = ''
            applyView(section, view)
          },
        }, '清空筛选与搜索'),
        view.groupSel && view.groupSel.length
          ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => { view.groupSel = []; applyView(section, view) } }, '只看全部')
          : null))
    return [groupBar, empty]
  }

  const grid = h('div', {
    class: `shelf-grid is-${view.mode}${view.cols > 0 && view.mode !== 'list' ? ' is-fixed-cols' : ''}${animate ? ' is-enter' : ''}`,
    'data-mode': view.mode, 'data-count': String(shown.length),
  })
  if (view.cols > 0 && view.mode !== 'list') grid.style.setProperty('--cols', String(view.cols))
  shown.forEach((d, i) => grid.append(cardNode(section, d, view, i, ui)))
  return [groupBar, grid]
}

// ---------------------------------------------------------------------------------------------------------------
// 顶栏：标题 / 添加 / 同步 / 搜索（就地展开）/ 漏斗 / 更多
// ---------------------------------------------------------------------------------------------------------------

function headerNode(section, view, ui, updateResults) {
  const { active, provider } = trackerInfo()
  const showSync = active !== 'local'
  const searchOpen = !!ui.searchOpen

  if (searchOpen) {
    let inputEl
    let searchActions
    const moreWrap = h('div', { class: 'sh-more-wrap' })
    if (ui.moreOpen) {
      moreWrap.append(h('div', { class: 'sh-menu-backdrop', onclick: () => { ui.moreOpen = false; requestRender() } }))
      const syncItem = showSync
        ? h('button', { class: 'sh-menu-item', type: 'button', onclick: () => { ui.moreOpen = false; doSync(section, ui) } }, icon('refresh', 16), h('span', null, ui.syncing ? '同步中…' : '同步'))
        : null
      moreWrap.append(h('div', { class: 'sh-dropdown', role: 'menu' },
        h('button', { class: 'sh-menu-item', type: 'button', onclick: () => { ui.moreOpen = false; ui.addOpen = true; requestRender() } }, icon('plus', 16), h('span', null, '添加作品')),
        syncItem,
        h('button', { class: 'sh-menu-item', type: 'button', onclick: () => { ui.moreOpen = false; doCheckUpdates(section, ui) } }, icon('bell', 16), h('span', null, ui.checking ? '检查更新中…' : '检查更新')),
        h('button', { class: 'sh-menu-item', type: 'button', onclick: () => { ui.moreOpen = false; resetAll() } }, icon('refresh', 16), h('span', null, '重置筛选与搜索'))))
    }
    moreWrap.prepend(h('button', { class: 'sh-icon-btn', type: 'button', title: '更多', 'aria-label': '更多操作', 'aria-expanded': ui.moreOpen ? 'true' : 'false', onclick: () => { ui.moreOpen = !ui.moreOpen; requestRender() } }, icon('more', 18)))

    searchActions = h('div', { class: 'sh-head-actions' },
      h('button', {
        class: 'sh-icon-btn sh-filter-btn' + (ui.panel ? ' is-active' : ''), type: 'button', title: '筛选 / 排序 / 显示 / 分组',
        'aria-label': '打开筛选菜单', 'aria-expanded': ui.panel ? 'true' : 'false',
        onclick: () => { ui.panel = !ui.panel; if (ui.panel) ui.tab = ui.tab || 'filter'; requestRender() },
      }, icon('filter', 18)),
      moreWrap)

    const backBtn = h('button', {
      class: 'sh-icon-btn sh-search-back', type: 'button', title: '返回书架', 'aria-label': '退出搜索',
      onclick: () => { ui.searchOpen = false; ui.query = ''; ui.moreOpen = false; updateResults(); requestRender() },
    }, icon('left', 19))
    inputEl = h('input', {
      class: 'sh-search-input', type: 'search', placeholder: '搜索…', autocomplete: 'off', spellcheck: 'false',
      value: ui.query, 'aria-label': '在当前书架中搜索',
      oninput: (e) => { ui.query = e.target.value; updateResults() },
    })
    if (ui.focusSearch) {
      ui.focusSearch = false
      setTimeout(() => { try { inputEl.focus(); inputEl.select() } catch { /* 忽略 */ } }, 0)
    }
    return h('div', { class: 'sh-head sh-head-search' },
      h('div', { class: 'sh-head-left sh-search-wrap' }, backBtn, inputEl),
      searchActions)
  }

  function resetAll() {
    view.filters = JSON.parse(JSON.stringify(FILTER_DEFAULT))
    view.groupSel = []
    ui.query = ''
    ui.catEdit = false
    applyView(section, view)
  }

  const left = h('div', { class: 'sh-head-left' },
    h('h1', { class: 'sh-title' }, '书架'),
    h('span', { class: 'sh-total' + (view.display.workCount ? '' : ' is-hidden'), 'data-work-count': '1' }, ''),
    view.display.workCount ? h('span', { class: 'sh-mode-note' }, DISPLAY_MODES.find((m) => m.id === view.mode)?.label || '') : null)

  const syncBtn = showSync
    ? h('button', {
      class: 'btn btn-soft btn-sm sh-sync-btn', type: 'button', 'data-act': 'sync', disabled: ui.syncing,
      title: provider && provider.connected ? `与 ${provider.name} 同步` : '尚未连接追踪账号，点此查看提示',
      onclick: () => doSync(section, ui),
    }, icon('refresh', 15), h('span', null, ui.syncing ? '同步中…' : '同步'))
    : null

  const searchBtn = h('button', {
    class: 'sh-icon-btn', type: 'button', title: '搜索书架', 'aria-label': '搜索当前书架', 'data-act': 'open-search',
    onclick: () => { ui.searchOpen = true; ui.query = ''; ui.focusSearch = true; ui.panel = false; ui.moreOpen = false; requestRender() },
  }, icon('search', 18))

  const filterBtn = h('button', {
    class: 'sh-icon-btn sh-filter-btn' + (ui.panel ? ' is-active' : ''), type: 'button', title: '筛选 / 排序 / 显示 / 分组',
    'aria-label': '打开筛选菜单', 'aria-expanded': ui.panel ? 'true' : 'false', 'data-act': 'open-menu',
    onclick: () => { ui.panel = !ui.panel; if (ui.panel) ui.tab = ui.tab || 'filter'; requestRender() },
  }, icon('filter', 18))
  const af = activeFilterCount(view.filters)
  if (af > 0) filterBtn.append(h('span', { class: 'sh-fdot', title: `已启用 ${af} 项筛选` }))

  const actions = h('div', { class: 'sh-head-actions' },
    h('button', {
      class: 'btn btn-accent btn-sm sh-add-btn', type: 'button', 'data-act': 'add-work',
      onclick: () => { ui.addOpen = true; ui.addError = ''; ui.panel = false; requestRender() },
    }, icon('plus', 15), h('span', null, '添加作品')),
    syncBtn,
    searchBtn,
    filterBtn)

  return h('div', { class: 'sh-head' }, left, actions)
}

async function doSync(section, ui) {
  if (ui.syncing) return
  const { active, provider } = trackerInfo()
  if (active === 'local') { toast('当前是本地模式，没有连接追踪站；可到设置里连接 Bangumi / AniList / MAL'); return }
  if (!provider || !provider.connected) { toast(`还没有连接 ${provider?.name || '追踪站'} 账号，请到设置里连接`); return }
  ui.syncing = true
  requestRender()
  try {
    const rep = await runSync()
    await loadShelf()
    toast(syncSummary(rep, provider.name))
  } catch (e) {
    toast(`同步失败：${friendlyError(e)}`)
  } finally {
    ui.syncing = false
    requestRender()
  }
}

async function doCheckUpdates(section, ui) {
  if (ui.checking) return
  ui.checking = true
  requestRender()
  try {
    const r = await api('updates:check')
    await loadShelf()
    if (r && r.updated) toast(`检查完成：${r.updated} 部作品有更新`)
    else if (r && !r.checked) toast('没有可检查更新的作品：需要给「在看」作品关联扩展源')
    else toast('检查完成，暂时没有新更新')
  } catch (e) {
    toast(`检查更新失败：${friendlyError(e)}`)
  } finally {
    ui.checking = false
    requestRender()
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 四页签菜单：筛选 / 排序 / 显示 / 分组
// ---------------------------------------------------------------------------------------------------------------

function rowCheck(label, checked, onchange, extra = null) {
  return h('label', { class: 'sh-opt-row' },
    h('input', { type: 'checkbox', checked: checked ? true : null, onchange: (e) => onchange(e.target.checked) }),
    h('span', { class: 'sh-opt-label' }, label),
    extra)
}

function filterTab(section, view, ui, all) {
  const f = view.filters
  const patch = (fn) => { fn(f); applyView(section, view) }

  const r18Seg = h('div', { class: 'sh-tri', role: 'group', 'aria-label': 'R18 筛选' },
    ...[['any', '不限'], ['only', '只看'], ['exclude', '排除']].map(([val, label]) => h('button', {
      class: 'sh-tri-btn' + (f.r18 === val ? ' is-active' : ''), type: 'button', 'data-r18': val,
      onclick: () => patch((ff) => { ff.r18 = val }),
    }, label)))

  const rows = [
    rowCheck('已下载', f.downloaded, (v) => patch((ff) => { ff.downloaded = v })),
    rowCheck('未读', f.unread, (v) => patch((ff) => { ff.unread = v })),
    rowCheck('阅读过', f.read, (v) => patch((ff) => { ff.read = v })),
    rowCheck('已添加书签', f.bookmarked, (v) => patch((ff) => { ff.bookmarked = v })),
    rowCheck('已完结', f.completed, (v) => patch((ff) => { ff.completed = v })),
    rowCheck('自定义更新频率', f.customFreq, (v) => patch((ff) => { ff.customFreq = v })),
    h('div', { class: 'sh-opt-row sh-opt-row-tri' },
      h('span', { class: 'sh-opt-label' }, '色情（R18）'), r18Seg),
    h('div', { class: 'sh-tip' }, '勾选项之间需同时满足；分类多选按「满足任一分类」合并。R18 默认照常显示，可只看或排除。'),
  ]

  // 分类筛选 / 分类编辑
  const allCats = shelfCategories(section)
  const catTokens = filterCategoryTokens(section, all, view)
  const catsBlock = h('div', { class: 'sh-filter-cats' })
  const editBtn = h('button', {
    class: 'sh-link', type: 'button', 'data-act': 'cat-edit',
    onclick: () => { ui.catEdit = !ui.catEdit; ui.catDel = ''; requestRender() },
  }, icon('edit', 14), h('span', null, ui.catEdit ? '完成' : '编辑'))

  if (ui.catEdit) {
    let nameInput
    const addCat = () => {
      const name = String(nameInput?.value || '').trim()
      if (!name) { toast('先输入分类名称'); try { nameInput?.focus() } catch { /* */ } return }
      if (allCats.some((c) => c.name === name)) { toast('已经有同名分类了'); return }
      const next = [...allCats, { id: newCategoryId(), name, hidden: false }]
      saveShelfCategories(section, next).catch(() => {})
      requestRender()
    }
    const catRows = allCats.map((c) => {
      const rename = h('input', {
        class: 'input sh-cat-name', type: 'text', value: c.name, maxlength: '30', 'aria-label': `分类名 ${c.name}`,
        onchange: (e) => {
          const v = String(e.target.value || '').trim().slice(0, 30)
          if (!v) { e.target.value = c.name; return }
          const next = allCats.map((x) => (x.id === c.id ? { ...x, name: v } : x))
          saveShelfCategories(section, next).catch(() => {})
          requestRender()
        },
      })
      return h('div', { class: 'sh-cat-row', 'data-cat-id': c.id },
        h('label', { class: 'sh-cat-hide', title: '隐藏后不出现在分组标签和封面分类标签里' },
          h('input', {
            type: 'checkbox', checked: c.hidden ? true : null,
            onchange: (e) => {
              const next = allCats.map((x) => (x.id === c.id ? { ...x, hidden: e.target.checked } : x))
              saveShelfCategories(section, next).catch(() => {})
              requestRender()
            },
          }),
          h('span', null, '隐藏')),
        rename,
        h('button', {
          class: 'sh-cat-del' + (ui.catDel === c.id ? ' is-confirm' : ''), type: 'button', title: '删除分类',
          onclick: async () => {
            if (ui.catDel !== c.id) { ui.catDel = c.id; requestRender(); return }
            const next = allCats.filter((x) => x.id !== c.id)
            await saveShelfCategories(section, next).catch(() => {})
            try { await api('shelf:categoryDelete', { mode: section, id: c.id }) } catch { /* 忽略 */ }
            await loadShelf().catch(() => {})
            ui.catDel = ''
            toast(`已删除分类「${c.name}」`)
            requestRender()
          },
        }, ui.catDel === c.id ? '确认删除' : icon('trash', 15)))
    })
    catsBlock.append(
      h('div', { class: 'sh-cat-editor' },
        h('div', { class: 'sh-cat-editor-head' }, '管理分类', h('span', { class: 'sh-sub' }, '改名 / 隐藏 / 删除；隐藏不等于删除')),
        catRows.length ? h('div', { class: 'sh-cat-rows' }, ...catRows) : h('div', { class: 'sh-tip' }, '还没有自定义分类，在下面新建一个。'),
        h('div', { class: 'sh-cat-new' },
          nameInput = h('input', { class: 'input', type: 'text', placeholder: '新分类名，如「周末看」', maxlength: '30', onkeydown: (e) => { if (e.key === 'Enter') addCat() } }),
          h('button', { class: 'btn btn-accent btn-sm', type: 'button', onclick: addCat }, icon('plus', 14), h('span', null, '新建')))))
  } else if (catTokens.length) {
    const selected = Array.isArray(f.categories) ? f.categories : []
    catsBlock.append(h('div', { class: 'sh-cat-chips' },
      ...catTokens.map((c) => h('button', {
        class: 'sh-chip' + (selected.includes(c.token) ? ' is-active' : ''), type: 'button', 'data-cat-token': c.token,
        onclick: () => {
          const list = selected.includes(c.token) ? selected.filter((x) => x !== c.token) : [...selected, c.token]
          patch((ff) => { ff.categories = list })
        },
      }, c.label))))
  } else {
    catsBlock.append(h('div', { class: 'sh-tip' }, '还没有分类或题材标签；点「编辑」新建手动分类，自动标签会在加入书架时带入。'))
  }

  return h('div', { class: 'sh-tab-body', 'data-tab': 'filter' },
    h('div', { class: 'sh-opt-list' }, ...rows),
    h('div', { class: 'sh-sep' }),
    h('div', { class: 'sh-subhead' }, h('span', null, '分类'), editBtn),
    catsBlock,
    h('div', { class: 'sh-sheet-foot' },
      h('button', {
        class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'reset-filter',
        onclick: () => { view.filters = JSON.parse(JSON.stringify(FILTER_DEFAULT)); applyView(section, view) },
      }, '重置筛选'),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'sheet-check-updates', disabled: ui.checking, onclick: () => doCheckUpdates(section, ui) },
        icon('refresh', 14), h('span', null, ui.checking ? '检查中…' : '检查更新'))))
}

function sortTab(section, view) {
  const rows = SORT_OPTIONS.map((s) => {
    const active = view.sort === s.id
    return h('button', {
      class: 'sh-sort-row' + (active ? ' is-active' : ''), type: 'button', 'data-sort': s.id,
      onclick: () => {
        const next = normalizeView(view)
        if (active) {
          if (s.id === 'random') { UI[section].randOrder = null }
          else next.sortDir = next.sortDir === 'asc' ? 'desc' : 'asc'
        } else {
          next.sort = s.id
          next.sortDir = s.defaultDir
          if (s.id === 'random') UI[section].randOrder = null
        }
        applyView(section, next)
      },
    }, h('span', { class: 'sh-sort-label' }, s.label),
    active ? h('span', { class: 'sh-sort-dir', title: view.sortDir === 'asc' ? '升序（再点切换降序）' : '降序（再点切换升序）' }, s.id === 'random' ? '↻' : (view.sortDir === 'asc' ? '↑' : '↓')) : null)
  })
  return h('div', { class: 'sh-tab-body', 'data-tab': 'sort' },
    h('div', { class: 'sh-sort-list' }, ...rows),
    h('div', { class: 'sh-tip' }, '当前排序：' + (SORT_OPTIONS.find((s) => s.id === view.sort)?.label || '收藏日期') +
      (view.sort === 'random' ? '（再点一次重新洗牌）' : ` · ${view.sortDir === 'asc' ? '升序' : '降序'}（再点已选中项切换方向）`)))
}

function displayTab(section, view) {
  const disp = view.display
  const patchDisplay = (fn) => { fn(disp); applyView(section, view) }
  const modeGrid = h('div', { class: 'sh-mode-grid' },
    ...DISPLAY_MODES.map((m) => h('button', {
      class: 'sh-mode-card' + (view.mode === m.id ? ' is-active' : ''), type: 'button', 'data-display-mode': m.id,
      title: m.desc,
      onclick: () => { view.mode = m.id; applyView(section, view) },
    }, h('span', { class: 'sh-mode-name' }, m.label), h('span', { class: 'sh-mode-desc' }, m.desc))))

  const colsVal = Number(view.cols) || 0
  const colsLabel = h('span', { class: 'sh-range-val' }, colsVal === 0 ? '自动' : `${colsVal} 列`)
  const range = h('input', {
    class: 'sh-range', type: 'range', min: '0', max: '12', step: '1', value: String(colsVal),
    'aria-label': '每行数目', disabled: view.mode === 'list' ? true : null,
    oninput: (e) => {
      const v = Number(e.target.value) || 0
      colsLabel.textContent = v === 0 ? '自动' : `${v} 列`
    },
    onchange: (e) => { view.cols = Math.max(0, Math.min(12, Number(e.target.value) || 0)); applyView(section, view) },
  })
  if (view.mode === 'list') range.value = '0'

  const checks = [
    ['downloadedCount', '已下载的章节数'],
    ['unreadCount', '未读章节'],
    ['localSource', '本地图源'],
    ['language', '语言'],
    ['languageIcon', '使用语言图标'],
    ['sourceIcon', '源图标'],
    ['continueBtn', '继续阅读按钮'],
  ]
  const tagChecks = [
    ['categoryTag', '显示分类标签'],
    ['hiddenCategory', '显示隐藏分类'],
    ['workCount', '显示作品数'],
  ]
  return h('div', { class: 'sh-tab-body', 'data-tab': 'display' },
    h('div', { class: 'sh-tip', 'data-display-scope-tip': '1' }, '显示模式与每行数目全局同步到发现页、搜索与详情关联作品；其余项目仅影响书架。'),
    h('div', { class: 'sh-subhead' }, h('span', null, '显示模式'), h('span', { class: 'sh-sub' }, mName(view.mode))),
    modeGrid,
    h('div', { class: 'sh-range-block' },
      h('div', { class: 'sh-range-head' }, h('span', { class: 'sh-opt-label' }, '每行数目'), colsLabel),
      range,
      h('div', { class: 'sh-range-ticks' }, ...Array.from({ length: 13 }, (_, i) => h('span', { class: 'sh-tick' + (i === colsVal ? ' is-on' : '') }, i === 0 ? '自动' : String(i)))))
    ,
    h('div', { class: 'sh-sep' }),
    h('div', { class: 'sh-subhead' }, h('span', null, '标记和按钮')),
    h('div', { class: 'sh-opt-list is-compact' },
      ...checks.map(([k, label]) => rowCheck(label, disp[k], (v) => patchDisplay((dd) => { dd[k] = v })))),
    h('div', { class: 'sh-sep' }),
    h('div', { class: 'sh-subhead' }, h('span', null, '标签')),
    h('div', { class: 'sh-opt-list is-compact' },
      ...tagChecks.map(([k, label]) => rowCheck(label, disp[k], (v) => {
        if (k === 'hiddenCategory' && !v) {
          const hiddenIds = new Set(shelfCategories(section).filter((c) => c.hidden).map((c) => 'id:' + c.id))
          if (hiddenIds.size) {
            view.filters.categories = (view.filters.categories || []).filter((t) => !hiddenIds.has(t))
            view.groupSel = (view.groupSel || []).filter((t) => !hiddenIds.has(t))
          }
        }
        patchDisplay((dd) => { dd[k] = v })
      }))))
}

function mName(id) { return DISPLAY_MODES.find((m) => m.id === id)?.label || '封面网格' }

function groupTab(section, view) {
  return h('div', { class: 'sh-tab-body', 'data-tab': 'group' },
    h('div', { class: 'sh-group-list' },
      ...GROUP_MODES.map((g) => {
        const active = view.group === g.id
        return h('button', {
          class: 'sh-group-row' + (active ? ' is-active' : ''), type: 'button', 'data-group-mode': g.id,
          onclick: () => {
            if (active) return
            view.group = g.id
            view.groupSel = []
            applyView(section, view)
          },
        },
        h('span', { class: 'sh-radio' + (active ? ' is-on' : ''), 'aria-hidden': 'true' }),
        h('span', { class: 'sh-group-meta' },
          h('span', { class: 'sh-group-label' }, g.label),
          h('span', { class: 'sh-group-desc' }, g.desc)))
      })),
    h('div', { class: 'sh-tip' }, '标题下那一横排就是当前分组的可选项，可同时点选多个标签合并显示；点「全部」清空勾选。'),
    h('div', { class: 'sh-sheet-foot' },
      h('button', {
        class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'clear-group',
        onclick: () => { view.groupSel = []; applyView(section, view) },
      }, '清空分组勾选')))
}

function sheetNode(section, view, ui, animate = false) {
  const all = decorateSection(section, view)
  const tabs = [
    ['filter', '筛选', 'filter'],
    ['sort', '排序', 'sort'],
    ['display', '显示', 'grid'],
    ['group', '分组', 'group'],
  ]
  const tabsEl = h('div', { class: 'sh-sheet-tabs', role: 'tablist' },
    ...tabs.map(([id, label, ic]) => h('button', {
      class: 'sh-sheet-tab' + (ui.tab === id ? ' is-active' : ''), type: 'button', role: 'tab',
      'aria-selected': ui.tab === id ? 'true' : 'false', 'data-tab-btn': id,
      onclick: () => { ui.tab = id; requestRender() },
    }, icon(ic, 16), h('span', null, label))),
    h('button', {
      class: 'sh-sheet-close', type: 'button', title: '关闭菜单', 'aria-label': '关闭菜单',
      onclick: () => { ui.panel = false; ui.catEdit = false; requestRender() },
    }, icon('x', 16)))

  let body
  if (ui.tab === 'sort') body = sortTab(section, view)
  else if (ui.tab === 'display') body = displayTab(section, view)
  else if (ui.tab === 'group') body = groupTab(section, view)
  else body = filterTab(section, view, ui, all)

  return [
    h('div', { class: 'sh-sheet-backdrop', onclick: () => { ui.panel = false; ui.catEdit = false; ui.catDel = ''; requestRender() } }),
    h('aside', { class: 'sh-sheet' + (animate ? ' is-enter' : ''), role: 'dialog', 'aria-label': '书架菜单', 'data-tab': ui.tab, onclick: (e) => e.stopPropagation() },
      tabsEl, body),
  ]
}

// ---------------------------------------------------------------------------------------------------------------
// 卡片快捷菜单
// ---------------------------------------------------------------------------------------------------------------

async function mutateItem(section, ui, fn, after) {
  try {
    await fn()
    await loadShelf()
    if (after) toast(after)
  } catch (e) {
    toast(`操作失败：${friendlyError(e)}`)
  }
  requestRender()
}

function contextMenuNode(section, view, ui) {
  const ctx = ui.ctx
  const item = (D.items || []).find((x) => x.key === ctx.key)
  if (!item) { ui.ctx = null; return null }
  const allCats = shelfCategories(section)
  const d = decorateItem(section, item, view, allCats)
  const close = () => { ui.ctx = null; requestRender() }
  const pRoute = playRoute(d)
  const canRemove = d.origin === 'tracker' || d.origin === 'manual'
  const card = h('div', {
    class: 'sh-ctx', role: 'menu', style: { left: `${ctx.x}px`, top: `${ctx.y}px` },
    onclick: (e) => e.stopPropagation(),
  })

  if (ctx.sub === 'cats') {
    const selected = Array.isArray(item.categories) ? item.categories : []
    card.append(
      h('button', { class: 'sh-ctx-back', type: 'button', onclick: () => { ctx.sub = ''; requestRender() } }, icon('left', 15), h('span', null, '归类')),
      h('div', { class: 'sh-ctx-title', title: d.title }, d.title),
      h('div', { class: 'sh-ctx-cats' },
        allCats.length
          ? allCats.map((c) => h('button', {
            class: 'sh-chip' + (selected.includes(c.id) ? ' is-active' : ''), type: 'button',
            onclick: async () => {
              const next = selected.includes(c.id) ? selected.filter((x) => x !== c.id) : [...selected, c.id]
              try {
                const saved = await api('lib:shelfMeta', { key: item.key, patch: { categories: next } })
                updateDItem(item.key, saved || { categories: next })
              } catch (e) { toast(`归类失败：${friendlyError(e)}`) }
              requestRender()
            },
          }, c.name))
          : h('div', { class: 'sh-tip' }, '还没有手动分类，请到漏斗菜单 → 筛选 → 分类「编辑」里新建。')),
      h('div', { class: 'sh-ctx-foot' },
        h('button', { class: 'sh-ctx-link', type: 'button', onclick: () => { ui.ctx = null; go(detailHref(d)) } }, '去详情页管理分类')))
    return card
  }

  const addItem = (ic, label, fn, cls = '') => h('button', {
    class: 'sh-ctx-item ' + cls, type: 'button', role: 'menuitem',
    onclick: (e) => { e.stopPropagation(); fn() },
  }, icon(ic, 16), h('span', null, label))

  card.append(
    h('div', { class: 'sh-ctx-head', title: d.title }, d.title),
    addItem('info', '查看详情', () => { ui.ctx = null; go(detailHref(d)) }),
    pRoute ? addItem(section === 'anime' ? 'play' : 'book', section === 'anime' ? '继续观看' : '继续阅读', () => { ui.ctx = null; go(pRoute) }) : null,
    addItem('plus', `进度 +1（${unitLabel(section)}）`, () => { ui.ctx = null; bumpItem(section, ui, d) }),
    h('div', { class: 'sh-ctx-sep' }),
    h('div', { class: 'sh-ctx-label' }, '改状态'),
    h('div', { class: 'sh-ctx-chips' },
      ...STATUS_ORDER.map((st) => h('button', {
        class: 'sh-chip' + (item.status === st ? ' is-active' : ''), type: 'button', 'data-status': st,
        onclick: () => { ui.ctx = null; setItemStatus(section, ui, item.key, st) },
      }, statusLabel(st, section)))),
    h('div', { class: 'sh-ctx-chips' },
      h('button', {
        class: 'sh-chip sh-chip-wide' + (d.bookmarked ? ' is-active' : ''), type: 'button', 'data-bookmark': '1',
        onclick: async () => {
          try {
            const saved = await api('lib:shelfMeta', { key: item.key, patch: { bookmarked: !d.bookmarked } })
            updateDItem(item.key, saved || { bookmarked: !d.bookmarked })
            toast(d.bookmarked ? '已移出书签' : '已加入书签')
          } catch (e) { toast(`书签保存失败：${friendlyError(e)}`) }
          requestRender()
        },
      }, icon(d.bookmarked ? 'bookmarkFill' : 'bookmark', 14), h('span', null, d.bookmarked ? '已在书签' : '加入书签')),
      h('button', { class: 'sh-chip sh-chip-wide', type: 'button', onclick: () => { ctx.sub = 'cats'; requestRender() } },
        icon('tag', 14), h('span', null, '归类…'))),
    h('div', { class: 'sh-ctx-sep' }),
    canRemove
      ? addItem('trash', ctx.confirm ? '再点一次确认移出书架' : '移出书架', async () => {
        if (!ctx.confirm) { ctx.confirm = true; requestRender(); return }
        ui.ctx = null
        await mutateItem(section, ui, () => api('lib:remove', { key: item.key }), `已移出书架：${item.title}`)
      }, ctx.confirm ? 'is-danger is-confirm' : 'is-danger')
      : h('div', { class: 'sh-ctx-note' }, d.origin === 'local' ? '本地导入的作品请到「本地」页管理文件' : '离线下载的作品请到「本地」页管理缓存'))
  return card
}

async function bumpItem(section, ui, d) {
  try {
    const cur = (D.items || []).find((x) => x.key === d.key) || d.item
    const next = await api('lib:progress', { key: d.key, progress: (Number(cur.progress) || 0) + 1 })
    await loadShelf()
    toast(next && next.status === 'completed'
      ? `已完成「${d.title}」`
      : `已记录：${d.title} 第 ${(next && next.progress) || (Number(cur.progress) || 0) + 1} ${unitLabel(section)}`)
  } catch (e) {
    toast(`保存失败：${friendlyError(e)}`)
  }
  requestRender()
}

async function setItemStatus(section, ui, key, status) {
  try {
    await api('lib:save', { key, status })
    await loadShelf()
    toast(`状态已改为「${statusLabel(status, section)}」`)
  } catch (e) {
    toast(`保存失败：${friendlyError(e)}`)
  }
  requestRender()
}

// ---------------------------------------------------------------------------------------------------------------
// 添加作品弹窗
// ---------------------------------------------------------------------------------------------------------------

function addModalNode(section, ui) {
  let titleEl, totalEl, statusEl
  const close = () => { ui.addOpen = false; ui.addError = ''; requestRender() }
  const submit = async (e) => {
    e?.preventDefault?.()
    const title = String(titleEl?.value || '').trim()
    if (!title) { ui.addError = '标题不能为空'; requestRender(); return }
    const total = totalEl?.value ? Math.max(0, Math.floor(Number(totalEl.value) || 0)) : 0
    const status = statusEl?.value || 'planned'
    try {
      await api('lib:save', { mode: section, src: 'local', origin: 'manual', title, total, status })
      await loadShelf()
      ui.addOpen = false
      ui.addError = ''
      toast(`已添加到${SECTIONS[section].label}书架`)
      requestRender()
    } catch (err) {
      ui.addError = friendlyError(err)
      requestRender()
    }
  }
  const card = h('form', { class: 'om-modal-card sh-add-card', onsubmit: submit, onclick: (e) => e.stopPropagation() },
    h('div', { class: 'om-modal-head' },
      h('span', null, `添加作品 · ${SECTIONS[section].label}`),
      h('button', { class: 'pl-btn', type: 'button', 'aria-label': '关闭', onclick: close }, icon('x', 16))),
    h('div', { class: 'om-modal-body' },
      h('label', { class: 'sh-field' },
        h('span', { class: 'field-label' }, '标题'),
        titleEl = h('input', { class: 'input', type: 'text', placeholder: '作品标题（必填）', maxlength: '200', autofocus: true, value: '' })),
      h('div', { class: 'sh-field-row' },
        h('label', { class: 'sh-field' },
          h('span', { class: 'field-label' }, `总${unitLabel(section)}数（可不填）`),
          totalEl = h('input', { class: 'input', type: 'number', min: '0', step: '1', placeholder: '未知' })),
        h('label', { class: 'sh-field' },
          h('span', { class: 'field-label' }, '初始状态'),
          statusEl = h('select', { class: 'select' },
            ...STATUS_ORDER.map((st) => h('option', { value: st, selected: st === 'planned' ? true : null }, statusLabel(st, section)))))),
      h('div', { class: 'sh-tip' }, '手动添加的作品会作为「在线收藏」出现在书架里；连载状态、分类、R18、书签、更新频率之后都能在详情页继续补。'),
      ui.addError ? h('div', { class: 'form-error' }, ui.addError) : null,
      h('div', { class: 'form-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: close }, '取消'),
        h('button', { class: 'btn btn-accent btn-sm', type: 'submit', 'data-act': 'submit-add' }, icon('plus', 14), h('span', null, '添加到书架')))))
  return h('div', { class: 'om-modal is-open sh-add-modal', role: 'dialog', 'aria-label': '添加作品', onclick: close }, card)
}

// ---------------------------------------------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------------------------------------------

export function homeView(section) {
  bindEsc()
  const ui = uiOf(section)
  const view = shelfView(section)
  // 菜单 / 快捷菜单 / 添加弹窗打开时收起右下角板块方块，避免挡住浮层
  if (typeof document !== 'undefined') document.body.classList.toggle('sec-dock-hidden', !!(ui.panel || ui.ctx || ui.addOpen))
  const all = decorateSection(section, view)
  // 失效的随机排序缓存 / 分组勾选及时清理
  if (view.sort === 'random' && !Array.isArray(ui.randOrder)) { /* 由 sortDecorated 需要时生成 */ }
  if (view.group === 'category') {
    const valid = new Set(groupValuesFor(section, all, view).map((v) => v.value))
    const kept = (view.groupSel || []).filter((v) => valid.has(v))
    if (kept.length !== (view.groupSel || []).length) view.groupSel = kept
  }

  const resultsHost = h('div', { class: 'sh-results' })
  let shell = null
  // 首次进入书架页（从其他页面 / 切板块 / 启动）才播放卡片入场动画；同一页内控件点击（筛选 / 排序 / 显示 / 分组 / 搜索 / 菜单等）
  // 引发的重渲染不再重放入场动画，否则整面封面墙每次点击都会从透明淡入，看起来像闪屏。
  const freshEntry = S.renderedKey !== `home:${section}`
  const sheetJustOpened = !!ui.panel && !panelOpenPrev[section]
  panelOpenPrev[section] = !!ui.panel

  const updateResults = (animate = false) => {
    const nodes = buildResults(section, view, ui, animate)
    mount(resultsHost, ...nodes)
    const grid = resultsHost.querySelector('.shelf-grid')
    const count = grid ? Number(grid.dataset.count) || 0 : 0
    const span = shell && shell.querySelector('[data-work-count]')
    if (span) {
      span.textContent = `共 ${count} 部`
      span.classList.toggle('is-hidden', !view.display.workCount)
    }
  }

  const header = headerNode(section, view, ui, updateResults)
  shell = h('div', { class: 'shelf-shell' },
    header,
    ui.panel ? sheetNode(section, view, ui, sheetJustOpened) : null,
    resultsHost)
  updateResults(freshEntry)

  // 「去书架页」定位：从发现 / 搜索 / 详情长按已在书架的作品点「去书架页」→ 滚到该卡片并高亮 1.5s（被筛选隐藏时只停在书架页）
  if (shelfFocus.key) {
    const key = shelfFocus.key
    shelfFocus.key = ''
    requestAnimationFrame(() => {
      let card = null
      try { card = document.querySelector(`.sh-card[data-key="${CSS.escape(key)}"]`) } catch { card = null }
      if (!card) return
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      card.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
      card.classList.add('is-locate')
      setTimeout(() => card.classList.remove('is-locate'), 1500)
    })
  }

  return h('div', { class: 'page shelf-page', 'data-view': 'shelf', 'data-section': section, 'data-display': view.mode, 'data-group': view.group },
    shell,
    ui.ctx ? contextMenuNode(section, view, ui) : null,
    ui.ctx ? h('div', { class: 'sh-ctx-backdrop', onclick: () => { ui.ctx = null; requestRender() }, oncontextmenu: (e) => { e.preventDefault(); ui.ctx = null; requestRender() } }) : null,
    ui.addOpen ? addModalNode(section, ui) : null)
}