// Metadata, the way the mobile app does it. One global choice of tracker (AniList / MyAnimeList / MangaBaka) drives Home, search and the
// info shown for a title opened from a source; "Source catalogue" swaps Home to what the installed sources list; "Covers & info from tracker"
// decides whether a title opened from a source shows the tracker's page or the source's. The same sheets as Yugen: Preferences,
// Metadata and Library filters.
import { t } from './i18n/index.js'
import { h, icon, S, api, data, go, sheet, toast, saveSettings, switchEl, norm, modeOf } from './core.js'
import { installedSources, srcLabel } from './ext-ui.js'
import { srcId, openSourceTitle } from './srcmedia.js'
import { zhGenre } from './i18n/zh-title.js'

export const PROVIDERS = {
  anilist: { name: 'AniList', short: 'AL', desc: t('Browse and your list, signed out or in') },
  mal: { name: 'MyAnimeList', short: 'MAL', desc: t('Rankings and search, no sign-in needed') },
  mangabaka: { name: 'MangaBaka', short: 'MB', desc: t('Comics and novels catalogue') },
  bangumi: { name: 'Bangumi', short: 'BGM', desc: '中文标题、中文简介与分类浏览' },
}
export const MODE_NAMES = { anime: 'Anime', manga: 'Manga', novel: 'Novel' }

// ---- 数据源切换控件 ----------------------------------------------------------------
// 日程 / 发现 / 搜索 / 更新 四页的顶部都放这个：换源不用去设置里翻。
// 当前模式不支持的源（ MangaBaka 没有动画）置灰并说明原因，不让用户点了才发现是空的。
export const PROVIDER_ORDER = ['anilist', 'mal', 'mangabaka', 'bangumi']

// 切源：写设置（同时关掉「源站目录」——用户明确选了平台，目录模式就没意义了）+ 重渲染当前页。
export async function switchProvider(p) {
  if (!PROVIDERS[p]) return
  await saveSettings({ metadata: p, catalogue: false })
  window.dispatchEvent(new Event('ds:refresh'))
}

// 一排平台按钮。onPick 不传时走默认的 switchProvider。
export function sourceSwitcher(mode = S.mode, onPick) {
  const cur = activeProvider(mode)
  const wrap = h('div', { class: 'src-switch', role: 'group', 'aria-label': t("Data source") })
  for (const p of PROVIDER_ORDER) {
    const ok = supports(p, mode)
    const b = h('button', {
      class: 'src-btn' + (p === cur ? ' on' : '') + (ok ? '' : ' off'),
      title: ok ? PROVIDERS[p].name : t("Not available for this type"),
      'aria-pressed': p === cur ? 'true' : 'false',
      onclick: () => { if (!ok || p === cur) return; onPick ? onPick(p) : switchProvider(p) },
    }, h('i', { class: 'src-logo ' + p }, PROVIDERS[p].short), h('span', null, PROVIDERS[p].name))
    wrap.append(b)
  }
  return wrap
}

export const supports = (provider, mode) => provider === 'anilist' || provider === 'mal' || (provider === 'mangabaka' && mode !== 'anime') || provider === 'bangumi'

