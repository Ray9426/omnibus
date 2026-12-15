// 两个平台的分类表 —— 各按自己的内容划分，不共用一套。
//
// AniList 侧：官方 GraphQL 的 MediaType 就是三种（ANIME / MANGA / NOVEL），
//   没有更细的官方分层，所以右边一列就是这三项。
//
// Bangumi 侧：官方 SubjectCategory 枚举有更细的分层，按 cat 数值分类：
//   type=2 动画 → 1 TV / 2 OVA / 3 剧场版 / 5 WEB
//   type=1 书籍 → 1001 漫画 / 1002 小说 / 1003 画集（另有「轻小说」标签，15816 条）
//   type=6 三次元 → 6001 电视剧 / 6002 电影 / 6003 演出 / 6004 综艺
//   每个分类还带一个 mode，标明它对应 app 里的哪一档（anime / manga / novel）。

export const ANILIST_CATEGORIES = [
  { id: 'anime', mode: 'anime', label: 'Anime', icon: 'playCircle' },
  { id: 'manga', mode: 'manga', label: 'Manga', icon: 'manga' },
  { id: 'novel', mode: 'novel', label: 'Novel', icon: 'novel' },
]

// 与 main/bangumi.js 的 CATEGORIES 对应：id / mode / label 一致，cat 与 meta 只在主进程用。
export const BANGUMI_CATEGORIES = [
  { id: 'anime-tv',    mode: 'anime', label: 'TV 动画',   icon: 'playCircle' },
  { id: 'anime-ova',   mode: 'anime', label: 'OVA',       icon: 'film' },
  { id: 'anime-movie', mode: 'anime', label: '剧场版',    icon: 'film' },
  { id: 'anime-web',   mode: 'anime', label: '网络动画',  icon: 'playCircle' },
  { id: 'book-manga',  mode: 'manga', label: '漫画',      icon: 'manga' },
  { id: 'book-art',    mode: 'manga', label: '画集',      icon: 'image' },
  { id: 'book-novel',  mode: 'novel', label: '小说',      icon: 'novel' },
  { id: 'book-light',  mode: 'novel', label: '轻小说',    icon: 'novel' },
  { id: 'real-movie',  mode: 'anime', label: '电影',      icon: 'film' },
  { id: 'real-tv',     mode: 'anime', label: '电视剧',    icon: 'film' },
  { id: 'real-show',   mode: 'anime', label: '综艺',      icon: 'playCircle' },
]

// 切模式时 Bangumi 分类要跟着走 —— 否则模式变了、分类还停在原来那个，
// 页面内容看着像没切（切到「轻小说」却还是 TV 动画的作品）。
// 每个模式取该档最贴切的那个分类：动画 → TV 动画、漫画 → 漫画、轻小说 → 轻小说。
export const DEFAULT_CATEGORY_BY_MODE = { anime: 'anime-tv', manga: 'book-manga', novel: 'book-light' }

export const categoryLabel = (id) =>
  BANGUMI_CATEGORIES.find((c) => c.id === id)?.label ||
  ANILIST_CATEGORIES.find((c) => c.id === id)?.label ||
  ''
