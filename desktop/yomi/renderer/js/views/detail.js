// 作品详情页：简介 / 评分 / 信息 / 角色 / 制作 / 关联条目 / 章节 / 短评 + 加入我的追番。
// 数据来自当前元数据源；不同来源给多少字段就用多少（AniList 没有章节与短评，MAL 只有基础资料，会显示说明）。
import { h, api, toast, requestRender, go } from '../core.js'
import { icon } from '../icons.js'
import { D, loadLibrary, friendlyError, statusLabel, unitLabel } from '../data.js'
import { C, metaName, fmtScore, fmtCount, modeLabel, trackLabel, unitOf } from '../catalog.js'

// 每个详情页的临时界面状态：展开与否、已展开了哪些章节简介
const UI = {} // key → { summary: false, chars: false, staff: false, eps: false, openEps: Set }
function uiOf(key) {
  if (!UI[key]) UI[key] = { summary: false, chars: false, staff: false, eps: false, openEps: new Set() }
  return UI[key]
}

const keyOf = (route) => `${route.section}|${route.provider}|${route.id}`

async function loadDetail(route) {
  const key = keyOf(route)
  let st = C.detail[key]
  if (st && (st.loading || st.data)) return
  if (!st) st = C.detail[key] = { loading: true, data: null, error: '' }
  st.loading = true
  st.error = ''
  requestRender()
  try {
    const data = await api('catalog:detail', { provider: route.provider, mode: route.section, id: route.id })
    st.data = data
  } catch (e) {
    st.error = friendlyError(e)
  }
  st.loading = false
  requestRender()
}

function retryDetail(route) {
  const key = keyOf(route)
  const st = C.detail[key]
  if (st) { st.error = ''; st.loading = false; st.data = null }
  loadDetail(route)
}

function libraryMatch(d) {
  return (D.items || []).find((i) => i.mode === d.mode && (
    (i.ids && i.ids[d.provider] != null && String(i.ids[d.provider]) === String(d.id)) ||
    (i.src === d.provider && String(i.mediaId) === String(d.id)))) || null
}

async function addToLibrary(d) {
  try {
    await api('lib:save', {
      mode: d.mode, src: d.provider, mediaId: String(d.id),
      title: d.title, titleNative: (d.titleAlt && d.titleAlt[0]) || '', cover: d.cover || '',
      total: d.total || 0, status: 'current',
    })
    await loadLibrary()
    toast(`已加入${trackLabel(d.mode)}（在看）`)
    requestRender()
  } catch (e) {
    toast(`加入失败：${friendlyError(e)}`)
  }
}

// 开始观看 / 继续观看（或 开始阅读 / 继续阅读）：本地库里没有就先悄悄加入，再跳到播放 / 阅读页
async function openPlay(d) {
  try {
    if (!libraryMatch(d)) {
      await api('lib:save', {
        mode: d.mode, src: d.provider, mediaId: String(d.id),
        title: d.title, titleNative: (d.titleAlt && d.titleAlt[0]) || '', cover: d.cover || '',
        total: d.total || 0, status: 'current',
      })
      await loadLibrary()
    }
    const act = d.mode === 'anime' ? 'watch' : 'read'
    go(`#/${d.mode}/${act}/${d.provider}/${encodeURIComponent(d.id)}`)
  } catch (e) {
    toast(`打开失败：${friendlyError(e)}`)
  }
}

function playLabel(d, libItem) {
  const unit = unitLabel(d.mode)
  const resume = libItem && libItem.resume
  if (d.mode === 'anime') {
    if (resume && resume.ep != null) return `继续观看 · 第 ${resume.ep + 1} ${unit}`
    if (libItem && libItem.progress > 0 && (!libItem.total || libItem.progress < libItem.total)) return `继续观看 · 第 ${libItem.progress + 1} ${unit}`
    return '开始观看'
  }
  if (resume && resume.ch != null) return `继续阅读 · 第 ${resume.ch + 1} ${unit}`
  if (libItem && libItem.progress > 0 && (!libItem.total || libItem.progress < libItem.total)) return `继续阅读 · 第 ${libItem.progress + 1} ${unit}`
  return '开始阅读'
}

async function loadMoreComments(route, d) {
  const c = d.comments
  if (!c || c.loadingMore || !c.hasMore) return
  c.loadingMore = true
  requestRender()
  try {
    const r = await api('catalog:comments', { provider: route.provider, id: route.id, page: (c.page || 1) + 1 })
    c.items = [...(c.items || []), ...(r.items || [])]
    c.page = r.page || (c.page || 1) + 1
    c.hasMore = !!r.hasMore
  } catch (e) {
    toast(`加载短评失败：${friendlyError(e)}`)
  }
  c.loadingMore = false
  requestRender()
}

