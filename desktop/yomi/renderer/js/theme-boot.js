// Runs before first paint (plain script in <head>, CSP forbids inline scripts) so the window never flashes the wrong mode.
// theme.js keeps these localStorage keys in sync with the saved settings.
//
// 注意：这个文件是用 <script src> 加载的普通脚本（不是 type="module"）。
// 绝对不能加 import / export —— 那会让整份文件变成 ES module 而语法报错，
// 整个脚本不执行：首帧防闪烁失效，ds.* 存储键也对不上。
// 上游的改写器曾把这里的字符串包成 t("...") 并自动补了 import，导致本文件从未被执行过
// （实测 documentElement.dataset 为空 = 脚本没跑）。
// localStorage 键名是内部标识符，不是 UI 文案，本来就不该翻译，这里保持原样。
;(function () {
  var d = document.documentElement, v = function (k, f) { try { return localStorage.getItem(k) || f } catch (e) { return f } }
  var mode = v('ds.colorMode', 'system')
  if (mode === 'system') mode = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  d.dataset.theme = v('ds.theme', 'sky')
  d.dataset.mode = mode
  if (v('ds.amoled', '0') === '1') d.dataset.amoled = '1'
  d.style.colorScheme = mode
  // splash: off when disabled in settings, already played in this window session (reloads), or the OS asks for reduced motion
  var off = v('ds.splash', '1') === '0' || matchMedia('(prefers-reduced-motion: reduce)').matches
  try { if (sessionStorage.getItem('ds.splashDone')) off = true } catch (e) {}
  if (off) d.dataset.splash = 'off'
  // 启动画面的跳过提示在 index.html 里（首帧就要画出来）。这个脚本是首帧前的普通脚本，
  // 是唯一能赶在 splash 出现前改掉文案的地方 —— splash.js 是 ESM 模块，执行太晚。
  try {
    var skip = document.querySelector('#splash .sp-skip')
    if (skip) skip.textContent = '按任意键跳过'
  } catch (e) {}
})()
