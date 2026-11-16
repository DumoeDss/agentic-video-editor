# Third-party notices

`ave` (agent-video-editor) is MIT licensed. This file lists third-party material that is part of the
repository or is installed with it, where it comes from and under which license. Keep it up to date
whenever code, shaders, fonts or other assets from elsewhere are added (one entry per file or package,
checked against the source's LICENSE file **and** the file's own header).

## Shaders (GPU transitions and effects)

**No third-party shader code is included.** Every GLSL source under `src/plugins/transitions/gl/`,
`src/plugins/effects/gl/` and `src/render/gpu/prelude.ts` was written for this project (round 7,
2026-11). In particular nothing was taken from gl-transitions, lygia, Shadertoy, three.js examples,
pmndrs/postprocessing or pixijs/filters.

Rules for adding shaders from elsewhere (from the license review in `out/r7/license-and-platform-research.md`):

| source | may be used | conditions |
|---|---|---|
| gl-transitions | yes, per file | MIT (212 files) or BSD (2 files): `InvertedPageCurl` needs its BSD-3 text here, `StereoViewer` its author's name. List each file used below. |
| three.js `examples/jsm/shaders`, `postprocessing` | yes | MIT; keep the file header with its origin |
| pixijs/filters | yes | MIT; keep the file header |
| pmndrs/postprocessing | yes | Zlib: do not claim it as original work; mark modified versions as modified |
| **lygia** | **no** | its license is not free for commercial use — do not vendor it or any shader that embeds it |
| Shadertoy | only if the author states a permissive license in that shader | the site's default license does not allow redistribution |

Users' own shader files (`"type": "shader"`) are their own material and not part of this repository.

| file | origin | author / attribution | license |
|---|---|---|---|
| – | – | – | – |

## Color science (color grading, `src/core/grade/`, `src/plugins/grade-layers/`)

**No third-party code is included.** The transfer functions and gamuts are implemented in this
repository from published specifications (formulas and constants, not code): the Academy's ACEScct
specification (S-2016-001) and AP1 primaries, ITU-R BT.709 / BT.1886 / BT.2020, IEC 61966-2-1 (sRGB),
CIE daylight locus and the Bradford chromatic adaptation, and the camera manufacturers' published
log curves and gamuts (Sony S-Log3 / S-Gamut3, ARRI LogC3 / LogC4, Panasonic V-Log, Canon Log 3,
Fujifilm F-Log2, Apple Log). Nothing was copied from colour-science, OpenColorIO, the ACES CTL
reference code or any LUT.

The `gradientMap` effect (`src/plugins/effects/gl/drawn.ts`) interpolates in the **OKLab** color space,
using the published conversion matrices of OKLab (Björn Ottosson, "A perceptual color space for image
processing", 2020; the matrices are released into the public domain / under the MIT license by their
author). The code is written for this project.

## The vocaloid-style MV skill (`skills/vocaloid-style-mv/`) and the capabilities added for it

The workflow was studied from **vocaloid-style-mv-pipeline** (MIT License; by NikusonP), a pipeline
for lyric music videos built on its own browser engine. ave does not include or adapt its code, scenes,
tools, palettes, prompts or text: the skill, its scripts (`scenery.mjs` and the themes, `vertical.mjs`,
`blender/flythrough.py`), the template `templates/still-mv/` and the ave features it uses (beat map, beat
pulses, `lineBoil`, `gradientMap`, `shatter`, `particles`, `timeRemap` / `drawRate`, `hideTracks`,
`ave lrc`, `ave matte`, the flash check) are written for this repository. `docs/vocaloid-parity.md`
compares the two.

## npm packages (installed with `npm install`; not copied into the repository)

| package | used for | license |
|---|---|---|
| `zod` 4 | project file validation | MIT |
| `playwright-core` 1.x | driving the installed Chrome/Edge (render, frame, acceptance) | Apache-2.0 |
| `esbuild` | bundling the page code and module clips | MIT |
| `typescript`, `@types/node` (dev) | type checking | Apache-2.0, MIT |
| `gsap` 3.15.0 (optional dependency) | the default animation driver of HTML clips — see the GSAP section below | GSAP Standard "no charge" license (proprietary, **not open source**) |

## 文字动效引擎：JIZURA（MIT License） — text-motion engine (not included)

Lyric motion clips (`"type": "lyricMotion"`, [docs/lyric-motion.md](docs/lyric-motion.md)) are drawn by
**JIZURA**, a lyric-motion engine by its own author, published at <https://github.com/852wa/JIZURA>
under the MIT License. **None of its code is in this repository and none is installed with ave**: this
tool can load the user's own local copy of the JIZURA engine as a text-motion layer (the folder named by
`AVE_LYRIC_ENGINE` or `"lyricEngine"` in `ave.config.json`). At run time ave reads the engine's
`src/*.js` files (without its editor UI), unmodified, wraps them in a factory function and bundles them
with ave's adapter into a module in `.cache/lyric-engine/` on the user's machine; that generated file
starts with the engine's LICENSE text below.

