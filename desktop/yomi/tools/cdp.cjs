// CDP 小工具：连接一个已在运行的 Edge/Chrome，按 CDP 端口操作页面。
// 用法：node tools/cdp.cjs <port> <url> [waitMs] [--eval "<js>"] [--shot <file>]
const http = require('http')

const port = Number(process.argv[2] || 9334)
// 第三个参数只在它是 http(s) 地址时才算 URL，否则当成后面的 --eval / --shot
const argUrl = process.argv[3] && /^https?:\/\//.test(process.argv[3]) ? process.argv[3] : null
const waitMs = Number(argUrl ? process.argv[4] : process.argv[3]) || 8000
const evalArg = process.argv.includes('--eval') ? process.argv[process.argv.indexOf('--eval') + 1] : null
const shotFile = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : null

function getTargets() {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/json/list`, (res) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => { try { resolve(JSON.parse(b)) } catch (e) { reject(e) } })
    }).on('error', reject)
  })
}

;(async () => {
  let targets = []
  for (let i = 0; i < 30; i++) {
    try { targets = await getTargets() } catch { targets = [] }
    if (targets.length) break
    await new Promise((r) => setTimeout(r, 500))
  }
  // 多个标签页时，选 URL 里带 hash 路由的那个（真正要看的页面）
  const page = targets.find((t) => t.type === 'page' && /#\//.test(t.url))
    || targets.find((t) => t.type === 'page' && !/^edge:\/\//.test(t.url))
    || targets.find((t) => t.type === 'page')
  if (!page) { console.log('NO PAGE TARGET'); process.exit(1) }
  console.log('TARGET:', page.url)
  // Edge 用 webSocketDebuggerUrl，Chrome 用 webSocketUrl
  const wsUrl = page.webSocketDebuggerUrl || page.webSocketUrl
  if (!wsUrl) { console.log('NO WS URL'); process.exit(1) }

  const ws = new WebSocket(wsUrl)
  let id = 0
  const pending = new Map()
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id
    pending.set(mid, { resolve, reject })
    ws.send(JSON.stringify({ id: mid, method, params }))
  })
  ws.addEventListener('message', (ev) => {
    let m
    try { m = JSON.parse(ev.data) } catch { return }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id)
      pending.delete(m.id)
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result)
    }
  })
  await new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', (e) => rej(new Error('ws error')))
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  const errors = []
  ws.addEventListener('message', (ev) => {
    let m
    try { m = JSON.parse(ev.data) } catch { return }
    if (m.method === 'Runtime.exceptionThrown') errors.push('EXC: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text))
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('LOG: ' + m.params.entry.text)
  })

  if (argUrl) { await send('Page.navigate', { url: argUrl }); await new Promise((r) => setTimeout(r, waitMs)) }
  if (evalArg) {
    const r = await send('Runtime.evaluate', { expression: evalArg, returnByValue: true, awaitPromise: true })
    const v = r.result?.value
    console.log('EVAL:', typeof v === 'string' ? v : JSON.stringify(v, null, 2))
    if (r.exceptionDetails) console.log('EVAL-ERR:', JSON.stringify(r.exceptionDetails).slice(0, 600))
  }
  if (shotFile) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
    require('fs').writeFileSync(shotFile, Buffer.from(shot.data, 'base64'))
    console.log('SHOT:', shotFile)
  }
  if (errors.length) { console.log('--- PAGE ERRORS ---'); errors.slice(0, 20).forEach((e) => console.log(e)) }
  else console.log('no page errors')
  ws.close()
  process.exit(0)
})().catch((e) => { console.log('ERR', e.message); process.exit(1) })
