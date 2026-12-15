import { t } from '../i18n/index.js'
import { h, icon, S, api, data, go, menu, titleOf, coverOf, bannerOf, unit, totalOf, pretty, stripHtml, STATUS, STATUS_ICON, toast, freshWatch, trackerProvider } from '../core.js'
import { carousel, posterCard, expandable } from '../components.js'
import { openTrackingSheet, openEpisodesSheet, openChaptersSheet, openNovelReader, openPlayer } from '../overlays.js'
import { createSession, sourceChip, openSourcePicker } from '../source-session.js'
import { chapterOrder, setChapterOrder } from '../prefs.js'
import { findLocal, countdown, mins, when, waveBar, infoGrid, altTitles, sourceState } from './shared.js'
import { watchPage } from './watch.js'
import { isSrcId, buildSourceMedia, findOnTracker } from '../srcmedia.js'
import { isMetaId, buildMetaMedia } from '../metadata.js'
import { favMenu, isFav } from '../library-data.js'
import { chaptersPage } from './chapters.js'
import { zhGenre, zhTag, zhDescription } from '../i18n/zh-title.js'
import { novelChaptersPage } from './novel-chapters.js'

export { findLocal }

// ---- Bangumi 专属区块 --------------------------------------------------------------
// 网页版 Bangumi 一个作品页上的东西，这里都拿过来：
//   infobox（全部字段）· 站内评分分布 + 排名 · 收藏统计分布条 · 标签票数
//   角色（含声优）· 制作人员（按职位分组）· 关联条目 · 中文章节表 · 站内评论
const BGM_COLLECTION_LABELS = () => [
  [t("Collected"), 'collect'], [t("Watching"), 'doing'], [t("Wishlist"), 'wish'],
  [t("On hold"), 'on_hold'], [t("Dropped"), 'dropped'],
]

function bgmInfoBox(bgm) {
  if (!bgm?.infobox?.length) return null
  // 别名单独一行放前面（网页版也把它排在最前），其余字段按原顺序。
  const alias = bgm.infobox.find((i) => i.key === '别名')
  const rest = bgm.infobox.filter((i) => i !== alias)
  const rows = [...(alias ? [alias] : []), ...rest]
  // 折叠态只给前 6 行，剩下的点开在原地浮层里看（详情页一屏放不下这么多字段）。
  const dl = (list) => h('dl', { class: 'kv' }, list.flatMap((i) => [
    h('dt', null, i.key),
    h('dd', null, i.values.join(' · ') || '—'),
  ]))
  return expandable({
    title: t("All information on Bangumi"), badge: `${rows.length}`,
    preview: dl(rows.slice(0, 6)), full: () => dl(rows), wide: true,
  })
}

function bgmRatingBox(bgm, score) {
  const dist = bgm?.ratingCount
  if (!dist) return null
  const rows = []
  for (let i = 10; i >= 1; i--) {
    const n = dist[String(i)] || dist[i] || 0
    if (!n) continue
    rows.push([i, n])
  }
  const max = Math.max(1, ...rows.map((r) => r[1]))
  const total = rows.reduce((n, r) => n + r[1], 0)
  // 站内分用 Bangumi 自己的 ratingScore（0-10）；拿不到时回落到 averageScore（0-100）。
  const s = bgm?.ratingScore != null ? bgm.ratingScore : score ? score / 10 : null
  return h('div', { class: 'card' },
    h('div', { class: 'h3', style: { marginTop: 0 } }, t("Rating on Bangumi"),
      h('span', { class: 'chip' }, `★ ${s != null ? s.toFixed(1) : '—'}`), h('span', { class: 'chip' }, `${total.toLocaleString()} ${t("ratings")}`),
      bgm.ratingRank ? h('span', { class: 'chip' }, `${t("Rank")} #${bgm.ratingRank}`) : null),
    h('div', { style: { display: 'grid', gap: '4px', marginTop: 10 } }, rows.map(([star, n]) => h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: '12px' } },
      h('span', { style: { width: 26, textAlign: 'right', color: 'var(--muted)' } }, `${star} ★`),
      h('div', { style: { flex: 1, height: '8px', borderRadius: '99px', background: 'var(--surface-3)', overflow: 'hidden' } },
        h('i', { style: { display: 'block', height: '100%', width: (n / max) * 100 + '%', background: 'rgb(var(--accent))' } })),
      h('span', { style: { width: 58, textAlign: 'right', color: 'var(--muted)' } }, n.toLocaleString())))))
}

