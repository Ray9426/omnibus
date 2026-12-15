import { t } from '../i18n/index.js'
import { h, icon, S, api, data, go, errorBox, verb, unit, coverOf, menu, menu2, setMode, MODES, saveSettings, freshWatch } from '../core.js'
import { surprise } from './suggestions.js'
import { hero, wideCard, carousel, scroller, posterCard } from '../components.js'
import { homeRow, providerLabel, MODE_NAMES } from '../metadata.js'
import { zhGenre } from '../i18n/zh-title.js'
import { ANILIST_CATEGORIES, BANGUMI_CATEGORIES } from '../categories.js'

export const CAROUSELS = [
  ['banner', 'Banner', 'Hero slideshow at the top of Home'],
  ['continue', 'Continue cards', 'Next episode / chapter of what you are tracking'],
  ['genres', 'Genre shortcuts', 'The row of genre links under the banner'],
  ['tracker', 'Currently watching / reading', 'Your AniList “Current” list'],
  ['local', 'Local library', 'Titles found in your library folders'],
  ['recent', 'Recently released', 'Newly aired or newly started titles'],
  ['trending', 'Trending', 'Trending on your metadata source'],
  ['season', 'Popular this season', 'Most popular titles of the current season on your metadata source'],
  ['upcoming', 'Upcoming next season', 'Titles scheduled for the next season, not yet aired'],
  ['popular', 'Popular', 'All-time popularity on your metadata source'],
]
const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Mystery', 'Romance', 'Sci-Fi', 'Slice of Life', 'Supernatural']

