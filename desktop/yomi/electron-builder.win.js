'use strict'
// Omnibus-W (Windows) packaging.   npm run dist:win  on Windows   |   bash tools/build-yomi.sh  on Linux (see README "Build Yomi")
//   -> dist/Omnibus-W-Setup-<version>-x64.exe    (安装向导：可自选安装位置、中文界面、per-user 不弹 UAC)
//   -> dist/Omnibus-W-Portable-<version>-x64.zip  (便携版：解压到任意目录即用，数据存同级)
//
// Optional auto-update feed: set YOMI_UPDATE_URL to the folder that will hold latest.yml and the installer (any static host / GitHub Releases
// "download" URL). Without it the app is built with updates switched off. The old DEEPSYNC_* names still work.
const env = (n) => process.env['YOMI_' + n] || process.env['DEEPSYNC_' + n]

const publish = env('UPDATE_URL') ? [{ provider: 'generic', url: env('UPDATE_URL') }] : undefined

module.exports = {
  appId: 'com.kotatsu.yomi', // also the AppUserModelID: toasts, jump list and taskbar pinning hang off it
  productName: 'Omnibus-W',
  directories: { buildResources: 'build', output: 'dist' },
  extraMetadata: { description: 'Anime, manga and novels with tracker sync' },
  files: ['main/**', 'renderer/**', 'package.json', '!**/*.md', '!**/test/**'],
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
    // build-yomi.sh sets YOMI_NO_EXE_EDIT: on Linux it brands Yomi.exe itself (see the script) instead of letting electron-builder call wine.
    signAndEditExecutable: !env('NO_EXE_EDIT'),
  },
  // 便携版（zip）需要 exe 同级有 .portable 标记，程序据此把数据存到 exe 同级而不是 %APPDATA%。
  // 只在出包后往 zip 里追加（安装器不带），见 tools/after-all-artifact.js。
  afterAllArtifactBuild: 'tools/after-all-artifact.js',
  nsis: {
    // 用安装向导（oneClick: false）而不是一键安装 —— 这样才有「选择安装位置」页面。
    oneClick: false,
    perMachine: false, // per-user: no UAC prompt, and silent background updates work
    allowToChangeInstallationDirectory: true, // 安装向导里可以自选目录
    installerLanguages: ['zh_CN'], // 安装界面中文（NSIS 的 SimpChinese）
    runAfterFinish: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Omnibus-W',
    installerIcon: 'build/icon.ico',
    uninstallerIcon: 'build/icon.ico',
    deleteAppDataOnUninstall: false, // library links, history and the downloaded runtime survive an uninstall / reinstall
    differentialPackage: true, // blockmap, so updates download only what changed
    artifactName: 'Omnibus-W-Setup-${version}-${arch}.${ext}',
    // 自定义默认安装目录 + 保证 $INSTDIR 合法（NSIS 会因路径畸形禁用「安装」按钮）
    include: 'tools/nsis/custom-portable.nsh',
  },
  fileAssociations: [
    { ext: 'cbz', name: 'Comic Book Archive', description: 'Comic Book Archive (CBZ)', role: 'Viewer' },
    { ext: 'epub', name: 'ePub Book', description: 'ePub Book', role: 'Viewer' },
  ],
  protocols: [{ name: 'Aniyomi repository link', schemes: ['aniyomi'] }],
  ...(publish && { publish }),
}
