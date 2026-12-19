// 设置页：外观与主题（颜色模式 + 13 套主题卡）+ 追踪与账号（仅本地 / Bangumi / AniList / MAL）。
import { h, S, api, toast, requestRender } from '../core.js'
import { icon } from '../icons.js'
import { themesOfKind } from '../themes.js'
import { MODES, applyTheme, normalizeTheme, resolvedMode } from '../theme.js'
import { D, loadTrackers, friendlyError } from '../data.js'
import { META_SOURCES, currentMeta, setMetaSource } from '../catalog.js'

const SOON = [
  ['播放设置：倍速 / 字幕 / 跳片头片尾 / 线路', '阶段 4'],
  ['弹幕：源站 / 弹弹play / 本地文件', '阶段 4'],
  ['本地文件夹与自动扫描', '阶段 5'],
  ['离线下载 / 缓存 / 更新提醒 / 通知', '阶段 5'],
]

const PROVIDERS = [
  {
    id: 'bangumi', name: 'Bangumi', short: 'Bangumi',
    tagline: '中文番组 / 漫画 / 轻小说的收藏与进度',
    help: '打开 next.bgm.tv/demo/access-token ，用 Bangumi 账号登录后复制 Access Token，粘贴到下面。',
    placeholder: '粘贴 Bangumi Access Token',
  },
  {
    id: 'anilist', name: 'AniList', short: 'AniList',
    tagline: '动画 / 漫画 / 轻小说（轻小说是 NOVEL 分类）',
    help: '在 AniList 设置 → Developer 新建 Client（Redirect URL 填 https://anilist.co/api/v2/oauth/pin），再按官方 Pin 流程换取 Token 后粘贴到这里。',
    placeholder: '粘贴 AniList Access Token',
  },
  {
    id: 'mal', name: 'MyAnimeList', short: 'MAL',
    tagline: '动画与漫画老牌站点（轻小说在漫画列表里）',
    help: '在 myanimelist.net/apiconfig 创建应用并完成授权，把拿到的 access_token 粘贴到下面（有效期约一个月，过期后重新粘贴）。',
    placeholder: '粘贴 MAL access_token',
  },
]

// 追踪账号区域的临时界面状态（输入到一半的令牌、展开的是哪一家）
const tk = { open: null, draft: {}, busy: false, error: '' }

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

async function setActive(provider) {
  try {
    D.trackers = await api('tracker:setActive', { provider })
    S.settings = await api('settings:get')
    toast(provider === 'local' ? '已切换为仅本地记录' : `当前追踪来源：${(D.trackers.providers[provider] || {}).name || provider}`)
    requestRender()
  } catch (e) {
    toast(`切换失败：${friendlyError(e)}`)
  }
}

async function connect(provider) {
  const token = String(tk.draft[provider] || '').trim()
  if (!token) {
    tk.error = '请先粘贴访问令牌'
    requestRender()
    return
  }
  tk.busy = true
  tk.error = ''
  requestRender()
  try {
    const res = await api('tracker:login', { provider, token })
    D.trackers = res.status
    tk.busy = false
    tk.open = null
    tk.draft[provider] = ''
    let switched = false
    // 当前还是「仅本地」的话，连上后顺手切到这家，省一步
    if (D.trackers.active === 'local') {
      D.trackers = await api('tracker:setActive', { provider })
      switched = true
    }
    S.settings = await api('settings:get')
    const p = D.trackers.providers[provider] || {}
    toast(`已连接 ${p.name || provider}${res.user && res.user.name ? `（${res.user.name}）` : ''}${switched ? '，并设为当前追踪来源' : ''}`)
    requestRender()
  } catch (e) {
    tk.busy = false
    tk.error = friendlyError(e)
    try { D.trackers = await api('tracker:status') } catch { /* 保留旧状态 */ }
    requestRender()
  }
}

async function disconnect(provider) {
  try {
    D.trackers = await api('tracker:logout', { provider })
    S.settings = await api('settings:get')
    tk.open = null
    tk.error = ''
    toast(`已断开 ${(D.trackers.providers[provider] || {}).name || provider}`)
    requestRender()
  } catch (e) {
    toast(`断开失败：${friendlyError(e)}`)
  }
}

