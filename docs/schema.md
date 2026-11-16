# Project file reference (schemaVersion 1)

The project file is the single source of truth. Rendering is a pure function of
(project file, frame number), so the same file always gives the same pictures.

- Format: JSON. `//` and `/* */` comments and trailing commas are also accepted (JSONC).
- **Unknown fields are errors** (with a "did you mean" hint). Use `notes` (any object that has it) for free-text comments.
- All times are **seconds** (numbers). Clip boundaries are snapped to whole frames (`round(t × fps)`); `ave info` prints the exact frames.
- All lengths are **canvas pixels** (the coordinate system of `canvas.width × canvas.height`, origin top-left, y down). Render scale (`--scale`, `--preview`) is applied on top and does not change the project.
- Media paths (`src`) are relative to the folder of the project file (absolute paths also work; Windows paths with spaces or Chinese characters are fine).
- Run `ave list` to see every registered transition, filter, text animation, easing and clip type **with their parameters and defaults** — that list is generated from the code and is always current.

Contents: [minimal example](#minimal-annotated-example) · [project](#project) · [tracks](#tracks) · [common clip fields](#common-fields-of-visual-clips) · [animatable values & keyframes](#animatable-values-and-keyframes) · [**groups (scenes) & sequences**](#groups-scenes-and-sequences) · [**styles & constants**](#styles-and-constants) · [clip types](#clip-types) · [text](#text) · [**rich text**](#rich-text-runs) · [transitions](#transitions) · [filters](#filters--effects) · [audio](#audio) · [**master: loudness & limiter**](#master-audio-loudness-normalization-and-limiter) · [complete example](#complete-example) · [**worked example: the promo with scenes**](#worked-example-the-promo-rewritten-with-scenes) · [validation rules](#validation-rules-checked-beyond-field-types)

New fields at a glance (all optional; existing projects are unchanged):

```jsonc
{
  "constants": { "accent": "#5eead4", "left": 160 },                 // "$accent" anywhere = the value
  "styles": { "title": { "fontSize": 68, "fontWeight": 800, "color": "$accent" } },
  "audio": { "loudness": -14 },                                       // normalize + true-peak limiter
  "tracks": [
    { "id": "scenes", "type": "visual", "sequence": true,             // clips follow each other
      "clips": [
        { "id": "intro", "type": "group", "duration": 4,                // a scene: child times are relative
          "clips": [
            { "type": "color", "color": "#101820" },                  // start 0, lasts until the group ends
            { "type": "text", "style": "title", "start": 0.5, "end": "end-0.2",
              "text": [{ "text": "01 ", "fontFamily": "Mono", "color": "#fff" }, "工程文件是唯一真相"] },
            { "type": "audio", "src": "whoosh.wav", "start": "end-0.45" }   // 0.45 s before the scene ends
          ] },
        { "id": "next", "type": "group", "duration": 3, "transitionIn": { "type": "wipe", "duration": 0.6 },
          "clips": [ … ] }
      ] }
  ]
}
```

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
| `constants` | object | – | named values, used as `"$name"`, see [styles & constants](#styles-and-constants) |
| `styles` | object | – | named bundles of clip fields, used with `"style"` |
| `audio` | object | – | master audio: `loudness`, `truePeak`, `limiter`, see [master](#master-audio-loudness-normalization-and-limiter) |
| `motionBlur` | `true` or `{ samples, shutter }` | off | sub-frame motion blur for every moving clip, see [motion blur](#motion-blur) |
| `bpm`, `beatOffset`, `beatsPerBar` | number | –, `0`, `4` | beat grid for times like `"8b"` / `"2bar"`, see [time expressions](#time-expressions-beats-markers-references) |
| `beats` | array of seconds | – | **beat map**: the time of every beat (beat 0 = the first downbeat), for music whose tempo moves; `"8b"`, `"2bar"`, `"@x+2b"` then follow the real beats. `ave beats <song> --project <file>` writes it, see [beat map](#beat-map-music-whose-tempo-moves) |
| `markers` | `{ name: time }` | – | named times, used as `"@name"` |
| `fontMap` | `{ family: file | {src, weight, style} | [...] }` | – | a family that HTML/module code asks for by name (e.g. a Google Font) served from a local file; see [modules.md](modules.md#options-for-third-party-engines) |
| `browser.features` | `["html-in-canvas"]` | – | experimental Chrome capabilities to start headless Chrome with (HTML clips' `raster: "htmlInCanvas"`) |
| `network` | `"report"` | `"offline"` | `"allow"` | `"report"` | requests to other hosts while rendering: listed as warnings, blocked, or allowed silently |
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
| `hidden` | bool | – | skip the track (also silences its videos and the audio clips in its groups) |
| `muted` | – | bool | silence the track |
| `sequence` | bool | bool | clips without `start` begin where the previous clip ends (see [sequences](#sequences)) |
| `volume` | – | animatable ≥ 0, default 1 | track gain; keyframe `t` is **project time** |
| `label`, `notes` | string | string | free text |

Draw order: tracks in array order (first = bottom). Inside one track, clips may overlap; later clips in the `clips` array draw on top.

## Common fields of visual clips

Every visual clip (`video`, `image`, `color`, `gradient`, `shape`, `text`) accepts these (text has no `size`):

| field | type | default | meaning |
|---|---|---|---|
| `type` | string | **required** | clip type |
| `id` | string | `"<trackId>[<index>]"` (in a group: `"<groupId>[<index>]"`) | unique id, used in messages, `info`, the preview |
| `start` | seconds ≥ 0 | **required** on tracks; `0` in a group; end of the previous clip in a sequence | when the clip appears. In a group also `"end-0.5"` = 0.5 s before the group ends |
| `duration` *or* `end` | seconds | **required** on tracks (video/audio: rest of the media); in a group: until the group ends | give one of them, not both. In a group `end` may be `"end"` / `"end-0.5"` (relative to the group's end) |
| `style` | name or [names] | – | merge named [styles](#styles-and-constants) into this clip |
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
| `grade` | array | – | color grade layers (primary wheels, temperature, contrast, curves, hue curves, `.cube` LUTs, looks …; each limited by a `qualifier` and `windows` if wanted), run before `filters`; see [color.md](color.md) |
| `transitionIn` | object | – | transition from the previous clip on the same track, see [transitions](#transitions) |
| `mask` | object | – | show the clip only inside (or outside) a shape or another clip's alpha, see [masks](#masks) |
| `motionBlur` | `true` / `false` / `{ samples, shutter }` | project's | sub-frame motion blur of this clip, see [motion blur](#motion-blur) |
| `decorative` | bool | `false` | `ave layout` leaves this clip (a group: everything inside) out of the overlap, off-canvas and readability checks — ornaments, watermarks, a picture sliding in from outside. Renders the same |
| `rotateX`, `rotateY`, `perspective` | animatable degrees / px | `0`, `0`, `1000` | 3D tilt around the anchor, see [3D tilt](#3d-tilt) |
| `repeat` | object | – | make N staggered copies of this clip, see [repeat](#repeat-copies-with-stagger) |
| `label`, `notes` | string | – | free text (label is shown in the preview timeline) |

`start`, `end` and `duration` may also be [time expressions](#time-expressions-beats-markers-references)
(`"8b"`, `"@drop+1b"`, `"@intro.end+0.2"`).

Transform order: translate to `position` → rotate → scale → offset by `-anchor × size`; then the 3D
tilt (if any) turns the drawn result around the anchor point.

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

### Beat pulses

Instead of keyframes, any animatable field (also an effect's parameter) may be a **pulse**: keyframes made
from the beat grid when the project is read — `base`, then `peak` on every beat, falling back to `base`.

```jsonc
"scale":   { "pulse": { "on": "downbeats", "from": "@chorus", "to": "@chorusEnd", "base": 1, "peak": 1.03, "decay": 0.35 } }
"opacity": { "pulse": { "on": ["@drop", "@drop+4bar"], "base": 0, "peak": 0.8, "decay": 0.5 } }        // two flashes
"filters": [{ "type": "chromaticAberration", "amount": { "pulse": { "on": "beats", "base": 0, "peak": 8, "decay": 0.25 } } }]
```

| field | default | meaning |
|---|---|---|
| `on` | **required** | `"beats"`, `"downbeats"` / `"bars"` (bar lines), `"halfbeats"`, or a list of times (seconds or [time expressions](#time-expressions-beats-markers-references)) |
| `from`, `to` | the clip's start / end | the stretch of the song with hits (time expressions: `"@chorus"`, `"16bar"`); `to` itself is left out |
| `base`, `peak` | **required** | the value between hits and on a hit (numbers, `[x, y]`, colors — what the field takes) |
| `decay` | `0.25` | seconds back to `base` (cut short when the next hit comes sooner) |
| `attack` | `0` | seconds of rise before the hit (`0`: the value jumps on the hit's frame) |
| `ease` | `"easeOutCubic"` | easing of the fall |
| `every` | `1` | every Nth hit only (`2`: every other beat) |
| `shift` | `0` | beats added to the hits: `"on": "downbeats", "shift": 2` = beat 3 of every bar |

The hits follow the [beat map](#beat-map-music-whose-tempo-moves) when there is one, else `bpm`/`beatOffset`;
`ave info` shows the keyframes' clip and `--json` the keys. Mind the flashes: [`ave check`](cli.md#check--determinism-self-check)
fails a film with more than three flashes a second over a quarter of the screen.

## Groups (scenes) and sequences

A `group` is a clip that contains clips. Use one per scene: moving, stretching, fading or
transitioning a scene is then **one number**.

```jsonc
{ "id": "scene2", "type": "group", "start": 4, "duration": 5.5,          // the only absolute times
  "fadeIn": 0.3, "transitionIn": { "type": "wipe", "duration": 0.7 },     // whole-scene transition
  "clips": [                                                              // drawn in array order (later = on top)
    { "type": "gradient", "gradient": { … } },                            // start 0, until the group ends
    { "id": "card", "type": "shape", "start": 0.3, "end": "end-0.2", … },  // 0.3 s after the scene starts, 0.2 s before it ends
    { "id": "head", "type": "text", "start": 0.4, "end": "end-0.2", … },
    { "type": "audio", "src": "whoosh.wav", "start": "end-0.45" }          // sound effects travel with their scene
  ] }
```

| field | default | meaning |
|---|---|---|
| `clips` | **required** | child clips: any visual clip type, nested groups, and `audio` clips |
| `start` | **required** on a track (0 inside another group) | |
| `duration` / `end` | the latest explicit end among the children | group length; children are cut at the group end |
| `sequence` | `false` | children without `start` follow one another (see below) |
| `size` | the canvas | the group box: children use its coordinates. With the default, children use canvas coordinates and the group sits exactly on the canvas |
| `position`, `anchor`, `scale`, `rotation`, `opacity`, `fadeIn`, `fadeOut`, `flipX/Y`, `filters`, `blend`, `transitionIn`, `mask`, `rotateX/Y` | as for clips | apply to the whole group. With opacity < 1, fades, filters, a blend mode, a mask or a tilt the group is drawn as **one layer** (overlapping children do not show through each other while it fades; a glow or blur acts on the whole scene) |
| `clip` | `false` | `true` = cut the children to the group box (e.g. a ticker that scrolls inside a card) |
| `radius` | `0` | rounds the cut of `clip: true` |

Children without `position` are centred in the group box, and clips without `size` (color, gradient,
media) fill the group box — so a card is `{ "type": "group", "size": [480, 300], "clip": true,
"radius": 24, "clips": [{ "type": "color", "color": "#1e293b" }, { "type": "text", "text": "…" }] }`.
Moving the group (`position`/`scale`/`rotation` keyframes) is a camera move over the whole scene.

Children's times:
- `start` is relative to the group start, default `0`; `"start": "end-0.45"` = 0.45 s before the group ends (useful for a whoosh that leads into the next scene).
- `end` may be seconds (relative to the group start), `"end"` or `"end-0.2"` (relative to the group end). A clip with neither `duration` nor `end` lasts until the group ends. So a scene whose children use `"end": "end-0.2"` can be lengthened by changing only the group's `duration`.
- A group without `duration`/`end` is as long as its latest explicit child end.
- A `video` / `audio` child without `duration` or `end` plays its media to the end: `(media length − in) / speed`
  seconds (a 10 s file from `in` 1 at `speed` 0.5: 18 s) — and a group without its own length is then that long.
  A child that fills the group (`"end": "end"`) or has a `duration` needs `in + length × speed` seconds of media
  instead; there is no automatic fit, so work it out from `ave probe` (`ave info` shows the result; `validate` warns
  when the media is short and its last frame would be held).
- Keyframe times inside children are clip-local as always.
- Children are evaluated at the group's time: while a group takes part in a transition (before its start / after its end) its content holds its first / last frame.
- Audio clips inside a group play at their place in the group (they are not cut at the group end and are not affected by the group's opacity). A hidden track also silences them.
- Transitions between children work like on a track: a child's `transitionIn` blends from the sibling ending where it starts.

**Time of the content.** Two group fields change *which moment* of the children is shown; the group's own
transform, opacity and filters (a camera move around it) keep running in real time:

| field | meaning |
|---|---|
| `timeRemap` | animatable seconds from the group start: the content time shown at each moment. A constant = a **freeze**; falling keys = a **rewind**; a slower slope = slow motion. `[{"t":0,"v":0},{"t":1.2,"v":1.2},{"t":2.4,"v":1.2}]` plays 1.2 s, then holds that frame. Past the group's own length the last frame holds |
| `drawRate` | drawings per second: the content changes only this many times a second (`12` = "on twos", the cadence of hand-drawn animation; `8` = on threes). Put drawn things (a character, birds, a sign) in such a group and keep the camera group around it smooth |

Both are pure functions of the frame (a freeze is the content's frame at that time, not a captured picture).

Ids must be unique across the whole project. Issues name the enclosing groups: `[clip "title" (text) in group "scene2" on track "content"]`.

### Sequences

`"sequence": true` on a track or a group places clips back to back: a clip without `start` begins
where the previous clip ends. Put scene groups on a sequence track and connect them with
`transitionIn`: stretching one scene moves every later scene, transition and sound effect with it.
In a sequence every clip except the last needs a length (`duration`, `end` in seconds, media length, or
a group's own length); a clip may still set an explicit `start` to pin itself.

## Styles and constants

```jsonc
"constants": { "accent": "#5eead4", "left": 160, "headY": 190 },
"styles": {
  "item":    { "end": "end-0.2" },
  "heading": { "style": "item", "fontSize": 68, "fontWeight": 800, "align": "left", "anchor": [0, 0.5],
               "position": ["$left", "$headY"], "animIn": { "type": "slide", "direction": "right" } },
  "num":     { "fontFamily": "Mono", "fontSize": 56, "color": "$accent" }
}
…
{ "type": "text", "style": "heading", "text": "先看，再改", "position": ["$left", 150] }   // own fields win
{ "type": "text", "style": ["heading", "big"], … }                                    // later styles win
```

- **Styles** are named sets of clip fields (any fields, even `type`/`src`, e.g. a `"whoosh"` style that is a complete audio clip). A clip or a [text run](#rich-text-runs) uses them with `"style": "name"` or `"style": ["a", "b"]`. Merging is **shallow**: a field the clip sets replaces the style's field of the same name entirely (an `animIn` object is not merged key by key). A style can extend others with its own `"style"`.
- **Constants** are named JSON values. A string that is exactly `"$name"` is replaced by the value — in numbers, colors, arrays, inside styles, anywhere except `notes`. `"$$x"` is a literal `"$x"`. (`"$ ave frame …"` is not a reference: only `$` + an identifier.)
- Styles and constants are expanded **before** validation. An invalid value is reported **where you wrote it**, with the clip that uses it as context:
  ```
  error: styles.heading.fontSize: must be > 0, got -5 (used at tracks[0].clips[1].clips[2].fontSize)  [clip "s2-head" (text) in group "scene2" on track "scenes"]
  error: constants.accent: invalid color "blurple"; … (via styles.num.color; used at tracks[0].clips[1].clips[2].text[0].color)  [clip "s2-head" …]
  ```
  Unknown style/constant names are errors with a did-you-mean; unused styles/constants are warnings.

## Clip types

### video
`src` (required), `in` (source in-point s, default 0), `speed` (0 < speed ≤ 16, default 1), `fit`, `crop`, `volume` (animatable, default 1), `muted` (default false).
- Source time shown at clip time `t` = `in + t × speed`. Frames are taken **exactly**: the frame displayed at that source time (last frame with pts ≤ time), extracted with ffmpeg.
- If the clip is longer than the remaining media, the last frame is held (a warning tells you by how much).
- `duration` may be omitted: the clip then lasts until the end of the media `(mediaDuration − in) / speed`.
- The video's own audio is mixed unless `muted` (speed changes keep the pitch).
- `"frameBlend": true` (slow motion, `speed` < 1): instead of showing each source frame several times (a
  stutter), every output frame blends the two source frames around its source time in proportion —
  smoother, a little soft. Off by default; frames that fall on a source frame are unchanged.

### image
`src` (png, jpg, webp, gif (first frame), bmp, avif, svg), `fit`, `crop`.

### media fit and crop (video, image)
- `fit`: `cover` (default: fill the box, crop overflow), `contain` (letterbox, transparent bars), `fill` (stretch), `none` (natural pixel size, centered).
- `crop`: the window of the source, cut **before** fitting; three ways to write it (one at a time), every part animatable:
  - `{ "left": 0.1, "right": 0.1, "top": 0, "bottom": 0 }` — fractions of the source cut away;
  - `{ "rect": [x, y, width, height] }` — a rectangle in **source pixels** (read them off `ave frame <media> --time t --grid`);
  - `{ "aspect": "box", "center": [0.3, 0.5], "zoom": 1 }` — the largest window of that aspect inside the source
    (`"box"` = the clip box's, the default; `"9:16"` or a number), its center as fractions of the source (kept
    inside; keyframe it for a pan), `zoom` ≥ 1 makes it smaller. A landscape shot full-frame in a 1080×1920
    canvas: `"crop": { "center": [{ "t": 0, "v": [0.35, 0.5] }, { "t": "end", "v": [0.6, 0.5] }] }` — no fractions
    to compute.

  `validate` warns when the window's aspect differs from the box so that `fit` changes it again —
  `cover` cutting more than 10 % of it a second time, or `fill` stretching it — naming both sizes; a
  `rect` past the source and a crop that leaves nothing are warnings, two ways mixed an error. A crop
  pan or zoom counts as movement for [motion blur](#motion-blur).
- `colorSpace` (video, image, comp): the input color space, e.g. `"slog3-sgamut3cine"`; default `"rec709"` (as it is). See [color.md](color.md#color-spaces-and-the-working-space).

### color
`color` (animatable color). Fills the box (default whole canvas).

### gradient
`gradient`: `{ "type": "linear", "angle": 135, "stops": [{ "offset": 0, "color": "#111" }, { "offset": 1, "color": "#345" }] }`
or `{ "type": "radial", "center": [0.5, 0.5], "radius": 1, "stops": [...] }`.
CSS semantics: angle 0 = towards top, 90 = towards right, 180 (default) = towards bottom. `angle`, `center`, `radius` and stop colors are animatable. Radial `radius` is a fraction of the distance to the farthest corner.

### shape
`size` **required**. `shape`: `rect` (default; use `radius` for rounded corners) or `ellipse`. `fill`: color or gradient (default white; gradient coordinates are relative to the shape box). `stroke`: `{ "color": "#fff", "width": 4 }` (both animatable).
Tip: a bar that grows from the left = `anchor: [0, 0.5]` + `scale` keyframes from `[0, 1]` to `[1, 1]`.

### path
A vector line or shape in canvas coordinates (the box is the canvas; inside a sized group, the group's
coordinates). Give exactly one of:
- `points`: `[[x, y], …]` (≥ 2, animatable as a whole), with `smooth: true` for a curve through the points
  and `closed: true` to close it;
- `d`: SVG path data (`"M 100 400 C 300 100, 500 700, 700 400"`).

| field | default | meaning |
|---|---|---|
| `stroke` | – | `{ color, width (4), cap butt/round/square, join miter/round/bevel, miterLimit, dash [on, off, …], dashOffset }`; color/width/dashOffset animatable |
| `fill` | – | color or gradient |
| `trimStart`, `trimEnd` | `0`, `1` | animatable fractions of the length: the stroke is drawn between them (`trimEnd` 0 → 1 = draw on) |
| `arrow` | – | `{ start, end, size (4 × width), shape filled/open }`: heads at the drawn ends, they follow the trim |

```json
{ "type": "path", "points": [[200, 500], [500, 300], [800, 450]], "smooth": true, "start": 0, "duration": 3,
  "stroke": { "color": "#5eead4", "width": 6, "cap": "round" }, "arrow": { "end": true },
  "trimEnd": [{ "t": 0, "v": 0 }, { "t": 1.2, "v": 1, "ease": "easeInOutCubic" }] }
```

### comp (nested project)
`src` = another project file. It is rendered with its own canvas size, frame rate and timeline and placed
like a video: `fit`, `crop`, `in` (seconds of the nested timeline), `speed`; `duration` defaults to the rest
of the nested project. Its audio is mixed (at `speed` 1; `volume`, `muted`). Nested comps may contain comps;
a file that (indirectly) contains itself is an error naming the cycle. Paths inside the nested project are
relative to its own file.

```json
{ "type": "comp", "src": "screen.json", "start": 1, "size": [640, 360], "position": [960, 540], "radius": 16 }
```

`hideTracks`: ids of the nested project's tracks to leave out (visual tracks hidden, audio tracks muted) —
a vertical edit embeds the film without its lyrics track and sets the lyrics again for the tall frame:
`{ "type": "comp", "src": "film.json", "hideTracks": ["lyrics", "titles"], "muted": true, … }`. An id the
nested project does not have is an error (with its track ids).

### module (code)
`src` = an ES module (`.js`/`.mjs`/`.ts`) in the project folder that draws each frame on its own 2D or
WebGL canvas; `params` (any JSON, keyframe arrays are animated), `pixelRatio`, `canvas2d: "cpu"`,
`sequential: true`, `gpu: false` (2D canvases only: no GPU needed). See [modules.md](modules.md) for the contract.

### particles

Deterministic particles in the box (default: the canvas), drawn on the CPU: `kind` = `embers` (rising sparks),
`fireflies`, `snow`, `rain`, `dust` (motes in light), `petals` (tumbling), `bokeh` (soft discs), `sparkles`
(four-point glints), `stars` (a twinkling field), `speedLines` (manga 流線), `focusLines` (集中線 toward
`center`), `rays` (light shafts from `center`).

| field | default | meaning |
|---|---|---|
| `count`, `seed` | per kind, `1` | how many; another arrangement |
| `color`, `color2` | per kind | each particle somewhere between the two (`color` animatable) |
| `particleSize` | per kind | px for dots, a factor for the others (animatable) |
| `speed` | `1` | (animatable) |
| `angle` | per kind | rain: degrees from vertical; speed lines: direction of travel (180 = to the left); rays: a turn |
| `wind` | `0` | sideways drift, px per second (animatable) |
| `depth` | `0.6` | 0 = all alike; 1 = near particles bigger, brighter and faster than far ones |
| `center`, `inner` | `[0.5, 0.5]`, `0.35` | focus lines / rays: the point (fractions of the box); focus lines: the empty middle |
| `drawRate` | `0` (focus lines `12`) | move N times a second (12 = on twos); 0 = every frame |

Where every particle is follows from (clip time, its index, `seed`) alone — no simulation: any frame renders
the same in any order. Particles are atmosphere: `ave layout` leaves them out (`"decorative": false` brings them back).

### lyricMotion (animated lyrics)
Timed lyric lines — `lyrics` (`"[mm:ss.xx]line"` per line) or `lyricsFile` — animated by the user's local
copy of the JIZURA engine (not part of ave) as a transparent text layer (`"mode": "layer"`, default) or the
full picture (`"full"`); `look` = the engine's style (`ave list lyric-looks`), `seed`, `offset`, `typeset`,
`unify`, `lang`, `fx`, `sets` (the engine's part sets: all on unless switched off; old name `parts`), `lastLineEnd`, … Box = the canvas unless `size` is given. See [lyric-motion.md](lyric-motion.md).
`lines` pins the engine's parts on chosen lyric lines (found by their `text`, `nth` for a repeated one): `layout`,
`enter`, `hold`, `exit`, `decor` (0–3), `treatment`, `background`, `camera`, `effect`, `transitionOut`, a line's own
`seed`, per shot in `shots`; the rest stays random ([Parts of a line](lyric-motion.md#parts-of-a-line); `ave list
lyric-parts`, `ave lyric show`). `deny` / `allow` / `moods` / `schemes` narrow what the engine picks at random (what they name that it can never draw is said: `random picks:`)
([Choosing what the engine picks](lyric-motion.md#choosing-what-the-engine-picks)); `range` (`"clip"`, a time span, a
span of lines) the lines a clip shows ([Several lyric clips in a row](lyric-motion.md#several-lyric-clips-in-a-row)).

```json
{ "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 17.5, "lyricsFile": "lyrics/song.lrc", "look": "noir", "seed": 7,
  "lines": [{ "text": "夜明けの色を覚えてる", "enter": "slideL", "layout": "vcols" }] }
```

### html (HTML/CSS/SVG + script)
`src` = an `.html` file (or `html` inline, with optional `css` / `js`), animated to the clip time by a
`driver` (`"auto"`: GSAP when the document uses it, else CSS/Web Animations; `"gsap"`, `"css"`,
`"custom"`), `vars` = values for the variables the document declares (numbers may be keyframed),
`raster` (`"auto"`, `"foreignObject"`, `"htmlInCanvas"`), `allowRemote`, `seed`, `pixelRatio`,
`sequential`. Box = the canvas unless `size` is given. See [html-clips.md](html-clips.md).

```json
{ "id": "title", "type": "html", "src": "html/title.html", "start": 0, "duration": 4,
  "vars": { "title": "光影之间 Between Light", "accent": "#ffb86b" } }
```

## Text

| field | type | default | meaning |
|---|---|---|---|
| `text` | string or runs | **required** (unless `counter`) | `\n` = line break |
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
| `counter` | `{ from, to, duration (1), delay (0), ease (easeOutCubic), decimals (0), prefix, suffix, separator }` | – | a number counting from → to; replaces `text` (`"separator": ","` → `1,280,000`) |
| `highlight` | `{ color, progress, padding [v, h], radius }` | – | a colour band behind the text that sweeps in with `progress` 0→1 (animatable; line after line) |
| `underline`, `strike` | `{ color, width, offset, progress }` | – | a line under / through the text that grows with `progress` 0→1 (animatable) |

The clip box is the text block (plus padding when there is a background); `position`/`anchor` place that box. Left-aligned lower third: `"align": "left", "anchor": [0, 0.5], "position": [160, 900]`.

Text animations (`ave list text-animations` for all params):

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
| `scramble` | char | decode effect: characters cycle through random glyphs (`charset`, `rate` changes/s, `seed`) and settle one after another (`spread`); `reveal: true` hides not-yet-started characters |
| `custom` | `unit` char/word/line | your own entrance: `from` `{ opacity, dx, dy, scale, rotate, blur }` → the normal state, `order` `forward reverse center edges random`, `spread`, `seed` |

```json
"animIn": { "type": "custom", "duration": 1.2, "order": "center", "from": { "opacity": 0, "dy": -40, "scale": 1.8, "rotate": -25 } }
"counter": { "from": 0, "to": 99.9, "decimals": 1, "suffix": "%", "duration": 2 }
"highlight": { "color": "#fde047", "progress": [{ "t": 0.3, "v": 0 }, { "t": 1.1, "v": 1 }] }
```

`animIn` runs from clip start for its `duration` (default per type); `animOut` ends exactly at clip end. As `animOut`, staggered animations remove units last-first (typewriter deletes from the end).

### Rich text (runs)

`text` may be an array of **runs** instead of a string. A run is a string (it uses the clip's style)
or an object whose unset fields inherit the clip's:

```jsonc
"text": [{ "text": "01 ", "fontFamily": "Mono", "color": "#5eead4", "fontWeight": 700 }, "工程文件是唯一真相"]
"text": [{ "text": "\"type\"", "style": "key" }, ": ", { "text": "\"text\"", "style": "str" }, ",\n…"]   // syntax colouring
```

| run field | meaning |
|---|---|
| `text` | **required**; may contain `\n` |
| `color` | animatable color (gradients only at clip level) |
| `fontFamily`, `fontSize`, `fontWeight`, `fontStyle` | as for the clip |
| `style` | named [styles](#styles-and-constants) (only these run fields may come from it) |

- Runs share a baseline per line; a line is as tall as its largest run (`lineHeight` × its font size).
- Wrapping (`maxWidth`), alignment, background plate, stroke, shadow and **all text animations** work
  across runs: `chars`/`typewriter` count characters over the whole text, `words`/`lines` likewise.
- `letterSpacing` is per clip. The clip's `color` (incl. gradients) applies to runs without a color.
- Plain string `text` uses exactly the same code path as before (pixel-identical).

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

`"filters": [ { "type": "blur", "radius": 8 }, { "type": "saturation", "value": 1.3 } ]` — applied in order. Parameters are animatable. Any entry can carry `"enabled": false`: kept in the file, not applied.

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
| `glow` | `radius` (18), `intensity` 0–4 (1), `color` (tint) | bloom: a blurred copy added on top |
| `grain` | `amount` 0–1 (0.15), `size` px (1), `seed`, `mono` (true) | film grain, the same for the same frame number and seed |
| `rgbSplit` | `amount` px (6), `angle` | chromatic aberration (red one way, blue the other) |
| `shake` | `amount` px (8), `rotation` deg (0), `frequency` /s (12), `seed` | deterministic camera shake (moves the clip; on a group: the whole scene) |
| `pixelate` | `size` px (12) | mosaic; animate down to 1 to resolve |
| `directionalBlur` | `angle`, `distance` px (24), `samples` (12) | linear motion blur (a static smear; for real movement see [motion blur](#motion-blur)) |
| `zoomBlur` | `amount` 0–1 (0.15), `center` `[x, y]` fractions, `samples` | radial blur |
| `motionTrail` | `count` (5), `interval` s (0.04), `decay` (0.55) | fading copies of the clip at earlier moments follow it (clips and groups; a pure function of time) |

`glow`, `grain`, `rgbSplit`, `pixelate`, `directionalBlur`, `zoomBlur` work on the clip's pixels after
it is drawn (on a group: on the whole scene). Everything is deterministic: the same frame renders the
same pixels in the preview and the export.

### GPU transitions and effects

Besides the canvas-2D ones above there are **shader** transitions (`noiseDissolve`, `blurDissolve`,
`softWipe`, `circleReveal`, `radialWipe`, `push`, `crossZoom`, `spinZoom`, `glitchCut`, `lightLeak`,
`filmBurn`, `pageCurl`, `ripple`, `whipPan`, `glowFlash`, …) and effects (`colorGrade`, `look`, `bloom`,
`tiltShift`, `filmGrain`, `lensVignette`, `chromaticAberration`, `crt`, `halftone`, `heatHaze`, …), used
with the same fields. Every one, with its parameters (types, ranges, defaults), is listed in
[fx-library.md](fx-library.md); how they run, their color/alpha conventions and your own GLSL files
(`"type": "shader", "src": "fx/x.glsl"`) are in [shaders.md](shaders.md). A GPU transition's parameter
keyframes are in **transition-local** time (`t` from the start of the window, `"end"` = its end).

## Adjustment layers

```json
{ "id": "grade", "type": "adjustment", "start": 0, "duration": 30, "opacity": 0.8,
  "filters": [ { "type": "look", "look": "tealOrange" }, { "type": "filmGrain", "amount": 0.2 } ] }
```

An `adjustment` clip has no picture of its own: its `filters` (GPU or 2D) act on everything drawn
**below it** while it lasts — lower tracks and earlier clips of its own track; inside a group, the
group's own content (that group then becomes one layer). Fields: `start`/`duration`/`end`, `filters`
and/or `grade` (one of them is required; the [grade](color.md) runs first), `opacity` (animatable),
`fadeIn`, `fadeOut`, `blend`, `mask` (only inside the mask). The
processed picture is put over the original with the layer's opacity. For a whole-film grade put one on
the top track for the whole duration.

## Masks

`mask` shows a clip (or a whole group) only inside a shape or another clip's alpha. Coordinates are
canvas coordinates (inside a sized group, the group's), independent of the clip's own transform, so a
title can rise from behind a fixed line.

| type | fields |
|---|---|
| `rect` | `rect` `[x, y, w, h]` (animatable), `radius` |
| `ellipse` | `center` `[x, y]`, `radius` (number or `[rx, ry]`), animatable |
| `path` | `points` (`smooth`) or `d`, closed |
| `clip` | `clip`: an inline clip of any visual type (text, shape, a group of bars …); its alpha is the mask. Its times are relative to the masked clip (default: the whole clip), keyframes are its own |

Common: `invert: true` (show outside), `feather` px (animatable soft edge).

```jsonc
"mask": { "type": "rect", "rect": [0, 0, 1280, 148] }                                     // rise from behind a line
"mask": { "type": "ellipse", "center": [960, 200], "radius": [{ "t": 0, "v": 0 }, { "t": 1.2, "v": 260 }], "feather": 6 }
"mask": { "type": "clip", "clip": { "type": "text", "text": "VIDEO", "fontSize": 190, "fontWeight": 900 } }  // video inside text
```

## Motion blur

`"motionBlur": true` (or `{ "samples": 8, "shutter": 0.5 }`) on the project or on one clip. A moving
clip is drawn at `samples` instants spread over `shutter` × one frame (0.5 = 180° shutter) and averaged.
Clips that do not move during the frame are drawn once, so the cost is only paid while something moves
(roughly `samples` × the clip's draw cost). `"motionBlur": false` on a clip turns it off there.
Moving = its position, scale, rotation, 3D tilt or opacity changes, a text animation runs, or the `crop`
window of a video/image pans or zooms (the picture slides inside a still box). The setting of a
group applies to the group's own movement; a clip inside that moves (or pans its crop) needs its own
`"motionBlur"` or the project's.

## 3D tilt

`rotateX` (> 0 tips the top edge away), `rotateY` (> 0 turns the right edge away) and `perspective`
(camera distance in canvas pixels, default 1000; smaller = stronger) turn the drawn clip — or a whole
group, as one layer — in 3D around its anchor point, seen through a pinhole camera placed in front of
the anchor. Past 90° the back side (mirrored) shows; to flip a card, end the front at 90° and start the
back (often a group) at −90°.

```json
{ "type": "image", "src": "photo.jpg", "size": [340, 230], "position": [230, 240], "perspective": 800,
  "rotateY": [{ "t": 0, "v": -40 }, { "t": 2, "v": 40, "ease": "easeInOutSine" }] }
```

It is a projective warp of the clip's pixels (bilinear, edges supersampled), done on the CPU so preview
and export match: a few ms for a card, ~30–60 ms per frame for a frame-sized layer. Limits: it is not a
3D scene — no depth sorting between clips, no lighting; parts of a clip outside the canvas before the
tilt are not brought in by it; `ave layout` boxes ignore the tilt. For real 3D use a
[module clip](modules.md) (WebGL).

## Time expressions: beats, markers, references

`start`, `end` and `duration` accept expressions; `ave info` prints the resulting seconds and frames
next to what you wrote.

```jsonc
"bpm": 120, "beatOffset": 0.25, "beatsPerBar": 4,          // beat 0 at 0.25 s
"markers": { "drop": "8b", "outro": 6.25 },
…
{ "start": "8b", "duration": "2b" }                          // beat 8 (= 4.25 s), 2 beats long
{ "start": "1bar+1b" }                                       // bar 1, beat 1
{ "start": "@drop", "end": "@outro" }                        // markers
{ "start": "@drop+1b+3f" }                                   // drop + 1 beat + 3 frames
{ "start": "@title.end+0.2" }                                // 0.2 s after clip "title" ends
```

| term | as the first term of `start`/`end` | as a later term, or in `duration` |
|---|---|---|
| `8b`, `2bar` | beat / bar position on the grid (includes `beatOffset`) | a length of beats / bars |
| `@name` | marker time | – |
| `@clip.start`, `@clip.end` | where that clip starts / ends (it must appear earlier in the file) | – |
| `1.5`, `1.5s`, `45f` | seconds / frames | seconds / frames |
| a final `~b`, `~bar`, `~8`, `~16` | snapped to the nearest beat / bar line / half beat / quarter beat | – |

Terms are joined with `+` / `-`. Inside a group, positions are still project time (converted to the
group's time). Errors name the expression: `unknown marker "@drp" in "@drp+1b"; markers: @drop, @outro`.

**Snapping**: `"start": "14.95~b"` is the beat nearest to 14.95 s, `"@l12~bar"` the bar line nearest to marker
`l12` (a lyric line: `ave lrc markers` writes them). Cut on the music without computing beats by hand.

### Beat map: music whose tempo moves

A fixed `bpm` drifts away from music whose tempo moves (a live band, an AI-generated song, a ritardando):
1 % off is a whole beat after 100 beats. `"beats"` lists the time of every beat instead (beat 0 = the first
downbeat; `ave beats <song> --project <project.json>` writes it with `bpm`, `beatOffset` and markers for
sections, drops and stops). Then:

- `"8b"` is the time of beat 8 (fractions in between), `"2bar"` of beat 2 × `beatsPerBar`; before the first
  and after the last beat the tempo of the first / last four beats continues;
- a beat length counts along the map from where it starts: `"@drop+2b"` is the second beat after the drop,
  and `"duration": "2b"` on a clip lasts until the second beat after its start;
- snapping (`~b`), [beat pulses](#beat-pulses) and markers use it too; `bpm` / `beatOffset` then only serve
  what needs a fixed grid (lyric motion `beatSync`). `ave info` prints the tempo at the start and end.

## Repeat: copies with stagger

`repeat` on a clip expands it into `count` copies before validation:

```json
{ "id": "thumb-{n}", "type": "image", "src": "photo.jpg", "start": 0.2, "duration": 3, "size": [260, 150], "position": [250, 175],
  "repeat": { "count": 12, "stagger": 0.08, "grid": { "columns": 4, "spacing": [260, 185] },
              "vars": { "rotation": [-2, 1.5, -1], "crop": [{ "left": 0 }, { "left": 0.2 }] } } }
```

| field | meaning |
|---|---|
| `count` | 1–1000 copies |
| `stagger` | seconds added to `start` per copy |
| `offset` | `[dx, dy]` added to `position` per copy (also to every position keyframe) |
| `grid` | `{ columns, spacing: [dx, dy] }`: copies fill rows of `columns` |
| `vars` | field → array of values, copy *i* gets value *i* mod length |

In any string of the template, `{n}` is the 1-based copy number, `{i}` the 0-based index and `{n:2}`
pads to 2 digits (`"#{n:2}"` → `#01`). An `id` without `{n}`/`{i}` gets `-1`, `-2`, … appended. Errors in
a copy are reported at the template.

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

Video clips contribute their own audio (`volume`, `muted`). Audio clips may also sit inside a [group](#groups-scenes-and-sequences) on a visual track (they then move with the scene). The mix is 48 kHz stereo; overlapping clips add up; then the [master stage](#master-audio-loudness-normalization-and-limiter) applies. Every clip edge gets a 3 ms de-click ramp. Ducking: put volume keyframes on the music clip (or its track) around the voice-over.

### Mixing: pan, EQ, compressor, ducking, crossfades

Every track is a mixer channel — audio tracks for their clips, visual tracks for the sound of their
videos. The editor's mixer (`ave preview`) writes these fields; `render` and `ave audio` use them.

| where | field | meaning |
|---|---|---|
| audio / video clip | `pan` | animatable balance −1 (left) … 0 … 1 (right); the other side is faded out, nothing is boosted |
| audio / video clip | `eq` | EQ bands for this clip (see below) |
| audio clip | `crossfade` | seconds: equal-power crossfade from the clip that **ends where this one starts** on the same track, centered on the cut (each clip plays on/starts early by half; there must be source audio for it, otherwise that half is silent) |
| track | `volume` | animatable gain (keyframe `t` = project time); now also on visual tracks (their videos' sound) |
| visual track | `muted` | silence the videos' sound, keep the picture (`hidden` hides both) |
| track | `pan` | animatable balance of the whole track (project time) |
| track | `eq` | EQ bands on the track |
| track | `compressor` | `{ threshold (-18 dB), ratio (3), attack (10 ms), release (150 ms), knee (6 dB), makeup (0 dB), bypass }` — stereo-linked peak compressor |
| track | `duck` | `{ under: "voice" (or ["voice", "sfx"]), amount (-12 dB), threshold (-40 dBFS), attack (0.08 s), release (0.5 s), bypass }` — this track goes down by `amount` while the `under` track(s) have sound above `threshold` |

EQ bands (applied in order): `{ "type": "highpass" | "lowpass", "freq": 80, "q"?: 0.71 }`,
`{ "type": "lowshelf" | "highshelf", "freq": 200, "gain": -3 }`, `{ "type": "peak", "freq": 2500,
"gain": 2, "q": 1 }`; any band may have `"bypass": true`.

Order in a track: clip volume/fades/pan/EQ → track EQ → compressor → track volume/pan → ducking (keyed
by the other track's signal after its own chain) → master stage. Projects without any of these fields
mix exactly as before (bit-identical).

```jsonc
{ "id": "music", "type": "audio", "eq": [{ "type": "highpass", "freq": 120 }], "duck": { "under": "voice", "amount": -12 },
  "clips": [
    { "id": "a", "type": "audio", "src": "music.mp3", "start": 0, "duration": 12 },
    { "id": "b", "type": "audio", "src": "music.mp3", "in": 40, "start": 12, "duration": 10, "crossfade": 2 }
  ] }
```

`ave audio` prints each processed track's chain and how hard it worked
(`volume → duck under voice -12 dB (max -12.0 dB)`).

### Master audio: loudness normalization and limiter

```json
"audio": { "loudness": -14, "truePeak": -1 }
```

| field | default | meaning |
|---|---|---|
| `loudness` | – (no normalization) | target **integrated loudness** in LUFS (ITU-R BS.1770 / EBU R128 gating), −40…−5. `-14` suits online video (YouTube/Bilibili/streaming normalize to about −14), `-23` is EBU broadcast |
| `truePeak` | `-1` when `loudness` is set | limiter ceiling in **dBTP** (true peak, 4× oversampled) |
| `limiter` | `true` | `false` = no limiter: samples above 0 dBFS are hard-clipped |

- Without `"audio"` the master stage is a **0 dBFS sample-peak safety limiter** that only acts where the
  mix would clip; audio that never exceeds 0 dBFS is output bit-for-bit as before.
- With `loudness`, the gain is measured on the **whole program** (so `render --from/--to` and the
  preview get the same gain) and raised until the limited result meets the target (≤ 12 dB extra).
- The limiter is a look-ahead peak limiter (≈2 ms attack, 80 ms release) that never lets a peak through.
- `validate` and `render` warn when the mix is quiet (< −20 LUFS) or very loud (> −9 LUFS) without a
  target, when it goes above 0 dBFS (clips), when the target is missed or the limiter works hard
  (> 8 dB), and when the true peak exceeds 0 dBTP. `ave audio` prints the full measurement.

## Complete example

`examples/demo.json` is a complete 15 s project using almost every feature (gradient background with animated angle, crossfade/slide/wipe/fadeBlack/zoom, cropped rounded picture-in-picture with shadow, a growing lower-third bar, local font with stroke/shadow/gradient fill, Chinese typewriter, wrapped word-by-word caption, SVG logo, music ducked under a voice-over, sound effects, video speed change and its own audio). `examples/transitions.json` shows every transition in a row. Render them with:

```
ave info examples/demo.json
ave frame examples/demo.json --sheet 16 -o out/demo-sheet.png
ave render examples/demo.json -o out/demo.mp4
```

## Worked example: the promo rewritten with scenes

`examples/promo-grouped.json` is the 25.5 s promo (`promo/promo.json`, 5 tracks, 35 clips, every time
absolute) rewritten with the new features. Structure:

```jsonc
"tracks": [
  { "id": "scenes", "type": "visual", "sequence": true, "clips": [        // scenes follow each other
      { "id": "scene2", "type": "group", "duration": 5.5,                // the only time of the scene
        "transitionIn": { "type": "wipe", "duration": 0.7, … },          // whole scene wipes over scene 1
        "clips": [
          { "type": "gradient", "end": "end", … },                        // background = the scene's length
          { "id": "s2-head", "type": "text", "style": "heading", "start": 0.4,
            "text": [{ "text": "01 ", "style": "num" }, "工程文件是唯一真相"] },   // number + title: one clip
          { "id": "s2-code", "type": "text", "style": "textItem", "start": 0.8, …,
            "text": ["{\n  ", { "text": "\"type\"", "style": "k" }, ": ", { "text": "\"text\"", "style": "s" }, …] },
          { "style": "whoosh" }                                           // = audio clip at "start": "end-0.45"
        ] },
      …
  ] },
  { "id": "music", "type": "audio", "clips": [{ "id": "bgm", … "duration": 25.5 }] }
]
```

| change | `promo/promo.json` (flat) | `examples/promo-grouped.json` |
|---|---|---|
| make scene 2 half a second longer (everything after moves) | **32 numbers**: bg2 duration, 4 later backgrounds, 6 scene-2 durations, 15 later starts, 4 whoosh starts, project + music duration | **2**: `scene2.duration`, `bgm.duration` |
| move a scene's whoosh with its scene | 1 per scene, recomputed by hand | automatic (`"start": "end-0.45"` inside the scene) |
| bigger section titles | 3 `fontSize` + re-place 3 titles next to their numbers (x was hand-computed) | **1**: `styles.heading.fontSize` |
| other accent colour | 4 places | **1**: `constants.accent` |
| "01" in mono + accent next to the title | 2 clips, title x computed by hand | 1 clip with 2 runs |
| colour the JSON on the code card | impossible | runs with styles `k` / `s` / `n` |
| whole-scene transition (cards and texts move with the background) | impossible (only the background track transitions) | `transitionIn` on the scene group |

The rewrite renders the same scenes (`ave frame examples/promo-grouped.json --sheet auto -o
out/sheet.png`); differences are intended: number+title are one text, the code is coloured, scene
transitions move the whole scene, and `"audio": {"loudness": -14}` brings the mix from −24.8 to −14 LUFS.

Groups at their default (canvas-sized box, opacity 1, no filters) are drawn straight into the frame, so
wrapping existing clips in such a group changes no pixel — the acceptance test renders the demo flat and
wrapped in groups and compares SHA-256 frame hashes.

## Validation rules checked beyond field types

Every node (track, clip, group child, text run) is checked on its own, so **one run reports all
field-level errors and all semantic errors** (an end before its start, keyframes out of order, a
transition without a neighbour …) — also of the same clip. A clip with an invalid optional field is still
checked without that field; timing checks are skipped only for a clip whose timing fields are themselves
invalid or possibly misspelled (`durration`), so one typo does not cause a cascade of follow-up errors.

- media files exist (with a did-you-mean on the file name) and are of the right kind (video has a video stream, audio has an audio stream, image is an image, font is a font file)
- `start` present at track level; `duration` xor `end`; `end > start`; a clip is at least one frame long; `in` is inside the media
- relative times (`"end-0.5"`) only inside groups; a group without `duration` has a child with an explicit end; in a sequence every clip but the last has a length
- clip and track ids are unique (across groups too)
- keyframes are in ascending time order
- `transitionIn` has an adjacent previous clip in the same track/group, fits inside both clips, does not overlap the previous transition, and a clip transitions out only once
- clip types are on the right kind of track (groups on visual tracks; audio clips on audio tracks or in groups)
- styles/constants exist (did-you-mean), have no cycles; style fields are valid for the clip type that uses them
- the beat map rises; `beatOffset` that is not its first beat is a warning
- warnings (validation still passes): media shorter than the clip needs, `fadeIn + fadeOut` longer than the clip, clips that start after the project ends, visual clips running past their group's end (cut), unused styles/constants, HDR video (tone-mapped to SDR), and the [audio level checks](#master-audio-loudness-normalization-and-limiter) (`--no-audio-check` skips them)
