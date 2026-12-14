// 主进程抛出的错误消息是英文，渲染层的 t() 管不到 —— 用户在中文界面里看到的是英文 toast。
// 这里做一层「英文原文 -> 中文」的兜底翻译：命中就替换，没命中就原样返回（不掩盖新错误）。
// 匹配策略：先精确匹配整条消息，再按「最长前缀」匹配（主进程消息常带动态尾巴，如 HTTP 状态码）。
const EXACT = {
  'Add a GitHub OAuth client id first (or use a personal access token)': '请先填写 GitHub OAuth 客户端 ID（或改用个人访问令牌）',
  'A newer app version wrote this replica; update this app': '副本由更新版本的应用写入，请先更新本应用',
  'Backup format ${index.format_version} is newer than this Yomi understands': '备份格式版本过高，当前应用无法识别',
  'Checksum mismatch for ${file}: expected ${want}, got ${sha}': '文件校验不匹配：期望 ${want}，实际 ${sha}',
  'Confirm the extension warning first': '请先确认扩展安全警告',
  'Conversion finished but no JAR was produced': '转换完成，但没有生成 JAR 文件',
  'Could not unpack the Java runtime': '无法解压 Java 运行时',
  'Downloaded file is not an APK': '下载的文件不是 APK 安装包',
  'Downloaded source file has an unexpected size': '下载的源文件大小异常',
  'EPUB has no rootfile': 'EPUB 缺少 rootfile 索引',
  'EPUB parsing from sources is not supported in Yomi yet': '暂不支持从源解析 EPUB',
  'Extension not found in your repos': '在你的仓库中找不到该扩展',
  'Extension runtime failed to start. ': '扩展运行时启动失败。',
  'Invalid extension package name': '扩展包名无效',
  'Java download failed its checksum; try again.': 'Java 下载校验失败，请重试。',
  'Java runtime unpacked but bin/': 'Java 运行时解压后缺少 bin/ 目录',
  'JRE unpacked but bin/java.exe is missing': 'JRE 解压后缺少 bin/java.exe',
  'Keep at least one category': '至少要保留一个分类',
  'Not a Shinkai/Yomi replica': '这不是 Shinkai/Yomi 的同步副本',
  'Not an Android DeepSync, Kototoro or Usagi backup (no index entry)': '这不是安卓版 DeepSync、Kototoro 或 Usagi 的备份（缺少索引条目）',
  'Novel plugins have no videos': '小说插件没有视频内容',
  'Novel plugins have text chapters, not image pages': '小说插件提供的是文字章节，不是图片页',
  'Only Mangayomi and LNReader sources provide novel text': '只有 Mangayomi 与 LNReader 源提供小说正文',
  'Path is outside your library folders': '该路径不在你的书架文件夹内',
  'Position must be between 0 and 100.': '位置必须在 0 到 100 之间。',
  'Repo address must start with http:// or https://': '仓库地址必须以 http:// 或 https:// 开头',
  'Response is too large': '返回内容过大',
  'Running scripts in a hidden web view is not supported in Yomi yet': '暂不支持在隐藏网页中运行脚本',
  'Size must be between 0 and 100.': '大小必须在 0 到 100 之间。',
  'That address is not an extension repo index': '该地址不是扩展仓库索引',
  'That file is not a Mangayomi JavaScript source': '该文件不是 Mangayomi JavaScript 源',
  'That file is not an LNReader plugin': '该文件不是 LNReader 插件',
  'That repo has no extensions in it': '该仓库里没有扩展',
  'That source is not installed any more': '该源已被卸载',
  'The extension file is missing. Reinstall it from the Extensions screen.': '扩展文件缺失，请在「扩展」页重新安装。',
  'The extension was converted but exposes no sources (it may need a newer runtime)': '扩展已转换，但未提供任何源（可能需要更新运行时）',
  'The source returned an empty chapter': '源返回了空章节',
  'The source returned no pages': '源没有返回任何页面',
  'The source returned no video links': '源没有返回视频链接',
  'This repo entry has no APK address': '该仓库条目没有 APK 地址',
  'This repo entry has no source address': '该仓库条目没有源地址',
  'Unknown provider': '未知的同步服务',
  'ZIP64 archives are not supported': '不支持 ZIP64 格式的压缩包',
  'Network error: ': '网络错误：',
  'Request failed': '请求失败',
  'Downloaded source file has an unexpected size.': '下载的源文件大小异常。',
  'ENOTFOUND': '找不到该地址（DNS 解析失败）',
  'Only http(s) addresses can be requested: ': '只能请求 http(s) 地址：',
  'Unsupported compression method ': '不支持的压缩方式：',
  'Corrupt zip entry: ': '压缩包条目损坏：',
  'Not a zip archive: ': '不是有效的 zip 压缩包：',
  'No such entry: ': '找不到条目：',
  'Could not unpack ': '无法解压：',
  'Unknown channel: ': '未知的调用通道：',
  'Unknown extension call: ': '未知的扩展调用：',
  'HTTP ${res.status} for ${url}': '请求失败（HTTP ${res.status}）：${url}',
  'Repo returned HTTP ${res.status}: ${url}': '仓库返回错误（HTTP ${res.status}）：${url}',
  'APK download failed (HTTP ${res.status}). The repo may have moved its files.': 'APK 下载失败（HTTP ${res.status}），仓库可能已迁移文件。',
  'Source download failed (HTTP ${res.status}). The repo may have moved its files.': '源下载失败（HTTP ${res.status}），仓库可能已迁移文件。',
  'Download failed (HTTP ${res.status}) for ${label}': '下载失败（HTTP ${res.status}）：${label}',
  'Extension "${src.name}" failed while ${what}: ${msgOf(e)}': '扩展「${src.name}」在${what}时出错：${msgOf(e)}',
  'Extension "${src.name}" failed while ${what}: ${m}': '扩展「${src.name}」在${what}时出错：${m}',
  'Extension "${src.name}" failed while loading the source: ${msgOf(e)}': '扩展「${src.name}」加载源时出错：${msgOf(e)}',
  'Plugin "${src.name}" failed while loading: ${msgOf(e)}': '插件「${src.name}」加载时出错：${msgOf(e)}',
  'MangaDex returned HTTP ${res.status}': 'MangaDex 返回错误（HTTP ${res.status}）',
  '${PROVIDERS[provider]?.name || \'The tracker\'} has no such title': '${PROVIDERS[provider]?.name || \'追踪器\'}上没有这个作品',
  'Invalid aes key size=': 'AES 密钥长度无效：',
  'The extension returned ${r.length} link(s) but none is a web address (first: "${String(r[0]?.url || r[0]?.videoUrl || \'empty\').slice(0, 60)}").': '扩展返回了 ${r.length} 个链接，但都不是网络地址（第一个：${String(r[0]?.url || r[0]?.videoUrl || \'empty\').slice(0, 60)}）。',
}

