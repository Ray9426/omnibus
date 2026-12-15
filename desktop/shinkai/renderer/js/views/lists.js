import { t } from '../i18n/index.js'
import { h, icon, S, api, data, go, titleOf, coverOf, errorBox, segmented, setMode, STATUS, ago, fmtTime, modeOf, totalOf, norm, trackerProvider } from '../core.js'
import { posterCard, mediaLink } from '../components.js'
import { sourceSwitcher, activeProvider } from '../metadata.js'

const ORDER = ['CURRENT', 'PLANNING', 'COMPLETED', 'PAUSED', 'DROPPED']

export async function lists({ query }) {
  const mode = query.mode || S.mode
  const status = query.status || 'CURRENT'
  const page = h('div', { class: 'page' })
  const head = h('h1', { class: 'page-title' }, t("My lists"), segmented([['anime', 'Anime'], ['manga', 'Manga'], ['novel', 'Novels']], mode, (m) => setMode(m)))
  const r = await api('track:list', { mode })
  // 追踪源跟着元数据源走：Bangumi 源提示连 Bangumi
  const isBgm = trackerProvider() === 'bangumi'
  if (r.needsLogin) return h('div', { class: 'page' }, head, h('div', { class: 'empty' }, h('h3', null, t("Sign in to see your lists")), h('p', null, isBgm ? t("Connect Bangumi to sync your watching and reading lists.") : t("Connect AniList to sync your watching and reading lists.")), h('button', { class: 'btn primary', onclick: () => go('/settings/trackers') }, t("Open tracker settings"))))
  const entries = r.data
  const counts = Object.fromEntries(ORDER.map((s) => [s, entries.filter((e) => e.status === s).length]))
  const tabs = h('div', { class: 'tabs' }, ORDER.map((s) => h('div', { class: 'tab' + (s === status ? ' on' : ''), onclick: () => go(`/lists?mode=${mode}&status=${s}`) }, STATUS[s](mode), h('small', null, counts[s]))))
  const shown = entries.filter((e) => e.status === status).sort((a, b) => b.updatedAt - a.updatedAt)
  page.append(head, tabs, shown.length ? h('div', { class: 'grid' }, shown.map((e) => posterCard(e.media, { entry: e, sub: e.score ? `★ ${e.score}` : undefined }))) : h('div', { class: 'empty' }, h('h3', null, t("Nothing here")), h('p', null, t("This list is empty."))))
  return page
}

const startOfWeek = (offset) => {
  const d = new Date(); d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7)
  return d
}

