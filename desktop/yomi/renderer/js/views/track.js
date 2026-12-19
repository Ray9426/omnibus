// 追踪列表页：我的追番 / 我的追漫 / 我的追书。
// 数据来自本地库（lib:*），不登录也能用；设置里选了 Bangumi / AniList / MAL 并连接后，改动会自动同步。
import { h, SECTIONS, api, toast, requestRender, go } from '../core.js'
import { icon } from '../icons.js'
import { D, itemsOf, trackerInfo, loadLibrary, runSync, statusLabel, unitLabel, STATUS_ORDER, friendlyError, syncSummary } from '../data.js'

const ui = { section: null, tab: 'all', adding: false, title: '', total: '', status: 'current', busy: false, error: '', confirmKey: '', confirmTimer: 0 }
const autoTried = new Set() // 本次运行里已经自动同步过的追踪站

function resetUi(section) {
  if (ui.section === section) return
  ui.section = section
  ui.tab = 'all'
  ui.adding = false
  ui.title = ''
  ui.total = ''
  ui.status = 'current'
  ui.error = ''
  ui.confirmKey = ''
}

function fmtTime(ts) {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

async function mutate(key, patch) {
  try {
    await api('lib:save', { key, ...patch })
    await loadLibrary()
    requestRender()
  } catch (e) {
    toast(`保存失败：${friendlyError(e)}`)
  }
}

async function doSync() {
  if (D.syncing) return
  const { active, provider } = trackerInfo()
  if (active === 'local' || !provider) return
  if (!provider.connected) {
    toast(`还没有连接 ${provider.name} 账号，请先到设置里连接`)
    return
  }
  D.syncing = true
  requestRender()
  try {
    const rep = await runSync()
    toast(syncSummary(rep, provider.name))
  } catch (e) {
    toast(`同步失败：${friendlyError(e)}`)
  } finally {
    D.syncing = false
    requestRender()
  }
}

async function submitAdd(section) {
  const title = ui.title.trim()
  if (!title) {
    ui.error = '请先填写作品标题'
    requestRender()
    return
  }
  ui.busy = true
  ui.error = ''
  requestRender()
  try {
    await api('lib:save', { mode: section, title, total: Number(ui.total) || 0, status: ui.status })
    ui.busy = false
    ui.adding = false
    ui.title = ''
    ui.total = ''
    ui.status = 'current'
    await loadLibrary()
    toast('已添加到本地库')
    requestRender()
    const { active, provider } = trackerInfo()
    if (active !== 'local' && provider && provider.connected) doSync()
  } catch (e) {
    ui.busy = false
    ui.error = friendlyError(e)
    requestRender()
  }
}

async function removeItem(item) {
  try {
    await api('lib:remove', { key: item.key })
    ui.confirmKey = ''
    await loadLibrary()
    toast(`已删除「${item.title}」`)
    requestRender()
  } catch (e) {
    toast(`删除失败：${friendlyError(e)}`)
  }
}

function askDelete(item) {
  if (ui.confirmKey === item.key) {
    clearTimeout(ui.confirmTimer)
    removeItem(item)
    return
  }
  ui.confirmKey = item.key
  clearTimeout(ui.confirmTimer)
  ui.confirmTimer = setTimeout(() => {
    ui.confirmKey = ''
    requestRender()
  }, 3000)
  requestRender()
}

function addForm(section) {
  const totalPh = section === 'anime' ? '总集数（可留空）' : '总话数（可留空）'
  return h('form', {
    class: 'tr-form card', 'data-form': 'add',
    onsubmit: (e) => { e.preventDefault(); submitAdd(section) },
  },
  h('div', { class: 'form-grid' },
    h('label', { class: 'field field-grow' },
      h('span', { class: 'field-label' }, '标题'),
      h('input', { class: 'input', type: 'text', placeholder: '作品名（中文或原名都行）', value: ui.title, oninput: (e) => { ui.title = e.target.value } })),
    h('label', { class: 'field field-total' },
      h('span', { class: 'field-label' }, '总共'),
      h('input', { class: 'input', type: 'number', min: '0', placeholder: totalPh, value: ui.total, oninput: (e) => { ui.total = e.target.value } })),
    h('label', { class: 'field' },
      h('span', { class: 'field-label' }, '状态'),
      h('select', { class: 'select', 'data-act': 'new-status', onchange: (e) => { ui.status = e.target.value } },
        ...['current', 'planned', 'completed'].map((s) => h('option', { value: s, selected: ui.status === s }, statusLabel(s, section)))))),
  ui.error ? h('div', { class: 'form-error' }, ui.error) : null,
  h('div', { class: 'form-actions' },
    h('button', { class: 'btn btn-accent', type: 'submit', disabled: ui.busy, 'data-act': 'save' }, ui.busy ? '保存中…' : '保存'),
    h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.adding = false; ui.error = ''; requestRender() } }, '取消')))
}

