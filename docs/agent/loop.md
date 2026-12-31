# The work loop, step by step

Commands are written `ave …` (without installing: `node ave.mjs …` in the ave folder); `ave doctor` checks
the machine (ffmpeg, Chrome/Edge, GPU, disk space) and lists what works. Paths in a project are
relative to the project file. Exit codes: 0 ok, 1 invalid project or media, 2 bad command line, 3 the
renderer failed. Every command has `--json` for machine-readable output.

## probe — know the media first

```sh
ave probe media/a.mp4 media/b.mov media/song.mp3
```

Read: duration, size, fps, whether there is audio, rotation, HDR. Then look and listen — no project
needed:

```sh
ave frame media/a.mp4 --sheet auto -o out/a.png
ave audio media/song.mp3
ave frame media/song.mp3 --sheet 8 --waveform -o out/song.png
ave beats media/song.mp3
```

`frame` on a media file shows it as it is (12 frames over it with `--sheet auto`); `audio` measures a song
to its end; `beats` gives the tempo, the first downbeat, the sections (bar lines where the music changes),
the strongest hits, the last strong hit with its tail (where it starts to fall, 20 dB down, silent), and
prints the `"bpm"`, `"beatOffset"` and `"markers"` to paste into the project
(a low confidence means: check it on the `--waveform` sheet). Plan clip lengths from it: a `video`
clip longer than its media holds the last frame (a warning says by how much). Give `in` (the source
in-point) to skip a slate or a bad start. Vertical phone video: a 1080×1920 canvas, or `fit: "contain"`
on a landscape canvas.

## write — start small, then grow

```sh
ave list templates
ave init film.json --template promo
ave init film.json --width 1920 --height 1080 --fps 30
```

A template (`promo`, `interview`, `vertical`, `data`, `lyric-mv`) is a whole film with placeholder media
in `media/`: replace the files and the words, keep the structure (its comments say what is what). Or
start minimal and copy recipes (`ave guide recipes`). Build the skeleton first — shots on a sequence track with their
lengths — check it, then add titles, sound, transitions, grade. Small edits, checked one by one, beat a
big file written in one go: errors come back with the JSON path, and a picture tells you what broke.

## validate — the file is right

```sh
ave validate film.json
ave validate film.json --brief brief.md
ave validate film.json --variant vertical --set title="Launch"
ave info film.json
```

`validate` reports all errors at once, each with the JSON path, the value found and what is expected,
plus the clip and track for context:

```text
error: tracks[0].clips[1].durration: unknown field "durration" (did you mean "duration"?)  [clip "title" (text) on track "main"]
warning: audio: the mix is quiet: -24.8 LUFS integrated …; add "audio": {"loudness": -14} to normalize it
```

