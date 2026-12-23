// 渲染层的本地库缓存与追踪状态：boot 时加载一次，改动后重新拉取并 requestRender。
import { api } from './core.js'

export const D = {
  items: null, // 全部本地库条目（各板块共用）
  trackers: null, // tracker:status 的返回：{ active, providers }
  syncing: false,
  lastSync: null, // { provider, report, at }
  updates: { lastCheckAt: 0, items: [] }, // 阶段 5：追更检查的更新列表
  updateWorks: {}, // 追更检查的全部作品元数据（章节数 / 上次检查 / 更新时间）
  downloads: { works: [], usageBytes: 0 }, // 离线下载
}

export async function loadShelf() {
  try {
    const r = await api('shelf:reconcile')
    D.items = Array.isArray(r && r.items) ? r.items : []
    const dl = r && r.downloads
    D.downloads = dl && Array.isArray(dl.works) ? dl : { works: [], usageBytes: 0 }
    if (r && r.updates) {
      D.updates = { lastCheckAt: r.updates.lastCheckAt || 0, items: Array.isArray(r.updates.items) ? r.updates.items : [] }
      D.updateWorks = r.updates.works && typeof r.updates.works === 'object' ? r.updates.works : {}
    }
    return D.items
  } catch {
    // 主进程暂不可用或扫描失败：退回纯本地库 + 离线列表，界面照常渲染
    try { await loadLibrary() } catch { D.items = [] }
    try { D.downloads = await api('dl:list') } catch { D.downloads = { works: [], usageBytes: 0 } }
    try {
      const r = await api('updates:works')
      D.updateWorks = (r && r.works) || {}
    } catch { D.updateWorks = {} }
    return D.items || []
  }
}

export async function loadUpdateWorks() {
  try {
    const r = await api('updates:works')
    D.updateWorks = (r && r.works) || {}
  } catch { /* 忽略 */ }
  return D.updateWorks
}

export async function loadUpdates() {
  try {
    const r = await api('updates:list')
    D.updates = { lastCheckAt: (r && r.lastCheckAt) || 0, items: Array.isArray(r && r.items) ? r.items : [] }
  } catch {
    D.updates = { lastCheckAt: 0, items: [] }
  }
  try {
    const m = await api('updates:works')
    D.updateWorks = (m && m.works) || {}
  } catch { /* 忽略 */ }
  return D.updates
}

export async function loadLibrary() {
  const r = await api('lib:list', {})
  D.items = Array.isArray(r && r.items) ? r.items : []
  return D.items
}

export async function loadTrackers() {
  D.trackers = await api('tracker:status')
  return D.trackers
}

export function itemsOf(mode) {
  return (D.items || []).filter((i) => i.mode === mode)
}

// 当前启用的追踪站：local 或 { active, provider, providers }
export function trackerInfo() {
  const t = D.trackers || { active: 'local', providers: {} }
  const active = t.active || 'local'
  const providers = t.providers || {}
  return { active, provider: active !== 'local' ? providers[active] || null : null, providers }
}

// 第十三轮：状态新增 none（无，默认）；首页分组 / 筛选项与详情页状态悬浮列表共用
export const STATUS_ORDER = ['none', 'current', 'planned', 'completed', 'onhold', 'dropped']

export function statusLabel(status, mode = 'anime') {
  const map = { none: '无', current: '在看', planned: mode === 'anime' ? '想看' : '想追', completed: '看完', onhold: '搁置', dropped: '抛弃' }
  return map[status] || status
}

export function unitLabel(mode) {
  return mode === 'anime' ? '集' : '话'
}

export function friendlyError(e) {
  const code = e && e.code
  if (code === 'AUTH') return '登录已失效，请到设置里重新连接账号'
  if (code === 'OFFLINE') return '网络不可用，连不上服务器'
  if (code === 'RATE') return '请求太频繁，稍后再试'
  return (e && e.message) || '操作失败'
}

export function syncSummary(rep, name = '追踪站') {
  const parts = [`推送 ${rep.pushed || 0} 条`, `拉取 ${rep.pulled || 0} 条`]
  if (rep.created) parts.push(`新增 ${rep.created} 条`)
  if (rep.unmatched && rep.unmatched.length) parts.push(`${rep.unmatched.length} 条本地作品没找到对应条目`)
  if (rep.failed && rep.failed.length) parts.push(`${rep.failed.length} 项失败：${rep.failed[0].error || '未知错误'}`)
  return `${name} 同步完成：${parts.join('，')}`
}

// 与当前启用的追踪站同步一次；local 模式直接返回 null。
export async function runSync() {
  const { active } = trackerInfo()
  if (active === 'local') return null
  D.syncing = true
  try {
    const rep = await api('lib:sync')
    D.lastSync = { provider: active, report: rep, at: Date.now() }
    await loadShelf()
    return rep
  } finally {
    D.syncing = false
  }
}