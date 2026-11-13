# agent-video-editor (`ave`)

An **agent-first** video editor: a JSON project file is the single source of truth, the command line
renders single frames, contact sheets and mp4 files from it, and a read-only web page previews it.
Rendering is a pure function of (project file, frame number) — the same input always produces the same
pixels, in the preview and in the export.

```
edit project.json  ──►  ave validate  ──►  ave frame --sheet auto / --time  (look)  ──►  ave layout / ave audio  ──►  ave render
                         all errors in      PNGs in ~1 s (warm)                         boxes, overlaps,            final mp4
                         one run            (+ --boxes, --waveform)                     LUFS, true peak
```

Projects are written with **scenes** (groups whose children use relative times, placed back to back
on a `sequence` track), **named styles and constants**, and **rich text runs**; see
[docs/schema.md](docs/schema.md) and the worked example `examples/promo-grouped.json`.

**中文手册**：[docs/zh/README.md](docs/zh/README.md)（快速上手、编辑器、常见任务、常见问题）。

**For AI agents: start with `node ave.mjs guide`** ([docs/agent-guide.md](docs/agent-guide.md)) — the work
loop with the exact commands, which building block to use, 13 recipes to copy, and a checklist before
delivering, one topic at a time (`ave guide --list`).

**Templates**: `node ave.mjs init film.json --template promo` (also `interview`, `vertical`, `data`, `lyric-mv`)
writes a complete commented project with placeholder media — replace the media and the words
([docs/templates.md](docs/templates.md)); the editor's *New…* does the same.

## Install

Requirements: Windows/macOS/Linux, **Node.js ≥ 22.18** (tested with 24.15; TypeScript runs natively, no
build step), **ffmpeg + ffprobe** on PATH (tested with 8.0), and an installed **Google Chrome or
Microsoft Edge** (used headless through `playwright-core`; no browser is downloaded).

```
cd agent-video-editor
npm install                      # zod, playwright-core, esbuild (+ typescript for type checks)
node scripts/make-test-assets.mjs   # generate the demo media into examples/assets/ with ffmpeg (~20 s)
node ave.mjs help
```

`.npmrc` points the npm cache at `.cache/npm` inside the repo (the system drive of the development
machine was full). Delete or edit it if you prefer the default npm cache.

## Commands (run from the repository root)

```
node ave.mjs validate examples/demo.json                 # check the project; exit 1 with path-precise errors
node ave.mjs info examples/demo.json                     # every clip with start/end/frames/source
node ave.mjs probe examples/assets/clip-720p30.mp4       # duration, size, fps, audio
node ave.mjs frame examples/demo.json --time 2.5 -o out/f.png                 # one frame
node ave.mjs frame examples/demo.json --time 1,4.5,90f -o out/f.png           # several -> out/f_f00030.png …
node ave.mjs frame examples/demo.json --sheet 16 -o out/sheet.png             # contact sheet with timestamps
node ave.mjs frame examples/demo.json --every 0.5 --from 4 --to 8 -o out/s.png
node ave.mjs frame examples/demo.json --sheet auto --waveform -o out/s.png    # clip starts + transition midpoints + audio strip
node ave.mjs frame examples/demo.json --at 1,4,10.9 -o out/s.png              # chosen times on one sheet
node ave.mjs frame examples/demo.json --time 5.5 --boxes -o out/b.png         # debug: every clip's box and id
node ave.mjs layout examples/demo.json --time 5.5                             # boxes as numbers + overlap/off-canvas warnings
node ave.mjs audio examples/demo.json --wav out/mix.wav --waveform out/w.png  # LUFS, true peak, per-track levels
node ave.mjs render examples/demo.json -o out/demo.mp4                        # final 1080p mp4
node ave.mjs render examples/demo.json -o out/draft.mp4 --preview             # half-size fast draft
node ave.mjs render examples/demo.json -o out/part.mp4 --from 10 --to 12      # just a range
node ave.mjs preview examples/demo.json                  # http://127.0.0.1:4870/ editor: mixer, envelopes, undo — edits are written to the file
node ave.mjs list                                        # registered transitions/effects/text animations/easings/clip types
node ave.mjs scope examples/e11-color.json --time 2 -o out/scopes.png     # waveform/parade/vectorscope/histogram + numbers
node ave.mjs color sample examples/e11-color.json --clip shot --time 2 --at 640,300   # a color traced through a grade
node ave.mjs lut export examples/e11-color.json --clip shot -o out/look.cube --skip-spatial   # a grade baked into a .cube
node ave.mjs gpu                                         # WebGL backend used for module clips (hardware / SwiftShader)
node ave.mjs init my/project.json                        # starter project
node ave.mjs import hyperframes caption-pill-karaoke      # a hyperframes registry component -> HTML-clip preset (library / --project)
node ave.mjs daemon stop                                 # stop the warm render daemon that `frame` keeps (10 idle min)
node ave.mjs cache                                       # cache sizes; `cache clear`, `cache limit 5GB`
npm test                                                 # unit tests (schema, groups, styles, loudness, layout, …)
node scripts/acceptance.ts                               # end-to-end acceptance checks (~8 min), report in out/acceptance/
node scripts/check-media.ts                              # VFR / rotation / HDR / alpha / offset-timestamp media checks
node scripts/frame-hashes.ts a.json --out h.json         # SHA-256 of every frame (use --compare h.json after a change)
```

