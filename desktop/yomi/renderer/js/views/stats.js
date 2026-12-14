import { t } from '../i18n/index.js'
import { h, api } from '../core.js'

const card = (label, value, sub) => h('div', { class: 'card', style: { flex: '1 1 160px' } }, h('div', { class: 'note' }, label), h('div', { style: { fontSize: '30px', fontWeight: 800, margin: '4px 0' } }, String(value)), sub ? h('div', { class: 'note' }, sub) : null)

// /stats  Chapters read and episodes watched, from the history this app keeps on this device.
export async function stats() {
  const d = await api('stats:get')
  const days = Array.from({ length: 30 }, (_, i) => { const t = new Date(Date.now() - (29 - i) * 86400000); const k = t.toISOString().slice(0, 10); return { k, n: d.byDay[k] || 0, t } })
  const max = Math.max(1, ...days.map((x) => x.n))
  const modes = [['anime', t("Episodes watched")], ['manga', t("Manga chapters read")], ['novel', t("Novel chapters read")]]
  const mTotal = Math.max(1, d.byMode.anime + d.byMode.manga + d.byMode.novel)
  return h('div', { class: 'page' }, h('h1', { class: 'page-title' }, t("Stats")),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '14px' } }, card(t("Finished"), d.total, t("chapters and episodes")), card(t("Streak"), `${d.streak} ${d.streak === 1 ? t("day") : t("days")}`, t("in a row")), card(t("Titles"), d.titles, t("in your history")), card(t("Favourites"), d.favourites)),
    h('div', { class: 'card', style: { marginTop: '14px' } }, h('div', { class: 'h3', style: { marginTop: 0 } }, t("Last 30 days")),
      h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '4px', height: '120px' } }, days.map((x) => h('div', { title: `${x.t.toLocaleDateString()}: ${x.n}`, style: { flex: 1, height: Math.max(3, (x.n / max) * 100) + '%', borderRadius: '4px', background: x.n ? 'rgb(var(--accent))' : 'var(--surface-3)' } })))),
    h('div', { class: 'card', style: { marginTop: '14px' } }, h('div', { class: 'h3', style: { marginTop: 0 } }, t("By type")),
      modes.map(([k, l]) => h('div', { style: { margin: '10px 0' } }, h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '13px' } }, h('span', null, l), h('b', null, d.byMode[k])), h('div', { style: { height: '8px', borderRadius: '99px', background: 'var(--surface-3)', overflow: 'hidden', marginTop: '6px' } }, h('i', { style: { display: 'block', height: '100%', width: (d.byMode[k] / mTotal) * 100 + '%', background: 'rgb(var(--accent))' } }))))),
    d.top.length ? h('div', { class: 'card', style: { marginTop: '14px' } }, h('div', { class: 'h3', style: { marginTop: 0 } }, t("Most read / watched")), d.top.map((row, i) => h('div', { class: 's-row' }, h('span', null, `${i + 1}. ${row.title}`), h('b', null, row.count || 0)))) : null)
}
