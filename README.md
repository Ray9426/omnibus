<div align="center">

# Omnibus

**三端中文化的 Yomi / DeepSync** · Android · Windows · Linux

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Ray9426/omnibus?include_prereleases&style=for-the-badge&logo=github&label=Release)](https://github.com/Ray9426/omnibus/releases)

简体中文 · [English](README.en.md)

</div>

---

## 这是什么

Omnibus 是 [Yomi](https://github.com/Project-DeepSync/Yugen) / [DeepSync](https://github.com/Project-DeepSync/Yugen) 的**中文化分支**——一个追番 / 追漫 / 追轻小说的阅读器。

上游界面全英文，Omnibus 把**界面文字整层换成简体中文**，功能逻辑一行没动。
到 v0.1.4 为止，**界面与作品数据都是中文的**——不只是按钮，作品名、简介、题材、章节名全部走中文。

| 平台 | 上游叫 | Omnibus 状态 |
|---|---|---|
| Android | Yugen | ✅ 已中文化，arm64-v8a |
| Windows | Yomi | ✅ 已中文化 + 中文数据源，已出包 |
| Linux | Shinkai | ✅ 已中文化（与 Windows 同词表），**暂未出包** |

---

## 支线新增功能（上游没有的）

### 中文作品数据

- **Bangumi 作为第四个元数据源** —— 中文名、中文简介、中文标签都是原生字段，覆盖率实测 97%
- **中文章节名** —— Bangumi 的章节名本身是中文，《葬送的芙莉莲》36 章全中文
- **繁简转换** —— 自动把繁体条目转成简体
- **社区中文名表** —— AniList 侧的条目也带中文名

### 双列分类下拉

首页右上角的模式下拉改成**双列**：左列 Bangumi、右列 AniList。两个平台的分类各按自身目录结构划分，不互相套用。

- **左列 Bangumi（11 项）** —— 官方 `SubjectCategory` 枚举：TV 动画 / OVA / 剧场版 / 网络动画、漫画 / 画集 / 小说 / 轻小说、电影 / 电视剧 / 综艺
- **右列 AniList（3 项）** —— 官方 `MediaType` 只有 Anime / Manga / Novel 三种

### 内容缓存

点进一个页面**先读缓存立即显示**，网络在后台慢慢刷，刷完自动更新，不用等。

- 按项目分桶：首页列表 / 作品详情 / 搜索结果 / 日程更新 / 收藏盒 / 章节列表
- 落盘，重启后仍在
- 设置 → 数据与备份 → 缓存管理，**每个分类可以单独清除**

### Bangumi 追踪

追踪（收藏状态 / 进度 / 评分）跟着元数据源走：切到 Bangumi 就写进 Bangumi 的收藏盒。

- 收藏盒五种状态：想看 / 看过 / 在看 / 搁置 / 抛弃
- 评分与评论都取自 Bangumi 站内
- 官方 OAuth 走浏览器授权（本机起一次性回调服务 → 系统浏览器 → 点「授权」→ 令牌自动回传）

### Bangumi 详情页全量

条目在 Bangumi 上写了什么，就全部搬过来 —— 与网页版 bangumi.tv 逐块对齐：

- **infobox 全部字段** —— 中文名、别名、话数、放送开始/结束/星期、播放电视台、导演、系列构成、脚本、分镜、演出、人物设定、制作、企划、音乐制作、OP·ED 分镜……（实测 28 条）
- **站内评分** —— 1–10 分各多少人（柱状分布）、站内平均分、站内排名（第几名）、总评价人数
- **收藏统计** —— 想看 / 在看 / 看过 / 搁置 / 抛弃 各多少人，一条按比例分段的长条 + 图例
- **角色（含声优）** —— 角色头像、中文角色名、定位（主角 / 配角 / 闲角 / 旁白）、该角色的配音演员
- **制作人员** —— 按职位分组（导演 / 系列构成 / 脚本 / 原画 / 作画监督……），关键职位排前，每组可展开全部
- **关联条目** —— 书籍 / 单行本 / 续集 / 片头曲 / 片尾曲 / 原声集 / 广播剧
- **中文章节表** —— 每集的**中文标题**、放送日期、吐槽数与剧情简介
- **站内评论** —— 用户、评分、收藏状态、时间、正文
- **标签真实票数** —— 每个标签下有多少人打标（不是 AniList 那种百分比）

### 其它

- 界面**整层**中文化（词表 1059 条），不是逐页机翻
- Android 词表 1183 条（strings 1101 + plurals 17 + cloudstream 40 + widget 32）
- Windows 安装向导改版，可自选安装位置、中文界面
- Windows 便携版真便携：`.portable` 标记，数据存 exe 同级，整个文件夹随便搬
- 内置 Java 17 与扩展桥接，Aniyomi / Mihon 扩展直接跑

---

## 上游已实现的功能（Omnibus 保留）

这些是上游 DeepSync / Yomi 本来就有的，Omnibus 没动逻辑：

- **多数据源** —— AniList、MyAnimeList、MangaBaka 同步
- **本地书架** —— 指向文件夹即扫出作品，动画 / 漫画（cbz、图片夹）/ 轻小说（epub）
- **内置播放器 + mpv** —— 字幕、音轨、倍速、画中画、快捷键
- **漫画 / 轻小说阅读器** —— 主题、字体、翻页方式、分组排序
- **扩展系统** —— 跑 Aniyomi / Mihon / Mangayomi / LNReader 的扩展
- **云同步** —— GitHub、Dropbox、OneDrive、WebDAV，含进度、收藏、历史、书架关联
- **收藏与分类** —— 多个收藏夹、进度追踪、评分
- **章节页 / 书籍** —— 多来源章节、书签、页面预览
- **Windows 特性** —— Mica / Acrylic 材质、系统强调色、托盘、任务栏进度、开机启动、静默更新
- **Android** —— Kotatsu / DropSauce 内核、扩展、下载、Widget

---

## 怎么用

### Android

下载 `Omnibus-A-v0.1.2-arm64.apk`，传到手机点安装。

- 仅 **arm64-v8a**（Android 8.0+）
- 用 **debug key** 签名：能装，但**不能覆盖安装上游正式签名的包**（需先卸载上游，会丢数据）

### Windows

从 [Releases 页](https://github.com/Ray9426/omnibus/releases) 下载最新版本（当前 **v0.1.4**）。

**方式一 · 安装版（推荐）**

下载 `Omnibus-W-Setup-0.1.4-x64.exe`，双击安装：

1. 中文界面，选「仅为当前用户安装」（不弹 UAC）
2. 「选定安装位置」页可点「浏览…」自选目录
3. 目标目录不存在也能直接点安装，程序自动创建

数据存 `%APPDATA%\Yomi`。

**方式二 · 便携版**

下载 `Omnibus-W-Portable-0.1.4-x64.zip` 解压到任意目录，双击 `Omnibus-W.exe`。

- 目录里的 `.portable` 是便携开关：数据存**同级 `Omnibus-W-Data\`**，不碰 `%APPDATA%`
- 整个文件夹（含数据）随便搬走；删掉整个文件夹 = 彻底卸载，系统不留痕迹

### 换成中文数据源

默认就是 Bangumi 的 TV 动画。右上角模式下拉 → 左列选分类即可：

- **Bangumi 侧**：TV 动画 / OVA / 剧场版 / 网络动画 / 漫画 / 画集 / 小说 / 轻小说 / 电影 / 电视剧 / 综艺
- **AniList 侧**：Anime / Manga / Novel

### 登录 Bangumi（用于追踪）

设置 → 追踪服务 → Bangumi：

1. 在 <https://bgm.tv/dev/app/create> 创建应用，回调地址填 `http://127.0.0.1:0/callback`
2. 填入显示的 App ID 与 App Secret，点「连接」
3. 浏览器会打开授权页，点「授权」，令牌自动回传

---

## 已知问题

- **Windows 包未签名** —— SmartScreen 会提示「更多信息 → 仍要运行」
- **Android 用 debug key 签名** —— 不能覆盖安装上游正式包（需先卸载）
- **Bangumi 写收藏需要 write:collection 权限** —— 官方 OAuth 的 scope 参数尚未开放，读收藏盒正常，写入视账号授权情况
- **Bangumi 边缘节点会掐断并发连接** —— 同一时刻发太多请求时首个 TLS 握手会被重置；已改成串行 + 退避重试，代价是详情页首屏约 3–4 秒
- **Linux 端已改词表但未出包** —— 本机没有 WSL / Docker，走 CI 出
- **老用户标题语言仍是罗马字** —— 设置里改一下；新装默认中文

---

## 与上游的差异

| | Omnibus | 上游 DeepSync |
|---|---|---|
| 界面语言 | 简体中文 | 英文 |
| 作品数据 | 中文（Bangumi 原生 / AniList 社区表） | 英文 |
| 包标识 / 协议 | `com.kotatsu.deepsync` / `deepsync://` **全部保留** | 同 |
| 桌面端英文原句 | 保留在代码里，只包一层 `t('...')` | — |
| 词表 key | 即英文原文，上游改词后跑脚本列失配 | — |

换句话说：**升级上游不会丢你的数据，也不会覆盖你的个性化设置**。

---

## 编译

```bash
# 桌面端
cd desktop/yomi
npm install
npm run dev:web        # 开发服务器
npm run dist:win       # 出 Windows 包（zip + Setup.exe）

# Android
cd android
./gradlew :app:assembleRelease
```

Windows 打包需要 Java 17 JRE 与扩展桥接 jar，放在 `desktop/yomi/build/win/` 下（`npm run fetch:win-runtime`）。

---

## 许可

**GPL-3.0** —— 本项目基于 [DeepSync](https://github.com/Project-DeepSync/Yugen) 修改，遵循其 GPL-3.0 许可。

源码完整包含在本仓库中。致谢原作者 [Arthurpendragon9876](https://github.com/Arthurpendragon9876) 与整个开源漫画阅读器社区。

上游原始 README 见 [docs/UPSTREAM_README.md](docs/UPSTREAM_README.md)。

## 致谢

- [Bangumi](https://bgm.tv) —— 中文元数据与站内评论
- [AniList](https://anilist.co) —— 元数据与追踪
- [MangaDex](https://mangadex.org) —— 漫画章节
- [Project-DeepSync](https://github.com/Project-DeepSync/Yugen) —— 上游本体
