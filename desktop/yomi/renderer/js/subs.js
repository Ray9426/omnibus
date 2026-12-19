// 字幕轨选择工具（阶段 4 重建）：按语言挑字幕，完整对白轨优先于 Signs & Songs / SDH 之类的辅助轨。

const NAMES = {
  english: 'en', spanish: 'es', espanol: 'es', castellano: 'es', french: 'fr', francais: 'fr', german: 'de', deutsch: 'de',
  portuguese: 'pt', portugues: 'pt', arabic: 'ar', japanese: 'ja', chinese: 'zh', mandarin: 'zh', cantonese: 'zh', korean: 'ko',
  italian: 'it', russian: 'ru', indonesian: 'id', bengali: 'bn', finnish: 'fi', dutch: 'nl', polish: 'pl', turkish: 'tr',
  vietnamese: 'vi', thai: 'th', hindi: 'hi', swedish: 'sv', norwegian: 'no', danish: 'da', czech: 'cs', greek: 'el', hebrew: 'he',
}

const CODES = {
  en: 'en', eng: 'en', es: 'es', spa: 'es', esp: 'es', fr: 'fr', fre: 'fr', fra: 'fr', de: 'de', ger: 'de', deu: 'de',
  pt: 'pt', por: 'pt', ar: 'ar', ara: 'ar', ja: 'ja', jpn: 'ja', zh: 'zh', chi: 'zh', zho: 'zh', cmn: 'zh', ko: 'ko', kor: 'ko',
  it: 'it', ita: 'it', ru: 'ru', rus: 'ru', id: 'id', ind: 'id', bn: 'bn', ben: 'bn', fi: 'fi', fin: 'fi', nl: 'nl', nld: 'nl',
  pl: 'pl', pol: 'pl', tr: 'tr', tur: 'tr', vi: 'vi', vie: 'vi', th: 'th', tha: 'th', hi: 'hi', hin: 'hi', sv: 'sv', swe: 'sv',
  no: 'no', nor: 'no', da: 'da', dan: 'da', cs: 'cs', ces: 'cs', el: 'el', ell: 'el', he: 'he', heb: 'he',
}

// 把 "English" / "en-US" / "Español (España)" / "eng - Full" 之类的标签归一成两位语言码；认不出返回 ''
export function langOf(label) {
  const raw = String(label || '').trim()
  if (!raw) return ''
  if (/[\u0600-\u06FF]/.test(raw)) return 'ar' // العربية 等阿拉伯文
  if (/[\u3040-\u30FF]/.test(raw)) return 'ja'
  if (/[\uAC00-\uD7AF]/.test(raw)) return 'ko'
  if (/[\u4E00-\u9FFF]/.test(raw)) return 'zh'
  const s = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const tokens = s.split(/[^a-z]+/).filter(Boolean)
  for (const t of tokens) {
    if (NAMES[t]) return NAMES[t]
    if (CODES[t]) return CODES[t]
  }
  return ''
}

const EXTRA_RE = /\b(signs?|songs?|sdh|forced|commentary|lyrics?|karaoke)\b/i

// 从 tracks 里挑出 want 语言最合适的一条，返回它在原数组里的下标；没有就 -1（不打开任何字幕）
export function pickSubtitle(tracks, want) {
  const target = String(want || '').trim().toLowerCase()
  if (!Array.isArray(tracks) || !tracks.length || !target || target === 'off') return -1
  let best = -1
  let bestScore = -Infinity
  tracks.forEach((t, i) => {
    if (!t) return
    const lab = String(t.label || '')
    const lang = langOf(lab) || langOf(t.lang) || langOf(t.language) || langOf(t.srclang) || langOf(t.code || '')
    if (lang !== target) return
    let score = 0
    if (!EXTRA_RE.test(lab)) score += 2 // 完整对白轨优先
    if (langOf(lab) === target && !/\(|\)/.test(lab)) score += 1 // 标签就是语言本身，更可能是主字幕
    if (score > bestScore) { bestScore = score; best = i }
  })
  return best
}