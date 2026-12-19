'use strict'
// 弹幕：三路来源统一成 [{ t, mode, color, text }]
//   1) 源站自带：扩展视频条目带的 danmaku / 弹幕字幕轨（由 api.js ext:stream 透传，解析走 parseLocal）
//   2) 弹弹play 匹配：开放弹幕网络 API v2（签名验证模式：X-AppId / X-Timestamp / X-Signature），需要用户自己的 AppId / AppSecret
//   3) 本地文件：B 站 XML（<d p="时间,模式,字号,颜色,...">文字</d>）或 JSON
const crypto = require('crypto')

const BASE = 'https://api.dandanplay.net'
const MAX_ITEMS = 12000

const mkErr = (code, message) => Object.assign(new Error(message), { code })
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)

// base64(sha256(AppId + Timestamp + Path + AppSecret))
function sign(appId, timestamp, path, appSecret) {
  return crypto.createHash('sha256').update(`${appId}${timestamp}${path}${appSecret}`).digest('base64')
}

function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (m, e) => {
    if (e === 'amp') return '&'
    if (e === 'lt') return '<'
    if (e === 'gt') return '>'
    if (e === 'quot') return '"'
    if (e === 'apos') return "'"
    if (e === 'nbsp') return ' '
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      try { return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : '' } catch { return '' }
    }
    return m
  })
}

function normalizeColor(c) {
  if (typeof c === 'string' && c.trim().startsWith('#')) {
    const hex = c.trim().slice(1)
    const n = parseInt(hex.length === 3 ? hex.split('').map((x) => x + x).join('') : hex.slice(0, 6), 16)
    return Number.isFinite(n) ? n : 16777215
  }
  const n = Number(c)
  return Number.isFinite(n) ? Math.max(0, Math.min(16777215, Math.round(n))) : 16777215
}

// 模式：1~3 滚动；4 底部；5 顶部；其他（B 站 6 逆向 / 7 高级 / 8 代码）统一按滚动处理
function normalizeMode(m) {
  const n = Number(m)
  return n === 4 ? 4 : n === 5 ? 5 : 1
}

function normOne(raw) {
  if (!isObj(raw)) return null
  const t = Number(raw.t != null ? raw.t : raw.time != null ? raw.time : raw.ts)
  if (!Number.isFinite(t) || t < 0 || t > 24 * 3600) return null
  const text = String(raw.text != null ? raw.text : raw.m != null ? raw.m : raw.content != null ? raw.content : raw.msg != null ? raw.msg : '')
    .replace(/[\r\n\t]+/g, ' ').trim().slice(0, 300)
  if (!text) return null
  return { t: Math.round(t * 100) / 100, mode: normalizeMode(raw.mode != null ? raw.mode : raw.type), color: normalizeColor(raw.color), text }
}

// 弹弹play 的评论对象：{ cid, p: "时间,模式,颜色,用户ID", m: "文字" }
function fromDandan(raw) {
  if (!isObj(raw)) return null
  if (typeof raw.p === 'string') {
    const p = raw.p.split(',')
    return normOne({ t: p[0], mode: p[1], color: p[2], text: raw.m != null ? raw.m : raw.text })
  }
  return normOne(raw)
}

function finish(list) {
  const out = (list || []).filter(Boolean).sort((a, b) => a.t - b.t)
  return out.length > MAX_ITEMS ? out.slice(0, MAX_ITEMS) : out
}

function normalizeList(list) {
  return finish((Array.isArray(list) ? list : []).map(fromDandan))
}

function parseXml(xml) {
  const out = []
  const re = /<d\b([^>]*)>([\s\S]*?)<\/d>/gi
  let m
  while ((m = re.exec(xml))) {
    const pm = /\bp\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[1])
    if (!pm) continue
    const raw = (m[2] || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '')
    const text = decodeEntities(raw).trim()
    if (!text) continue
    const parts = (pm[1] || pm[2] || '').split(',')
    // 时间, 模式, 字号, 颜色, 时间戳, 弹幕池, 发送者ID, 弹幕ID
    out.push(normOne({ t: parts[0], mode: parts[1], color: parts[3], text }))
  }
  return finish(out)
}

function parseLocal(content) {
  const text = String(content == null ? '' : content).replace(/^\uFEFF/, '').trim()
  if (!text) throw mkErr('EMPTY', '弹幕文件是空的')
  if (text[0] === '<') {
    const items = parseXml(text)
    if (!items.length) throw mkErr('EMPTY', '这个 XML 里没有找到弹幕（需要 B 站格式的 <d p="…">文字</d>）')
    return { format: 'xml', items }
  }
  let j
  try { j = JSON.parse(text) } catch { throw mkErr('BAD', '无法识别这个弹幕文件（支持 B 站 XML 和 JSON）') }
  let list = null
  if (Array.isArray(j)) list = j
  else if (isObj(j)) {
    if (Array.isArray(j.comments)) list = j.comments
    else if (Array.isArray(j.items)) list = j.items
    else if (Array.isArray(j.danmaku)) list = j.danmaku
  }
  if (!list) throw mkErr('BAD', '这个 JSON 里没有找到弹幕数组（comments / items / 顶层数组）')
  const items = normalizeList(list)
  if (!items.length) throw mkErr('EMPTY', '这个 JSON 里没有可用的弹幕')
  return { format: 'json', items }
}

