// r17 新增设置页：Windows 集成 / 备份与同步 / 数据与记录 / 快捷键 / 阅读器 / 播放器扩展 / 本地维护 / 源健康与配置 / 追踪绑定 / 更新日志与诊断。
import { h, S, api, toast, requestRender } from '../core.js'
import { icon } from '../icons.js'
import { friendlyError } from '../data.js'
import { SHORTCUT_ACTIONS, resolveBindings, comboFromEvent, assignKey, resetAction } from '../shortcuts.js'

const M = {
  backup: null, backupLoaded: false, backupBusy: '',
  sync: null, syncLoaded: false, syncBusy: '', syncErr: '',
  health: null, healthBusy: false, logs: null,
  dup: null, dupLoaded: false, dupBusy: '',
  scan: null, scanLoaded: false, metaSel: '', metaTitle: '', metaAuthor: '',
  bind: null, bindLoaded: false, bindBusy: '', bindId: '',
  hist: null, histLoaded: false,
  capture: '',
  scanDiff: null,
}

async function save(patch, opts = {}) {
  try {
    S.settings = await api('settings:set', patch)
    if (opts.applyWin) {
      try { await (window.deepsync && window.deepsync.win && window.deepsync.win.apply && window.deepsync.win.apply()) } catch { /* 非 Windows 忽略 */ }
    }
    requestRender()
    return true
  } catch (e) { toast(`保存失败：${friendlyError(e)}`); return false }
}
const seg = (opts, val, onPick, attr = '') => h('div', { class: 'seg', role: 'group' },
  ...opts.map(([id, label]) => h('button', {
    class: 'seg-btn' + (val === id ? ' is-active' : ''), type: 'button', ...(attr ? { [attr]: String(id) } : {}),
    onclick: () => onPick(id),
  }, label)))

// ---------------- Windows 集成 ----------------
export function windowsPage(l2 = 'integration') {
  const w = { material: 'auto', systemAccent: false, closeToTray: false, minimizeToTray: false, startWithWindows: false, notifications: true, taskbarProgress: true, checkUpdates: true, ...((S.settings && S.settings.windows) || {}) }
  if (l2 === 'window') {
    const presets = [[1360, 860, '1360 × 860'], [1600, 900, '1600 × 900'], [1920, 1080, '1920 × 1080']]
    return [h('div', { class: 'card set-card', 'data-block': 'win-preset' },
      h('div', { class: 'set-hint' }, '窗口位置和大小会自动记住（下次启动恢复上次状态）；也可以一键套用常用预设尺寸并居中。'),
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '窗口尺寸预设'), h('div', { class: 'set-hint' }, '点击后立即调整当前窗口大小并居中。')),
        h('div', { class: 'ext-inline-fields' }, ...presets.map(([pw, ph, label]) => h('button', {
          class: 'btn btn-soft btn-sm', type: 'button', 'data-win-preset': `${pw}x${ph}`,
          onclick: () => {
            try {
              const r = window.deepsync && window.deepsync.win && window.deepsync.win.action('preset', { width: pw, height: ph })
              Promise.resolve(r).then(() => toast(`窗口已调整为 ${label}`)).catch(() => toast('调整窗口失败'))
            } catch { toast('当前环境不支持调整窗口') }
          },
        }, label)))),
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '窗口材质'), h('div', { class: 'set-hint' }, 'Windows 11 下可选 Mica / 亚克力等背景材质；Win10 自动回退为纯色。')),
        seg([['auto', '自动'], ['mica', 'Mica'], ['acrylic', '亚克力'], ['tabbed', '标签页'], ['none', '关闭']], w.material || 'auto', (v) => save({ windows: { material: v } }, { applyWin: true }), 'data-win-material')))]
  }
  const toggleRow = (key, label, desc) => h('div', { class: 'set-row' },
    h('div', null, h('div', { class: 'set-label' }, label), h('div', { class: 'set-hint' }, desc)),
    seg([['on', '开'], ['off', '关']], w[key] ? 'on' : 'off', (v) => save({ windows: { [key]: v === 'on' } }, { applyWin: true }), `data-win-${key}`))
  return [h('div', { class: 'card set-card', 'data-block': 'win-integration' },
    h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, '背景材质'), h('div', { class: 'set-hint' }, 'Windows 11 的窗口半透明材质；不支持的版本会自动回退。')),
      seg([['auto', '自动'], ['mica', 'Mica'], ['acrylic', '亚克力'], ['tabbed', '标签页'], ['none', '关闭']], w.material || 'auto', (v) => save({ windows: { material: v } }, { applyWin: true }), 'data-win-material')),
    h('div', { class: 'set-sep' }),
    toggleRow('systemAccent', '跟随系统主题色', '标题栏与界面强调色跟随 Windows 系统强调色变化。'),
    toggleRow('closeToTray', '关闭窗口时最小化到托盘', '点关闭按钮不退出应用，留在系统托盘；从托盘菜单退出。'),
    toggleRow('minimizeToTray', '最小化时收进托盘', '最小化窗口后隐藏任务栏图标，收进系统托盘。'),
    toggleRow('startWithWindows', '开机自动启动', '登录 Windows 后自动启动 Omnibus-W（写入登录启动项）。'),
    toggleRow('notifications', 'Windows 系统通知', '更新提醒、下载完成等通过系统通知推送（总开关）。'),
    toggleRow('taskbarProgress', '任务栏进度条', '下载 / 扫描进行中在任务栏图标显示进度。'),
    toggleRow('checkUpdates', '自动检查应用更新', '定期检查 GitHub Release 是否有新版本。')),]
}

