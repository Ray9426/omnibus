// 搜索页（阶段 1 占位）：限定在当前板块内搜索。
import { h, SECTIONS, toast } from '../core.js'
import { icon } from '../icons.js'

export function searchView(section) {
  const sec = SECTIONS[section]
  const input = h('input', {
    class: 'search-input', type: 'search', autocomplete: 'off', spellcheck: 'false',
    placeholder: `搜索${sec.label}作品…`, 'aria-label': `搜索${sec.label}作品`,
  })
  const form = h('form', {
    class: 'search-box',
    onsubmit: (e) => {
      e.preventDefault()
      toast(input.value.trim() ? '搜索将在阶段 3 接入' : `先输入要搜索的${sec.label}名称`)
    },
  }, icon('search', 18), input, h('button', { class: 'btn btn-accent', type: 'submit' }, '搜索'))
  return h('div', { class: 'page' },
    h('p', { class: 'eyebrow' }, `${sec.label} · 搜索`),
    h('h1', { class: 'page-title' }, '搜索'),
    h('p', { class: 'page-sub' }, `按作品名搜索${sec.label}；搜索范围限定在「${sec.label}」板块内。`),
    form,
    h('div', { class: 'notice' }, icon('info', 16), h('span', null, '搜索接入后，会自动匹配可用的播放源/阅读源。')))
}