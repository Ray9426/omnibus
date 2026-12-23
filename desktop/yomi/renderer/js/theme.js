// 主题应用逻辑：算出生效的深浅色与调色板，写到 <html>，同步给主进程（Windows 标题栏配色）。
import { DEFAULT_LIGHT, DEFAULT_DARK, themeById } from './themes.js'

export const MODES = [
  { id: 'light', label: '浅色', icon: 'sun' },
  { id: 'dark', label: '深色', icon: 'moon' },
  { id: 'system', label: '跟随系统', icon: 'monitor' },
]

const MODE_IDS = MODES.map((m) => m.id)
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

// 当前生效的设置（跟随系统时系统变了要用它重算）
let current = { colorMode: 'light', light: DEFAULT_LIGHT, dark: DEFAULT_DARK }

export function normalizeTheme(settings = {}) {
  const src = settings && typeof settings === 'object' ? settings : {}
  const t = src.theme && typeof src.theme === 'object' ? src.theme : {}
  const lightTheme = themeById(t.light)
  const darkTheme = themeById(t.dark)
  return {
    colorMode: MODE_IDS.includes(src.colorMode) ? src.colorMode : 'light',
    light: lightTheme && lightTheme.kind === 'light' ? lightTheme.id : DEFAULT_LIGHT,
    dark: darkTheme && darkTheme.kind === 'dark' ? darkTheme.id : DEFAULT_DARK,
  }
}

export function resolvedMode(colorMode = current.colorMode) {
  if (colorMode === 'system') return darkQuery.matches ? 'dark' : 'light'
  return colorMode === 'dark' ? 'dark' : 'light'
}

// 某个模式实际会用的调色板 id（设置页提示文案用）
export function paletteIdFor(settings = current) {
  const st = normalizeTheme(settings)
  return resolvedMode(st.colorMode) === 'dark' ? st.dark : st.light
}

let applied = null // 上一次写入 [data-theme] 的调色板 id，避免重复触发过渡

export function applyTheme(settings = {}, opts = {}) {
  current = normalizeTheme(settings)
  const mode = resolvedMode(current.colorMode)
  const id = mode === 'dark' ? current.dark : current.light
  const d = document.documentElement
  const changed = applied !== null && applied !== id
  if (changed) d.classList.add('theme-switching')
  d.dataset.theme = id
  d.dataset.mode = mode
  d.dataset.colorMode = current.colorMode
  d.classList.toggle('hc', !!(settings && settings.highContrast))
  d.style.colorScheme = mode
  applied = id
  if (changed) setTimeout(() => d.classList.remove('theme-switching'), 260)

  try {
    localStorage.setItem('om.colorMode', current.colorMode)
    localStorage.setItem('om.themeLight', current.light)
    localStorage.setItem('om.themeDark', current.dark)
  } catch { /* 存不了就算了，不影响本次生效 */ }

  window.dispatchEvent(new CustomEvent('om:theme', { detail: { mode, id } }))

  if (opts.report !== false) reportWindowLook()
  return { mode, id }
}

// 把窗口外框（Windows 原生标题栏按钮区域）的颜色同步给主进程，深色时按钮是白色、浅色时是深色。
function reportWindowLook() {
  const win = window.deepsync && window.deepsync.win
  if (!win || !win.setLook || window.deepsync.platform !== 'win32') return
  try {
    const cs = getComputedStyle(document.documentElement)
    const solid = cs.getPropertyValue('--bg').trim()
    const symbol = cs.getPropertyValue('--text').trim()
    Promise.resolve(win.setLook({ mode: current.colorMode, solid, symbol })).catch(() => {})
  } catch { /* 取色失败就不改外框，不影响页面 */ }
}

// 系统深浅色切换：只有"跟随系统"时才需要重算
darkQuery.addEventListener('change', () => {
  if (current.colorMode === 'system') {
    applyTheme({ colorMode: current.colorMode, theme: { light: current.light, dark: current.dark } })
  }
})