function createDanmaku({ fetchImpl = globalThis.fetch, getConfig = () => ({}), now = () => Date.now(), ttlMs = 1000 * 60 * 10 } = {}) {
  const cache = new Map() // key -> { exp, val }
  const getCached = (key) => {
    const hit = cache.get(key)
    return hit && hit.exp > now() ? hit.val : undefined
  }
  const setCached = (key, val, ttl = ttlMs) => {
    cache.set(key, { exp: now() + ttl, val })
    if (cache.size > 60) cache.delete(cache.keys().next().value)
    return val
  }
  const config = () => {
    const c = getConfig() || {}
    return { appId: String(c.appId || '').trim(), appSecret: String(c.appSecret || '').trim() }
  }
  const configured = () => {
    const c = config()
    return !!(c.appId && c.appSecret)
  }
  const authHeaders = (path) => {
    const c = config()
    if (!c.appId || !c.appSecret) throw mkErr('DANMAKU_AUTH', '还没有配置弹弹play AppId / AppSecret，请到设置 → 弹幕里填写')
    const ts = Math.floor(now() / 1000)
    return {
      Accept: 'application/json',
      'User-Agent': 'Omnibus-W/0.2',
      'X-AppId': c.appId,
      'X-Timestamp': String(ts),
      'X-Signature': sign(c.appId, ts, path, c.appSecret),
    }
  }

  async function callJson(path, query) {
    const headers = authHeaders(path)
    const url = `${BASE}${path}${query ? `?${query}` : ''}`
    let res
    try {
      res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20000) })
    } catch (e) {
      throw mkErr('OFFLINE', '连不上弹弹play（api.dandanplay.net），检查网络后再试')
    }
    if (!res.ok) {
      let detail = res.headers?.get?.('x-error-message') || ''
      if (!detail && typeof res.text === 'function') {
        try {
          const body = JSON.parse(await res.text())
          detail = body.errorMessage || body.error_description || body.message || ''
        } catch { /* ignore */ }
      }
      if (res.status === 401 || res.status === 403) throw mkErr('DANMAKU_AUTH', `弹弹play 鉴权失败${detail ? `（${detail}）` : `（HTTP ${res.status}）`}，请检查设置里的 AppId / AppSecret`)
      if (res.status === 429) throw mkErr('RATE', '弹弹play 请求太频繁，稍后再试')
      throw new Error(`弹弹play 返回 HTTP ${res.status}${detail ? `（${detail}）` : ''}`)
    }
    try {
      return await res.json()
    } catch {
      throw new Error('弹弹play 返回了无法解析的内容')
    }
  }

  // 按番剧名（+ 集数）搜索弹弹play 的番剧与剧集
  async function search({ title, episode } = {}) {
    const anime = String(title || '').trim()
    if (!anime) throw new Error('请输入要匹配的番剧名')
    const ep = String(episode == null ? '' : episode).trim()
    const key = `search:${anime}|${ep}`
    const hit = getCached(key)
    if (hit) return hit
    const q = `anime=${encodeURIComponent(anime)}${ep ? `&episode=${encodeURIComponent(ep)}` : ''}`
    const j = await callJson('/api/v2/search/episodes', q)
    const items = []
    for (const a of Array.isArray(j?.animes) ? j.animes : []) {
      for (const e of Array.isArray(a.episodes) ? a.episodes : []) {
        items.push({
          animeId: a.animeId, animeTitle: String(a.animeTitle || ''), typeDescription: String(a.typeDescription || ''),
          episodeId: String(e.episodeId), episodeTitle: String(e.episodeTitle || ''),
        })
        if (items.length >= 40) break
      }
      if (items.length >= 40) break
    }
    return setCached(key, { items })
  }

  // 拉某个剧集的弹幕
  async function comments({ episodeId, withRelated = true } = {}) {
    const id = String(episodeId == null ? '' : episodeId).trim()
    if (!/^\d+$/.test(id)) throw new Error('弹弹play 剧集 ID 无效')
    const key = `comments:${id}:${withRelated ? 1 : 0}`
    const hit = getCached(key)
    if (hit) return hit
    const path = `/api/v2/comment/${id}`
    const j = await callJson(path, `withRelated=${withRelated ? 'true' : 'false'}&chConvert=1`)
    const items = normalizeList(j?.comments || [])
    const val = { count: Number(j?.count) || items.length, items }
    return setCached(key, val, 1000 * 60 * 30)
  }

  function local({ content } = {}) {
    const r = parseLocal(content)
    return { count: r.items.length, format: r.format, items: r.items }
  }

  return { configured, search, comments, local }
}

module.exports = { createDanmaku, sign, parseLocal, parseXml, normalizeList, decodeEntities }