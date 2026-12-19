'use strict'
// 主进程网络出口：Electron 的 net.fetch 走 Chromium 网络栈（会读系统代理），Node 自带的 fetch 不读代理。
// 在纯 Node 测试环境里 require('electron') 拿不到 net，就退回 globalThis.fetch。
function createNetFetch() {
  try {
    const { net } = require('electron')
    if (net && typeof net.fetch === 'function') return (url, opts) => net.fetch(url, opts)
  } catch { /* 非 Electron 环境 */ }
  return (url, opts) => globalThis.fetch(url, opts)
}

module.exports = { createNetFetch }