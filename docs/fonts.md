# Fonts: what a project draws with, and missing open fonts fetched

A text clip names its font (`"fontFamily"`); a lyric motion clip's look names its faces (Dela Gothic One,
Zen Old Mincho, IBM Plex Mono …). For each family ave looks, in this order, at:

1. the project's own [`"fonts"`](schema.md#fonts) and `"fontMap"` — font files next to the project;
2. the **font store** — open fonts ave fetched before (`<tool folder>/.cache/fonts/`);
3. the fonts installed on this machine;
4. otherwise: **fetched now** when the command draws (render, frame, preview, `lyric try`, check, layout) and
   the family is an open font of Google Fonts — or else a fallback face, and a warning that says which.

`ave fonts --project film.json` lists every family a project uses (text clips and lyric looks) and where each
comes from; `ave validate` warns about a missing one and says what will happen to it.

## What is fetched, from where

- **Only open fonts**, from the Google Fonts repository **github.com/google/fonts** (files read from
  `https://raw.githubusercontent.com/google/fonts/main/`): its `ofl/` folder (SIL Open Font License 1.1) and
  `apache/` folder (Apache License 2.0). A family is fetched when its folder (the name in lower case without
  spaces: `Dela Gothic One` → `ofl/delagothicone/`) has a `METADATA.pb` that names exactly that family and an
  OFL / Apache license. Nothing else is fetched: a family that is not there, or under another license, gets
  a fallback face and a warning with the reason.
- **What is requested**: `METADATA.pb`, every font file it lists (all weights and styles; a variable font is
  one file covering its weight axis), and the license text (`OFL.txt` / `LICENSE.txt`). Each is one plain GET
  of that file's address — no cookies, a generic client name, nothing about you, your project or its lyrics.
  Behind a proxy that the environment names (`HTTPS_PROXY`), the requests go through it.
- **Kept**: in the font store, one folder per family with its files, its `METADATA.pb` and its license text
  (`ave fonts store` lists them with their source address, license and size). The store is under the tool
  folder; downloads are written there, never to the system's temporary folder.

## Installed for you

A fetched family is also installed **for the current user** (no administrator rights), so other programs see it:

| system | where |
|---|---|
| Windows | `%LOCALAPPDATA%\Microsoft\Windows\Fonts\` and one value per file under `HKCU\Software\Microsoft\Windows NT\CurrentVersion\Fonts` ("<full name> (TrueType)" = the file). `C:\Windows\Fonts` is never touched |
| macOS | `~/Library/Fonts/` |
| Linux | `~/.local/share/fonts/` (then `fc-cache` when it is there) |
| others | not implemented: the store is used, nothing is installed (said so) |

To remove one: delete its files from that folder (Windows: also its value under the HKCU key — or use
Settings → Personalization → Fonts) and its folder in the store.

## The render uses the store's file

A family in the store is loaded by every render page from the store's own file (like a `"fontMap"` entry,
with the weight and style each file has — a variable font over its whole weight range), whether or not it is
installed. So the render that fetched a font already draws with it (no browser restart, no system font cache),
and every render on this machine draws with the same file: two renders of a project give the same frames.
A family the engine asks for in a weight its files do not have (Dela Gothic One exists in one weight) is drawn
the way the engine's own page draws it with Google Fonts: the browser's synthesized bold.

## Commands and switches

```
ave fonts --project film.json          what the project uses and where each family comes from
ave fonts install --project film.json  fetch (and install) what it lacks, now
ave fonts install "Zen Old Mincho"     one family by name (several: several names)
ave fonts install --engine             every open family the local lyric motion engine can ask for
ave fonts install … --no-install       into the store only, not installed for the user
ave fonts store                        what the store holds: source, license, files, size
```

Off (an offline machine, a locked-down one):

| what | how |
|---|---|
| never fetch | `--no-font-download` on any command; `AVE_FONT_DOWNLOAD=0`; `ave.config.json`: `"fonts": { "download": false }` |
| fetch, but do not install for the user | `AVE_FONT_INSTALL=0`; `"fonts": { "install": false }`; `ave fonts install … --no-install` |
| another source (a mirror with the same layout, a local folder) | `AVE_FONT_SOURCE=<url or folder>`; `"fonts": { "source": "…" }` |
| move the store | `AVE_FONT_STORE=<folder>` |

`ave doctor` says which of these is in effect and how many families the store holds.

## Licenses

The fetched fonts are not part of ave and are not in its repository; each keeps its own license (SIL OFL 1.1
or Apache 2.0), stored next to its files. Both allow using them in a rendered film and installing them. The
OFL asks that a font file you pass on keeps its license and its name (see `THIRD_PARTY_NOTICES.md`).
