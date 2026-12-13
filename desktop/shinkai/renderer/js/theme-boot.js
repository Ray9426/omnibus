import { t } from './i18n/index.js'
// Runs before first paint (plain script in <head>, CSP forbids inline scripts) so the window never flashes the wrong mode.
// theme.js keeps these localStorage keys in sync with the saved settings.
;(function () {
  var d = document.documentElement, v = function (k, f) { try { return localStorage.getItem(k) || f } catch (e) { return f } }
  var mode = v(t("ds.colorMode"), 'dark')
  if (mode === 'system') mode = matchMedia(t("(prefers-color-scheme: light)")).matches ? 'light' : 'dark'
  d.dataset.theme = v(t("ds.theme"), 'totoro')
  d.dataset.mode = mode
  if (v(t("ds.amoled"), '0') === '1') d.dataset.amoled = '1'
  d.style.colorScheme = mode
  // splash: off when disabled in settings, already played in this window session (reloads), or the OS asks for reduced motion
  var off = v(t("ds.splash"), '1') === '0' || matchMedia(t("(prefers-reduced-motion: reduce)")).matches
  try { if (sessionStorage.getItem('ds.splashDone')) off = true } catch (e) {}
  if (off) d.dataset.splash = 'off'
})()