// ---- 每家 provider 的搜索筛选能力（全部实测得出，不是照文档抄的）------------------------
//
// 判定方法：同一组请求只改一个参数，比对返回的结果集 —— 完全一样就是被服务端忽略。
// （只看「请求没报错」会误判：MAL 与 Bangumi 都是不报错但静默忽略。）
//
// AniList  : 全都支持。genre 是英文原值（'Action'），format 是 MediaFormat 枚举。
// MAL      : **一个筛选器都不支持。** genre / status / type / media_type 全部被静默忽略
//            （实测四种 status 取值、四种 media_type 取值的结果集与 baseline 完全一致；
//            genre id 映射端点 404）。只有 limit + offset 分页是真的。
// MangaBaka: 支持 status 与 type（这两个在 q 与无 q 下都生效，结果集真的会变）。
//            genre 只认一部分英文值（实测 'Horror' 生效，'Action'/'Comedy' 被忽略），
//            且它的 genre 名表与 AniList 不同，不能直接复用 AniList 的 18 个。
// Bangumi  : filter 里传 genre 会被**静默忽略**（加与不加结果集完全一样）——
//            它的分类靠 type / meta_tags / tag，不是 genre。
//
// 只列「服务端真认」的筛选器。界面上其余的要么禁用、要么明说。
export const FILTER_CAPABILITY = {
  anilist: { genre: true, format: true, status: true, sort: true },
  mal: { genre: false, format: false, status: false, sort: false },
  mangabaka: { genre: false, format: true, status: true, sort: false },
  bangumi: { genre: false, format: false, status: false, sort: false },
}
// MangaBaka 的 status 枚举（实测报错信息里给的完整取值：cancelled|completed|hiatus|releasing|unknown|upcoming）。
export const MB_STATUS_MAP = { RELEASING: 'releasing', FINISHED: 'completed', NOT_YET_RELEASED: 'upcoming', HIATUS: 'hiatus' }
// MangaBaka 的 type 枚举。
export const MB_FORMAT_MAP = { MANGA: 'manga', ONE_SHOT: 'one_shot', NOVEL: 'novel' }
// 当前 provider 支持哪些筛选器（catalogueOn 时搜索走源站目录，不走 metadata provider）。
export const filterCapability = (provider) => FILTER_CAPABILITY[provider] || FILTER_CAPABILITY.anilist
// The tracker actually in use for [mode]: the chosen one, or AniList when the chosen one has nothing for this mode (MangaBaka has no anime).
export const activeProvider = (mode = S.mode) => (supports(S.settings.metadata, mode) ? S.settings.metadata : 'anilist')
// The platform's own sub-category (Bangumi: anime-tv / book-manga / …). AniList has none.
export const activeCategory = () => (activeProvider() === 'bangumi' ? (S.settings.category || '') : '')
export const catalogueOn = () => !!S.settings.catalogue
export const fromTracker = () => S.settings.fromTracker !== false
export const catalogueSource = (mode = S.mode) => S.settings.catalogueSource?.[mode] || ''
export const filters = () => ({ include: S.settings.homeFilters?.include || [], exclude: S.settings.homeFilters?.exclude || [] })

// ---- titles that come from MyAnimeList / MangaBaka (no AniList id) ----------------------------------------------------------------
export const isMetaId = (id) => typeof id === 'string' && id.startsWith('meta-')
export async function buildMetaMedia(id, mode) {
  const [, provider, ...rest] = id.split('-')
  const media = await api('meta:byId', { provider, id: rest.join('-'), mode })
  if (!media) throw new Error(`${PROVIDERS[provider]?.name || 'The tracker'} has no such title`)
  return media
}

// Listing installed sources may have to start the extension runtime; never let that hold a sheet or a Home row hostage.
const safeSources = (mode, ms = 2500) => Promise.race([installedSources(mode).catch(() => []), new Promise((r) => setTimeout(() => r([]), ms))])

// A source's catalogue item, shaped like a tracker title so cards and the banner can show it.
function catalogMedia(src, it, mode) {
  const cover = it.cover || ''
  return {
    id: srcId({ s: src.id, u: it.url, t: it.title, c: cover }), isSource: true, catalog: { src, item: it }, type: mode === 'anime' ? 'ANIME' : 'MANGA',
    format: mode === 'anime' ? 'TV' : mode === 'novel' ? 'NOVEL' : 'MANGA', title: { romaji: it.title, english: it.title, native: null, userPreferred: it.title },
    coverImage: { large: cover, extraLarge: cover }, bannerImage: null, genres: [], averageScore: null, synonyms: [],
  }
}

// What every card / banner click does: a source title goes through the tracker match, a MyAnimeList / MangaBaka title opens its own page, an AniList one its page.
export function openMedia(m) {
  if (m.catalog) return openSourceTitle(m.catalog.src, m.catalog.item)
  return go(`/media/${modeOf(m)}/${m.id}`)
}

