'use strict'
const { app, BrowserWindow, ipcMain, protocol, dialog, shell, Menu, safeStorage } = require('electron')
const path = require('path')
const fs = require('fs')
const { Readable } = require('stream')
const { Store } = require('./store')
const { createApi } = require('./api')
const { createNet } = require('./net')
const { fileResponse, zipResponse, proxyResponse, proxyUrlFor, streamResponse, streamUrlFor, mime, b64, unb64 } = require('./serve')

const isWin = process.platform === 'win32'
const winLayer = isWin ? require('./win/integration') : null
let winx = null // Windows integration (tray, jump list, Mica, toasts...), created once the app is ready

// The app is called Yomi (DeepSync is the project). Electron derives the settings folder from the app name, so keep using an existing
// DeepSync folder; otherwise settings, library links and logins from earlier builds would silently disappear.
app.setName('Yomi')
{
  const legacy = path.join(app.getPath('appData'), 'DeepSync')
  if (fs.existsSync(legacy) && !fs.existsSync(path.join(app.getPath('appData'), 'Yomi'))) app.setPath('userData', legacy)
}

// 便携模式（portable build）：exe 同级带 .portable 标记时，把数据目录放在 exe 旁边而不是 %APPDATA%。
// 这样整个文件夹可以随便搬走，卸载 = 删文件夹，系统里不留痕迹。
// 优先级最高：显式的 --user-data-dir 仍然赢（Electron 自己会先处理）。
if (!process.argv.some((a) => a.startsWith('--user-data-dir'))) {
  const portableFlag = path.join(path.dirname(app.getPath('exe')), '.portable')
  if (fs.existsSync(portableFlag)) {
    app.setPath('userData', path.join(path.dirname(app.getPath('exe')), 'Omnibus-W-Data'))
  }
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

// 系统 caption 按钮的原始配色（隐藏/恢复时用）。
let captionBase = null

function createWindow() {
  const custom = store.settings.customTitlebar
  const icon = path.join(__dirname, '..', 'renderer', 'assets', 'icon.png') // build/ is not packaged; renderer/ is
  const base = {
    width: 1360, height: 860, minWidth: 900, minHeight: 600,
    backgroundColor: '#101418', title: 'Omnibus-W', icon,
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
  // 主进程的网络出口走 Electron 的 net.fetch（Chromium 网络栈），这样系统代理开着就自动走代理，
  // 跟渲染层 <img> 一致；Node 的 undici fetch 完全不认系统代理，遇到被污染的 DNS 会直接超时。
  const net = createNet(require('electron').net)
  api = createApi({
    store, safeStorage, openExternal: (u) => (/^https?:\/\//.test(u) ? shell.openExternal(u) : undefined), zipUrl, proxyUrl: proxyUrlFor('deepsync://proxy/'), streamUrl: streamUrlFor('deepsync://stream/'),
    fetchImpl: net.fetch,
    // 内容缓存后台刷完，推给渲染层更新已显示的数据
    onFreshData: (bucket, prefix, args, value) => { if (win && !win.isDestroyed()) win.webContents.send('ds:fresh', { bucket, prefix, args, value }) },
    dialogs: {
      folder: async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory'] })).filePaths[0],
      file: async (kind) => {
        const filters = { video: ['mkv', 'mp4', 'webm', 'avi', 'mov'], comic: ['cbz', 'zip'], epub: ['epub'] }[kind]
        return (await dialog.showOpenDialog(win, { properties: ['openFile'], filters: filters && [{ name: kind, extensions: filters }] })).filePaths[0]
      },
      openDataDir: () => shell.openPath(app.getPath('userData')),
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
    if (winx && channel === 'library:scan') return winx.whileBusy(() => api.call(channel, args), 'Library scan finished')
    return api.call(channel, args)
  })
  ipcMain.handle('ds:win', (e, action, arg) => {
    if (!fromApp(e)) return null
    if (action === 'min') win.minimize()
    else if (action === 'max') (win.isMaximized() ? win.unmaximize() : win.maximize())
    else if (action === 'close') win.close()
    else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen())
    // 播放时把系统 caption 按钮藏掉：它们是原生层，永远浮在网页内容之上，
    // 全屏看视频时三个按钮就压在画面右上角。藏掉后播放器自己提供最小化/关闭。
    else if (action === 'captions') {
      if (!isWin || !win || win.isDestroyed()) return null
      if (!captionBase) captionBase = (winx.windowOptions().titleBarOverlay || { color: '#00000000', symbolColor: '#ffffff', height: 32 })
      if (arg === 'hide') win.setTitleBarOverlay({ ...captionBase, color: '#00000000', symbolColor: '#00000000' })
      else if (arg === 'show') win.setTitleBarOverlay(captionBase)
      // 把 caption 按钮区域涂成与页面背景同色 —— 系统按钮浮在网页内容之上，
      // 颜色不一致时就像一块补丁贴在界面角上（尤其浅色主题）。
      else if (typeof arg === 'string' && /^#[0-9a-f]{6}$/i.test(arg)) win.setTitleBarOverlay({ ...captionBase, color: arg })
      return true
    }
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
    }
    return null
  })
  Menu.setApplicationMenu(null)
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
