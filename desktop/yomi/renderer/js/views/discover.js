// 发现页（阶段 1 占位）：热门 / 排行 / 分类 / 标签（动画另有新番时间表）。
import { h, SECTIONS } from '../core.js'
import { icon } from '../icons.js'

export function discoverView(section) {
  const sec = SECTIONS[section]
  const tabs = section === 'anime'
    ? ['热门', '排行', '分类', '标签', '新番时间表']
    : ['热门', '排行', '分类', '标签']
  const posters = Array.from({ length: 12 }, () => h('div', { class: 'poster-ph' }))
  return h('div', { class: 'page' },
    h('p', { class: 'eyebrow' }, `${sec.label} · 发现`),
    h('h1', { class: 'page-title' }, '发现新作品'),
    h('p', { class: 'page-sub' }, `热门、排行、分类、标签${section === 'anime' ? '和新番时间表' : ''}会在这里展开，海报卡片为主。`),
    h('div', { class: 'chips' }, ...tabs.map((t) => h('span', { class: 'chip' }, t))),
    h('div', { class: 'poster-grid' }, posters),
    h('div', { class: 'notice' }, icon('info', 16), h('span', null, '发现页数据将在阶段 3 接入。')))
}