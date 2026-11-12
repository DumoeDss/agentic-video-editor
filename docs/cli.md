# CLI reference

Run from the repository root: `node ave.mjs <command> …` (or `npm link` once, then `ave <command> …`).
Paths on the command line are relative to the current directory; media paths inside a project are
relative to the project file.

**Output conventions**: results go to stdout (one line per result, or one JSON document with `--json`);
diagnostics, warnings and progress go to stderr. **Exit codes**: `0` ok · `1` invalid project or
media (nothing rendered) · `2` bad command-line usage (unknown flag, time outside the project, …) ·
`3` runtime failure (ffmpeg/Chrome missing or crashed).

**Time arguments** (`--time`, `--from`, `--to`): `2.5` or `2.5s` (seconds), `75f` (frame index),
`0:02.5` / `0:00:02.5` (m:ss / h:mm:ss). A time selects the frame displayed at that moment
(`floor(t × fps)`); the last frame is `frameCount − 1`.

---

## validate

```
node ave.mjs validate <project.json> [--json]
```
Checks structure (every field, unknown fields, types, ranges), media (existence, kind), timing,
keyframe order and transitions. Text output, one issue per line:

```
error: tracks[0].clips[1].durration: unknown field "durration" (did you mean "duration"?); allowed fields: …  [clip "title" (text) on track "main"]
ok: E:\…\demo.json — 1920x1080 @ 30 fps, 15.000s (450 frames), 7 tracks, 20 clips
```
`--json`: `{ ok, file, errors: Issue[], warnings: Issue[], summary }` with
`Issue = { severity, path, message, context }` — `path` is the JSON path in the project file.

## info

```
node ave.mjs info <project.json> [--json]
```
Timeline summary: canvas, duration (seconds and frames), fonts, and for every track every clip with
id, type, start–end seconds, duration, frame range, source file with in/out points and speed, text
excerpt, animations, filters, keyframed properties, transition windows (`↳ transitionIn …`).
`--json` gives the same data structured (`tracks[].clips[]` with `start end duration startFrame
endFrame source{file,in,out,speed,mediaDuration} text animIn animOut filters animated transitionIn`).

## probe

```
node ave.mjs probe <media...> [--json]
```
```
E:\…\clip-720p30.mp4: video, 1280x720, 30 fps, 8s, video h264 yuv420p, audio aac 48000Hz 1ch
```
`--json`: `{ file, kind, width, height, fps, duration, hasVideo, hasAudio, videoCodec, pixelFormat, hasAlpha, rotation, audioCodec, sampleRate, channels, sizeBytes }` (array for several files).

## frame — still frames and contact sheets

```
node ave.mjs frame <project.json> --time <t> [--time <t> …] -o <out.png> [--scale s] [--hash] [--json] [--no-daemon]
node ave.mjs frame <project.json> --sheet <N> -o <sheet.png> [--from t] [--to t] [--cols c] [--width px] [--json]
node ave.mjs frame <project.json> --every <sec> -o <sheet.png> [--from t] [--to t] [--cols c] [--width px]
```
- `--time` is repeatable and accepts comma lists: `--time 1,2.5,90f`.
- One time → exactly `-o`. Several → `-o out.png` becomes `out_f00030.png`, `out_f00075.png`, …;
  or put `{frame}` / `{time}` in the name: `-o shots/{frame}.png`.
- `.png` (lossless) or `.jpg`.
- `--scale 0.5` renders at half size (same picture, fewer pixels).
- `--hash` prints the SHA-256 of the RGBA pixels — compare two runs, or the preview (`__avePreview.hash()`).
- `--sheet N`: N frames evenly spaced from `--from` (default 0) to the last frame before `--to`
  (default end), both ends included, in a grid (`--cols`, default 4) of thumbnails `--width` px wide
  (default 400), each labeled `mm:ss.mmm  f<frame>`, with a header line (file, size, fps, duration).
- `--every 0.5`: one thumbnail every 0.5 s instead of a count.
- `--json`: `{ ok, files: [{ file, frame, time, hash? }], elapsedMs, warnings }` (sheet: `files: [{ file, frames }]`).