function backLink(route) {
  return h('div', { class: 'dt-top' },
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'back', onclick: () => { if (history.length > 1) history.back(); else location.hash = `#/${route.section}/discover` } },
      h('span', null, '← 返回')),
    h('span', { class: 'dt-top-crumb' }, `${modeLabel(route.section)} · 作品详情`))
}

function loadingView(route) {
  return h('div', { class: 'page detail-page', 'data-view': 'detail', 'data-state': 'loading' },
    backLink(route),
    h('section', { class: 'card dt-hero dt-hero-loading' },
      h('div', { class: 'dt-cover poster-ph' }),
      h('div', { class: 'dt-info' },
        h('div', { class: 'sk w35' }),
        h('div', { class: 'sk w70', style: { height: '22px' } }),
        h('div', { class: 'sk w60' }),
        h('div', { class: 'sk w45' }),
        h('p', { class: 'dc-loading', style: { marginTop: '6px' } }, `正在从 ${metaName(route.provider)} 加载详情…（首次打开要连一下${metaName(route.provider)}，可能要几秒）`))))
}

function errorView(route, message) {
  return h('div', { class: 'page detail-page', 'data-view': 'detail', 'data-state': 'error' },
    backLink(route),
    h('div', { class: 'empty dc-state' }, icon('info', 22),
      h('div', { class: 'empty-title' }, '详情加载失败'),
      h('div', { class: 'empty-sub' }, message || '网络异常，稍后再试'),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'retry', onclick: () => retryDetail(route) }, '重试')))
}

function heroBlock(d, route) {
  const libItem = libraryMatch(d)
  const added = !!libItem
  const trackHref = `#/${d.mode}/track`
  const scoreBits = []
  if (d.scoreCount) scoreBits.push(h('span', { class: 'dt-score-meta' }, `${fmtCount(d.scoreCount)} 人评分`))
  if (d.rank) scoreBits.push(h('span', { class: 'dt-score-meta dt-rank' }, `排名 #${d.rank}`))
  if (d.date) scoreBits.push(h('span', { class: 'dt-score-meta' }, d.date))
  if (d.total) scoreBits.push(h('span', { class: 'dt-score-meta' }, `共 ${d.total} ${unitOf(d.mode)}`))

  const playBtn = h('button', { class: 'btn btn-accent', type: 'button', 'data-act': 'watch', onclick: () => openPlay(d) },
    icon('play', 16), h('span', null, playLabel(d, libItem)))
  const actions = h('div', { class: 'dt-actions' },
    playBtn,
    added
      ? [
        h('span', { class: 'dt-added', 'data-added': '1' }, icon('check', 16), h('span', null, `已在${trackLabel(d.mode)} · ${statusLabel(libItem.status, d.mode)}`)),
        h('a', { class: 'btn btn-soft btn-sm', href: trackHref }, h('span', null, '去追踪页 →')),
      ]
      : h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'add-lib', onclick: () => addToLibrary(d) },
        icon('plus', 16), h('span', null, `加入${trackLabel(d.mode)}`)),
    d.sourceUrl
      ? h('button', {
        class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'open-source',
        onclick: () => api('app:openExternal', { url: d.sourceUrl }).catch(() => toast('打不开外部链接')),
      }, h('span', null, `在 ${metaName(d.provider)} 打开 ↗`))
      : null)

  return h('section', { class: 'card dt-hero' },
    h('div', { class: 'dt-cover' },
      h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(d.title || '?').slice(0, 1)),
      d.cover ? h('img', { src: d.cover, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null),
    h('div', { class: 'dt-info' },
      h('div', { class: 'dt-kicker' }, `${metaName(d.provider)} · ${modeLabel(d.mode)}${d.platform && d.platform !== modeLabel(d.mode) ? ` · ${d.platform}` : ''}`),
      h('h1', { class: 'dt-title' }, d.title),
      d.titleAlt && d.titleAlt.length ? h('div', { class: 'dt-alt' }, d.titleAlt.join(' / ')) : null,
      h('div', { class: 'dt-score-row' },
        d.score != null
          ? [h('span', { class: 'dt-score' }, fmtScore(d.score)), h('span', { class: 'dt-score-max' }, '/ 10')]
          : h('span', { class: 'dt-score-none' }, '暂无评分'),
        ...scoreBits),
      d.tags && d.tags.length
        ? h('div', { class: 'dt-tags' }, ...d.tags.slice(0, 14).map((t) => h('span', { class: 'dt-tag' }, t.count ? `${t.name} ${fmtCount(t.count)}` : t.name)))
        : null,
      actions,
      d.note ? h('div', { class: 'notice dt-note' }, icon('info', 16), h('span', null, d.note)) : null))
}

