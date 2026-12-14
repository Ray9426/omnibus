// AniList 数据的中文化层。
//
// 官方 GraphQL 的 MediaTitle 只有 romaji / english / native / userPreferred 四个字段，
// 没有「中文标题」这一说（schema 里 MediaTitle 就这四个值，UserTitleLanguage 枚举里
// 也没有 CHINESE）。但官方数据里确实带中文，来源有两个：
//   1) synonyms —— 社区录入的别名，AniList 官方 GraphQL 直接返回（CARD 字段里有）
//   2) native —— CN 出品的作品，原生标题就是中文
// 另外还有社区维护的对照表（01_工作进程/zh_titles/ 离线生成），补官方 synonyms 缺的那些。
//
// 显示层走这里，查询参数一律保持英文原值 —— AniList 的 genre_in / format / status
// 只认英文，翻译过的值传过去会查不到东西。
import { ZH_TITLES } from './zh-titles.js'
import { T2S_CHARS, T2S_PHRASES } from './zh-t2s.js'
import { zhGenre, zhFormat, zhStatus, zhSeason, zhSource, zhTag } from './zh-data.js'

export { zhGenre, zhFormat, zhStatus, zhSeason, zhSource, zhTag }

// 汉字（含扩展 A 区），假名单独判 —— 日文名（如「進撃の巨人」）不能当中文。
const CJK = /[㐀-䶿一-鿿]/
const KANA = /[぀-ヿ]/

// 词组优先（长词先替），再逐字。opencc 的词组表只有两百多条，逐条 replace 足够快。
const PHRASE_KEYS = Object.keys(T2S_PHRASES).sort((a, b) => b.length - a.length)

export function toSimplified(s) {
  if (!s) return s
  let out = s
  for (const k of PHRASE_KEYS) {
    if (out.includes(k)) out = out.split(k).join(T2S_PHRASES[k])
  }
  return out.replace(/[㐀-䶿一-鿿]/g, (c) => T2S_CHARS[c] ?? c)
}

// 「咒术回战 咒術迴戰」这种合并串里各段重复时只留一段。
function dedupeSegments(s) {
  if (!s.includes(' ')) return s
  const parts = s.split(' ').filter(Boolean)
  if (parts.length < 2) return s
  const uniq = [...new Set(parts)]
  return uniq.length === 1 ? uniq[0] : s
}

// 某个作品的中文标题；查不到返回空串。
export function zhTitleOf(m) {
  if (!m) return ''
  // 社区表按 AniList id 索引。只认数字 id —— MAL / MangaBaka 的 id 是 'meta-xxx' 字符串，
  // 源站条目的 id 是 'src:...'，都不能拿来查这张表（字符串 '113415' 会误命中数字键）。
  if (typeof m.id === 'number' && ZH_TITLES[m.id]) return ZH_TITLES[m.id]

  // 官方 synonyms 里的中文：含汉字、不含假名。已经是简体的优先，其次取最长的（信息最全）。
  let best = null
  for (const raw of m.synonyms || []) {
    if (!raw || !CJK.test(raw) || KANA.test(raw)) continue
    const simp = dedupeSegments(toSimplified(raw).trim())
    if (!simp || !CJK.test(simp)) continue
    const wasSimplified = simp === raw.trim()
    if (!best || (wasSimplified && !best.wasSimplified) || (wasSimplified === best.wasSimplified && simp.length > best.text.length)) {
      best = { text: simp, wasSimplified }
    }
  }
  if (best) return best.text

  // CN 出品的作品，native 就是中文（简体或繁体）。
  if (m.countryOfOrigin === 'CN') {
    const nat = m.title?.native
    if (nat && CJK.test(nat) && !KANA.test(nat)) return toSimplified(nat).trim()
  }
  return ''
}

// Bangumi 的 summary 有 20%（书籍）/ 3%（动画）是日文原文 —— 中文环境下显示日文正文
// 比没有正文更糟。判据：假名数量明显多于汉字就判为日文。
const KANA_ALL = /[\u3040-\u30FF]/g
const HAN_ALL = /[\u3400-\u9FFF]/g

// 一段文本是不是「日文原文」：假名 >= 12 个且明显多于汉字，或整段没有汉字却有假名。
export function isJapanese(text) {
  if (!text) return false
  const kana = (text.match(KANA_ALL) || []).length
  const han = (text.match(HAN_ALL) || []).length
  if (!kana) return false
  if (!han) return true
  return kana >= 12 && kana > han
}

// 该显示的简介：日文原文返回空串（调用方回落到英文/占位），其余原样。
export function zhDescription(text) {
  return isJapanese(text) ? '' : (text || '')
}

// 详情页的「其他名称」表：中文名排最前，再列官方各语言标题。
export function zhAltTitles(m) {
  const out = []
  const zh = zhTitleOf(m)
  if (zh) out.push(['中文', zh])
  const t = m.title || {}
  if (t.romaji) out.push(['Romaji', t.romaji])
  if (t.english) out.push(['English', t.english])
  if (t.native) out.push(['Native', t.native])
  for (const s of m.synonyms || []) if (s) out.push(['别名', s])
  const seen = new Set()
  return out.filter(([, v]) => v && !(seen.has(v) ? true : (seen.add(v), false)))
}
