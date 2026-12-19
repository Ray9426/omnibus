'use strict'
// Omnibus-W (Windows) packaging.   npm run dist:win  on Windows   |   bash tools/build-yomi.sh  on Linux (see README "Build Yomi")
//   -> dist/Omnibus-W-Setup-<version>-x64.exe      安装向导：中文界面、可自选安装位置、per-user 不弹 UAC
//   -> dist/Omnibus-W-Portable-<version>-x64.zip   便携版：解压到任意目录，带 .portable 标记（数据存 exe 同级 Omnibus-W-Data\）
//
// Optional auto-update feed: set YOMI_UPDATE_URL to the folder that will hold latest.yml and the installer (any static host / GitHub Releases
// "download" URL). Without it the app is built with updates switched off. The old DEEPSYNC_* names still work.
const env = (n) => process.env['YOMI_' + n] || process.env['DEEPSYNC_' + n]

const publish = env('UPDATE_URL') ? [{ provider: 'generic', url: env('UPDATE_URL') }] : undefined

module.exports = {
  appId: 'com.kotatsu.yomi', // also the AppUserModelID: toasts, jump list and taskbar pinning hang off it
  productName: 'Omnibus-W',
  directories: { buildResources: 'build', output: 'dist' },
  extraMetadata: { description: 'Omnibus-W: anime, manga and light novels with tracker sync' },
  files: ['main/**', 'renderer/**', 'package.json', '!**/*.md', '!**/test/**'],
  // JS 扩展的 worker 要被 child_process.fork 起子进程 —— asar 里的文件 fork 不了，只 unpack worker.js；
  // 其余引擎与 node_modules 留在 asar 内（unpacked 目录往上找不到 asar 的 node_modules）。
  asarUnpack: ['main/extensions/js/worker.js'],
  // Java 17 JRE and the extension bridge travel inside the installer (filled by tools/fetch-win-runtime.js), so no separate Java install is needed.
  extraResources: [
    { from: 'build/win/java', to: 'java' },
    { from: 'build/win/bridge', to: 'bridge' },
    { from: 'build/win/mpv', to: 'mpv' }, // optional: drop an mpv build here to bundle it
  ],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }],
    icon: 'build/icon.ico', // 16-256 px, generated from build/icon.png
    artifactName: 'Omnibus-W-Portable-${version}-${arch}.${ext}', // used by the zip target; the installer name is set under nsis
    publisherName: 'Omnibus-W',
    legalTrademarks: 'Omnibus-W',
    // Code signing: set CSC_LINK / CSC_KEY_PASSWORD (or Azure Trusted Signing) to sign; unsigned builds trigger SmartScreen.
    // build-yomi.sh sets YOMI_NO_EXE_EDIT: on Linux it brands the exe itself (see the script) instead of letting electron-builder call wine.
    signAndEditExecutable: !env('NO_EXE_EDIT'),
  },
  // 便携版（zip）需要 exe 同级带 .portable 标记，程序据此把数据存到 exe 同级 Omnibus-W-Data\。
  // afterAllArtifactBuild 只给 zip 追加标记与说明；安装器 exe 不动。
  afterAllArtifactBuild: 'tools/after-all-artifact.js',
  nsis: {
    oneClick: false, // 安装向导（可看到并自选安装位置）
    perMachine: false, // per-user: no UAC prompt, and silent background updates work
    allowToChangeInstallationDirectory: true,
    installerLanguages: ['zh_CN'], // 安装界面中文（NSIS SimpChinese）
    runAfterFinish: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Omnibus-W',
    installerIcon: 'build/icon.ico',
    uninstallerIcon: 'build/icon.ico',
    deleteAppDataOnUninstall: false, // library links, history and the downloaded runtime survive an uninstall / reinstall
    differentialPackage: true, // blockmap, so updates download only what changed
    artifactName: 'Omnibus-W-Setup-${version}-${arch}.${ext}',
    // 默认安装目录 D:\Omnibus（无 D 盘回退当前用户 Programs），并保证 $INSTDIR 始终是合法绝对路径
    include: 'tools/nsis/custom-portable.nsh',
  },
  fileAssociations: [
    { ext: 'cbz', name: 'Comic Book Archive', description: 'Comic Book Archive (CBZ)', role: 'Viewer' },
    { ext: 'epub', name: 'EPUB Book', description: 'EPUB eBook', role: 'Viewer' },
  ],
  protocols: [{ name: 'Aniyomi repository link', schemes: ['aniyomi'] }],
  ...(publish && { publish }),
}