// ---------------- 备份与同步 ----------------
async function loadBackup(force = false) {
  if (M.backupBusy) return
  if (!force && M.backupLoaded) return
  try { M.backup = await api('sync:status'); M.sync = M.backup } catch (e) { M.syncErr = friendlyError(e) }
  M.backupLoaded = true; M.syncLoaded = true
  requestRender()
}
export function backupPage(l2 = 'local') {
  const st = S.settings || {}
  const cfg = { dir: '', auto: false, intervalDays: 3, lastAt: 0, lastFile: '', ...(st.backup || {}) }
  if (l2 === 'cloud') {
    if (!M.syncLoaded) loadBackup()
    const syn = M.sync || {}
    const webdav = (st.sync && st.sync.webdav) || {}
    const urlIn = h('input', { class: 'input', type: 'text', placeholder: 'https://dav.example.com/omnibus', value: webdav.url || '', 'data-role': 'sync-url' })
    const userIn = h('input', { class: 'input', type: 'text', placeholder: '用户名', value: webdav.user || '', 'data-role': 'sync-user' })
    const passIn = h('input', { class: 'input', type: 'password', placeholder: '密码 / 应用专用密码', 'data-role': 'sync-pass' })
    const busy = !!M.syncBusy
    const doSignIn = async () => {
      M.syncBusy = 'in'; M.syncErr = ''; requestRender()
      try {
        await api('sync:signIn', { provider: 'webdav', url: urlIn.value.trim(), user: userIn.value.trim(), password: passIn.value })
        toast('WebDAV 已连接'); await loadBackup(true)
      } catch (e) { M.syncErr = `连接失败：${friendlyError(e)}` }
      M.syncBusy = ''; requestRender()
    }
    const doSync = async () => {
      M.syncBusy = 'now'; M.syncErr = ''; requestRender()
      try { await api('sync:now'); toast('云同步完成'); await loadBackup(true) } catch (e) { M.syncErr = `同步失败：${friendlyError(e)}` }
      M.syncBusy = ''; requestRender()
    }
    const doOut = async () => {
      M.syncBusy = 'out'; requestRender()
      try { await api('sync:signOut'); toast('已断开云同步'); await loadBackup(true) } catch (e) { M.syncErr = friendlyError(e) }
      M.syncBusy = ''; requestRender()
    }
    const ghToken = h('input', { class: 'input', type: 'password', placeholder: 'GitHub Token（可选，作为同步仓库后端）', 'data-role': 'sync-gh-token' })
    return [h('div', { class: 'card set-card', 'data-block': 'sync-cloud' },
      h('div', { class: 'set-row' },
        h('div', null,
          h('div', { class: 'set-label' }, '云同步状态'),
          h('div', { class: 'set-hint', 'data-role': 'sync-status' }, syn.signedIn ? `已连接：${syn.provider} · ${syn.account || ''}${syn.last && syn.last.at ? ` · 上次同步 ${new Date(syn.last.at).toLocaleString()}` : ''}` : '未连接云同步。支持 WebDAV（坚果云 / Nextcloud / 群晖等）与 GitHub Token。')),
        h('div', { class: 'ext-inline-fields' },
          h('button', { class: 'btn btn-accent btn-sm', type: 'button', disabled: busy, 'data-act': 'sync-now', onclick: doSync }, icon('refresh', 14), h('span', null, M.syncBusy === 'now' ? '同步中…' : '立即同步')),
          syn.signedIn ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', disabled: busy, 'data-act': 'sync-out', onclick: doOut }, '退出同步') : null)),
      M.syncErr ? h('div', { class: 'set-hint', style: { color: 'var(--danger, #c33)' } }, M.syncErr) : null,
      h('div', { class: 'set-sep' }),
      h('div', { class: 'set-label' }, 'WebDAV 连接'),
      h('div', { class: 'ext-inline-fields', style: { flexWrap: 'wrap', marginTop: '8px' } }, urlIn, userIn, passIn,
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', disabled: busy, 'data-act': 'sync-webdav', onclick: doSignIn }, M.syncBusy === 'in' ? '连接中…' : '保存并连接')),
      h('div', { class: 'set-sep' }),
      h('div', { class: 'set-label' }, 'GitHub Token 连接'),
      h('div', { class: 'ext-inline-fields', style: { marginTop: '8px' } }, ghToken,
        h('button', {
          class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'sync-github',
          onclick: async () => {
            if (!ghToken.value.trim()) { toast('请先填写 GitHub Token'); return }
            try { await api('sync:signIn', { provider: 'github', token: ghToken.value.trim() }); toast('GitHub 已连接'); await loadBackup(true) } catch (e) { M.syncErr = `GitHub 连接失败：${friendlyError(e)}`; requestRender() }
          },
        }, '连接 GitHub')),
      h('div', { class: 'set-hint' }, '云同步会同步书架、进度、收藏与设置（不含账号令牌与本机路径）；同步冲突策略在「追踪与账号 → 收藏同步与绑定」里切换。'))]
  }
  // 本地备份
  const pickDir = async () => {
    try {
      const p = await api('dialog:folder')
      if (p) { await save({ backup: { dir: p } }); toast('备份目录已更新') }
    } catch { /* 忽略 */ }
  }
  const doNow = async () => {
    M.backupBusy = 'now'; requestRender()
    try {
      const r = await api('backup:now', {})
      toast(r && r.path ? `已备份到 ${r.path}` : '已备份')
      S.settings = await api('settings:get')
    } catch (e) { toast(`备份失败：${friendlyError(e)}`) }
    M.backupBusy = ''; requestRender()
  }
  const saveAs = async () => {
    M.backupBusy = 'save'; requestRender()
    try { const r = await api('backup:saveFile'); toast(r && r.path ? `已导出到 ${r.path}` : '已取消') }
    catch (e) { toast(`导出失败：${friendlyError(e)}`) }
    M.backupBusy = ''; requestRender()
  }
  const doImport = async () => {
    if (!window.confirm('导入备份会合并覆盖当前数据（设置、书架、进度、收藏等），确定继续？')) return
    M.backupBusy = 'import'; requestRender()
    try {
      const r = await api('backup:importFile')
      if (r) {
        const lib = r.report && r.report.library ? `，书架 +${r.report.library.added} 更新 ${r.report.library.updated}` : ''
        toast(`已从备份恢复${lib}`)
        S.settings = await api('settings:get')
        window.dispatchEvent(new CustomEvent('om:rerender'))
      } else toast('已取消')
    } catch (e) { toast(`导入失败：${friendlyError(e)}`) }
    M.backupBusy = ''; requestRender()
  }
  const days = Math.max(1, Number(cfg.intervalDays) || 3)
  return [h('div', { class: 'card set-card', 'data-block': 'backup-local' },
    h('div', { class: 'set-row' },
      h('div', null,
        h('div', { class: 'set-label' }, '立即备份'),
        h('div', { class: 'set-hint', 'data-role': 'backup-last' }, cfg.lastAt ? `上次备份：${new Date(cfg.lastAt).toLocaleString()}${cfg.lastFile ? ` · ${cfg.lastFile}` : ''}` : '还没有备份过。包含设置、书架、阅读进度、收藏、历史与离线元数据（不含下载的文件本体）。')),
      h('div', { class: 'ext-inline-fields' },
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', disabled: !!M.backupBusy, 'data-act': 'backup-now', onclick: doNow }, icon('refresh', 14), h('span', null, M.backupBusy === 'now' ? '备份中…' : '立即本地备份')),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', disabled: !!M.backupBusy, 'data-act': 'backup-save', onclick: saveAs }, '导出为文件…'),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', disabled: !!M.backupBusy, 'data-act': 'backup-import', onclick: doImport }, '从备份恢复…'))),
    h('div', { class: 'set-sep' }),
    h('div', { class: 'set-row' },
      h('div', { class: 'set-dir-info' },
        h('div', { class: 'set-label' }, '本地备份目录'),
        h('div', { class: 'set-hint', 'data-role': 'backup-dir', title: cfg.dir || '默认（应用数据目录下的 backups）' }, `当前：${cfg.dir || '默认（应用数据目录下的 backups）'}`),
        h('div', { class: 'set-hint' }, '立即备份 / 自动备份会写到这里，自动保留最近 10 份。')),
      h('div', { class: 'ext-inline-fields' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'backup-dir', onclick: pickDir }, icon('folder', 14), h('span', null, '选择目录…')),
        cfg.dir ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => save({ backup: { dir: '' } }) }, '恢复默认') : null)),
    h('div', { class: 'set-sep' }),
    h('div', { class: 'set-row' },
      h('div', null,
        h('div', { class: 'set-label' }, '自动备份'),
        h('div', { class: 'set-hint' }, '应用运行期间按间隔自动写一份本地备份（启动后每小时检查一次是否到期）。')),
      h('div', { class: 'ext-inline-fields' },
        seg([['on', '开'], ['off', '关']], cfg.auto ? 'on' : 'off', (v) => save({ backup: { auto: v === 'on' } }), 'data-backup-auto'),
        h('span', { class: 'ext-inline-label' }, '间隔'),
        seg([[1, '每天'], [3, '每 3 天'], [7, '每周']], days, (v) => save({ backup: { intervalDays: v } }), 'data-backup-days'))),
    h('div', { class: 'set-hint' }, '备份文件是明文 JSON；请勿把它放到公开网盘目录。云同步在左侧「云同步」块里配置。')),]
}

