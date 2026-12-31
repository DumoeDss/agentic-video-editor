# CLI reference

Commands are written `ave <command> …`: `npm link` in the ave folder (once) puts `ave` on the PATH. Without
installing, run `ave <command> …` in the ave folder, or `node <ave folder>/ave.mjs …` from anywhere
(`npx ave …` works inside the folder too). `ave doctor` checks the machine; `ave --version` prints the
version, the commit and the project schema version.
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

## doctor — is this machine ready?

```
ave doctor [--json] [--no-browser]
```
Checks Node (≥ 22.18), the npm packages, ffmpeg and ffprobe (and the H.264 / AAC encoders `render` needs),
starts a headless Chrome/Edge (version, start time) and reads its WebGL renderer (hardware or software),
whether HTML-in-Canvas works for projects that enable it (a red element drawn with `drawElementImage` and read
back; which markup this Chrome takes, and whether it has the API without the flag),
the free space where the cache and the temp files go and on the system drive (`FAIL` below 0.5 GB, `WARN`
below 5 GB for the cache / 2 GB for temp / 3 GB on the system drive — with what to do: free space,
`AVE_CACHE_DIR`, `AVE_TMP_DIR`, `ave cache limit`), the optional parts (GSAP driver on/off, the lyric
motion engine and its version, the default CJK fonts), the **optional tools outside ave** some workflows
can use (Python with librosa / faster-whisper, which no ave command runs, Blender for 3D image sequences, an
image-generator CLI on PATH — reported as `optional:`, never a failure; ave never runs an image generator),
whether the example media are generated, the
preview port 4870 and the render daemon. Then **works here**: which commands and features this machine
can run (`validate…`, `probe/audio/beats`, `frame/layout/preview`, `render`, fast GPU effects, HTML clips
with GSAP, HTML clips with HTML-in-Canvas, lyric motion clips). Exit 1 when something required is missing. `--no-browser` skips starting
Chrome (faster; the picture features are then `?`). `--json`: `{ ok, version, commit, …, checks: [{ id,
status: ok|warn|fail|info, detail, fix }], features }`.

`ave --version` (`-V`): `ave 2.0.0 · commit 4ba6209 · project schema 1 · Node 24.15.0` (`--json` too).

## guide — the guide for AI agents

```
ave guide                                # the short version (docs/agent-guide.md)
ave guide --list                         # topics and their sections
ave guide <topic> [<section>]            # docs/agent/<topic>.md, or one "## id — …" section of it
```
Topics: `loop` (the work loop, step by step), `choose` (building blocks and their costs), `recipes`
(13 projects to copy: `ave guide recipes lower-third`), `checklist` (before delivering), `fields` (the
project file on one page). `--path` prints the file instead, `--json` gives `{ topic, section, file,
title, text }`. Every command and project in the guide is checked by `test/guide.test.ts`, and the
acceptance renders every recipe with real media.

## validate

```
ave validate <project.json> [--no-audio-check] [--brief <brief.md|brief.json>] [--variant <name>] [--set k=v] [--json]
```
Checks structure (every field, unknown fields, types, ranges), media (existence, kind), timing,
keyframe order, transitions, styles/constants — **all in one run**: every track, clip, group child and
text run is checked on its own, so field errors and semantic errors (end before start, keyframes out of
order …) of all clips are reported together. Text output, one issue per line:

```
error: tracks[0].clips[1].durration: unknown field "durration" (did you mean "duration"?); allowed fields: …  [clip "title" (text) on track "main"]
error: styles.heading.fontSize: must be > 0, got -5 (used at tracks[0].clips[0].clips[0].fontSize)  [clip "title" (text) in group "scene" on track "main"]
warning: audio: the mix is quiet: -24.8 LUFS integrated, true peak -9.2 dBTP (online video plays at about -14 LUFS); add "audio": {"loudness": -14} to normalize it
ok: E:\…\demo.json — 1920x1080 @ 30 fps, 15.000s (450 frames), 7 tracks, 20 clips
```
Fonts of text clips: a family that is neither installed here nor in the project's `"fonts"` is a warning
(the text is drawn with a fallback font and its width changes). A family that is installed here but not in
the project is a **note** (stderr, after the `ok` line; `notes` in `--json`): `note: text uses fonts installed
on this machine but not in the project: "Microsoft YaHei" (cap1, cap2 +3) …` — another machine may not
have it. `ave fonts --project` shows where every font comes from.

`--json`: `{ ok, file, variant?, errors: Issue[], warnings: Issue[], summary, audio, brief?, notes: string[] }` with
`Issue = { severity, path, message, context, code?, owner? }` — `path` is the JSON path in the project file (for a
value that came from a style or constant: where it is written there), `code` is a registered reason code,
and `owner` attributes the source (`direct`, `style`, `constant`, `repeat`, or `group`). `audio` =
`{ integratedLufs, truePeakDbtp, loudnessRange, limiterMaxReductionDb, loudnessTarget }`.
`--brief <brief.md|brief.json>` verifies required canvas size, fps, duration (with tolerance), and quoted
text strings from a Markdown checklist or JSON brief. `--variant <name>` and repeatable `--set k=v` evaluate
a project's `variants` matrix and constant overrides before validating. Projects that declare `moments`
(hard/soft pins, `hold` cut-protection windows, `notBefore` ordering) are verified automatically.
For a valid project the mix is analysed for level problems (quiet, clipping, missed target; cached, ~0.5 s
the first time); `--no-audio-check` skips that.

## info

```
ave info <project.json> [--variant <name>] [--set k=v] [--json]
```
Timeline summary: canvas, duration (seconds and frames), fonts, and for every track every clip with
id, type, start–end seconds, duration, frame range, source file with in/out points and speed, text
excerpt, animations, filters, keyframed properties, transition windows (`↳ transitionIn …`).
When the project defines `variants`, `--variant <name>` and repeatable `--set k=v` resolve that variant's
canvas, constants, styles, and `when`-gated clips before summarizing.
`--json` gives the same data structured (`variant?, variants?, tracks[].clips[]` with `start end duration startFrame
endFrame source{file,in,out,speed,mediaDuration} text animIn animOut filters animated transitionIn`).

## probe

```
ave probe <media...> [--json]
```
```
E:\…\clip-720p30.mp4: video, 1280x720, 30 fps, 8s, video h264 yuv420p, audio aac 48000Hz 1ch
E:\…\hdr10.mp4: video, 320x180, 30 fps, 2s, video hevc yuv420p10le, no audio
  note: HDR (PQ / HDR10, bt2020): frames are tone-mapped to SDR BT.709 (Hable curve); colors will not match an HDR display
```
`--json`: `{ file, kind, width, height, fps, duration, hasVideo, hasAudio, videoCodec, pixelFormat, hasAlpha, alphaDecoder, bitDepth, hdr, colorTransfer, colorPrimaries, variableFrameRate, startTime, rotation, notes, audioCodec, sampleRate, channels, sizeBytes }` (array for several files).

How special media are handled (each is covered by `node scripts/check-media.ts`, which identifies
every decoded frame by a bar code in the picture):

| media | handling |
|---|---|
| variable frame rate | frames are chosen by their real timestamps (the frame shown at t = last frame with pts ≤ t) |
| rotation metadata (phone video) | frames are rotated upright; `probe` reports the displayed size |
| timestamps not starting at 0 (MPEG-TS, edited files) | clip time 0 = the first frame; when a seek lands on a non-keyframe the frame is decoded from the start instead |
| 10-bit | converted to 8 bits per channel |
| HDR10 (PQ) / HLG | tone-mapped to SDR BT.709 (Hable); `validate` warns |
| alpha: VP8/VP9 WebM, ProRes 4444, PNG sequences in MOV … | kept (WebM alpha is decoded with libvpx) |
| audio-only .mp4/.m4a | is an audio file: use it in an `audio` clip; as a `video` clip it is an error |

## frame — still frames and contact sheets

```
ave frame <project.json> --time <t> [--time <t> …] -o <out.png> [--suffix] [--scale s] [--boxes] [--grid [--grid-step px]] [--hash] [--json] [--no-daemon]
ave frame media/a.mp4 --time 2 --grid -o out/a-grid.png                        # source pixel coordinates, for crop.rect
ave frame <project.json> --sheet <N> -o <sheet.png> [--from t] [--to t] [--cols c] [--width px] [--waveform] [--boxes] [--json]
ave frame <project.json> --every <sec> -o <sheet.png> [--from t] [--to t] …
ave frame <project.json> --at 1,4.0,10.967 -o <sheet.png> …                   # chosen times on one sheet
ave frame <project.json> --sheet auto -o <sheet.png> [--waveform] …             # first frame, clip starts, transition midpoints, last frame
ave frame media/a.mp4 --sheet auto -o a.png                                   # a media file as it is (12 frames over it)
```
- **A media file** instead of a project — footage, a song (a dark frame with `--waveform`), the mp4 a render
  made: it is shown as it is (its size, fps and length; a project of its own in `<cache>/media-projects`).
  `--sheet auto` then takes 12 frames over it. The same works for `ave audio` and `ave scope`, so the finished
  film can be checked as a file: `ave frame out/film.mp4 --every 1 --width 240 -o out/check.png`,
  `ave audio out/film.mp4`.
- `--grid` (with `--time`): a pixel grid with coordinates over the frame, lines every `--grid-step` canvas
  pixels (default: about 12 across). On a media file the canvas is the media, so the labels are source
  pixels — what `"crop": { "rect": [x, y, w, h] }` takes.
