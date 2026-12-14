import { t } from '../i18n/index.js'
import { SUB_LANGS } from '../subs.js'
import { PROVIDERS, activeProvider, catalogueOn, fromTracker, openMetadataSheet } from '../metadata.js'
import { mountFab } from '../fab.js'
import { PLAYER_ACTIONS, bindings, defaultKeys, assign, unassign, isBindable, tokenOf, labelOf } from '../keys.js'
import { h, icon, S, api, go, saveSettings, switchEl, segmented, toast, clear } from '../core.js'
import { applyTheme, MODES } from '../theme.js'
import { THEMES } from '../theme-data.js'
import { setStartupAnimation } from '../splash.js'
import { CAROUSELS } from './home.js'
import { mangaPrefs, novelPrefs, setGlobalManga, setGlobalNovel, NOVEL_THEMES } from '../reader-settings.js'
import { syncPane } from '../sync-ui.js'
import { groupPreset, setGroupPreset, clearAllGroupPrefs, skipDuplicates, setSkipDuplicates } from '../prefs.js'

const WIN = window.deepsync.platform === 'win32'
const PANES = [
  ['appearance', 'Appearance', 'Theme, color mode, banner style', 'gear'], ...(WIN ? [['windows', 'Windows', 'Mica, tray, taskbar, startup, updates', 'gear']] : []), ['home', 'Home layout', 'Choose which rows appear', 'grid'], ['trackers', 'Trackers', 'AniList and other services', 'sync'],
  ['chapters', 'Chapters', 'Official / unofficial scanlations', 'list'], ['reader', 'Readers', 'Manga and novel reader defaults', 'book'], ['library', 'Library', 'Anime, manga and novel folders', 'folder'], ['player', 'Player', 'Built-in player or mpv', 'play'], ['content', 'Content & privacy', 'Adult filter, incognito, demo mode', 'eyeoff'],
  ['sync', 'Cloud sync', 'GitHub, Dropbox, OneDrive, WebDAV', 'sync'], ['data', 'Data & backup', 'Export, import, cache', 'download'], ['about', 'About', 'Version, licence, credits', 'info'],
]
const row = (title, desc, control) => h('div', { class: 's-row' }, h('div', null, h('b', null, title), desc && h('div', { class: 'd' }, desc)), control)
const sel = (value, opts, onChange) => {
  const el = h('select', { class: 'input', style: { width: 'auto', minWidth: 150 } }, opts.map(([v, l]) => h('option', { value: v, selected: v === value }, t(l))))
  el.onchange = () => onChange(el.value)
  return el
}

// Settings → Player → Keyboard shortcuts. Each action shows its keys as chips (× removes one); "Add key" waits for the next key press.
// The same table drives the full-screen player and the player on the episode page.
function shortcutsEditor() {
  const box = h('div', { class: 'ks' })
  let capturing = null, stop = null
  const save = async (map) => { await saveSettings({ player: { keys: map } }); draw() }
  const listen = (id) => {
    stop?.(); capturing = id; draw()
    const onKey = async (e) => {
      if (!box.isConnected) return stop()
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return // wait for the real key
      e.preventDefault(); e.stopImmediatePropagation()
      const key = tokenOf(e)
      stop()
      if (key === 'escape') return draw()
      if (e.ctrlKey || e.metaKey || e.altKey) return (toast(t("Shortcuts can’t use Ctrl, Alt or ⌘"), true), draw())
      if (!isBindable(key)) return (toast(/^[0-9]$/.test(key) ? 'Number keys are reserved for jumping to 0-90 % of the video' : 'That key can’t be used', true), draw())
      const { map, stolen } = assign(S.settings.player.keys, id, key)
      if (stolen) toast(`${labelOf(key)} moved here from “${PLAYER_ACTIONS.find((a) => a[0] === stolen)[1]}”`)
      save(map)
    }
    document.addEventListener('keydown', onKey, true)
    stop = () => (document.removeEventListener('keydown', onKey, true), (capturing = null), (stop = null))
  }
  function draw() {
    const map = bindings(S.settings.player.keys)
    const custom = PLAYER_ACTIONS.some(([id, , d]) => map[id].join('|') !== d.join('|'))
    box.replaceChildren(
      ...PLAYER_ACTIONS.map(([id, name]) => h('div', { class: 's-row ks-row' }, h('b', null, name),
        h('div', { class: 'ks-keys' },
          ...map[id].map((key) => h('span', { class: 'ks-chip' }, h('kbd', null, labelOf(key)), h('button', { class: 'ks-x', title: t("Remove this key"), 'aria-label': t("Remove ") + labelOf(key), onclick: () => save(unassign(S.settings.player.keys, id, key)) }, '×'))),
          !map[id].length && h('span', { class: 'd' }, t("No key")),
          h('button', { class: 'btn sm' + (capturing === id ? ' primary' : ''), onclick: () => (capturing === id ? (stop?.(), draw()) : listen(id)) }, capturing === id ? t("Press a key… (Esc cancels)") : t("+ Add key"))))),
      h('div', { style: { display: 'flex', gap: 12, alignItems: 'center', margin: '4px 0 6px' } },
        h('button', { class: 'btn', disabled: !custom, onclick: () => { stop?.(); save(defaultKeys()) } }, t("Reset to defaults")),
        h('span', { class: 'note' }, t("Number keys 0-9 (jump to 0-90 %) and Esc stay fixed. A key does one thing, so adding one that’s taken moves it."))))
  }
  draw()
  return box
}