This integration is ave's, not a feature of JIZURA; JIZURA's author has not endorsed it and has no part in
it. (JIZURA's own project policy, in its README and CONTRIBUTING.md, is that JIZURA itself does not talk
to outside services and does not add AI integration; it also says that building such features in one's
own fork or downstream project is free under the MIT License.) ave sends nothing to the JIZURA project
and loads nothing from the network for it: the engine's Google Fonts loading is not used — fonts come
from the user's machine (see below).

The fonts JIZURA's styles name (Noto Sans JP, Noto Serif JP, Dela Gothic One, Zen Kaku Gothic New, Zen
Old Mincho, Kaisei Tokumin, M PLUS Rounded 1c, Mochiy Pop One, DotGothic16, Yuji Syuku, IBM Plex Mono,
IBM Plex Sans JP and others) are not included either; they are distributed by their authors under the
SIL Open Font License 1.1. Users who want them provide local font files (the project's `"fonts"` or
`"fontMap"`).

JIZURA's LICENSE file (version 0.13.0), in full:

```
MIT License

Copyright (c) 2026 hakoniwa

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Fonts and media in `examples/`

| file | origin | license |
|---|---|---|
| `examples/assets/fonts/CascadiaCode.ttf` | Cascadia Code by Microsoft, copied from the local Windows font folder by `scripts/make-test-assets.mjs` (`examples/assets/` is not committed) | SIL Open Font License 1.1 |
| other files in `examples/assets/` | generated locally by `scripts/make-test-assets.mjs` / `make-edge-assets.mjs` with ffmpeg (not committed) | – |

## Open fonts fetched when a project needs them (not included)

When a project asks for a font family this machine lacks, ave fetches it — only an open font — from the Google
Fonts repository (github.com/google/fonts: its `ofl/` folder, SIL Open Font License 1.1, and `apache/` folder,
Apache License 2.0), keeps it in `.cache/fonts/<family>/` (not committed) together with its license text and
`METADATA.pb`, and installs it for the current user (docs/fonts.md; off with `AVE_FONT_DOWNLOAD=0`). None of
these fonts is in this repository or redistributed by ave. Each stays under its own license and copyright
(the font's authors; named in its license file); the OFL allows using, embedding and installing the font, and
asks that a copy passed on keeps its license and is not sold by itself; Apache 2.0 asks that a copy keeps its
license and notices. The families the lyric motion engine's looks use (Dela Gothic One, Zen Kaku Gothic New,
Zen Old Mincho, Shippori Mincho B1, Kaisei Tokumin, IBM Plex Sans JP, IBM Plex Mono, DotGothic16, Klee One,
Yuji Syuku, M PLUS Rounded 1c, the Noto CJK families and others) are all SIL OFL 1.1.

## GSAP (GreenSock Animation Platform)

- **What**: the npm package `gsap` 3.15.0, an **optional** dependency (`optionalDependencies` in
  package.json). Used only as the default animation driver of HTML clips: its distribution files
  (`node_modules/gsap/dist/*.min.js`) are served **unmodified, with their copyright and license
  headers**, into the iframe of an HTML clip whose document uses GSAP. GSAP is never bundled into the
  tool's own pages or scripts, and never modified.
- **License**: GSAP Standard "no charge" license — <https://gsap.com/standard-license> (GreenSock,
  owned by Webflow, Inc.; proprietary, **not open source**). Copyright notice in the files:
  "Copyright 2026, GreenSock. All rights reserved. Subject to the terms at https://gsap.com/standard-license."
- **Compliance note**: using it inside the company to make videos is fine. The license restricts
  products that are visual animation tools: **before this tool is distributed to others or offered
  as a service, the GSAP license must be reviewed again, or the GSAP driver removed.**
- **Removing it**: `AVE_GSAP=off` (GSAP is then never served or loaded; clips that use GSAP fail
  validation with a message that says so; everything else works), or install without it
  (`npm install --omit=optional`), or delete the driver line in `src/plugins/html-drivers/index.ts`.
  No other code depends on GSAP (docs/html-clips.md, "Drivers").

## hyperframes (components imported by `ave import hyperframes`)

- **Nothing from the hyperframes registry is in this repository.** `ave import hyperframes` downloads
  an item on the user's machine, from the public registry only
  (`https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry`), into the user's project
  (`components/<id>/`) or library (`library/`, not committed). Each imported component keeps its
  files unmodified, marks the converted `clip.html` as modified, and gets `LICENSE.md` (source,
  author, license, files) plus the license text; the registry's license is **Apache-2.0** (items may
  name their own: e.g. "Apache-2.0 AND MIT", OFL-1.1 for fonts — kept with the item). Keep those files
  with a component when a project is shared. The acceptance test serves items fetched earlier on
  this machine (outside the repository) or its own stand-in documents.
- **The hyperframes driver** (`src/plugins/html-drivers/hyperframes.ts`) is written for this project:
  it gives converted compositions the behaviour the hyperframes runtime documents and exhibits
  (`window.__timelines`, `window.__hyperframes`, `data-start`/`data-duration` visibility, the `hf-seek`
  event, and the eases `hold`, `spring()`, `wiggle()`, `custom()` with the same curves). No hyperframes
  source code is copied. hyperframes: © HeyGen, Apache-2.0 — <https://github.com/heygen-com/hyperframes>.
- `src/hyperframes/licenses/Apache-2.0.txt`: the standard text of the Apache License 2.0 (copied into
  imported components whose license is Apache-2.0).
