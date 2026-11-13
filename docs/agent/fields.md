# The project file on one page

Full reference with every default: `docs/schema.md`. Parameters of effects, transitions, text
animations, grade layers: `ave list effects|transitions|text-animations|grade`.

## Project

`schemaVersion` (1) · `canvas` `{ width, height, fps, background }` · `tracks` (first = bottom layer) ·
`duration` (default: end of the last picture) · `audio` `{ loudness, truePeak, limiter }` · `fonts`
`[{ family, src, weight, style }]` · `fontMap` · `styles` · `constants` · `bpm`, `beatOffset`,
`beatsPerBar` · `markers` · `motionBlur` · `network` · `name`, `notes`.

Track: `id`, `type` (`visual` / `audio`), `clips`, `sequence` (clips without `start` follow each other),
`hidden`, `muted`, `volume`, `pan`, `eq`, `compressor`, `duck` `{ under, amount, threshold, attack, release }`.

## Clip fields

Every clip: `id`, `type`, `start`, `duration` or `end`, `fadeIn`, `fadeOut`, `style` (named styles),
`repeat` (copies), `label`, `notes`. Every visual clip also has the placement and look fields:

| clip type | fields |
|---|---|
| (visual) | `position` `anchor` `size` `scale` `rotation` `opacity` `radius` `flipX` `flipY` `blend` `filters` `grade` `transitionIn` `mask` `motionBlur` `rotateX` `rotateY` `perspective` |
| `video` | `src` `in` `speed` `fit` `crop` `colorSpace` `volume` `muted` `pan` `eq` |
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
| `lyricMotion` | `lyrics` `lyricsFile` `look` `seed` `offset` `mode` `aspect` `lang` `typeset` `unify` `title` `artist` `fx` `parts` `colors` `beatSync` |
| `audio` | `src` `in` `speed` `volume` `pan` `eq` `crossfade` |

(`text` has no `size`: its box is measured. `audio` clips go on audio tracks or inside groups.)

## Values

- **Times** — seconds; or `"75f"` (frames), `"8b"` / `"2bar"` (beat grid), `"@drop"` (marker),
  `"@intro.end+0.2"` (another clip), `"end-0.5"` (inside a group: from the group's end).
- **Keyframes** — any animatable field: `[{ "t": 0, "v": 0 }, { "t": 0.5, "v": 1, "ease": "easeOutCubic" }]`;
  `t` local to the clip, `"end"` / `"end-0.5"` from its end; `ease` shapes the segment arriving at the key.
  Easings: `ave list easings`.
- **Colors** — `"#rrggbb"`, `"#rrggbbaa"`, `"rgba(…)"`, CSS names; gradients
  `{ "type": "linear", "angle": 135, "stops": [{ "offset": 0, "color": "#111" }, { "offset": 1, "color": "#345" }] }`.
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
  { "id": "fx", "type": "video", "src": "media/clip.mp4", "start": 3, "duration": 3,
    "filters": [{ "type": "softBlur", "radius": 6 }, { "type": "saturation", "value": 1.2 }],
    "transitionIn": { "type": "blurDissolve", "duration": 0.6 } },
  { "id": "reveal", "type": "image", "src": "media/photo.jpg", "start": 0, "duration": 3, "size": [800, 450],
    "mask": { "type": "rect", "rect": [560, 0, 800, 1080] } }
]
```