// 收藏统计：网页版是一条按比例分段的长条（想看/看过/在看/搁置/抛弃），下面列各状态人数。
function bgmCollectionBox(bgm) {
  const c = bgm?.collection
  if (!c) return null
  const items = BGM_COLLECTION_LABELS().map(([label, key]) => [label, c[key] || 0])
  const total = items.reduce((n, [, v]) => n + v, 0)
  if (!total) return null
  const colors = ['rgb(var(--accent))', '#4c9be8', '#e8a33c', '#9b7fe0', '#8a9099']
  return h('div', { class: 'card' },
    h('div', { class: 'h3', style: { marginTop: 0 } }, t("Collection counts on Bangumi"),
      h('span', { class: 'chip' }, `${total.toLocaleString()} ${t("in total")}`)),
    h('div', { class: 'bgm-bar' }, items.filter(([, v]) => v).map(([, v], i) =>
      h('i', { style: { width: (v / total) * 100 + '%', background: colors[i % colors.length] }, title: `${items[i][0]} ${v}` }))),
    h('div', { class: 'd-chips', style: { marginTop: 10 } }, items.map(([label, v], i) =>
      h('span', { class: 'chip' }, h('i', { class: 'dot', style: { background: colors[i % colors.length] } }), `${label} ${v.toLocaleString()}`))))
}

// 角色（含声优）：网页版每个角色一张头像 + 角色名 + 职位 + 声优。
// 一部动画有几十个角色（实测 34），主角优先、闲角垫后，超过上限的折叠起来。
function bgmCharactersBox(chars) {
  if (!chars?.length) return null
  const ORDER = { '主角': 0, '主要角色': 0, '配角': 1, '次要角色': 1, '闲角': 2, '路人': 3, '旁白': 4 }
  const sorted = [...chars].sort((a, b) => (ORDER[a.relation] ?? 1) - (ORDER[b.relation] ?? 1))
  const MAX = 8
  const card = (c) => h('div', { class: 'bc' },
    h('img', { src: c.images?.medium || c.images?.large || '', alt: '', loading: 'lazy' }),
    h('div', { class: 'n' }, c.name),
    h('div', { class: 'r' }, c.relation || ''),
    c.actors?.length ? h('div', { class: 'a' }, c.actors.map((a) => a.name).join(' / ')) : null)
  const grid = (list) => h('div', { class: 'bgm-chars' }, list.map(card))
  // 折叠态 8 个，浮层里给全部。
  return expandable({
    title: t("Characters"), badge: `${chars.length}`,
    preview: grid(sorted.slice(0, MAX)), full: () => grid(sorted), wide: true,
  })
}

// 制作人员：按职位分组（导演 / 脚本 / 分镜 / 原画 …），每组一行。
// 一部动画有几百条（实测 426），全列出来没法看：关键职位在前，每组最多 12 人，
// 每组超过 12 人时折叠成一个「展开」的按钮。
function bgmStaffBox(persons) {
  if (!persons?.length) return null
  const groups = new Map()
  for (const p of persons) {
    const role = p.relation || t("Other")
    if (!groups.has(role)) groups.set(role, [])
    groups.get(role).push(p.name)
  }
  // 关键职位排前面：导演/系列构成/脚本/原作/制作这些是读者最先想看的。
  const PRIORITY = ['导演', '監督', '系列构成', '脚本', '原作', '製作', '制作', '企划', '企画', '摄影监督', '作画监督']
  const entries = [...groups.entries()].sort((a, b) => {
    const pa = PRIORITY.indexOf(a[0]), pb = PRIORITY.indexOf(b[0])
    if (pa !== -1 && pb !== -1) return pa - pb
    if (pa !== -1) return -1
    if (pb !== -1) return 1
    return a[0].localeCompare(b[0], 'zh')
  })
  // 一部动画有几百条（实测 426）：折叠态只给前 6 个职位的完整名单，
  // 其余职位在浮层里展开，每个职位最多 12 人（再多的在浮层里也只列 12 + 计数）。
  const MAX = 12
  const dl = (list, cap = 0) => h('dl', { class: 'kv' }, list.flatMap(([role, names]) => {
    const shown = cap ? names.slice(0, cap) : names
    const rest = names.length - shown.length
    return [h('dt', null, role), h('dd', null, shown.join('、') + (rest > 0 ? ` … +${rest}` : ''))]
  }))
  return expandable({
    title: t("Staff"), badge: `${persons.length}`,
    preview: dl(entries.slice(0, 6)), full: () => dl(entries, MAX), wide: true,
  })
}

