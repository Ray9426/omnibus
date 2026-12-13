// 出包后处理：给「便携版 zip」追加便携标记与中文说明。
//
// 为什么不在 afterPack 做：afterPack 发生在 win-unpacked 生成之后，
// 而 zip 和 NSIS 安装器都基于 win-unpacked —— 放那里会让安装器也带上标记，
// 安装版就变成便携模式（数据不落 %APPDATA%）。
//
// 这里改用 afterAllArtifactBuild，只对 zip 产物动手：
//   · 便携版 zip —— 加 .portable + 使用说明.txt（平铺在 zip 根目录）
//   · 安装器 exe —— 不动，数据照常进 %APPDATA%
//
// 用法：electron-builder --win --x64 --config electron-builder.win.js
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const PORTABLE_DIR = path.join(__dirname, 'portable')
const SEVEN_ZIP = path.join(__dirname, '..', 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe')

module.exports = async function afterAllArtifactBuild(context) {
  const artifacts = context.artifactPaths || []
  const zips = artifacts.filter((p) => p.endsWith('.zip'))
  if (!zips.length) return

  for (const zipPath of zips) {
    if (!fs.existsSync(SEVEN_ZIP)) {
      console.warn('  • 跳过便携标记：找不到 7za.exe')
      return
    }
    // 7za 追加时源文件用相对路径才会平铺到 zip 根（否则会带上目录前缀），
    // 但归档路径必须是绝对路径 —— 用相对路径时 7za 会在 cwd 下另建一个新 zip。
    const files = ['.portable', '使用说明.txt'].filter((n) => fs.existsSync(path.join(PORTABLE_DIR, n)))
    if (!files.length) continue
    execFileSync(SEVEN_ZIP, ['a', path.resolve(zipPath), ...files], {
      cwd: PORTABLE_DIR,
      stdio: 'inherit',
    })
    console.log(`  • 便携标记已加入 ${path.basename(zipPath)}`)
  }
}
