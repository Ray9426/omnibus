'use strict'
// Bangumi OAuth 2.0（authorization code flow）—— 桌面端的登录通道。
//
// 为什么必须走浏览器：Bangumi 的 OAuth 只有 authorization_code / refresh_token 两种 grant_type，
// 没有 password grant；而网页登录表单带图形验证码、next.bgm.tv 带 Turnstile，脚本都过不去。
// 唯一正规路径就是：本地起一个一次性回调服务 → 打开系统浏览器让用户点「授权」→ 用 code 换 token。
//
// 端点注意：OAuth 端点在 https://bgm.tv，API 端点在 https://api.bgm.tv，两者不同。
// code 有效期只有 60 秒，收到后必须立刻换 token。access_token 有效期 7 天，可用 refresh_token 换新。
const http = require('http')
const crypto = require('crypto')

const AUTH_BASE = 'https://bgm.tv'
const API_BASE = 'https://api.bgm.tv'
const APP_UA = 'Ray9426/Omnibus/0.1.2 (https://github.com/Ray9426/omnibus)'

// 回调端口。0 = 让系统分配，避免端口冲突。
function makeRedirectUri(port) { return `http://127.0.0.1:${port}/callback` }

// 起一个本地 HTTP 服务等回调。resolve { code, state }，超时或出错则 reject。
function waitForCallback({ timeoutMs = 180000, port = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      if (url.pathname !== '/callback') { res.writeHead(404); res.end('not found'); return }
      const code = url.searchParams.get('code')
      const state = url.searchParams.get('state')
      const err = url.searchParams.get('error')
      const html = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:15px/1.6 system-ui;padding:48px;max-width:520px;margin:auto">
<h1>${title}</h1><p>${body}</p><p style="color:#888">You can close this tab and go back to Omnibus.</p></body>`
      if (err) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(html('授权失败', `Bangumi returned: ${err}`))
        cleanup(); reject(new Error(`Bangumi授权失败：${err}`)); return
      }
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(html('缺少 code', '回调里没有 code。'))
        cleanup(); reject(new Error('回调里没有 code')); return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(html('授权成功', '已经拿到授权码，正在换取访问令牌……'))
      cleanup(); resolve({ code, state })
    })
    const timer = setTimeout(() => { cleanup(); reject(new Error('等待授权超时')) }, timeoutMs)
    const cleanup = () => { clearTimeout(timer); try { server.close() } catch {} }
    server.on('error', (e) => { clearTimeout(timer); reject(e) })
    server.listen(port, '127.0.0.1', () => {})
    server.on('listening', () => { server._port = server.address().port })
  })
}

// 构造授权页 URL
function authorizeUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, state })
  return `${AUTH_BASE}/oauth/authorize?${q}`
}

// 用 code 换 token。所有参数放请求体（放 query 会报 "grant type was not specified"）。
async function exchangeCode({ code, clientId, clientSecret, redirectUri, fetchImpl = globalThis.fetch }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret,
    code, redirect_uri: redirectUri,
  })
  const r = await fetchImpl(`${AUTH_BASE}/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': APP_UA, accept: 'application/json' },
    body,
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || `换 token 失败：HTTP ${r.status}`)
  return j
}

// 用 refresh_token 换新 token（refresh_token 也是轮换的，要覆盖保存）
async function refreshToken({ refreshToken: rt, clientId, clientSecret, redirectUri, fetchImpl = globalThis.fetch }) {
  const body = new URLSearchParams({
    grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret,
    refresh_token: rt, redirect_uri: redirectUri,
  })
  const r = await fetchImpl(`${AUTH_BASE}/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': APP_UA, accept: 'application/json' },
    body,
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || `刷新 token 失败：HTTP ${r.status}`)
  return j
}

// 完整流程：起回调服务 → 让用户去浏览器授权 → 换 token。
// openExternal 打开系统浏览器；缺它就抛错（无头环境没法让用户点授权）。
async function login({ clientId, clientSecret, openExternal, fetchImpl = globalThis.fetch, timeoutMs = 180000 }) {
  if (!clientId) throw new Error('缺少 Bangumi client ID')
  if (!openExternal) throw new Error('当前环境无法打开浏览器，请手动完成授权')
  const state = crypto.randomBytes(16).toString('hex')

  // 先占一个端口拿到 redirect_uri，再起服务
  const holder = await new Promise((resolve, reject) => {
    const s = http.createServer()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
  })
  const redirectUri = makeRedirectUri(holder)

  const waiting = waitForCallback({ timeoutMs, port: holder })
  // 等服务真正 listen 完（waitForCallback 是异步的），用一个短轮询确认端口可用
  await new Promise((r) => setTimeout(r, 60))
  openExternal(authorizeUrl({ clientId, redirectUri, state }))

  const { code, state: got } = await waiting
  if (got && got !== state) throw new Error('state 校验失败，可能是跨站请求伪造')
  const tok = await exchangeCode({ code, clientId, clientSecret, redirectUri, fetchImpl })
  return { ...tok, redirectUri }
}

module.exports = { login, exchangeCode, refreshToken, authorizeUrl, waitForCallback, makeRedirectUri, AUTH_BASE, API_BASE, APP_UA }