// ---------------- 本地增量维护 ----------------
async function loadDup(force = false) {
  if (M.dupBusy) return
  if (!force && M.dupLoaded) return
  try { M.dup = await api('local:duplicates') } catch { M.dup = [] }
  try { M.scan = await api('local:scan') } catch { M.scan = null }
  M.dupLoaded = true; M.scanLoaded = true
  requestRender()
}
export function maintainPage() {
  if (!M.dupLoaded) loadDup()
  const dups = Array.isArray(M.dup) ? M.dup : []
  const diff = (M.scan && M.scan.diff) || null
  const groups = []
  if (M.scan) for (const m of ['anime', 'manga', 'novel']) for (const g of (M.scan[m] || [])) groups.push({ section: m, id: g.id, title: g.title })
  const diffChips = (list, label, cls) => list && list.length ? h('span', { class: 'tk-badge ' + cls }, `${label} ${list.length}`) : null
  const dupNodes = dups.length ? dups.map((arr) => h('div', { class: 'card set-card', style: { marginBottom: '8px' } },
    h('div', { class: 'set-label' }, arr[0].title),
    ...arr.map((it) => h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, `${it.id} · ${it.sourceName || ''}`), h('div', { class: 'set-hint' }, `${it.count} 个文件`)),
      h('button', {
        class: 'btn btn-soft btn-sm', type: 'button', 'data-merge-keep': `${it.section}:${it.id}`,
        onclick: async () => {
          M.dupBusy = 'merge'; requestRender()
          try {
            const keepId = it.id
            await api('local:mergeDuplicates', { section: it.section, keepId, ids: arr.map((x) => x.id) })
            toast(`已合并到「${it.title}」`); await loadDup(true)
          } catch (e) { toast(`合并失败：${friendlyError(e)}`) }
          M.dupBusy = ''; requestRender()
        },
      }, '以它为主合并'))))) : [h('div', { class: 'set-hint' }, M.dupLoaded ? '没有发现同名重复作品。' : '正在扫描本地库…')]
  return [h('div', { class: 'card set-card', 'data-block': 'local-diff' },
    h('div', { class: 'set-label' }, '上次扫描变化摘要'),
    h('div', { class: 'ext-inline-fields', style: { marginTop: '6px' } },
      diffChips(diff && diff.added, '新增', 'is-on'), diffChips(diff && diff.changed, '变化', ''),
      diffChips(diff && diff.removed, '移除', ''),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'local-rescan', onclick: async () => { M.dupBusy = 'scan'; requestRender(); try { await api('local:scan'); await loadDup(true); toast('本地库扫描完成') } catch (e) { toast(`扫描失败：${friendlyError(e)}`) } M.dupBusy = ''; requestRender() } }, icon('refresh', 14), h('span', null, M.dupBusy === 'scan' ? '扫描中…' : '重新扫描'))),
    h('div', { class: 'set-hint' }, diff && !diff.first ? `新增 ${diff.added.length} · 变化 ${diff.changed.length} · 移除 ${diff.removed.length}；首次扫描不生成变化摘要。` : '还没有变化记录；修改本地文件夹后会自动生成增量摘要。')),
    h('div', { class: 'card set-card', 'data-block': 'local-dup' },
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '重复项合并'), h('div', { class: 'set-hint' }, `发现 ${dups.length} 组同名作品；合并后只保留一条，文件合并到主条目下。`)),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-act': 'local-unmerge', onclick: async () => { try { await api('local:unmergeAll'); toast('已取消全部合并'); await loadDup(true) } catch (e) { toast(friendlyError(e)) } } }, '取消全部合并')),
      ...dupNodes),
    h('div', { class: 'card set-card', 'data-block': 'local-meta' },
      h('div', { class: 'set-label' }, '手动元数据覆盖'),
      h('div', { class: 'set-hint' }, '本地扫描作品可以手动改标题 / 作者（覆盖扫描结果，不改文件名）。'),
      h('div', { class: 'ext-inline-fields', style: { marginTop: '8px', flexWrap: 'wrap' } },
        h('select', { class: 'input', 'data-role': 'local-meta-sel', onchange: (e) => { M.metaSel = e.target.value; const g = groups.find((x) => `${x.section}:${x.id}` === M.metaSel); M.metaTitle = g ? g.title : ''; M.metaAuthor = ''; requestRender() } },
          h('option', { value: '' }, '选择本地作品…'),
          ...groups.slice(0, 300).map((g) => h('option', { value: `${g.section}:${g.id}`, selected: M.metaSel === `${g.section}:${g.id}` }, `[${g.section}] ${g.title}`))),
        h('input', { class: 'input', type: 'text', placeholder: '标题（留空不改）', value: M.metaTitle, oninput: (e) => { M.metaTitle = e.target.value } }),
        h('input', { class: 'input', type: 'text', placeholder: '作者（可选）', value: M.metaAuthor, oninput: (e) => { M.metaAuthor = e.target.value } }),
        h('button', {
          class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'local-meta-save',
          onclick: async () => {
            if (!M.metaSel) { toast('请先选择本地作品'); return }
            const [section, id] = M.metaSel.split(':')
            try { await api('local:setMeta', { section, id, title: M.metaTitle, author: M.metaAuthor }); toast('已保存手动元数据'); await loadDup(true) } catch (e) { toast(`保存失败：${friendlyError(e)}`) }
          },
        }, '保存'))),]
}

