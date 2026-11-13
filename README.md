# agent-video-editor (`ave`)

A video editor whose project is **one JSON file**. An AI agent (or a script) writes the file and checks
the result through the command line — frames, contact sheets, layout and loudness as numbers, the final
mp4; a person edits the same file in a browser editor (timeline, mixer, effects library, color page).
Rendering is a pure function of (project file, frame number): the same file gives the same pixels in the
editor, in a still frame and in the export.

```
write project.json ─► ave validate ─► ave frame --sheet auto (look) ─► ave layout / ave audio (measure) ─► ave render (mp4)
                      every error      the first frame, every cut,     overlaps, text hard to read,         H.264 + AAC,
                      in one run       every transition, the last      LUFS, true peak, effects vs music    -14 LUFS
```

**中文手册**：[docs/zh/README.md](docs/zh/README.md)（快速上手、编辑器、常见任务、常见问题）。

## Two ways in

**For people** — install (below), then:

```
ave init my/film.json --template promo     # a commented project with placeholder media (also interview, vertical, data, lyric-mv)
ave preview my/film.json --open            # the editor in the browser: edits are written to the file
ave render my/film.json -o out/film.mp4
```

**For AI agents** — `ave guide` is the starting point: the work loop with the exact commands, which
building block to use, 21 recipes to copy (lower third, beat cuts, vertical crops, secondary grading …) and a checklist
before delivering, one topic at a time ([docs/agent-guide.md](docs/agent-guide.md)). Every command takes
`--json`; exit codes: `0` ok · `1` invalid project or media · `2` bad command line · `3` runtime failure.

## Install

Needs **Node.js ≥ 22.18** (TypeScript runs natively, no build step), **ffmpeg + ffprobe** on the PATH
(with libx264 for `render`), and an installed **Google Chrome or Microsoft Edge** (used headless; no
browser is downloaded). Developed and verified on Windows 11.

```
cd agent-video-editor
npm install          # zod, playwright-core, esbuild (gsap is optional, see the license note below)
npm link             # puts `ave` on the PATH (once); without it: `node ave.mjs …` in this folder
ave doctor           # Node, ffmpeg, Chrome/Edge and its GPU, free disk space, optional parts — and what works here
npm run assets       # the example media (generated with ffmpeg, ~30 s), for examples/ and the tests
```

From a clean checkout to the first rendered frame took 74 s here (npm install 27 s, example media 31 s,
first frame 6 s with the render daemon starting; every frame after that ~1 s). Each step that can fail
says what to do: an old Node, missing npm packages, missing example media, no ffmpeg, no browser, low
disk space. `npx ave …` works inside the folder; `npx <git url>` does not (Node does not run TypeScript
from `node_modules`). ave itself writes nothing to the system drive, but npm keeps its cache there: on a
full system drive point it elsewhere first (`npm config set cache <folder>`, or `npm_config_cache=<folder>`).

## What it does

