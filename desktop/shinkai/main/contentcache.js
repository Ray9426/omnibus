'use strict'
// 持久化内容缓存 —— 让「第二次点进来立刻出内容」成立。
//
// 为什么不用 store.cache（TtlCache）：那是给 API 响应做去重的内存缓存，
// 进程重启就没了，而且只有一个扁平命名空间，没法在设置页里「分开管理各个项目的缓存」。
//
// 这里做的是**内容缓存**：
//   - 按「项目」分桶（home / detail / search / schedule / collections / episodes / image）
//   - 落盘到 cache-v2.json，重启后仍在
//   - 每条带 TTL，过期后仍可作为「陈旧兜底」返回（stale-while-revalidate 的下半段）
//   - 统计每桶的条目数与占用字节，供设置页展示与单独清除
//
// 读取策略（stale-while-revalidate）：
//   命中且未过期 → 立即返回缓存，后台异步刷新（网络可以慢一步到）
//   命中但已过期 → 立即返回陈旧缓存，同时后台刷新
//   未命中       → 阻塞等网络（第一次访问没有缓存，只能等）
const fs = require('fs')
const path = require('path')

const MIN = 60 * 1000

// 缓存分桶。id 用于 API，label 是设置页显示的名字。
const BUCKETS = [
  { id: 'home', label: '首页列表', desc: '主页的横幅与各行内容' },
  { id: 'detail', label: '作品详情', desc: '详情页的数据（简介、评分、标签）' },
  { id: 'search', label: '搜索结果', desc: '搜索与筛选的查询结果' },
  { id: 'schedule', label: '日程与更新', desc: '每周播出表与最近更新' },
  { id: 'collections', label: '收藏盒', desc: '你的收藏列表' },
  { id: 'episodes', label: '章节列表', desc: '各作品的章节与剧集' },
  { id: 'image', label: '封面图片', desc: '封面图的本地副本' },
]
const BUCKET_IDS = BUCKETS.map((b) => b.id)

// 每桶的默认存活时间
const TTL = {
  home: 6 * 60 * MIN,
  detail: 24 * 60 * MIN,
  search: 30 * MIN,
  schedule: 60 * MIN,
  collections: 10 * MIN,
  episodes: 6 * 60 * MIN,
  image: 30 * 24 * 60 * MIN,
}

class ContentCache {
  constructor(dir, { maxPerBucket = 300 } = {}) {
    this.dir = dir
    this.file = path.join(dir, 'cache-v2.json')
    this.maxPerBucket = maxPerBucket
    this.buckets = new Map(BUCKET_IDS.map((id) => [id, new Map()]))
    this.dirty = false
    this._inflight = new Set()
    this._load()
  }

  _load() {
    let raw
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
    } catch {
      return
    }
    for (const id of BUCKET_IDS) {
      const entries = raw?.[id]
      if (!Array.isArray(entries)) continue
      const m = this.buckets.get(id)
      for (const e of entries) {
        if (!e || typeof e.k !== 'string') continue
        m.set(e.k, { v: e.v, exp: e.exp || 0, at: e.at || 0 })
      }
    }
  }

  _flush() {
    if (!this.dirty) return
    this.dirty = false
    const out = {}
    for (const id of BUCKET_IDS) {
      out[id] = [...this.buckets.get(id).entries()].map(([k, e]) => ({ k, v: e.v, exp: e.exp, at: e.at }))
    }
    try {
      const tmp = this.file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(out))
      fs.renameSync(tmp, this.file)
    } catch {}
  }

  flush() {
    this._flush()
  }

  /**
   * 取一条。
   * @param {string} bucket 分桶 id
   * @param {string} key   缓存键
   * @param {{ allowStale?: boolean }} opts allowStale=true 时过期条目也返回
   * @returns {{ value: any, expired: boolean, at: number } | undefined}
   */
  get(bucket, key, { allowStale = false } = {}) {
    const m = this.buckets.get(bucket)
    if (!m) return undefined
    const e = m.get(key)
    if (!e) return undefined
    const expired = e.exp > 0 && e.exp < Date.now()
    if (expired && !allowStale) return undefined
    return { value: e.v, expired, at: e.at }
  }

  set(bucket, key, value, ttl) {
    const m = this.buckets.get(bucket)
    if (!m) return
    m.delete(key)
    const life = ttl ?? TTL[bucket] ?? 60 * MIN
    m.set(key, { v: value, exp: Date.now() + life, at: Date.now() })
    while (m.size > this.maxPerBucket) m.delete(m.keys().next().value)
    this.dirty = true
  }

  delete(bucket, key) {
    const m = this.buckets.get(bucket)
    if (!m) return false
    const ok = m.delete(key)
    if (ok) this.dirty = true
    return ok
  }

  /** 整桶清除 */
  clearBucket(bucket) {
    const m = this.buckets.get(bucket)
    if (!m) return 0
    const n = m.size
    m.clear()
    this.dirty = true
    return n
  }

  /** 全清 */
  clearAll() {
    let n = 0
    for (const id of BUCKET_IDS) n += this.clearBucket(id)
    return n
  }

  /** 每桶的条目数与占用字节数（设置页缓存管理用） */
  stats() {
    const out = []
    for (const b of BUCKETS) {
      const m = this.buckets.get(b.id)
      let bytes = 0
      let oldest = 0
      let newest = 0
      for (const e of m.values()) {
        try {
          bytes += Buffer.byteLength(JSON.stringify(e.v) || '', 'utf8')
        } catch {
          bytes += 0
        }
        if (e.at) {
          if (!oldest || e.at < oldest) oldest = e.at
          if (e.at > newest) newest = e.at
        }
      }
      out.push({ ...b, entries: m.size, bytes, oldest, newest })
    }
    return out
  }

  /**
   * stale-while-revalidate 包装：先给缓存（有过期也先给），再在后台刷新。
   * @param {string} bucket
   * @param {string} key
   * @param {() => Promise<any>} fetcher 取网络的函数
   * @param {{ ttl?: number }} opts
   * @returns {Promise<{ value: any, fromCache: boolean }>}
   */
  async swr(bucket, key, fetcher, { ttl } = {}) {
    const hit = this.get(bucket, key, { allowStale: true })
    if (hit) {
      // 命中：立即返回缓存，同时后台刷新。刷新完成后下次进页面就是新的。
      this.refresh(bucket, key, fetcher, { ttl })
      return { value: hit.value, fromCache: true }
    }
    // 未命中：第一次访问，只能等网络
    const value = await fetcher()
    this.set(bucket, key, value, ttl)
    return { value, fromCache: false }
  }

  refresh(bucket, key, fetcher, { ttl, onDone } = {}) {
    // 同一个 key 不重复起刷新
    if (this._inflight.has(key)) return
    this._inflight.add(key)
    Promise.resolve()
      .then(fetcher)
      .then((v) => {
        this.set(bucket, key, v, ttl)
        try { onDone?.(v) } catch {}
      })
      .catch(() => {})
      .finally(() => {
        this._inflight.delete(key)
        this._flush()
      })
  }
}
module.exports = { ContentCache, BUCKETS, BUCKET_IDS, TTL }