**Warm render daemon.** Starting and stopping headless Chrome costs ~3 s on Windows, so the first
`frame` call starts a small background process (`node ave.mjs __daemon`, detached, logs to
`.cache/daemon/daemon.log`) that keeps one Chrome with a render page per project. Later `frame` calls
send it the job and finish in ~0.7–1.2 s (contact sheet of 16 frames ~1 s). It re-reads the project file
on every call, is replaced automatically when the tool's sources change, and exits after 10 idle
minutes. `--no-daemon` (or `AVE_NO_DAEMON=1`) renders in-process with a fresh Chrome instead (~3.5–4 s);
both paths produce identical pixels. `node ave.mjs daemon status|stop` inspects/stops it.

Typical cost without the daemon: ~2 s to start Chrome + ~0.1 s per 1080p frame + ~1.5 s Chrome shutdown.

## render — mp4

```
node ave.mjs render <project.json> -o <out.mp4> [--preview] [--scale s] [--from t] [--to t]
                    [--crf n] [--preset p] [--no-audio] [--parallel n] [--json] [-q]
```
- H.264 (yuv420p, BT.709, `+faststart`) + AAC 48 kHz stereo. Projects without audio get a silent track (`--no-audio` for none).
- `--preview`: half resolution, x264 `ultrafast`, CRF 28, AAC 128k — a fast draft.
- `--scale s`: output size `canvas × s` (rounded to even numbers).
- `--from/--to`: render only `[from, to)`; audio is cut to the same range.
- `--crf` (default 18; lower = better), `--preset` (default `medium`).
- `--parallel n`: number of headless Chrome workers (default `min(4, cpus/4)`).
- Progress on stderr; result line on stdout:
  `E:\…\demo.mp4  1920x1080 30fps 00:15.000 (450 frames)  7.96 MB  in 18.9s (1.26s per video second)`.
- `--json`: `{ ok, file, width, height, fps, frames, from, to, duration, audio, sizeBytes, elapsedMs, renderFps, secondsPerVideoSecond, warnings }`.
- `AVE_PROFILE=1` prints phase timings and per-worker timings to stderr.

## preview — read-only web preview

```
node ave.mjs preview <project.json> [--port 4870] [--host 127.0.0.1] [--open]
```
Prints `preview: http://127.0.0.1:4870/` and keeps running (Ctrl+C to stop). The page shows the
frame, play/pause (with the mixed audio), frame stepping, a time ruler and every track's clips
(transitions hatched; top lane = top layer), and validation errors/warnings. The project file and
its media are watched: saving the file reloads the page state within ~0.2 s (an invalid file shows
its errors while the last valid version stays on screen).

- Paused / scrubbing: frames are drawn by the same renderer with the same exact video frames as
  `frame`/`render` → pixel-identical to `ave frame` (`window.__avePreview.hash()` equals `--hash`).
- Playing: video clips come from `<video>` elements (approximate frames) and the canvas renders at
  display resolution so playback keeps up; the status pill says "playing (approx. video frames)".
- Keys: Space play/pause · ←/→ one frame · Shift+←/→ one second · Home/End · C copy time code.
  Clicking the picture or the time display copies `00:05.500 (frame 165)`.

## list

```
node ave.mjs list [transitions|effects|text-animations|easings|clip-types] [--json]
```
All registered plugins with descriptions and parameters (type, range, default) — generated from the
code, so it always matches what `validate` accepts.

## daemon

```
node ave.mjs daemon [status|stop] [--json]
```
Shows or stops the warm render daemon used by `frame` (see above).

## init

```
node ave.mjs init <new-project.json> [--width 1920] [--height 1080] [--fps 30] [--force]
```
Writes a small valid starter project (gradient background + animated title).

## Environment variables

| variable | default | purpose |
|---|---|---|
| `AVE_CACHE_DIR` | `<repo>/.cache` | extracted frames, frame indexes, probe results, bundles, audio mixes |
| `AVE_TMP_DIR` | `<cache>/tmp` | temp dir for the tool and its child processes (headless Chrome profiles, Playwright artifacts); `TEMP`/`TMP` are pointed here |
| `AVE_BROWSER` | auto (Chrome, then Edge) | path to chrome.exe / msedge.exe |
| `AVE_FFMPEG`, `AVE_FFPROBE` | `ffmpeg`, `ffprobe` on PATH | executables |
| `AVE_PROFILE` | – | print render timing breakdown |
| `AVE_DEBUG` | – | print stack traces for runtime errors and daemon diagnostics |
| `AVE_NO_DAEMON` | – | `frame` renders in-process (same as `--no-daemon`) |
