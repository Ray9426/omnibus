<div align="center">

# Omnibus-W

**追番 · 追漫 · 追轻小说 —— 为 Windows 重做的桌面客户端**

[![Release](https://img.shields.io/github/v/release/Ray9426/omnibus?include_prereleases&style=for-the-badge&logo=github&label=Release)](https://github.com/Ray9426/omnibus/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D4?style=for-the-badge&logo=windows11&logoColor=white)](#下载与安装)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg?style=for-the-badge)](LICENSE)

[下载最新版](https://github.com/Ray9426/omnibus/releases) · [问题反馈](https://github.com/Ray9426/omnibus/issues)

</div>

## 这是什么

Omnibus-W 是在 Yomi / DeepSync 上游框架上重做的 **Windows 桌面客户端**。界面、书架、主题和阅读链路都按日常追番 / 追漫 / 追轻小说的习惯重新实现；从 0.5.0 起独立维护，不再跟随上游同步。

- **本地优先**：作品、进度、书架和设置都存在本机，不登录任何账号也能完整使用。
- **免费开源**：GPL-3.0，源码与构建脚本都在本仓库。

## 功能

### 书架（首页）

- 动画 / 漫画 / 轻小说三个板块各自拥有独立书架。
- 在线收藏、本地导入、离线下载统一上架混排，同一作品合并为一张卡片。
- 5 种显示模式（默认为封面网格，列数可自适应或手动调节）、8 项筛选（已下载 / 未读 / 阅读过 / 已添加书签 / 已完结 / 自定义更新频率 / R18 三态 / 分类）、9 种排序和 3 种分组（状态 / 来源 / 分类）。
- 就地搜索：不跳页，直接过滤当前书架。
- 每个板块分别记住显示模式、列数、排序、分组和筛选。
- 卡片右键与快捷菜单、添加作品弹窗、分类管理，以及详情页内的书架管理区。

### 发现 / 搜索 / 详情

- 元数据源可切换：Bangumi / AniList / MyAnimeList。
- 发现页提供热门、排行、分类与番剧时间表；搜索页可查动画 / 漫画 / 轻小说；详情页包含简介、标签、角色、制作人员、关联条目、章节表和评论。
- 追踪来源支持仅本地 / Bangumi / AniList / MAL；不登录也能使用本地记录，连接账号后同步收藏与进度。

### 播放 / 阅读

- 支持 Aniyomi / Mihon / Mangayomi / LNReader 系扩展仓库，中文源自动优先匹配。
- **动画**：在线源 / 本地视频 / 离线缓存播放，弹幕（弹弹play 凭证与本地 XML）、字幕、音轨、倍速、换源和断点续播。
- **漫画**：单页与条漫模式、阅读进度、离线缓存。
- **轻小说**：TXT / EPUB 导入阅读，支持主题、字体、目录和阅读设置。

### 本地与离线

- 本地文件扫描与拖拽导入：视频、图片文件夹 / CBZ、TXT / EPUB；本地页统一管理导入、路径、扫描和删除。
- 离线下载：动画（HLS）、漫画、小说缓存到本地，断网也能看。
- 更新检查：定时比较在看作品的新章节，写入书架角标并弹出 Windows 系统通知。

### 外观与 Windows 集成

- **13 套主题**：浅色默认 Catppuccin Latte，深色默认 Catppuccin Mocha，可跟随系统；另有 Solarized Light、GitHub Light、Gruvbox Light、PicACG 浅色、JM 橙、Tokyo Night、Nord、Dracula、One Dark、Gruvbox Dark、PicACG 深色。
- **右下角板块切换**：按住 Q 弹方块，向左上 90° 弧形展开，拖到目标松手切换，配色随主题变化；在其他页面切换板块时会停留在当前类型页（发现→发现、搜索→搜索、本地→本地）。
- **返回链路**：详情页从哪进入就退回哪（书架 / 发现 / 搜索 / 本地 / 上一个详情），阅读页和播放页返回到对应详情。
- Windows 安装版与便携版、托盘、任务栏跳转列表与进度、系统通知。

## 下载与安装

从 [Releases](https://github.com/Ray9426/omnibus/releases) 下载最新版本（当前 **v0.5.0**）。

**安装版（推荐）**：`Omnibus-W-Setup-0.5.0-x64.exe`

- 安装向导可自选安装位置，默认 `D:\Omnibus`，创建开始菜单和桌面快捷方式。
- 用户数据保存在 `%APPDATA%\Omnibus-W`。

**便携版**：`Omnibus-W-Portable-0.5.0-x64.zip`

- 解压后运行 `Omnibus-W.exe`，数据保存在同级的 `Omnibus-W-Data\`，整个文件夹可以搬移。

> 安装包未签名，Windows SmartScreen 提示时选择「更多信息 → 仍要运行」。
> 重制版 0.5.0 使用新的数据布局，不迁移 0.1.x 的旧用户数据。

## 从源码运行与构建

环境：Windows 10 / 11 x64、Node.js 20+。

```powershell
cd desktop\yomi
npm install
npm start        # 启动 Electron
npm test         # 运行单元测试
npm run dist:win # 生成安装器与便携版 zip，输出在 dist\
```

- 请把仓库放在纯英文路径下构建；需要时可通过 `ELECTRON_CACHE`、`ELECTRON_BUILDER_CACHE` 指定缓存目录。
- 渲染层在 `desktop/yomi/renderer/`（原生 ESM，无打包器），主进程在 `desktop/yomi/main/`。

## 数据目录

- 安装版：`%APPDATA%\Omnibus-W`
- 便携版：`Omnibus-W.exe` 同级的 `Omnibus-W-Data\`

卸载程序不会删除用户数据；需要彻底清理时手动删除上述目录。

## 项目边界与上游

- 本仓库是一条独立重制线：从 0.5.0 起不再同步上游，只维护 Windows 版 **Omnibus-W**（`desktop/yomi`）。
- 仓库中保留了上游的 `android/`、`desktop/shinkai/` 源码目录作为参考，不在本重制线的维护和发布范围内。
- 0.1.x 的旧发布记录和 tag 保留在 Releases 中作为历史归档。
- 上游框架：[Arthurpendragon9876/Yugen](https://github.com/Arthurpendragon9876/Yugen)（DeepSync / Yomi）。感谢上游以及 Kotatsu、Mihon、LNReader 等开源社区。

## 许可

[GPL-3.0-only](LICENSE)