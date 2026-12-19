'use strict'
// 纯文本小说（.txt）读取与章节拆分，零依赖：UTF-8 / UTF-16 / GBK 自动识别，按「第 X 章」等标题切章。
const fs = require('fs')
const path = require('path')

const cache = new Map() // file -> { mtimeMs, size, text, chapters, title }

function decode(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2))
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2))
  const utf8 = buf.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8.replace(/^\uFEFF/, '')
  try {
    return new TextDecoder('gbk').decode(buf)
  } catch {
    return utf8.replace(/^\uFEFF/, '')
  }
}

const CHAPTER_RE = /^[ \t\u3000]*(第[0-9０-９零一二三四五六七八九十百千万两〇]{1,12}[章节回卷部篇集][^\n]{0,48}|Chapter\s+\d+[^\n]{0,60}|序章[^\n]{0,30}|楔子[^\n]{0,30}|引子[^\n]{0,30}|尾声[^\n]{0,30}|后记[^\n]{0,30})[ \t\u3000]*$/gim

function cleanTitle(file) {
  return path.basename(file).replace(/\.txt$/i, '').replace(/[_.]+/g, ' ').trim() || path.basename(file)
}

function parseChapters(text) {
  const marks = []
  CHAPTER_RE.lastIndex = 0
  let m
  while ((m = CHAPTER_RE.exec(text))) {
    const title = m[1].replace(/\s+/g, ' ').trim()
    marks.push({ start: m.index, title })
    if (marks.length > 5000) break
  }
  if (marks.length >= 2) {
    return marks.map((mk, i) => ({
      index: i,
      title: mk.title,
      start: i === 0 ? 0 : mk.start,
      end: i + 1 < marks.length ? marks[i + 1].start : text.length,
      heading: mk.title,
    }))
  }
  return [{ index: 0, title: '全文', start: 0, end: text.length, heading: '' }]
}

function load(file, { fresh = false } = {}) {
  const st = fs.statSync(file)
  const hit = cache.get(file)
  if (!fresh && hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit
  const buf = fs.readFileSync(file)
  const text = decode(buf).replace(/\r\n?/g, '\n')
  const entry = { mtimeMs: st.mtimeMs, size: st.size, text, chapters: parseChapters(text), title: cleanTitle(file) }
  cache.set(file, entry)
  if (cache.size > 8) cache.delete(cache.keys().next().value)
  return entry
}

function openTxt(file) {
  const b = load(file)
  return {
    title: b.title,
    author: '',
    chapters: b.chapters.map((c) => ({ index: c.index, title: c.title, href: `txt:${c.index}` })),
  }
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function chapterHtml(file, index) {
  const b = load(file)
  const c = b.chapters[Number(index)]
  if (!c) throw new Error('没有这个章节')
  let body = b.text.slice(c.start, c.end)
  if (c.heading) body = body.replace(c.heading, '').replace(/^\n+/, '')
  const lines = body.split(/\n+/).map((x) => x.trim()).filter(Boolean)
  const html = lines.map((line) => `<p>${esc(line)}</p>`).join('\n')
  return { title: c.title, html: html || '<p>（本章没有正文）</p>' }
}

module.exports = { openTxt, chapterHtml, load }