// 前缀匹配：主进程消息常在英文原文后面接动态内容（状态码、文件名、扩展名……）。
// 键越具体越优先，所以按长度从长到短匹配。
const PREFIX = [
  ['Add a GitHub OAuth client id first', '请先填写 GitHub OAuth 客户端 ID（或改用个人访问令牌）'],
  ['APK download failed (HTTP', 'APK 下载失败（HTTP'],
  ['Source download failed (HTTP', '源下载失败（HTTP'],
  ['Download failed (HTTP', '下载失败（HTTP'],
  ['Repo returned HTTP', '仓库返回错误（HTTP'],
  ['HTTP ${res.status} for', '请求失败（HTTP'],
  ['MangaDex returned HTTP', 'MangaDex 返回错误（HTTP'],
  ['Extension "', '扩展「'],
  ['Plugin "', '插件「'],
  ['Checksum mismatch for', '文件校验不匹配：'],
  ['Backup format', '备份格式版本过高，当前应用无法识别'],
  ['Invalid aes key size=', 'AES 密钥长度无效：'],
  ['Only http(s) addresses can be requested:', '只能请求 http(s) 地址：'],
  ['Unsupported compression method', '不支持的压缩方式：'],
  ['Corrupt zip entry:', '压缩包条目损坏：'],
  ['Not a zip archive:', '不是有效的 zip 压缩包：'],
  ['No such entry:', '找不到条目：'],
  ['Could not unpack', '无法解压：'],
  ['Unknown channel:', '未知的调用通道：'],
  ['Unknown extension call:', '未知的扩展调用：'],
  ['Network error:', '网络错误：'],
]

// 已翻译过的中文不再翻译一次（幂等）。
const TRANSLATED = new Set(Object.values(EXACT).concat(PREFIX.map((p) => p[1])))

export function translateError(msg) {
  if (typeof msg !== 'string' || !msg) return msg
  if (TRANSLATED.has(msg)) return msg
  let out = null
  if (Object.prototype.hasOwnProperty.call(EXACT, msg)) {
    out = EXACT[msg]
  } else {
    for (const [pre, zh] of PREFIX) {
      if (msg.startsWith(pre)) { out = zh + msg.slice(pre.length); break }
    }
  }
  return out == null ? msg : out
}

export const ERROR_DICT_SIZE = Object.keys(EXACT).length
