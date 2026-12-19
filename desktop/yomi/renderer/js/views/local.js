// 本地页（阶段 1 占位）：指定文件夹自动扫描 + 拖拽导入。
import { h, SECTIONS } from '../core.js'
import { icon } from '../icons.js'

export function localView(section) {
  const sec = SECTIONS[section]
  return h('div', { class: 'page' },
    h('p', { class: 'eyebrow' }, `${sec.label} · 本地`),
    h('h1', { class: 'page-title' }, '本地媒体库'),
    h('p', { class: 'page-sub' }, `在设置里指定${sec.label}文件夹后会自动扫描识别入库，也可以把文件直接拖进窗口。`),
    h('div', { class: 'empty' },
      icon('local', 28),
      h('div', { class: 'empty-title' }, '还没有指定本地文件夹'),
      h('div', { class: 'empty-sub' }, '本地文件夹扫描、拖拽导入与离线下载都会在阶段 5 接入。')),
    h('div', { class: 'notice' }, icon('info', 16), h('span', null, '本地文件入库将在阶段 5 接入。')))
}