// 元数据与数据源：发现页 / 搜索页 / 作品详情从哪一家取数据（默认 Bangumi）
function metaBlock() {
  const cur = currentMeta()
  const cards = META_SOURCES.map((s) => h('button', {
    class: 'tk-item meta-item' + (cur === s.id ? ' is-active' : ''),
    type: 'button', 'data-meta': s.id, 'aria-pressed': cur === s.id ? 'true' : 'false',
    onclick: () => setMetaSource(s.id),
  },
  h('div', { class: 'tk-row' },
    h('div', { class: 'tk-info' },
      h('div', { class: 'tk-name-line' },
        h('span', { class: 'tk-name' }, s.name),
        cur === s.id ? h('span', { class: 'tk-badge is-on' }, '当前数据源') : null),
      h('div', { class: 'tk-desc' }, s.desc)),
    cur === s.id ? h('span', { class: 'meta-check' }, icon('check', 16)) : null)))
  return h('section', { class: 'set-block', 'data-block': 'metadata' },
    h('h2', { class: 'set-h2' }, '元数据与数据源'),
    h('div', { class: 'card set-card tk-card' },
      h('div', { class: 'tk-list meta-list' }, ...cards),
      h('div', { class: 'set-hint' }, '发现页、搜索页和作品详情从这一家取数据，点一下立刻生效；它和上面「追踪与账号」选哪家同步互不影响，可以混着用。')))
}

function trackerBlock() {
  const info = D.trackers || { active: 'local', providers: {} }
  const active = info.active || 'local'
  const options = [{ id: 'local', label: '仅本地' }, ...PROVIDERS.map((p) => ({ id: p.id, label: p.short }))]

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': '当前追踪来源' },
    ...options.map((o) => h('button', {
      class: 'seg-btn' + (active === o.id ? ' is-active' : ''), type: 'button', disabled: tk.busy,
      'data-tracker': o.id, 'aria-pressed': active === o.id ? 'true' : 'false',
      onclick: () => setActive(o.id),
    }, h('span', null, o.label))))

  const cards = PROVIDERS.map((p) => {
    const st = info.providers[p.id] || { connected: false, user: null }
    const open = tk.open === p.id
    return h('div', { class: 'tk-item', 'data-provider': p.id },
      h('div', { class: 'tk-row' },
        h('div', { class: 'tk-info' },
          h('div', { class: 'tk-name-line' },
            h('span', { class: 'tk-name' }, p.name),
            st.connected
              ? h('span', { class: 'tk-badge is-on' }, `已连接${st.user && st.user.name ? ` · ${st.user.name}` : ''}`)
              : h('span', { class: 'tk-badge' }, '未连接'),
            active === p.id ? h('span', { class: 'tk-badge is-active' }, '当前来源') : null),
          h('div', { class: 'tk-desc' }, p.tagline)),
        h('div', { class: 'tk-actions' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'connect', onclick: () => { tk.open = open ? null : p.id; tk.error = ''; requestRender() } },
            h('span', null, st.connected ? '更换令牌' : '连接')),
          st.connected
            ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'disconnect', onclick: () => disconnect(p.id) }, h('span', null, '断开'))
            : null)),
      open
        ? h('form', { class: 'tk-form', 'data-form': 'token', onsubmit: (e) => { e.preventDefault(); connect(p.id) } },
          h('div', { class: 'tk-help' }, p.help),
          h('div', { class: 'tk-form-row' },
            h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: p.placeholder, value: tk.draft[p.id] || '', oninput: (e) => { tk.draft[p.id] = e.target.value } }),
            h('button', { class: 'btn btn-accent btn-sm', type: 'submit', 'data-act': 'save-token', disabled: tk.busy }, tk.busy ? '验证中…' : '保存并连接')),
          tk.error ? h('div', { class: 'form-error' }, tk.error) : null)
        : null)
  })

  return h('section', { class: 'set-block', 'data-block': 'trackers' },
    h('h2', { class: 'set-h2' }, '追踪与账号'),
    h('div', { class: 'card set-card tk-card' },
      h('div', { class: 'set-row' },
        h('div', { class: 'set-label' }, '当前追踪来源'),
        seg),
      h('div', { class: 'set-hint' }, '作品和进度总是先存在本机，不登录也能用。选了某一家并连接后，本地改动会推送到该账号，账号里的收藏也会拉回来（以绑定方为准）。'),
      h('div', { class: 'tk-list' }, ...cards)))
}

export function settingsView() {
  if (!D.trackers) loadTrackers().then(() => requestRender()).catch(() => {})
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

    metaBlock(),
    trackerBlock(),

    h('section', { class: 'card set-card' },
      h('h2', { class: 'set-h2', style: { margin: 0 } }, '后续设置'),
      h('ul', { class: 'soon-list' },
        ...SOON.map(([name, tag]) => h('li', { class: 'soon-item' },
          h('span', null, name),
          h('span', { class: 'soon-tag' }, tag))))))
}