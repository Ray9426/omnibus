#!/usr/bin/env node
'use strict'
// 构建 Windows 绿色单 exe：一个 .exe，双击即用，不安装、不写注册表、数据随文件夹走。
//
// 做法：
//   1) electron-builder --dir 先产出 win-unpacked/（普通绿色目录版）
//   2) 用 NSIS 把 win-unpacked 的内容内嵌进一个自解压 exe
//      - 首次运行：解压到同级 Omnibus-W\ 目录，启动其中的 Omnibus-W.exe
//      - 之后运行：检测到已解压标记，直接启动，不重复解包（秒开）
//      - 数据目录：--user-data-dir 指向 Omnibus-W\UserData\，不碰 %APPDATA%
//
// 用法：node tools/build-green-exe.js
// 产物：dist/Omnibus-W-Green-<version>-x64.exe

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const UNPACKED = path.join(DIST, 'win-unpacked')
// NSIS 必须跑在纯 ASCII 路径：工具链副本在 R:/ai other/nsis-3.0.4.1（中文路径会被 ACP 转换搞坏）
const NSIS = 'R:/ai other/nsis-3.0.4.1/Bin/makensis.exe'
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const VERSION = PKG.version

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts })
}

function die(msg) {
  console.error('ERROR: ' + msg)
  process.exit(1)
}

// --- 1. 确认 win-unpacked 存在 ---
if (!fs.existsSync(UNPACKED)) die('缺少 dist/win-unpacked，先跑 electron-builder --dir')
if (!fs.existsSync(NSIS)) die('缺少 NSIS: ' + NSIS)
if (!fs.existsSync(path.join(UNPACKED, 'Omnibus-W.exe'))) die('win-unpacked 里没有 Omnibus-W.exe')

// --- 2. 生成 NSIS 脚本（把应用文件用 File /r 注入） ---
// NSIS 的 File /r 指令：File /r "源路径\*.*"  会递归收进去，配合 SetOutPath 使用。
// 这里用一个占位符目录，避免路径里的中文与空格让 makensis 解析出问题：
//   先把 win-unpacked 复制到一个纯 ASCII 的临时目录，再让 NSIS 引用它。
const STAGE = path.join(DIST, 'green-stage')
const NSIS_TPL = path.join(ROOT, 'tools', 'green-exe.nsi')

console.log('== 准备暂存目录（纯 ASCII 路径）==')
fs.rmSync(STAGE, { recursive: true, force: true })
fs.mkdirSync(STAGE, { recursive: true })

// 复制应用文件到暂存目录（用 Node 复制，避开 Windows 长路径与中文问题）
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name)
    const d = path.join(dst, e.name)
    if (e.isDirectory()) copyDir(s, d)
    else if (e.isSymbolicLink()) fs.copyFileSync(s, d)
    else fs.copyFileSync(s, d)
  }
}
copyDir(UNPACKED, STAGE)
console.log('   暂存完成:', STAGE)

// 生成带注入段的 .nsi
let nsi = fs.readFileSync(NSIS_TPL, 'utf8')
nsi = nsi.replace('!define APP_NAME    "Omnibus-W"', '!define APP_NAME    "Omnibus-W"')
// OutFile 由脚本注入绝对路径（NSIS 里 OutFile 必须在编译目录相对，写绝对路径可行）
const outExe = path.join(DIST, `Omnibus-W-Green-${VERSION}-x64.exe`).replace(/\\/g, '/')
nsi = nsi.replace(/^OutFile .*$/m, 'OutFile "' + outExe + '"')
// 注入文件段
const inject = [
  '    ; ---- 内嵌的应用文件 ----',
  '    SetOutPath "$AppRoot"',
  '    File /r "green-stage\\*"',
  '    SetOutPath "$TEMP"',
  '    ; ---- 注入结束 ----',
].join('\n')
// 用行标记定位（比整段正则稳，模板微调不会失配）
const MARK_A = '  ; ---- 内嵌的应用文件由构建脚本注入到这里 ----'
const MARK_B = '  ; ---- 注入结束 ----'
const ia = nsi.indexOf(MARK_A)
const ib = nsi.indexOf(MARK_B)
if (ia === -1 || ib === -1 || ib < ia) die('在 .nsi 模板里找不到注入标记')
nsi = nsi.slice(0, ia) + inject + nsi.slice(ib + MARK_B.length)
console.log('   注入段替换完成')

const nsiOut = path.join(DIST, 'green-exe.build.nsi')
// NSIS 3.0.4.1 按系统 ACP 读脚本：写 UTF-8 **带 BOM**，否则报 Bad text encoding
fs.writeFileSync(nsiOut, nsi, 'utf8')
console.log('   NSIS 脚本:', nsiOut)

// --- 3. 编译（在 DIST 里跑，相对路径才认得 green-stage） ---
console.log('== 编译绿色单 exe ==')
// /INPUTCHARSET UTF8：NSIS 3.0.4.1 默认按系统 ACP 读脚本，这里强制 UTF-8
sh(NSIS, ['/V3', '/INPUTCHARSET', 'UTF8', nsiOut], { cwd: DIST })

const built = path.join(DIST, `Omnibus-W-Green-${VERSION}-x64.exe`)
if (!fs.existsSync(built)) die('编译后没找到 ' + built)
const size = fs.statSync(built).size
console.log('\n完成:', built)
console.log('大小:', size.toLocaleString(), 'B')
console.log('用法：把这个 exe 单独拷到任意目录，双击即用。')
console.log('      首次运行会在同级生成 Omnibus-W\\ 目录（应用 + UserData 数据）。')
console.log('      整个文件夹可以随便搬走，不留注册表、不碰 %APPDATA%。')
