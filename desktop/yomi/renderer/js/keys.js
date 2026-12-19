// 播放器快捷键：默认键位、读取已保存的自定义键位（整理成小写、过滤非法键）、改键 / 取消 / 恢复默认。
const DEFAULTS = {
  playPause: [' ', 'k'],
  back5: ['arrowleft'],
  forward5: ['arrowright'],
  speedUp: ['>'],
  speedDown: ['<'],
  volumeUp: ['arrowup'],
  volumeDown: ['arrowdown'],
  mute: ['m'],
  fullscreen: ['f'],
  fit: ['r'],
  skip: ['s'],
}

// 数字键（倍速 1~9 之类）和 Esc 保留，不参与自定义
const RESERVED = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'escape'])

function normKey(k) {
  if (typeof k !== 'string') return ''
  const s = k === ' ' ? ' ' : k.trim().toLowerCase()
  if (!s) return ''
  if (RESERVED.has(s)) return ''
  return s
}

export function defaultKeys() {
  const out = {}
  for (const [action, keys] of Object.entries(DEFAULTS)) out[action] = keys.slice()
  return out
}

// 合并默认值与已保存的设置：坏值回退默认，数组里的键归一化、去重、丢掉保留键；允许空数组（这个动作不绑键）
export function bindings(saved) {
  const out = defaultKeys()
  if (!saved || typeof saved !== 'object') return out
  for (const action of Object.keys(DEFAULTS)) {
    if (!(action in saved)) continue
    const val = saved[action]
    if (!Array.isArray(val)) continue // 坏值（字符串 / 数字等）→ 保留默认
    const keys = []
    for (const raw of val) {
      const k = normKey(raw)
      if (k && !keys.includes(k)) keys.push(k)
    }
    out[action] = keys
  }
  return out
}

export function actionFor(key, saved) {
  const k = normKey(key)
  if (!k) return null
  const map = bindings(saved)
  for (const [action, keys] of Object.entries(map)) if (keys.includes(k)) return action
  return null
}

// 给某个动作加一个键；如果别的动作占着它，就从那边挪走（stolen = 原动作名或 null）
export function assign(saved, action, key) {
  const k = normKey(key)
  const map = bindings(saved)
  if (!k || !(action in DEFAULTS)) return { map, stolen: null }
  let stolen = null
  for (const [act, keys] of Object.entries(map)) {
    if (act === action) continue
    if (keys.includes(k)) {
      stolen = act
      map[act] = keys.filter((x) => x !== k)
    }
  }
  if (!map[action].includes(k)) map[action] = [...map[action], k]
  return { map, stolen }
}

export function unassign(saved, action, key) {
  const k = normKey(key)
  const map = bindings(saved)
  if (k && map[action]) map[action] = map[action].filter((x) => x !== k)
  return map
}