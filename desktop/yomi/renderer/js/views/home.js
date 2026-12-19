// 首页：主场景是"接着看我在追的"——本地库里的在追作品、进度与快捷 +1；阶段 5 接入「更新提醒」列表。
import { h, SECTIONS, api, toast, requestRender, go } from '../core.js'
import { icon } from '../icons.js'
import { D, itemsOf, trackerInfo, loadLibrary, loadUpdates, unitLabel, friendlyError } from '../data.js'

let updChecking = false
const fmtCheckTime = (t) => {
  if (!t) return '还没检查过'
  const d = new Date(t)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function checkUpdates() {
  if (updChecking) return
  updChecking = true
  requestRender()
  try {
    const r = await api('updates:check')
    await loadUpdates()
    await loadLibrary()
    toast(r && r.updated ? `发现 ${r.updated} 部作品有更新，已显示在首页` : '检查完成，暂时没有新更新')
  } catch (e) {
    toast(`检查更新失败：${friendlyError(e)}`)
  } finally {
    updChecking = false
    requestRender()
  }
}

async function bump(item, mode) {
  // 以缓存里最新的进度为准（连点时旧 DOM 上的按钮也不会把进度算回去）
  const cur = (D.items || []).find((x) => x.key === item.key) || item
  try {
    const next = await api('lib:progress', { key: cur.key, progress: cur.progress + 1 })
    await loadLibrary()
    const unit = unitLabel(mode)
    toast(next && next.status === 'completed' ? `看完了「${item.title}」` : `已记录：${item.title} 第 ${(next && next.progress) || item.progress + 1} ${unit}`)
    requestRender()
  } catch (e) {
    toast(`保存失败：${friendlyError(e)}`)
  }
}

export function homeView(section) {
  const sec = SECTIONS[section]
  const all = itemsOf(section)
  const current = all.filter((i) => i.status === 'current')
  const done = all.filter((i) => i.status === 'completed')
  const plan = all.filter((i) => i.status === 'planned')
  const unit = unitLabel(section)
  const { active, provider } = trackerInfo()
  const contTitle = section === 'anime' ? '继续看' : '继续读'

  const stats = [
    { icon: 'play', label: '我在追的', value: current.length, sub: '状态为「在看」' },
    { icon: 'track', label: section === 'anime' ? '想看' : '想追', value: plan.length, sub: '还没开始' },
    { icon: 'check', label: '已看完', value: done.length, sub: '追完了' },
    {
      icon: 'discover', label: '全部记录', value: all.length,
      sub: active !== 'local' && provider ? (provider.connected ? `与 ${provider.name} 同步` : `${provider.name} 未连接`) : '只存在本机',
    },
  ]

  const statCards = stats.map((s) => h('section', { class: 'card ph-card hm-stat' },
    h('div', { class: 'ph-head' }, icon(s.icon, 18), h('span', null, s.label)),
    h('div', { class: 'hm-num' }, String(s.value)),
    h('div', { class: 'hm-stat-sub' }, s.sub)))

  const rows = current.slice(0, 5).map((item) => {
    const pct = item.total > 0 ? Math.min(100, Math.round((item.progress / item.total) * 100)) : Math.min(100, item.progress * 8)
    const cover = item.cover
      ? h('img', { class: 'tr-cover', src: item.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
      : h('div', { class: 'tr-cover tr-cover-ph', 'aria-hidden': 'true' }, (item.title || '?').slice(0, 1))
    return h('div', { class: 'hm-row', 'data-key': item.key },
      cover,
      h('div', { class: 'hm-main' },
        h('div', { class: 'hm-title', title: item.title }, item.title),
        h('div', { class: 'tr-sub' }, `已看 ${item.progress}${item.total > 0 ? ` / ${item.total}` : ''} ${unit}`),
        h('div', { class: 'tr-bar' }, h('div', { class: 'tr-bar-fill', style: { width: `${pct}%` } }))),
      item.src && item.src !== 'local'
        ? h('a', { class: 'btn btn-accent btn-sm', href: `#/${section}/${section === 'anime' ? 'watch' : 'read'}/${item.src}/${encodeURIComponent(item.mediaId)}` }, icon('play', 15), h('span', null, section === 'anime' ? '继续看' : '继续读'))
        : null,
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'bump', title: '进度 +1', onclick: () => bump(item, section) },
        icon('plus', 15), h('span', null, section === 'anime' ? '看一集' : '读一话')))
  })

  const contBlock = current.length
    ? h('div', { class: 'card hm-card' },
      h('div', { class: 'hm-head' }, icon('play', 18), h('span', null, contTitle),
        h('button', { class: 'hm-more', type: 'button', onclick: () => go(`#/${section}/track`) }, '管理全部 →')),
      h('div', { class: 'hm-list' }, ...rows))
    : h('div', { class: 'empty hm-empty' },
      icon('play', 28),
      h('div', { class: 'empty-title' }, `还没有在追的${sec.label}`),
      h('div', { class: 'empty-sub' }, `到「${sec.trackLabel}」添加一部，或者先到设置里连接追踪账号，把收藏同步过来。`),
      h('button', { class: 'btn btn-accent', type: 'button', onclick: () => go(`#/${section}/track`) }, h('span', null, `去${sec.trackLabel}`)))

  const updItems = ((D.updates && D.updates.items) || []).filter((w) => w.mode === section)
  const updRows = updItems.slice(0, 6).map((w) => {
    const names = (w.newChapters || []).slice(0, 3).join('、') + ((w.newChapters || []).length > 3 ? '…' : '')
    return h('div', { class: 'hm-upd-row', 'data-upd-key': w.key },
      h('span', { class: 'hm-upd-ico' }, icon('bell', 16)),
      h('div', { class: 'hm-upd-main' },
        h('div', { class: 'hm-upd-title', title: w.title }, w.title),
        h('div', { class: 'hm-upd-sub' }, `更新到第 ${w.chapterCount} ${w.unit || unit} · 新增 ${(w.newChapters || []).length} ${w.unit || unit}${names ? `：${names}` : ''}`)),
      w.route ? h('a', { class: 'btn btn-accent btn-sm', href: w.route, 'data-act': 'open-update' }, icon('play', 14), h('span', null, section === 'anime' ? '去看' : '去读')) : null)
  })
  const updBlock = h('section', { class: 'card hm-card hm-upd-card' },
    h('div', { class: 'hm-head' }, icon('bell', 18), h('span', null, '更新提醒'),
      h('span', { class: 'hm-upd-count' }, updItems.length ? `${updItems.length} 部有更新` : '暂无更新'),
      h('button', { class: 'btn btn-soft btn-sm hm-upd-check', type: 'button', 'data-act': 'check-updates', disabled: updChecking, onclick: checkUpdates },
        icon('refresh', 14), h('span', null, updChecking ? '检查中…' : '检查更新'))),
    updItems.length
      ? h('div', { class: 'hm-upd-list' }, ...updRows)
      : h('div', { class: 'hm-upd-empty' }, `上次检查：${fmtCheckTime(D.updates && D.updates.lastCheckAt)}。后台会定时检查在追作品有没有新${unit}，发现更新会弹 Windows 系统通知，并出现在这里。`))

  return h('div', { class: 'page' },
    h('p', { class: 'eyebrow' }, `${sec.label} · 首页`),
    h('h1', { class: 'page-title' }, '接着看你在追的'),
    h('p', { class: 'page-sub' }, `今天和本周的${sec.label}更新、正在追的作品、上次看到哪一${unit}，都会出现在这一页。`),
    h('div', { class: 'ph-grid hm-stats' }, ...statCards),
    contBlock,
    updBlock,
    h('div', { class: 'notice' }, icon('info', 16), h('span', null, '本地文件、离线下载与更新提醒已接入（阶段 5）：「本地」页可添加文件夹或拖拽文件入库，播放/阅读页右上角可缓存当前集/话/章；「检查更新」对比源站章节数变化并写入上方更新列表。')))
}