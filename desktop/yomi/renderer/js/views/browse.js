import { t } from '../i18n/index.js'
import { h, icon, S, api, data, go, errorBox, segmented, clear, setMode } from '../core.js'
import { carousel, posterCard } from '../components.js'
import { homeRow, activeProvider, catalogueOn, providerLabel, PROVIDERS, filterCapability, FILTER_CAPABILITY, sourceSwitcher } from '../metadata.js'
import { zhGenre, zhFormat, zhStatus } from '../i18n/zh-title.js'

const MODES = [['anime', 'Anime'], ['manga', 'Manga'], ['novel', 'Novels']].map(([v, l]) => [v, t(l)])
const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller']
const FORMATS = { anime: ['TV', 'TV_SHORT', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'], manga: ['MANGA', 'ONE_SHOT'], novel: [] }
const SORTS = [['TRENDING_DESC', 'Trending'], ['POPULARITY_DESC', 'Popularity'], ['SCORE_DESC', 'Score'], ['START_DATE_DESC', 'Newest'], ['SEARCH_MATCH', 'Best match']].map(([v, l]) => [v, t(l)])
const STATUSES = [['RELEASING', 'Releasing'], ['FINISHED', 'Finished'], ['NOT_YET_RELEASED', 'Upcoming'], ['HIATUS', 'Hiatus']].map(([v, l]) => [v, t(l)])

export async function discover({ params }) {
  const mode = params.mode
  const page = h('div', { class: 'page', style: { paddingLeft: 0, paddingRight: 0 } })
  const head = h('div', { style: { padding: '0 var(--pad)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 } },
    h('h1', { class: 'page-title', style: { margin: 0 } }, t(mode === 'anime' ? "Discover" : mode === 'manga' ? "Manga" : "Light novels")),
    h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } }, sourceSwitcher(mode), segmented(MODES, mode, (m) => setMode(m)), h('button', { class: 'btn', onclick: () => go(`/search?mode=${mode}`) }, icon('search', 18), t("Search & filter"))))
  const defs = [
    ['Trending', { sort: 'TRENDING_DESC' }], [mode === 'anime' ? 'Airing now' : 'Releasing now', { sort: 'POPULARITY_DESC', status: 'RELEASING' }],
    ['Popular', { sort: 'POPULARITY_DESC' }], ['Top rated', { sort: 'SCORE_DESC' }], ['Upcoming', { sort: 'POPULARITY_DESC', status: 'NOT_YET_RELEASED' }],
  ]
  // With MyAnimeList / MangaBaka (or the source catalogue) as the metadata source, Discover shows that catalogue's rows instead of AniList's.
  if (catalogueOn() || activeProvider(mode) !== 'anilist') {
    const rows = [['Trending', 'TRENDING'], [mode === 'anime' ? 'Airing now' : 'Releasing now', 'RECENT'], ['Popular', 'POPULAR']].map(([title, kind]) => [t(title), kind])
    const slots = rows.map(() => h('div'))
    page.append(head, h('p', { class: 'note', style: { padding: '0 var(--pad) 8px' } }, `${t("From")} ${catalogueOn() ? t('your source catalogue') : PROVIDERS[activeProvider(mode)].name}${t(". Change it with the preferences button in the corner.")}`), ...slots)
    rows.forEach(([title, kind], i) => homeRow(kind, mode, 20).then((r) => r.items.length && slots[i].replaceChildren(carousel(title, r.items, { more: () => go(`/search?mode=${mode}`) }))).catch((e) => slots[i].replaceChildren(errorBox(e))))
    return page
  }
  const slots = defs.map(() => h('div'))
  page.append(head, ...slots)
  defs.forEach(([title, q], i) => data('anilist:browse', { mode, perPage: 20, ...q }).then((r) => r.items.length && slots[i].replaceChildren(carousel(title, r.items, { more: () => go(`/search?mode=${mode}&sort=${q.sort}${q.status ? '&status=' + q.status : ''}`) }))).catch((e) => slots[i].replaceChildren(errorBox(e))))
  return page
}

export async function search({ query }) {
  const f = { mode: query.mode || S.mode, q: query.q || '', genre: query.genre || '', format: query.format || '', status: query.status || '', sort: query.sort || (query.q ? 'SEARCH_MATCH' : 'POPULARITY_DESC') }
  let pageNo = 1
  const grid = h('div', { class: 'grid' })
  const more = h('div', { style: { textAlign: 'center', margin: '26px 0' } })
  const state = h('div', { class: 'note', style: { marginBottom: 14 } })
  // 筛选器按 provider 能力启用：服务端不认的筛选器直接禁用并说明原因，
  // 而不是静默忽略用户的选择（0.1.7 之前是「带了筛选就整体回落到 AniList」——
  // 用户在 MAL 源下选了题材，会突然搜到 AniList 的结果，却没有任何提示）。
  const prov0 = activeProvider(f.mode)
  const cap = catalogueOn() ? FILTER_CAPABILITY.anilist : filterCapability(prov0)
  const sel = (key, opts, any, enabled = true, why = '') => {
    // title 只在禁用时给 —— 已启用的筛选器不该挂「不支持」的提示。
    const el = h('select', { class: 'input', 'aria-label': any, disabled: enabled ? null : true, title: enabled ? null : why },
      h('option', { value: '' }, t(any)), opts.map(([v, l]) => h('option', { value: v, selected: f[key] === v }, t(l))))
    if (enabled) el.onchange = () => ((f[key] = el.value), run(true))
    return el
  }
  const q = h('input', { class: 'input', placeholder: t("Search titles…"), value: f.q, autofocus: true })
  // 局部定时器变量不能叫 t：会遮蔽本文件顶部 import 的翻译函数 t，
  // 上面的 t("Search titles…") 会踩 TDZ（Cannot access 't' before initialization），整个搜索页必崩。
  let debounceTimer
  q.oninput = () => (clearTimeout(debounceTimer), (debounceTimer = setTimeout(() => ((f.q = q.value.trim()), f.q && (f.sort = 'SEARCH_MATCH'), run(true)), 350)))
  // 筛选下拉：value 保持 AniList 的英文原值（查询参数），label 显示中文。
  const whyGenre = t("This source doesn't filter by genre")
  const whyFormat = t("This source doesn't filter by format")
  const whyStatus = t("This source doesn't filter by status")
  const whySort = t("This source has a fixed order")
  const filters = h('div', { class: 'filters' }, q,
    sel('genre', GENRES.map((g) => [g, zhGenre(g)]), t("Any genre"), cap.genre, whyGenre),
    FORMATS[f.mode].length ? sel('format', FORMATS[f.mode].map((x) => [x, zhFormat(x)]), t("Any format"), cap.format, whyFormat) : h('div'),
    sel('status', STATUSES.map(([v]) => [v, zhStatus(v)]), t("Any status"), cap.status, whyStatus),
    sel('sort', SORTS, t("Sort by"), cap.sort, whySort))
  // 被禁用的筛选器要看得见原因 —— 悬停提示之外再加一行说明。
  const disabledNote = []
  if (!cap.genre) disabledNote.push(t("Genre"))
  if (!cap.format) disabledNote.push(t("Format"))
  if (!cap.status) disabledNote.push(t("Status"))
  if (!cap.sort) disabledNote.push(t("Sort by"))
  const capNote = disabledNote.length
    ? h('div', { class: 'note', style: { margin: '-6px 0 12px' } }, `${PROVIDERS[catalogueOn() ? 'anilist' : prov0].name} ${t("doesn't support filtering by")} ${disabledNote.join(' / ')}`)
    : null
  async function run(reset) {
    if (reset) {
      pageNo = 1
      clear(grid)
      // replaceState 改了 hash 仍会派发 hashchange —— app.js 收到就整页重渲染，
      // 页面重建后 pageNo 归 1，翻页的结果会被第 1 页覆盖掉。
      // 标记一下，让 app.js 跳过这一次重渲染（自己改的 URL 不需要重渲染）。
      // 标记要带目标 hash：布尔量会在下一次真正导航时残留，把「收藏」这类跳转吃掉。
      const url = '#/search?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v))
      window.__dsSkipHash = url
      history.replaceState(null, '', url)
    }
    state.textContent = t("Loading…")
    try {
      const prov = activeProvider(f.mode)
      // 「源站目录」开着时搜索的是源站目录（不走 metadata provider）。
      // 各筛选器按 provider 能力分别处理：provider 不认的筛选器在界面上已禁用，
      // 这里直接不传（0.1.7 之前是「带了任一筛选就整体回落到 AniList」——
      // 用户在 MAL 源下选题材，会突然搜到 AniList 的结果却毫无提示）。
      const provider = catalogueOn() ? 'anilist' : prov
      const c = catalogueOn() ? FILTER_CAPABILITY.anilist : filterCapability(prov)
      const r = await api('meta:query', {
        provider, query: f.q, mode: f.mode,
        genre: c.genre ? f.genre : '',
        format: c.format ? f.format : '',
        status: c.status ? f.status : '',
        sort: c.sort ? f.sort : '',
        page: pageNo, perPage: 30,
      })
      grid.append(...r.items.map((m) => posterCard(m)))
      state.textContent = grid.children.length ? (provider === 'anilist' ? '' : `${t("From")} ${PROVIDERS[provider].name}`) : t("No results.")
      more.replaceChildren(r.hasNext ? h('button', { class: 'btn', onclick: () => (pageNo++, run(false)) }, t("Load more")) : '')
    } catch (e) { state.textContent = ''; grid.replaceChildren(errorBox(e, () => run(true))) }
  }
  run(true)
  return h('div', { class: 'page' }, h('h1', { class: 'page-title' }, t("Search"), segmented(MODES, f.mode, (m) => setMode(m))),
    h('div', { class: 'src-bar' }, sourceSwitcher(f.mode)), filters, capNote, state, grid, more)
}
