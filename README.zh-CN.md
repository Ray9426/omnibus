<div align="center">

# Omnibus

**三端中文化的 Yomi / DeepSync** · Android · Windows · Linux

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Ray9426/omnibus?include_prereleases&style=for-the-badge&logo=github&label=Release)](https://github.com/Ray9426/omnibus/releases)

简体中文 · [English](README.en.md)

</div>

---

## 这是什么

Omnibus 是 [Yomi](https://github.com/Project-DeepSync/Yugen) / [DeepSync](https://github.com/Project-DeepSync/Yugen) 的**中文化分支**——一个追番 / 追漫 / 追轻小说的阅读器，支持 AniList / MyAnimeList / MangaBaka 同步。

上游界面全英文，Omnibus 把**界面文字整层换成简体中文**，功能逻辑一行没动。

| 平台 | 上游叫 | Omnibus 状态 |
|---|---|---|
| Android | Yugen | ✅ 已中文化（1183 条词条），arm64-v8a |
| Windows | Yomi | ✅ 已中文化（612 条词条），安装向导可自选安装位置 |
| Linux | Shinkai | ✅ 已中文化（同 Windows 词表），**暂未出包** |

## 这次改了什么（v0.1.0）

1. **Android 全界面中文化** —— 补齐 1183 条简中词条（strings 1101 + plurals 17 + cloudstream 40 + widget 32 + mode_fan 3），界面从「38% 中文」变成全中文
2. **Windows / Linux 全界面中文化** —— 新增 renderer 中央 `t()` 层 + 612 条词表，Windows/Linux 两端共用同一套词表
3. **Windows 安装器改版** —— 从「一键安装」改成安装向导，**可自选安装位置**、中文界面；目标目录不存在时直接点安装，程序自动创建
4. **Windows 便携版真便携** —— 新增 `.portable` 标记机制，数据存在 exe 同级的 `Omnibus-W-Data\`，不碰 `%APPDATA%`；整个文件夹可以随便搬走
5. **内置 Java 17 与扩展桥接** —— Aniyomi / Mihon 扩展可以直接跑，不用另装 Java
6. **版本号从 0.1.0 重新起算** —— 这是 Omnibus 的第一个版本

## 怎么用

### Android

下载 `Omnibus-A-v0.1.0-arm64.apk`，传到手机点安装。

- 仅 **arm64-v8a**（Android 8.0+），arm64 机型可装
- 用 **debug key** 签名：能装，但**不能覆盖安装上游正式签名的包**（需先卸载上游，会丢数据）

### Windows

**方式一 · 安装版（推荐）**

下载 `Omnibus-W-Setup-0.1.0-x64.exe`，双击安装：

1. 中文界面，选「仅为当前用户安装」（不弹 UAC）
2. 「选定安装位置」页可点「浏览…」自选目录，**默认 `D:\Omnibus\`**
3. 目标目录不存在也能直接点安装，程序自动创建

数据存 `%APPDATA%\Yomi`。

**方式二 · 便携版**

下载 `Omnibus-W-Portable-0.1.0-x64.zip` 解压到任意目录（桌面、U 盘、D 盘都行），双击 `Omnibus-W.exe`。

- 目录里的 `.portable` 是便携开关：数据存**同级 `Omnibus-W-Data\`**，不碰 `%APPDATA%`
- 整个文件夹（含数据）随便搬走；删掉整个文件夹 = 彻底卸载，系统不留痕迹
- 想改成普通模式：删掉 `.portable` 再启动，数据就回到 `%APPDATA%`

## 已知问题

- **Windows 包未签名** —— SmartScreen 会提示「更多信息 → 仍要运行」
- **Android 用 debug key 签名** —— 不能覆盖安装上游正式包（需先卸载）
- **Linux 端已改词表但未出包** —— 本机没有 WSL / Docker，走 CI 出
- **桌面端只做了 DOM 桩级渲染验证与 dev:web 起服验证** —— 真窗 UI 未逐页走查
- **桌面端少数动态拼接文案仍是英文**（如「N chapters」「N episodes」）
- **上游同步风险** —— 上游更新后部分词条会失配；Omnibus 有一套失配检测脚本，列出全部失配项，只需改词表一个文件

## 与上游的差异

| | Omnibus | 上游 DeepSync |
|---|---|---|
| 界面语言 | 简体中文 | 英文 |
| 包标识 / 协议 | `com.kotatsu.deepsync` / `deepsync://` **全部保留** | 同 |
| 桌面端英文原句 | 保留在代码里，只包一层 `t('...')` | — |
| 词表 key | 即英文原文，上游改词后跑脚本列失配 | — |

换句话说：**升级上游不会丢你的数据，也不会覆盖你的个性化设置**。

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

## 许可

**GPL-3.0** —— 本项目基于 [DeepSync](https://github.com/Project-DeepSync/Yugen) 修改，遵循其 GPL-3.0 许可。

源码完整包含在本仓库中。致谢原作者 [Arthurpendragon9876](https://github.com/Arthurpendragon9876) 与整个开源漫画阅读器社区。

上游原始 README 见 [docs/UPSTREAM_README.md](docs/UPSTREAM_README.md)。

## 文件清单

| 文件 | 字节 | 说明 |
|---|---|---|
| `Omnibus-A-v0.1.0-arm64.apk` | 23,612,613 | Android，仅 arm64-v8a |
| `Omnibus-W-Portable-0.1.0-x64.zip` | 195,267,194 | Windows 便携版 |
| `Omnibus-W-Setup-0.1.0-x64.exe` | 151,971,568 | Windows 安装版 |
| `SHA256SUMS.txt` | — | 校验和 |