| area | what | docs |
|---|---|---|
| editing | tracks, groups as scenes on a `sequence` track, styles and constants, keyframes with 36 easings, beat grid and markers (`"8b"`, `"@drop"`), `repeat` copies, masks, 3D tilt, nested projects (`comp`), crops by fractions, source pixels or aspect + center | [schema.md](docs/schema.md) |
| text | measured text with CJK line breaking, rich runs, 11 text animations + 16 presets, counters, highlights | [schema.md](docs/schema.md), [titles.md](docs/titles.md) |
| sound | volume envelopes, fades, crossfades, pan, EQ, compressor, ducking, loudness normalization (−14 LUFS) with a true-peak limiter; `ave audio` (LUFS, LRA, true peak, each effect against the music), `ave beats` (tempo, downbeat, sections, hits, the ending) | [schema.md](docs/schema.md), [cli.md](docs/cli.md) |
| transitions & effects | 47 transitions and 49 effects (72 of them WebGL shaders), adjustment layers, motion blur, motion trail, your own `.glsl` | [shaders.md](docs/shaders.md), [fx-library.md](docs/fx-library.md) |
| color | grade layers on clips, groups and adjustment layers: primary wheels, curves and hue curves, `.cube` LUTs, looks; qualifiers and windows (keys); camera log input spaces into ACEScct; scopes and color traces as numbers; the editor's color page | [color.md](docs/color.md) |
| HTML clips | HTML/CSS/SVG as a layer, seeked frame by frame (CSS animations, Web Animations, GSAP, your own seek); 20 built-in title components; components imported from the hyperframes registry | [html-clips.md](docs/html-clips.md), [titles.md](docs/titles.md), [hyperframes.md](docs/hyperframes.md) |
| module clips | your own ES module (2D canvas or WebGL, e.g. three.js) drawn every frame | [modules.md](docs/modules.md) |
| lyric motion | timed lyric lines animated as a layer or a full picture, drawn by your local copy of the JIZURA engine (see below) | [lyric-motion.md](docs/lyric-motion.md) |
| templates | `promo`, `interview`, `vertical`, `data`, `lyric-mv`: complete commented projects with placeholder media; the editor's *New…* | [templates.md](docs/templates.md) |
| checking | `ave layout` (boxes, collisions, off-canvas, text hard to read — text clips, HTML clips, lyric layers), `ave scope`, `ave check` (same frames in two browsers), `ave fonts`, `ave doctor` | [cli.md](docs/cli.md) |
| editor | `ave preview`: timeline, mixer, on-canvas editing, inspector, effects / titles / components library with drag and drop, color page, undo; 简体中文 / English | [cli.md](docs/cli.md#preview--the-editor-in-the-browser), [zh/editor.md](docs/zh/editor.md) |
| guide | `ave guide`: the loop, choosing building blocks, recipes, fields, checklist; `ave guide ref <doc>` for the full reference | [agent-guide.md](docs/agent-guide.md) |

All commands: `ave help`, details in [docs/cli.md](docs/cli.md). Changes since 1.0: [CHANGELOG.md](CHANGELOG.md).
Extending (a transition, an effect, a clip type in one file): [docs/extending.md](docs/extending.md).

## Limits and what it does not do

- **Pixel-identical per machine**: the same fonts and the same Chrome build give the same pixels; another
  machine gives visually equal, not bit-equal frames. WebGL effects and module clips may differ in the last
  bits on another GPU (`AVE_GPU=software` for machine-independent output, much slower).
- **Preview playback is approximate** for video clips (plays `<video>` elements at display size); paused
  and scrubbed frames are exact. Heavy effects do not play in real time.
- **Text layout is ave's own**: Latin + CJK, letter spacing, kinsoku. No right-to-left scripts,
  justification, hyphenation or vertical text.
- **3D** is a tilt of flat layers; a real 3D scene is a module clip with WebGL.
- **Audio**: linear fades, single-band limiter, ducking keyed on a track's level; the audio inside a group
  does not follow the group's opacity. No audio effects beyond EQ / compressor / ducking.
- **HTML clips**: animations of `::before`/`::after` are not shown; `<video>`/`<audio>` inside a document
  are not driven; text drawn on a canvas inside a document is not checked by `ave layout`.
- **Color windows** do not track motion (keyframe them); no tracker.
- **Editor**: rich text runs, masks, `.glsl` and module code are edited in the file; one copy made by
  `repeat` cannot be deleted on its own (edit the `repeat`); while dragging on the canvas the picture
  updates on release.
- **Media**: verified with ffmpeg-made files in real-world shapes (VFR, rotation, 10-bit, HDR10 tone-mapped
  to SDR, alpha WebM/ProRes, offset timestamps); GIF and animated WebP are stills; not verified with footage
  from actual phones and cameras.
- **Platform**: developed and verified on Windows 11 only.

## Third-party components and licenses

ave is MIT licensed. Details for every item: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- **GSAP** (`gsap`, optional dependency) is the default animation driver of HTML clips, served unmodified
  into the documents that use it. Its license is GSAP's Standard "no charge" license — proprietary, **not
  open source**. Making videos with it in-house is fine; the license restricts products that are visual
  animation tools: **before ave is distributed to others or offered as a service, review the GSAP license
  again or remove the driver** (`npm install --omit=optional`, or `AVE_GSAP=off`; HTML clips that use GSAP
  then fail validation, everything else works).
- **JIZURA** (lyric motion clips) is a lyric-motion engine by its own author under the MIT License. **None of
  its code is in this repository and none is installed with ave**: ave loads the user's local copy
  (`AVE_LYRIC_ENGINE` or `"lyricEngine"` in `ave.config.json`). The integration is ave's, not a feature of
  JIZURA; its author has not endorsed it and takes no part in it. JIZURA's own policy is that JIZURA itself
  does not talk to outside services or add AI integration — ave keeps to that for it: nothing is sent to the
  JIZURA project and nothing is loaded from the network for it. Where it comes from and its license text:
  THIRD_PARTY_NOTICES.md.
- **hyperframes components**: nothing from the registry is in this repository; `ave import hyperframes`
  downloads an item from the public registry only, on the user's machine, and keeps its license.
- **Fonts** of the lyric engine's styles and of imported components are not included (SIL OFL fonts from
  their authors); projects bring their own font files (`"fonts"`, `"fontMap"`). System fonts such as
  Microsoft YaHei are usually not redistributable — `ave validate` notes when a project depends on them.
