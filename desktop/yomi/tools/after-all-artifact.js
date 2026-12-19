// 出包后处理：给「便携版 zip」追加便携标记与中文说明（安装器 exe 不动）。
// 用法：electron-builder --win --x64 --config electron-builder.win.js
const fs = require('fs')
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
    const files = ['.portable', '使用说明.txt'].filter((n) => fs.existsSync(path.join(PORTABLE_DIR, n)))
    if (!files.length) continue
    execFileSync(SEVEN_ZIP, ['a', path.resolve(zipPath), ...files], { cwd: PORTABLE_DIR, stdio: 'inherit' })
    console.log(`  • 便携标记已加入 ${path.basename(zipPath)}`)
  }
}