// 关联条目：书籍 / 续集 / 片头曲 / 广播剧 …（网页版的「关联条目」栏）。
// 深链：能进应用内条目页的（动画 / 书籍）走应用内路由；
// 音乐 / 三次元这类应用里没有对应模式的，才退回开网页。
// Bangumi 的 type：1=书籍 2=动画 3=音乐 6=三次元；platform 决定书籍是漫画还是小说。
function bgmRelationsBox(rels) {
  if (!rels?.length) return null
  const chip = (r) => {
    const t2 = r.type === 2 ? 'anime' : r.type === 1 ? (r.platform === '小说' || r.platform === '轻小说' ? 'novel' : 'manga') : null
    return h('a', {
      class: 'chip btn-like', href: '#', rel: 'noreferrer',
      onclick: (e) => {
        e.preventDefault()
        if (t2) return go(`/media/${t2}/meta-bangumi-${r.id}`)
        window.open(`https://bgm.tv/subject/${r.id}`)
      },
    }, h('b', null, r.name_cn || r.name), r.relation ? h('span', { style: { opacity: 0.65, marginLeft: 6 } }, r.relation) : null)
  }
  const chips = (list) => h('div', { class: 'd-chips', style: { marginTop: 4 } }, list.map(chip))
  return expandable({
    title: t("Related works"), badge: `${rels.length}`,
    preview: chips(rels.slice(0, 6)), full: () => chips(rels), wide: true,
  })
}

// 章节表：Bangumi 的章节名是中文的（网页版那一栏），带放送日期与每集简介。
function bgmEpisodesBox(eps) {
  if (!eps?.length) return null
  const row = (e) => h('div', { class: 'be' },
    h('div', { class: 'n' }, e.name_cn || e.name),
    h('div', { class: 'm' }, `EP ${e.ep}` + (e.airdate ? ` · ${e.airdate}` : '') + (e.comment ? ` · ${e.comment} ${t("comments")}` : '')),
    e.desc ? h('div', { class: 'd' }, e.desc.replace(/\r/g, '').split('\n')[0].slice(0, 160)) : null)
  const list = (arr) => h('div', { class: 'bgm-eps' }, arr.map(row))
  // 折叠态给前 5 集，浮层里给全部（每集带剧情简介）。
  return expandable({
    title: t("Episodes on Bangumi"), badge: `${eps.length}`,
    preview: list(eps.slice(0, 5)), full: () => list(eps), wide: true,
  })
}

// 站内评论：网页版每页 20 条，后面还有（实测某条目 373 页），所以给「加载更多」。
function bgmCommentsBox(comments, siteUrl, onMore, hasNext) {
  if (!comments?.length) return null
  const row = (c) => h('div', { class: 's-row' },
    h('div', null, h('b', null, c.user), c.status ? h('span', { class: 'chip', style: { marginLeft: 8 } }, c.status) : null,
      h('div', { class: 'd' }, c.time ? `@ ${c.time}` : ''),
      // 评论正文原样保留段落换行（pre-wrap），但限宽 —— 不限宽时行会被拉得很长。
      h('div', { class: 'cmt-text' }, c.text)),
    c.score ? h('span', { class: 'chip acc' }, `★ ${c.score}`) : null)
  // 浮层里的分页按钮：网页版每页 20 条，后面还有（实测某条目 373 页）。
  const full = () => {
    const list = h('div', { class: 'cmt-list' })
    list.replaceChildren(...comments.map(row))
    if (hasNext && onMore) {
      list.append(h('button', { class: 'btn sm', style: { marginTop: 10 }, onclick: async (e) => {
        const b = e.currentTarget
        b.disabled = true; b.textContent = t("Loading…")
        let got = null
        try {
          got = await onMore()
        } catch (err) {
          // 请求失败不能把按钮删掉 —— 那样用户没法重试。
          b.disabled = false
          b.textContent = t("Load more")
          b.title = err?.message || ''
          toast(err?.message || t("Request failed"), true)
          return
        }
        b.disabled = false
        if (got?.length) { list.append(...got.map(row)); b.textContent = t("Load more") }
        else {
          // 真的没有更多了才移除按钮。
          b.remove()
        }
      } }, t("Load more")))
    }
    return list
  }
  // 折叠态只给 4 条，正文限宽（原来挤在 320px 的窄列里，每行只有 4-6 个字）。
  return expandable({
    title: t("Comments on Bangumi"), badge: `${comments.length}`,
    extra: siteUrl ? h('a', { href: '#', class: 'chip btn-like', onclick: (e) => { e.preventDefault(); window.open(siteUrl + '/comments') } }, t("Open on Bangumi")) : null,
    preview: h('div', { class: 'cmt-list' }, comments.slice(0, 4).map(row)),
    full, wide: true,
  })
}

