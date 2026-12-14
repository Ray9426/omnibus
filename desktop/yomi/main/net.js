'use strict'
// 主进程的网络出口。
//
// 为什么不用 Node 自带的 fetch（undici）：undici 完全不读系统代理设置。
// 校园网路由器挂代理时整条出口被路由器接管，直连还能通；换成手机热点后，
// 只有 FlClash / Clash 这类「系统代理」程序在转发，而 undici 依然直连 ——
// 结果 api.bgm.tv 被运营商 DNS 污染到 Facebook 的 IP（2a03:2880:… / 157.240.2.50），
// 所有请求 10 秒超时（UND_ERR_CONNECT_TIMEOUT）。
//
// Electron 的 net.fetch 走 Chromium 网络栈，跟渲染层 <img> 同一条路：
// 系统代理开着就自动走代理，HTTPS 由代理做 CONNECT 隧道并由代理端解析域名，
// 天然绕开本地 DNS 污染。主进程与页面表现一致。
//
// net.fetch 必须在 app ready 之后调用，且不支持 undici 的部分选项（agent 等），
// 所以这里包一层：可用走 net.fetch，出错退回 globalThis.fetch。

let netFetch = null

/**
 * @param {object} [electron] Electron 模块（main.js 传入）
 * @returns {{ fetch: Function, viaProxy: boolean }}
 */
function createNet(electron) {
  const nf = electron && electron.net && typeof electron.net.fetch === 'function' ? electron.net.fetch : null
  netFetch = nf
  if (!nf) return { fetch: (...args) => globalThis.fetch(...args), viaProxy: false }
  return { fetch: (...args) => wrapped(...args), viaProxy: true }
}

/**
 * net.fetch 包一层：
 *  - 补上超时（Chromium 网络栈默认没有请求超时，卡住会挂死整个通道）
 *  - 失败时退回 globalThis.fetch（有些站点 Chromium 栈被证书/策略挡，undici 能通）
 */
async function wrapped(input, init = {}) {
  const signal = init.signal || AbortSignal.timeout(30000)
  try {
    return await netFetch(input, { ...init, signal })
  } catch (e) {
    // net.fetch 对 file:// / data: 这类地址会直接抛，换 undici 再试一次。
    try {
      return await globalThis.fetch(input, { ...init, signal })
    } catch {
      throw e
    }
  }
}

/** 主进程是否已切到 Chromium 网络栈（用于设置页展示与排查）。 */
function viaProxy() {
  return !!netFetch
}

module.exports = { createNet, viaProxy }