Every command accepts `--json` for machine-readable output. Exit codes: `0` ok, `1` invalid
project/media, `2` usage error, `3` runtime failure (ffmpeg/Chrome).

## Documentation

- [docs/schema.md](docs/schema.md) — **project file reference** for agents: every field, defaults, keyframes,
  transitions, text, audio, an annotated minimal example, validation rules. Complete examples:
  [examples/demo.json](examples/demo.json) (15 s, almost every feature), [examples/transitions.json](examples/transitions.json).
- [docs/cli.md](docs/cli.md) — all commands, flags, outputs, environment variables.
- [docs/modules.md](docs/modules.md) — **module clips**: your own ES module (2D canvas or WebGL, npm packages
  such as three.js) drawn every frame as a layer; contract, determinism rules, GPU, errors.
- [docs/html-clips.md](docs/html-clips.md) — **HTML clips**: HTML/CSS/SVG with GSAP, CSS animations or
  your own seek function as a layer; variables editable in the editor; determinism rules and
  `ave check`; `examples/e10-html.json` (title, lower third, chart). GSAP is an optional dependency
  under a proprietary license: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- [docs/titles.md](docs/titles.md) — **title components and text animations** of ave itself: 20 titles
  (opening, chapter, lower thirds, badges, data / quote / comparison cards, lists, credits), 16 text
  animations, their vars, previews and an overview on dark and saturated backgrounds.
- [docs/i18n.md](docs/i18n.md) — the editor in **简体中文 / English**: how texts are added, the glossary,
  the hooks scripts use instead of words.
- [docs/hyperframes.md](docs/hyperframes.md) — **components from the hyperframes registry** (captions,
  titles, overlay transitions, charts) imported as HTML-clip presets: what is refused and why, the
  network rule (only the registry), fonts, licenses, the editor's Components library.
- [docs/lyric-motion.md](docs/lyric-motion.md) — **lyric motion clips** (`"type": "lyricMotion"`): timed lyric
  lines animated as a text layer or a full picture. This tool can load your local copy of the **JIZURA**
  engine (MIT License, not part of ave and not installed with it) as the text-motion layer; setup
  (`AVE_LYRIC_ENGINE` / `ave.config.json`), lyric syntax, fonts (offline, `fontMap`), the editor
  (style picker, line markers), determinism and speed; `examples/lyric-motion/`.