// ---- Home rows ----------------------------------------------------------------------------------------------------------------------
async function catalogueItems(kind, mode, limit) {
  const all = await safeSources(mode, 8000)
  const wanted = catalogueSource(mode)
  const list = wanted ? all.filter((s) => s.id === wanted) : all.slice(0, 4)
  const latest = kind === 'RECENT'
  const lists = await Promise.all(list.map(async (src) => {
    if (latest && !src.supportsLatest) return []
    const r = await api('ext:browse', { sourceId: src.id, kind: latest ? 'latest' : 'popular', query: '', page: kind === 'POPULAR' ? 2 : 1 }).catch(() => null)
    return (r?.list || []).map((it) => catalogMedia(src, it, mode))
  }))
  const out = [], seen = new Set()
  for (let i = 0; out.length < limit && lists.some((l) => i < l.length); i++)
    for (const l of lists) if (l[i] && !seen.has(norm(titleKey(l[i]))) && seen.add(norm(titleKey(l[i])))) out.push(l[i])
  return out.slice(0, limit)
}
const titleKey = (m) => m.title.romaji

// One Home row (TRENDING feeds the banner and the Trending row, POPULAR, RECENT). Mirrors the mobile rules: with the source catalogue on the rows come from the
// sources; otherwise from the tracker, and when the tracker has nothing for a row (MyAnimeList has no recent manga) the sources fill in so it is never missing.
export async function homeRow(kind, mode, limit = 20) {
  const f = filters()
  // 季度行（SEASON / UPCOMING）只有 AniList 与 Bangumi 有季度概念：
  // AniList 有 season/seasonYear 标签，Bangumi 用首播日期窗口；MAL 与 MangaBaka 都没有 → 一律用 AniList。
  const seasonal = kind === 'SEASON' || kind === 'UPCOMING'
  if (catalogueOn() && !seasonal) return { items: await catalogueItems(kind, mode, limit).catch(() => []), from: 'sources' }
  const provider = seasonal ? (activeProvider(mode) === 'bangumi' ? 'bangumi' : 'anilist') : activeProvider(mode)
  if (provider === 'anilist' && mode === 'anime' && kind === 'RECENT' && !f.include.length && !f.exclude.length)
    return { items: (await data('anilist:recent')).map((x) => x.media).slice(0, limit), from: provider }
  const args = { provider, kind, mode, perPage: limit, include: f.include, exclude: f.exclude, category: activeCategory() }
  let items = await data('meta:list', args).catch(() => [])
  if (!items.length && provider !== 'anilist') {
    // 源站目录没有季度概念，别拿「源站热门」冒充「本季热门」—— 季度行直接回落到 AniList。
    if (!seasonal) {
      items = await catalogueItems(kind, mode, limit).catch(() => [])
      if (items.length) return { items, from: 'sources' }
    }
    items = await data('meta:list', { ...args, provider: 'anilist', category: '' }).catch(() => [])
    return { items, from: 'anilist' }
  }
  return { items, from: provider }
}
export const providerLabel = (from) => (from === 'sources' ? 'your sources' : PROVIDERS[from]?.name || 'AniList')

// ---- Continue / last title (the floating mode button) -------------------------------------------------------------------------------
// The title to resume in [mode]: what you opened last (history), else your newest "Current" tracker entry.
export async function lastTitle(mode) {
  const hist = await api('history:list').catch(() => [])
  const e = (hist || []).find((x) => x.mode === mode)
  if (e) return { id: e.id, mode, title: e.title }
  const list = await data('track:list', { mode }).catch(() => [])
  const cur = (Array.isArray(list) ? list : []).filter((x) => x.status === 'CURRENT').sort((a, b) => b.updatedAt - a.updatedAt)[0]
  return cur ? { id: cur.mediaId ?? cur.media?.id, mode, title: cur.media?.title?.userPreferred } : null
}
export const continuePath = (t) => `/media/${t.mode}/${t.id}/${t.mode === 'anime' ? 'episodes' : 'chapters'}?continue=1`

