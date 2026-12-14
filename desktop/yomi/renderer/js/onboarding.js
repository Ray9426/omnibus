// First-run welcome flow: welcome → look → what you use → restore (cloud sync / Android backup) → done. Everything can be skipped.
import { t } from './i18n/index.js'
import { h, icon, S, api, saveSettings, toast, overlay, setMode } from './core.js'
import { applyTheme } from './theme.js'
import { THEMES } from './theme-data.js'
import { providerList } from './sync-ui.js'

const toB64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s) }

export function showOnboarding() {
  let step = 0, close
  const finish = async () => { await saveSettings({ onboarded: true }); close?.(); window.dispatchEvent(new Event('ds:refresh')) }
  const card = h('div', { class: 'sheet', style: { width: 'min(620px, 94vw)', maxHeight: '90vh', borderRadius: 28, padding: 0, overflow: 'hidden' } })
  const scrim = h('div', { class: 'scrim center', style: { zIndex: 400 } }, card)
  scrim.dataset.noEsc = '1'
  const dots = () => h('div', { style: { display: 'flex', gap: 6, justifyContent: 'center', padding: '14px 0 4px' } }, STEPS.map((_, i) => h('i', { style: { width: i === step ? 22 : 8, height: 8, borderRadius: 8, background: i === step ? 'rgb(var(--accent))' : 'var(--line)', transition: 'width .2s' } })))
  const nav = (next = true, nextLabel = t("Continue")) => h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 10, padding: '14px 24px 22px', flex: '0 0 auto' } },
    step === 0 ? h('button', { class: 'btn ghost', onclick: finish }, t("Skip setup")) : h('button', { class: 'btn ghost', onclick: () => (step--, draw()) }, t("Back")),
    next && h('button', { class: 'btn primary', onclick: () => (step === STEPS.length - 1 ? finish() : (step++, draw())) }, nextLabel))
  // min-height:0 + flex:1 缺一不可：flex 子项默认 min-height:auto 拒绝收缩，
  // 内容块撑到 max-height 后把底部导航条顶出 .sheet 的 overflow:hidden，Continue 整条被裁掉（用户看不见也点不到）。
  const page = (title, sub, ...body) => h('div', { style: { padding: '28px 28px 0', overflow: 'auto', flex: '1 1 auto', minHeight: 0, maxHeight: '64vh' } }, h('h2', { style: { fontSize: 26, marginBottom: 6 } }, title), sub && h('p', { class: 'note', style: { marginBottom: 16 } }, sub), ...body)

  const STEPS = [
    () => [page(t("Welcome to") + ' ' + (document.title.split(' ')[0] || 'the app'), t("Anime, manga and light novels in one place, with tracker and cloud sync. A minute of setup, and you can skip any part of it."),
      h('div', { style: { display: 'flex', justifyContent: 'center', padding: '10px 0 6px' } }, h('img', { src: 'assets/icon.png', width: 96, height: 96, style: { borderRadius: 24 }, alt: '' }))), nav(true, t("Get started"))],
    () => {
      const grid = h('div', { class: 'theme-grid' })
      const drawThemes = () => { const dk = document.documentElement.dataset.mode === 'dark'; grid.replaceChildren(...THEMES.map(([id, name, pd, pl, cd, cl]) => h('button', { class: 'tcard' + (S.settings.theme === id ? ' on' : ''), title: name, onclick: async () => { await saveSettings({ theme: id }); applyTheme(S.settings); drawThemes() } }, h('span', { class: 'tpv', style: { background: dk ? cd : cl } }, h('i', { style: { background: dk ? pd : pl } }), h('em', { style: { background: dk ? pd : pl } })), h('b', null, name)))) }
      drawThemes()
      const modes = h('div', { style: { display: 'flex', gap: 8, margin: '4px 0 18px' } }, ['dark', 'light', 'system'].map((m) => h('button', { class: 'btn' + ((S.settings.colorMode || 'dark') === m ? ' primary' : ''), onclick: async () => { await saveSettings({ colorMode: m }); applyTheme(S.settings); draw() } }, t(m === 'dark' ? "Dark" : m === 'light' ? "Light" : "System"))))
      return [page(t("Pick a look"), t("The same colour themes as the Android app. You can change this any time in Settings → Appearance."), modes, grid), nav()]
    },
    () => {
      const pick = (m, label, ic) => h('button', { class: 'btn' + (S.mode === m ? ' primary' : ''), style: { height: 64, flex: 1, flexDirection: 'column', gap: 4 }, onclick: async () => { await setMode(m); draw() } }, icon(ic, 22), label)
      return [page(t("What do you read and watch?"), t("Sets the mode Home opens in. Anime, manga and novels each have their own mode; switch any time with the round button in the corner."),
        h('div', { style: { display: 'flex', gap: 10 } }, pick('anime', t("Anime"), 'play'), pick('manga', t("Manga"), 'book'), pick('novel', t("Novels"), 'list'))), nav()]
    },
    () => {
      const file = h('input', { type: 'file', accept: '.zip', class: 'hidden', onchange: async (e) => { try { const f = e.target.files[0]; if (!f) return; const r = await api('backup:importAndroid', { b64: toB64(await f.arrayBuffer()) }); toast(`${t("Imported")} ${r.favourites ?? 0} favourites, ${r.history ?? 0} history entries` + (r.unmatched?.length ? ` (${r.unmatched.length} skipped: not linked to AniList)` : '')); window.dispatchEvent(new Event('ds:refresh')) } catch (err) { toast(err.message, true) } e.target.value = '' } })
      const json = h('input', { type: 'file', accept: '.json', class: 'hidden', onchange: async (e) => { try { await api('backup:import', { data: JSON.parse(await e.target.files[0].text()) }); toast(t("Backup imported")); window.dispatchEvent(new Event('ds:refresh')) } catch (err) { toast(err.message, true) } e.target.value = '' } })
      return [page(t("Bring your library with you"), t("Restore from another computer through cloud sync, or from a backup file. Skip it if this is a fresh start."),
        h('div', { class: 'h3', style: { marginTop: 0 } }, t("Cloud storage sync")),
        providerList({ onConnected: () => { toast(t("Syncing your library…")); setTimeout(() => window.dispatchEvent(new Event('ds:refresh')), 2500) } }),
        h('div', { class: 'h3' }, t("Local archive restore")),
        h('div', { class: 's-row' }, h('div', null, h('b', null, t("Android backup")), h('div', { class: 'd' }, t("A .bk.zip from Yugen, Kototoro or Usagi. Titles tracked with AniList come across."))), h('button', { class: 'btn', onclick: () => file.click() }, t("Choose file"))),
        h('div', { class: 's-row' }, h('div', null, h('b', null, t("Shinkai / Yomi backup")), h('div', { class: 'd' }, t("A .json exported from Data & backup."))), h('button', { class: 'btn', onclick: () => json.click() }, t("Choose file"))), file, json), nav(true, t("Continue"))]
    },
    () => [page(t("You’re set"), t("Add anime and manga sources under Extensions, and sign in to AniList under Settings → Trackers to keep progress in step. Cloud sync lives in Settings → Cloud sync.")), nav(true, t("Open the app"))],
  ]
  function draw() { card.replaceChildren(dots(), ...STEPS[step]()) }
  draw()
  close = overlay(scrim)
  return close
}