Usual fixes: "a transition needs a clip in the same track ending exactly where this clip starts" → make
the two clips touch (the message gives the closest earlier clip's end); "media is only 6s long but the
clip needs up to 8s" → shorten the clip or lower `in`; an unknown style or constant → the did-you-mean
names it. `ave validate film.json --brief brief.md` checks required canvas, fps, duration, and quoted copy
from a Markdown/JSON brief; `--json` attaches registered reason `code` and provenance `owner`
(`direct`/`style`/`constant`/`repeat`/`group`). Projects with `moments` (hard/soft timing contracts) are
checked automatically, and projects with `variants` can be validated or inspected per target with
`--variant <name>` and `--set k=v` (also on `ave info`). `ave beats media/song.mp3 --conform film.json --write out/film-beats.json`
remaps cuts to a new beat map while refusing any hard-pin, `hold`, or `notBefore` violation. `info` prints
every clip's resolved start and end (beats, markers and sequences included) — use it to confirm timing
before rendering anything.

## frame — look at the picture

```sh
ave frame film.json --sheet auto -o out/sheet.png
ave frame film.json --sheet 12 --waveform -o out/sheet.png
ave frame film.json --at 1.2,4,7.5 -o out/moments.png
ave frame film.json --time 4.2 --boxes -o out/f.png
```

`--sheet auto` takes the first frame (the cover a feed shows before playing), one thumbnail just after
every clip start, one in the middle of every transition and the last frame, each labeled with why — the
frames where things go wrong. `--waveform` adds the mixed audio under the
sheet. `--boxes` draws every clip's box and the glyph area of texts; red boxes overlap or leave the canvas.
`--time` gives full-size frames (repeat it or give a comma list); with several times the files are named
`out/f_f00126.png` … (frame numbers), with one time exactly `-o`. `--width` is the width of **each
thumbnail** of a sheet (default 400 px; the sheet is `--cols` (4) thumbnails wide), not of the whole
sheet. Frames are exact: what you see is what the render will be.

Look for: text that is hard to read (bright or busy picture behind it), elements that collide, empty
frames at transitions, a title that shows before its animation (HTML clips: see `ave guide checklist`),
wrong crops (`fit`, `crop`, `anchor`).

## layout — measure instead of guessing

```sh
ave layout film.json --time 4.2
ave layout film.json --every 1
ave layout film.json --every 1 --brief brief.md
ave layout film.json --time 1,4.2,8 --json
```

Every visible clip with its box in canvas pixels after position, anchor, scale and groups, and the
measured text (`ink` = where the glyphs really are). Warnings name overlaps and text past an edge, with
the pixels. It also warns on `tooBrief` (reading time), `tooSmall` (< 2.4 % of the shorter canvas side),
and `wrapOutlier` (caption line count deviating from the track/style median); `--brief` checks required
text against measured boxes. Fix by moving `position`, setting `anchor`, a smaller `fontSize`, or
`maxWidth` to wrap.

It also renders the frames with text twice (with and without the texts) and reports text that is **hard
to read** on the picture right behind it — white on a bright sky, a caption on a busy shot — with the
contrast, the area and the fix. `--every 1` samples the whole film and prints only the problems: run it
after every round of edits. It checks text clips, the texts inside HTML clips (title components too)
and lyric motion layers (`--no-lyric-contrast` leaves those out); a problem that lasts is listed once with
the times it recurs. A text is judged when it is fully shown — not while it enters, leaves, fades or
transitions (it is named with the time to check instead; `--every` adds that frame itself). What it does not see: a text over a logo, a sign or lettering that is part of
the footage, when the contrast is fine — check those on the frames. Not reported as problems, only counted on one line (`--all` lists them): a full-canvas
background, an element fully inside another (a text on its card), anything with a **scrim** (a
gradient, color or shape running edge to edge across the canvas width or height — the darkening band
behind captions), a
picture enlarged past **both** edges (`size: [1800, "auto"]` on a 1080 canvas), and clips you mark
`"decorative": true` (ornaments, a watermark word, a tile sliding in from outside; on a group it covers
the children). A picture past one edge only is still reported: that is usually a wrong `position`.

## audio — the sound, in numbers

```sh
ave audio film.json
ave audio film.json --waveform out/wave.png
ave audio film.json --spectrogram out/spec.png
```

`--spectrogram` draws a 20 Hz–20 kHz log-frequency power spectrogram with onset/marker ticks, missing-onset
markers, loop-period ticks, clipping/silence overlays, and an L/R stereo pan strip (`--json` includes the
`spectrogram` summary).

Read `output`: integrated loudness (target −14 LUFS for online video) and true peak (≤ −1 dBTP); the
`levels` lanes show each track over time; `tracks` / `clips` give each one's loudness. Usual fixes: the
whole mix quiet or loud → `"audio": { "loudness": -14 }` on the project; music covers the voice →
`"duck": { "under": "voice", "amount": -12 }` on the music track, or volume keyframes; clicks or abrupt
ends → `fadeIn` / `fadeOut` on the audio clip.

`ave audio` measures the project **up to its duration** (the end of the last picture, or `duration`): to
hear a whole song in a test project, make the project as long as the song. `volume` is a linear factor:
`0.5` ≈ −6 dB, `2` ≈ +6 dB (it may be above 1). Sound effects at `volume` 1 are often too quiet under
music. `clips against the rest of the mix` gives each short clip's loudest 0.4 s against all other
tracks at that moment, in LU: an **emphasis** (the hit on a cut, a logo sting) wants about the music's
level — 0 LU (−1 … +2); an **accent** (a whoosh under a transition, a click, a riser) 3–6 LU under it —
−3 … −6 LU. Change `volume` by the difference (+3 LU ≈ × 1.4, −6 LU ≈ × 0.5). For one moment of the
film: `ave audio film.json --from 11.5 --to 14.5` (each track's loudest 3 s and 0.4 s there).

## scope — grading by numbers (scope, color sample)

```sh
ave scope film.json --time 4.2
ave scope film.json --time 4.2 --clip shot3
ave scope film.json --time 4.2 --grade off
ave color sample film.json --clip shot3 --time 4.2 --at 960,400,8,8
ave frame film.json --time 4.2 --grade split -o out/ab.png
ave color sample film.json --clip shot3 --time 4.2 --at 900,300,120,80 --suggest-qualifier
ave frame film.json --time 4.2 --matte shot3:1 -o out/key.png
```

`luma` (black / median / peak, % of full scale), `clip` (pixels at full white / crushed black), `cast`
(the color of shadows, midtones, highlights — "neutral" is the goal for a neutral scene), `skin`. Order of
work: exposure and balance per shot (`offset`, `temperature`/`tint`) → black and white points (`lift`,
`gain`) → contrast, saturation → a look on a second layer or an adjustment layer. `--grade split` shows
before | after in one frame. `--grade off` leaves out every `grade` stack (on clips and on adjustment
layers) and the input color spaces; `filters` (grain, vignette, a look used as a filter) stay on.
A layer meant for part of the picture (a sky, faces, a corner) gets a `qualifier` (its colors —
`--suggest-qualifier` prints one for an area, paste it into the layer) and/or `windows` (shapes in the
clip's own box); check its key with `--matte <clip>:<layer>` (white = the layer acts) before judging the
look. Details: `ave guide ref color`.

**Grading by numbers, step by step** — each step is one change, then `ave scope` again:

1. Read the shot: `ave scope film.json --time 4.2`. Note `luma` (black / median / peak), `clip`, `cast`.
2. Balance on its own layer (`"name": "balance"`): a `cast` in shadows *and* highlights → `temperature`
   (warm cast → negative) and `tint`; one left in the midtones only → `gamma` of the opposite channel.
   Check with `ave color sample` on something that should be neutral (a white wall, a gray card): R, G, B
   within a point of each other, `sat` ≤ 0.02.
3. Exposure and range: median too low / high → `offset` master (stops); `peak` under ~90 % → `gain`
   master; `black` above ~3 % with nothing pure black in the scene → `lift` master down a little. Offset
   moves the black point too (it is a shift in the log space): to darken without lifting or crushing
   black, use `gain` master below 1.
4. The look on a second layer (or an adjustment layer for the whole film), then watch `clip`: a channel
   at full (`clip … B 0.57`) → `highlights` down; `crushed black` growing past a few % → less `contrast`
   or `blacks` up. Keep `skin` near the skin line (within ±10°).
5. `--grade split` for a look at before | after; `ave guide recipes film-grade` for the layout of a film.

A worked example on a dark 3D shot (warm practical light, numbers from `ave scope`):

```text
read             luma black 0.4% · median 21.6% · peak 94.5% · cast shadows yellow 1.8 % · midtones orange 4.7 % · highlights yellow 4.2 %
balance          temperature -12           → cast shadows neutral · highlights neutral · midtones yellow 3.1 %
                 + gamma [0, 0, 0.03, 0]   → midtones orange 1.9 % (the practical light's own warmth: kept)
cool contrast    temperature -10, contrast 1.25, blacks -0.04, saturation 0.9
                                           → median 19.2% · peak 96.9% · clip B 0.57% · crushed black 3.9% · highlights sky blue 2.7 %
                 + highlights -0.15        → peak 94.9% · clip B 0.27%
warm, low sat    temperature 14, contrast 0.92, lift [0, 0, 0, 0.015], saturation 0.75, highlights -0.2
                                           → black 2% · median 23.1% · peak 90.2% · no clipping · midtones orange 2.9 %
```

Starting points instead of a blank layer: `ave color preset list`, then `ave color preset apply
film.json --preset warm-soft --clip shot3` (an ordinary grade stack, edited from there); one shot's grade
onto others: `ave color copy film.json --from shot3 --to shot4,shot5`. Recipes for secondary grading:
`grade-one-color`, `vignette-window`, `protect-skin`, `match-shots`.

## check — same frames everywhere

```sh
ave check film.json
```

Needed when the project has HTML, module or lyric motion clips (code that draws). It renders sample
frames in two browsers, in order and shuffled, and compares them; `NOT deterministic` names the clip and
frames. Usual causes: animation that depends on wall-clock time or on the previous frame, GSAP callbacks
that write the page (`onUpdate`, `onComplete`), random numbers without a seed.

## qc — per-shot video and audio defect check

```sh
ave qc film.json --sheet out/qc.png
ave qc out/film.mp4 --sheet out/qc-final.png
```

Adaptive per-shot QC on either a project or a rendered media file: flags `black_frame`, `repeated_frame`
(freeze vs intentional hold), `flash` / localized pop, `flicker`, `soft_frame`, plus sound defects
(`sound_empty`, `sound_length`, `sound_silent`, `sound_clipping`, `sound_true_peak`, `sound_gap`,
`sound_jump`). `--sheet` renders a 5-panel anomaly contact sheet (full frame + bbox, t−1/t/t+1 crops,
4× diff) and a dBFS level strip.

## render — draft, then film

```sh
ave render film.json -o out/draft.mp4 --preview
ave render film.json -o out/film.mp4
ave render film.json -o out/film.mp4 --chunk-cache
ave render film.json -o out/film.mp4 --variant vertical --set cta="Try now"
ave render film.json -o out/film.mp4 --all-variants
ave render film.json -o out/part.mp4 --from 10 --to 20
```

`--preview` is half size with a fast encode. `--chunk-cache` enables cut-aligned content-addressed fMP4
chunk caching (stored in `.cache/chunks/`, cleared with `ave cache clear chunks`) so unchanged scenes join
without re-encoding. `--variant` / `--all-variants` render targets from a project's `variants` matrix.
The first render of a film extracts its video frames and
starts the render browsers (seconds to a minute), later renders reuse both — a first `--preview` can take
longer than a later full render. The render prints warnings again (audio level, held frames). Then check
the file itself, not the project:

```sh
ave frame out/film.mp4 --every 1 --width 240 -o out/check.png
ave audio out/film.mp4
ave qc out/film.mp4 --sheet out/qc.png
ave licenses film.json --out out/LICENCES.json --md out/LICENCES.md
```

Slow motion that stutters (`speed` < 1 repeats source frames): `"frameBlend": true` on the video clip. A human can follow along in the
editor: `ave preview film.json` opens a page at `http://127.0.0.1:4870/` that reloads when the file changes
and includes a Review annotation overlay backed by a sibling `.notes.json` sidecar (keeping `film.json`
untouched). Review notes are managed from the CLI with `ave note list film.json`, `ave note add`,
`ave note answer`, `ave note resolve`, and `ave note bump`. Optional external workflows (such as the
built-in `speech-interview` plugin for SRT/VTT transcripts, pause/filler cuts, captions, and J/L-cuts) run
via `ave plugin list` and `ave plugin run <name> <action>`.