// ---------------- 扩展：健康检测 / 日志 / 源配置 ----------------
async function loadHealth(force = false) {
  if (M.healthBusy) return
  if (!force && M.health) return
  M.healthBusy = true
  requestRender()
  try {
    const [health, logs] = await Promise.all([api('ext:health'), api('ext:logs')])
    M.health = health; M.logs = logs
  } catch (e) { toast(`检测失败：${friendlyError(e)}`) }
  M.healthBusy = false
  requestRender()
}
export function extHealthPage(l2 = 'health') {
  const st = S.settings || {}
  if (l2 === 'sourcecfg') {
    const cfg = st.sourceConfigs || {}
    const list = []
    // 已安装源从全局数据如果存在则用，否则手填 sourceId
    const idIn = h('input', { class: 'input', type: 'text', placeholder: '源 ID（如 360zy / mangacab）', 'data-role': 'src-cfg-id' })
    const refIn = h('input', { class: 'input', type: 'text', placeholder: 'Referer（留空用源站地址）', 'data-role': 'src-cfg-referer' })
    const uaIn = h('input', { class: 'input', type: 'text', placeholder: 'User-Agent（可选）', 'data-role': 'src-cfg-ua' })
    for (const [id, c] of Object.entries(cfg)) list.push(h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, id), h('div', { class: 'set-hint' }, `Referer: ${c.referer || '默认'} · UA: ${c.userAgent || '默认'}`)),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => { const next = { ...cfg }; delete next[id]; await save({ sourceConfigs: next }); toast('已删除源配置') } }, '删除')))
    return [h('div', { class: 'card set-card', 'data-block': 'source-config' },
      h('div', { class: 'set-hint' }, '按源单独配置请求头：图片封面、章节图片和播放流代理会带上对应 Referer / User-Agent，用于某些必须校验来源的站点。'),
      h('div', { class: 'ext-inline-fields', style: { flexWrap: 'wrap', marginTop: '8px' } }, idIn, refIn, uaIn,
        h('button', {
          class: 'btn btn-accent btn-sm', type: 'button', 'data-act': 'src-cfg-save',
          onclick: async () => {
            const id = idIn.value.trim(); if (!id) { toast('请填写源 ID'); return }
            const next = { ...cfg, [id]: { referer: refIn.value.trim(), userAgent: uaIn.value.trim() } }
            if (await save({ sourceConfigs: next })) toast('源配置已保存')
          },
        }, '保存')),
      ...(list.length ? list : [h('div', { class: 'set-hint' }, '还没有单独配置的源。')]))]
  }
  if (!M.health && !M.healthBusy) loadHealth()
  const results = (M.health && M.health.results) || []
  const logs = Array.isArray(M.logs) ? M.logs : []
  return [h('div', { class: 'card set-card', 'data-block': 'ext-health' },
    h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, '源健康检测'), h('div', { class: 'set-hint' }, '依次请求每个已启用源的首页，记录延迟与错误；超时 15 秒。')),
      h('button', { class: 'btn btn-accent btn-sm', type: 'button', disabled: M.healthBusy, 'data-act': 'ext-health-run', onclick: () => loadHealth(true) }, icon('refresh', 14), h('span', null, M.healthBusy ? '检测中…' : '立即检测'))),
    ...(M.healthBusy && !results.length ? [h('div', { class: 'set-hint' }, '正在逐个检测已安装的源…')] : results.map((r) => h('div', { class: 'ext-row' },
      h('div', { class: 'ext-row-main' }, h('div', { class: 'tk-name-line' }, h('span', { class: 'ext-row-name' }, r.name || r.id), h('span', { class: 'tk-badge ' + (r.status === 'ok' ? 'is-on' : '') }, r.status === 'ok' ? '正常' : r.status === 'disabled' ? '已停用' : '异常')), h('div', { class: 'tk-desc' }, r.status === 'error' ? r.error : `${r.ms || 0} ms`)))))),
    h('div', { class: 'card set-card', 'data-block': 'ext-logs' },
      h('div', { class: 'set-label' }, '扩展日志'), h('div', { class: 'set-hint' }, `最近 ${logs.length} 条扩展安装 / 更新 / 停用 / 错误记录（内存保留 200 条）。`),
      h('div', { style: { maxHeight: '220px', overflow: 'auto', marginTop: '8px', fontSize: '12px', lineHeight: '1.6' } },
        ...(logs.length ? logs.map((l) => h('div', null, `[${new Date(l.t).toLocaleTimeString()}] ${l.level === 'error' ? '错误' : '信息'} · ${l.message}`)) : [h('div', { class: 'set-hint' }, '暂无日志')]))),]
}

