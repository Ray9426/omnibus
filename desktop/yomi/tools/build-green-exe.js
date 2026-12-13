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
//      - 图标 / 版本信息：直接写进 exe，资源管理器里显示正常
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
const ICON = path.join(ROOT, 'build', 'icon.ico')

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts })
}

function die(msg) {
  console.error('ERROR: ' + msg)
  process.exit(1)
}

// --- 1. 确认前置产物 ---
if (!fs.existsSync(UNPACKED)) die('缺少 dist/win-unpacked，先跑 electron-builder --dir')
if (!fs.existsSync(NSIS)) die('缺少 NSIS: ' + NSIS)
if (!fs.existsSync(path.join(UNPACKED, 'Omnibus-W.exe'))) die('win-unpacked 里没有 Omnibus-W.exe')
if (!fs.existsSync(ICON)) die('缺少图标: ' + ICON)

// --- 2. 准备暂存目录（纯 ASCII 路径）---
// NSIS 的 File /r 用相对路径引用时，先把 win-unpacked 复制到纯 ASCII 的暂存目录，
// 避免中文与空格让 makensis 解析出问题。
const STAGE = path.join(DIST, 'green-stage')
const NSIS_TPL = path.join(ROOT, 'tools', 'green-exe.nsi')

console.log('== 准备暂存目录（纯 ASCII 路径）==')
fs.rmSync(STAGE, { recursive: true, force: true })
fs.mkdirSync(STAGE, { recursive: true })

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name)
    const d = path.join(dst, e.name)
    if (e.isDirectory()) copyDir(s, d)
    else fs.copyFileSync(s, d)
  }
}
copyDir(UNPACKED, STAGE)
console.log('   暂存完成:', STAGE)

// --- 3. 生成 NSIS 脚本 ---
let nsi = fs.readFileSync(NSIS_TPL, 'utf8')

// OutFile：绝对路径，避开 NSIS 的相对路径限制
const outExe = path.join(DIST, `Omnibus-W-Green-${VERSION}-x64.exe`).replace(/\\/g, '/')
nsi = nsi.replace(/^OutFile .*$/m, 'OutFile "' + outExe + '"')

// 图标：绝对路径 + -D 传参（Icon 指令在编译期读文件）
const iconPath = ICON.replace(/\\/g, '/')
nsi = nsi.replace(/^!define APP_VER.*$/m, '!define APP_VER     "' + VERSION + '"')
// 模板里是 !ifdef ICON_FILE ... !endif，这里直接换成实际的 define，
// 同时把那一对 !ifdef/!endif 去掉（否则会多出一个孤立的 !endif）。
const iconBlock = /!ifdef ICON_FILE\r?\n[\s\S]*?\r?\n!endif\r?\n/.exec(nsi)
if (iconBlock) {
  nsi = nsi.replace(iconBlock[0], 'Icon "' + iconPath + '"\n')
} else {
  nsi = nsi.replace(/^!include "LogicLib\.nsh"$/m,
    '!include "LogicLib.nsh"\nIcon "' + iconPath + '"')
}

// 注入应用文件段
const inject = [
  '    ; ---- 内嵌的应用文件 ----',
  '    SetOutPath "$AppRoot"',
  '    File /r "green-stage\\*"',
  '    SetOutPath "$TEMP"',
  '    ; ---- 注入结束 ----',
].join('\n')
const MARK_A = '  ; ---- 内嵌的应用文件由构建脚本注入到这里 ----'
const MARK_B = '  ; ---- 注入结束 ----'
const ia = nsi.indexOf(MARK_A)
const ib = nsi.indexOf(MARK_B)
if (ia === -1 || ib === -1 || ib < ia) die('在 .nsi 模板里找不到注入标记')
nsi = nsi.slice(0, ia) + inject + nsi.slice(ib + MARK_B.length)
console.log('   注入段替换完成')

const nsiOut = path.join(DIST, 'green-exe.build.nsi')
fs.writeFileSync(nsiOut, nsi, 'utf8')
console.log('   NSIS 脚本:', nsiOut)

// --- 4. 编译（在 DIST 里跑，相对路径才认得 green-stage）---
console.log('== 编译绿色单 exe ==')
// /INPUTCHARSET UTF8：NSIS 3.0.4.1 默认按系统 ACP 读脚本，这里强制 UTF-8
sh(NSIS, ['/V3', '/INPUTCHARSET', 'UTF8', nsiOut], { cwd: DIST })

const built = path.join(DIST, `Omnibus-W-Green-${VERSION}-x64.exe`)
if (!fs.existsSync(built)) die('编译后没找到 ' + built)
const size = fs.statSync(built).size
console.log('\n完成:', built)
console.log('大小:', size.toLocaleString(), 'B')
console.log('用法：把这个 exe 单独拷到任意目录，双击即用。')
console.log('      首次运行会在同级生成：')
console.log('        Omnibus-W\\        应用本体')
console.log('        Omnibus-W-Data\\  你的数据（书架/设置/登录态）')
console.log('      两个目录可整体搬走，不留注册表、不碰 %APPDATA%。')