- [docs/shaders.md](docs/shaders.md) — **GPU transitions and effects** (WebGL shaders: 40 built-in
  transitions, 30 built-in effects, next to 6 + 18 canvas ones), adjustment layers, switching effects
  off, motion trail, your own `.glsl` files, color/alpha conventions, determinism, measured cost.
  [docs/fx-library.md](docs/fx-library.md) lists every transition and effect with its parameters
  (generated); `examples/e9-gpu.json` uses them. Third-party material: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- [docs/color.md](docs/color.md) — **color grading**: a `grade` layer stack on clips, groups and adjustment
  layers (primary wheels, temperature/tint, contrast, tonal bands, detail, curves, hue curves, `.cube` LUTs,
  library looks; each layer limited by a qualifier and windows), input color spaces
  (Rec.709, sRGB, camera log curves) into an ACEScct working space, float GPU pipeline with dithered output,
  `ave scope` / `ave color sample` (scopes and traces as numbers), `ave lut` (bake a grade into a `.cube`), `ave frame --matte` (a layer's key), the
  editor's color page; `examples/e11-color.json`.
- Small examples, one per capability: `examples/e1-groups/` (card groups with clipping, whole-scene
  filters/transitions/camera move, nested `comp`), `e2-paths.json`, `e3-masks.json`, `e4-effects.json`
  (glow, grain, RGB split, shake, pixelate, motion blurs), `e5-text.json` (counter, decode, highlight,
  underline/strike, custom per-char), `e6-beats.json` (bpm, markers, clip references), `e7-repeat.json`,
  `e8-tilt.json` (3D tilt), `module-cube/` (WebGL module).
- [docs/extending.md](docs/extending.md) — how to add a transition / effect / text animation / easing / clip type
  (one file + one registration line), with the `iris` transition as worked example.
- `examples/errors/` — deliberately broken projects and the messages they produce.

## How it works

- **Project → resolved timeline** (`src/core`): JSONC parse with line/column errors; zod schemas built
  from the plugin registries (unknown fields are errors with did-you-mean); semantic checks (timing,
  media kinds, transition adjacency, keyframe order); clip times snapped to frames.
- **Renderer** (`src/render`): one HTML canvas 2D renderer, `renderFrame(project, frame)`, used by both
  the headless export page and the preview page. Everything animated is computed from the frame number
  (keyframes + easing registry); randomness must come from `src/core/random.ts` (seeded by frame).
  Why canvas rather than DOM: per-glyph text animation, layer compositing for transitions and readback
  of exact pixels are all direct; there is no layout/CSS-animation/compositor timing to control, and
  with CPU-raster canvases (`willReadFrequently`) the headless export and a normal Chrome tab produce
  identical pixels (verified by hash). The cost is that text layout is implemented by hand (wrapping,
  CJK line breaking, letter spacing) instead of CSS.
- **Video frames** (`src/server/vframes.ts`): a per-file index of frame timestamps (ffprobe packets); the
  frame shown at source time t is the last frame with pts ≤ t; frame k is extracted by an accurate
  ffmpeg seek and cached on disk as a high-quality JPEG (PNG for alpha videos). Batch extraction
  for renders, on-demand for the preview — the same frame k is byte-identical either way.
- **Export** (`ave render`): N headless Chrome workers render frames in parallel, convert RGBA →
  I420 (BT.709) in the page, upload raw frames to the local server, which feeds ffmpeg/x264 in order.
- **Audio** (`src/server/audio.ts`): ffmpeg decodes (and time-stretches) every clip's audio to
  float PCM; the mix with volume keyframes and fades is computed in TypeScript with the same keyframe
  code as the visuals, then the master stage (optional loudness normalization measured on the whole
  program, look-ahead true-peak limiter; BS.1770 metering in `src/core/loudness.ts`), written as a
  48 kHz WAV, muxed as AAC. The preview plays the same WAV.
- **Preview** (`src/web/preview-entry.ts`): paused frames are exact; while playing, `<video>` elements
  stand in for video clips and the audio clock drives the playhead. The position lives in the URL.
- **Project expansion and validation** (`src/core/expand.ts`, `validate.ts`): styles and constants are
  expanded first (with a map back to where each value was written), then every node is validated on its
  own and the valid ones go through the semantic checks, so one run reports everything.

## Files the tool writes

Nothing goes to the system temp folder or the user profile:

| what | where |
|---|---|
| outputs | only where `-o` says |
| probe results, frame indexes, extracted video frames, audio mixes, browser bundles | `.cache/` in the repo (`AVE_CACHE_DIR` to move; safe to delete any time) |
| temp files of the tool and child processes: headless Chrome profiles, Playwright artifacts | `.cache/tmp/` (`AVE_TMP_DIR`; `TEMP`/`TMP` are redirected there; leftovers older than 5 min are removed by the next command) |
| imported components (`ave import hyperframes`) | `components/<id>/` next to the project (`--project`), or the library: `library/components/<id>/` in the tool's folder (`AVE_LIBRARY_DIR`; not committed) |
| warm render daemon state + log | `.cache/daemon/` (the daemon is a background `node ave.mjs __daemon` process with one headless Chrome for `frame` and the warm browsers of `render` — up to 4 per kind of project, more while renders run at the same time; it exits after 10 idle minutes; `node ave.mjs daemon stop`) |
| npm cache (only when running npm in this folder) | `.cache/npm/` via `.npmrc` |

Extracted frames take roughly 100–400 KB per 1080p frame of every video frame used; the least recently
used videos' frames are evicted above 5 GB (`ave cache limit`, `AVE_CACHE_LIMIT`).

## Performance (this machine: 24 threads, Chrome 157, ffmpeg 8.0)

Measured with `node scripts/acceptance.ts` and by hand on `examples/demo.json` (1920×1080, 30 fps, 15 s, 7 tracks):

| task | wall time |
|---|---|
| `validate` / `info` | ~0.45 s |
| `frame`, 1–6 frames, warm render daemon | **~0.7–1.2 s** per command (render itself ~0.15–0.2 s) |
| `frame --sheet 16`, warm | ~1.0 s |
| `frame`, first call (starts the daemon) or `--no-daemon` | ~3–4 s |
| `render` 1080p30, 15 s | 16.5–19.6 s ≈ **1.1–1.3 s per second of video** (23–27 fps) |
| `render --preview` (960×540, ultrafast) | ~6.5–8 s ≈ 0.45–0.55 s per second of video |
| `render --from 10 --to 12` (2 s at 1080p) | ~11 s (≈ 4–5 s is fixed start-up: 4 Chrome workers + encoder) |
| `render` 6 s 1080p: video + clip GPU effect (softBlur) + 2D filter + 2 HTML overlays (`node scripts/bench-html.ts`), 2026-11-13, other programs using 65–94 % of the CPU | **warm browsers** (render daemon; every render after the first, or after `ave preview` started): 10.0–12.1 s ≈ **1.7–2.0 s per second of film**; fresh browsers (`--no-daemon`): 17.7–40 s (starting a headless Chrome took 3–16 s on this loaded machine) |
| the same with `promo/htmltest.json` (video, effects, an HTML chart overlay, audio) | warm 9.8–12.2 s ≈ 1.6–2.0 s per second; fresh 17–23 s (was 25.75 s before round 8C) |

Round-3 features, measured under heavy background load (so slower than the table above): module
clip cube 4 s 720p 14 s with the GPU / 22 s with SwiftShader; `e8-tilt` (several tilted layers every
frame) 4 s 720p ~15 s; `e4-effects` (glow, grain, pixelate, motion blurs, sub-frame motion blur) 3 s
720p ~13 s. Motion blur costs `samples` × the clip's draw only while the clip moves.

A heavy three.js module film (1920×1080, 936 frames: shadows, transmission, a reflector, MSAA
half-float post with bokeh and bloom, 12 textures): 52 s with the default 2 workers (each worker
initializes its own copy of the scene, ~1 GB of GPU memory each), 56 s with 4, 62 s with 1. The render
browsers' memory stays flat (~0.3 GB each) however long the film.

GPU transitions/effects (RTX 3080): a 16 s 1080p film with a whole-film adjustment layer of three
effects plus GPU transitions renders in 1.02× / 1.24× / 1.14× the time of the same film without them
(1 / 2 / 4 workers; `scripts/bench-film.ts`); per frame 28.5 ms vs 13.3 ms in the micro-benchmark
(`scripts/bench-gpu.ts`). Software GL (`AVE_GPU=software`) is ~750 ms per such frame.

First use of a video file adds a one-time frame extraction (ffmpeg, cached afterwards; ~1–3 s per
few hundred 1080p frames). Heavy full-frame blurs and many large shadows are the slowest effects.

## Known limitations

- **Preview playback is approximate for video clips** (it plays `<video>` elements and renders at display
  size); paused/scrubbed frames are exact. Scrubbing onto never-extracted video frames waits for ffmpeg
  (~0.1–0.3 s per new position).
- **Text layout is custom** (canvas, per glyph): Latin + CJK wrapping, letter spacing, kinsoku for closing
  punctuation. No bidi/RTL, justification, hyphenation or vertical text; complex scripts are untested.
  Intermediate font weights (e.g. 500) depend on which faces the font family really has.
- **Pixel-identical output is per machine**: it relies on the same installed fonts and the same Chrome
  build. Different machines give visually equal, not bit-equal, frames.
- **Media coverage**: verified (`scripts/check-media.ts`, frame-exact) with ffmpeg-made files in real-world
  shapes: variable frame rate, rotation metadata, timestamps not starting at 0 (MP4 offset, MPEG-TS),
  10-bit, HDR10 (tone-mapped to SDR with a fixed Hable curve — not a grading tool), VP9 alpha WebM,
  ProRes 4444 alpha, audio-only MP4. Not verified with footage from actual phones/cameras; GIF and
  animated WebP are stills.
- **Audio**: fades are linear (envelope points can be eased); ducking keys on one track's level (no
  sidechain EQ); the limiter is a single-band
  peak limiter (heavy limiting of very peaky material is warned about, not hidden); group opacity/fades
  do not affect the audio inside a group.
