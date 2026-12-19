// 首页（阶段 1 占位）：主场景是"接着看我在追的"——今日/本周更新、正在追的、继续看。
import { h, SECTIONS } from '../core.js'
import { icon } from '../icons.js'

const CARDS = [
  { icon: 'track', title: '今日更新', lines: ['w70', 'w45'] },
  { icon: 'discover', title: '本周更新', lines: ['w60', 'w35'] },
  { icon: 'play', title: '我在追的', lines: ['w80', 'w50'] },
  { icon: 'play', title: '最近看到', lines: ['w65', 'w40'] },
]

export function homeView(section) {
  const sec = SECTIONS[section]
  const contTitle = section === 'anime' ? '继续看' : '继续读'
  const cards = CARDS.map((c, i) => {
    const title = i === 3 ? contTitle : c.title
    return h('section', { class: 'card ph-card' },
      h('div', { class: 'ph-head' }, icon(c.icon, 18), h('span', null, title)),
      h('div', { class: 'sk-lines' }, ...c.lines.map((w) => h('div', { class: `sk ${w}` }))))
  })
  return h('div', { class: 'page' },
    h('p', { class: 'eyebrow' }, `${sec.label} · 首页`),
    h('h1', { class: 'page-title' }, '接着看你在追的'),
    h('p', { class: 'page-sub' }, `今天和本周的${sec.label}更新、正在追的作品、上次看到哪一话，都会出现在这一页。`),
    h('div', { class: 'ph-grid' }, cards),
    h('div', { class: 'notice' }, icon('info', 16), h('span', null, '当前是阶段 1 的界面骨架；更新列表与追踪数据会在后续阶段接入。')))
}