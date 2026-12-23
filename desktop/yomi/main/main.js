'use strict'
const { app, BrowserWindow, ipcMain, protocol, dialog, shell, Menu, safeStorage, screen } = require('electron')
const path = require('path')
const fs = require('fs')
const { Readable } = require('stream')
const { Store } = require('./store')
const { createApi } = require('./api')
const { createNetFetch } = require('./net')
const { fileResponse, zipResponse, proxyResponse, proxyUrlFor, streamResponse, streamUrlFor, mime, b64, unb64 } = require('./serve')

const isWin = process.platform === 'win32'
const winLayer = isWin ? require('./win/integration') : null
let winx = null // Windows integration (tray, jump list, Mica, toasts...), created once the app is ready

// 重制版：应用名 Omnibus-W，数据目录独立（%APPDATA%\Omnibus-W），不迁移旧 Yomi / DeepSync 的数据，全部从头开始。
app.setName('Omnibus-W')
// 便携模式（zip 便携版 exe 同级带 .portable）：数据放 exe 旁边 Omnibus-W-Data\，整个文件夹可随意搬走/删除。
// 显式 --user-data-dir 优先；安装版没有 .portable，数据照常进 %APPDATA%\Omnibus-W。
if (!process.argv.some((a) => a.startsWith('--user-data-dir'))) {
  const exeDir = path.dirname(app.getPath('exe'))
  if (fs.existsSync(path.join(exeDir, '.portable'))) app.setPath('userData', path.join(exeDir, 'Omnibus-W-Data'))
}
if (isWin) {
  // HEVC (x265) is common in anime releases; let Chromium use the GPU's decoder where the hardware has one.
  app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport')
} else {
  // Wayland-friendly defaults (Hyprland, Sway, GNOME, KDE). Falls back to X11 automatically.
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
  app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations,VaapiVideoDecoder')
}

protocol.registerSchemesAsPrivileged([{ scheme: 'deepsync', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()

const RENDERER = path.join(__dirname, '..', 'renderer')
let win, store, api

const zipUrl = (file, entry) => `deepsync://zip/?p=${b64(file)}&e=${encodeURIComponent(entry)}`
const mediaUrl = (p) => `deepsync://media/?p=${b64(p)}`
const push = (channel, payload) => { try { if (win && !win.isDestroyed()) win.webContents.send(channel, payload) } catch { /* 忽略 */ } }

function toResponse(r) {
  const body = r.body && typeof r.body.pipe === 'function' ? Readable.toWeb(r.body) : r.body
  return new Response(body, { status: r.status, headers: r.headers })
}

async function handleProtocol(req) {
  try {
    const u = new URL(req.url)
    if (u.hostname === 'app') {
      const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)
      const file = path.normalize(path.join(RENDERER, rel))
      if (!file.startsWith(RENDERER + path.sep)) return new Response('Forbidden', { status: 403 })
      return new Response(await fs.promises.readFile(file), { headers: { 'Content-Type': mime(file) } })
    }
    if (u.hostname === 'stream') return toResponse(await streamResponse(u.searchParams.get('u'), u.searchParams.get('h'), req.headers.get('range'), streamUrlFor('deepsync://stream/')))
    if (u.hostname === 'proxy') return toResponse(await proxyResponse(u.searchParams.get('u'), u.searchParams.get('h')))
    const p = unb64(u.searchParams.get('p'))
    if (!api.isAllowed(p)) return new Response('Forbidden', { status: 403 })
    if (u.hostname === 'media') return toResponse(await fileResponse(p, req.headers.get('range')))
    if (u.hostname === 'zip') return toResponse(await zipResponse(p, u.searchParams.get('e')))
    return new Response('Not found', { status: 404 })
  } catch (e) {
    return new Response(String(e.message || e), { status: e.code === 'ENOENT' ? 404 : 500 })
  }
}

function createWindow() {
  const custom = store.settings.customTitlebar
  const icon = path.join(__dirname, '..', 'renderer', 'assets', 'icon.png') // build/ is not packaged; renderer/ is
  // 2026-12-22：首次启动默认窗口 = 当前屏幕工作区 60% 自适应（不小于 900×600）；之后位置 / 大小 / 最大化由 integration.js 记忆并在越界时缩回工作区
  let defW = 1360, defH = 860
  try {
    const wa = screen.getPrimaryDisplay().workAreaSize
    defW = Math.max(900, Math.round(wa.width * 0.6))
    defH = Math.max(600, Math.round(wa.height * 0.6))
  } catch { /* 取不到屏幕信息就用默认值 */ }
  const base = {
    width: defW, height: defH, minWidth: 900, minHeight: 600, center: true,
    backgroundColor: '#eff1f5', title: 'Omnibus-W', icon,
    frame: !custom, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  }
  // On Windows the frame comes from the native caption buttons (Snap Layouts), and the window can sit on Mica / Acrylic.
  const { _maximized, ...winOpts } = isWin ? winx.windowOptions() : {}
  win = new BrowserWindow({ ...base, ...(isWin && { frame: true }), ...winOpts })
  if (isWin) winx.attach(win, { maximized: _maximized, hidden: winx.hiddenLaunch() })
  win.loadURL('deepsync://app/index.html')
  // Links open in the system browser; the app itself never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => (/^https?:/.test(url) && shell.openExternal(url), { action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => !url.startsWith('deepsync://app') && e.preventDefault())
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type === 'keyDown' && (i.key === 'F12' || (i.control && i.shift && i.key.toLowerCase() === 'i'))) win.webContents.toggleDevTools()
  })
  const sendState = () => win.webContents.send('ds:win-state', { maximized: win.isMaximized(), fullscreen: win.isFullScreen() })
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, sendState)
}