// Version comes from the main process (Windows); a dev run in the browser just shows the licence.
const aboutNote = () => {
  const n = h('div', { class: 'note' }, t("GPL-3.0 · Windows"))
  Promise.resolve(window.deepsync.win.info?.()).then((i) => i && i.version && (n.textContent = `${t("Version")} ${i.version} ${t("· GPL-3.0 · Windows")}`)).catch(() => {})
  return n
}

const panes = {
  appearance() {
    const setTheme = async (patch) => { await saveSettings(patch); applyTheme(S.settings) }
    const tgrid = h('div', { class: 'theme-grid' })
    const drawThemes = () => {
      const dk = document.documentElement.dataset.mode === 'dark'
      tgrid.replaceChildren(...THEMES.map(([id, name, pd, pl, cd, cl]) => h('button', { class: 'tcard' + ((S.settings.theme || 'sky') === id ? ' on' : ''), title: name, onclick: async () => { await setTheme({ theme: id }); drawThemes() } },
        h('span', { class: 'tpv', style: { background: dk ? cd : cl } }, h('i', { style: { background: dk ? pd : pl } }), h('em', { style: { background: dk ? pd : pl } })), h('b', null, name))))
    }
    drawThemes()
    const styles = [['spotlight', 'Spotlight', 'Full-width banner', 'pv-sp'], ['card', 'Card', 'Contained card with poster', 'pv-card'], ['panels', 'Panels', 'Tilted panel collage', 'pv-pan']]
    const grid = h('div', { class: 'style-cards' }, styles.map(([k, n, d, cls]) => h('div', { class: 'style-card' + (S.settings.bannerStyle === k ? ' on' : ''), onclick: async () => { await saveSettings({ bannerStyle: k }); grid.querySelectorAll('.style-card').forEach((c, i) => c.classList.toggle('on', styles[i][0] === k)) } },
      h('div', { class: 'pv ' + (k === 'panels' ? '' : cls) }, k === 'card' ? [h('i'), h('em')] : k === 'panels' ? h('div', { class: 'pv-pan' }, [h('i'), h('i'), h('i'), h('i')]) : null), h('b', null, t(n)), h('span', null, t(d)))))
    return [
      row(t("Color mode"), t("Dark, light, or follow Windows"), segmented(MODES, S.settings.colorMode || 'system', async (v) => { await setTheme({ colorMode: v }); drawThemes() })),
      row(t("AMOLED black"), t("Pure black background in dark mode"), switchEl(!!S.settings.amoled, (v) => setTheme({ amoled: v }))),
      row(t("Startup animation"), t("Play the Yomi splash screen when the app opens"), switchEl(S.settings.startupAnimation !== false, async (v) => { await saveSettings({ startupAnimation: v }); setStartupAnimation(v) })),
      h('div', { class: 'h3' }, t("Theme")), h('p', { class: 'note', style: { marginBottom: 10 } }, t("The same color themes as the Android app.")), tgrid,
      h('div', { class: 'h3' }, t("Home banner style")), grid,
      row(t("Auto-rotate banner"), t("Advance to the next title every 8 seconds"), switchEl(S.settings.autoRotate, (v) => saveSettings({ autoRotate: v }))),
      row(t("Metadata source"), `${t("Which tracker drives Home, search and titles opened from a source. Now:")} ${catalogueOn() ? 'Source catalogue' : PROVIDERS[activeProvider()].name}, covers and info from ${fromTracker() ? 'the tracker' : 'the source'}${t(". Same as the floating preferences button.")}`, h('button', { class: 'btn', onclick: () => openMetadataSheet() }, icon('sliders', 18), t("Configure"))),
      row(t("Floating buttons"), t("The preferences and mode buttons in the corner of every page. Tap the mode button to continue, drag it to switch mode, hold it for the last title’s details. Needs a restart of the page."), switchEl(S.settings.floatingButtons !== false, async (v) => { await saveSettings({ floatingButtons: v }); mountFab() })),
      row(t("Title language"), t("How titles are displayed everywhere"), sel(S.settings.titleLanguage, [['chinese', 'Chinese'], ['romaji', 'Romaji'], ['english', 'English'], ['native', 'Native']], (v) => saveSettings({ titleLanguage: v }))),
      !WIN && row(t("Custom title bar"), t("Draw window buttons inside the app. Leave off to use your window manager’s title bar (Hyprland, KDE, GNOME…). Needs a restart."), switchEl(S.settings.customTitlebar, (v) => { saveSettings({ customTitlebar: v }); toast(t("Restart Yomi to apply")) })),
    ].filter(Boolean)
  },
  // Windows-only: every switch saves to settings.windows and asks the main process to apply it straight away.
  windows() {
    const W = () => S.settings.windows || {}
    const apply = async (patch) => { await saveSettings({ windows: patch }); return window.deepsync.win.apply().catch(() => null) }
    const status = h('p', { class: 'note', style: { marginBottom: 14 } }, t("Checking your Windows version…"))
    window.deepsync.win.info().then((i) => {
      status.textContent = !i ? '' : i.material === 'none'
        ? `${t("Windows build")} ${i.build}: ${i.win11 ? 'transparency is off in Windows personalisation, or a high-contrast theme is on, so the window is solid.' : 'Mica and Acrylic need Windows 11 22H2 or newer, so the window is solid.'}`
        : `${t("Windows build")} ${i.build}: drawing the ${i.material} backdrop.`
    }).catch(() => {})
    const upd = h('button', { class: 'btn', onclick: async (e) => {
      e.currentTarget.disabled = true
      const r = await window.deepsync.win.checkUpdates().catch((x) => ({ error: x.message }))
      e.currentTarget.disabled = false
      toast(!r || r.enabled === false ? 'Updates are not configured in this build' : r.error ? 'Update check failed: ' + r.error : 'You are up to date (or an update is downloading)', !!r?.error)
    } }, icon('sync', 18), t("Check now"))
    return [status,
      row(t("Window material"), t("Mica and Acrylic let your wallpaper tint the window. They need Windows 11 22H2+ and fall back to solid on Windows 10."), sel(W().material || 'auto', [['auto', 'Automatic'], ['mica', 'Mica'], ['acrylic', 'Acrylic'], ['tabbed', 'Mica Alt'], ['none', 'Solid']], async (v) => { await apply({ material: v }) })),
      row(t("Use Windows accent colour"), t("Highlights and progress bars follow your Windows accent colour instead of the colours of the chosen theme."), switchEl(!!W().systemAccent, (v) => apply({ systemAccent: v }))),
      row(t("Close button hides to tray"), t("Yomi keeps running in the notification area (right-click the tray icon to quit)."), switchEl(!!W().closeToTray, (v) => apply({ closeToTray: v }))),
      row(t("Minimise sends to tray"), t("Minimising hides the window from the taskbar until you click the tray icon."), switchEl(!!W().minimizeToTray, (v) => apply({ minimizeToTray: v }))),
      row(t("Start with Windows"), t("Opens Yomi when you sign in (hidden in the tray when the close button hides to tray)."), switchEl(!!W().startWithWindows, (v) => apply({ startWithWindows: v }))),
      row(t("Toast notifications"), t("Library scans and Java runtime setup notify you when Yomi is in the background. Windows Focus Assist and quiet hours apply."), switchEl(W().notifications !== false, (v) => apply({ notifications: v }))),
      row(t("Taskbar progress"), t("Shows scan and download progress on the Yomi taskbar button."), switchEl(W().taskbarProgress !== false, (v) => apply({ taskbarProgress: v }))),
      row(t("Automatic updates"), t("Checks for a new version in the background and installs it quietly when you close Yomi."), h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } }, upd, switchEl(W().checkUpdates !== false, (v) => apply({ checkUpdates: v })))),
    ]
  },
  home() {
    const hidden = new Set(S.settings.hiddenCarousels)
    return [h('p', { class: 'note', style: { marginBottom: 14 } }, t("Switch Home rows on or off. Changes apply the next time you open Home.")),
      ...CAROUSELS.map(([k, n, d]) => row(t(n), t(d), switchEl(!hidden.has(k), async (v) => { v ? hidden.delete(k) : hidden.add(k); await saveSettings({ hiddenCarousels: [...hidden] }) })))]
  },
  trackers() {
    const anilist = S.settings.trackers.anilist
    const box = h('div')
    const draw = () => {
      box.replaceChildren()
      if (S.user) {
        box.append(row(S.user.name, t("Connected to AniList. Progress is synced when you finish an episode or chapter."), h('button', { class: 'btn danger', onclick: async () => { await api('anilist:logout'); S.user = null; window.dispatchEvent(new Event('ds:user')); draw() } }, t("Sign out"))))
        return
      }
      const cid = h('input', { class: 'input', placeholder: t("AniList client ID"), value: anilist.clientId || '', onchange: () => api('anilist:login', { clientId: cid.value.trim() }) })
      const tok = h('input', { class: 'input', placeholder: t("Paste access token"), type: 'password' })
      box.append(h('div', { class: 'card' },
        h('p', { class: 'note' }, t("1. Create a client at "), h('a', { href: '#', onclick: (e) => (e.preventDefault(), window.open('https://anilist.co/settings/developer')) }, t("anilist.co/settings/developer")), t(" with the redirect URL "), h('code', null, 'https://anilist.co/api/v2/oauth/pin'), '.', h('br'), t("2. Enter its client ID, open the login page and approve access."), h('br'), t("3. Paste the token AniList shows you here.")),
        h('div', { style: { display: 'grid', gap: 10, marginTop: 14 } }, cid,
          h('div', null, h('button', { class: 'btn', onclick: () => cid.value.trim() ? window.open(`https://anilist.co/api/v2/oauth/authorize?client_id=${encodeURIComponent(cid.value.trim())}&response_type=token`) : toast(t("Enter your client ID first"), true) }, icon('external', 16), t("Open AniList login"))),
          tok, h('div', null, h('button', { class: 'btn primary', onclick: async () => {
            try { const r = await api('anilist:login', { token: tok.value, clientId: cid.value.trim() }); S.user = { ...r.user }; window.dispatchEvent(new Event('ds:user')); toast('Connected as ' + r.user.name); draw() } catch (e) { toast(e.message, true) }
          } }, t("Connect"))))))
    }
    draw()

    // Bangumi：中文元数据源。OAuth 必须走浏览器（官方没有 password grant，网页登录有验证码），
    // 所以流程是：填 App ID / App Secret → 点连接 → 浏览器里点「授权」→ 本地回调自动收 token。
    const bgmBox = h('div')
    const drawBgm = () => {
      bgmBox.replaceChildren()
      const b = S.settings.trackers.bangumi || {}
      const bu = S.bgmUser || b.user
      if (bu) {
        bgmBox.append(row(bu.name, t("Connected to Bangumi. Your collection box is readable and can be written to."), h('button', { class: 'btn danger', onclick: async () => { await api('bgm:logout'); S.bgmUser = null; window.dispatchEvent(new Event('ds:user')); drawBgm() } }, t("Sign out"))))
        return
      }
      const cid = h('input', { class: 'input', placeholder: t("Bangumi App ID"), value: b.clientId || '' })
      const sec = h('input', { class: 'input', placeholder: t("Bangumi App Secret"), type: 'password' })
      bgmBox.append(h('div', { class: 'card' },
        h('p', { class: 'note' }, t("1. Create an app at "), h('a', { href: '#', onclick: (e) => (e.preventDefault(), window.open('https://bgm.tv/dev/app/create')) }, t("bgm.tv/dev/app/create")), t(" with the callback URL "), h('code', null, 'http://127.0.0.1:0/callback'), t(". Enter the App ID and App Secret it shows."), h('br'), t("2. Click Connect — a browser window opens. Approve the request; the app picks the token up automatically.")),
        h('div', { style: { display: 'grid', gap: 10, marginTop: 14 } }, cid, sec,
          h('div', null, h('button', { class: 'btn primary', onclick: async () => {
            try {
              const r = await api('bgm:login', { clientId: cid.value.trim(), clientSecret: sec.value.trim() })
              S.bgmUser = r.user || null
              window.dispatchEvent(new Event('ds:user')); toast('Connected as ' + (r.user?.name || 'Bangumi')); drawBgm()
            } catch (e) { toast(e.message, true) }
          } }, icon('external', 16), t("Connect with Bangumi"))))))
    }
    drawBgm()

    return [h('h3', { class: 'h3', style: { marginTop: 0 } }, t("AniList")), box,
      h('h3', { class: 'h3' }, t("Bangumi")), bgmBox,
      h('h3', { class: 'h3' }, t("Other services")),
      ...['MyAnimeList', 'MangaBaka'].map((n) => row(n, t("Available in the Android app. Not implemented in the desktop version yet."), h('span', { class: 'chip' }, t("Soon"))))]
  },
  reader() {
    const m = mangaPrefs(''), n = novelPrefs('')
    const rng = (v, min, max, step, fmt, on) => { const out = h('em', { style: { minWidth: 56, textAlign: 'right' } }, fmt(v)); const r = h('input', { type: 'range', min, max, step, value: v, style: { width: 200 }, oninput: () => { out.textContent = fmt(+r.value); on(+r.value) } }); return h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } }, r, out) }
    const gm = (k, label, desc, ctl) => row(label, desc, ctl)
    const M = (patch) => setGlobalManga(patch), N = (patch) => setGlobalNovel(patch)
    return [
      h('div', { class: 'h3' }, t("Manga reader")),
      h('p', { class: 'note' }, t("Defaults for titles you open for the first time. Each title then remembers its own choices; use the button at the bottom to make every title follow these again.")),
      gm('autoMode', t("Detect webtoon or manga"), t("On the first open of a title, checks its pages and uses Webtoon for long strips (when the default below is not Webtoon)"), switchEl(m.autoMode !== false, (v) => M({ autoMode: v }))),
      gm('mode', t("Default reading mode"), null, sel(m.mode, [['webtoon', 'Webtoon'], ['ltr', 'Standard'], ['rtl', 'Right to left'], ['vertical', 'Vertical']], (v) => M({ mode: v }))),
      gm('width', t("Webtoon width"), null, rng(m.width, 360, 1400, 20, (v) => v + ' px', (v) => M({ width: v }))),
      gm('gap', t("Gap between pages"), null, rng(m.gap, 0, 48, 2, (v) => v + ' px', (v) => M({ gap: v }))),
      gm('fit', t("Fit (paged modes)"), null, sel(m.fit, [['screen', 'Screen'], ['width', 'Width'], ['height', 'Height']], (v) => M({ fit: v }))),
      gm('bg', t("Background"), null, sel(m.bg, [['#0b0b0d', 'Black'], ['#1c1c22', 'Dark'], ['#ffffff', 'White']], (v) => M({ bg: v }))),
      gm('double', t("Double pages"), t("Two pages side by side in Standard and Right to left"), switchEl(m.double, (v) => M({ double: v }))),
      gm('dpOrder', t("Double page order"), t("Manga is read right to left, so the right page comes first. Arrow keys and tap zones stay left = back, right = forward."), sel(m.dpOrder, [['rtl', 'Right to left (manga)'], ['ltr', 'Left to right']], (v) => M({ dpOrder: v }))),
      gm('cover', t("Cover on its own"), t("With double pages, show the first page alone"), switchEl(m.coverAlone, (v) => M({ coverAlone: v }))),
      gm('anim', t("Page transition"), t("Paged modes"), sel(m.anim, [['none', 'None'], ['fade', 'Fade'], ['slide', 'Slide']], (v) => M({ anim: v }))),
      gm('auto', t("Next chapter automatically"), t("Webtoon: keep scrolling at the end to continue"), switchEl(m.autoNext, (v) => M({ autoNext: v }))),
      gm('awake', t("Keep screen awake"), null, switchEl(m.awake, (v) => M({ awake: v }))),
      gm('eye', t("Eye-care reminder"), t("A gentle nudge to rest your eyes"), sel(String(m.eye), [['0', 'Off'], ['20', 'Every 20 min'], ['45', 'Every 45 min'], ['60', 'Every 60 min']], (v) => M({ eye: Number(v) }))),
      gm('counter', t("Page counter"), null, switchEl(m.counter, (v) => M({ counter: v }))),
      gm('tap', t("Invert tap zones"), t("Left edge goes forward in paged modes"), switchEl(m.tapInvert, (v) => M({ tapInvert: v }))),
      gm('speed', t("Auto scroll speed"), null, rng(m.autoSpeed, 1, 10, 1, (v) => v, (v) => M({ autoSpeed: v }))),
      h('div', { class: 'h3' }, t("Novel reader")),
      gm('theme', t("Theme"), null, sel(n.theme, Object.entries(NOVEL_THEMES).map(([k, t]) => [k, t[2] || k]), (v) => N({ theme: v }))),
      gm('font', t("Font"), null, sel(n.font, [['serif', 'Serif'], ['sans', 'Sans'], ['mono', 'Mono']], (v) => N({ font: v }))),
      gm('size', t("Font size"), null, rng(n.size, 14, 34, 1, (v) => v + ' px', (v) => N({ size: v }))),
      gm('lh', t("Line spacing"), null, rng(n.lh, 1.2, 2.6, 0.05, (v) => v.toFixed(2), (v) => N({ lh: v }))),
      gm('para', t("Paragraph spacing"), null, rng(n.para, 0, 2.2, 0.1, (v) => v.toFixed(1) + ' em', (v) => N({ para: v }))),
      gm('nw', t("Text width"), t("The text column stays centred"), rng(n.width, 400, 1400, 20, (v) => v + ' px', (v) => N({ width: v }))),
      gm('nz', t("Zoom"), t("Ctrl + wheel, + / − in the reader"), rng(n.zoom, 60, 220, 5, (v) => v + '%', (v) => N({ zoom: v }))),
      gm('al', t("Alignment"), null, sel(n.align, [['left', 'Left'], ['justify', 'Justify'], ['center', 'Center']], (v) => N({ align: v }))),
      gm('bio', t("Bionic reading"), t("Bolds the start of each word"), switchEl(n.bionic, (v) => N({ bionic: v }))),
      row(t("Make every title follow these"), t("Clears the choices each manga and novel remembered for itself"), h('button', { class: 'btn', onclick: () => { try { Object.keys(localStorage).filter((k) => /^ds\.(reader|novel):/.test(k)).forEach((k) => localStorage.removeItem(k)); toast(t("Titles now follow your defaults")) } catch {} } }, t("Apply to all"))),
    ]
  },
  chapters() {
    return [row(t("Preferred scanlation"), t("Sources like MangaFire list the same chapters under several groups (official and unofficial). Each chapter is taken from the preferred group and falls back to the next group for chapters it does not have. “Most chapters” picks whichever group has the longest list. Applies when you open a series."),
      sel(groupPreset(), [['most', 'Group with the most chapters'], ['unofficial', 'Unofficial first'], ['official', 'Official first']], (v) => { setGroupPreset(v); toast(t("Saved. Reopen the series to apply")) })),
    row(t("Skip duplicate chapters"), t("List, count and read each chapter once even when several groups have it. Also in the reader’s Extra tab."), switchEl(skipDuplicates(), (v) => { setSkipDuplicates(v); toast(t("Saved. Reopen the series to apply")) })),
    row(t("Per-series choices"), t("Groups you switch off and the Duplicates toggle are remembered for each series. Clear them to fall back to the preset everywhere."), h('button', { class: 'btn', onclick: () => { clearAllGroupPrefs(); toast(t("Per-series choices cleared")) } }, t("Clear")))]
  },
  library() {
    const out = h('div')
    const result = h('div', { class: 'note', style: { marginTop: 10 } })
    const draw = () => {
      out.replaceChildren(...[['anime', t("Anime"), t("Video files (.mkv .mp4 .webm …) grouped by series")], ['manga', t("Manga"), t(".cbz/.zip files or folders of images")], ['novel', t("Novels"), t(".epub files")]].map(([k, n, d]) => {
        const input = h('input', { class: 'input', placeholder: '/path/to/' + k })
        const add = async (p) => { p = (p || '').trim(); if (!p) return; const cur = S.settings.libraryPaths[k]; if (!cur.includes(p)) await saveSettings({ libraryPaths: { [k]: [...cur, p] } }); draw() }
        return h('div', { style: { marginBottom: 22 } }, h('div', { class: 'h3', style: { margin: '0 0 4px' } }, n), h('div', { class: 'note' }, d),
          h('div', { class: 'path-list' }, S.settings.libraryPaths[k].map((p) => h('div', { class: 'path-item' }, p, h('button', { class: 'ibtn', style: { width: 30, height: 30 }, onclick: async () => { await saveSettings({ libraryPaths: { [k]: S.settings.libraryPaths[k].filter((x) => x !== p) } }); draw() } }, icon('x', 16))))),
          h('div', { style: { display: 'flex', gap: 8 } }, input, h('button', { class: 'btn', onclick: async () => { const p = await api('dialog:folder'); p ? add(p) : toast(t("No folder dialog here. Type the path instead.")) } }, t("Browse")), h('button', { class: 'btn primary', onclick: () => add(input.value) }, t("Add"))))
      }))
    }
    draw()
    return [out, h('button', { class: 'btn primary', onclick: async (e) => { e.currentTarget.disabled = true; result.textContent = 'Scanning…'; const l = await api('library:scan'); e.currentTarget.disabled = false; result.textContent = `${t("Found")} ${l.anime.length} anime, ${l.manga.length} manga and ${l.novel.length} novels.` } }, icon('sync', 18), t("Scan now")), result]
  },
  player() {
    return [row(t("Playback"), t("Built-in uses Chromium (H.264/VP9/AV1, AAC/Opus). mpv plays everything but doesn’t report progress back automatically."), sel(S.settings.player.mode, [['builtin', 'Built-in player'], ['mpv', 'Always use mpv']], (v) => saveSettings({ player: { mode: v } }))),
      row(t("Auto-pick stream"), t("Choose the stream for you using the quality and audio below, instead of asking"), switchEl(S.settings.player.autoPick !== false, (v) => saveSettings({ player: { autoPick: v } }))),
      row(t("Preferred quality"), t("The player picks the closest stream at or below this. Auto takes the best, or the last quality you chose."), sel(String(S.settings.player.quality || 'auto'), [['auto', 'Auto'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p']], (v) => saveSettings({ player: { quality: v } }))),
      row(t("Sub or Dub"), t("Sub: original audio, with subtitles switched on automatically. Dub: English audio, subtitles left off. Used when the source offers both."), sel(S.settings.player.audio || 'sub', [['sub', 'Sub (subtitles on)'], ['dub', 'Dub (subtitles off)']], (v) => saveSettings({ player: { audio: v } }))),
      row(t("Subtitle language"), t("The language picked automatically when Sub is selected. Signs & Songs tracks are only used if there is nothing better. You can still change it in the player; that choice sticks for the next episodes."), sel(S.settings.player.subLang || 'en', [...SUB_LANGS, ['off', 'No subtitles']], (v) => saveSettings({ player: { subLang: v } }))),
      row(t("Play next automatically"), t("Start the next episode when one ends"), switchEl(S.settings.player.autoNext !== false, (v) => saveSettings({ player: { autoNext: v } }))),
      row(t("Volume keys and scroll"), t("System changes the real system volume, so it can go louder than the player alone. Player only changes the video’s own level, which is scaled by the system volume. The volume slider always changes the player’s level."), sel(S.settings.player.volumeScope || 'system', [['system', 'System volume'], ['player', 'Player only']], (v) => saveSettings({ player: { volumeScope: v } }))),
      row(t("Skip button length"), t("Seconds the Skip button jumps ahead (intro or recap)"), sel(String(S.settings.player.skipSeconds || 85), [['30', '30 s'], ['60', '60 s'], ['85', '85 s'], ['90', '90 s'], ['120', '120 s']], (v) => saveSettings({ player: { skipSeconds: Number(v) } }))),
      h('div', { class: 'h3' }, t("Keyboard shortcuts")), shortcutsEditor(),
      row(t("mpv command"), t("Name or full path of the mpv executable"), h('input', { class: 'input', style: { width: 220 }, value: S.settings.player.mpvPath, onchange: (e) => saveSettings({ player: { mpvPath: e.target.value.trim() || 'mpv' } }) })),
      WIN ? h('p', { class: 'note' }, t("Install mpv from "), h('a', { href: '#', onclick: (e) => (e.preventDefault(), window.open('https://mpv.io/installation/')) }, t("mpv.io")), ' or with ', h('code', null, 'choco install mpv'), ' / ', h('code', null, 'scoop install mpv'), t(". Yomi also looks in the usual install folders.")) : h('p', { class: 'note' }, t("Install mpv on Arch with "), h('code', null, t("sudo pacman -S mpv")), t(", on Debian/Ubuntu with "), h('code', null, 'sudo apt install mpv'), '.')]
  },
  content() {
    return [row(t("Hide adult content"), t("Filters adult titles from browse, search and schedule"), switchEl(S.settings.hideAdult, (v) => saveSettings({ hideAdult: v }))),
      row(t("Incognito mode"), t("Don’t save progress locally or sync it to trackers"), switchEl(S.settings.incognito, async (v) => { await saveSettings({ incognito: v }); window.dispatchEvent(new Event('ds:route')) })),
      row(t("Demo mode"), t("Use built-in sample data instead of AniList (handy for trying the app offline)"), switchEl(S.settings.demo, async (v) => { await saveSettings({ demo: v }); toast(v ? 'Demo mode on' : 'Demo mode off'); window.dispatchEvent(new Event('ds:boot')) }))]
  },
  sync() { return [syncPane()] },
  data() {
    const file = h('input', { type: 'file', accept: '.json', class: 'hidden', onchange: async (e) => { try { await api('backup:import', { data: JSON.parse(await e.target.files[0].text()) }); toast(t("Backup imported")); window.dispatchEvent(new Event('ds:boot')) } catch (er) { toast('Invalid backup file: ' + er.message, true) } } })
    const toB64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s) }
    const androidFile = h('input', { type: 'file', accept: '.zip', class: 'hidden', onchange: async (e) => { try { const f = e.target.files[0]; if (!f) return; const r = await api('backup:importAndroid', { b64: toB64(await f.arrayBuffer()) }); toast(`${t("Imported")} ${r.favourites} favourites, ${r.history} history entries` + (r.unmatched.length ? ` (${r.unmatched.length} skipped: not linked to AniList)` : '')); window.dispatchEvent(new Event('ds:boot')) } catch (er) { toast('Cannot read Android backup: ' + er.message, true) } e.target.value = '' } })
    return [row(t("Export backup"), t("Settings, progress, library links, favourites, history and stats as a JSON file. Tracker tokens are never included."), h('button', { class: 'btn', onclick: async () => {
      const blob = new Blob([JSON.stringify(await api('backup:export'), null, 2)], { type: 'application/json' })
      const a = h('a', { href: URL.createObjectURL(blob), download: 'yomi-backup.json' }); document.body.append(a); a.click(); a.remove()
    } }, icon('download', 18), t("Export"))),
    row(t("Import backup"), t("Merges a previously exported file"), h('button', { class: 'btn', onclick: () => file.click() }, t("Import"))), file,
    row(t("Import Android backup"), t("Reads a .bk.zip from the Android app, Kototoro or Usagi. Only titles tracked with AniList there can be brought over (favourites, categories, history)."), h('button', { class: 'btn', onclick: () => androidFile.click() }, t("Import"))), androidFile,
    cachePane(),
    row(t("Data folder"), t("Where settings and progress are stored"), h('button', { class: 'btn', onclick: () => api('app:openDataDir') }, icon('folder', 18), t("Open")))]
  },
  about() {
    const link = (href, text) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.open(href) } }, text)
    return [h('div', { class: 'card', style: { display: 'flex', gap: 18, alignItems: 'center' } }, h('img', { src: 'assets/icon.png', width: 72, height: 72, style: { borderRadius: 18 }, alt: '' }),
      h('div', null, h('h3', { style: { fontSize: 22 } }, 'Omnibus-W'), aboutNote())),
      h('p', { class: 'note', style: { marginTop: 18 } }, t("Yomi is the Windows companion to DeepSync (Yugen) for Android; the Android app is built on Kotatsu and DropSauce. The layout takes its design cues from Seanime. Metadata comes from AniList; chapter pages from MangaDex or your own files.")),
      // 项目地址：主页、源码、发布页
      h('div', { class: 'card', style: { marginTop: 14 } },
        h('div', { class: 'h3', style: { marginTop: 0 } }, t("Project links")),
        h('dl', { class: 'kv' },
          h('dt', null, t("Homepage")), h('dd', null, link('https://github.com/Ray9426/omnibus', 'github.com/Ray9426/omnibus')),
          h('dt', null, t("Source code")), h('dd', null, link('https://github.com/Ray9426/omnibus', t("github.com/Ray9426/omnibus/tree/main")),
          h('dt', null, t("Releases")), h('dd', null, link('https://github.com/Ray9426/omnibus/releases', 'github.com/Ray9426/omnibus/releases')),
          h('dt', null, t("Upstream project")), h('dd', null, link('https://github.com/Project-DeepSync/Yugen', 'github.com/Project-DeepSync/Yugen')),
          h('dt', null, t("Bangumi")), h('dd', null, link('https://bgm.tv', 'bgm.tv')),
          h('dt', null, t("AniList")), h('dd', null, link('https://anilist.co', 'anilist.co'))))),
      h('p', { class: 'note', style: { marginTop: 14 } }, t("Released under the GPL-3.0 licence. Built on the open source of Project-DeepSync/Yugen."))]
  },
}

