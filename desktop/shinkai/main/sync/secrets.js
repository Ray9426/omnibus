'use strict'
// Sync tokens and the WebDAV password. Encrypted with the OS keyring through Electron's safeStorage when it is available;
// otherwise kept in a file only the user can read (mode 0600), which is as far as a desktop app without a keyring can go.
const fs = require('fs')
const path = require('path')

class Secrets {
  constructor(dir, safeStorage) {
    this.file = path.join(dir, 'sync-secrets.json')
    this.safe = safeStorage && safeStorage.isEncryptionAvailable?.() ? safeStorage : null
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { this.data = {} }
  }
  get(name) {
    const v = this.data[name]
    if (!v) return null
    try {
      if (v.startsWith('enc:')) return this.safe ? JSON.parse(this.safe.decryptString(Buffer.from(v.slice(4), 'base64'))) : null
      return JSON.parse(v.slice(4))
    } catch { return null }
  }
  set(name, value) {
    const json = JSON.stringify(value)
    this.data[name] = this.safe ? 'enc:' + this.safe.encryptString(json).toString('base64') : 'raw:' + json
    this._save()
  }
  del(name) { delete this.data[name]; this._save() }
  _save() {
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }
}

module.exports = { Secrets }