- **Layout check**: boxes follow keyframes and whole-block text animations; per-character offsets and
  transition motion are not included; ink boxes cover all glyphs even while a typewriter is mid-way.
- **3D**: `rotateX`/`rotateY` tilt flat layers (CPU warp, ~30–60 ms per frame-sized layer); there is no
  3D scene (no depth sorting between clips, no lighting) — use a module clip with WebGL for that.
- **Module clips** run your code in the page: with `AVE_GPU=hardware` (default) WebGL pixels depend on the
  GPU/driver (identical between preview, `frame` and `render` on one machine); `AVE_GPU=software` for
  machine-independent output. While playing, the preview renders module frames best-effort (it may skip).
- **GPU transitions/effects** (shaders) follow the module-clip rule: identical between preview, `frame`
  and `render` on one machine, but another GPU/driver may differ in the last bits (`AVE_GPU=software`
  for machine-independent output, much slower on shader-heavy frames). The frame stays on the GPU
  only while the stack allows it (top-level GPU transition and adjustment layers with GPU effects and
  normal blending); a 2D layer drawn above them, a GPU effect on a single clip, a mask or a blend mode
  costs an extra full-frame round trip (~8 ms up, ~5–7 ms down at 1080p).
  An adjustment layer at opacity < 1, with a mask, a blend mode or 2D filters puts the processed
  picture *over* the original (on transparent areas, e.g. inside a group layer, that adds up).
