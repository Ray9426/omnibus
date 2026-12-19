// 元数据目录的渲染层状态与共用组件：数据源切换条、海报卡、格式化小工具。
// 发现 / 搜索 / 详情三个页面共用；状态按「当前数据源」失效，换源后自动重新加载。
import { h, S, api, toast, requestRender } from './core.js'
import { friendlyError } from './data.js'

export { friendlyError }

export const META_SOURCES = [
  { id: 'bangumi', name: 'Bangumi', short: 'Bangumi', desc: '中文标题与简介最全；角色、制作、章节、短评都有' },
  { id: 'anilist', name: 'AniList', short: 'AniList', desc: '英文圈大站，条目全；标题多为罗马音' },
  { id: 'mal', name: 'MyAnimeList', short: 'MAL', desc: '老牌站点；只有基础资料，不支持分类 / 标签 / 新番表 / 短评' },
]

export const C = {
  discover: {}, // section → 发现页状态
  search: {}, // section → 搜索页状态
  detail: {}, // `${section}|${provider}|${id}` → { loading, data, error }
}

export function currentMeta() {
  return (S.settings && S.settings.metadata) || 'bangumi'
}

export function metaName(id) {
  return (META_SOURCES.find((x) => x.id === id) || {}).name || id || ''
}

export async function setMetaSource(id) {
  if (!META_SOURCES.some((s) => s.id === id) || id === currentMeta()) return
  try {
    S.settings = await api('settings:set', { metadata: id })
    // 换源后旧的发现 / 搜索状态作废（详情按来源分开缓存，不用清）
    for (const k of Object.keys(C.discover)) delete C.discover[k]
    for (const k of Object.keys(C.search)) delete C.search[k]
    toast(`数据源已切换为 ${metaName(id)}`)
    requestRender()
  } catch (e) {
    toast(`切换失败：${friendlyError(e)}`)
  }
}

// 发现页 / 搜索页顶部的「数据源」切换条
export function sourceBar() {
  const cur = currentMeta()
  const meta = META_SOURCES.find((s) => s.id === cur) || META_SOURCES[0]
  return h('div', { class: 'src-bar' },
    h('span', { class: 'src-label' }, '数据源'),
    h('div', { class: 'seg', role: 'group', 'aria-label': '元数据来源' },
      ...META_SOURCES.map((s) => h('button', {
        class: 'seg-btn' + (cur === s.id ? ' is-active' : ''),
        type: 'button',
        'data-source': s.id,
        'aria-pressed': cur === s.id ? 'true' : 'false',
        title: s.desc,
        onclick: () => setMetaSource(s.id),
      }, h('span', null, s.short)))),
    h('span', { class: 'src-note' }, meta.desc))
}

export function fmtScore(v) {
  if (v == null || !Number.isFinite(Number(v))) return ''
  return (Math.round(Number(v) * 10) / 10).toFixed(1)
}

export function fmtCount(n) {
  const v = Number(n) || 0
  if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + ' 万'
  return String(v)
}

export function modeLabel(mode) {
  return mode === 'anime' ? '动画' : mode === 'manga' ? '漫画' : '轻小说'
}

export function trackLabel(mode) {
  return mode === 'anime' ? '我的追番' : mode === 'manga' ? '我的追漫' : '我的追书'
}

export function unitOf(mode) {
  return mode === 'anime' ? '集' : '话'
}

function cardSub(c) {
  const parts = []
  if (c.year) parts.push(String(c.year))
  if (c.total) parts.push(`${c.total} ${unitOf(c.mode)}`)
  if (c.badge) parts.push(c.badge)
  return parts.join(' · ')
}

// 一张海报卡：封面 + 标题 + 副标题（年份 / 集数 / 形态）。点进去是详情页。
// opts: { section, rank }  rank 给了就在封面左上角显示名次
export function workCard(c, opts = {}) {
  const mode = c.mode || opts.section || 'anime'
  const href = `#/${mode}/work/${c.provider}/${encodeURIComponent(c.id)}`
  const poster = h('div', { class: 'wk-poster' },
    h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(c.title || '?').slice(0, 1)),
    c.cover ? h('img', { src: c.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null,
    opts.rank != null ? h('span', { class: 'wk-rank' }, `#${opts.rank}`) : null,
    c.score != null ? h('span', { class: 'wk-score' }, `★ ${fmtScore(c.score)}`) : null)
  return h('a', { class: 'wk-card', href, title: c.title, 'data-work': `${c.provider}-${c.id}` },
    poster,
    h('div', { class: 'wk-meta' },
      h('div', { class: 'wk-title' }, c.title),
      c.titleAlt ? h('div', { class: 'wk-alt' }, c.titleAlt) : null,
      h('div', { class: 'wk-sub' }, cardSub({ ...c, mode }))))
}

export function skeletonGrid(n = 12) {
  return h('div', { class: 'poster-grid' }, ...Array.from({ length: n }, () => h('div', { class: 'poster-ph' })))
}

// 错误块：说明 + 重试
export function errorBlock(message, onRetry) {
  return h('div', { class: 'empty dc-state' },
    h('div', { class: 'empty-title' }, '加载失败'),
    h('div', { class: 'empty-sub' }, message || '网络异常，稍后再试'),
    onRetry ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'retry', onclick: onRetry }, '重试') : null)
}