function row(item, section) {
  const unit = unitLabel(section)
  const pct = item.total > 0 ? Math.min(100, Math.round((item.progress / item.total) * 100)) : Math.min(100, item.progress * 8)
  const confirming = ui.confirmKey === item.key
  const pending = item.dirty && trackerInfo().active !== 'local'
  // 连点 −/＋ 时以缓存里最新的进度为准，避免旧 DOM 上的点击把进度算回去
  const latest = () => (D.items || []).find((x) => x.key === item.key) || item
  const cover = item.cover
    ? h('img', { class: 'tr-cover', src: item.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
    : h('div', { class: 'tr-cover tr-cover-ph', 'aria-hidden': 'true' }, (item.title || '?').slice(0, 1))

  const statusSel = h('select', { class: 'select tr-select', 'data-act': 'status', 'aria-label': '状态', onchange: (e) => mutate(item.key, { status: e.target.value }) },
    ...STATUS_ORDER.map((s) => h('option', { value: s, selected: item.status === s }, statusLabel(s, section))))

  const scoreSel = h('select', { class: 'select tr-select tr-score', 'data-act': 'score', 'aria-label': '评分', onchange: (e) => mutate(item.key, { score: Number(e.target.value) }) },
    h('option', { value: '0', selected: !item.score }, '未评分'),
    ...Array.from({ length: 10 }, (_, i) => h('option', { value: String(i + 1), selected: Math.round(item.score) === i + 1 }, `${i + 1} 分`)))

  return h('div', { class: 'tr-row', 'data-key': item.key },
    cover,
    h('div', { class: 'tr-main' },
      h('div', { class: 'tr-title-line' },
        h('span', { class: 'tr-title', title: item.title }, item.title),
        h('span', { class: 'tr-badge' }, statusLabel(item.status, section)),
        pending ? h('span', { class: 'tr-badge tr-badge-wait', title: '本地有改动，还没同步到追踪站' }, '待同步') : null),
      h('div', { class: 'tr-sub' }, `${item.progress}${item.total > 0 ? ` / ${item.total}` : ''} ${unit}${item.score ? ` · 评分 ${item.score}` : ''}${item.syncedAt ? ` · 同步于 ${fmtTime(item.syncedAt)}` : ''}`),
      h('div', { class: 'tr-bar' }, h('div', { class: 'tr-bar-fill', style: { width: `${pct}%` } }))),
    h('div', { class: 'tr-ctrl' },
      h('button', { class: 'tr-step', type: 'button', 'data-act': 'minus', 'aria-label': '进度减一', onclick: () => mutate(item.key, { progress: Math.max(0, latest().progress - 1) }) }, icon('minus', 15)),
      h('span', { class: 'tr-count' }, `${item.progress}`),
      h('button', { class: 'tr-step', type: 'button', 'data-act': 'plus', 'aria-label': '进度加一', onclick: () => mutate(item.key, { progress: latest().progress + 1 }) }, icon('plus', 15)),
      statusSel,
      scoreSel,
      h('button', {
        class: 'tr-del' + (confirming ? ' is-confirm' : ''), type: 'button', 'data-act': 'delete',
        title: confirming ? '再点一次确认删除' : '删除',
        'aria-label': confirming ? '确认删除' : '删除',
        onclick: () => askDelete(item),
      }, confirming ? '确认删除' : icon('trash', 15))))
}

export function trackView(section) {
  resetUi(section)
  const sec = SECTIONS[section]
  const all = itemsOf(section)
  const { active, provider } = trackerInfo()
  const connected = active !== 'local' && !!provider && provider.connected

  // 首次进入且已连接追踪站：自动同步一次
  if (connected) {
    const key = `${active}:${(provider.user && provider.user.name) || ''}`
    if (!autoTried.has(key)) {
      autoTried.add(key)
      setTimeout(() => { doSync() }, 60)
    }
  }

  const counts = { all: all.length }
  for (const s of STATUS_ORDER) counts[s] = all.filter((i) => i.status === s).length
  const tabs = [{ id: 'all', label: '全部' }, ...STATUS_ORDER.map((s) => ({ id: s, label: statusLabel(s, section) }))]
  const shown = ui.tab === 'all' ? all : all.filter((i) => i.status === ui.tab)

  const sub = connected
    ? `正在与 ${provider.name} 同步${provider.user && provider.user.name ? `（${provider.user.name}）` : ''}：这里的改动先存本地，再自动推送过去。`
    : active !== 'local' && provider
      ? `已选择 ${provider.name}，但还没有连接账号——现在只记在本机；到设置里粘贴令牌连接后就能同步。`
      : '记录先存在本机，不登录任何账号也能用。想和 Bangumi、AniList 或 MAL 同步，到设置里连接即可。'

  const head = h('div', { class: 'tr-head' },
    h('div', null,
      h('p', { class: 'eyebrow' }, `${sec.label} · ${sec.trackLabel}`),
      h('h1', { class: 'page-title' }, sec.trackLabel),
      h('p', { class: 'page-sub' }, sub)),
    h('div', { class: 'tr-actions' },
      h('button', { class: 'btn btn-soft', type: 'button', 'data-act': 'add', onclick: () => { ui.adding = !ui.adding; ui.error = ''; requestRender() } }, icon('plus', 16), h('span', null, ui.adding ? '收起' : '添加作品')),
      active !== 'local' && provider
        ? h('button', { class: 'btn btn-accent', type: 'button', 'data-act': 'sync', disabled: D.syncing || !provider.connected, onclick: () => doSync() },
          icon('refresh', 16), h('span', null, D.syncing ? '同步中…' : provider.connected ? '同步' : '未连接'))
        : h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => go('#/settings') }, h('span', null, '连接追踪账号'))))

  const last = D.lastSync && D.lastSync.provider === active ? D.lastSync : null
  const syncLine = last
    ? h('div', { class: 'tr-sync-note' },
      `上次同步 ${fmtTime(last.at)} · 推送 ${last.report.pushed || 0} · 拉取 ${last.report.pulled || 0}${last.report.created ? ` · 新增 ${last.report.created}` : ''}${last.report.unmatched && last.report.unmatched.length ? ` · 未匹配 ${last.report.unmatched.length}` : ''}${last.report.failed && last.report.failed.length ? ` · 失败 ${last.report.failed.length}` : ''}`)
    : null

  const chips = h('div', { class: 'chips tr-tabs' },
    ...tabs.map((t) => h('button', {
      class: 'chip' + (ui.tab === t.id ? ' chip-active' : ''), type: 'button', 'data-tab': t.id,
      onclick: () => { ui.tab = t.id; requestRender() },
    }, `${t.label}${counts[t.id] ? ` ${counts[t.id]}` : ''}`)))

  let body
  if (shown.length) {
    body = h('div', { class: 'tr-list' }, ...shown.map((it) => row(it, section)))
  } else if (all.length) {
    body = h('div', { class: 'empty' },
      icon('track', 28),
      h('div', { class: 'empty-title' }, '这个分组下还没有记录'),
      h('div', { class: 'empty-sub' }, '换个分组看看，或者点右上角「添加作品」。'))
  } else {
    body = h('div', { class: 'empty' },
      icon('track', 28),
      h('div', { class: 'empty-title' }, '还没有记录'),
      h('div', { class: 'empty-sub' }, connected
        ? `点「同步」把 ${provider.name} 账号里的收藏拉过来，或者点「添加作品」手动记一部。`
        : '点「添加作品」手动记一部；也可以到设置里连接 Bangumi、AniList 或 MAL，把账号里的收藏同步过来。'),
      h('button', { class: 'btn btn-accent', type: 'button', 'data-act': 'add-empty', onclick: () => { ui.adding = true; ui.error = ''; requestRender() } }, icon('plus', 16), h('span', null, '添加作品')))
  }

  return h('div', { class: 'page' }, head, syncLine, ui.adding ? addForm(section) : null, chips, body)
}