- **Nested comps** mix their audio only at speed 1 (a warning says so otherwise).
- **Editor** (`ave preview`): mixing (envelopes, fades, faders, pan, EQ, compressor, ducking, crossfades,
  monitor solo), moving/trimming clips with snapping, on-canvas move/scale/rotate, in-place text editing,
  a property panel, adding/deleting clips and tracks and media, and (7C) a transition/effect library
  with drag-and-drop, transition markers (duration/alignment) and per-clip effect lists (on/off, order,
  parameters with keyframes) are editable. Not yet: rich text
  (text runs) is edited in the file, not in place; a single copy made by `repeat` cannot be deleted (the
  editor refuses and says so; edit the `repeat`); while dragging on the canvas the box and values follow the mouse and the picture
  updates on release; masks, custom `.glsl` code and module code are edited in the file; library
  thumbnails are small (160×90) previews on the current preview picture and a built-in sample
  picture, not on the clip you will drop onto. What you
  hear while dragging follows the edit with ~0.2–1 s latency (the server re-mixes with the render code).
  Undo after the file was changed elsewhere reverts only what still holds the edit's value; otherwise it
  refuses, writes nothing and clears the history.
- **HTML clips** (foreignObject, the default): animations of `::before`/`::after` are not shown;
  web fonts are embedded in every frame (large CJK web fonts are slow — installed fonts are not);
  `<video>`/`<audio>` inside a document are not driven by the clip time. HTML-in-Canvas is an
  experimental Chrome API. Determinism of a document's own script is its author's job: `ave check`
  finds what differs.
- **Platform**: developed and verified on Windows 11 only.
