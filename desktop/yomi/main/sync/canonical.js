'use strict'
// Deterministic, git-friendly JSON, the same idea as Yugen's CanonicalJson: keys sorted at every level, each record of a
// top-level list on its own line and the records sorted. Equal data always gives identical bytes, and one changed record
// touches one line, so GitHub can delta-compress the history of a replica.
const stable = (v) => {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'
  return JSON.stringify(v === undefined ? null : v)
}

function encode(root) {
  const keys = Object.keys(root).sort()
  const parts = keys.map((k) => {
    const v = root[k]
    if (Array.isArray(v) && v.length) return JSON.stringify(k) + ':[\n' + v.map(stable).sort().join(',\n') + '\n]'
    return JSON.stringify(k) + ':' + stable(v)
  })
  return '{\n' + parts.join(',\n') + '\n}\n'
}

module.exports = { encode, stable }
