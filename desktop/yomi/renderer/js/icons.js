// 内联 SVG 图标（24 网格、描边风格，颜色跟随 currentColor）。需要新图标就往 PATHS 里加一条。
const PATHS = {
  // 板块
  anime: '<rect x="3" y="4.5" width="18" height="12.5" rx="2.5"/><path d="M8.5 20.5h7"/><path d="M12 17v3.5"/><path d="M10.4 8.3v4.9l4.3-2.45z"/>',
  manga: '<path d="M12 6.6C10.2 5.3 7.8 4.6 4.5 4.6v12.8c3.3 0 5.7.7 7.5 2 1.8-1.3 4.2-2 7.5-2V4.6c-3.3 0-5.7.7-7.5 2z"/><path d="M12 6.6v12.8"/>',
  novel: '<path d="M6 3.5h12a1 1 0 0 1 1 1v16l-7-3.6-7 3.6v-16a1 1 0 0 1 1-1z"/><path d="M9 7.5h5"/><path d="M9 11h3.5"/>',
  // 导航
  home: '<path d="M3.5 10.8 12 3.8l8.5 7"/><path d="M5.8 9.6V20h12.4V9.6"/><path d="M10 20v-5.2h4V20"/>',
  shelf: '<path d="M4 5.2h4.2v14H4z"/><path d="M9.8 5.2H14v14H9.8z"/><path d="m15.3 6.2 4.1-1 3.2 13.4-4.1 1z"/><path d="M4 9h4.2"/><path d="M9.8 9H14"/>',
  filter: '<path d="M4 5.5h16l-6.2 7.2v5.6l-3.6 1.5v-7.1z"/>',
  more: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  bookmark: '<path d="M6.5 4.2h11v16.2L12 16.7l-5.5 3.7z"/>',
  tag: '<path d="M4 5.2v5.3l9.1 9.1a1.4 1.4 0 0 0 2 0l4.5-4.5a1.4 1.4 0 0 0 0-2L10.5 4H5.2A1.2 1.2 0 0 0 4 5.2z"/><circle cx="8" cy="8" r="1.1"/>',
  sort: '<path d="M7 5v14"/><path d="m3.5 8.5 3.5-3.5 3.5 3.5"/><path d="M17 19V5"/><path d="m13.5 15.5 3.5 3.5 3.5-3.5"/>',
  group: '<rect x="3.5" y="4.5" width="7" height="6" rx="1.4"/><rect x="13.5" y="4.5" width="7" height="6" rx="1.4"/><rect x="3.5" y="13.5" width="7" height="6" rx="1.4"/><rect x="13.5" y="13.5" width="7" height="6" rx="1.4"/>',
  grid: '<rect x="4" y="4" width="6.2" height="6.2" rx="1.2"/><rect x="13.8" y="4" width="6.2" height="6.2" rx="1.2"/><rect x="4" y="13.8" width="6.2" height="6.2" rx="1.2"/><rect x="13.8" y="13.8" width="6.2" height="6.2" rx="1.2"/>',
  layers: '<path d="m12 3.8 8.5 4.4-8.5 4.4L3.5 8.2z"/><path d="m4.5 12 7.5 3.9 7.5-3.9"/><path d="m4.5 15.7 7.5 3.9 7.5-3.9"/>',
  layout: '<rect x="3.5" y="4" width="17" height="16" rx="2.2"/><path d="M3.5 9.2h17"/><path d="M10.4 9.2V20"/><path d="M10.4 14.4h10.1"/>',
  grip: '<circle cx="9" cy="6.5" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="6.5" r="1.15" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="9" cy="17.5" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="17.5" r="1.15" fill="currentColor" stroke="none"/>',
  edit: '<path d="M4 20h4.2l10-10a2.2 2.2 0 0 0-3.1-3.1l-10 10z"/><path d="m13.8 8.2 2 2"/>',
  bookmarkFill: '<path d="M6.5 4.2h11v16.2L12 16.7l-5.5 3.7z" fill="currentColor" stroke="none"/>',
  discover: '<circle cx="12" cy="12" r="8.5"/><path d="m15.4 8.6-1.9 4.9-4.9 1.9 1.9-4.9z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  track: '<path d="M6.5 4h11v16.5L12 16.6l-5.5 3.9z"/>',
  local: '<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v9.3A1.5 1.5 0 0 1 19 19.5H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  settings: '<path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/>',
  // 模式 / 状态
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.2"/><path d="M12 19v2.2"/><path d="M2.8 12H5"/><path d="M19 12h2.2"/><path d="m5.6 5.6 1.5 1.5"/><path d="m16.9 16.9 1.5 1.5"/><path d="m18.4 5.6-1.5 1.5"/><path d="m7.1 16.9-1.5 1.5"/>',
  moon: '<path d="M20 14.6A8.6 8.6 0 0 1 9.4 4 8.5 8.5 0 1 0 20 14.6z"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12.5" rx="2"/><path d="M8.5 20.5h7"/><path d="M12 17v3.5"/>',
  play: '<path d="M8 5.3v13.4L19 12z"/>',
  book: '<path d="M5 4.8h9.2a2.8 2.8 0 0 1 2.8 2.8v12.6H7.8A2.8 2.8 0 0 1 5 17.4z"/><path d="M8.2 8.2h5.6"/><path d="M8.2 11.6h4"/>',
  check: '<path d="m5 12.6 4.5 4.4L19 7.4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><path d="M12 7.8h.01"/>',
  // 操作
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.6v4.2h-4.2"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="M6.5 7l.8 12.2h9.4L17.5 7"/><path d="M10.2 10.6v5.4"/><path d="M13.8 10.6v5.4"/>',
  // 播放器 / 阅读器
  pause: '<path d="M8.5 5v14"/><path d="M15.5 5v14"/>',
  prev: '<path d="M6 5v14"/><path d="M19 5.8v12.4L9.2 12z"/>',
  next: '<path d="M18 5v14"/><path d="M5 5.8v12.4L14.8 12z"/>',
  fullscreen: '<path d="M4 9V4.5h4.5"/><path d="M20 9V4.5h-4.5"/><path d="M4 15v4.5h4.5"/><path d="M20 15v4.5h-4.5"/>',
  shrink: '<path d="M8.5 4.5V9H4"/><path d="M15.5 4.5V9H20"/><path d="M8.5 19.5V15H4"/><path d="M15.5 19.5V15H20"/>',
  x: '<path d="m6 6 12 12"/><path d="M18 6 6 18"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/><path d="M18 6.5a7.8 7.8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5"/><path d="m21 9.5-5 5"/>',
  list: '<path d="M8 6h12"/><path d="M8 12h12"/><path d="M8 18h12"/><path d="M4 6h.01"/><path d="M4 12h.01"/><path d="M4 18h.01"/>',
  danmaku: '<rect x="3" y="5" width="18" height="13" rx="2.5"/><path d="M7 10h6"/><path d="M7 14h9"/><path d="M17 9.5h1"/><path d="M17 14h1"/>',
  subtitle: '<rect x="3" y="5" width="18" height="13" rx="2.5"/><path d="M7 14h4"/><path d="M13 14h4"/><path d="M7 10.5h3"/>',
  download: '<path d="M12 4v10.5"/><path d="m7.8 10.8 4.2 4.2 4.2-4.2"/><path d="M5 19.5h14"/>',
  folder: '<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v9.3A1.5 1.5 0 0 1 19 19.5H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  retry: '<path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 8.8"/><path d="M19.5 4.6v4.2h-4.2"/><path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4.5 15.2"/><path d="M4.5 19.4v-4.2h4.2"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  bell: '<path d="M6.2 16.5h11.6l-1.4-2.4V10a4.4 4.4 0 0 0-8.8 0v4.1z"/><path d="M10 19.2a2 2 0 0 0 4 0"/><path d="M12 5.4V4"/>',
}

export function icon(name, size = 18) {
  const span = document.createElement('span')
  span.className = 'ico'
  span.setAttribute('aria-hidden', 'true')
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24">${PATHS[name] || ''}</svg>`
  return span
}