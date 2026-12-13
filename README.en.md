<div align="center">

# Omnibus

**A Chinese-localised build of Yomi / DeepSync** · Android · Windows · Linux

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Ray9426/omnibus?include_prereleases&style=for-the-badge&logo=github&label=Release)](https://github.com/Ray9426/omnibus/releases)

[简体中文](README.md) · English

</div>

---

## What is this

Omnibus is a **Simplified Chinese localisation** of [Yomi](https://github.com/Project-DeepSync/Yugen) / [DeepSync](https://github.com/Project-DeepSync/Yugen) — an anime, manga and light-novel reader with tracker sync (AniList, MyAnimeList, MangaBaka).

Upstream ships an all-English UI. Omnibus replaces **every UI string** with Simplified Chinese. No application logic was changed.

| Platform | Upstream name | Omnibus status |
|---|---|---|
| Android | Yugen | ✅ Localised (1183 strings), arm64-v8a |
| Windows | Yomi | ✅ Localised (612 strings), installer lets you pick the install folder |
| Linux | Shinkai | ✅ Localised (same string table as Windows), **no build published yet** |

## What changed in v0.1.0

1. **Full Android localisation** — 1183 Simplified Chinese strings added (strings 1101 + plurals 17 + cloudstream 40 + widget 32 + mode_fan 3); the UI went from "38% Chinese" to fully Chinese
2. **Full Windows / Linux localisation** — a central `t()` layer in the renderer plus a 612-entry string table, shared by both desktop targets
3. **Reworked Windows installer** — from one-click to a wizard with **a pickable install folder** and a Chinese UI; if the target folder does not exist you can still press Install and it gets created for you
4. **The portable build is now genuinely portable** — a new `.portable` marker makes the app keep its data in `Omnibus-W-Data\` next to the executable instead of `%APPDATA%`; you can move the whole folder anywhere
5. **Java 17 and the extension bridge are bundled** — Aniyomi / Mihon extensions run without a separate Java install
6. **Version numbering restarted at 0.1.0** — this is the first Omnibus release

## How to use

### Android

Download `Omnibus-A-v0.1.0-arm64.apk`, copy it to your phone and tap to install.

- **arm64-v8a only** (Android 8.0+); arm64 devices only
- Signed with a **debug key**: it installs fine, but it **cannot upgrade an upstream release-signed install** (you must uninstall upstream first, which loses your data)

### Windows

**Option 1 · Installer (recommended)**

Download `Omnibus-W-Setup-0.1.0-x64.exe` and run it:

1. Chinese UI; pick "install for me only" (no UAC prompt)
2. On the "Select install location" page press "Browse…" to choose a folder — **the default is `D:\Omnibus\`**
3. If the folder does not exist, Install still works and creates it for you

Data lives in `%APPDATA%\Yomi`.

**Option 2 · Portable**

Download `Omnibus-W-Portable-0.1.0-x64.zip`, unpack it anywhere (desktop, USB stick, D: drive), and run `Omnibus-W.exe`.

- The `.portable` file next to the exe is the portable switch: data goes into **`Omnibus-W-Data\` in the same folder**, never into `%APPDATA%`
- Move the whole folder (data included) anywhere; deleting the folder is a complete uninstall and leaves nothing behind
- To switch back to normal mode, delete `.portable` and restart — data then returns to `%APPDATA%`

## Known issues

- **The Windows build is unsigned** — SmartScreen will say "More info → Run anyway"
- **The Android build uses a debug key** — it cannot upgrade an upstream release-signed install (uninstall first)
- **Linux is localised but not packaged** — this machine has no WSL / Docker, so it ships from CI
- **Desktop verification was DOM-stub level plus a dev:web server run** — the real window UI has not been walked through page by page
- **A few dynamically assembled desktop strings are still English** (e.g. "N chapters", "N episodes")
- **Upstream sync risk** — upstream wording changes will invalidate some entries; Omnibus ships a mismatch-detection script that lists all of them, and only the string table needs editing

## How this differs from upstream

| | Omnibus | Upstream DeepSync |
|---|---|---|
| UI language | Simplified Chinese | English |
| Package id / protocol | `com.kotatsu.deepsync` / `deepsync://` **fully preserved** | same |
| Desktop English source strings | kept in code, wrapped in `t('...')` | — |
| String table keys | the English originals — run the script after an upstream wording change to list mismatches | — |

In other words: **tracking upstream will not lose your data and will not overwrite your customisations**.

## Building

```bash
# Desktop
cd desktop/yomi
npm install
npm run dev:web        # dev server
npm run dist:win       # Windows packages (zip + Setup.exe)

# Android
cd android
./gradlew :app:assembleRelease
```

Windows packaging needs the Java 17 JRE and the extension bridge jar under `desktop/yomi/build/win/` (`npm run fetch:win-runtime`).

## Licence

**GPL-3.0** — this project is a modification of [DeepSync](https://github.com/Project-DeepSync/Yugen) and follows its GPL-3.0 licence.

The complete source is included in this repository. Credits go to the original author [Arthurpendragon9876](https://github.com/Arthurpendragon9876) and to the whole open-source manga reader community.

The upstream README is preserved at [docs/UPSTREAM_README.md](docs/UPSTREAM_README.md).

## File list

| File | Bytes | Notes |
|---|---|---|
| `Omnibus-A-v0.1.0-arm64.apk` | 23,612,613 | Android, arm64-v8a only |
| `Omnibus-W-Portable-0.1.0-x64.zip` | 195,267,194 | Windows portable |
| `Omnibus-W-Setup-0.1.0-x64.exe` | 151,971,568 | Windows installer |
| `SHA256SUMS.txt` | — | Checksums |
