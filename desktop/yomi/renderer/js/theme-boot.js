// 首帧前先把主题写到 <html> 上，避免启动时先闪一下默认配色。
// 必须是普通脚本（不是 module），在 <head> 里同步执行；具体色值在 css/themes.css。
(function () {
  var root = document.documentElement
  var light = 'catppuccin-latte'
  var dark = 'catppuccin-mocha'
  var mode = 'light'
  try {
    var m = localStorage.getItem('om.colorMode')
    if (m === 'light' || m === 'dark' || m === 'system') mode = m
    var l = localStorage.getItem('om.themeLight')
    if (l) light = l
    var d = localStorage.getItem('om.themeDark')
    if (d) dark = d
  } catch (e) { /* localStorage 不可用时用默认值 */ }
  var prefersDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  var resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode
  root.dataset.theme = resolved === 'dark' ? dark : light
  root.dataset.mode = resolved
  root.dataset.colorMode = mode
  root.style.colorScheme = resolved
})()