export async function schedule({ query }) {
  const off = parseInt(query.w || '0', 10)
  const start = startOfWeek(off)
  const end = new Date(start); end.setDate(end.getDate() + 7)
  const mineOnly = query.mine === '1'
  // 数据源：AniList 与 Bangumi 都有播出表（哪一天播、集数、时刻）；MAL 没有 ——
  // 它的 ranking 只知道「在播」，不知道哪天播。所以 MAL 下换成「正在播」列表并说明原因。
  const prov = activeProvider('anime')
  const hasSchedule = prov === 'anilist' || prov === 'bangumi'
  const [items, mineList] = await Promise.all([
    hasSchedule
      ? data('anilist:schedule', { from: Math.floor(start / 1000), to: Math.floor(end / 1000) })
      : data('meta:list', { provider: prov, kind: 'TRENDING', mode: 'anime', perPage: 40 }).then((r) => r.map((m) => ({ media: m, airingAt: 0, episode: 0 }))),
    data('track:list', { mode: 'anime' }).catch(() => []),
  ])
  // 追踪源可能是 AniList 也可能是 Bangumi —— 两边的 id 命名空间不同，集合要按 id 原样比
  const mine = new Set((mineList || []).filter((e) => e.status === 'CURRENT' || e.status === 'PLANNING').map((e) => e.mediaId))
  const days = Array.from({ length: 7 }, (_, i) => ({ date: new Date(start.getTime() + i * 864e5), items: [] }))
  for (const it of items) {
    if (S.settings.hideAdult && it.media.isAdult) continue
    if (mineOnly && !mine.has(it.media.id)) continue
    const i = Math.floor((new Date(it.airingAt * 1000).setHours(0, 0, 0, 0) - start) / 864e5)
    if (days[Math.min(6, Math.max(0, Math.round(i)))]) days[Math.min(6, Math.max(0, Math.round(i)))].items.push(it)
  }
  const todayStr = new Date().toDateString()
  const range = `${start.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${new Date(end - 1).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
  return h('div', { class: 'page' },
    h('h1', { class: 'page-title' }, t("Schedule"), h('span', { class: 'chip' }, range),
      h('button', { class: 'ibtn', onclick: () => go(`/schedule?w=${off - 1}${mineOnly ? '&mine=1' : ''}`) }, icon('chevL')), h('button', { class: 'btn sm', onclick: () => go(`/schedule${mineOnly ? '?mine=1' : ''}`) }, t("This week")),
      h('button', { class: 'ibtn', onclick: () => go(`/schedule?w=${off + 1}${mineOnly ? '&mine=1' : ''}`) }, icon('chevR')),
      h('button', { class: 'btn sm' + (mineOnly ? ' primary' : ''), onclick: () => go(`/schedule?w=${off}${mineOnly ? '' : '&mine=1'}`) }, t("My list only"))),
    h('div', { class: 'src-bar' }, sourceSwitcher('anime'),
      hasSchedule ? null : h('span', { class: 'note' }, t("This source has no airing schedule. Showing what is on air now."))),
    hasSchedule
      ? h('div', { class: 'week' }, days.map((d) => h('div', { class: 'day' + (d.date.toDateString() === todayStr ? ' today' : '') },
        h('h4', null, d.date.toLocaleDateString([], { weekday: 'long' }), h('span', null, d.date.getDate())),
        d.items.length ? d.items.map((it) => h('div', { class: 'air' + (mine.has(it.media.id) ? ' mine' : ''), onclick: () => go(mediaLink(it.media)) },
          h('img', { src: coverOf(it.media), alt: '', loading: 'lazy' }), h('div', { class: 'tx' }, h('b', null, titleOf(it.media)),
            // AniList 给的是具体集数与时刻；Bangumi 的周视图只有「哪天播」，没有集数
            h('span', null, it.episode ? `Ep ${it.episode} · ${fmtTime(it.airingAt)}` : t("Broadcast on this day"))))) : h('div', { class: 'note' }, '—'))))
      : h('div', { class: 'grid' }, items.map((it) => posterCard(it.media, { sub: t("On air now") }))))
}

export async function updates({ query }) {
  const mineOnly = query.mine !== '0'
  // 同日程：AniList 与 Bangumi 有「最近更新了第几集」，MAL / MangaBaka 没有这个概念
  //（只能给「本季作品」）。所以 MAL 下换成别的列表并说明原因。
  const prov = activeProvider('anime')
  const hasRecent = prov === 'anilist' || prov === 'bangumi'
  const [recent, mineList] = await Promise.all([
    hasRecent ? data('anilist:recent') : data('meta:list', { provider: prov, kind: 'RECENT', mode: 'anime', perPage: 40 }).then((r) => r.map((m) => ({ media: m, airingAt: 0, episode: 0 }))),
    data('track:list', { mode: 'anime' }).catch(() => []),
  ])
  const mine = new Set((mineList || []).filter((e) => e.status === 'CURRENT').map((e) => e.mediaId))
  const hasMine = mine.size > 0
  const items = recent.filter((r) => !(mineOnly && hasMine) || mine.has(r.media.id))
  return h('div', { class: 'page' },
    h('h1', { class: 'page-title' }, t("Updates"), hasMine && segmented([['1', 'My list'], ['0', 'All airing']], mineOnly ? '1' : '0', (v) => go('/updates?mine=' + v))),
    h('div', { class: 'src-bar' }, sourceSwitcher('anime'),
      hasRecent ? null : h('span', { class: 'note' }, t("This source cannot tell which episode aired. Showing this season's titles instead."))),
    items.length ? h('div', { style: { maxWidth: 820 } }, items.map((r) => h('div', { class: 'ep-row', onclick: () => go(mediaLink(r.media)) },
      h('div', { class: 'th', style: { width: 56, aspectRatio: '2/3' } }, h('img', { src: coverOf(r.media), alt: '', loading: 'lazy' })),
      h('div', { class: 'tx' }, h('b', null, titleOf(r.media)), h('span', null, r.episode ? `${t("Episode")} ${r.episode}${t(" aired ")}${ago(r.airingAt)}` : (hasRecent ? t("Broadcast today") : t("This season"))), mine.has(r.media.id) ? h('span', { class: 'chip acc' }, t("On your list")) : null))))
      : h('div', { class: 'empty' }, h('h3', null, t("No recent episodes")), h('p', null, t("Nothing from your list aired in the last few days."))))
}