// ---------------- 追踪：收藏同步与绑定 ----------------
async function loadBindings(force = false) {
  if (M.bindBusy === 'sync') return
  if (M.bindLoading) return
  if (!force && M.bindLoaded) return
  M.bindLoading = true
  try { const r = await api('lib:list'); M.bind = r && Array.isArray(r.items) ? r.items : [] } catch (e) { toast(`读取本地库失败：${friendlyError(e)}`) }
  M.bindLoaded = true; M.bindLoading = false
  requestRender()
}
async function doTrackerSync() {
  if (M.bindBusy) return
  M.bindBusy = 'sync'; requestRender()
  try {
    const r = await api('lib:sync', {})
    M.bindLoaded = false; await loadBindings(true)
    toast(r && r.provider && r.provider !== 'local' ? `同步完成：推送 ${r.pushed || 0} · 拉取 ${r.pulled || 0}` : '当前使用本地库，无需同步')
  } catch (e) { toast(`同步失败：${friendlyError(e)}`) }
  M.bindBusy = ''; requestRender()
}
export function trackerBindingsPage() {
  if (!M.bindLoaded && !M.bindLoading && !M.bindBusy) loadBindings()
  const items = Array.isArray(M.bind) ? M.bind : []
  const tk = (S.settings && S.settings.trackers) || {}
  const active = tk.active || 'local'
  const conflict = tk.conflict === 'remote' ? 'remote' : 'local'
  const row = (it) => {
    const curId = (it.ids && it.ids[active]) || ''
    const inp = h('input', { class: 'input', type: 'text', placeholder: `${active} 条目 ID`, value: curId, 'data-bind-input': it.key, style: { width: '130px' } })
    return h('div', { class: 'ext-row' },
      h('div', { class: 'ext-row-main' }, h('div', { class: 'tk-name-line' }, h('span', { class: 'ext-row-name' }, it.title || it.key), h('span', { class: 'tk-badge' }, it.mode || '')), h('div', { class: 'tk-desc' }, `${it.key}${it.ids ? ` · 已绑定：${Object.entries(it.ids).map(([k, v]) => `${k}:${v}`).join(' / ') || '无'}` : ''}`)),
      h('div', { class: 'ext-inline-fields' }, inp,
        h('button', {
          class: 'btn btn-soft btn-sm', type: 'button', 'data-bind-save': it.key,
          onclick: async () => {
            if (active === 'local') { toast('当前处于「仅本地库」，请先到「当前追踪来源」选择并连接追踪站'); return }
            try { await api('lib:bind', { key: it.key, provider: active, id: inp.value.trim() }); toast(inp.value.trim() ? `已绑定 ${active}:${inp.value.trim()}` : '已解绑'); await loadBindings(true) } catch (e) { toast(`绑定失败：${friendlyError(e)}`) }
          },
        }, '绑定')))
  }
  return [h('div', { class: 'card set-card', 'data-block': 'tracker-sync' },
    h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, '追踪站收藏同步'), h('div', { class: 'set-hint' }, `当前追踪来源：${active}。点「立即同步」会拉取追踪站收藏与进度（也会把本地改动推上去）。`)),
      h('div', { class: 'ext-inline-fields' },
        h('span', { class: 'ext-inline-label' }, '冲突策略'),
        seg([['local', '本地优先'], ['remote', '远端优先']], conflict, (v) => save({ trackers: { conflict: v } }), 'data-tracker-conflict'),
        h('button', { class: 'btn btn-accent btn-sm', type: 'button', disabled: !!M.bindBusy, 'data-act': 'tracker-sync-now', onclick: doTrackerSync }, icon('refresh', 14), h('span', null, M.bindBusy === 'sync' ? '同步中…' : '立即同步')))),
    h('div', { class: 'set-hint' }, '本地优先：先推送本地改动再拉取远端（本地有改动的条目不覆盖）；远端优先：先拉取远端覆盖本地冲突，适合在新设备上恢复收藏。')),
    h('div', { class: 'card set-card', 'data-block': 'tracker-bindings' },
      h('div', { class: 'set-hint' }, '按作品手动绑定追踪站 ID（例如从别处导入的书架条目匹配错了）：在输入框填对应站点的条目 ID 后点「绑定」，留空点绑定即解绑。只列出前 120 条。'),
      ...(M.bindLoaded ? (items.length ? items.slice(0, 120).map(row) : [h('div', { class: 'set-hint' }, '本地库还是空的。')]) : [h('div', { class: 'set-hint' }, '正在读取本地库…')])),]
}