- Shaders, color science and title components were written for this project (no third-party code).

## Files the tool writes

Nothing goes to the system temp folder or the user profile: outputs go where `-o` says; probe results,
frame indexes, extracted video frames, audio mixes, bundles and the render daemon's state go to `.cache/`
in the ave folder (`AVE_CACHE_DIR` moves it; extracted frames are evicted above 5 GB, `ave cache limit`);
temp files of the tool, Chrome and ffmpeg to `.cache/tmp/` (`AVE_TMP_DIR`). The **render daemon** — a
background `ave` process with warm headless browsers that `frame`, `render` and `preview` start — exits after
10 idle minutes (`ave daemon stop`). Imported components go next to the project or into `library/`.

## Performance (24 threads, RTX 3080, Chrome 156, ffmpeg 8.0)

| task | time |
|---|---|
| `validate`, `info` | ~0.5 s |
| `frame`, a few frames with the warm render daemon | ~0.7–1.2 s per command; first call (starts the daemon) ~3–6 s |
| `render` 1080p30, `examples/demo.json` (15 s, 7 tracks) | ~16–20 s ≈ 1.1–1.3 s per second of video |
| `render --preview` (half size, ultrafast) | ≈ 0.5 s per second of video |
| GPU effects and transitions over a whole film | 1.0–1.25× the time of the same film without them |
| `ave layout --every 0.25` with readability, 15 s vertical film (60 frames) | ~41 s |
| full acceptance (`npm run acceptance`, 69 steps) | ~23 min |

More measurements (HTML clips, module clips, color grading, lyric motion) are in the documents of each part.

## Development

```
npm test                       # unit tests (~200, ~1 min)
npm run typecheck
npm run acceptance             # end-to-end acceptance, report in out/acceptance/ (needs npm run assets)
node scripts/soak.ts           # the editor open for 200 edits and renders: memory of the server, daemon, browsers; the frame cache at its limit
node scripts/frame-hashes.ts a.json --out h.json   # SHA-256 of every frame (--compare h.json after a change)
```

`src/core` (schema, validation, timeline — pure), `src/render` (the canvas renderer used by every page),
`src/server` (media, audio, browsers, the local server), `src/web` (render and editor pages), `src/cli`,
`src/plugins` (clip types, transitions, effects, text animations, grade layers — one file each).
