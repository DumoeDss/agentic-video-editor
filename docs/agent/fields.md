# The project file on one page

Full reference with every default: `ave guide ref schema` (one part: `ave guide ref schema text`). Parameters of effects, transitions, text
animations, grade layers: `ave list effects|transitions|text-animations|grade` (`--names` for the names,
`ave list effects softBlur` for one).

## Project

`schemaVersion` (1) · `canvas` `{ width, height, fps, background }` · `tracks` (first = bottom layer) ·
`duration` (default: end of the last picture) · `audio` `{ loudness, truePeak, limiter }` · `fonts`
`[{ family, src, weight, style }]` · `fontMap` · `styles` · `constants` · `bpm`, `beatOffset`,
`beatsPerBar` · `beats` (beat map: every beat's time, `ave beats <song> --project <file>` writes it) · `markers` ·
`motionBlur` · `network` · `name`, `notes`.

Track: `id`, `type` (`visual` / `audio`), `clips`, `sequence` (clips without `start` follow each other),
`hidden`, `muted`, `volume`, `pan`, `eq`, `compressor`, `duck` `{ under, amount, threshold, attack, release }`.

## Clip fields

Every clip: `id`, `type`, `start`, `duration` or `end`, `fadeIn`, `fadeOut`, `style` (named styles),
`repeat` (copies), `label`, `notes`. Every visual clip also has the placement and look fields:

| clip type | fields |
|---|---|
| (visual) | `position` `anchor` `size` `scale` `rotation` `opacity` `radius` `flipX` `flipY` `blend` `filters` `grade` `transitionIn` `mask` `motionBlur` `rotateX` `rotateY` `perspective` `decorative` |
| `video` | `src` `in` `speed` `frameBlend` `fit` `crop` `colorSpace` `volume` `muted` `pan` `eq` |
| `image` | `src` `fit` `crop` `colorSpace` |
| `text` | `text` `fontFamily` `fontSize` `fontWeight` `fontStyle` `color` `align` `lineHeight` `letterSpacing` `maxWidth` `stroke` `shadow` `background` `animIn` `animOut` `counter` `highlight` `underline` `strike` |
| `shape` | `shape` `fill` `stroke` |
| `path` | `points` `d` `smooth` `closed` `stroke` `fill` `trimStart` `trimEnd` `arrow` |
| `color` | `color` |
| `gradient` | `gradient` |
| `group` | `clips` `sequence` `clip` |
| `adjustment` | `filters` `grade` `opacity` `blend` `mask` |
| `comp` | `src` `in` `speed` `fit` `crop` `colorSpace` `volume` `muted` |
| `html` | `src` `html` `css` `js` `driver` `vars` `raster` `allowRemote` `seed` `pixelRatio` `sequential` |
| `module` | `src` `params` `pixelRatio` `canvas2d` `sequential` `gpu` |
| `particles` | `kind` `count` `seed` `color` `color2` `particleSize` `speed` `angle` `wind` `depth` `center` `inner` `drawRate` |
| `lyricMotion` | `lyrics` `lyricsFile` `look` `seed` `offset` `mode` `aspect` `lang` `typeset` `unify` `title` `artist` `fx` `parts` `colors` `beatSync` `lines` `deny` `moods` `schemes` `range` |
| `audio` | `src` `in` `speed` `volume` `pan` `eq` `crossfade` |

(`text` has no `size`: its box is measured. `audio` clips go on audio tracks or inside groups. `particles`
`kind`: embers, fireflies, snow, rain, dust, petals, bokeh, sparkles, stars, speedLines, focusLines, rays.)
`crop` (video, image, comp), one of: `{ "left", "top", "right", "bottom" }` fractions cut away ·
`{ "rect": [x, y, w, h] }` source pixels (`ave frame <media> --time t --grid` shows them) ·
`{ "aspect": "box" | "9:16", "center": [x, y], "zoom": 1 }` the largest window of that aspect at that center
(fractions of the source; keyframe `center` for a pan). Full reference: `ave guide ref schema "media fit and crop"`.

## Values

- **Times** — seconds; or `"75f"` (frames), `"8b"` / `"2bar"` (beat grid, or the real beats of a beat map), `"@drop"` (marker),
  `"@intro.end+0.2"` (another clip), `"end-0.5"` (inside a group: from the group's end); a position may end in
  `"~b"` / `"~bar"` / `"~8"` (snapped to the nearest beat, bar line, half beat): `"14.95~b"`.
- **Keyframes** — any animatable field: `[{ "t": 0, "v": 0 }, { "t": 0.5, "v": 1, "ease": "easeOutCubic" }]`;
  `t` local to the clip, `"end"` / `"end-0.5"` from its end; `ease` shapes the segment arriving at the key.
  Easings: `ave list easings`. **Beat pulses** — `{ "pulse": { "on": "beats", "base": 1, "peak": 1.04, "decay": 0.3 } }`
  instead of keyframes: `base`, `peak` on every beat (`"downbeats"`, `"bars"`, `"halfbeats"`, or a list of
  times) between `from` and `to` (default: the whole clip), back to `base` over `decay` s (`attack`, `every`, `shift`, `ease`).
- **Colors** — `"#rrggbb"`, `"#rrggbbaa"`, `"rgba(…)"`, CSS names; gradients
  `{ "type": "linear", "angle": 135, "stops": [{ "offset": 0, "color": "#111" }, { "offset": 1, "color": "#345" }] }`.
  `angle` is the direction the gradient runs, as in CSS: **0 = upwards, 90 = to the right, 180 = downwards
  (the default), 270 = to the left** — stop 0 is where it starts. A dark band under captions:
  `"angle": 180` from transparent (offset 0, top) to dark (offset 1, bottom); see the `scrim` example below.
- **Transitions** — `transitionIn` on clip B blends from clip A that ends exactly where B starts (same
  track or group). With `"align": "center"` (the default) the window is centered on the cut: A runs on
  for half the duration after its end and B starts half the duration early, so **both need that much
  material beyond their range** (video: source frames after A's out-point and before B's `in`; without
  them the frame is held). `"align": "start"` puts the whole window after the cut (only A runs on),
  `"end"` before it (only B starts early).
- **Audio editing** — `in` is the source in-point (seconds into the file); `duration` or `end` how much
  is used; `speed` changes the tempo (pitch kept). Two clips of the same song on one track, the second
  with `"crossfade": 0.3`, cut a song shorter: the crossfade is centered on the cut (each clip plays
  0.15 s beyond it; `ave info` shows it). `volume` is a linear factor (`0.5` ≈ −6 dB, `2` ≈ +6 dB); `fadeIn` / `fadeOut` in
  seconds. Recipe: `ave guide recipes music-edit`.
- **Speed and length** — a `video` (or `audio`) with neither `duration` nor `end` plays its media to the
  end: `(media length − in) / speed` seconds — also inside a group, and a group without its own length
  is then as long. A clip that fills a group (`"end": "end"`) or has a `duration` needs
  `in + duration × speed` seconds of media — work it out from `ave probe`: a 10 s file from `in` 1 at speed
  0.5 lasts (10 − 1) / 0.5 = **18 s**; in a 6 s group it needs 1 + 6 × 0.5 = 4 s of the file.
  `ave info` shows the result, `validate` warns when the media is too short (its last frame is held).
- **Placement** — `position` puts the `anchor` point (fractions of the box, default `[0.5, 0.5]`) at canvas
  pixels; `"anchor": [0, 0.5]` + `"align": "left"` for left-aligned text.
- **Styles and constants** — `"style": "caption"` merges the named style (the clip's own fields win);
  `"$accent"` is the constant's value anywhere.

## Common shapes of things

```jsonc clip
[
  { "id": "t1", "type": "text", "text": "标题 Title", "start": 0, "duration": 3, "fontSize": 96, "fontWeight": 800,
    "animIn": { "type": "chars", "duration": 0.8 }, "animOut": { "type": "fade", "duration": 0.4 } },
  { "id": "card", "type": "group", "start": 0, "duration": 3, "size": [600, 300], "clip": true, "radius": 24,
    "position": [960, 700], "clips": [
      { "type": "color", "color": "#1e293b" },
      { "id": "card-text", "type": "text", "text": "Card", "fontSize": 48 } ] },
  { "id": "fx", "type": "video", "src": "media/clip.mp4", "start": 3, "duration": 3, "in": 0.5,
    "filters": [{ "type": "softBlur", "radius": 6 }, { "type": "saturation", "value": 1.2 }],
    "transitionIn": { "type": "blurDissolve", "duration": 0.6 } },
  { "id": "reveal", "type": "image", "src": "media/photo.jpg", "start": 0, "duration": 3, "size": [800, 450],
    "mask": { "type": "rect", "rect": [560, 0, 800, 1080] } },
  { "id": "scrim", "type": "gradient", "start": 0, "duration": 3, "size": [1920, 420], "anchor": [0.5, 1], "position": [960, 1080],
    "gradient": { "type": "linear", "angle": 180,
      "stops": [{ "offset": 0, "color": "#00000000" }, { "offset": 0.5, "color": "#00000080" }, { "offset": 1, "color": "#000000cc" }] } }
]
```

`scrim`: a band that darkens the bottom of the picture so white captions read over anything; put it on the
captions' track (or in their group) just before the text.

A slowed-down shot in a scene: no `duration` — the clip and the group take the 18 s the shot lasts
(a 10 s file, `in` 1, speed 0.5); the title fills the group with `"end": "end"`.

```jsonc clip
{ "id": "slow-scene", "type": "group", "start": 0, "clips": [
  { "id": "slow", "type": "video", "src": "media/clip.mp4", "in": 1, "speed": 0.5, "muted": true },
  { "id": "slow-title", "type": "text", "text": "慢镜头 Slow", "fontSize": 72, "end": "end" } ] }
```