// ---------------- 数据与记录：时间线 ----------------
const MODE_LABEL = { anime: '动画', manga: '漫画', novel: '小说' }
export function dataPage() {
  if (!M.histLoaded) {
    M.histLoaded = true
    Promise.all([api('lib:list').catch(() => ({ items: [] })), api('history:list').catch(() => [])]).then(([lib, hist]) => {
      M.hist = { lib: (lib && lib.items) || [], hist: Array.isArray(hist) ? hist : [] }
      requestRender()
    })
  }
  const data = M.hist || { lib: [], hist: [] }
  const rows = []
  for (const it of data.lib) {
    const t = Number(it.lastReadAt || it.updatedAt || it.addedAt || 0)
    if (!t) continue
    const provider = ['bangumi', 'anilist', 'mal', 'local'].includes(it.src) ? it.src : (it.ids && Object.keys(it.ids)[0]) || 'local'
    const mid = provider === 'local' ? it.mediaId : ((it.ids && it.ids[provider]) || it.mediaId)
    rows.push({ t, title: it.title, mode: it.mode, desc: `书架 · 状态 ${it.status || 'none'}${it.total ? ` · 进度 ${it.progress || 0}/${it.total}` : ''}`, hash: `#/${it.mode}/work/${encodeURIComponent(provider)}/${encodeURIComponent(mid)}` })
  }
  for (const e of data.hist) rows.push({ t: Number(e.at || 0), title: e.title || e.key, mode: e.mode, desc: `历史记录${e.label ? ` · ${e.label}` : ''}${e.count ? ` · ${e.count} 次` : ''}`, hash: `#/${e.mode || 'anime'}/home` })
  rows.sort((a, b) => b.t - a.t)
  return [h('div', { class: 'card set-card', 'data-block': 'history-timeline' },
    h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, '观看 / 阅读时间线'), h('div', { class: 'set-hint' }, '按最近阅读 / 观看时间倒序排列（来自书架进度与历史记录）。')),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'hist-refresh', onclick: () => { M.histLoaded = false; requestRender() } }, icon('refresh', 14), h('span', null, '刷新'))),
    ...(rows.length
      ? rows.slice(0, 200).map((r) => h('a', { class: 'ext-row', href: r.hash, style: { textDecoration: 'none', color: 'inherit' } },
        h('div', { class: 'ext-row-main' },
          h('div', { class: 'tk-name-line' }, h('span', { class: 'ext-row-name' }, r.title || '未命名'), h('span', { class: 'tk-badge' }, MODE_LABEL[r.mode] || r.mode || '')),
          h('div', { class: 'tk-desc' }, `${r.desc} · ${new Date(r.t).toLocaleString()}`))))
      : [h('div', { class: 'set-hint' }, '还没有记录；阅读或观看后会出现在这里。')])),]
}

// ---------------- 快捷键 ----------------
export function shortcutsPage() {
  const saved = (S.settings && S.settings.shortcuts) || {}
  const bindings = resolveBindings(saved)
  const commit = async (next) => { if (await save({ shortcuts: next })) toast('快捷键已更新') }
  const rows = SHORTCUT_ACTIONS.map((a) => {
    const keys = bindings[a.id] || []
    return h('div', { class: 'set-row', 'data-shortcut-action': a.id },
      h('div', null, h('div', { class: 'set-label' }, a.label), h('div', { class: 'set-hint' }, a.desc)),
      h('div', { class: 'ext-inline-fields' },
        ...(keys.length ? keys.map((k) => h('span', { class: 'tk-badge is-on' }, k.toUpperCase())) : [h('span', { class: 'tk-badge' }, '未绑定')]),
        h('button', {
          class: 'btn btn-soft btn-sm', type: 'button', 'data-shortcut-edit': a.id,
          onclick: () => startCapture(a.id),
        }, M.capture === a.id ? '按下新组合键…' : '改键'),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'data-shortcut-reset': a.id, onclick: () => commit(resetAction(saved, a.id)) }, '恢复默认')))
  })
  return [h('div', { class: 'card set-card', 'data-block': 'shortcut-keys' },
    h('div', { class: 'set-hint' }, '点「改键」后按下一个新的组合键（Esc 取消）；同一组合键会自动从其它动作上移除。命令面板始终可以用 Ctrl+K 唤出。'),
    ...rows)]
}
let captureHandler = null
function stopCapture() {
  if (captureHandler) { window.removeEventListener('keydown', captureHandler, true); captureHandler = null }
  M.capture = ''
}
function startCapture(actionId) {
  stopCapture()
  M.capture = actionId
  requestRender()
  captureHandler = (e) => {
    e.preventDefault(); e.stopPropagation()
    if (e.key === 'Escape') { stopCapture(); requestRender(); return }
    const combo = comboFromEvent(e)
    if (!combo) return
    const saved = (S.settings && S.settings.shortcuts) || {}
    const next = assignKey(saved, actionId, combo)
    stopCapture()
    save({ shortcuts: next }).then(() => toast('快捷键已更新'))
  }
  window.addEventListener('keydown', captureHandler, true)
}

