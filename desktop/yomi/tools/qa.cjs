// 真机走查：启动打包版 app，截图 Bangumi 详情页
// 用法：node tools/qa.cjs [exe路径] [输出目录]
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const http = require('http')

const EXE = process.argv[2] || path.join(__dirname, '..', 'dist', 'win-unpacked', 'Omnibus-W.exe')
const OUT = process.argv[3] || path.join(__dirname, '..', 'qa-out')
const SUBJECT = process.argv[4] || '464376'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Electron 33 在无 GPU 机器上要关 GPU；这台机器 GPU 进程必崩
const FLAGS = [
  '--disable-gpu', '--disable-gpu-compositing', '--disable-software-rasterizer',
  '--disable-gpu-sandbox', '--no-sandbox', '--disable-dev-shm-usage',
]

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  // 清掉残留的 ELECTRON_RUN_AS_NODE —— 它会让 exe 以 Node 模式跑、主进程一行不执行、秒退
  delete process.env.ELECTRON_RUN_AS_NODE

  console.log('启动', EXE)
  const child = spawn(EXE, FLAGS, {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, QA_TARGET_PID: String(process.pid) },
    detached: false,
    stdio: 'ignore',
  })
  child.on('error', (e) => console.log('spawn err', e.message))

  // 等窗口起来
  await sleep(9000)

  // 用 CDP 抓不了（打包版没开调试端口），改用 Windows 截图
  // PrintWindow 抓指定 pid 的窗口
  const shot = await capture(child.pid)
  if (shot) {
    const f = path.join(OUT, 'app.png')
    fs.writeFileSync(f, shot)
    console.log('SHOT', f, shot.length, 'bytes')
  }
  child.kill()
  await sleep(1500)
  console.log('done')
})().catch((e) => { console.log('ERR', e.message); process.exit(1) })

// 用 PowerShell 抓窗口（PrintWindow）
function capture(pid) {
  return new Promise((resolve) => {
    const ps = `$sig='[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);'
Add-Type -MemberDefinition $sig -Name Win -Namespace Native
$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue
if(-not $p){exit 1}
$p=$p | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if(-not $p){exit 1}
$h=$p.MainWindowHandle
$r=New-Object Drawing.Rectangle 0,0,0,0
Add-Type -AssemblyName System.Drawing
$bmp=New-Object Drawing.Bitmap 1400,900
$g=[Drawing.Graphics]::FromImage($bmp)
$hdc=$g.GetHdc()
[Native.Win]::PrintWindow($h,$hdc,2)
$g.ReleaseHdc($hdc)
$ms=New-Object IO.MemoryStream
$bmp.Save($ms,[Drawing.Imaging.ImageFormat]::Png)
[Convert]::ToBase64String($ms.ToArray())`
    const { execFileSync } = require('child_process')
    try {
      const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'base64', timeout: 30000, maxBuffer: 64 * 1024 * 1024 })
      return Buffer.from(out.trim(), 'base64')
    } catch (e) {
      console.log('capture failed:', (e.stderr || e.message).toString().slice(0, 200))
      return null
    }
  })
}
