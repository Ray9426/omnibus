// 主题目录：13 套（浅色 6 + 深色 7）。颜色定义在 css/themes.css，这里只登记元信息。
// 选型标准：网上被广泛使用、公认"看着舒服"的开源配色，不自己瞎调色。

export const THEMES = [
  // —— 浅色 ——
  { id: 'catppuccin-latte', kind: 'light', name: 'Catppuccin Latte', desc: '拿铁 · 柔和奶油灰' },
  { id: 'solarized-light', kind: 'light', name: 'Solarized Light', desc: '暖米黄 · 护眼经典' },
  { id: 'github-light', kind: 'light', name: 'GitHub Light', desc: '白底 · 冷静中性' },
  { id: 'gruvbox-light', kind: 'light', name: 'Gruvbox Light', desc: '复古暖黄 · 低饱和' },
  { id: 'picacg-light', kind: 'light', name: 'PicACG 浅色', desc: '樱粉 · 白底' },
  { id: 'jm', kind: 'light', name: 'JM 橙', desc: '炭黑侧栏 · 活力橙' },
  // —— 深色 ——
  { id: 'catppuccin-mocha', kind: 'dark', name: 'Catppuccin Mocha', desc: '摩卡 · 柔和紫调' },
  { id: 'tokyo-night', kind: 'dark', name: 'Tokyo Night', desc: '东京夜 · 深蓝霓虹' },
  { id: 'nord', kind: 'dark', name: 'Nord', desc: '北欧 · 冷灰蓝' },
  { id: 'dracula', kind: 'dark', name: 'Dracula', desc: '德古拉 · 暗紫高对比' },
  { id: 'one-dark', kind: 'dark', name: 'One Dark', desc: '原子 · 石墨蓝灰' },
  { id: 'gruvbox-dark', kind: 'dark', name: 'Gruvbox Dark', desc: '复古褐 · 暖黄点缀' },
  { id: 'picacg-dark', kind: 'dark', name: 'PicACG 深色', desc: '暗夜樱粉' },
]

export const DEFAULT_LIGHT = 'catppuccin-latte'
export const DEFAULT_DARK = 'catppuccin-mocha'

export function themeById(id) {
  return THEMES.find((t) => t.id === id) || null
}

export function themesOfKind(kind) {
  return THEMES.filter((t) => t.kind === kind)
}