// ---- sheets ---------------------------------------------------------------------------------------------------------------------------
const refreshHome = () => window.dispatchEvent(new Event('ds:refresh'))
const logo = (p) => h('div', { class: 'md-logo ' + p }, PROVIDERS[p].short)
function row({ lead, title, sub, selected, trailing, onclick, accent }) {
  return h('div', { class: 'md-row' + (selected ? ' on' : ''), onclick },
    lead, h('div', { class: 'tx' }, h('b', null, title), sub != null && h('span', { style: accent ? { color: accent } : null }, sub)), trailing || (selected ? icon('check', 20) : null))
}
const switchRow = ({ lead, title, sub, on, onChange }) => {
  const sw = switchEl(on, onChange)
  const r = row({ lead, title, sub, trailing: sw, onclick: (e) => !sw.contains(e.target) && sw.click() })
  return r
}

// "Source catalogue" -> which source's catalogue Home shows.
async function openCataloguePicker() {
  const mode = S.mode
  const sources = await safeSources(mode)
  let close
  const pick = async (id) => { close(); await saveSettings({ catalogueSource: { [mode]: id } }); refreshHome() }
  const body = h('div', { class: 'md-list' },
    row({ lead: icon('grid', 24), title: t("All sources"), sub: t('Mix the catalogues of your installed sources'), selected: !catalogueSource(mode), onclick: () => pick('') }),
    ...sources.map((s) => row({ lead: icon('puzzle', 24), title: srcLabel(s), sub: s.supportsLatest ? 'Popular and latest' : 'Popular', selected: catalogueSource(mode) === s.id, onclick: () => pick(s.id) })),
    !sources.length && h('p', { class: 'note', style: { padding: '14px 24px' } }, `No ${mode} ${t("sources are installed yet. Add one in Extensions.")}`))
  close = sheet({ title: t("Catalogue source"), body, side: 'center' })
}

export async function openMetadataSheet() {
  const mode = S.mode, name = MODE_NAMES[mode]
  const sources = await safeSources(mode)
  const picked = sources.find((s) => s.id === catalogueSource(mode))
  let close
  const apply = async (patch) => { close(); await saveSettings(patch); refreshHome() }
  const effective = activeProvider(mode)
  const body = h('div', { class: 'md-list' },
    h('p', { class: 'note', style: { padding: '0 24px 8px' } }, `${t("Where")} ${name.toLowerCase()} info comes from`),
    ...Object.keys(PROVIDERS).filter((p) => supports(p, mode)).map((p) =>
      row({ lead: logo(p), title: PROVIDERS[p].name, sub: PROVIDERS[p].desc, selected: !catalogueOn() && effective === p, onclick: () => apply({ metadata: p, catalogue: false }) })),
    switchRow({ lead: icon('image', 24), title: t("Covers & info from tracker"), sub: t('Use tracker covers and details'), on: fromTracker(), onChange: (v) => apply({ fromTracker: v }) }),
    h('div', { class: 'md-sep' }),
    switchRow({
      lead: icon('puzzle', 24), title: t("Source catalogue"), sub: t('Show installed source lists in Home'), on: catalogueOn(),
      onChange: (v) => { if (v && !sources.length) toast(`No ${mode} ${t("sources are installed yet, so Home will fall back to the tracker")}`, true); apply({ catalogue: v }) },
    }),
    catalogueOn() && row({ lead: icon('chevR', 24), title: t("Catalogue source"), sub: picked ? srcLabel(picked) : 'All sources', onclick: () => { close(); openCataloguePicker() } }))
  close = sheet({ title: `${name} metadata`, body, side: 'center' })
}