- `--width` is the width of **each thumbnail** (default 400; 320 with 5 columns), not of the sheet. A sheet
  stays under 8000 px wide and 40 megapixels: larger requests get smaller thumbnails and a note.
- `--sheet auto`: the first frame (`first frame (cover)` — what a player or a feed shows before
  playing), one thumbnail shortly after every visual clip starts (`min(0.5 s, half its length)`; starts
  closer than ~0.35 s are merged), one in the middle of every transition — the frames to check scene
  changes — and the last frame (`last frame`). With `--from`/`--to` the first and last frame of that
  range. Each thumbnail is numbered and labeled with why it was picked (`start s2-head, s2-code` /
  `mid wipe scene1→scene2`); the same list is printed on stdout and in `--json` (`labels`).
- `--at t1,t2,…` (repeatable): exactly these times on one sheet.
- `--waveform`: adds a strip under the sheet: the mixed audio (after the master stage) over the sheet's
  time range, with a time ruler and numbered markers at each thumbnail's time.
- `--boxes` (frames and sheets): draws every visible clip's box (solid, colour per track) and the drawn
  glyph area of texts (dashed) with `id  w×h`; clips involved in an overlap/off-canvas warning of
  `ave layout` are red.
- `--time` is repeatable and accepts comma lists: `--time 1,2.5,90f`.
- File names (the `--json` output always lists the files written):

  | `-o` | one `--time` | several |
  |---|---|---|
  | `out/m.png` | `out/m.png` | `out/m_f00030.png`, `out/m_f00075.png`, … |
  | `out/m.png --suffix` | `out/m_f00030.png` | `out/m_f00030.png`, `out/m_f00075.png`, … |
  | `out/m_{frame}.png` | `out/m_00030.png` | `out/m_00030.png`, `out/m_00075.png`, … |
  | `out/t{time}.png` | `out/t1.000.png` | `out/t1.000.png`, `out/t2.500.png`, … |

  Scripts that pass a variable number of times should use `--suffix` or `{frame}`: the names then never
  depend on how many frames were asked for. (Without them, one frame keeps the exact `-o` name — the
  behaviour existing scripts rely on.)
- `.png` (lossless) or `.jpg`.
- `--scale 0.5` renders at half size (same picture, fewer pixels).
- `--hash` prints the SHA-256 of the RGBA pixels — compare two runs, or the preview (`__avePreview.hash()`).
- `--grade off` renders the frames without any color grade; `--grade split`: left half without, right half
  graded (see [color.md](color.md)).
- `--matte <clip>:<layer>` writes the key of one grade layer of a clip (white = the layer acts fully) on
  black, nothing above that clip; `--highlight`: what the layer selects in color, the rest gray. The same
  picture as the color page's key view ([color.md](color.md#qualifiers-and-windows)).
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
both paths produce identical pixels. `ave daemon status|stop` inspects/stops it.

Typical cost without the daemon: ~2 s to start Chrome + ~0.1 s per 1080p frame + ~1.5 s Chrome shutdown.

## layout — boxes and collisions

```
ave layout <project.json> --time <t> [--time <t> …] [--all] [--no-contrast] [--no-lyric-contrast] [--brief <brief.md|brief.json>] [--json]
ave layout <project.json> --every <sec> [--all] [--no-contrast] [--no-lyric-contrast] [--brief <brief.md|brief.json>] [--json]               # sample the whole film: only the problems
```
Every clip visible at the time, in draw order (groups indented), with its box on the canvas after
position/anchor/scale/rotation/groups, the **measured** text size and the area its glyphs actually cover
(`ink`, without line-height slack), opacity and transition role; then warnings:

```
frame 30 @ 00:01.000 — 4 visible clip(s), canvas 1280×720
  id                type     track     box x,y w×h             text ink x,y w×h        opacity
  t[0]              color    t         (full-canvas background)
  num               text     t         160,155 54×70           161,173 48×41           1      "01"
  head              text     t         200,148 612×85          201,161 608×67          1      "工程文件是唯一真相"
  edge              text     t         1100,463 334×75         1102,480 331×60         1      "off the edge"
  warnings:
    outside: "edge" text extends 153 px past the right edge (x 1102–1433, y 480–540, canvas 1280×720)
    overlap: "num" and "head" overlap by 8×41 px at x 201–209, y 173–214 (same track "t", both text)
```
- Overlaps: visible clips (opacity ≥ 0.05) whose areas (text: ink) partly cover each other, on the same
  or different tracks. Not checked at all: full-canvas backgrounds (≥ 90 % of both sides), one element
  fully inside another (a text on its card) unless both are texts, and the two sides of a running
  transition.
- **Folded, not problems** — counted on one line (`12 more finding(s) folded, not problems: 9 involve a
  scrim or full-width fill, 3 a picture enlarged past both edges`), listed with `--all` (tagged
  `[scrim]`, `[cover]`, `[decorative]`), in `--json` under `folded` per frame; the box list tags those
  clips the same way:
  - **scrim**: a gradient, color, shape or path running edge to edge (≥ 98 % of the canvas width *or*
    height; a 1000 px card on a 1080 canvas is still a card) — a darkening band behind captions, a top
    fade, a full-width bar. Its overlaps and its edges are folded.
  - **cover**: a video, image or comp larger than the canvas in one direction and running past *both*
    edges in that direction (enlarged on purpose; the frame crops it). Those edges are folded; running
    past an edge in the other direction, or past one edge only, is still a problem.
  - **decorative**: `"decorative": true` on a clip (or on a group: everything inside) — ornaments,
    watermarks, a picture that slides in from outside. It takes no part in the overlap, off-canvas and
    readability checks.
- `--json`: per frame `items` (every box, `decorative: true` when marked), `warnings` (the problems),
  `folded` (with `quiet`: `scrim | cover | decorative`), `readability`.
