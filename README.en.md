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
As of v0.1.4 the **data is Chinese too** — not just buttons, but titles, synopses, genres and chapter names.

| Platform | Upstream name | Omnibus status |
|---|---|---|
| Android | Yugen | ✅ Localised, arm64-v8a |
| Windows | Yomi | ✅ Localised + Chinese data source, packaged |
| Linux | Shinkai | ✅ Localised (same string table as Windows), **no build published yet** |

---

## What this branch adds (not in upstream)

### Chinese metadata

- **Bangumi as a fourth metadata source** — Chinese titles, synopses and tags are native fields (97% coverage measured)
- **Chinese chapter names** — Bangumi's chapter names are Chinese to begin with (all 36 chapters of *Frieren*)
- **Traditional → Simplified conversion** applied automatically
- **Community Chinese title table** for AniList entries

### Two-column category dropdown

The mode dropdown in the top-right of Home is now **two columns**: Bangumi on the left, AniList on the right. Each platform's categories follow its own catalogue structure — they are not forced into one another's taxonomy.

- **Left — Bangumi (11)**: the official `SubjectCategory` enum — TV / OVA / Movie / Web, Manga / Artbook / Novel / Light novel, Film / TV drama / Variety show
- **Right — AniList (3)**: the official `MediaType` only has Anime / Manga / Novel

### Content cache

Open a page and it **renders from cache immediately**; the network refreshes in the background and swaps the data in when it arrives.

- Bucketed by feature: Home rows / Title details / Search results / Schedule / Collections / Episodes
- Written to disk, so it survives a restart
- Settings → Data & backup → Cache management — **each bucket can be cleared on its own**

### Bangumi tracking

Tracking (status, progress, score) follows the active metadata source: switch to Bangumi and your list is written to the Bangumi collection box.

- The five collection states: Wish / Done / Doing / On hold / Dropped
- Scores and comments come from Bangumi itself
- Official OAuth runs through the browser (a one-shot local callback server → system browser → press "Authorise" → the token comes back on its own)

### Full Bangumi detail pages

Whatever the entry says on Bangumi, it shows up here — block for block with bangumi.tv:

