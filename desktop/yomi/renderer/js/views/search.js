// 搜索页：限定在当前板块（动画 / 漫画 / 轻小说）内搜索作品；数据源跟随设置里的元数据来源。
import { h, SECTIONS, api, toast, requestRender } from '../core.js'
import { icon } from '../icons.js'
import { C, currentMeta, metaName, sourceBar, workCard, workGridNode, skeletonGrid, errorBlock, fmtCount, friendlyError } from '../catalog.js'
import { registerAutoLoad, resetAutoLoadBlock } from '../autoload.js'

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
    st = C.search[section] = {
      provider, query: '', activeQuery: '', items: [], page: 0, hasMore: false, loading: false,
      searched: false, error: '', moreError: '', total: 0, seq: 0,
    }
  }
  return st
}

function resetSearchState(st) {
  st.seq = (st.seq || 0) + 1 // 让在途请求的响应作废
  st.activeQuery = ''
  st.items = []
  st.page = 0
  st.hasMore = false
  st.searched = false
  st.error = ''
  st.moreError = ''
  st.loading = false
  st.total = 0
}

async function runSearch(section, { append = false } = {}) {
  const st = ensure(section)
  const q = String(st.activeQuery || '').trim()
  if (!q) return
  if (append && (st.loading || !st.hasMore || st.moreError)) return
  const page = append ? st.page + 1 : 0
  const provider = st.provider
  const seq = (st.seq = (st.seq || 0) + 1)
  if (!append) { st.items = []; st.page = 0; st.hasMore = false; st.searched = false; st.error = ''; st.moreError = ''; st.total = 0 }
  else st.moreError = ''
  st.loading = true
  requestRender()
  try {
    const r = await api('catalog:search', { provider, mode: section, query: q, page })
    if (st.seq !== seq) return
    if (st.provider === provider && st.activeQuery.trim() === q) {
      st.items = append ? [...st.items, ...(r.items || [])] : (r.items || [])
      st.page = page
      st.hasMore = !!r.hasMore
      st.total = r.total || st.items.length
      st.searched = true
      st.error = ''
      st.moreError = ''
    }
  } catch (e) {
    if (st.seq !== seq) return
    if (st.provider === provider && st.activeQuery.trim() === q) {
      if (append) st.moreError = friendlyError(e)
      else st.error = friendlyError(e)
      st.searched = true
    }
  }
  st.loading = false
  requestRender()
}

function startSearch(section, q) {
  const st = ensure(section)
  const text = String(q || '').trim()
  if (!text) return
  st.query = text
  st.activeQuery = text
  st.items = []
  st.page = 0
  st.hasMore = false
  st.searched = false
  st.error = ''
  st.moreError = ''
  st.total = 0
  resetAutoLoadBlock()
  runSearch(section)
}

function retry(section) {
  const st = ensure(section)
  st.error = ''
  st.searched = false
  st.moreError = ''
  resetAutoLoadBlock()
  runSearch(section)
}

function moreStatusNode(section, st) {
  if (st.moreError) {
    return h('div', { class: 'dc-more is-error', 'data-auto-load': 'error' },
      h('button', {
        class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'more-retry',
        onclick: () => { st.moreError = ''; resetAutoLoadBlock(); runSearch(section, { append: true }) },
      }, '重试'))
  }
  if (st.loading && st.items.length) {
    return h('div', { class: 'dc-more is-loading', 'data-auto-load': 'loading' },
      h('span', { class: 'dc-spinner', role: 'status', 'aria-label': '正在加载更多' }))
  }
  return null
}

