# Translation glossary and cloud consent

Two things keep a translated novel consistent and transparent across Yugen (Android), Yomi (Windows) and
Shinkai (Linux): one **glossary per series** that travels with sync, and an explicit **approval** before chapter
text is sent to a remote translation service.

## Glossary

A glossary is one JSON document per series. Android keeps it in the SharedPreferences file `deepsync_glossary`,
one key per series, and cloud sync already tracks that file (`SyncPrefs`), so it rides in the replica's `prefs`
list next to reading progress. Newest edit wins **per series** (the same rule as every other synced pref).

### Wire format (schema 1)

```json
{
  "schema": 1,
  "series": "-7342019284719",
  "title": "Series title",
  "retain_honorifics": true,
  "entries": [
    { "source": "田中", "target": "Tanaka", "kind": "name" },
    { "source": "魔王城", "target": "the Demon Lord's Castle", "kind": "term" },
    { "source": "さん", "target": "-san", "kind": "honorific" }
  ],
  "updated_at": 1764400000000
}
```

| Field | Meaning |
|---|---|
| `schema` | Integer, currently `1`. Readers ignore unknown fields and must keep them when re-saving. |
| `series` | The series id: the same `manga_id` history and bookmarks use in the replica. |
| `retain_honorifics` | When true, honorifics stay attached to names (see below). |
| `entries[].source` | The text as it appears in the original. Matched exactly, case-sensitive. |
| `entries[].target` | The text as it must appear in the translation. |
| `entries[].kind` | `name`, `term` (default) or `honorific`. |
| `updated_at` | Epoch millis of the last edit (informational; the sync version decides the winner). |

Canonical form: compact JSON, entries sorted by `source`, so identical glossaries hash identically.

### Sync record

In the replica `prefs` list a glossary is a normal record:

```json
{ "file": "deepsync_glossary", "key": "series:<series id>", "value": "<the JSON above, as a string>", "v": 1764400000000 }
```

A series whose glossary was emptied is removed (`value` null, a tombstone for that key). The `prefs` list is only
published when *Settings* is among the content types a device syncs.

### Applying a glossary to text

The engines used are plain machine translation with no instructions, so terms are protected instead of
requested: before sending, every matching `source` is swapped for an opaque marker, and after the reply each
marker is swapped for the entry's `target`.

- Markers look like `QZ<n>ZQ`; accept added spaces and any case when swapping back.
- Longest `source` first. Latin-script sources only match as whole words; CJK sources match anywhere.
- With `retain_honorifics`, each `name` entry also produces `name + honorific` for every honorific (the
  `honorific` entries, or when there are none: さん -san, くん/君 -kun, ちゃん -chan, 様/さま -sama, 先輩 -senpai,
  先生 -sensei, 殿 -dono, 씨 -ssi, 님 -nim, 선배 -sunbae), so "田中さん" becomes "Tanaka-san". These combined
  forms win over the bare name.
- A cached translation must be keyed by the glossary's content as well as the text and languages.

## Cloud consent

Before the first chapter text goes to a remote provider the reader shows a preview and asks once per provider:

- the endpoints that will receive it (for the Google web endpoint: `translate.googleapis.com`,
  `translate.google.com`), the language pair, how much text this chapter is, and the start of it exactly as it would
  be sent (after redaction);
- what is held back: glossary terms always, plus the two options *links and email addresses* (on by default) and
  *long numbers* (off by default). Held-back text is swapped for markers the same way as glossary terms and is
  restored locally, so it is never sent;
- *Send and translate* approves the provider (and stores the two options); *Turn translation off* declines.

Until approved, chapters open in their original language and downloads are saved untranslated. The answer is stored
per provider **on that device only** (`deepsync_translation_consent`, not synced), and can be reviewed or withdrawn
in the reader's translation settings (*Cloud translation privacy*). Cached translations need no approval, since
nothing is sent.

## Status per app

| App | Glossary | Consent preview |
|---|---|---|
| Yugen (Android) | Implemented (`reader/ui/epub/translate/`) | Implemented |
| Yomi (Windows), Shinkai (Linux) | Not implemented: neither app has a translation feature or the replica sync yet. This document is the contract for when they do, so a glossary written on one device reads the same on another. | Same |