- **The complete infobox** — Chinese title, aliases, episode count, broadcast start/end/day, TV stations, director, series composition, scripts, storyboards, episode direction, character design, production, planning, music, OP·ED storyboards… (28 fields measured)
- **Site rating** — how many people gave each score from 1 to 10 (bar chart), the average, the site's own rank and the total number of ratings
- **Collection counts** — wish / doing / collected / on hold / dropped, as one proportional bar with a legend
- **Characters with voice actors** — portrait, Chinese name, role (lead / supporting / cameo / narrator) and who voices them
- **Staff** — grouped by job (director, series composition, scripts, key animation, animation director…), key roles first, each group expandable
- **Related entries** — novels, tankōbon, sequels, opening and ending themes, soundtracks, drama CDs
- **Chinese episode table** — every episode's Chinese title, air date, comment count and synopsis
- **User comments** — author, score, status, timestamp, text
- **Real tag counts** — how many people tagged each item (not AniList's percentages)

### Other

- **Whole-UI** localisation (1059 string table entries), not a page-by-page machine translation
- Android: 1183 strings (strings 1101 + plurals 17 + cloudstream 40 + widget 32)
- Reworked Windows installer with a pickable install folder and a Chinese UI
- The Windows portable build is genuinely portable: a `.portable` marker keeps data next to the exe, so the whole folder can be moved anywhere
- Java 17 and the extension bridge are bundled, so Aniyomi / Mihon extensions run out of the box

---

## What upstream already does (kept as-is)

These all come from upstream DeepSync / Yomi; Omnibus did not touch the logic:

- **Multiple metadata sources** — AniList, MyAnimeList, MangaBaka sync
- **Local library** — point it at folders and it scans anime, manga (cbz, image folders) and novels (epub)
- **Built-in player + mpv** — subtitles, audio tracks, speed, picture-in-picture, keyboard shortcuts
- **Manga / novel readers** — themes, fonts, page-turn style, grouping
- **Extension system** — runs Aniyomi / Mihon / Mangayomi / LNReader extensions
- **Cloud sync** — GitHub, Dropbox, OneDrive, WebDAV, covering progress, favourites, history and library links
- **Favourites and categories** — multiple folders, progress tracking, scores
- **Chapter pages / books** — multi-source chapters, bookmarks, page previews
- **Windows niceties** — Mica / Acrylic material, system accent colour, tray, taskbar progress, launch at sign-in, quiet updates
- **Android** — Kotatsu / DropSauce core, extensions, downloads, widgets

---

## How to use

### Android

Download `Omnibus-A-v0.1.2-arm64.apk`, copy it to your phone and tap to install.

- **arm64-v8a only** (Android 8.0+); arm64 devices only
- Signed with a **debug key**: it installs fine, but it **cannot upgrade an upstream release-signed install** (you must uninstall upstream first, which loses your data)

### Windows

Grab the latest build from the [Releases page](https://github.com/Ray9426/omnibus/releases) (currently **v0.1.4**).

**Option 1 · Installer (recommended)**

Download `Omnibus-W-Setup-0.1.4-x64.exe` and run it:

1. Chinese UI; pick "install for me only" (no UAC prompt)
2. On the "Select install location" page press "Browse…" to choose a folder
3. If the folder does not exist, Install still works and creates it for you

Data lives in `%APPDATA%\Yomi`.

**Option 2 · Portable**

Download `Omnibus-W-Portable-0.1.4-x64.zip`, unpack it anywhere (desktop, USB stick, D: drive), and run `Omnibus-W.exe`.

- The `.portable` file next to the exe is the portable switch: data goes into **`Omnibus-W-Data\` in the same folder**, never into `%APPDATA%`
- Move the whole folder (data included) anywhere; deleting the folder is a complete uninstall and leaves nothing behind

### Switching to the Chinese data source

Bangumi's TV anime is the default. Open the mode dropdown in the top-right and pick from the left column:

- **Bangumi**: TV / OVA / Movie / Web / Manga / Artbook / Novel / Light novel / Film / TV drama / Variety show
- **AniList**: Anime / Manga / Novel

### Signing in to Bangumi (for tracking)

Settings → Trackers → Bangumi:

1. Create an app at <https://bgm.tv/dev/app/create> with the callback URL `http://127.0.0.1:0/callback`
2. Enter the App ID and App Secret it shows, then press Connect
3. A browser window opens — press Authorise and the token comes back automatically

---

## Known issues

- **The Windows build is unsigned** — SmartScreen will say "More info → Run anyway"
- **The Android build uses a debug key** — it cannot upgrade an upstream release-signed install (uninstall first)
- **Writing Bangumi collections needs the `write:collection` scope** — Bangumi's OAuth has not opened up the scope parameter yet; reading the collection box works, writing depends on what the account is granted
- **Bangumi's edge nodes reset concurrent connections** — the first TLS handshake is dropped when too many requests land at once; the client now goes serial with backoff, which costs about 3–4 seconds on a detail page's first load
- **Linux is localised but not packaged** — this machine has no WSL / Docker, so it ships from CI
- **Existing installs still show romaji titles** — change it in Settings; fresh installs default to Chinese

---

## How this differs from upstream

| | Omnibus | Upstream DeepSync |
|---|---|---|
| UI language | Simplified Chinese | English |
| Title data | Chinese (native from Bangumi, community table for AniList) | English |
| Package id / protocol | `com.kotatsu.deepsync` / `deepsync://` **fully preserved** | same |
| Desktop English source strings | kept in code, wrapped in `t('...')` | — |
| String table keys | the English originals — run the script after an upstream wording change to list mismatches | — |

In other words: **tracking upstream will not lose your data and will not overwrite your customisations**.

---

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

## Credits

- [Bangumi](https://bgm.tv) — Chinese metadata and user comments
- [AniList](https://anilist.co) — metadata and tracking
- [MangaDex](https://mangadex.org) — manga chapters
- [Project-DeepSync](https://github.com/Project-DeepSync/Yugen) — the upstream project