export function searchView(section) {
  const sec = SECTIONS[section]
  const st = ensure(section)
  const shownQuery = String(st.activeQuery || st.query || '').trim()

  registerAutoLoad(`search:${section}:${st.provider}:${st.activeQuery}`, {
    hasMore: () => !!st.hasMore && !!st.activeQuery,
    isLoading: () => st.loading,
    hasError: () => !!st.moreError || !!st.error,
    itemCount: () => st.items.length,
    load: () => runSearch(section, { append: true }),
  })

  const input = h('input', {
    class: 'search-input', type: 'search', autocomplete: 'off', spellcheck: 'false',
    placeholder: `搜索${sec.label}作品…（${metaName(st.provider)}）`, 'aria-label': `搜索${sec.label}作品`,
    value: st.query,
    oninput: (e) => {
      const v = e.target.value
      st.query = v
      if (!v.trim()) {
        // 清空搜索：重置分页与自动加载状态并回到初始提示
        resetSearchState(st)
        resetAutoLoadBlock()
        requestRender()
        try {
          const cur = document.querySelector('.search-input')
          if (cur) cur.focus()
        } catch { /* 忽略 */ }
      }
    },
  })
  const form = h('form', {
    class: 'search-box',
    onsubmit: (e) => {
      e.preventDefault()
      const q = input.value.trim()
      if (!q) { toast(`先输入要搜索的${sec.label}名称`); return }
      startSearch(section, q)
    },
  }, icon('search', 18), input,
  h('button', {
    class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'save-search',
    title: '保存当前搜索条件', onclick: async () => {
      const q = input.value.trim()
      if (!q) { toast('先输入搜索词再保存'); return }
      const cur = Array.isArray(S.settings && S.settings.savedSearches) ? S.settings.savedSearches : []
      if (cur.some((x) => x.q === q && x.mode === section)) { toast('这个搜索条件已经保存过了'); return }
      const next = [{ id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, q, mode: section, provider: st.provider }, ...cur].slice(0, 40)
      try { S.settings = await api('settings:set', { savedSearches: next }); toast(`已保存搜索条件「${q}」`); requestRender() } catch (e) { toast(`保存失败：${friendlyError(e)}`) }
    },
  }, '保存条件'),
  h('button', { class: 'btn btn-accent', type: 'submit', 'data-act': 'do-search' }, '搜索'))

  const savedForSection = (Array.isArray(S.settings && S.settings.savedSearches) ? S.settings.savedSearches : []).filter((x) => x && x.mode === section && x.q)
  const savedBar = savedForSection.length ? h('div', { class: 'sc-saved', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', margin: '8px 0 4px' } },
    h('span', { class: 'sc-suggest-label' }, '保存的搜索：'),
    ...savedForSection.map((x) => h('span', { class: 'chip', style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
      h('button', { type: 'button', style: { border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, font: 'inherit' }, 'data-saved-search': x.q, onclick: () => { input.value = x.q; startSearch(section, x.q) } }, x.q),
      h('button', {
        type: 'button', title: '删除保存的搜索', style: { border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0 0 0 2px', opacity: '.65' },
        onclick: async () => {
          const next = (S.settings.savedSearches || []).filter((y) => y.id !== x.id)
          try { S.settings = await api('settings:set', { savedSearches: next }); requestRender() } catch (e) { toast(friendlyError(e)) }
        },
      }, '×')))) : null

  let body
  if (st.loading && !st.items.length) {
    body = h('div', null, h('p', { class: 'dc-loading' }, `正在从 ${metaName(st.provider)} 搜索「${shownQuery}」…`), skeletonGrid(12))
  } else if (st.error) {
    body = errorBlock(st.error, () => retry(section))
  } else if (st.searched && !st.items.length) {
    const tip = st.provider === 'bangumi'
      ? '换个关键词试试，或者点到发现页逛逛。'
      : '当前数据源用的是外文条目名，试试原名或罗马音（如 Frieren），或把上方数据源切到 Bangumi 用中文名搜。'
    body = h('div', { class: 'empty dc-state' }, icon('search', 22),
      h('div', { class: 'empty-title' }, `没有找到「${shownQuery}」`),
      h('div', { class: 'empty-sub' }, `${metaName(st.provider)} 的${sec.label}里没有匹配结果。${tip}`))
  } else if (st.items.length) {
    const total = st.total || st.items.length
    body = h('div', null,
      h('p', { class: 'sc-count', 'data-count': String(st.items.length) }, `「${shownQuery}」的搜索结果 · ${st.hasMore ? `共 ${fmtCount(total)} 条` : `${st.items.length} 条`}`),
      workGridNode(...st.items.map((c) => workCard(c, { section }))),
      moreStatusNode(section, st))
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
    h('div', { class: 'dc-head' },
      h('h1', { class: 'page-title' }, '搜索'),
      sourceBar()),
    form,
    savedBar,
    body)
}