// ---- 缓存管理：按项目分开管理 -------------------------------------------------
// 主进程把内容缓存分成 7 桶（首页 / 详情 / 搜索 / 日程 / 收藏 / 章节 / 图片），
// 每桶可以单独清，也可以全清。缓存让「第二次点进来」秒开。
const fmtSize = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`)
const fmtWhen = (ts) => (ts ? new Date(ts).toLocaleString() : '—')
function cachePane() {
  const box = h('div', { class: 'card' })
  const head = h('div', { class: 'h3', style: { marginTop: 0 } }, t("Cache management"))
  const list = h('div')
  const total = h('div', { class: 'note', style: { marginTop: 10 } })
  const draw = async () => {
    const st = await api('cache:stats').catch(() => null)
    if (!st) { list.replaceChildren(h('p', { class: 'note' }, t("Cache information is unavailable."))); return }
    list.replaceChildren(...st.buckets.map((b) => h('div', { class: 's-row' },
      h('div', null, h('b', null, b.label), h('div', { class: 'd' }, b.desc)),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
        h('span', { class: 'note' }, `${b.entries} ${t("items")} · ${fmtSize(b.bytes)}`),
        h('button', { class: 'btn sm', onclick: async (e) => { e.target.disabled = true; await api('cache:clearBucket', { bucket: b.id }); await draw(); toast(t("Cache cleared")) } }, t("Clear"))))))
    total.textContent = `${t("Total")}: ${st.total.entries} ${t("items")} · ${fmtSize(st.total.bytes)} · ${t("Last updated")}: ${fmtWhen(Math.max(...st.buckets.map((x) => x.newest || 0)))}`
  }
  box.append(head,
    h('p', { class: 'note' }, t("Cached content opens instantly; the app refreshes it in the background when you come back. Clear any category you no longer need.")),
    list, total,
    h('div', { style: { marginTop: 14 } }, h('button', { class: 'btn danger', onclick: async () => { await api('cache:clearBucket', {}); await api('cache:clear'); await draw(); toast(t("Cache cleared")) } }, icon('trash', 18), t("Clear all cached content"))))
  draw()
  return box
}

export async function settings({ params }) {
  const tab = params.tab || 'appearance'
  const menu = h('div', { class: 's-menu' }, PANES.map(([k, n, d, ic]) => h('div', { class: 's-item' + (k === tab ? ' on' : ''), 'data-k': k, onclick: () => go('/settings/' + k) }, h('div', { class: 'ib' }, icon(ic, 18)), h('div', null, t(n), h('small', null, t(d))))))
  const title = t(PANES.find((p) => p[0] === tab)?.[1] || 'Settings')
  return h('div', { class: 'settings' }, menu, h('div', { class: 's-pane' }, h('h2', null, title), ...(panes[tab] || panes.appearance)()))
}
