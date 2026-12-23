// 全局快捷键：默认绑定 + 用户自定义覆盖（settings.shortcuts = { actionId: ['ctrl+k'] }，空数组表示解绑）。
export const SHORTCUT_ACTIONS = [
  { id: 'palette', label: '打开命令面板', desc: '搜索页面与快捷操作', defaults: ['ctrl+k'] },
  { id: 'focusSearch', label: '全局搜索', desc: '跳到当前板块的搜索页并聚焦输入框', defaults: ['/'] },
  { id: 'home', label: '书架', desc: '打开当前板块书架', defaults: ['alt+1'] },
  { id: 'discover', label: '发现', desc: '打开当前板块发现页', defaults: ['alt+2'] },
  { id: 'search', label: '搜索页', desc: '打开当前板块搜索页', defaults: ['alt+3'] },
  { id: 'downloads', label: '下载管理', desc: '打开离线下载页', defaults: ['alt+4'] },
  { id: 'settings', label: '设置', desc: '打开设置页', defaults: ['alt+5'] },
  { id: 'theme', label: '切换浅色 / 深色', desc: '在浅色与深色之间切换', defaults: ['ctrl+shift+l'] },
  { id: 'checkUpdates', label: '立即检查更新', desc: '检查在追作品的新集 / 新话', defaults: ['ctrl+shift+u'] },
  { id: 'syncNow', label: '立即同步追踪站', desc: '同步当前追踪账号的收藏与进度', defaults: ['ctrl+shift+s'] },
]

const MODS = ['ctrl', 'alt', 'shift', 'meta']
const KEY_ALIAS = { ' ': 'space', esc: 'escape', del: 'delete', ins: 'insert', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright' }

export function normKeyPart(k) {
  const s = String(k || '').toLowerCase()
  if (KEY_ALIAS[s]) return KEY_ALIAS[s]
  if (s === 'control') return 'ctrl'
  return s
}

// 键盘事件 → 规范组合键，例如 "ctrl+k" / "alt+1" / "/"；只按修饰键返回 ''
export function comboFromEvent(e) {
  if (!e || !e.key) return ''
  const k = normKeyPart(e.key)
  if (MODS.includes(k)) return ''
  const parts = []
  if (e.ctrlKey) parts.push('ctrl')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey) parts.push('shift')
  if (e.metaKey) parts.push('meta')
  parts.push(k)
  return parts.join('+')
}

export function defaultBindings() {
  const out = {}
  for (const a of SHORTCUT_ACTIONS) out[a.id] = [...a.defaults]
  return out
}

export function resolveBindings(saved) {
  const out = defaultBindings()
  if (saved && typeof saved === 'object') {
    for (const a of SHORTCUT_ACTIONS) {
      if (Array.isArray(saved[a.id])) out[a.id] = saved[a.id].map((x) => String(x).toLowerCase()).filter(Boolean)
    }
  }
  return out
}

export function actionForEvent(e, saved) {
  const combo = comboFromEvent(e)
  if (!combo) return ''
  const b = resolveBindings(saved)
  for (const a of SHORTCUT_ACTIONS) if ((b[a.id] || []).includes(combo)) return a.id
  return ''
}

// 单个动作改键：清掉其它动作上的同一组合键，避免冲突。
export function assignKey(saved, actionId, combo) {
  const b = resolveBindings(saved)
  const next = {}
  for (const a of SHORTCUT_ACTIONS) {
    let arr = (b[a.id] || []).filter((k) => k !== combo)
    if (a.id === actionId) arr = combo ? Array.from(new Set([...arr, combo])) : []
    next[a.id] = arr
  }
  return next
}

export function resetAction(saved, actionId) {
  const b = resolveBindings(saved)
  const next = {}
  for (const a of SHORTCUT_ACTIONS) next[a.id] = a.id === actionId ? [...a.defaults] : [...(b[a.id] || [])]
  return next
}