const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller']
export function openFiltersSheet() {
  const inc = new Set(filters().include), exc = new Set(filters().exclude)
  let close
  const chips = h('div', { class: 'md-chips' })
  const draw = () => chips.replaceChildren(...GENRES.map((g) => h('button', {
    class: 'md-chip' + (inc.has(g) ? ' inc' : exc.has(g) ? ' exc' : ''), title: inc.has(g) ? 'Included (click to exclude)' : exc.has(g) ? 'Excluded (click to clear)' : 'Click to include',
    onclick: () => { inc.has(g) ? (inc.delete(g), exc.add(g)) : exc.has(g) ? exc.delete(g) : inc.add(g); draw() },
  // 题材筛选器：显示中文，inc/exc 集合里存英文原值（那是 AniList 的 genre_in 参数）
  }, inc.has(g) ? '+ ' + zhGenre(g) : exc.has(g) ? '− ' + zhGenre(g) : zhGenre(g))))
  draw()
  const adult = switchRow({ lead: icon('eye', 24), title: t("Show adult content"), sub: t('Includes adult titles in Home and search'), on: !S.settings.hideAdult, onChange: (v) => saveSettings({ hideAdult: !v }) })
  const body = h('div', { class: 'md-list' },
    h('p', { class: 'note', style: { padding: '0 24px 10px' } }, t("Click a genre to include it, again to exclude it, again to clear it. Applies to the Home banner and rows.")), chips, adult,
    h('div', { style: { display: 'flex', gap: 10, justifyContent: 'flex-end', padding: '16px 24px 6px' } },
      h('button', { class: 'btn', onclick: () => (inc.clear(), exc.clear(), draw()) }, t("Clear")),
      h('button', { class: 'btn primary', onclick: async () => { close(); await saveSettings({ homeFilters: { include: [...inc], exclude: [...exc] } }); refreshHome() } }, t("Apply"))))
  close = sheet({ title: t("Library filters"), body, side: 'center' })
}

const BANNERS = { spotlight: 'Spotlight', card: 'Card', panels: 'Panels' }
// "Yugen preferences": the floating preferences button's sheet.
export async function openPrefsSheet() {
  const { CAROUSELS } = await import('./views/home.js')
  const mode = S.mode, f = filters(), n = f.include.length + f.exclude.length
  const on = CAROUSELS.length - (S.settings.hiddenCarousels || []).length
  const incognito = switchEl(S.settings.incognito, async (v) => { await saveSettings({ incognito: v }); window.dispatchEvent(new Event('ds:route')) })
  let close
  const card = ({ ico, color, title, sub, trailing, onclick }) => h('div', { class: 'pf-card', onclick },
    h('div', { class: 'pf-ico', style: { color, background: `color-mix(in srgb, ${color} 16%, transparent)` } }, icon(ico, 22)), h('div', { class: 'tx' }, h('b', null, title), h('span', { style: color && sub.accent ? { color } : null }, sub.text ?? sub)), trailing)
  const body = h('div', { class: 'pf-list' },
    card({ ico: 'eyeoff', color: '#c084fc', title: t("Incognito mode"), sub: t('Pause reading history tracking'), trailing: incognito, onclick: (e) => !incognito.contains(e.target) && incognito.click() }),
    card({ ico: 'filter', color: '#60a5fa', title: t("Library filters"), sub: t('Genre and release status filters'), trailing: n ? h('span', { class: 'pf-badge' }, `${n} active`) : null, onclick: () => { close(); openFiltersSheet() } }),
    card({ ico: 'puzzle', color: '#34d399', title: t("Metadata source"), sub: { text: `${t("Active:")} ${catalogueOn() ? 'Source catalogue' : PROVIDERS[activeProvider(mode)].name}`, accent: true }, trailing: h('span', { class: 'note' }, t("Configure ›")), onclick: () => { close(); openMetadataSheet() } }),
    card({ ico: 'sliders', color: '#fbbf24', title: t("Home layout"), sub: { text: `${BANNERS[S.settings.bannerStyle] || 'Spotlight'} · ${on} carousels on`, accent: true }, trailing: icon('chevR', 20), onclick: () => { close(); go('/settings/home') } }),
    h('div', { class: 'pf-foot' },
      h('button', { class: 'btn', onclick: () => { close(); go('/library') } }, icon('library', 18), t("Local library")),
      h('button', { class: 'btn', onclick: async () => { close(); await api('cache:clear'); refreshHome() } }, icon('sync', 18), t("Refresh")),
      h('button', { class: 'btn', onclick: () => { close(); go('/settings') } }, icon('gear', 18), t("Settings"))))
  close = sheet({ title: t("Yomi preferences"), body, side: 'center' })
}
