// 最小 DOM 桩：只为验证 i18n 改写后的渲染输出是否为中文。
// 用法：node tools/check-i18n-render.mjs
class Elem {
  constructor(tag) {
    this.tagName = tag.toUpperCase()
    this.children = []
    this.attrs = {}
    this.style = {}
    this._text = ''
    this.className = ''
  }
  append(...kids) {
    for (const k of kids) this.children.push(k)
  }
  replaceChildren(...kids) {
    this.children = kids
  }
  setAttribute(k, v) { this.attrs[k] = v }
  getAttribute(k) { return this.attrs[k] }
  addEventListener() {}
  remove() {}
  get textContent() {
    if (this.children.length === 0) return this._text
    return this._text + this.children.map((c) => (c && c.textContent) || '').join('')
  }
  set textContent(v) { this._text = String(v); this.children = [] }
  get innerHTML() { return this._text }
  set innerHTML(v) { this._text = String(v) }
  querySelectorAll() { return [] }
  querySelector() { return null }
  closest() { return null }
  getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } }
  get offsetWidth() { return 0 }
  get offsetHeight() { return 0 }
  get scrollTop() { return 0 }
  set scrollTop(v) {}
}

globalThis.document = {
  createElement: (tag) => new Elem(tag),
  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  body: new Elem('body'),
  documentElement: new Elem('html'),
  addEventListener: () => {},
}
globalThis.window = {
  deepsync: { platform: 'win32', mediaBase: '', zipBase: '' },
  addEventListener: () => {},
  dispatchEvent: () => {},
  innerWidth: 1280,
  innerHeight: 800,
}
globalThis.location = { hash: '', replace: () => {} }
globalThis.localStorage = { getItem: () => null, setItem: () => {} }
globalThis.sessionStorage = { getItem: () => null, setItem: () => {} }
try { Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: () => {} } }, configurable: true }) } catch (e) {}
globalThis.CustomEvent = class { constructor(t) { this.type = t } }
globalThis.Event = class { constructor(t) { this.type = t } }
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
globalThis.MutationObserver = class { observe() {} disconnect() {} }
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
globalThis.IntersectionObserver = class { observe() {} disconnect() {} }

const { h } = await import('../renderer/js/core.js')
const { t } = await import('../renderer/js/i18n/index.js')

// 1) h() 的文本子节点应已译
const samples = [
  ['Home', '主页'],
  ['Settings', '设置'],
  ['Extensions', '扩展'],
  ['Library', '书架'],
  ['Favourites', '收藏'],
  ['Search', '搜索'],
  ['Nothing here yet', '这里还什么都没有'],
]
let bad = 0
for (const [en, zh] of samples) {
  const el = h('h3', null, t(en))
  const got = el.textContent
  const ok = got === zh
  if (!ok) bad++
  console.log(`${ok ? 'OK  ' : 'FAIL'}  ${JSON.stringify(en).padEnd(22)} -> ${JSON.stringify(got)}`)
}

// 2) 属性位应已译
const el2 = h('button', { 'aria-label': t('Back'), title: t('Copy link') }, 'x')
console.log('attr aria-label =', JSON.stringify(el2.getAttribute('aria-label')))
console.log('attr title       =', JSON.stringify(el2.getAttribute('title')))
if (el2.getAttribute('aria-label') !== '返回') bad++

// 3) 数据不应被翻译：模拟漫画标题
const mangaTitle = 'All'
const el3 = h('b', null, mangaTitle)
console.log('data passthrough =', JSON.stringify(el3.textContent), '(应为 "All"，未被误译)')
if (el3.textContent !== 'All') bad++

// 4) 未收录的英文原样返回
const el4 = h('p', null, t('A Totally Untranslated String'))
console.log('untranslated passthrough =', JSON.stringify(el4.textContent))
if (el4.textContent !== 'A Totally Untranslated String') bad++

console.log(bad === 0 ? '\n渲染层 i18n 验证通过' : `\n有 ${bad} 项失败`)
process.exit(bad === 0 ? 0 : 1)
