'use strict'
// OAuth 2.0 authorisation-code flow with PKCE for desktop apps: a one-shot HTTP server on 127.0.0.1 receives the redirect.
// No client secret is needed or stored.
const http = require('http')
const crypto = require('crypto')

const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const pkce = () => { const verifier = b64url(crypto.randomBytes(48)); return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) } }

const PAGE = (ok) => `<!doctype html><meta charset=utf-8><title>Shinkai</title><body style="font:16px system-ui;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2>${ok ? 'Signed in' : 'Sign-in failed'}</h2><p>${ok ? 'You can close this tab and go back to the app.' : 'Go back to the app and try again.'}</p></div>`

// Starts listening and returns { redirectUri, state, done } where `done` resolves with the authorisation code.
function listen({ port = 0, path = '/callback', host = '127.0.0.1', redirectHost = host, timeoutMs = 5 * 60 * 1000 } = {}) {
  const state = b64url(crypto.randomBytes(16))
  return new Promise((resolve, reject) => {
    let finish, fail
    const done = new Promise((res, rej) => { finish = res; fail = rej })
    done.catch(() => {})
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x')
      if (u.pathname !== path) { res.writeHead(404).end(); return }
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code')
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE(!!ok))
      clearTimeout(timer); server.close()
      ok ? finish(u.searchParams.get('code')) : fail(new Error(u.searchParams.get('error_description') || u.searchParams.get('error') || 'Sign-in was cancelled or the state did not match'))
    })
    const timer = setTimeout(() => { server.close(); fail(new Error('Sign-in timed out')) }, timeoutMs)
    timer.unref?.()
    server.once('error', (e) => reject(new Error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use; close whatever uses it and try again` : e.message)))
    server.listen(port, host, () => resolve({ redirectUri: `http://${redirectHost}:${server.address().port}${path}`, state, done, cancel: () => { clearTimeout(timer); server.close(); fail(new Error('Cancelled')) } }))
  })
}

module.exports = { pkce, listen }