// ---------------- 阅读器默认值 ----------------
const READER_PREF_KEY = 'om.reader.prefs'
export function loadReaderPrefsFromStorage() {
  try {
    const raw = JSON.parse(localStorage.getItem(READER_PREF_KEY) || '{}')
    return {
      mangaMode: raw.mangaMode === 'webtoon' ? 'webtoon' : raw.mangaMode === 'double' ? 'double' : 'single',
      mangaFit: raw.mangaFit === 'width' ? 'width' : 'contain',
      dualPage: !!raw.dualPage,
      zoom: Math.max(0.5, Math.min(3, Number(raw.zoom) || 1)),
      rotate: [0, 90, 180, 270].includes(Number(raw.rotate)) ? Number(raw.rotate) : 0,
      preload: raw.preload !== false,
      novel: {
        size: Math.max(14, Math.min(28, Number(raw.novel && raw.novel.size) || 18)),
        line: Math.max(1.4, Math.min(2.6, Number(raw.novel && raw.novel.line) || 1.8)),
        width: Math.max(0, Math.min(4000, Number(raw.novel && raw.novel.width) || 0)),
        theme: (raw.novel && raw.novel.theme) || 'default',
        progressBar: raw.novel && raw.novel.progressBar !== false,
      },
    }
  } catch { return { mangaMode: 'single', mangaFit: 'contain', dualPage: false, zoom: 1, rotate: 0, preload: true, novel: { size: 18, line: 1.8, width: 0, theme: 'default', progressBar: true } } }
}
function saveReaderPrefsFromUI(prefs) {
  try { localStorage.setItem(READER_PREF_KEY, JSON.stringify(prefs)) } catch { /* 忽略 */ }
  requestRender()
}
export function readerPages() {
  const p = loadReaderPrefsFromStorage()
  const numRow = (label, hint, key, min, max, step, val, onChange) => {
    const inp = h('input', { class: 'input ext-num', type: 'number', min: String(min), max: String(max), step: String(step), value: String(val), 'data-reader-num': key })
    inp.addEventListener('change', () => { const n = Math.max(min, Math.min(max, Number(inp.value) || val)); onChange(n) })
    return h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, label), h('div', { class: 'set-hint' }, hint)),
      h('div', { class: 'ext-inline-fields' }, inp))
  }
  return {
    manga: [h('div', { class: 'card set-card', 'data-block': 'reader-manga' },
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '漫画阅读模式'), h('div', { class: 'set-hint' }, '单页 / 双页 / 条漫的默认模式；阅读器工具栏里也能随时切换。')),
        seg([['single', '单页'], ['double', '双页'], ['webtoon', '条漫']], p.mangaMode, (v) => saveReaderPrefsFromUI({ ...p, mangaMode: v, dualPage: v === 'double' }), 'data-reader-mode')),
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '默认适应方式'), h('div', { class: 'set-hint' }, '整页适应（contain）或按宽度铺满（width）。')),
        seg([['contain', '整页适应'], ['width', '宽度适应']], p.mangaFit, (v) => saveReaderPrefsFromUI({ ...p, mangaFit: v }), 'data-reader-fit')),
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '章节预加载'), h('div', { class: 'set-hint' }, '阅读当前章时提前拉取下一章的图片地址与相邻页，翻页更顺。')),
        seg([['on', '开'], ['off', '关']], p.preload ? 'on' : 'off', (v) => saveReaderPrefsFromUI({ ...p, preload: v === 'on' }), 'data-reader-preload')),
      numRow('默认缩放', '范围 0.5–3.0，可在阅读器工具栏里继续调整。', 'zoom', 0.5, 3, 0.05, p.zoom, (n) => saveReaderPrefsFromUI({ ...p, zoom: n })))],
    novel: [h('div', { class: 'card set-card', 'data-block': 'reader-novel' },
      numRow('正文字号', '范围 14–28 px。', 'size', 14, 28, 1, p.novel.size, (n) => saveReaderPrefsFromUI({ ...p, novel: { ...p.novel, size: n } })),
      numRow('行距', '范围 1.4–2.6 倍。', 'line', 1.4, 2.6, 0.1, p.novel.line, (n) => saveReaderPrefsFromUI({ ...p, novel: { ...p.novel, line: n } })),
      numRow('版心宽度', '0 表示自动；520–4000 px。', 'width', 0, 4000, 20, p.novel.width, (n) => saveReaderPrefsFromUI({ ...p, novel: { ...p.novel, width: n } })),
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '阅读底色'), h('div', { class: 'set-hint' }, '小说正文的背景色。')),
        seg([['default', '默认'], ['paper', '纸张'], ['night', '夜间']], p.novel.theme, (v) => saveReaderPrefsFromUI({ ...p, novel: { ...p.novel, theme: v } }), 'data-reader-theme')),
      h('div', { class: 'set-row' },
        h('div', null, h('div', { class: 'set-label' }, '章节进度条'), h('div', { class: 'set-hint' }, '在小说底部显示可拖动的章节进度条。')),
        seg([['on', '显示'], ['off', '隐藏']], p.novel.progressBar ? 'on' : 'off', (v) => saveReaderPrefsFromUI({ ...p, novel: { ...p.novel, progressBar: v === 'on' } }), 'data-reader-progress')))],
  }
}