export async function home(ctx) {
  const mode = S.mode
  const hidden = new Set(S.settings.hiddenCarousels)
  const on = (k) => !hidden.has(k)
  const page = h('div', { class: 'home' })
  const heroBox = h('div'), contBox = h('div'), genreBox = h('div'), rows = h('div')
  const slot = Object.fromEntries(['tracker', 'local', 'recent', 'trending', 'season', 'upcoming', 'popular'].map((k) => [k, h('div')]))
  rows.append(...Object.values(slot))
  page.append(heroBox, contBox, genreBox, rows)
  const refresh = () => window.dispatchEvent(new Event('ds:refresh'))

  const MODE_ICON = { anime: 'playCircle', manga: 'manga', novel: 'novel' }
  // 下拉改双列：左列 Bangumi、右列 AniList。选哪一列的哪一项，就切到那个平台的对应分类。
  // 两个平台的分类各按自身内容划分（categories.js）：Bangumi 有 TV/OVA/剧场版/WEB、漫画/小说/轻小说/画集、
  // 电影/电视剧/综艺，AniList 官方只有 ANIME/MANGA/NOVEL 三种。
  const activeProvider = () => (S.settings.metadata === 'bangumi' ? 'bangumi' : 'anilist')
  const activeCategory = () => (activeProvider() === 'bangumi' ? S.settings.category : '')
  const pickCategory = async (provider, cat) => {
    await saveSettings({ metadata: provider, category: provider === 'bangumi' ? cat.id : '', mode: cat.mode })
    if (cat.mode !== S.mode) await setMode(cat.mode, { keepCategory: true })
    window.dispatchEvent(new Event('ds:refresh'))
  }
  const modePill = h('button', { class: 'mode-pill', title: t("Switch mode"), onclick: () => menu2(modePill, [
    {
      head: 'Bangumi',
      items: BANGUMI_CATEGORIES.map((c) => ({
        icon: c.icon, label: c.label,
        right: activeProvider() === 'bangumi' && activeCategory() === c.id ? icon('check', 18) : undefined,
        run: () => pickCategory('bangumi', c),
      })),
    },
    {
      head: 'AniList',
      items: ANILIST_CATEGORIES.map((c) => ({
        icon: c.icon, label: t(c.label),
        right: activeProvider() === 'anilist' && (activeCategory() === '' || activeCategory() === c.id) && S.mode === c.mode ? icon('check', 18) : undefined,
        run: () => pickCategory('anilist', c),
      })),
    },
  ]) },
    icon(MODE_ICON[mode], 18), t(MODE_NAMES[mode]), icon('chevD', 16))
  const tools = [
    modePill,
    h('button', { class: 'ibtn', title: t("Local library"), onclick: () => go('/library') }, icon('library')),
    h('button', { class: 'ibtn', title: t("Suggestions"), onclick: () => go('/suggestions?mode=' + mode) }, icon('bulb')),
    h('button', { class: 'ibtn', title: t("Surprise me"), onclick: () => surprise(mode) }, icon('shuffle')),
    h('button', { class: 'btn ghost', onclick: async () => { await api('cache:clear'); refresh() } }, icon('sync', 18), t("Refresh")),
  ]

  // Every block loads on its own so one slow request never holds up the page (same idea as Yugen's HomeViewModel).
  const safe = async (box, fn) => {
    try { await fn() } catch (e) { box.replaceChildren(errorBox(e, () => window.dispatchEvent(new Event('ds:refresh')))) }
  }

  // Rows come from the chosen metadata source (AniList / MyAnimeList / MangaBaka) or the source catalogue, see metadata.js
  // kind 是数据标识符（'TRENDING' / 'RECENT' / 'POPULAR'），绝不能过 t() —— 翻译后 api.js 的
  // kind→sort 映射和 metadata.js 的 RECENT 特例全部失配，三行会退化成同一个 TRENDING 查询。
  // 要显示的行标题在 carousel() 里单独翻（见下），这里只传英文 kind。
  const trendingRow = homeRow('TRENDING', mode, 24)
  const trendingP = trendingRow.then((r) => r.items)
  const listP = data('track:list', { mode }).then((r) => r || [])
  const needsLogin = !S.user && !S.settings.demo

  // 1a) hero banner: always Trending (never reading history)
  safe(heroBox, async () => {
    const trending = await trendingP
    const from = (await trendingRow).from
    // 角标语序：「#1 热门 · Bangumi」读着像「第 1 名热门」；改成「热门 #1 · Bangumi」顺一些。
    const items = trending.slice(0, 8).map((media, i) => ({ media, label: `${from === 'sources' ? t("Popular") : t("Trending")} #${i + 1} ${t("on")} ${providerLabel(from)}` }))
    if (!items.length) return heroBox.replaceChildren(h('div', { class: 'empty', style: { paddingTop: '120px' } }, h('h3', null, t("Nothing here yet")), h('p', null, t("No titles could be loaded.")), h('div', { style: { marginTop: 16 } }, tools)))
    if (on('banner')) heroBox.replaceChildren(hero(items, { style: S.settings.bannerStyle, autoRotate: S.settings.autoRotate, tools }))
    else heroBox.replaceChildren(h('div', { class: 'page', style: { paddingBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, h('h1', { class: 'page-title', style: { margin: 0 } }, t("Home")), h('div', { style: { display: 'flex', gap: 8 } }, tools)))
  })

  // 1b) Continue cards: your tracked titles, with arrows + drag-to-scroll
  safe(contBox, async () => {
    const list = await listP.catch(() => [])
    const current = (Array.isArray(list) ? list : []).filter((e) => e.status === 'CURRENT').sort((a, b) => b.updatedAt - a.updatedAt)
    if (current.length && on('continue')) contBox.replaceChildren(scroller(h('div', { class: 'row-wide' }, current.slice(0, 12).map(wideCard)), 'wide-car'))
    else if (!current.length && needsLogin && on('continue')) {
      // 提示跟着追踪源走：当前源是 Bangumi 就提示连 Bangumi
      const isBgm = activeProvider() === 'bangumi'
      contBox.replaceChildren(h('div', { class: 'page', style: { paddingBottom: 0 } }, h('div', { class: 'card', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20 } },
        h('div', null, h('b', null, t("Track your progress")), h('div', { class: 'note' }, isBgm ? t("Sign in to Bangumi to see your Continue row, or add a library folder to play local files.") : t("Sign in to AniList to see your Continue row, or add a library folder to play local files."))),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { class: 'btn primary', onclick: () => go('/settings/trackers') }, t("Sign in")), h('button', { class: 'btn', onclick: () => go('/settings/library') }, t("Add library"))))))
    }
  })

  // genre 快捷入口：显示中文，URL 参数仍是英文原值（AniList 的 genre_in 只认英文）
  if (on('genres')) genreBox.append(h('div', { class: 'chips-row' }, GENRES.map((g) => h('a', { onclick: () => go(`/search?mode=${mode}&genre=${encodeURIComponent(g)}`) }, zhGenre(g)))))

  // 2) rows
  const addRow = (key, node) => slot[key].replaceChildren(node)

  // 后台刷新回来的新数据：把已经显示的行就地换掉，不用整页重载。
  // 主页一进来先显示缓存（秒开），网络刷完再把这一行悄悄更新。
  const listArgs = (kind) => ({ provider: activeProvider(mode), kind, mode, perPage: kind === 'TRENDING' ? 24 : 20, include: (S.settings.homeFilters?.include || []), exclude: (S.settings.homeFilters?.exclude || []), category: activeCategory() })
  const watchRow = (kind, slotKey, render) => {
    const args = listArgs(kind)
    freshWatch('meta:list', args, (items) => {
      if (!Array.isArray(items) || !items.length) return
      try { addRow(slotKey, render(items)) } catch {}
    })
  }

  if (on('tracker')) safe(slot.tracker, async () => {
    const list = await listP
    const cur = (Array.isArray(list) ? list : []).filter((e) => e.status === 'CURRENT').sort((a, b) => b.updatedAt - a.updatedAt)
    if (cur.length) addRow('tracker', carousel(`${t("Currently")} ${verb(mode)}`, cur, { more: () => go('/lists'), render: (e) => posterCard(e.media, { entry: e, sub: `${unit(mode)} ${e.progress + 1} next` }) }))
  })
  if (on('local')) api('library:get').then((lib) => {
    const items = lib[mode] || []
    if (items.length) addRow('local', carousel(t("Local library"), items, { more: () => go('/library'), render: (x) => h('div', { class: 'poster', onclick: () => go('/library?tab=' + mode) }, h('div', { class: 'cover', style: { display: 'grid', placeItems: 'center', padding: 12, textAlign: 'center', fontWeight: 700 } }, x.title), h('div', { class: 'name' }, x.title), h('div', { class: 'sub' }, `${x.files.length} file${x.files.length === 1 ? '' : 's'}`)) }))
  }).catch(() => {})
  const recentRow = (items) => carousel(t("Recently released"), items, { more: () => go('/updates') })
  const trendingRowUi = (items) => carousel(t("Trending"), items, { more: () => go(`/discover/${mode}`) })
  const popularRow = (items) => carousel(t("Popular"), items, { more: () => go(`/search?mode=${mode}&sort=POPULARITY_DESC`) })
  if (on('recent')) safe(slot.recent, async () => {
    const { items } = await homeRow('RECENT', mode, 20)
    if (items.length) addRow('recent', recentRow(items))
    watchRow('RECENT', 'recent', recentRow)
  })
  trendingP.then((trending) => {
    const skip = on('banner') ? 8 : 0
    if (on('trending') && trending.length > skip) addRow('trending', trendingRowUi(trending.slice(skip)))
    watchRow('TRENDING', 'trending', (items) => trendingRowUi(items.slice(on('banner') ? 8 : 0)))
  }).catch(() => {})
  if (on('popular')) homeRow('POPULAR', mode, 20).then((r) => {
    if (r.items.length) addRow('popular', popularRow(r.items))
    watchRow('POPULAR', 'popular', popularRow)
  }).catch(() => {})
  // 本季热门 / 下季待播：只在动画模式下有意义 ——
  // AniList 的 season 标签只覆盖动画，漫画没有季度档期，出来会是空行。
  if (mode === 'anime') {
    const seasonRow = (items) => carousel(t("Popular this season"), items)
    const upcomingRow = (items) => carousel(t("Upcoming next season"), items, { more: () => go(`/discover/${mode}`) })
    if (on('season')) safe(slot.season, async () => {
      const { items } = await homeRow('SEASON', mode, 20)
      if (items.length) addRow('season', seasonRow(items))
      watchRow('SEASON', 'season', seasonRow)
    })
    if (on('upcoming')) safe(slot.upcoming, async () => {
      const { items } = await homeRow('UPCOMING', mode, 20)
      if (items.length) addRow('upcoming', upcomingRow(items))
      watchRow('UPCOMING', 'upcoming', upcomingRow)
    })
  }

  return page
}
