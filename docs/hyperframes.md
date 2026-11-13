# hyperframes components

[hyperframes](https://hyperframes.heygen.com) publishes a registry of animated HTML compositions
(captions, titles, transitions, charts, backgrounds …). `ave import hyperframes` turns one of them
into an **HTML-clip preset** of a project or of this machine's library: the editor lists it under
**Library → Components**, a drag puts it on a picture track, and the inspector edits its variables.
Nothing from the registry is part of ave: an import is something you do on your machine, and the
component keeps its license and attribution files.

```
node ave.mjs import hyperframes --list [text]                      # the registry's items (one request, cached a day)
node ave.mjs import hyperframes caption-pill-karaoke               # -> this machine's library
node ave.mjs import hyperframes bottom-up-letters --project p.json # -> components/ next to p.json
node ave.mjs import hyperframes caption-pill-karaoke --font "Poppins=fonts/Poppins-Bold.ttf" --force
node ave.mjs import hyperframes my-comp --from E:\work\hf-project  # a local folder (see below)
node ave.mjs import hyperframes E:\work\comp.html                  # a local file
node ave.mjs list components [--project p.json]                    # imported components
```

| option | |
|---|---|
| `--project p.json` / `--library` | where the preset goes: `components/<id>/` next to the project file, or the library (default) |
| `--id id` | another name for the preset (default: the item's name) |
| `--font "Family=file"` | a local font file for a family the component asks for (copied into the preset; repeatable) |
| `--allow-asset-hosts` | also fetch the item's files that the registry hosts elsewhere (pictures, videos on a CDN) |
| `--force` | replace a preset with the same id |
| `--no-verify` | skip the check render (no poster or preview, fonts not checked) |
| `--json` | `{ ok, id, where, dir, entry, src, meta, warnings }`, or `{ ok: false, unsupported: [...] }` |

The result names everything you need to know:

```
imported "caption-pill-karaoke" (Pill Karaoke, caption) -> E:\…\library\components\caption-pill-karaoke\clip.html
  from https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry/components/caption-pill-karaoke
  license: Apache-2.0 (the license of the hyperframes registry; the item names none of its own) (LICENSE.md in the folder)
  1920x1080, 8 s; vars: transcript
  fonts NOT available (drawn with a fallback font): Poppins — import again with --font "Poppins=path/to/font.ttf" --force, or add them to the project's "fonts" / "fontMap"
  note: asks for GSAP 3.14.2 from a CDN: ave's own GSAP is used
  as a clip: { "type": "html", "src": "components/caption-pill-karaoke/clip.html", "start": 0, "duration": 8, "size": [1920, 1080] }
```

Exit codes: 0 imported; 1 not supported (the reasons are listed) or it fails in ave; 2 usage; 3 the
registry could not be reached.

## The network

Only the registry is contacted: `https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry`
(`registry.json`, then the item's `registry-item.json` and its files under the same path). Requests
carry nothing about you or your company: no cookies, no credentials, no custom headers, no query
strings — Node's default headers only (`user-agent: node`); redirects are followed only on the same
host. Files an item hosts elsewhere (CDN pictures and videos, given as absolute URLs in its manifest)
are **not** fetched unless you add `--allow-asset-hosts`; without it such an item is refused with the
host names. Nothing is sent anywhere else, and no hyperframes CLI, account, telemetry or cloud render
is involved.

- Behind a proxy: Node uses `HTTPS_PROXY` only with `NODE_USE_ENV_PROXY=1` (the error says so).
- `AVE_HF_REGISTRY=https://…/registry`: another copy of the registry (a mirror). HTTPS only; plain
  HTTP only on this machine (`http://127.0.0.1:…`, used by the acceptance test).
- No network at all: import from a local copy (below).

## Local sources

`<file.html>` — that composition, plus the local files it refers to (relative `src` / `href` / `url()`)
and license files next to it. `<folder>` with a `registry-item.json` — that item (a folder of a
registry checkout). `<name> --from <folder>` — the item in a registry checkout
(`<folder>/{components,blocks,examples}/<name>/`) or the installed composition of a hyperframes
project (`hyperframes.json`, its `registryItems`).

## What works, what does not

Checked so far: **captions, titles (text animations, lower thirds), overlay transitions and
charts**. Other kinds are imported when nothing below is in the way (with a note to look at them
before use). Refused — `"…" is not supported in ave, because:` and the reason:

| the item … | because |
|---|---|
| renders with **WebGPU** (`navigator.gpu`, or tagged `webgpu`) | the render browser does not offer it, and its pictures would depend on the GPU |
| draws with **WebGL** (`getContext("webgl")`, shaders) | HTML clips render without the GPU so that every machine gives the same pixels; a WebGL scene belongs in a [module clip](modules.md) |
| needs **three.js** | 3D on WebGL from a CDN: offline and without WebGL in HTML clips — write it as a module clip |
| plays a **Lottie** animation | lottie-web runs on its own clock; ave has no Lottie driver |
| plays **`<video>` / `<audio>`** | media inside an HTML clip is not driven by the clip time — put the video on its own track under the clip |
| loads another library from a CDN (anime.js, d3 …) or imports modules from the internet | ave provides only GSAP, and clips render offline |
| includes other composition files (`data-composition-src`) | import those separately and place them as clips |
| uses the runtime's `pretext`, `registerFrameSource`, film bridges or runtime data | ave does not provide them |
| uses Chrome's HTML-in-Canvas (`drawElementImage`) itself | an HTML clip cannot nest it |
| has files hosted outside the registry | see `--allow-asset-hosts` |
| refers to files on the internet after conversion | clips render offline |
| fails in the check render | `"…" was converted, but it does not work in ave` with the error (nothing is kept) |

## What the conversion does

The item's files are kept **unmodified**; the converted document is `clip.html` next to the
composition file. Its first comment names the source, the license and every change:

- `<meta name="ave-runtime" content="hyperframes">`: the clip gets the **hyperframes driver** (below).
- Google Fonts links and the GSAP CDN script are taken out (ave serves its own GSAP 3.15.0; fonts:
  below). A `<template>` wrapper (scene files) is unwrapped.
- The item's **variables** — `variables` in `registry-item.json` and `data-composition-variables`
  attributes — become the clip's vars (`data-ave-vars`):

  | hyperframes | ave var | in the inspector |
  |---|---|---|
  | `string` | `text` (multi-line when long) | text field |
  | `enum` | `text` with `options` (only those values pass validation) | a choice |
  | `color` | `color` | color picker |
  | `number` (min, max, step) | `number`, `"animatable": false` (the composition reads it once) | slider |
  | `boolean` | `bool` | checkbox |
  | `image` | `image` (the item's picture is the default) | path |

  The labels and descriptions come along. `window.__hyperframes.getVariables()` returns the clip's values.
- **Captions** that keep their words in a `TRANSCRIPT = [{ text, start, end }, …]` list get the var
  **`transcript`**: one word per line, `start end word` (seconds from the clip start); an empty value
  keeps the original words, a line that does not parse is reported (`ave.warn`). Their `DURATION`
  follows the clip's length.
- **Snippets** (components without a timeline of their own: markup + CSS + script) are put on a stage
  that centers them; their **"Timeline integration"** comment becomes the clip's timeline, starting
  at the var **`startTime`** (default 0.2 s). A snippet without markup (a text splitter) gets a text
  element holding the var **`text`** (color: **`textColor`**).
- Size and length: the composition's `dimensions` / `data-width` × `data-height` (a clip dropped into
  a project of another size keeps that size and is scaled to fit); `duration` / `data-duration`
  (snippets: 4 s).

### The hyperframes driver

`src/plugins/html-drivers/hyperframes.ts` gives a converted composition what the hyperframes runtime
gives it, frame-exactly and without a wall clock:

- GSAP (like the `gsap` driver: history-free seeking, warm-up, seeded `Math.random`, frozen-tween and
  callback warnings) plus the runtime's eases: `hold`, `spring(b)`, `wiggle(n, easeOut|easeInOut|anticipate|uniform[, amplitude])`,
  `custom(M0,0 C x1,y1 x2,y2 1,1)` — the same curves, written for ave;
- `window.__timelines`: the root composition's timeline follows the clip time; a nested
  composition's timeline runs from its host's `data-start`, for `data-duration`;
- elements with `data-start` / `data-duration` are hidden outside their window
  (`visibility: hidden !important`, as the runtime does);
- the `hf-seek` event on `window` every frame (`{ detail: { time, waitUntil(promise) } }`); the picture
  is taken after the promises given to `waitUntil` have settled;
- `window.__hyperframes`: `getVariables()`, `getDeclaredVariableSources()`, `assetUrl(path)`,
  `fitTextFontSize(text, options)` (single-line fit by canvas measurement).

`AVE_GSAP=off` turns it off with GSAP (a converted clip then fails validation with the reason).

## Fonts

hyperframes components name web fonts (Poppins, Inter, Outfit …) that they load from Google Fonts.
ave renders offline, so the import's check render reports every family that is **not** available
on this machine (not installed, not mapped) — that text would be drawn with a fallback font:

- `--font "Poppins=path/Poppins-Bold.ttf"` at import: the file is copied into the preset's `fonts/`
  and declared with `@font-face` (every weight); the license of the font file applies;
- or the project's `fonts` / `fontMap` ([schema.md](schema.md)): they reach every HTML clip;
- installed fonts are used as they are.

## Presets

```
<project>/components/<id>/   or   <library>/components/<id>/     (library: AVE_LIBRARY_DIR or "libraryDir" in ave.config.json, default library/ in the tool's folder — not committed)
  component.json   title, category, size, duration, vars, fonts (mapped / requested / falling back), source (registry URL, item, file hashes), license, notes
  clip.html        the converted document — the clip's "src"
  <the item's files, unmodified>
  fonts/           font files mapped at import
  LICENSE.md       source, author, license, unmodified and modified files; Apache-2.0.txt (the license text), the item's own license files
  poster.png       a frame of the check render (the library card)
  preview.mp4      a short loop (≤ 60 frames, 12 fps, 320 px, H.264) played when the pointer is on the card
```

In the editor, **Library → Components** lists the project's and the library's presets with their
posters, playing their preview on hover (categories: caption, title, transition, chart, other); the
built-in title components ([titles.md](titles.md)) have their own kind, **Title components**. A preset
that needs GSAP carries a "GSAP" tag and is hidden while GSAP is turned off (`AVE_GSAP=off`). Drag one onto a picture track (or
click it: at the playhead on the top picture track): a library preset is first **copied into the
project's `components/`** (the same files there already: reused; different files under that name:
`<id>-2`), so the project stays self-contained. The inspector edits the vars like those of any HTML
clip (`enum` variables as a choice). Without the editor: `--project`, then a clip as printed by the
import.

## Licenses

Registry items carry an SPDX `license` (most name none: the registry's own license, Apache-2.0,
applies). The preset keeps the item's files unmodified, marks the converted `clip.html` as modified
(its first comment lists the changes), and writes `LICENSE.md` (source URL, author, license, files) and
the Apache License 2.0 text next to them; the item's own license files (e.g. OFL texts of fonts) are
kept. Keep these files with the component when you share a project. `THIRD_PARTY_NOTICES.md` lists
what of hyperframes is in ave itself (nothing from the registry; the driver is written for ave).

## Determinism

A converted clip is an HTML clip like any other: `ave check` samples it in two browsers (in order and
shuffled) and compares every picture. The acceptance test imports a caption, a title, a chart and an
overlay transition into one project and checks it this way.

Some components draw from GSAP callbacks (`onUpdate: render`, `tl.call(…)`): what a callback wrote
stays until it runs again, so a frame rendered out of order can show the previous frame's state
(`validate` warns, see [html-clips.md](html-clips.md#deterministic-recipes)). The import notes this
and marks the preset **`"sequential"`**: the editor gives its clips `"sequential": true` (each render
worker renders them in time order — [modules.md](modules.md)), and the import prints the clip with it.

Imported from the live registry on 2026-11-13 (456 items): of the 51 captions, titles, lower thirds,
charts and transitions, 48 imported and rendered (fonts reported where they fall back), 3 were refused
(three.js); a project with 14 of them (captions, charts, titles, transitions) passed `ave check`, the one
with an `onUpdate` renderer (decline-chart) only with `"sequential": true`.
