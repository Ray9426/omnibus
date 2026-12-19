// 追踪列表页（阶段 1 占位）：我的追番 / 我的追漫 / 我的追书。
import { h, SECTIONS } from '../core.js'
import { icon } from '../icons.js'

export function trackView(section) {
  const sec = SECTIONS[section]
  const wantLabel = section === 'anime' ? '想看' : '想追'
  const tabs = ['在看', wantLabel, '看完']
  return h('div', { class: 'page' },
    h('p', { class: 'eyebrow' }, `${sec.label} · ${sec.trackLabel}`),
    h('h1', { class: 'page-title' }, sec.trackLabel),
    h('div', { class: 'chips' }, ...tabs.map((t, i) => h('span', { class: 'chip' + (i === 0 ? ' chip-active' : '') }, t))),
    h('div', { class: 'empty' },
      icon('track', 28),
      h('div', { class: 'empty-title' }, '还没有追踪数据'),
      h('div', { class: 'empty-sub' }, '可以接入 Bangumi、AniList 或 MAL 账号同步收藏；不接入也可以只用本地记录。')),
    h('div', { class: 'notice' }, icon('info', 16), h('span', null, '追踪数据将在阶段 2 接入。')))
}