async function loadCtx(params) {
  const mode = params.type
  // Bangumi（meta- 前缀）与 AniList 走两条缓存键：前者走 meta:byId，后者走 anilist:details
  const isMeta = isMetaId(params.id)
  const media = isSrcId(params.id) ? await buildSourceMedia(params.id, mode) : isMeta ? await buildMetaMedia(params.id, mode) : await data('anilist:details', { id: +params.id })
  const [entryRes, lib] = await Promise.all([api('track:entry', { mediaId: media.id, mode }).catch(() => ({ data: null })), api('library:get').catch(() => null)])
  // 缓存键：后台刷完这条数据时会推过来，详情页据此就地刷新
  const cacheKey = isMeta
    ? { prefix: 'meta:byId', args: { provider: media.meta?.provider || 'bangumi', id: media.meta?.id ?? params.id, mode } }
    : { prefix: 'anilist:details', args: { id: +params.id } }
  return { media, mode, entry: entryRes.data, lib, local: findLocal(lib, media, mode), cacheKey }
}

// /media/:type/:id  The details page, same as the Android app: banner, description, info. Anime and manga never jump straight
// into their episode / chapter page; the Episodes / Chapters entry on this page opens it.
export async function details({ params }) {
  return classic(await loadCtx(params))
}
// /media/anime/:id/episodes  YouTube-style episode page (player + episode list). Opened from the details page.
export async function episodesPage({ params, query }) {
  const ctx = { ...(await loadCtx(params)), autoplay: !!query?.continue }
  return ctx.mode === 'anime' ? watchPage(ctx) : classic(ctx)
}
// /media/manga|novel/:id/chapters  Chapter workspace: Chapters / Page Previews / Bookmarks tabs and a live page inspector.
export async function chaptersRoute({ params, query }) {
  const ctx = { ...(await loadCtx(params)), autoplay: !!query?.continue }
  return ctx.mode === 'manga' ? chaptersPage(ctx) : ctx.mode === 'novel' ? novelChaptersPage(ctx) : classic(ctx)
}

