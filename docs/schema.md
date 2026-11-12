# Project file reference (schemaVersion 1)

The project file is the single source of truth. Rendering is a pure function of
(project file, frame number), so the same file always gives the same pictures.

- Format: JSON. `//` and `/* */` comments and trailing commas are also accepted (JSONC).
- **Unknown fields are errors** (with a "did you mean" hint). Use `notes` (any object that has it) for free-text comments.
- All times are **seconds** (numbers). Clip boundaries are snapped to whole frames (`round(t × fps)`); `ave info` prints the exact frames.
- All lengths are **canvas pixels** (the coordinate system of `canvas.width × canvas.height`, origin top-left, y down). Render scale (`--scale`, `--preview`) is applied on top and does not change the project.
- Media paths (`src`) are relative to the folder of the project file (absolute paths also work; Windows paths with spaces or Chinese characters are fine).
- Run `node ave.mjs list` to see every registered transition, filter, text animation, easing and clip type **with their parameters and defaults** — that list is generated from the code and is always current.

Contents: [minimal example](#minimal-annotated-example) · [project](#project) · [tracks](#tracks) · [common clip fields](#common-fields-of-visual-clips) · [animatable values & keyframes](#animatable-values-and-keyframes) · [clip types](#clip-types) · [text](#text) · [transitions](#transitions) · [filters](#filters--effects) · [audio](#audio) · [complete example](#complete-example) · [validation rules](#validation-rules-checked-beyond-field-types)

---

## Minimal annotated example

```jsonc
{
  "schemaVersion": 1,                                   // required, must be 1
  "canvas": { "width": 1920, "height": 1080, "fps": 30, "background": "#000000" },
  // "duration": 6,                                     // optional; default = end of the last visual clip
  "tracks": [                                           // first track = bottom layer, later tracks draw on top
    {
      "id": "main", "type": "visual",
      "clips": [
        { "id": "shot1", "type": "video", "src": "media/a.mp4", "start": 0, "duration": 3, "in": 2.5 },
        { "id": "shot2", "type": "image", "src": "media/b.jpg", "start": 3, "duration": 3,
          "scale": [{ "t": 0, "v": 1 }, { "t": "end", "v": 1.15 }],          // slow push-in (Ken Burns)
          "transitionIn": { "type": "crossfade", "duration": 0.5 } }          // shot1 -> shot2, centered on t=3
      ]
    },
    {
      "id": "titles", "type": "visual",
      "clips": [
        { "id": "title", "type": "text", "text": "Hello 你好", "start": 0.5, "duration": 2.5,
          "fontSize": 96, "fontWeight": 700, "color": "#ffffff",
          "position": [960, 540],                                            // where the anchor (default: box center) goes
          "animIn": { "type": "chars", "duration": 0.8 },
          "animOut": { "type": "fade", "duration": 0.4 } }
      ]
    },
    {
      "id": "music", "type": "audio",
      "clips": [
        { "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 6, "fadeIn": 0.5, "fadeOut": 1,
          "volume": [{ "t": 0, "v": 0.8 }, { "t": 2.8, "v": 0.8 }, { "t": 3.2, "v": 0.25 }] }   // duck under voice-over
      ]
    }
  ]
}
```

---

## Project

| field | type | default | meaning |
|---|---|---|---|
| `schemaVersion` | `1` | **required** | format version |
| `canvas.width`, `canvas.height` | integer 16–8192 | **required** | frame size in pixels |
| `canvas.fps` | number > 0, ≤ 240 | **required** | frames per second (29.97 etc. allowed) |
| `canvas.background` | color | `"#000000"` | color under all tracks |
| `duration` | seconds > 0 | end of last visual clip | project length; audio beyond it is cut |
| `fonts` | array | `[]` | local font files, see below |
| `tracks` | array (≥ 1) | **required** | visual and audio tracks |
| `name`, `notes`, `$schema` | string | – | free text, ignored by the renderer |

### fonts

```json
"fonts": [ { "family": "Brand Sans", "src": "fonts/BrandSans-Bold.ttf", "weight": 700, "style": "normal" } ]
```

`family` is the name you then use in text clips' `fontFamily`. `weight` may be a number or a range string such as `"100 900"` for variable fonts. `.ttf .otf .woff .woff2` are supported. Text always falls back to system fonts (Segoe UI → Microsoft YaHei → PingFang SC → Noto Sans CJK SC → sans-serif) per glyph, so Chinese works even with a Latin-only brand font.

## Tracks

| field | visual | audio | meaning |
|---|---|---|---|
| `id` | **required** | **required** | unique track id |
| `type` | `"visual"` | `"audio"` | |
| `clips` | visual clips | audio clips | see below |
| `hidden` | bool | – | skip the track (also silences its videos) |
| `muted` | – | bool | silence the track |
| `volume` | – | animatable ≥ 0, default 1 | track gain; keyframe `t` is **project time** |
| `label`, `notes` | string | string | free text |

Draw order: tracks in array order (first = bottom). Inside one track, clips may overlap; later clips in the `clips` array draw on top.

## Common fields of visual clips

Every visual clip (`video`, `image`, `color`, `gradient`, `shape`, `text`) accepts these (text has no `size`):

| field | type | default | meaning |
|---|---|---|---|
| `type` | string | **required** | clip type |
| `id` | string | `"<trackId>[<index>]"` | unique id, used in messages, `info`, the preview |
| `start` | seconds ≥ 0 | **required** | when the clip appears |
| `duration` *or* `end` | seconds | **required** (video/audio: rest of the media) | give one of them, not both |
| `position` | animatable `[x, y]` | canvas center | where the anchor point is placed |
| `anchor` | animatable `[ax, ay]` | `[0.5, 0.5]` | point of the clip box that sits at `position`, as fractions of the box (`[0,0]` top-left, `[0,0.5]` left-middle). Rotation and scale pivot here. |
| `size` | `[w, h]` | full canvas (video/image/color/gradient); **required** for shape; measured for text | box size; either value may be `"auto"` = keep the media's aspect ratio (`[400, "auto"]`) |
| `scale` | animatable number or `[sx, sy]` | `1` | |
| `rotation` | animatable degrees | `0` | clockwise |
| `opacity` | animatable 0–1 | `1` | |
| `fadeIn`, `fadeOut` | seconds | `0` | linear opacity ramps at the clip edges (fade from/to whatever is below) |
| `flipX`, `flipY` | bool | `false` | mirror |
| `radius` | animatable px | `0` | rounded corners of the box (media, color, gradient, shape rect) |
| `blend` | `normal multiply screen overlay darken lighten add difference soft-light hard-light color-dodge color-burn` | `normal` | composite mode onto the layers below |
| `filters` | array | `[]` | color/blur/shadow effects, see [filters](#filters--effects) |
| `transitionIn` | object | – | transition from the previous clip on the same track, see [transitions](#transitions) |
| `label`, `notes` | string | – | free text (label is shown in the preview timeline) |

Transform order: translate to `position` → rotate → scale → offset by `-anchor × size`.

## Animatable values and keyframes

Any field marked *animatable* takes either a plain value or a keyframe array:

```json
"opacity": 0.8
"opacity": [ { "t": 0, "v": 0 }, { "t": 0.5, "v": 1, "ease": "easeOut" }, { "t": "end-0.5", "v": 1 }, { "t": "end", "v": 0 } ]
```

- `t`: **clip-local** seconds (0 = clip start), or `"end"` / `"end-0.5"` (relative to the clip end, so outro keys follow when you change the duration). For track `volume`, `t` is project time.
- `v`: the value (number, `[x, y]`, or a color — colors interpolate in RGBA).
- `ease`: easing of the segment **arriving at this key** (from the previous key to this one). Default `linear`. The first key's ease is unused.
- Before the first key the first value holds; after the last key the last value holds. Keys must be in ascending `t`.
- Easings: `linear hold easeIn easeOut easeInOut` (cubic), `ease{In,Out,InOut}{Sine,Quad,Cubic,Quart,Quint,Expo,Circ,Back,Elastic,Bounce}`, `spring`, or `"cubic-bezier(x1,y1,x2,y2)"`. `hold` jumps at the key. Back/Elastic/spring overshoot.

## Clip types

### video
`src` (required), `in` (source in-point s, default 0), `speed` (0 < speed ≤ 16, default 1), `fit`, `crop`, `volume` (animatable, default 1), `muted` (default false).
- Source time shown at clip time `t` = `in + t × speed`. Frames are taken **exactly**: the frame displayed at that source time (last frame with pts ≤ time), extracted with ffmpeg.
- If the clip is longer than the remaining media, the last frame is held (a warning tells you by how much).
- `duration` may be omitted: the clip then lasts until the end of the media `(mediaDuration − in) / speed`.
- The video's own audio is mixed unless `muted` (speed changes keep the pitch).

### image
`src` (png, jpg, webp, gif (first frame), bmp, avif, svg), `fit`, `crop`.

### media fit and crop (video, image)
- `fit`: `cover` (default: fill the box, crop overflow), `contain` (letterbox, transparent bars), `fill` (stretch), `none` (natural pixel size, centered).
- `crop`: `{ "left": 0.1, "right": 0.1, "top": 0, "bottom": 0 }` — fractions of the source cut away **before** fitting. Each is animatable.

### color
`color` (animatable color). Fills the box (default whole canvas).

### gradient
`gradient`: `{ "type": "linear", "angle": 135, "stops": [{ "offset": 0, "color": "#111" }, { "offset": 1, "color": "#345" }] }`
or `{ "type": "radial", "center": [0.5, 0.5], "radius": 1, "stops": [...] }`.
CSS semantics: angle 0 = towards top, 90 = towards right, 180 (default) = towards bottom. `angle`, `center`, `radius` and stop colors are animatable. Radial `radius` is a fraction of the distance to the farthest corner.

### shape
`size` **required**. `shape`: `rect` (default; use `radius` for rounded corners) or `ellipse`. `fill`: color or gradient (default white; gradient coordinates are relative to the shape box). `stroke`: `{ "color": "#fff", "width": 4 }` (both animatable).
Tip: a bar that grows from the left = `anchor: [0, 0.5]` + `scale` keyframes from `[0, 1]` to `[1, 1]`.

## Text

| field | type | default | meaning |
|---|---|---|---|
| `text` | string | **required** | `\n` = line break |
| `fontFamily` | string or string[] | system UI font | declared `fonts` family or any installed font; fallback chain is appended |
| `fontSize` | px | `64` | |
| `fontWeight` | 1–1000, `normal`, `bold` | `600` | |
| `fontStyle` | `normal` / `italic` | `normal` | |
| `color` | animatable color or gradient | `#ffffff` | gradients span the text block |
| `align` | `left center right` | `center` | alignment of lines inside the block |
| `lineHeight` | multiple of fontSize | `1.25` | |
| `letterSpacing` | px | `0` | |
| `maxWidth` | px | none | wrap to this width (CJK wraps between characters, Latin between words; closing punctuation never starts a line) |
| `stroke` | `{ color, width }` | – | outline of `width` px outside the glyphs |
| `shadow` | `{ color, blur, offsetX, offsetY }` | color `rgba(0,0,0,0.6)`, blur 8, offsetY 4 | shadow of the whole text block |
| `background` | `{ color, padding, radius }` | padding `[0.25em, 0.5em]` | plate behind the text; `padding` = number, `[v, h]` or `[t, r, b, l]`; color may be a gradient |
| `animIn`, `animOut` | `{ type, duration?, ease?, …params }` | – | entrance / exit animation; see below |

The clip box is the text block (plus padding when there is a background); `position`/`anchor` place that box. Left-aligned lower third: `"align": "left", "anchor": [0, 0.5], "position": [160, 900]`.

Text animations (`node ave.mjs list text-animations` for all params):

| type | unit | what it does |
|---|---|---|
| `fade` | block | opacity |
| `slideUp` | block | rise by `distance` (40) while fading; as `animOut` it sinks |
| `slide` | block | move `distance` (80) in `direction` (`up down left right`) while fading |
| `pop` | block | scale from `from` (0.6) with overshoot |
| `blurIn` | block | from blurred (`radius` 20) to sharp |
| `chars` | char | 逐字: characters fade+rise one after another (`spread` 0.7, `distance` 24, `fromScale` 1) |
| `words` | word | same per word |
| `lines` | line | same per line |
| `typewriter` | char | characters appear instantly one by one; `cps` (chars/second) instead of `duration` types at a fixed speed |

`animIn` runs from clip start for its `duration` (default per type); `animOut` ends exactly at clip end. As `animOut`, staggered animations remove units last-first (typewriter deletes from the end).

## Transitions

`transitionIn` on clip **B** creates a transition from clip **A** = the clip on the same track that **ends exactly where B starts** (place clips back to back; same frame after snapping).

```json
{ "type": "wipe", "duration": 0.6, "ease": "easeInOut", "align": "center", "direction": "right", "softness": 120 }
```

- `duration` (s, required). `ease`: easing of the progress (default per type). `align`: `center` (default: the window is centered on the cut), `start` (window starts at the cut, A is extended), `end` (window ends at the cut, B starts early).
- During the window A keeps playing past its end and B starts before its start (video uses the extra source frames if the media has them, otherwise holds the first/last frame). The timeline length does not change.
- The window must fit inside both clips and must not overlap A's own incoming transition.
- For a fade from/to nothing (start or end of the film) use `fadeIn` / `fadeOut` on the clip instead.

| type | params |
|---|---|
| `crossfade` | – |
| `slide` | `direction` `left right up down` (direction of motion, default `left`), `mode` `push` (both move) `cover` (B slides over A) `reveal` (A slides away) |
| `wipe` | `direction` (where the edge travels, default `right`), `softness` px (0 = hard edge) |
| `zoom` | `mode` `in` / `out`, `amount` (scale delta, 0.3) |
| `fadeBlack` | `color` (default black), `hold` (fraction of the window that stays fully on the color) |
| `iris` | `mode` `open` / `close`, `center` `[x, y]` fractions, `softness` px |

Transitions composite whole track layers, so a transition on an overlay track (e.g. picture-in-picture) moves/fades only that track's content.

## Filters / effects

`"filters": [ { "type": "blur", "radius": 8 }, { "type": "saturation", "value": 1.3 } ]` — applied in order. Parameters are animatable.

| type | params | notes |
|---|---|---|
| `brightness` | `value` | 1 = unchanged, 0 = black |
| `contrast` | `value` | 1 = unchanged |
| `saturation` | `value` | 1 = unchanged, 0 = gray |
| `grayscale`, `sepia`, `invert` | `value` 0–1 | |
| `hueRotate` | `value` degrees | |
| `blur` | `radius` px | gaussian; the blur is clipped to the clip box for media |
| `dropShadow` | `color`, `blur`, `offsetX`, `offsetY` | follows the alpha of the content (PNG logos, rounded boxes, text) |
| `vignette` | `amount` 0–1, `size` 0–1, `color` | darkens the box edges |

## Audio

Audio clips live on audio tracks:

| field | type | default | meaning |
|---|---|---|---|
| `type` | `"audio"` | | |
| `src` | path | **required** | any audio file, or a video file (its audio is used) |
| `start` | seconds | **required** | |
| `duration` / `end` | seconds | rest of the file | |
| `in` | seconds | 0 | source in-point |
| `speed` | 0.25–4 | 1 | tempo change, pitch preserved |
| `volume` | animatable ≥ 0 | 1 | gain (0.5 ≈ −6 dB, 0.25 ≈ −12 dB); keyframe `t` is clip-local |
| `fadeIn`, `fadeOut` | seconds | 0 | linear fades |

Video clips contribute their own audio (`volume`, `muted`). The mix is 48 kHz stereo; overlapping clips add up; samples above 0 dBFS are clipped (keep the sum of gains sensible). Every clip edge gets a 3 ms de-click ramp. Ducking: put volume keyframes on the music clip (or its track) around the voice-over.

## Complete example

`examples/demo.json` is a complete 15 s project using almost every feature (gradient background with animated angle, crossfade/slide/wipe/fadeBlack/zoom, cropped rounded picture-in-picture with shadow, a growing lower-third bar, local font with stroke/shadow/gradient fill, Chinese typewriter, wrapped word-by-word caption, SVG logo, music ducked under a voice-over, sound effects, video speed change and its own audio). `examples/transitions.json` shows every transition in a row. Render them with:

```
node ave.mjs info examples/demo.json
node ave.mjs frame examples/demo.json --sheet 16 -o out/demo-sheet.png
node ave.mjs render examples/demo.json -o out/demo.mp4
```

## Validation rules checked beyond field types

- media files exist (with a did-you-mean on the file name) and are of the right kind (video has a video stream, audio has an audio stream, image is an image, font is a font file)
- `duration` xor `end`; `end > start`; a clip is at least one frame long; `in` is inside the media
- clip and track ids are unique
- keyframes are in ascending time order
- `transitionIn` has an adjacent previous clip on the same track, fits inside both clips, does not overlap the previous transition, and a clip transitions out only once
- clip types are on the right kind of track
- warnings (validation still passes): media shorter than the clip needs, `fadeIn + fadeOut` longer than the clip, clips that start after the project ends
