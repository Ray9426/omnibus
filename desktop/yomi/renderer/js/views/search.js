// 搜索页：限定在当前板块（动画 / 漫画 / 轻小说）内搜索作品；数据源跟随设置里的元数据来源。
import { h, SECTIONS, api, toast, requestRender } from '../core.js'
import { icon } from '../icons.js'
import { C, currentMeta, metaName, sourceBar, workCard, skeletonGrid, errorBlock, fmtCount, friendlyError } from '../catalog.js'

const SUGGEST = {
  bangumi: {
    anime: ['葬送的芙莉莲', '孤独摇滚！', '进击的巨人'],
    manga: ['药屋少女的呢喃', '链锯人', '孤独摇滚！'],
    novel: ['无职转生', '药屋少女的呢喃', '关于我转生变成史莱姆这档事'],
  },
  anilist: {
    anime: ['Frieren', 'Bocchi the Rock', 'Attack on Titan'],
    manga: ['Chainsaw Man', 'Apothecary Diaries', 'Berserk'],
    novel: ['Re:Zero', 'Mushoku Tensei', 'Spice and Wolf'],
  },
  mal: {
    anime: ['Frieren', 'Bocchi the Rock', 'Attack on Titan'],
    manga: ['Chainsaw Man', 'Apothecary Diaries', 'Berserk'],
    novel: ['Re:Zero', 'Mushoku Tensei', 'Spice and Wolf'],
  },
}

function ensure(section) {
  const provider = currentMeta()
  let st = C.search[section]
  if (!st || st.provider !== provider) {
    st = C.search[section] = { provider, query: '', items: [], page: 0, hasMore: false, loading: false, searched: false, error: '', total: 0 }
  }
  return st
}

async function runSearch(section, { append = false } = {}) {
  const st = ensure(section)
  const q = st.query.trim()
  if (!q || st.loading) return
  const page = append ? st.page + 1 : 0
  const provider = st.provider
  st.loading = true
  st.error = ''
  if (!append) { st.items = []; st.page = 0; st.hasMore = false; st.searched = false; st.total = 0 }
  requestRender()
  try {
    const r = await api('catalog:search', { provider, mode: section, query: q, page })
    if (st.provider === provider && st.query.trim() === q) {
      st.items = append ? [...st.items, ...(r.items || [])] : (r.items || [])
      st.page = page
      st.hasMore = !!r.hasMore
      st.total = r.total || st.items.length
      st.searched = true
    }
  } catch (e) {
    if (st.provider === provider && st.query.trim() === q) { st.error = friendlyError(e); st.searched = true }
  }
  st.loading = false
  requestRender()
}

function startSearch(section, q) {
  const st = ensure(section)
  const text = String(q || '').trim()
  if (!text) return
  st.query = text
  st.items = []
  st.page = 0
  st.hasMore = false
  st.searched = false
  st.error = ''
  runSearch(section)
}

function retry(section) {
  const st = ensure(section)
  st.error = ''
  st.searched = false
  runSearch(section)
}

export function searchView(section) {
  const sec = SECTIONS[section]
  const st = ensure(section)

  const input = h('input', {
    class: 'search-input', type: 'search', autocomplete: 'off', spellcheck: 'false',
    placeholder: `搜索${sec.label}作品…（${metaName(st.provider)}）`, 'aria-label': `搜索${sec.label}作品`,
    value: st.query,
    oninput: (e) => { st.query = e.target.value },
  })
  const form = h('form', {
    class: 'search-box',
    onsubmit: (e) => {
      e.preventDefault()
      const q = input.value.trim()
      if (!q) { toast(`先输入要搜索的${sec.label}名称`); return }
      startSearch(section, q)
    },
  }, icon('search', 18), input, h('button', { class: 'btn btn-accent', type: 'submit', 'data-act': 'do-search' }, '搜索'))

  let body
  if (st.loading && !st.items.length) {
    body = h('div', null, h('p', { class: 'dc-loading' }, `正在从 ${metaName(st.provider)} 搜索「${st.query.trim()}」…`), skeletonGrid(12))
  } else if (st.error) {
    body = errorBlock(st.error, () => retry(section))
  } else if (st.searched && !st.items.length) {
    const tip = st.provider === 'bangumi'
      ? '换个关键词试试，或者点到发现页逛逛。'
      : '当前数据源用的是外文条目名，试试原名或罗马音（如 Frieren），或把上方数据源切到 Bangumi 用中文名搜。'
    body = h('div', { class: 'empty dc-state' }, icon('search', 22),
      h('div', { class: 'empty-title' }, `没有找到「${st.query.trim()}」`),
      h('div', { class: 'empty-sub' }, `${metaName(st.provider)} 的${sec.label}里没有匹配结果。${tip}`))
  } else if (st.items.length) {
    const total = st.total || st.items.length
    body = h('div', null,
      h('p', { class: 'sc-count', 'data-count': String(st.items.length) }, `「${st.query.trim()}」的搜索结果 · ${st.hasMore ? `共 ${fmtCount(total)} 条` : `${st.items.length} 条`}`),
      h('div', { class: 'poster-grid' },
        ...st.items.map((c) => workCard(c, { section }))),
      st.hasMore
        ? h('div', { class: 'dc-more' },
          h('button', { class: 'btn btn-soft', type: 'button', 'data-act': 'more', disabled: st.loading, onclick: () => runSearch(section, { append: true }) }, st.loading ? '加载中…' : '加载更多'))
        : null)
  } else {
    const sug = (SUGGEST[st.provider] || SUGGEST.bangumi)[section] || []
    body = h('div', { class: 'sc-start' },
      h('div', { class: 'notice' }, icon('info', 16), h('span', null,
        st.provider === 'bangumi'
          ? `搜索范围限定在「${sec.label}」板块内；当前数据源是 ${metaName(st.provider)}，中文名直接搜就行。`
          : `当前数据源是 ${metaName(st.provider)}，条目多为原名 / 罗马音；中文名搜不到时切到 Bangumi，或点下面的例子试试。`)),
      sug.length
        ? h('div', { class: 'sc-suggest' },
          h('span', { class: 'sc-suggest-label' }, '试试：'),
          ...sug.map((q) => h('button', { class: 'chip', type: 'button', 'data-suggest': q, onclick: () => startSearch(section, q) }, q)))
        : null)
  }

  return h('div', { class: 'page search-page', 'data-view': 'search', 'data-section': section },
    h('p', { class: 'eyebrow' }, `${sec.label} · 搜索`),
    h('div', { class: 'dc-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, '搜索'),
        h('p', { class: 'page-sub' }, `按作品名搜索${sec.label}，结果来自 ${metaName(st.provider)}；点结果进详情，可以直接加入追${section === 'anime' ? '番' : section === 'manga' ? '漫' : '书'}。`)),
      sourceBar()),
    form,
    body)
}