function summaryBlock(d, ui) {
  const text = (d.summary || '').trim() || '暂无简介。'
  const long = text.length > 170 || text.split('\n').length > 4
  const open = !!ui.summary
  return h('section', { class: 'dt-sec' },
    h('h2', { class: 'dt-h2' }, '简介'),
    h('p', { class: 'dt-summary' + (long && !open ? ' is-clamp' : '') }, text),
    long
      ? h('button', { class: 'dt-more-btn', type: 'button', 'data-act': 'toggle-summary', onclick: () => { ui.summary = !open; requestRender() } }, open ? '收起' : '展开全部')
      : null)
}

function infoBlock(d) {
  const list = d.info || []
  if (!list.length) return null
  return h('section', { class: 'dt-sec' },
    h('h2', { class: 'dt-h2' }, '信息'),
    h('dl', { class: 'dt-grid' }, ...list.map((x) => h('div', { class: 'dt-kv' },
      h('dt', null, x.label),
      h('dd', null, x.value)))))
}

function charsBlock(d, ui) {
  const all = d.characters || []
  if (!all.length) return null
  const limit = 12
  const open = !!ui.chars
  const list = open ? all : all.slice(0, limit)
  const total = d.characterTotal || all.length
  return h('section', { class: 'dt-sec' },
    h('div', { class: 'dt-h2-row' },
      h('h2', { class: 'dt-h2' }, '角色'),
      h('span', { class: 'dt-h2-note' }, `共 ${total} 位${total > all.length ? `，展示前 ${all.length} 位` : ''}`)),
    h('div', { class: 'dt-chars' }, ...list.map((c) => h('div', { class: 'dt-char' },
      h('div', { class: 'dt-avatar' },
        h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(c.name || '?').slice(0, 1)),
        c.image ? h('img', { src: c.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null),
      h('div', { class: 'dt-char-meta' },
        h('div', { class: 'dt-char-name' }, c.name),
        c.relation ? h('span', { class: 'dt-char-role' }, c.relation) : null,
        c.actors && c.actors.length ? h('div', { class: 'dt-char-cv' }, `CV ${c.actors.map((a) => a.name).join(' / ')}`) : null)))),
    all.length > limit
      ? h('button', { class: 'dt-more-btn', type: 'button', 'data-act': 'toggle-chars', onclick: () => { ui.chars = !open; requestRender() } }, open ? '收起' : `展开全部 ${all.length} 位`)
      : null)
}

function staffBlock(d, ui) {
  const all = d.staff || []
  if (!all.length) return null
  const limit = 12
  const open = !!ui.staff
  const list = open ? all : all.slice(0, limit)
  const total = d.staffTotal || all.length
  return h('section', { class: 'dt-sec' },
    h('div', { class: 'dt-h2-row' },
      h('h2', { class: 'dt-h2' }, '制作人员'),
      h('span', { class: 'dt-h2-note' }, `共 ${total} 人${total > all.length ? `，展示前 ${all.length} 人` : ''}`)),
    h('div', { class: 'dt-staff' }, ...list.map((p) => h('div', { class: 'dt-staff-row' },
      h('span', { class: 'dt-staff-name' }, p.name),
      h('span', { class: 'dt-staff-role' }, p.relation)))),
    all.length > limit
      ? h('button', { class: 'dt-more-btn', type: 'button', 'data-act': 'toggle-staff', onclick: () => { ui.staff = !open; requestRender() } }, open ? '收起' : `展开全部 ${all.length} 人`)
      : null)
}

function relationsBlock(d, route) {
  const list = d.relations || []
  if (!list.length) return null
  return h('section', { class: 'dt-sec' },
    h('h2', { class: 'dt-h2' }, '关联条目'),
    h('div', { class: 'dt-rels' }, ...list.map((r) => {
      const mode = r.mode === 'anime' ? 'anime' : r.mode === 'nav' ? 'anime' : (r.mode === 'novel' ? 'novel' : (route.section === 'novel' ? 'novel' : 'manga'))
      const href = `#/${mode}/work/${r.provider || d.provider}/${encodeURIComponent(r.id)}`
      return h('a', { class: 'dt-rel', href, title: r.title },
        h('div', { class: 'dt-rel-cover' },
          h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(r.title || '?').slice(0, 1)),
          r.cover ? h('img', { src: r.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null),
        h('div', { class: 'dt-rel-meta' },
          r.relation ? h('span', { class: 'dt-rel-badge' }, r.relation) : null,
          h('div', { class: 'dt-rel-title' }, r.title)))
    })))
}

function episodesBlock(d, ui) {
  const all = d.episodes || []
  if (!all.length) return null
  const limit = 8
  const open = !!ui.eps
  const list = open ? all : all.slice(0, limit)
  const total = d.episodeTotal || all.length
  return h('section', { class: 'dt-sec' },
    h('div', { class: 'dt-h2-row' },
      h('h2', { class: 'dt-h2' }, '章节'),
      h('span', { class: 'dt-h2-note' }, `共 ${total} ${unitLabel(d.mode)}${total > all.length ? `，展示前 ${all.length} ${unitLabel(d.mode)}` : ''}`)),
    h('div', { class: 'dt-eps' }, ...list.map((e) => {
      const hasDesc = !!e.desc
      const showDesc = hasDesc && ui.openEps.has(e.id)
      return h('div', { class: 'dt-ep' + (showDesc ? ' is-open' : ''), 'data-ep': String(e.sort) },
        h('button', {
          class: 'dt-ep-row', type: 'button', disabled: !hasDesc,
          onclick: () => { if (!hasDesc) return; if (showDesc) ui.openEps.delete(e.id); else ui.openEps.add(e.id); requestRender() },
        },
        h('span', { class: 'dt-ep-no' }, String(e.sort).padStart(2, '0')),
        h('span', { class: 'dt-ep-title' }, e.title, e.titleAlt ? h('span', { class: 'dt-ep-alt' }, `　${e.titleAlt}`) : null),
        h('span', { class: 'dt-ep-date' }, e.airDate || ''),
        hasDesc ? h('span', { class: 'dt-ep-caret' }, showDesc ? '▾' : '▸') : null),
        showDesc ? h('div', { class: 'dt-ep-desc' }, e.desc) : null)
    })),
    all.length > limit
      ? h('button', { class: 'dt-more-btn', type: 'button', 'data-act': 'toggle-eps', onclick: () => { ui.eps = !open; requestRender() } }, open ? '收起' : `展开全部 ${all.length} ${unitLabel(d.mode)}`)
      : null)
}

function commentsBlock(d, route) {
  const c = d.comments
  if (!c || (!(c.items && c.items.length) && !c.note)) return null
  const list = c.items || []
  return h('section', { class: 'dt-sec' },
    h('div', { class: 'dt-h2-row' },
      h('h2', { class: 'dt-h2' }, '短评'),
      h('span', { class: 'dt-h2-note' }, c.note ? '' : `来自 Bangumi 网页版${c.totalPages ? ` · 共 ${c.totalPages} 页` : ''} · 已加载 ${list.length} 条`)),
    c.note ? h('p', { class: 'dt-muted' }, c.note) : null,
    list.length
      ? h('div', { class: 'dt-comments' }, ...list.map((x) => h('article', { class: 'dt-comment' },
        h('div', { class: 'dt-c-avatar' },
          h('span', { class: 'wk-letter', 'aria-hidden': 'true' }, String(x.user || '?').slice(0, 1)),
          x.avatar ? h('img', { src: x.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none' } }) : null),
        h('div', { class: 'dt-c-main' },
          h('div', { class: 'dt-c-head' },
            h('span', { class: 'dt-c-user' }, x.user || '匿名'),
            x.stars ? h('span', { class: 'dt-c-stars', title: `${x.stars} / 10` }, '★', h('span', null, ` ${x.stars}`)) : null,
            x.status ? h('span', { class: 'dt-c-status' }, x.status) : null,
            h('span', { class: 'dt-c-time' }, (x.time || '').replace(/^\s+/, ''))),
          h('p', { class: 'dt-c-text' }, x.text)))))
      : null,
    c.hasMore
      ? h('div', { class: 'dc-more' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'more-comments', disabled: !!c.loadingMore, onclick: () => loadMoreComments(route, d) }, c.loadingMore ? '加载中…' : '加载更多短评'))
      : null)
}

export function detailView(route) {
  const key = keyOf(route)
  let st = C.detail[key]
  if (!st) {
    loadDetail(route)
    return loadingView(route)
  }
  if (st.loading && !st.data) return loadingView(route)
  if (st.error) return errorView(route, st.error)
  const d = st.data
  if (!d) {
    loadDetail(route)
    return loadingView(route)
  }
  const ui = uiOf(key)
  return h('div', { class: 'page detail-page', 'data-view': 'detail', 'data-state': 'ready', 'data-provider': d.provider, 'data-mode': d.mode, 'data-id': String(d.id) },
    backLink(route),
    heroBlock(d, route),
    summaryBlock(d, ui),
    infoBlock(d),
    charsBlock(d, ui),
    staffBlock(d, ui),
    relationsBlock(d, route),
    episodesBlock(d, ui),
    commentsBlock(d, route))
}