// ---------------- 播放器扩展 ----------------
export function playerExtraPage() {
  const player = (S.settings && S.settings.player) || {}
  return [h('div', { class: 'card set-card', 'data-block': 'player-extra' },
    h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, '按作品记忆播放偏好'), h('div', { class: 'set-hint' }, '每部作品分别记住上次选择的线路、清晰度、字幕与倍速（新作品沿用全局默认）。')),
      seg([['on', '开'], ['off', '关']], player.rememberPerWork !== false ? 'on' : 'off', (v) => save({ player: { rememberPerWork: v === 'on' } }), 'data-player-remember')),
    h('div', { class: 'set-hint' }, '片头 / 片尾跳过秒数在「弹幕与播放 → 跳过片头片尾」里设置；播放器内也可以为当前作品单独覆盖并记住。播放队列按钮在播放页右上角，可查看连播列表并跳转。在线字幕搜索在播放器字幕菜单里。')),]
}

// ---------------- 更新日志 / 关于附加 ----------------
export const CHANGELOG = [
  { v: '0.6.0', date: '2026-12-23', items: ['Windows 集成设置页：材质、系统强调色、托盘、自启、通知、任务栏进度与更新检查集中开关', '多源自动追更 / 自动下载按源独立保存与检查', '备份与同步：本地立即 / 自动备份、JSON 导入导出、WebDAV / GitHub 云同步入口', '本地库增量扫描摘要、重复项合并与手动元数据覆盖', '下载页批量多选暂停 / 继续 / 重试 / 取消 / 删除', '阅读器：双页 / 缩放 / 旋转 / 预加载、小说进度条与书签；播放器：按作品记忆、连播队列、跳过片头片尾覆盖、在线字幕搜索', '源健康检测、按源 Referer/UA 配置、扩展批量更新 / 停用 / 日志', '追踪站冲突策略、立即同步与按作品绑定 ID；搜索条件保存、季度归档', '全局面板与快捷键自定义、高对比度、窗口尺寸预设、观看历史时间线、作品笔记、更新日志与诊断导出'] },
  { v: '0.5.0', date: '2026-12-23', items: ['详情页磁贴网格：高度按内容自适应、在线 / 本地合并双栏、hero 合并简介 / 标签 / 状态', '移除放送表；设置页新增「详情页」模块与顺序', '修复首次启动死循环与若干稳定性问题'] },
  { v: '0.4.x', date: '2026-12', items: ['来源感知下载目录（源名 / 作品名）、多来源详情与本章节级离线管理', '离线下载、本地文件库与扩展运行时持续打磨'] },
]
export function changelogPage() {
  const card = h('div', { class: 'card set-card', 'data-block': 'changelog' },
    ...CHANGELOG.map((ver) => h('div', { style: { padding: '10px 0', borderBottom: '1px solid var(--border)' } },
      h('div', { class: 'tk-name-line' }, h('span', { class: 'set-label' }, `v${ver.v}`), h('span', { class: 'tk-badge' }, ver.date)),
      h('ul', { style: { margin: '8px 0 0', paddingLeft: '20px', lineHeight: '1.8', fontSize: '13px' } }, ...ver.items.map((x) => h('li', null, x))))))
  return [card]
}
export function diagnosticsPage() {
  return [h('div', { class: 'card set-card', 'data-block': 'diagnostics' },
    h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, '导出诊断信息'), h('div', { class: 'set-hint' }, '导出版本、运行环境、主题、播放器设置、库 / 下载统计与最近扩展日志，便于反馈问题；不包含账号 token 与密码。')),
      h('button', {
        class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'diag-export',
        onclick: async () => {
          try { const r = await api('diag:export'); toast(r && r.path ? `诊断信息已导出：${r.path}` : '已取消') } catch (e) { toast(`导出失败：${friendlyError(e)}`) }
        },
      }, icon('download', 14), h('span', null, '导出诊断信息…'))),
    h('div', { class: 'set-row' },
      h('div', null, h('div', { class: 'set-label' }, '打开应用数据目录'), h('div', { class: 'set-hint' }, '查看日志、数据库与缓存文件（library.json / settings.json / downloads 等）。')),
      h('button', { class: 'btn btn-soft btn-sm', type: 'button', 'data-act': 'open-data-dir', onclick: () => api('app:openDataDir').catch(() => {}) }, icon('folder', 14), h('span', null, '打开目录')))),]
}

export function pageNodesMore(l1, l2) {
  if (l1 === 'windows') return windowsPage(l2 || 'integration')
  if (l1 === 'backup') return backupPage(l2 || 'local')
  if (l1 === 'data') return dataPage()
  if (l1 === 'shortcuts') return shortcutsPage()
  if (l1 === 'reader') { const pages = readerPages(); return pages[l2] || pages.manga }
  if (l1 === 'local' && l2 === 'maintain') return maintainPage()
  if (l1 === 'extensions') {
    if (l2 === 'health' || l2 === 'sourcecfg') return extHealthPage(l2)
    return null
  }
  if (l1 === 'trackers' && l2 === 'bindings') return trackerBindingsPage()
  if (l1 === 'playback' && l2 === 'extra') return playerExtraPage()
  if (l1 === 'about') {
    if (l2 === 'changelog') return changelogPage()
    if (l2 === 'diag') return diagnosticsPage()
  }
  return null
}
