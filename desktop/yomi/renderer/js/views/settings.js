// 设置页（阶段 1）：外观与主题——颜色模式（浅色/深色/跟随系统）+ 浅色 4 套、深色 6 套主题卡片。
import { h, S, api, toast, requestRender } from '../core.js'
import { icon } from '../icons.js'
import { themesOfKind } from '../themes.js'
import { MODES, applyTheme, normalizeTheme, resolvedMode } from '../theme.js'

const SOON = [
  ['追踪与账号（Bangumi / AniList / MAL）', '阶段 2'],
  ['元数据与发现页数据源', '阶段 3'],
  ['播放设置：倍速 / 字幕 / 跳片头片尾 / 线路', '阶段 4'],
  ['弹幕：源站 / 弹弹play / 本地文件', '阶段 4'],
  ['本地文件夹与自动扫描', '阶段 5'],
  ['离线下载 / 缓存 / 更新提醒 / 通知', '阶段 5'],
]

function modeButton(m, active, onPick) {
  return h('button', {
    class: 'seg-btn' + (active ? ' is-active' : ''),
    type: 'button',
    'data-mode': m.id,
    'aria-pressed': active ? 'true' : 'false',
    onclick: onPick,
  }, icon(m.icon, 16), h('span', null, m.label))
}

function themeCard(t, active, onPick) {
  return h('button', {
    class: 'theme-card' + (active ? ' is-active' : ''),
    type: 'button',
    'data-theme-id': t.id,
    'data-kind': t.kind,
    'aria-pressed': active ? 'true' : 'false',
    title: t.name,
    onclick: onPick,
  },
  h('div', { class: 'sw', 'data-theme': t.id, 'aria-hidden': 'true' },
    h('div', { class: 'sw-side' }),
    h('div', { class: 'sw-main' },
      h('span', { class: 'sw-line' }),
      h('span', { class: 'sw-line short' }),
      h('span', { class: 'sw-dot' }))),
  h('div', { class: 'theme-meta' },
    h('div', null,
      h('div', { class: 'theme-name' }, t.name),
      h('div', { class: 'theme-desc' }, t.desc)),
    active ? icon('check', 16) : null))
}

// 保存设置并立刻套用主题；IPC 失败时也先在界面上生效
async function save(patch) {
  let next
  try {
    next = await api('settings:set', patch)
  } catch {
    const prev = S.settings || {}
    next = { ...prev, ...patch, theme: { ...(prev.theme || {}), ...(patch.theme || {}) } }
    toast('设置未能保存到磁盘，本次仅临时生效')
  }
  S.settings = next
  applyTheme(next)
  requestRender()
}

export function settingsView() {
  const st = normalizeTheme(S.settings || {})
  const resolved = resolvedMode(st.colorMode)

  const modeRow = h('div', { class: 'seg', role: 'group', 'aria-label': '颜色模式' },
    ...MODES.map((m) => modeButton(m, st.colorMode === m.id, () => save({ colorMode: m.id }))))

  // 勾选只标在当前生效的那一套上（浅色模式标浅色卡，深色模式标深色卡）
  const lightCards = themesOfKind('light').map((t) =>
    themeCard(t, resolved === 'light' && st.light === t.id, () => save({ colorMode: 'light', theme: { light: t.id } })))
  const darkCards = themesOfKind('dark').map((t) =>
    themeCard(t, resolved === 'dark' && st.dark === t.id, () => save({ colorMode: 'dark', theme: { dark: t.id } })))

  const resolvedLabel = resolved === 'dark' ? '深色' : '浅色'
  const themeName = (resolved === 'dark' ? themesOfKind('dark') : themesOfKind('light'))
    .find((t) => t.id === (resolved === 'dark' ? st.dark : st.light))?.name || ''
  const hintText = st.colorMode === 'system'
    ? `当前生效：${themeName}（${resolvedLabel}，跟随系统）`
    : `当前生效：${themeName}（${resolvedLabel}主题）`

  return h('div', { class: 'page' },
    h('p', { class: 'eyebrow' }, '设置'),
    h('h1', { class: 'page-title' }, '外观与主题'),
    h('p', { class: 'page-sub' }, '浅色、深色都做了，默认浅色，也可以跟随系统；主题点一下立刻生效并记住。'),

    h('section', { class: 'card set-card' },
      h('div', { class: 'set-row' },
        h('div', { class: 'set-label' }, '颜色模式'),
        modeRow),
      h('div', { class: 'set-hint' }, hintText)),

    h('section', { class: 'set-block' },
      h('h2', { class: 'set-h2' }, '浅色主题'),
      h('div', { class: 'theme-grid' }, lightCards)),

    h('section', { class: 'set-block' },
      h('h2', { class: 'set-h2' }, '深色主题'),
      h('div', { class: 'theme-grid' }, darkCards)),

    h('section', { class: 'card set-card' },
      h('h2', { class: 'set-h2', style: { margin: 0 } }, '后续设置'),
      h('ul', { class: 'soon-list' },
        ...SOON.map(([name, tag]) => h('li', { class: 'soon-item' },
          h('span', null, name),
          h('span', { class: 'soon-tag' }, tag))))))
}