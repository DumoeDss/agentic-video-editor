# agent-video-editor (`ave`)

An **agent-first** video editor: a JSON project file is the single source of truth, the command line
renders single frames, contact sheets and mp4 files from it, and a read-only web page previews it.
Rendering is a pure function of (project file, frame number) — the same input always produces the same
pixels, in the preview and in the export.

```
edit project.json  ──►  ave validate  ──►  ave frame --sheet / --time  (look)  ──►  ave render --preview  ──►  ave render
                         precise errors      PNGs in ~1 s (warm)                     draft mp4                  final mp4
```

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
node ave.mjs render examples/demo.json -o out/demo.mp4                        # final 1080p mp4
node ave.mjs render examples/demo.json -o out/draft.mp4 --preview             # half-size fast draft
node ave.mjs render examples/demo.json -o out/part.mp4 --from 10 --to 12      # just a range
node ave.mjs preview examples/demo.json                  # http://127.0.0.1:4870/ (hot reload)
node ave.mjs list                                        # registered transitions/effects/text animations/easings/clip types
node ave.mjs init my/project.json                        # starter project
node ave.mjs daemon stop                                 # stop the warm render daemon that `frame` keeps (10 idle min)
npm test                                                 # unit tests (schema, keyframes, timeline, …)
node scripts/acceptance.ts                               # end-to-end acceptance checks (~3 min), report in out/acceptance/
```

Every command accepts `--json` for machine-readable output. Exit codes: `0` ok, `1` invalid
project/media, `2` usage error, `3` runtime failure (ffmpeg/Chrome).

## Documentation

- [docs/schema.md](docs/schema.md) — **project file reference** for agents: every field, defaults, keyframes,
  transitions, text, audio, an annotated minimal example, validation rules. Complete examples:
  [examples/demo.json](examples/demo.json) (15 s, almost every feature), [examples/transitions.json](examples/transitions.json).
- [docs/cli.md](docs/cli.md) — all commands, flags, outputs, environment variables.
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
  code as the visuals, written as a 48 kHz WAV, muxed as AAC. The preview plays the same WAV.
- **Preview** (`src/web/preview-entry.ts`): paused frames are exact; while playing, `<video>` elements
  stand in for video clips and the audio clock drives the playhead.

## Files the tool writes

Nothing goes to the system temp folder or the user profile:

| what | where |
|---|---|
| outputs | only where `-o` says |
| probe results, frame indexes, extracted video frames, audio mixes, browser bundles | `.cache/` in the repo (`AVE_CACHE_DIR` to move; safe to delete any time) |
| temp files of the tool and child processes: headless Chrome profiles, Playwright artifacts | `.cache/tmp/` (`AVE_TMP_DIR`; `TEMP`/`TMP` are redirected there; entries older than a day are pruned) |
| warm render daemon state + log | `.cache/daemon/` (the daemon is a background `node ave.mjs __daemon` process with one headless Chrome; it exits after 10 idle minutes; `node ave.mjs daemon stop`) |
| npm cache (only when running npm in this folder) | `.cache/npm/` via `.npmrc` |

Extracted frames take roughly 100–400 KB per 1080p frame of every video frame used.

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
- **Media coverage**: tested with ffmpeg-generated H.264/AAC/MP3/WAV/PNG/JPG/SVG. VFR phone footage,
  rotation metadata, HDR/10-bit (converted to 8-bit without tone mapping), alpha video (PNG frame cache)
  and odd edit lists are implemented but not tested with real-world files. GIF/animated WebP are stills.
- **Audio**: plain sum with hard clipping above 0 dBFS (no limiter/normalization); linear fades only;
  no automatic ducking (use volume keyframes).
- **Disk**: the frame cache keeps every extracted frame (≈100–400 KB per 1080p frame) until `.cache` is deleted.
- **Platform**: developed and verified on Windows 11 only.