- **Readability** (`readability:` warnings): the frames with text are rendered twice — as they are and
  without their texts (text clips and lyric motion clips invisible, the glyphs inside HTML clips
  transparent) — and each text's glyphs are compared with the pixels right around them in the final
  frame (where a shadow, a stroke or a plate would be). Checked: **text clips** (the measured glyph box),
  **the texts inside HTML clips** — the built-in title components and imported ones included: each
  element's text with its box and computed color, read from the document at that frame (HTML and SVG
  `<text>`; not text drawn on a canvas inside the document) — and **lyric motion layers** (`"mode":
  "layer"`: the pixels the layer changes; `--no-lyric-contrast` leaves them out, `"decorative": true`
  leaves one clip out). A text is judged only when it is fully shown: one that is **entering or leaving**
  (its `animIn` / `animOut` running), **fading** (its opacity or a group's changing at that frame), **in a
  transition** (also inside a scene group that transitions) or, in an HTML clip, animating (its opacity,
  place or size changing) is listed instead — `readability not judged at this frame: "t-fix" (entering,
  fully shown at 16.8 s — ave layout --time 16.8 checks it)`. With `--every`, a text the samples only
  caught entering is judged at the frame it is fully shown (an added frame, named so); `--json`:
  `readabilitySkipped` per frame (`id, source, text?, why, until?`), `added` on such frames. A contrast below 3:1 (4.5:1 for
  text under ~28 px at 1080p), or an outline that mostly touches areas as bright as the text, is reported
  with the area and what to do: `hard to read: "title" 1.7:1 against the picture right around it (needs
  3:1 …)`, `hard to read: text "50" in HTML clip "chart" 2.6:1 …`. This sees the picture (a title on a
  bright sky), which box geometry cannot. `--no-contrast` skips the renders. `--json`: `readability` per
  frame (`id, source (text | html | lyricMotion), text (HTML), ratio, need, touching, busy, rect, message`).
- `--every <sec>`: frames over the whole film; the output lists only the problems — each once, at the
  first sampled frame it shows, with the later times it recurs (`— again at 10, 11, 12 s`) — a summary
  and the folded count.
- Off-canvas: the area runs past an edge, or is entirely outside.
- **Text reading time, minimum size, wrap consistency, and `--brief`**: `layout` also warns on `tooBrief`
  (duration shorter than reading time for EN words / CJK characters), `tooSmall` (effective glyph height
  `< 2.4 %` of the shorter canvas side), and `wrapOutlier` (caption line count deviating from the median of
  clips sharing the same track and style). `--brief <brief.md|brief.json>` verifies brief requirements
  against both the project and measured layout boxes. Findings in `--json` include registered reason `code`
  and provenance `owner`.
- `--json`: `{ ok, file, canvas, brief?, frames: [{ frame, time, items: [{ id, type, track, trackIndex, groups,
  path, local, opacity, size{w,h}, corners[[x,y]×4], bounds{x,y,w,h}, ink?, text?, group?, transition? }],
  warnings: [{ kind, ids, message, rect, code?, owner? }] }] }`.
- Geometry includes the clip's keyframes and block text animations (slide/pop) at that time; the per-
  character offsets of `chars`/`words` and transition motion are not included.

## audio — levels without rendering pictures

```
ave audio <project.json | media> [--from t] [--to t] [--wav out.wav] [--waveform out.png] [--spectrogram out.png] [--width px] [--json]
```
A media file (a song, a video, the mp4 a render made) is measured as it is, to its end — a project is
measured **up to its duration** (the end of its last picture, or `duration`).
Mixes the audio exactly as `render` does (including the [master stage](schema.md#master-audio-loudness-normalization-and-limiter)) and measures it:

```
master   no loudness target, limiter ceiling 0 dBFS — not engaged
input    -24.8 LUFS integrated · sample peak -9.3 dBFS at 9.51s
output   -24.8 LUFS integrated · LRA 0.1 LU · max momentary -23.5 LUFS · max short-term -24.8 LUFS
         true peak -9.2 dBTP at 9.51s · sample peak -9.3 dBFS
levels   loudness per 0.5s window (▁ ≤ -50 … █ ≥ -5 LUFS, blank = silence); tracks are before the master stage
         |0s       |5s       |10s      |15s      |20s
mix      ▂▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▄▄▃
music    ▂▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▅▄▄▃
sfx             ▂▃         ▂▃        ▂▃         ▂▃   ▂▃
tracks   music    -9.2 LUFS    max short-term -7.7 LUFS    max momentary -4.3 LUFS    peak -1.5 dBFS
clips    … integrated loudness and sample peak of each
clips against the rest of the mix (the clip's loudest 0.4 s vs all other tracks at that moment; emphasis ≈ 0 LU, accent -3 … -6 LU)
  air-1      sfx        at 4.02s     -9.9 LUFS    vs -14.0 LUFS   +4.1 LU    (rest over 3 s: -9.7 LUFS)
  bell       sfx        at 12.49s    -9.3 LUFS    vs -4.7 LUFS    -4.6 LU    (rest over 3 s: -7.8 LUFS)
warning: audio: the mix is quiet: -24.8 LUFS integrated, …; add "audio": {"loudness": -14} to normalize it
```
- Loudness: ITU-R BS.1770-4 K-weighting with EBU R128 gating; true peak with 4× oversampling; LRA per
  EBU Tech 3342 (matches ffmpeg's `ebur128` within 0.1 LU in the acceptance test).
- **Tracks**: integrated loudness, the loudest 3 s (short-term) and 0.4 s (momentary) and the sample peak
  of each track, in the measured span — `--from 11.5 --to 14.5` gives them for a moment of the film.
- **Clips against the rest of the mix**: every clip up to 8 s long (effects, hits, stings, a voice line):
  its loudest 0.4 s, the other tracks together in the same 0.4 s, the difference in LU, and the rest
  over 3 s around it (in case the music dips right there). Before the master stage (its gain moves both).
  `+4 LU`: the effect sticks out over the music; `-3 … -6 LU`: an accent under it; `alone`: nothing else
  sounds then. Tracks with their own chain (EQ, compressor, fader, ducking) are measured after it.
- `--wav`: the final mix (48 kHz stereo 32-bit float). `--waveform`: a PNG with the mix (red bands where
  the limiter is active, red ticks where samples reach full scale) and one lane per track with its clips
  labeled; −6/−12 dBFS guide lines. The picture is drawn by the render page (warm daemon); the numbers
  need no browser.
- `--spectrogram`: a zero-dependency PNG showing a 20 Hz–20 kHz log-frequency STFT power spectrogram with
  dB colorbar, clip/marker ticks, missing-onset red markers, detected loop-period ticks, clipping/silence
  overlays, and a stereo L/R pan strip (`spectrogram` summary is included in `--json`).
- `--json`: `{ ok, file, sampleRate, from, to, sources, master{loudnessTarget, ceilingDb, ceilingKind,
  limiter, gainDb, limiterMaxReductionDb, limiterAt, limitedSeconds}, input{integrated, samplePeakDb,
  samplePeakAt, oversBeforeLimiter}, output{integrated, loudnessRange, momentaryMax, shortTermMax,
  samplePeakDb, truePeakDb, truePeakAt}, tracks[{id, integrated, momentaryMax, shortTermMax, samplePeakDb}], clips[{id, track, start,
  end, integrated, samplePeakDb, against?{at, momentary, rest, restShortTerm, relative}}], levels{step, start, mix[], tracks{id: []}}, warnings[], files }`.

## beats — tempo, downbeat, sections and hits of a song

```
ave beats <audio or video file> [--accents <n>] [--json]
```
Reads the sound (offline, deterministic) and prints the tempo, the first downbeat (`beatOffset`), the
number of beats and bars, the sections (bar lines where loudness and timbre change), the strongest
hits with their beat (5, at least 1 s apart; `--accents <n>` for more), how the music ends, then the
fields for the project:

```
tempo    120 BPM · beat 0.500 s · bar 2.000 s (4/4) · confidence 0.84
downbeat first at 0 s (beat 0) · 69 beats, 18 bars
sections (where loudness and timbre change, on bar lines)
  bar 0    0:00.00–0:08.00  -11.5 dB
  bar 4    0:08.00–0:24.00  -9.7 dB  change 0.37
  …
ending
  last strong hit  0:27.99  beat 56 (bar 14, -0.008 s from the beat)  -6.3 dBFS
  tail             holds to 0:29.06, 20 dB down at 0:31.52, silent from 0:33.10 (file ends 0:34.00)
for the project:
  "bpm": 120, "beatOffset": 0,
  "markers": {"section2":"4bar","section3":"12bar","section4":"16bar","hit":"24b","lastHit":"56b"}
```
- **ending**: the *last strong hit* is the last attack where the level jumps by 3 dB or more to near the
  loudest parts of the song (the final chord, the closing hit) — it is often not among the strongest
  accents, which rank attacks by their transient. The *tail* after it: `holds to` = the sound stays within
  3 dB of the hit until here, then falls; `20 dB down` = from here it stays 20 dB or more under the hit
  (mostly gone — an end card can take over); `silent from` = 50 dB under the hit or below −60 dBFS (end
  the film here at the latest, or fade the music before). "still loud at the end of the file" = the file
  stops while the music plays: fade it out (`fadeOut`). `--json`: `ending: { lastHit, decay, quiet,
  silence }` (seconds in the file; `lastHit` has `time, beat, offBeat, bar, level`).
- Markers: `hit` = the strongest accent, `lastHit` = the last strong hit, `sectionN` = the sections.
  They are times **in the song**: a music clip with `"in": 16` starting at 0 moves them all 16 s earlier
  in the film (`"hit": "24b"` in the song = beat 24 − 32 = −8 b in the film).
A fixed grid (ave's beat grid is one tempo): music that speeds up or slows down drifts. The bar phase is a
4/4 guess from the low end and harmonic changes; a low `confidence` (speech, free time, noise) means:
check by ear or on `ave frame <song> --sheet 8 --waveform`. `--json` adds every beat and downbeat time.

### beats --map: every real beat, sections, stops, impacts

```
ave beats <song> --map [--json] [--write analysis.json] [--project <project.json> [--offset s]] [--click clicks.wav]
```
```
tempo    134.97 BPM, steady (134–136 over the song): the beats are the fixed grid, each moved onto its attack
beats    547 beats from the first downbeat at 1.302 s, 137 bars of 4 (pickup: 1 beat before it) · confidence 0.87
music    sound from 0:00.80, last loud sound 4:04.20, silent from 4:05.23
sections (bar lines where the music changes; the same letter = alike; energy against the loudest section)
  #0  bar 0    0:01.30–0:26.22   14 bars   -1.9 dB  A
  #2  bar 22   0:40.45–1:05.34   14 bars   -1.3 dB  C  (like #4)
stops (the music drops out ≥ 13 dB: hold, freeze, black, a held breath) — and 21 shorter gaps (--json)
  2:10.40–2:10.70  0.30 s  49.9 dB down
impacts (where something big happens: cut, flash, slam here)
  0:40.45  drop        0.68  beat 88 (downbeat)
  2:10.70  return      1.00  beat 291.09
```
- **beats**: tracked through the song in windows of 8 beats (each beat lands on its attack; the period may
  change a little from window to window, so a tempo that drifts is followed; a beat never jumps half a beat
  to an off-beat accent). When the tempo stays within ±1.5 % and the tracked beats sit on the fixed grid, the
  grid is kept (each beat moved onto its attack) — "steady"; otherwise "drifts N %", with how far a fixed
  `bpm` would be off.
- **sections**: bar lines where the music changes (self-similarity of chroma, timbre and loudness over
  bars); the same letter = sections that are clearly alike (a chorus and its repeat); energy in dB against
  the loudest. Name them yourself (intro / verse / chorus …) from the lyrics and these numbers.
- **stops**: where the level drops ≥ 13 dB (or for ≥ 0.3 s) under its surroundings inside the music; the
  shorter "gaps" are in `--json`. **impacts**: `first_sound`, `drop` (the low end comes in), `breakdown`
  (it goes out), `hit` (the strongest attacks), `return` (the music comes back after a stop), `section`,
  `last_hit`, `end` — with their beat and whether it is a downbeat.
- `--write analysis.json`: everything above plus a 30 fps **envelope** (`rms`, `low`, `mid`, `high`, `onset`,
  0..1 per video frame) for module clips or scripts. `--project film.json`: writes `"beats"` (the beat map),
  `"beatsPerBar"`, `"bpm"`, `"beatOffset"` and markers `section2…`, `drop1…`, `stop1…`, `lastHit`, `musicEnd`
  into the project (comments kept; other markers kept); `--offset s` when the song starts at s seconds of
  the film. `--click clicks.wav`: the song with clicks on the beats (1 kHz) and bar lines (1.6 kHz) — listen.

### beats --conform: remap a project to new beats under timeline contracts

```
ave beats <song> --conform <project.json> [--write <out.json>] [--min-shot <sec>] [--json]
```
Remaps clip timings proportionally onto the target audio's beat grid while checking all `moments` hard pins,
`hold` cut-protection windows, `notBefore` ordering rules, and `--min-shot` minimum clip lengths. All-or-nothing:
refuses to write and exits `1` if any hard contract violation would occur.

## qc — adaptive per-shot video and audio defect QC

```
ave qc <project.json | media> [--sheet out.png] [--from t] [--to t] [--width px] [--no-picture] [--no-sound] [--json] [--no-daemon]
```
Segments a project or rendered media file into shots and uses robust leave-one-out MAD statistics to detect
visual anomalies (`black_frame`, `repeated_frame` distinguishing unintended freezes from intentional holds,
`flash` / localized pop with bounding box, `flicker`, `soft_frame`) and audio defects (`sound_empty`,
`sound_length`, `sound_silent`, `sound_clipping`, `sound_true_peak`, `sound_gap`, `sound_jump` correlated
with cuts). `--sheet out.png` renders a zero-dependency anomaly contact sheet (5 panels per visual defect:
full frame + bbox, t−1/t/t+1 crops, 4× diff; plus a dBFS level strip highlighting audio defects).

## licenses — project license and attribution ledger

```
ave licenses <project.json> [--json] [--out <LICENCES.json>] [--md <LICENCES.md>] [--strict]
```
Audits fonts (project files, font store, local OS), imported HyperFrames `LICENSE.md` notices, vendored
JIZURA `LICENSE` (when `lyricMotion` clips are present), enabled external plugin models, and media assets
against declared `assets` / `meta.licenses` / sibling `licenses.json` manifests. Missing licenses are
reported as warnings (`--strict` exits `1` when warnings exist). `--out` writes `LICENCES.json`; `--md`
writes a human-readable `LICENCES.md`.

## note — review annotation sidecar

```
ave note list <project.json> [--status open|answered|resolved|all] [--json]
ave note add <project.json> --time <t> [--until <t>] [--clip <id>] --text "..." [--ink '<json>'] [--before <imgPath>] [--author human|agent] [--json]
ave note answer <project.json> <noteId> --text "..." [--after <imgPath>] [--json]
ave note resolve <project.json> <noteId> [--json]
ave note bump <project.json> [--json]
```
Stores human and agent review notes (with optional normalized vector ink strokes and before/after frame
paths) in a sibling `<project-basename>.notes.json` file so `project.json` stays untouched. Clip-bound
notes automatically relocate when clips move or trim, and `ave preview` exposes the same sidecar via the
Review overlay and `/api/notes`. `bump` snapshots a render revision under `.ave-notes/`.

## plugin — optional external runtime plugins

```
ave plugin list [--json]
ave plugin info <name> [--json]
ave plugin install <dir> [--link] [--force] [--json]
ave plugin enable <name> [--json]
ave plugin disable <name> [--json]
ave plugin remove <name> [--json]
ave plugin models <name> [--download] [--model <id>...] [--dry-run] [--offline] [--json]
ave plugin run <name> <action> [args...]
```
Manages optional external plugins outside ave's MIT core (discovered in `<repo>/plugins/`, `.ave/plugins/`,
and `ave.config.json` `"plugins"`). Model weights are never bundled: `models --download` fetches declared
upstream URLs on demand into `.cache/models/<plugin>/<modelId>/`, verifies SHA-256 checksums, respects
`--offline` / `AVE_PLUGIN_MODEL_DOWNLOAD=0`, and records provenance in `LICENCES.json`. Ships with the
reference `speech-interview` plugin (`import-transcript`, `analyze`, `cut-pauses`, `cut-fillers`,
`captions`, `jl-cut`). See [extending.md](extending.md#external-runtime-plugins-ave-plugin).

## lrc — LRC lyrics: check, clean, markers, text clips

```
ave lrc check <lyrics.lrc> [--project <project.json>] [--offset s] [--json]
ave lrc clean <lyrics.lrc> -o <clean.lrc> [--shift s]
ave lrc markers <lyrics.lrc> --project <project.json> [--prefix l] [--offset s]
ave lrc clips <lyrics.lrc> --project <project.json> [--track lyrics] [--layout bottom|top|center|left|right|vertical] [--style lyric] [--lead 0.15] [--hold 6] [--from t] [--to t] [--offset s]
```
LRC as music players write it (`[mm:ss.xx]line`, also `[mm:ss.xxx]`; several stamps = sung several times),
with the markup of lyric motion clips: `/` a break, `*word*` emphasis, a final `!` a hit line (決め),
`line|note`, `[interlude]`. Lines that are not lyrics — players' JSON credit lines, `作词 : …` credits, header
tags, bare time stamps — are left out (the same rules as lyric motion clips).
- `check`: every line with its time, how long it is on screen (until the next line, or the bare stamp a
  player put to end it, at most 6 s) against how long it takes to read (max(0.7 s, 0.09 s a character):
  `← short` otherwise), and with `--project` the beat it falls on (`bar.beat` and how far off). Problems
  carry the line number; exit 1 on an error. A time on screen is never negative: the last line, and lines
  after the project's end (a project shorter than the song — a note names them and says to give the
  project the song's length first, `ave beats <song> --project`), are counted to their own length; a line
  stamped earlier than the line before is named in a warning.
- `clean`: only the lyric lines, in time order, stamps `[mm:ss.xx]`, markup kept, credits as a `#` comment,
  `--shift` moves every time.
- `markers`: the lines' times as markers `l1`, `l2` … (`--prefix`): `"start": "@l12~b"` = line 12, on its beat.
- `clips`: writes a visual track (`--track`, default `lyrics`; replaced in place, or added above the other
  pictures) with one text clip per line: `/` → a new line in the clip, `*…*` → a run with style
  `lyricEmph`, `!` → style `lyricKime` too; each line from its time minus `--lead` (s) to the next line.
  The styles `lyric`, `lyricEmph`, `lyricKime` are added only when the project has none of those names —
  the look of every line is one style. `--style lyricChorus` gives the lines another style (made as an
  extension of `lyric` when missing) — e.g. the chorus on its own track (`--from`, `--to`, `--track`) with a
  bigger look. `--layout` places them (default: `bottom`, `vertical` on a portrait
  canvas). Lines too short to read are listed.

## matte — a picture on a flat background → transparent PNG

```
ave matte <picture> -o <out.png> [--key auto|#rrggbb] [--tolerance 0.16] [--softness 0.14] [--connected] [--trim px] [--preview sheet.png] [--json]
```
For pictures made on a green / magenta screen (image generators) or a white sheet. The background color is
the median of the picture's border (`--key` gives it). Pixels within `--tolerance` of it (a share of the RGB
range) are transparent; the 3 px around them are a mix of subject and background: their alpha is how far
the pixel is from the background towards the subject's own color further inside, and that color is
un-mixed (`C = a·F + (1 − a)·K`), the background's tint taken out (spill) — no green or magenta fringe.
`--connected`: only background reachable from the border goes (white sheets: the whites of eyes stay).
`--trim px`: crop to the subject plus a margin. Notes: the subject touching the picture's edge (cut off by
the frame?), kept pixels that still look like the key. `--preview`: the result over black, white and orange.

## render — mp4

```
ave render <project.json> -o <out.mp4> [--preview] [--scale s] [--from t] [--to t]
                    [--crf n] [--preset p] [--no-audio] [--parallel n] [--no-daemon]
                    [--chunk-cache | --no-chunk-cache] [--chunk-sec s]
                    [--variant <name>] [--all-variants] [--set k=v] [--stall s] [--json] [-q]
```
- H.264 (yuv420p, BT.709, `+faststart`) + AAC 48 kHz stereo. Projects without audio get a silent track (`--no-audio` for none).
- `--preview`: half resolution, x264 `ultrafast`, CRF 28, AAC 128k — a fast draft.
- `--scale s`: output size `canvas × s` (rounded to even numbers).
- `--from/--to`: render only `[from, to)`; audio is cut to the same range.
- `--crf` (default 18; lower = better), `--preset` (default `medium`).
- `--chunk-cache` (or `AVE_CHUNK_CACHE=1`; disable with `--no-chunk-cache`): splits the timeline at visual
  cut/transition boundaries (capped at `--chunk-sec`, default `2.0` s), caches content-addressed fMP4
  chunks under `.cache/chunks/`, skips launching browsers on a 100 % cache hit, and joins chunks with
  zero re-encoding (`--json` reports `chunkCache`, `chunksTotal`, `chunksHit`, `chunksRendered`,
  `chunksUncacheable`, `joinMethod`).
- `--variant <name>` / `--all-variants` / `--set k=v`: render one target or every target defined in the
  project's `variants` matrix.
- `--parallel n`: number of headless Chrome workers (default `min(4, cpus/4)`; **2** for projects with
  [module clips](modules.md): every worker initializes its own copy of each module, and they share one
  GPU — for a heavy three.js film 2 workers were as fast as 4 at half the GPU memory).
- Workers take batches of 8 consecutive frames from a queue; frames are written to the encoder in order.
- **Warm browsers.** Starting a headless Chrome takes 1–15 s depending on the machine and its load
  (most of it waiting, not computing), and the workers' Chromes used to be started and ended by every
  render. Now the [render daemon](#frame--still-frames-and-contact-sheets) keeps them: a render takes
  warm browsers of the kind its project needs (GPU or not, browser features, network policy) from the
  daemon, opens its own pages in them, and gives them back at the end (closing takes ~20 ms instead of
  1–3 s). A render that finds no daemon starts its own browsers as before and, when it is done, starts
  the daemon in the background with that kind of browser for the next render; `ave preview` does the same
  when it starts (an editing session ends in a render). Every page is new, so the
  pixels are the same as with fresh browsers (checked: identical frames). `--no-daemon` /
  `AVE_NO_DAEMON=1`: always fresh browsers, no daemon. The warm browsers end with the daemon (10 idle
  minutes, `ave daemon stop`); `ave check` always uses fresh browsers.
- Progress on stderr; result line on stdout:
  `E:\…\demo.mp4  1920x1080 30fps 00:15.000 (450 frames)  7.96 MB  in 18.9s (1.26s per video second)`.
- `--json`: `{ ok, file, width, height, fps, frames, from, to, duration, audio, sizeBytes, elapsedMs, renderFps, secondsPerVideoSecond, warmBrowsers, audioLevels, retries, warnings }`; `audioLevels` and the audio warnings are the same as in `validate`; `retries` lists batches that were rendered again.
- `AVE_PROFILE=1` prints phase timings and per-worker timings to stderr.

**Failures.** A frame whose upload to the local server fails (connection cut) is re-sent by the page
(up to 3 more times); if it still fails, the whole batch is rendered again (up to 2 more times), also
after a crashed render page (a new page/Chrome is started). Errors that would repeat — a module that
throws, a WebGL context that is lost again right after re-initializing, the encoder stopping — end the
render at once (and no half-written mp4 is left). Frames a page reported as sent but the encoder never
got are rendered again too. A page that **stops responding** (its main thread frozen, a browser that went
silent after a crash, out of memory) is not waited for: a batch with a frame the encoder could take now that
has not arrived after half the stall limit is rendered again in a new browser (a warm one of the daemon is
dropped from its pool); and when no frame reaches the encoder for `--stall` seconds (default 180, 300
before the first frame; `AVE_RENDER_STALL`) the render stops with an error naming the frame it waits for
and what each worker is doing — it never waits for ever. The message says which worker and frame, which
side failed and why:

```
warning: worker 2 of 4, frame 1944 (batch 1944–1951): the render page did not deliver frame 1945 of frames 1944–1951 in 90 s: it stopped responding — rendering the batch again (attempt 2 of 3)
error: render stopped: no frame reached the encoder for 181 s — waiting for frame 3912 (02:10.400) at 3912/7477; worker 1: rendering frames 3928–3935 (attempt 2) (95 s); …
warning: worker 2 of 2, frame 400 (batch 398–405): browser side: could not send frame 400 to the local server after 4 attempts:
  the connection to the local server failed or was cut (TypeError: Failed to fetch); server side: the server cut the connection … — rendering the batch again (attempt 2 of 3)
error: render failed in worker 1 of 1, frame 20 (batch 16–23): module clip "scene" (E:\…\heavy.mjs): the WebGL context was lost at
  clip frame 20 (project frame 20) and again after re-initializing the module. The GPU ran out of memory or its driver was reset; …
```

(Earlier versions kept every uploaded frame in the render browser's blob storage — 3.1 MB per 1080p
frame — until Chrome's 2 GB cap made the next upload fail with `TypeError: Failed to fetch`, after ~690
frames in one worker. The pages now read each upload's answer and collect garbage every ~48 MB; the
browser's memory stays flat.)

## preview — the editor in the browser

```
ave preview <project.json> [--port 4870] [--host 127.0.0.1] [--open]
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
- **Position in the URL**: open `http://127.0.0.1:4870/#t=6.5` (seconds, also `#t=0:06.5`) or `#f=185`
  (frame). Seeking, scrubbing and pausing keep the URL updated (`#f=185&t=6.167`), so a reload, a
  bookmark or a screenshot script lands on the same frame. Hot reloads keep the current position.
- While an exact video frame is being extracted, the picture is dimmed with "extracting exact video
  frame for f185…" (the old picture is never mistaken for the current one). When paused, the frames
  around the playhead (−15…+45) are extracted in the background, and the next few are decoded.
- Reloads: the project file and the media it references are watched. Other files in the same folders
  are ignored, events where nothing changed are ignored, and a changed media file is picked up only
  after it stopped changing and is readable again (a render writing into the folder is not probed
  half-written). The toast says why: `reloaded: media file changed: assets/demo.mp4`.
- If the server goes away, playback stops (no requests pile up), the status says
  `server disconnected — retrying`, and the page reconnects (1 s … 8 s backoff) and reloads by itself.
- Narrow windows: the control bar stays on one line; the key hint is hidden below 980 px.

### Editing

The page is an editor: **every edit is a rewrite of the project file**, and the file stays the only
truth — an agent can keep editing the same file at the same time.

- **Timeline**: zoom with the slider, Ctrl+wheel (around the cursor) or *Fit*; Shift+wheel / the
  scrollbar scroll. Audio clips show their waveform (aligned with the zoom).
- **Volume envelopes**: the line on an audio clip is its `volume` (0 dB at a quarter of the height).
  Click the line to add a point, drag a point (Shift: level only; it clicks into 0 dB), right-click a
  point to delete it or choose the curve arriving at it (linear, easeIn, easeOut, easeInOut, sine,
  hold). The track button ∿ shows the track's own volume curve (project time) under its clips.
  Drag the small squares at a clip's top corners for `fadeIn` / `fadeOut`.
- **Track strip**: fader (`volume`, double-click = 0 dB), pan, **M** = `muted` written to the file (the
  render is silent; amber), **S** solo and ◌ silence = **monitoring only** (dashed blue; not saved, the
  render is unaffected; a chip in the toolbar says so), **fx** = EQ / compressor / ducking in the
  inspector, meters while playing.
- **Master**: output meter, short-term loudness at the playhead (S), integrated loudness of the film
  (I), and LIM lit where the master limiter reduces peaks.
- **Inspector** (click a clip or a track header): clip volume/pan/fades/crossfade and EQ (with its
  response curve); track EQ, compressor (with how far it reduces), ducking (key track, amount,
  threshold, attack, release — with the reduction it reaches).
- **What you hear** is the server's mix of the project — including the edit you are dragging (about
  0.2–1 s later) and the monitor solo/silence — computed by the same code as `render`.
- **Undo / redo**: Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y), many steps. When the file is exactly as the
  editor left it, undo gives back its previous bytes. When the file was **changed on disk** since (an
  agent, another editor): undo reverts the edit only where the file still holds what the edit wrote —
  down to single keyframes and fields (e.g. you dragged one point, someone else changed another: only
  your point goes back). If anything the edit touched was changed meanwhile (a different value, a
  point added or removed), undo is **refused**, nothing is written, and the undo history is cleared
  with a message saying which value — the editor never overwrites someone else's change.

Handling (timeline):
- **Click** selects (a clip, a point); Ctrl/Shift+click adds to the selection; **drag across empty
  space** selects everything it touches (also very short clips); Esc clears; Delete removes the
  selected point or clips.
- **Volume points**: double-click the line (or Ctrl+click) to add one; drag a point — it moves relative
  to where you grabbed it, by level in dB (+6 … −24 dB use 85 % of the height; 0 dB has a detent), its
  time only after 6 px sideways; **Shift** = fine (1/5), **Alt** = keep the time, **Ctrl** = keep the
  level; a readout follows the pointer (`−9.2 dB · 4 s in clip · 7.8 s in the film`); double-click a
  point to type level and time; right-click: curve into it / delete.
- **Track height**: drag the line under a track (remembered per track).
- **Fader**: shows dB; double-click the number to type a level; double-click the fader for 0 dB.
- **Crossfade**: the ◆ on the cut between two touching audio clips; drag it sideways.
- **Audio in groups**: shown in the lower band of the picture track; select / edit like any audio clip.
- **Several clips**: the inspector offers *Gain* (dB, curves keep their shape), *Move by* and delete.
- **Master**: the *Master* button: loudness target (off / −14 / −16 / −23 / custom), true-peak ceiling,
  limiter on/off.
- **Clips**: drag a clip to move it (snaps to clip edges, the playhead, markers and beats; Alt
  turns snapping off; moves keep time expressions), drag its edges to trim (left edge also moves the
  media in-point). Overlapping picture clips of a track are stacked in sub-lanes.
- **Picture**: click an element to select it; drag to move (Shift: one axis; snaps to the center
  lines), corner handles scale, the top handle rotates (Shift: 15° steps); double-click a text to edit
  it in place (Ctrl+Enter saves, Esc cancels). Keyframed properties get a key at the playhead.
- **Inspector**: timing, transform (◆ = key at the playhead, ◇ = animate), text / color / shape /
  media fit / module parameters, the sound of audible clips.
- **Add**: *+ Clip* (text, color, shape, media from disk) at the playhead on the selected picture
  track; *+ Track*; drop a media file on the picture. Media files are copied into `assets/` next to the
  project (never overwriting).
- **HTML clips (8A)**: the inspector lists the variables the document declares: text fields write the
  file while you type (the picture follows ~0.3 s later; the field keeps the focus), colors, images
  and bools on change, numbers with a slider and ◆/◇ keyframes. Edits that do not touch an HTML
  clip keep it running (no reload of its document). Projects whose HTML clips use HTML-in-Canvas,
  which your Chrome normally lacks: paused frames come from the headless renderer (= the export).
- **Layout**: drag the line above the editor (its height) and the left edge of the side panel (its
  width); both are remembered. The page reloads itself when the preview server is restarted or
  updated (it never keeps running an old script or an old undo history).
- **Library**: the *Library* tab next to *Inspector* lists every transition and effect (GPU and
  2D alike), the text animations and the title components ([titles.md](titles.md)): a text animation
  drops onto a text clip, a title component onto a picture track (copied into the project). Search box (name,
  description, category), kind chips, category chips (they stay at the top while the list scrolls);
  each card shows a thumbnail that plays on hover. ⤢ makes the library a large panel (most of the
  editor's width, a taller editor: 20–30 thumbnails at once; the timeline stays usable for dropping).
  Older 2D items that have a better GPU version (wipe, iris, slide, blur, grain, vignette, pixelate,
  zoomBlur, glow, and filmFlash) are not offered; they still work in files (`ave list` marks them legacy).
  Apply by **dragging**: a transition onto the cut between two picture clips (the seam lights up), an
  effect onto a clip or a group, an effect onto empty space of a picture track = a new **adjustment
  layer** there (3 s from the drop point, frame-aligned; it changes everything drawn below it).
  **Click** a card = apply to the selection (a selected cut, or the clip after it, gets the transition;
  a selected clip gets the effect; with nothing selected an effect becomes an adjustment layer at the
  playhead on the top picture track).
- **Transitions on the timeline**: a bow-tie marker over each cut with a `transitionIn` (label =
  type). Click selects it (inspector: type, duration, alignment, easing, parameters with keyframes,
  remove); drag a marker **edge** = duration, drag its **body** = alignment (before the cut `end`, on
  it `center`, after it `start`).
- **Effects on clips**: clips with filters show an `fx` badge (count). The inspector's *Effects*
  list per clip/group/adjustment layer: on/off checkbox (`"enabled": false`, kept in the file),
  ↑/↓ = order (the chain runs top to bottom), ✕ = delete, *+ Effect* menu; parameters are sliders with
  ◆/◇ keyframe buttons like the transform. Adjustment layers are drawn hatched and have opacity
  instead of a transform.

How edits are written:
- Only the edited value's characters change (comments, field order, formatting and line endings stay);
  new fields go next to their siblings (single-line objects stay single-line; new track fields go
  before `"clips"`). Writes are atomic (temp file + rename).
- An edit is validated like a saved file; an invalid result is not written (the message says why).
- A value that comes from a **style** or a **constant** is edited where it is written (the inspector
  says so: `volume comes from style "sfx" (used by 3 clips)`); envelopes drawn on such a clip become
  the clip's own curve and leave the shared value alone. Inside a `repeat` template every copy changes
  (said in a toast); a single copy cannot be deleted (refused — change the `repeat`), and clips after a
  `repeat` are deleted/added at their written position. Keyframe times written as `"end"` / `"end-0.5"` keep that form; times written as
  expressions (`"@drop+1b"`) keep their reference when moved (`"@drop+1b+0.25"`).
- **External changes**: the page reloads (toast `reloaded: project file saved`). An editor edit made
  with an older view is merged when it touches something else, and refused (409, page reloads) when
  the same value was changed on disk. The editor's own writes do not trigger a reload.
- HTTP API (local): `POST /api/edit {ops, label}`, `POST /api/undo`, `POST /api/redo`,
  `POST /api/mix {draft?, monitor?}` (mix + meter series), `POST /api/source {path}` (written value and
  where), `GET /api/peaks/<asset>` (waveform). Ops: `set`, `delete`, `insert`, `remove` (expanded
  paths like `["tracks", 2, "clips", 0, "volume"]`), `shiftTime`.

## scope — video scopes as an image and as numbers

```
ave scope <project.json> --time <t> [--time <t> …] [-o scopes.png] [--kind waveform,parade,vector,histogram]
                   [--region x,y,w,h | --clip <id>] [--grade off] [--json] [--no-daemon]
```
The frame as rendered (Rec.709 output): waveform (Y′ %), RGB parade, vectorscope (75 %/100 % targets,
skin tone line at 123°), histogram, and a summary: luma percentiles, clipping, the color cast of shadows /
midtones / highlights (vectorscope angle and strength), saturation, the strongest hues, skin tones. `-o`
writes the image (several times: `_fNNNNN`); without it only the numbers. `--region` / `--clip` measure a
part of the frame (canvas px / a clip's box). `--json`: `{ ok, file, frames: [{ frame, time, file?,
region, summary }] }`. Details and the hue convention: [color.md](color.md#scopes-ave-scope-and-ave-color-sample).

## color sample — a color traced through a grade

```
ave color sample <project.json> --clip <id> --time <t> --at x,y[,w,h] [--suggest-qualifier [--layer n]] [--json]
```
The average color of an area (canvas px) as the clip's grade sees it: input, after every active layer
(display %, Y′, hue angle, saturation; not clipped; the layer's key there when it has a qualifier or
windows), the finished frame there, the frame without grades, and the difference to the CPU reference of
the same stack. Disabled / neutral layers are listed as skipped. `--suggest-qualifier` prints a
`"qualifier"` that selects the area's colors, for a new layer at the end of the stack (`--layer n`: for
layer n, which sees the colors the layers before it made); `"suggestedQualifier"` with `--json`. A
note says why when the area is nearly neutral (median saturation below 0.05: its hue is noise, so luma
only) or dark (median luma below 0.25: matte finesse added); `"suggestedNotes"` and `"pick"` in `--json`.

## color copy / preset / window — grades written into the project

```
ave color copy <project.json> --from <clip> --to <clip>[,<clip>…] [--layers a-b] [--append] [--json]
ave color preset list [<project.json>] [--json]
ave color preset apply <project.json> --preset <id> --clip <clip>[,<clip>…] [--append] [--json]
ave color preset save <project.json> --clip <clip> --name <id> [--layers a-b] [--title "…"] [--description "…"] [--library] [--force]
ave color window <project.json> --clip <clip> --layer <n> --add ellipse|rect|gradient [--size 0.6] [--feather px]
```
`copy`: a clip's grade (all layers, or `--layers a-b`) becomes the grade of other clips, or is added after
their layers (`--append`); keyframes are copied as written, a shared grade (`"grade": "$look"`) stays a
reference. `preset list`: the built-in presets, the library (`AVE_GRADE_DIR`) and the project's
`grades/`; `apply`: a preset's layers into clips; `save`: a clip's grade as `grades/<id>.json` (or into the
library with `--library`; an existing file needs `--force`). `window`: a window centred in the clip's
box, `--size` of it (default 0.6), added to layer n. Every change is a minimal edit of the file
(comments and formatting stay), validated before it is written. See
[color.md](color.md#presets-copy-and-the-clip-strip).

## lut — .cube files

```
ave lut info <file.cube> [--json]
ave lut export <project.json> --clip <id> -o <out.cube> [--layers a-b] [--time t] [--size 33] [--input <space>] [--skip-spatial] [--json]
```
`info`: what a `.cube` holds (1D / 3D / shaper sizes, input ranges, output range, how far it moves a color).
`export`: a clip's grade layers baked into a 3D `.cube` by the render engine (input: the clip's color space
or `--input`; output: Rec.709 gamma 2.4). Layers with a part that needs neighbouring pixels stop the
export unless `--skip-spatial`. It then prints how far the LUT is from the grade on 20 000 random colors
(mean / p99 / max in codes of 255; `"sampledError"` in `--json`) — a LUT is an approximation, so use
the line to choose `--size`. Accuracy and the `lut` grade layer: [color.md](color.md#lut).

## list

```
ave list [transitions|effects|text-animations|text-presets|easings|clip-types|html-drivers|components|grade|lyric-looks|lyric-parts|templates] [<name> …] [--names] [--project p.json] [--json]
ave list lyric-parts [<category> | <part id> | @list …] [--search <text>] [--set <set>] [--pack <pack>] [--mood <tag>]… [--flag <mark>]… [--covers ">=30"] [--project <film.json> [--clip <id>]] [--names] [--json]
ave list effects softBlur                   # one entry (several names: several entries)
ave list blurDissolve                       # a name alone: looked up in every list
ave list effects --names                    # only the names, one line
```
A whole list is long (`list effects` is ~19 KB of text, ~65 KB as JSON): look up the names with `--names`,
then the one you need by name. A name that is not there exits 1 with the closest one (`"softblr" is not
in effects (did you mean "softBlur"?)`).
(`list text-presets`: the library's text animation presets with the text-clip fields each one writes;
`list components`: the HTML-clip presets — the project's with `--project`, this machine's imported ones,
and the built-in title components (`where: builtin`); see [titles.md](titles.md).)
(`list grade`: grade layer types with their parameters, the input color spaces and the hue angles of
common colors; see [color.md](color.md).)
`lyric-looks`: the styles (`"look"`) of [lyric motion clips](lyric-motion.md), read from your local JIZURA engine
(exit 1 with the reason when none is found).
`lyric-parts`: the parts lyric motion clips are built from (layouts, entrances, holds, exits, decorations,
text treatments, backgrounds, cameras, screen effects, transitions), read from the same engine — another
engine version lists its own. Without arguments an overview: the count per category and per set, the
field each category goes into, how to look further (not 1,715 lines). `ave list lyric-parts enter`: every
entrance — id, the engine's names (Japanese; English and Chinese when the engine's copy has its English /
Chinese editions), the part sets it belongs to (`[extra2+typo]`; ave switches every set on, the engine's own
editor leaves extra, extra2 and horror off), mood tags.
`--search <text>` (ids, names, sets, tags), `--set <set>` (base extra extra2 wa typo kinetic horror), a part
id (`ave list lyric-parts slideL`), `--names`, `--json` (`category`, `set`, `switches`, `byDefault` (with ave's
defaults), `engineDefault` (with the engine's own), `name`, `en`, `zh`, `tags`, `pack`, `flags`, `covers`; with
`--project`, `random`). `--project <film.json>`: for each part, whether random picks of the film's lyric clips can
use it — `random: yes`, `random: no — part set 追加分2 (extra2) off` / `in "deny"` / `not of the moods …` / `not in
"allow"` with `--clip <id>`, else `random in 18 of 21 lyric clips (lyric-3: in "deny"; …)` (the clips' own fields,
read from the file: a film that does not validate can be looked into too). Cached per engine version in `.cache/lyric-parts/`. What the
engine itself says about a part, nothing added: `--pack <pack>` (the part pack it came in: `layoutsA`, `typo`,
`x2entA` …; a wrong name lists them), `--mood <tag>` (any of the engine's mood tags), `--flag <mark>` (all of
the marks the engine puts on parts: `busy` — a layout that fills the frame itself, `subtle` — a quiet
background / decoration, `back` — a decoration behind the text, `strong` — a big camera move, `glitchy`,
`pieces` / `shatter` — glyphs built from or broken into pieces, `cursor`, `bar`, `safe`). And measured:
`--covers ">=30"` — the share of the frame a part covered when it was tried with `ave lyric try --measure`
(median over the looks it was tried in; parts nobody tried have no number and are not listed). `ave list lyric-parts @opaque`: the
parts a named list holds in this engine (for `"deny"`: `@opaque @slates @3d @ui @flashes @still-mv`; for
`"allow"`: `@readable`). See
[lyric-motion.md](lyric-motion.md#parts-of-a-line).

All registered plugins with descriptions and parameters (type, range, default) — generated from the
code, so it always matches what `validate` accepts. Transitions and effects show their library
category and engine (`[wipe, gpu]`: a WebGL shader, see [shaders.md](shaders.md); `2d`: canvas on the
CPU); `--json` adds `category` and `engine` fields. The same table as a document: [fx-library.md](fx-library.md)
(`node scripts/gen-fx-docs.ts`). `node scripts/fx-overview.ts` renders every transition and effect into
contact sheets (`out/r7/overview/`: transitions at in/mid/out on dark live action and on flat
graphics, effects original vs. effect on dark / graphic / bright pictures, a looks sheet and
`looks-check.txt`), `node scripts/bench-gpu.ts` measures the GPU path at 1080p, and
`node scripts/bench-film.ts <project>` renders a project with and without its GPU effects at 1/2/4
workers.

## lyric — the parts of lyric motion clips, line by line

```
ave lyric show <project.json> [--clip <id>] [--line <n|text>]… [--json]        # every line, every shot, its parts (* = pinned)
ave lyric show <project.json> --time <t> [--time <t>]… [--clip <id>] [--json]  # the line and shot on screen at a time
ave lyric pin <project.json> [--clip <id>] (--line <n|text>… | --all) [<category>=<id> …] [--shot <k>] [--only <category,…>] [--json]
ave lyric unpin <project.json> [--clip <id>] (--line <n|text>… | --all) [--only <category,…>] [--json]
ave lyric check <project.json> [--clip <id>] [--line <n>]… [--sheet <lines.png> [--width <px>] [--cols <n>]] [--all] [--json]   # can every line be read
ave lyric fonts <project.json> [--clip <id>] [--json]   # the font families really drawn, in how many shots; the looks and colours of the clips
ave lyric try <project.json> (--line <n|text> | --time <t>) [--clip <id>] --parts <what>… [--search <text>] [--pack <pack>] [--set <set>] [--mood <tag>]… [--flag <mark>]… [--covers ">=30"]
              [--random <N> [--seed <n>]] [--frames hold|enter,hold,exit|all] [--rest film|plain|random] [--look <look>] [--mode layer|full]
              [--font-roles display=<key>,serif=<key>,body=<key> | look]
              [--cols <n>] [--width <px>] [--measure] [--all-parts] [--keep] -o <sheet.png> [--json]
```

What the engine picked for each line of a [lyric motion clip](lyric-motion.md#parts-of-a-line), shot by shot,
in clip time:

```
lyric clip "lyric" (starts 00:00.000) — look noir, seed 7, JIZURA 0.13.0: 6 lines, 14 shots. Times are clip times; * = pinned ("lines")
#4  00:08.400–00:11.000  白い息に変えて  [lines[0]]
    shot 1/1  00:08.400–00:11.000  layout vcols* · enter slideL* · hold heartbeat · exit blur · decor - · treatment none · background none · camera push · effect rgbSplit  → none
```

`→` is how the next shot takes over (a transition id, `none`, `morph` under `unify`; nothing when they do not
touch). `--time` takes project times like `ave frame` (`12.5`, `375f`, `0:12.5`) and prints, for every lyric
clip at that time, the line, which shot of it and its parts (`--json`: `times[].clips[].line / shot`).
`--line` takes the numbers `show` prints (`5`, `3,7-9`) or a line's text.

`pin` writes into the clip's `"lines"` (minimal diff; validated before it is written; a wrong part id is
refused with the closest ones): with `<category>=<id>` pairs those parts (`decor=rings,grid`, `decor=` for
none, `transition=none` or `transitionOut=none`), for every shot of the lines or for one (`--shot 2`);
`single=true`, `cuts=<n>`, `starts=<s,s,…>` (`=none` removes) set how many shots a line gets
([lyric-motion.md](lyric-motion.md#how-many-shots-a-line-gets)); `show` marks the engine's recap shot
`(recap: the whole line again)`;
without pairs, what the lines show now — all categories, or `--only enter,layout` (freeze a result you
like, then change one thing); `--all` without `--clip` and without pairs: every line of every lyric clip (the
whole film kept while a clip's settings or the engine change). A pin changes its line, and with `"repeats": "same"`
the times it is sung again — no other line ([lyric-motion.md](lyric-motion.md#what-a-pin-changes)). After writing,
`pin` / `unpin` print the warnings the edit brought (`not as pinned (n):` — a pinned part the engine does not show,
and why: a transition that replaces an exit, …) — `ave validate` says the same. `check`: every shot of every line at its middle and just before its exit starts —
characters not drawn, faint, covered, outside the frame, out of reading order, other characters instead, too small —
listed with the time and the shot's parts; exit 1 when one does not read; `--sheet` one frame per shot
([lyric-motion.md](lyric-motion.md#can-a-line-be-read)). `fonts`: every shot drawn the same way, the font families
it really draws (the engine's glyph log and text a part writes itself) — per family the shots, lyric or other text, the
HUD's mono face listed apart — and the looks and colours of the clips
([lyric-motion.md](lyric-motion.md#what-a-film-really-draws-ave-lyric-fonts)). `try` leaves out parts the clip never draws at random (its
`deny`, `sets`, `moods`; not `allow`), saying how many and why; `--all-parts` keeps them, marked on the sheet;
`--font-roles look` draws with the look's own fonts, `--font-roles display=…,serif=…,body=…` with those.
`unpin` removes pins (`--only` some categories; `--all` the whole `"lines"`).
The categories: `layout enter hold exit decor treatment background camera effect transition`.
A project with several lyric clips needs `--clip` — except `unpin --all`, which without `--clip` takes every pin
of every lyric clip (a film copied from another project, a fresh start). `show` prints, under each clip, what it
names that its random picks never use (`random picks: …`, as `validate` says it).

`try` puts a batch of parts on one line of the film, over the picture under it, and makes one labelled contact
sheet: every part once (`--frames hold`), or at its entrance, hold and exit. `--parts`: a category (`layout`),
`"category:pattern"` (`layout:ty*`), a part id, a named list (`@opaque`, `@readable`); repeatable. The filters
narrow everything `--parts` chose; `--random N` draws N of it (`--seed`). `--rest film` (default): the line's
other parts as the film shows them; `plain`: centre, fade in, blur out, nothing else; `random`: the engine's
draw. The clip's look, mode and box are kept (`--look`, `--mode full` to try others). `--measure` remembers how
much of the frame each part covers (`ave list lyric-parts --covers`). Each label: number, `category:id`, the
measured share, the phase, the engine's names; the list is printed too (`--json`: `parts[].part / name /
covers`). 48 parts, one frame each: about 13 s. At most 400 frames. See
[lyric-motion.md](lyric-motion.md#trying-parts-on-a-line-ave-lyric-try).

## fonts — the fonts of this machine and of a project

```
ave fonts [<text>] [--json]                          # installed families (names containing <text>) with their files
ave fonts --project <project.json> [--json] # the fonts of its text clips and lyric looks, and where each comes from
ave fonts install [<family> …] [--project <project.json>] [--engine] [--no-install] [--json]   # fetch open fonts, install them
ave fonts store [--json]                             # the fetched fonts: source, license, files, size
```
The installed families are read from the system font folders (Windows: `%WINDIR%\Fonts` and the user's
fonts; macOS: `/System/Library/Fonts`, `/Library/Fonts`, `~/Library/Fonts`; Linux: `/usr/share/fonts`,
`~/.fonts` …), every name a file carries (`Microsoft YaHei` and `微软雅黑`); cached in `<cache>/system-fonts.json`.
These are exactly the names a `fontFamily` can use here.

`--project`: every font stack of the text clips (clip `fontFamily` and runs) with its status at a glance —
`[ok, in the project]` (`"fonts"` / `"fontMap"`), `[ok, from the font store]` (an open font ave fetched),
`[ok, installed]` (on this machine), `[ok, generic family]` or `[MISSING]` (a fallback is drawn) — the files and
the clips, then a legend of the statuses it used, and one line on another machine (installed families must be
installed there too; the font store's are fetched again when it renders); text clips without a `fontFamily` get the system's UI font (Segoe UI / Microsoft YaHei on
Windows, PingFang SC on macOS, Noto Sans on Linux). For a project that renders the same on every machine,
list a font file in `"fonts"` — one whose license allows that (open fonts do; most system fonts do not).
The lyric motion clips' looks are listed too (`[ok, from the font store] "Dela Gothic One" (lyric looks: dela)`).

`install` fetches open fonts — only the SIL OFL / Apache families of the Google Fonts repository
(github.com/google/fonts) — into the font store (`<tool folder>/.cache/fonts/<family>/`, with the license text
and `METADATA.pb`) and installs them for the current user (Windows: `%LOCALAPPDATA%\Microsoft\Windows\Fonts`
and the HKCU font list, no administrator rights; `--no-install`: the store only): the families named, the ones a
project lacks (`--project`), or every family the local lyric motion engine can ask for (`--engine`). Each
line says the source address, the license, the files and the size; a family that is not an open Google Font
is named with the reason (exit 1). `store` lists what is there. Rendering, previewing and `ave lyric try` do
the same on their own for what a project lacks; `--no-font-download` (any command), `AVE_FONT_DOWNLOAD=0` or
`ave.config.json` `"fonts": { "download": false }` turn it off. What is requested, where it goes, how a render
uses it: [fonts.md](fonts.md).

## check — determinism self-check and flash safety

```
ave check <project.json | video> [--frames N] [--scale s] [--no-flashes] [--json]
```
Renders `N` (default 24) frames spread over the film plus the first, second, middle and last frame of
every module and HTML clip, in **two separate Chrome processes** — one in time order, one shuffled —
and compares every frame and every module/HTML clip's picture (sha256). Prints the clips drawn by
code, then `ok: every frame and every module/HTML clip picture is identical in both`, or `NOT
deterministic` with the clip(s) and frames that differ (exit 1). Warnings of the clips (`ctx.warn`,
HTML determinism checks, network requests) are printed too. Use it after writing a module or an HTML
clip — differences of this kind are usually invisible and appear only in another worker or order.
See [html-clips.md](html-clips.md#determinism-rules) and [modules.md](modules.md#options-for-third-party-engines).

**Flash safety** (on by default; `--no-flashes` skips it): every frame is rendered small (about 192 px wide)
as a grid of 16 × 9 cells, and each cell's relative luminance is followed. A flash is a pair of opposite
changes of 10 % of full brightness or more where the darker state is below 80 % (WCAG 2.x general flash,
ITU-R BT.1702); more than **three flashes within one second over a quarter of the screen**, or any flash of
saturated red there, fails the check (exit 1, the times and the count on stderr):
```
FLASHES: too many for viewers with photosensitive epilepsy (more than 3 a second over a quarter of the screen, or a saturated red flash):
  0:01.00–0:02.97  up to 4 flashes a second
```
`ave check out/film.mp4` checks a rendered film the same way (decoded by ffmpeg; no project needed).
`--json`: `flashes: { frames, maxPerSecond, windows: [{ from, to, flashes, red }], limit, ok }` and
`deterministic` beside `ok`.

## import — hyperframes components as HTML-clip presets

```
ave import hyperframes <name | file.html | folder> [--from <folder>] [--project <project.json> | --library] [--id <id>]
                                [--font "Family=file.ttf"]... [--allow-asset-hosts] [--force] [--no-verify] [--json]
ave import hyperframes --list [text] [--json]
```
Fetches a component from the public hyperframes registry (only the registry is contacted, with nothing
personal in the requests) or reads it from a local folder / file, refuses what ave cannot run (WebGL,
WebGPU, three.js, Lottie, video … — with the reason), converts it into an HTML clip (`clip.html`, the
hyperframes driver), renders a check frame (errors refuse it; fonts that would fall back are reported;
the frame is its poster), and keeps its license and attribution files. Everything: [hyperframes.md](hyperframes.md).
`ave list components [--project p.json]` lists the imported presets.

## daemon

```
ave daemon [status|stop] [--json]
```
Shows or stops the warm render daemon used by `frame` and `render` (see above): `status` lists its
warm render browsers (kind, in use or free).

## cache

```
ave cache [status]                               # size per kind
ave cache clear [vframes|vindex|probe|audio|bundle|chunks|tmp|all]
ave cache prune                                  # evict least-recently-used frame folders and chunks now
ave cache limit [5GB]                            # show / set the extracted-frames limit
```
Extracted video frames (`.cache/vframes`, one folder per video version) and rendered fMP4 chunks
(`.cache/chunks`, default 2 GB limit via `AVE_CHUNK_CACHE_LIMIT`) are evicted least-recently-used down to
90 % of their limit, never touching entries used in the last 2 min. (`vframes` default 5 GB;
`AVE_CACHE_LIMIT` or `cache limit` → `.cache/config.json`).
Eviction runs after `render`, in the warm daemon (at most once a minute) and every 5 min in `preview`.
Old page bundles are pruned automatically (newest 6 kept). Evicted frames are re-extracted when needed.

## gpu

```
ave gpu [--json]
```
Which WebGL implementation headless Chrome uses for [module clips](modules.md) and [GPU transitions/effects](shaders.md), measured by starting
it with each setup. Example (RTX 3080, Windows):

```
projects with module clips   AVE_GPU=hardware  HARDWARE  ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (0x00002216) Direct3D11 vs_5_0 ps_5_0, D3D11)
all other projects           AVE_GPU=off       software  ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) …), SwiftShader driver)
```
Projects without module clips always render with the GPU disabled (pixels never depend on the
machine's GPU). `AVE_GPU=software` renders module clips with SwiftShader too: slower, but the same
pixels on every machine.

## init

```
ave init <new-project.json> [--width 1920] [--height 1080] [--fps 30] [--force]
ave init <new-project.json> --template <id> [--force]              # ave list templates
```
Without a template: a small valid starter project (gradient background + animated title). With one
(`promo`, `interview`, `vertical`, `data`, `lyric-mv`, or `blank` = the starter): its commented project, the
placeholder media it uses (made with ffmpeg into `media/`, existing files kept) and the built-in title
components it needs (`components/`); the files written are listed. See [templates.md](templates.md).

## Environment variables

| variable | default | purpose |
|---|---|---|
| `AVE_CACHE_DIR` | `<repo>/.cache` | extracted frames, frame indexes, probe results, module bundles (`modules/`, reused by the next command until a source file changes), installed-font list, component previews, audio mixes |
| `AVE_TMP_DIR` | `<cache>/tmp` | temp dir for the tool and its child processes (headless Chrome profiles, Playwright artifacts); `TEMP`/`TMP` are pointed here |
| `AVE_BROWSER` | auto (Chrome, then Edge) | path to chrome.exe / msedge.exe |
| `AVE_FFMPEG`, `AVE_FFPROBE` | `ffmpeg`, `ffprobe` on PATH | executables |
| `AVE_PROFILE` | – | print render timing breakdown (incl. GPU uploads / shader passes / read-backs) |
| `AVE_DEBUG` | – | print stack traces for runtime errors and daemon diagnostics |
| `AVE_NO_DAEMON` | – | `frame` renders in-process, `render` starts its own browsers (same as `--no-daemon`) |
| `AVE_CACHE_LIMIT` | `5GB` | size limit of extracted video frames (LRU eviction), overrides `ave cache limit` |
| `AVE_GPU` | `hardware` | WebGL for module clips and GPU transitions/effects: `hardware` (the GPU via ANGLE/D3D11), `software` (SwiftShader, identical everywhere), `off`; see `ave gpu` |
| `AVE_CHROME_ARGS` | – | extra flags for every headless Chrome of the tool (space-separated, `"…"` for spaces); `--enable-features` / `--disable-features` / `--enable-blink-features` are merged with the tool's own |
| `AVE_LYRIC_ENGINE` | `<tool>/../JIZURA` | folder of the local JIZURA engine for [lyric motion clips](lyric-motion.md) (also `"lyricEngine"` in `ave.config.json`) |
| `AVE_CONFIG` | `<tool>/ave.config.json` | the machine-local tool configuration: JSON with comments, paths relative to the file, not committed (start from `ave.config.example.json`). Settings: `lyricEngine` (= `AVE_LYRIC_ENGINE`), `libraryDir` (= `AVE_LIBRARY_DIR`); the environment variable wins |
| `AVE_LIBRARY_DIR` | `<tool>/library` | this machine's library of imported components ([hyperframes.md](hyperframes.md)); also `"libraryDir"` in `ave.config.json` |
| `AVE_GSAP` | on | `off`: GSAP (the default HTML clip driver) is never served or loaded; clips that use it fail validation (docs/html-clips.md) |
| `AVE_GSAP_DIR` | `node_modules/gsap` | where the GSAP package is |
| `AVE_PRERENDER` | on | `off`: `ave preview` does not render the missing title component previews in the background at start (they are then rendered when the library first asks) |