function classic({ media, mode, entry, local, cacheKey }) {
  const total = totalOf(media)
  const session = createSession({ media, mode })
  const hero = h('div', { class: 'd-actions' })
  const progCard = h('div')
  const list = h('div', { class: 'chap-list' })
  const listHead = h('div', { class: 'chap-head' })
  const fab = h('div', { class: 'cta-wrap' })
  let order = chapterOrder(), filter = ''
  const anime = mode === 'anime'

  const onProgress = (r) => { entry = { ...(entry || {}), ...r }; draw() }
  const progress = () => entry?.progress || 0
  // Bangumi 详情页拉到的真实章节名（bgm:detail 到达后填进来）—— 播放器的集数列表用它。
  let bgmEpisodes = null

  // ---- continue: the linked source is already resolved, so this opens the next chapter / episode straight away ----
  async function cont(fromStart) {
    const prog = fromStart ? 0 : progress()
    if (mode === 'novel' && session.status !== 'ready') return local ? openNovelReader({ path: local.files[0].path, title: local.title }) : toast(t("No local EPUB found. Add your novel folder in Settings > Library."))
    if (session.status === 'ready') return session.open(session.next(prog), onProgress)
    if (session.status === 'resolving' || session.status === 'loading') return toast(t("Still finding your source…"))
    const next = prog + 1
    if (anime) {
      const files = local?.files.filter((f) => f.episode != null) || [], f = files.find((x) => x.episode === next)
      if (f) return openPlayer({ title: titleOf(media), files, index: files.indexOf(f), onWatched: async (x) => { const r = await api('track:progress', { mode, mediaId: media.id, progress: x.episode, total }).catch(() => null); if (r?.saved) onProgress(r.saved) } })
      return openEpisodesSheet({ media, entry, local, onProgress, episodes: bgmEpisodes })
    }
    if (local?.files.some((f) => f.chapter === next)) return openChaptersSheet({ media, mode, entry, local, onProgress })
    if (session.status === 'nomatch') return openSourcePicker(session, media)
    openChaptersSheet({ media, mode, entry, local, onProgress })
  }

  const trackAction = () => (media.isSource || media.isMeta ? findOnTracker({ media, mode }) : openTrackingSheet({ media, mode, entry, done: (e) => ((entry = e), draw()) }))
  let faved = false
  isFav(media, mode).then((v) => { faved = v; draw() })
  function draw() {
    const prog = progress(), next = session.chapters.length ? session.chapters[session.next(prog)] : null
    const tracker = h('button', { class: 'squircle' + (entry ? ' tracked' : ''), title: entry ? STATUS[entry.status](mode) : t("Add to list"), onclick: () => trackAction() }, icon(entry ? STATUS_ICON[entry.status] : 'plus', 22))
    hero.replaceChildren(...[
      h('button', { class: 'btn wide-btn' + (entry ? ' on' : ''), onclick: () => trackAction() }, icon(entry ? STATUS_ICON[entry.status] : 'plus', 18), media.isSource || media.isMeta ? (trackerProvider() === 'bangumi' ? t("Track on Bangumi") : t("Track on AniList")) : entry ? STATUS[entry.status](mode) : t("Add to list")),
      h('button', { class: 'squircle', title: t("Re-check the source"), onclick: () => (session.status === 'local' ? toast(t("Nothing to sync for a local novel")) : session.resolve(session.source || undefined)) }, icon('sync', 20)),
      h('button', { class: 'squircle' + (faved ? ' tracked' : ''), title: faved ? t("In Favourites") : t("Add to Favourites"), onclick: (e) => favMenu(e.currentTarget, media, mode, (v) => ((faved = v), draw())) }, icon('heart', 20)),
      media.siteUrl && h('button', { class: 'squircle', title: t("Open on AniList"), onclick: () => window.open(media.siteUrl) }, icon('external', 20)),
      h('button', { class: 'list-pill', title: anime ? t("Open the episode list") : t("Open the chapter list"), onclick: () => go(listPath) }, icon(anime ? 'film' : 'list', 18),
        session.chapters.length ? `${session.chapters.length} ${anime ? t("episodes") : t("chapters")}` : session.status === 'resolving' || session.status === 'loading' ? t("Loading…") : total ? `${total} ${anime ? t("episodes") : t("chapters")}` : anime ? t("Episodes") : t("Chapters")),
      local && h('span', { class: 'chip acc' }, icon('folder', 14), `${local.files.length} ${t("local")}`),
    ].filter(Boolean))
    void tracker

    // progress card, like "Chapter 132 of 348 (18 h 32 m) 37%"
    const tot = Math.floor(Math.max(total, session.latest()))
    const pct = tot ? Math.min(100, (prog / tot) * 100) : 0
    const pctTxt = pct >= 100 ? '100' : pct < 10 && pct > 0 ? pct.toFixed(1) : String(Math.floor(pct))
    const per = anime ? media.duration || 24 : mode === 'novel' ? 14 : 5
    progCard.replaceChildren(entry || prog ? h('div', { class: 'card prog-card' },
      h('div', { class: 'prog-top' }, icon(anime ? 'film' : 'book', 22), h('span', null, `${unit(mode)} ${prog}${tot ? ` ${t("of")} ${tot}` : ''}`, tot && tot > prog ? h('em', null, ` (~${mins((tot - prog) * per)} ${t("left")})`) : null), h('b', null, tot ? `${pctTxt}%` : '')),
      waveBar(tot ? pct : 4)) : '')
    fab.replaceChildren(h('div', { class: 'cta' },
      h('button', { class: 'cta-main', onclick: () => cont(false) }, icon('play', 20), prog ? t("Continue") : anime ? t("Watch") : t("Read"), next && prog ? h('span', null, next.name ? `· ${next.number != null ? unit(mode) + ' ' + next.number : next.name}` : '') : null),
      h('button', { class: 'cta-more', 'aria-label': t("More"), onclick: (e) => menu(e.currentTarget, [
        { icon: 'play', label: prog ? `${t("Continue")} ${unit(mode).toLowerCase()} ${prog + 1}` : t("Start"), run: () => cont(false) },
        { icon: 'skipB', label: t("Start from the beginning"), run: () => cont(true) },
        { icon: 'list', label: `${t("Pick")} ${unit(mode).toLowerCase()}…`, run: () => go(listPath) },
        { icon: 'link', label: t("Change source…"), run: () => openSourcePicker(session, media) },
      ]) }, icon('chevD', 18))))
  }

  // ---- chapter / episode list, loaded from the linked source ----
  const rowsOf = () => {
    const chs = session.chapters.map((c, i) => ({ c, i })).filter(({ c }) => !filter || `${c.name} ${c.number ?? ''}`.toLowerCase().includes(filter))
    return order === 'desc' ? chs.reverse() : chs
  }
  function drawList() {
    const prog = progress()
    const st = sourceState(session, { onRetry: () => session.resolve(session.source), goExt: () => go('/extensions'), openPicker: () => openSourcePicker(session, media) })
    if (mode === 'novel' && session.status === 'local') {
      listHead.replaceChildren(h('h3', null, t("Read")))
      return list.replaceChildren(local ? h('div', { class: 'ep-row', onclick: () => openNovelReader({ path: local.files[0].path, title: local.title }) }, h('div', { class: 'th', style: { width: '56px', aspectRatio: '1' } }, icon('book', 22)), h('div', { class: 'tx' }, h('b', null, local.title), h('span', null, local.author || 'Local EPUB')), h('div', { class: 'st' }, icon('chevR', 18))) : h('div', { class: 'empty small' }, h('h3', null, t("No local EPUB")), h('p', null, t("Add your novel folder under Settings > Library and it links to this title automatically."))))
    }
    listHead.replaceChildren(h('h3', null, session.chapters.length ? `${session.chapters.length} ${anime ? t("episodes") : t("chapters")}` : anime ? t("Episodes") : t("Chapters")),
      session.chapters.length ? h('div', { class: 'chap-tools' },
        h('input', { class: 'input', placeholder: t("Filter…"), value: filter, oninput: (e) => ((filter = e.target.value.toLowerCase()), drawList()) }),
        h('button', { class: 'btn sm', onclick: () => ((order = order === 'desc' ? 'asc' : 'desc'), setChapterOrder(order), drawList()) }, icon('filter', 14), order === 'desc' ? 'Newest first' : 'Oldest first')) : '')
    if (st) return list.replaceChildren(st)
    list.replaceChildren(...rowsOf().map(({ c, i }) => h('div', { class: 'ep-row' + (c.number != null && c.number <= prog ? ' done' : ''), onclick: () => session.open(i, onProgress) },
      h('div', { class: 'th', style: { width: '56px', aspectRatio: '1' } }, c.number ?? '#'),
      h('div', { class: 'tx' }, h('b', null, c.name || `${unit(mode)} ${c.number ?? ''}`.trim()), h('span', null, [c.scanlator, when(c.date)].filter(Boolean).join(' · '))),
      h('div', { class: 'st' }, c.number != null && h('button', { class: 'ibtn', style: { background: 'var(--surface-3)' }, title: t("Mark as read up to here"), onclick: async (e) => { e.stopPropagation(); try { onProgress(await api('track:save', { mediaId: media.id, mode, status: total && c.number >= total ? 'COMPLETED' : 'CURRENT', progress: Math.floor(c.number) })); drawList() } catch (er) { toast(er.message, true) } } }, icon('check', 18)), icon(anime ? 'play' : 'chevR', 18)))))
  }
  // Anime and manga: the list lives on its own page (like the Android Episodes / Chapters tab); this card is the way in.
  const listPath = `/media/${mode}/${media.id}/${anime ? 'episodes' : 'chapters'}`
  session.on(() => draw()); draw()
  session.init()

  const chips = [pretty(media.status) && h('span', { class: 'chip acc' }, t(pretty(media.status))), pretty(media.format) && h('span', { class: 'chip' }, t(pretty(media.format))), media.seasonYear && h('span', { class: 'chip' }, `${pretty(media.season)} ${media.seasonYear}`.trim()),
    media.nextAiringEpisode && h('span', { class: 'chip' }, `Ep ${media.nextAiringEpisode.episode} in ${countdown(media.nextAiringEpisode.airingAt - Date.now() / 1000)}`)].filter(Boolean)
  const byline = [media.studios?.nodes?.[0]?.name, media.title.native].filter(Boolean).join(' · ')
  // Bangumi 的日文原文简介在中文界面下不显示（比空正文更糟）—— 过滤后回落占位文案。
  let descText = zhDescription(media.description)
  // 折叠态只给 3 行；全文在原地浮层里看（不再用「Read more」把版面撑长）。
  const desc = h('div', { class: 'desc clamp clamp-3' }, stripHtml(descText) || 'No description.')
  const recs = (media.recommendations?.nodes || []).map((n) => n.mediaRecommendation).filter(Boolean)
  const rel = media.relations?.edges || []
  const chars = media.characters?.edges || []
  // AniList 的角色是分页连接（实测某条目 500+ 角色），首屏只给 14 个 —— 加「加载更多」。
  const charsHost = h('div', { class: 'chars' })
  const charCard = (c) => h('div', { class: 'c' }, h('img', { src: c.node.image?.large || '', alt: '', loading: 'lazy' }), h('div', null, c.node.name.userPreferred))
  const charAll = chars.map(charCard)
  charsHost.replaceChildren(...charAll.slice(0, 8))
  let charPage = 1, charBusy = false
  // 角色分页只有 AniList 有（meta- 前缀的条目是 MAL / MangaBaka / Bangumi 的，接口不适用）。
  const anilistId = typeof media.id === 'number' ? media.id : null
  // 「加载更多」按钮：浮层里追加后续页（实测某条目 500+ 角色）。
  const makeMoreChars = (host) => {
    if (anilistId == null) return null
    return h('button', { class: 'btn sm', style: { marginTop: 8 }, onclick: async (e) => {
      if (charBusy) return
      charBusy = true
      const b = e.currentTarget
      b.disabled = true; b.textContent = t("Loading…")
      try {
        const r = await api('meta:characters', { id: anilistId, page: charPage + 1, perPage: 14 })
        if (r.items?.length) { charPage++; host.append(...r.items.map(charCard)) }
        if (!r.hasNext) b.remove()
        else b.textContent = t("Load more")
      } catch { b.remove() }
      charBusy = false
    } }, t("Load more"))
  }
  const isBgm = media.meta?.provider === 'bangumi'
  const tags = (media.tags || []).filter((t) => !t.isMediaSpoiler).slice(0, isBgm ? 24 : 10)
  const genresBox = h('div', { class: 'd-chips', style: { marginTop: 16 } })
  const tagsBox = h('div', { class: 'd-chips', style: { marginTop: 10 } })
  // 折叠态与浮层里各一份容器：live 更新只刷新折叠态那份，浮层那份在打开时按最新数据重建。
  const genresPrev = h('div', { class: 'd-chips' })
  const tagsPrev = h('div', { class: 'd-chips', style: { marginTop: 8 } })
  const scoreBox = h('span', { class: 'chip' })
  const fillGenres = (list, host = genresBox) => host.replaceChildren(...(list || []).map((g) => h('span', { class: 'chip btn-like', onclick: () => go(`/search?mode=${mode}&genre=${encodeURIComponent(g)}`) }, zhGenre(g))))
  // AniList 的标签带百分比（rank），Bangumi 的标签带打标人数（count）—— 两者不能混。
  const fillTags = (list, host = tagsBox) => host.replaceChildren(...(list || []).map((x) => h('span', { class: 'chip', style: { opacity: 0.7 } },
    isBgm ? `${zhTag(x.name)} ${(x.count || 0).toLocaleString()} ${t("marked")}` : `${zhTag(x.name)} ${x.rank}%`)))
  fillGenres(media.genres)
  fillTags(tags)
  fillGenres(media.genres, genresPrev)
  // 折叠态只给 6 个标签：Bangumi 有 24 个打标标签，全铺出来占掉半屏。
  fillTags(tags.slice(0, 6), tagsPrev)
  scoreBox.replaceChildren(icon('star', 14), (media.averageScore / 10).toFixed(1))
  // 后台缓存刷新完这一条详情：把简介、评分、题材、标签就地换掉（不整页重载）
  if (cacheKey) freshWatch(cacheKey.prefix, cacheKey.args, (fresh) => {
    if (!fresh) return
    try {
      media.description = fresh.description ?? media.description
      media.averageScore = fresh.averageScore ?? media.averageScore
      media.genres = fresh.genres || media.genres
      media.tags = fresh.tags || media.tags
      media.title = fresh.title || media.title
      descText = zhDescription(media.description)
      desc.replaceChildren(stripHtml(descText) || 'No description.')
      scoreBox.replaceChildren(icon('star', 14), media.averageScore ? (media.averageScore / 10).toFixed(1) : '')
      const freshTags = (media.tags || []).filter((x) => !x.isMediaSpoiler)
      fillGenres(media.genres, genresPrev)
      fillTags(freshTags.slice(0, 6), tagsPrev)
      window.dispatchEvent(new Event('ds:title'))
    } catch {}
  })

  // ---- Bangumi 专属区块：只在条目来自 Bangumi 时出现 --------------------------------
  // 一次请求拿全：条目本体 + 角色（含声优）+ 制作人员 + 关联条目 + 章节 + 站内评论。
  // 已有条目本体（meta:byId）先画出来，其余区块随数据到达逐块填。
  const bgmHost = isBgm ? h('div', { class: 'd-body', style: { display: 'block' } }) : null
  if (bgmHost) {
    // 三个容器：infobox（整行）、评分+收藏（并排两列）、其余（整行块）
    const infoRow = h('div', { class: 'bgm-grid' })
    const grid = h('div', { class: 'bgm-grid' })
    const lower = h('div', { class: 'bgm-grid' })
    // 用已有数据画第一版；bgm:detail 到达后整体替换（replaceChildren，不会重复插卡）。
    const paintBase = (m) => {
      const b = m?.bgm
      infoRow.replaceChildren(bgmInfoBox(b) || h('div'))
      grid.replaceChildren(
        bgmRatingBox(b, m?.averageScore),
        bgmCollectionBox(b),
      )
    }
    paintBase(media)
    bgmHost.append(infoRow, grid, lower)

    if (media.meta?.id) {
      api('bgm:detail', { subjectId: media.meta.id, mode, commentLimit: 20 })
        .then((r) => {
          const d = r?.data
          if (!d) return
          paintBase(d.media || media)
          // 角色（含声优）
          const ch = bgmCharactersBox(d.characters)
          if (ch) grid.append(ch)
          // 制作人员
          const st = bgmStaffBox(d.persons)
          if (st) lower.append(st)
          // 关联条目
          const rl = bgmRelationsBox(d.relations)
          if (rl) lower.append(rl)
          // 中文章节表（同时存一份给播放器用 —— 列表里显示真章节名而不是「第 N 集」）
          bgmEpisodes = d.episodes || null
          const ep = bgmEpisodesBox(d.episodes)
          if (ep) lower.append(ep)
          // 站内评论（网页版分页：每页 20 条，「加载更多」往后取）
          let cmPage = d.commentsPage || 1
          const cm = bgmCommentsBox(d.comments, media.siteUrl, async () => {
            const r = await api('bgm:commentsPage', { subjectId: media.meta.id, page: cmPage + 1, limit: 20 })
            if (r.items?.length) { cmPage++; return r.items }
            return []
          }, d.commentsHasNext)
          if (cm) lower.append(cm)
        })
        .catch(() => {})
    }
  }

  return h('div', { class: 'd-page' },
    h('div', { class: 'd-hero' },
      // 没有 banner 的条目（Bangumi 只有封面）：把封面放大模糊当背景，别留一片灰。
      h('div', { class: 'bgimg' + (media.bannerImage ? '' : ' blur'), style: { backgroundImage: `url(t("${bannerOf(media)}"))` } }),
      h('button', { class: 'ibtn back', onclick: () => history.back(), 'aria-label': t("Back") }, icon('back')),
      h('div', { class: 'd-top' },
        h('div', { class: 'd-cover' }, h('img', { src: coverOf(media), alt: '' })),
        h('div', { class: 'd-info' }, h('h1', null, titleOf(media)), byline ? h('div', { class: 'alt' }, byline) : null,
          h('div', { class: 'd-chips' }, ...chips, sourceChip(session, media)), hero))),
    h('div', { class: 'd-body' },
      h('div', null, progCard,
        // 简介：折叠 3 行，点开在原地浮层里看全文
        expandable({
          title: t("Description"), badge: media.averageScore ? scoreBox : null, wide: true,
          preview: desc,
          full: () => h('div', { class: 'desc' }, stripHtml(descText) || 'No description.'),
        }),
        // 题材与标签：折叠态给前 8 个，浮层里给全部
        expandable({
          title: t("Genres and tags"), badge: `${(media.genres || []).length + tags.length}`, wide: true,
          preview: h('div', {}, genresPrev, tagsPrev),
          full: () => {
            const g = h('div', { class: 'd-chips' }), tg = h('div', { class: 'd-chips', style: { marginTop: 10 } })
            fillGenres(media.genres, g)
            fillTags((media.tags || []).filter((x) => !x.isMediaSpoiler).slice(0, isBgm ? 24 : 10), tg)
            return h('div', {}, g, tg)
          },
        }),
        // 角色：折叠 8 个，浮层里给全部并能往后翻页
        chars.length ? expandable({
          title: t("Characters"), badge: `${chars.length}`, wide: true,
          preview: charsHost,
          full: () => {
            const host = h('div', { class: 'chars' })
            host.replaceChildren(...charAll)
            const btn = makeMoreChars(host)
            if (btn) host.append(btn)
            return host
          },
        }) : null),
      h('div', { class: 'd-side' }, infoGrid(media, mode, total), altTitles(media))),
    bgmHost,
    rel.length ? carousel(t("Related"), rel, { render: (e) => posterCard(e.node, { sub: pretty(e.relationType) }) }) : null,
    recs.length ? carousel(t("Recommended"), recs) : null,
    h('div', { style: { height: 90 } }), fab)
}