const fromApp = (e) => !!e.senderFrame && e.senderFrame.url.startsWith('deepsync://app')

if (gotLock) app.whenReady().then(() => {
  store = new Store(app.getPath('userData'))
  api = createApi({
    store, safeStorage, openExternal: (u) => (/^https?:\/\//.test(u) ? shell.openExternal(u) : undefined), zipUrl, mediaUrl, proxyUrl: proxyUrlFor('deepsync://proxy/'), streamUrl: streamUrlFor('deepsync://stream/'),
    fetchImpl: createNetFetch(),
    push,
    notify: (n) => (isWin && winx ? winx.notify({ ...n, force: true }) : false),
    dialogs: {
      folder: async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory'] })).filePaths[0],
      file: async (kind) => {
        const filters = { video: ['mkv', 'mp4', 'webm', 'avi', 'mov'], comic: ['cbz', 'zip'], epub: ['epub', 'txt'], backup: ['json'] }[kind]
        return (await dialog.showOpenDialog(win, { properties: ['openFile'], filters: filters && [{ name: kind, extensions: filters }] })).filePaths[0]
      },
      saveText: async ({ defaultName = 'backup.json', filters = [{ name: 'JSON', extensions: ['json'] }], content = '' } = {}) => {
        const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters })
        if (r.canceled || !r.filePath) return null
        require('fs').writeFileSync(r.filePath, content, 'utf8')
        return r.filePath
      },
      openDataDir: () => shell.openPath(app.getPath('userData')),
      openDownloads: () => shell.openPath(api.downloads.root),
    },
  })
  if (isWin) {
    winx = winLayer.create({ store, getWin: () => win, api, iconPath: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'), quit: () => app.quit() })
    winx.start()
    winx.trackRuntime(() => api.ext.runtime.state)
  }
  protocol.handle('deepsync', handleProtocol)
  ipcMain.handle('ds:call', (e, channel, args) => {
    if (!fromApp(e)) return { ok: false, error: { message: 'Blocked' } }
    if (winx && channel === 'library:scan') return winx.whileBusy(() => api.call(channel, args), '书库扫描完成')
    return api.call(channel, args)
  })
  ipcMain.handle('ds:win', (e, action, arg) => {
    if (!fromApp(e)) return null
    if (action === 'min') win.minimize()
    else if (action === 'max') (win.isMaximized() ? win.unmaximize() : win.maximize())
    else if (action === 'close') win.close()
    else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen())
    else if (action === 'relaunch') (winx?.setQuitting(), app.relaunch(), app.exit(0))
    else if (winx) {
      // Windows-only actions: window material, tray, taskbar, toasts, updates, launch-argument hand-off.
      if (action === 'info') return winx.info()
      if (action === 'apply') return winx.apply()
      if (action === 'look') return winx.setLook(arg)
      if (action === 'ready') return winx.markReady()
      if (action === 'notify') return winx.notify(arg || {})
      if (action === 'progress') return winx.setProgress(typeof arg === 'number' ? arg : -1)
      if (action === 'checkUpdates') return winx.checkUpdates()
      if (action === 'installUpdate') return winx.installUpdate()
      if (action === 'preset') {
        const w = Number(arg && arg.width) || 1360, h = Number(arg && arg.height) || 860
        if (win.isMaximized()) win.unmaximize()
        win.setSize(Math.max(960, w), Math.max(640, h))
        win.center()
        return win.getBounds()
      }
    }
    return null
  })
  Menu.setApplicationMenu(null)
  // 本地自动备份：启动后检查一次，此后每小时检查一次（按 intervalDays 节流）
  const autoBackupTick = () => { try { api.call('backup:autoCheck', {}).catch(() => {}) } catch { /* 忽略 */ } }
  setTimeout(autoBackupTick, 15000)
  setInterval(autoBackupTick, 60 * 60 * 1000).unref?.()
  createWindow()
  if (isWin) winx.handleLaunch(process.argv, false) // file / jump-list / aniyomi:// arguments of the first launch
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow())
})

app.on('second-instance', (_e, argv) => {
  if (!win) return
  if (isWin) return winx.handleLaunch(argv) // shows the window itself when there is something to open
  win.isMinimized() && win.restore()
  win.focus()
})
app.on('before-quit', () => (winx?.setQuitting(), winx?.shutdown(), store?.flush(), api?.shutdown()))
app.on('window-all-closed', () => app.quit())
