'use strict'
// 追踪适配层公共工具：统一错误类型、带超时的 JSON 请求、状态/数值处理。

// code: OFFLINE（网络不可用）| AUTH（未登录或令牌失效）| RATE（限流）| NOT_FOUND | HTTP（其它服务端错误）| BAD（参数/返回异常）
class TrackerError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

const STATUSES = ['current', 'planned', 'completed', 'onhold', 'dropped']

const clampInt = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const clampScore = (v) => Math.max(0, Math.min(10, Math.round((Number(v) || 0) * 10) / 10))

function errorMessage(body, fallback) {
  if (!body) return fallback
  if (typeof body === 'string') return body.trim().slice(0, 200) || fallback
  const e = body.error
  if (typeof e === 'string') return e
  if (e && typeof e === 'object') return e.message || e.description || fallback
  return body.title || body.description || body.message || fallback
}

// 发一次请求并按约定解析 JSON；网络错误 → OFFLINE，401/403 → AUTH，429 → RATE，其它非 2xx → HTTP。
// 返回 204/空响应体时为 null。
async function requestJson(fetchImpl, url, { method = 'GET', headers = {}, body, timeout = 12000 } = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeout)
  let res
  try {
    res = await fetchImpl(url, { method, headers, body, signal: ctl.signal })
  } catch {
    throw new TrackerError('网络不可用，连不上服务器', 'OFFLINE')
  } finally {
    clearTimeout(timer)
  }
  const text = await res.text().catch(() => '')
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (res.status === 401 || res.status === 403) throw new TrackerError(errorMessage(data, '登录已失效或没有权限'), 'AUTH')
  if (res.status === 429) throw new TrackerError('请求太频繁，请稍后再试', 'RATE')
  if (res.status === 404) throw new TrackerError(errorMessage(data, '没有找到这个条目'), 'NOT_FOUND')
  if (!res.ok) throw new TrackerError(errorMessage(data, `服务器返回 ${res.status}`), 'HTTP')
  return data
}

// 并发上限为 limit 的 map，结果顺序与输入一致。
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

function chunks(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

module.exports = { TrackerError, STATUSES, clampInt, clampScore, requestJson, errorMessage, mapLimit, chunks }