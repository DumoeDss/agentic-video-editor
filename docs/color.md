# Color grading

`ave` grades color the way a grading suite does, at the scale an agent can drive through the
project file and the command line: an ordered **stack of grade layers** on any clip, group or
adjustment layer, computed on the GPU in 32-bit float from the input to a dithered 8-bit output,
**scopes** that can be read as numbers, and a **color page** in the editor.

```jsonc
{ "id": "shot3", "type": "video", "src": "a7s3/C0042.MP4", "start": 0, "duration": 6,
  "colorSpace": "slog3-sgamut3cine",                 // input color space (default "rec709": as it is)
  "grade": [                                          // layers run top to bottom, before "filters"
    { "type": "primary", "name": "balance",
      "offset": [0.04, 0, -0.06, 0.3],                 // [R, G, B, master] in stops of exposure
      "gain": [1.02, 1, 0.97, 1.04],                   // display white × gain
      "lift": [0, 0, 0.01, -0.01], "gamma": [0, 0, 0, 0.03],
      "temperature": 8, "tint": -3, "contrast": 1.12, "pivot": 0.4136, "saturation": 1.05,
      "highlights": -0.3, "shadows": 0.15, "midtoneDetail": 0.2 },
    { "type": "curves", "name": "sky",
      "luma": [[0, 0], [0.6, 0.56, -0.1, -0.08, 0.1, 0.1], [1, 0.97]],   // [x, y] or with Bezier handles
      "hueSat": [[190, 1], [215, 1.3], [240, 1]],                      // hue (vectorscope °) → saturation ×
      "qualifier": { "hue": { "center": 318, "width": 40, "soft": 15 }, "lum": { "low": 0.35 } },  // only the sky's blues
      "windows": [{ "type": "gradient", "from": [960, 0], "to": [960, 560] }] },                   // only the top
    { "type": "lut", "name": "print", "src": "luts/print.cube", "opacity": 0.6 },
    { "type": "effect", "effect": "look", "look": "warmFilm", "amount": 0.3, "opacity": 0.6 }
  ] }

{ "id": "film", "type": "adjustment", "start": 0, "duration": 90,    // a whole-film grade (top track)
  "grade": [ { "type": "primary", "contrast": 1.04, "saturation": 0.95 } ] }
```

Contents: [the grade stack](#the-grade-stack) · [primary](#primary) · [curves](#curves) · [lut](#lut) · [effect layers](#effect-layers) ·
[qualifiers and windows](#qualifiers-and-windows) ·
[color spaces](#color-spaces-and-the-working-space) · [precision](#precision-float-chain-dither-8-bit-boundaries) ·
[hue angles](#hue-angles) · [scopes and agents](#scopes-ave-scope-and-ave-color-sample) · [color page](#the-color-page) ·
[presets, copy, clip strip](#presets-copy-and-the-clip-strip) ·
[ave lut](#ave-lut-info-and-export) · [performance](#performance) · [limits](#limits-and-what-comes-later)

## The grade stack

`"grade"` is an array of layers on any visual clip, on groups and on adjustment layers (an adjustment
layer may have `"grade"`, `"filters"` or both). Layers run in array order, like serial nodes.

| field (every layer) | meaning |
|---|---|
| `type` | `primary`, `curves`, `lut` or `effect` (`ave list grade` lists them with every parameter) |
| `name` | shown in the layer stack |
| `enabled` | `false` keeps the layer in the file and skips it |
| `opacity` | 0..1, animatable: how much of the layer is applied (mixed in the working space) |
| `qualifier` | act only on some colors of the layer's input: hue, saturation, luma ranges ([qualifiers and windows](#qualifiers-and-windows)) |
| `windows` | act only inside shapes in the graded object's own box: ellipse, rect, path, gradient |

Every number, wheel and color is **animatable** with keyframes in clip-local time, as everywhere else.

Where the grade acts:

- **media clips** (`video`, `image`, `comp`, `module`): in the **source** — the frame is graded before it
  is cropped, fitted, transformed, masked and filtered. A grade sticks to the picture when the clip moves
  or scales.
- **other clips** (text, shapes, …) and **groups**: on their own layer, before their `filters`.
- **adjustment layers**: on everything below, before their `filters`; `opacity`, fades and `mask` mix the
  graded picture with the original as before.

Projects without `"grade"` / `"colorSpace"` do not run any of this code (their frames are bit-identical to
before; the acceptance test compares every frame of the examples). A grade whose layers are all neutral is
skipped as well, so it changes no pixel.

## primary

All values are neutral by default. The tonal controls work in the working space (ACEScct, see below);
their numbers are calibrated on the Rec.709 output so that small pushes behave like a display-referred
grade on ordinary video.

| parameter | neutral | unit / meaning |
|---|---|---|
| `lift` | `[0,0,0,0]` | `[R, G, B, master]`: display **black** moves to this level (0.05 = black at 5 %), white stays; per channel, the master too (a neutral floor) |
| `gamma` | `[0,0,0,0]` | midtones: + brighter (0.05 ≈ +0.14 stop at mid grey), black and white stay |
| `gain` | `[1,1,1,1]` | display **white** × gain (1.05 = white at 105 %, i.e. the top 5 % clip), black stays |
| | | gamma and gain: R, G, B per channel (color); their **master works on the luminance** — every channel × the same factor, so colors keep hue and saturation |
| `offset` | `[0,0,0,0]` | everything, in **stops of exposure** (+1 = twice the light) above the ACEScct toe (display ≳ 13 %); nearer to black it shifts the floor — lifts or crushes it — like Offset in an ACEScct grade |
| `temperature` | `0` | mired shift, + warmer (Bradford adaptation from a daylight white; 20 ≈ 6500 K → 5800 K look) |
| `tint` | `0` | + magenta / − green (1 = 0.0005 Δv in CIE 1960 uv) |
| `contrast`, `pivot` | `1`, `0.4136` | slope at the pivot (ACEScct; 0.4136 = 18 % grey) of an S-curve on the luminance that keeps black and display white: strong contrast never crushes or clips by itself, and does not turn hues |
| `saturation` | `1` | around the luminance |
| `shadows`, `highlights`, `whites`, `blacks` | `0` | stops in that tonal band: the light is multiplied by 2^stops (same factor on R, G, B: hue kept), so they deepen or lift without crushing |
| `midtoneDetail` | `0` | local contrast of the midtones (+ crisper, − softer); blur radius 0.6 % of the picture height |

The color of a wheel (R, G, B differing) works on the channels of the working space (AP1); the
color page's wheels move the color without changing the luminance.

Order inside one layer: white balance (linear light) → offset → lift, gain/gamma color (per channel) →
contrast, gain/gamma master (luminance) → saturation → shadows … blacks → midtone detail. Use more layers
when another order is needed.

Why these response curves (checked on a dark 3D plate and on 100 % color bars, numbers in the delivery
notes): a log-space contrast around 18 % grey sent everything below ~12 % display to black on dark
material, and per-channel contrast/gamma turned the hue of saturated green by up to 16°; with the S-curve
on the luminance, contrast 1.4 keeps every bar's hue within 3° (clipping aside) and dark footage keeps its
shadows. The color science (working space, transforms) is unchanged by this; only how a number maps to
the operation.

## curves

```json
{ "type": "curves",
  "luma":  [[0, 0.02], [0.25, 0.18], [0.6, 0.66, -0.1, -0.08, 0.1, 0.12], [1, 0.97]],
  "red":   [[0, 0], [0.5, 0.53], [1, 1]],
  "hueHue": [[80, 0], [103, 12], [130, 0]],
  "hueSat": [[300, 1], [318, 1.4], [340, 1]],
  "hueLum": [[200, 1], [230, 0.8], [260, 1]],
  "lumSat": [[0, 0.6], [0.3, 1], [1, 1]],
  "satSat": [[0, 1], [0.7, 1], [1, 0.85]] }
```

A curves layer works on the **display picture of its input** (Rec.709, gamma 2.4: x and y are the
waveform's 0..1 scale) and goes back into the working space after it. Every curve is optional; a
missing or empty one changes nothing.

| curve | x | y | effect |
|---|---|---|---|
| `luma` | Y′ 0..1 | Y′ 0..1 | luma through the curve; the color differences (Cb, Cr) are kept |
| `red` `green` `blue` | channel 0..1 | channel 0..1 | each channel through its curve (after `luma`) |
| `hueHue` | hue ° | −180..180, 0 = none | degrees added to the hue |
| `hueSat` | hue ° | ×0..4, 1 = none | saturation × y |
| `hueLum` | hue ° | ×0..4, 1 = none | luma × y, weighted by saturation (grays stay) |
| `lumSat` | Y′ 0..1 | ×0..4, 1 = none | saturation × y |
| `satSat` | saturation 0..1 | ×0..4, 1 = none | saturation × y |

- **Points.** `[x, y]` is a smooth point: the curve is a monotone cubic through the points — between
  two points it stays between their values (no overshoot, a flat stretch stays flat). Tone curves also
  take `[x, y, inDx, inDy, outDx, outDy]`: Bezier handles as offsets from the point (handles longer than
  their segment are shortened so the curve never folds back). Outside the first / last point a tone curve
  goes on straight with its end slope (values above white or below black keep a sensible shape).
- **Hue** is the vectorscope angle ([hue angles](#hue-angles)): read a color on `ave scope` and write the
  number. Hue curves are periodic (a bump may cross 0° / 360°); put neutral points on both sides of a
  bump (`[[280, 1], [318, 1.4], [350, 1]]`), otherwise one point changes every hue.
- The curves are baked into 4096-sample tables (one 32-bit float texture per layer); the GPU and the CPU
  reference read them the same way. Keyframes interpolate point by point when both keys have the same
  number of points.

## lut

```json
{ "type": "lut", "src": "luts/print.cube" }
{ "type": "lut", "src": "luts/slog3-to-709.cube", "space": "slog3-sgamut3cine", "output": "rec709", "interpolation": "trilinear" }
```

| field | default | meaning |
|---|---|---|
| `src` | — | the `.cube` file, relative to the project file: 1D, 3D, or a 1D shaper + 3D (Resolve / Adobe format; 3D up to 128³) |
| `space` | `rec709` | the encoding the LUT expects as input: `rec709` = the display picture (what most creative LUTs are made for), `acescct` = the working space, a camera log id = that camera's code values (full range) |
| `output` | = `space` | the encoding of the LUT's output (`rec709` for a camera log → Rec.709 LUT) |
| `interpolation` | `tetrahedral` | or `trilinear` |

The table is a 32-bit float texture and the interpolation is computed in the shader: no 8-bit hardware
filtering, so a LUT does not band. `validate` reads the file and reports a broken one with its line
(`LUT "x.cube" line 12: …`); the preview reloads when the file changes. In the editor, **+ LUT** and
*Choose .cube…* copy the picked file into `luts/` next to the project.

**An exported LUT is an approximation.** A 3D LUT samples a grade on a grid and interpolates between
the samples. Where the grade is smooth it is very close; where a channel is pushed through 0 and clipped
(a color shift or a saturation boost on a saturated color), or right next to 0 where the display encoding
is steep (the shadows), the grid cannot follow the kink, and **single colors can be off by more than ten
codes**. If you need the exact grade, keep the grade layers in the project: inside ave they are
evaluated exactly; a baked LUT is for other software, or for freezing a look. `ave lut export` prints
how far its LUT is from the grade (below). Measured on 20 000 random colors against the grade itself
(codes of 255, per color its worst channel, tetrahedral):

| grade | LUT | mean | p99 | max |
|---|---|---|---|---|
| contrast, color offset / gain, luma curve, hue-vs-sat bump | 33³ | 0.28 | 4.0 | 16.8 |
| the same | 65³ | 0.09 | 1.5 | 12.7 |
| the same + saturation 1.1 | 33³ | 0.49 | 8.5 | 21.2 |
| the same + saturation 1.1 | 65³ | 0.17 | 3.7 | 15.6 |

The large single errors are all at such kinks (the CPU reference shows the true values there); a 128³
LUT brings p99 to about 1 code, but the largest errors stay above ten codes.

## effect layers

```json
{ "type": "effect", "effect": "look", "look": "tealOrange", "amount": 0.5 }
```

Any GPU effect of the effects library in the `color` category (`colorGrade`, `look`, `curves`,
`selectiveColor`, `splitTone`, `duotone`) can be a layer; its parameters are the same as in `"filters"`.
It runs on the display picture (Rec.709, gamma 2.4 — the values these effects were written for) and is
clipped to 0..1 there like in `"filters"`, so put such layers at the end of a stack.

## Qualifiers and windows

Any layer can be limited to a part of the picture. Its **key** is the product of its qualifier (by
color) and its windows (by shape); the layer's result is mixed with its input by key × opacity:

```jsonc
{ "type": "primary", "name": "warm faces", "temperature": 6, "saturation": 1.1,
  "qualifier": { "hue": { "center": 123, "width": 24, "soft": 12 },          // the skin tone line
                 "sat": { "low": 0.08, "high": 0.6, "soft": 0.05 },
                 "lum": { "low": 0.25, "soft": 0.1 }, "denoise": 1.5, "blur": 1 },
  "windows": [{ "type": "ellipse", "center": [960, 420], "radius": [260, 340], "feather": 160 }] }
```

**The qualifier reads the layer's input** — what the layers above it in the stack made of the picture,
not the source. So the order matters: a layer that selects greens after a layer that turned reds green
selects those too. `ave color sample` prints the key of every layer at a point (`key 0.43` after the
layer), the CPU reference included.

| qualifier field | meaning |
|---|---|
| `hue` | `{ "center": °, "width": °, "soft": ° }`: the band fully selected (default width 30) and a soft edge on each side (default 15). Angles are the vectorscope's ([hue angles](#hue-angles)). Pixels without color (saturation below ~0.03) are left out: their hue is noise |
| `sat` | `{ "low", "high", "soft" }`: saturation, 1 = the 100 % circle of the vectorscope (what `ave scope` prints); no `high` = no upper bound |
| `lum` | `{ "low", "high", "soft" }`: luma Y′ 0..1 |
| `denoise` | px: the colors the key reads are blurred first (Gaussian, the radius as CSS `blur()`): steadier keys on noisy footage |
| `blur` | px: blur of the key itself: softer edges, fewer specks |
| `cleanBlack`, `cleanWhite` | 0..0.9: key values up to `cleanBlack` become 0 (specks outside go), values from `1 − cleanWhite` become 1 (holes inside close) |
| `invert` | act on everything except these colors |
| `enabled` | `false` keeps the qualifier in the file and switches it off |

Ranges are soft on both sides (a C2-smooth step from 0 to 1 across `soft`), so a key never has a hard
color edge unless asked for. The order inside is: ranges → invert → blur → clean. Radii are project
pixels, whatever the size of the graded picture (a 4K source in a 1080p film: the same look).

Finding the numbers: **`ave color sample <project> --clip shot --time 4 --at x,y,w,h --suggest-qualifier`**
prints a qualifier that selects the colors of that area — for a new layer at the end of the stack, or
with `--layer n` for layer n (it reads the colors as that layer sees them). The color page's eyedropper
does the same. The suggestion is a starting point: a hue band around the circular mean of the hues
(when the area has color), a saturation floor, and a luma range.

| window | fields (all animatable) |
|---|---|
| `ellipse` | `center` `[x, y]`, `radius` (number or `[rx, ry]`), `rotation` ° |
| `rect` | `rect` `[x, y, w, h]`, `radius` (rounded corners), `rotation` ° (about its center) |
| `path` | `points` `[[x, y], …]` (3..64, a closed polygon), `smooth: true` = a curve through them |
| `gradient` | `from` `[x, y]` (fully selected) → `to` `[x, y]` (not selected from there on), a smooth ramp across |

Common: `feather` px (the soft edge's width, centred on the outline), `invert` (select the outside),
`subtract` (cut this shape out of the other windows), `enabled`. Several windows select their union,
minus the subtracting ones; with only subtracting windows, everything but them.

**The shortest forms.** Leave the shape out and a window is centred in the object's box and takes 60 % of
it (an ellipse 60 % of the box wide and high, a rect the middle 60 %, a gradient from the top edge down to
60 % of the height); a path always needs its points:

```jsonc
"windows": [{ "type": "ellipse" }]                                        // a centred oval
"windows": [{ "type": "ellipse", "invert": true, "feather": 500 }]        // a vignette: everything but the middle
"windows": [{ "type": "rect", "feather": 80 }]                            // the middle 60 %
"windows": [{ "type": "gradient" }]                                       // the top of the frame (a sky)
"windows": [{ "type": "ellipse", "center": [700, 420], "radius": 160, "feather": 120 }]   // a face
"windows": [{ "type": "path", "points": [[200, 300], [900, 260], [980, 700], [260, 760]], "smooth": true, "feather": 60 }]
```

`ave color window film.json --clip shot --layer 1 --add ellipse [--size 0.6] [--feather 120]` writes such
a window with its numbers (from the clip's box), ready to move; *+ Ellipse* / *+ Rectangle* on the color
page do the same.

**Windows live in the graded object's own box** (project px, 0..width × 0..height of the clip's box,
like a text box or a video's fitted frame) — not in canvas coordinates like `mask`. So a window follows
its clip when the clip moves, scales or turns; keyframes on the window move it within the clip (a window
that tracks a face is a window with keyframes). Windows are computed per pixel in 32-bit float from their
geometry (no raster, no blur pass): a feather of any width has no steps, and a hard edge is antialiased
over one pixel.

**The key view.** `ave frame <project> --time 4 --matte shot:1 -o key.png` writes the key of layer 1
of clip `shot`: white = the layer acts fully, black = not at all, on black wherever that clip is not. With
`--highlight` it shows what the layer selects in color and the rest gray. The color page's key view
(*Key: off / highlight / B/W*) is the same picture (the acceptance compares them pixel for pixel). For an
adjustment layer the key is computed on what is below it, so that is drawn first; everything above the
target is left out. The key takes the place of the clip's picture and is drawn the way the clip is drawn
(crop, position, opacity and fades, mask, filters), so it lines up with the frame. *Highlight* shows the
layer's input (what it selects from) in color where it acts and a flat gray picture elsewhere.

**Keys on dark footage.** Noise in the shadows makes a raw key speckle and flicker: each pixel's own
noise moves it across the range edge. `node scripts/key-stability.ts` measures it over 24 consecutive
frames — specks (blobs of ≤ 20 px) per frame, and flicker (key jumps of more than 0.2 between frames on
pixels whose neighbourhood did not change, so motion does not count):

| footage · key | raw: specks / frame · flicker | `denoise 3, blur 1.5, cleanBlack 0.1, cleanWhite 0.05` |
|---|---|---|
| static dark shot (noise σ ≈ 4 codes, x264) · teal disc (eyedropper) | 0.3 · 0.057 % | 0 · 0 % |
| the same · deep shadows, `lum` 0.03–0.12 soft 0.05 | 2.2 · 17.6 % | 0 · 0.001 % |
| generated low-key plate (median luma 2 %, grain, moving light) · warm light (`hue` 145 ± 15, `sat` ≥ 0.03) | 6.8 · 0.22 % | 0.5 · 0.07 % |
| the same · its lightest parts (`lum` ≥ 0.05, soft 0.03) | 1071 · 0.21 % | 4.7 · 0.03 % |
| dark 3D plate (1080p, camera moving) · warm tint of the glow (`hue` 157 ± 15, `sat` ≥ 0.03) | 77.8 · 0.11 % | 1.6 · 0 % |
| the same · glowing bars (eyedropper: `lum` ≥ 0.52) | 101.8 · 0.005 % | 2.4 · 0 % |
| the same · deep shadows, soft 0.05 | 430.5 · 2.66 % | 2.5 · 0.004 % |

So: **on dark or noisy footage use that matte finesse** — the eyedropper and `--suggest-qualifier` add
it by themselves when the picked area is dark (median luma below 0.25). One case stays hard: a range edge
inside a smooth, noisy gradient with a narrow `soft` (deep shadows with soft 0.02: 4.4 % flicker on the
static shot even with the finesse) — there the key follows the noise because the gradient is as flat as
the noise is strong; a `soft` of 0.05 or more fixes it (the table). Keys are computed per frame (no
memory of other frames: any frame renders the same alone or in sequence), so stability comes from the
spatial finesse, not from averaging frames.

**A LUT cannot hold windows** (they depend on where a pixel is) nor the denoise / blur of a qualifier
(neighbouring pixels): `ave lut export` refuses them, or leaves them out with `--skip-spatial`. The
qualifier's ranges are a point operation and go into the LUT.

Measured (`node scripts/color-key-check.ts`): GPU key = CPU reference within 2.2·10⁻⁵ over 64 800 random
colors through every window type and a rotated, scaled box; the blur of a key is 10 project px both for a
raster of the project's size and one twice as large (key 0.836 / 0.152 at ∓10 px, Gaussian 0.841 / 0.159);
a window's soft edge driven through a ×5 stretch (a steep curve after it) stays within 0.10 codes of the
ideal with no missing code, while the same edge with the key rounded to 8 bits misses half of the codes
(the steps of an 8-bit mask); a keyed effect layer leaves unselected colors bit-identical.

## Color spaces and the working space

```
input (clip's colorSpace) ── IDT ──► working space: ACEScct (AP1 primaries, ACEScct log) ──► layers ──► ODT ──► Rec.709, gamma 2.4 (BT.1886)
```

- **Working space: ACEScct** — an open standard with published formulas; wide enough for every camera
  gamut; offset = exposure, wheels and contrast behave like in an ACEScct grading project.
- **Output: Rec.709 primaries, pure gamma 2.4** (BT.1886) — what the canvas, the other clips and the mp4
  (BT.709) carry. A `rec709` input goes through the working space and back **exactly** (the round trip is
  the identity), so ordinary video and graphics are unchanged by the pipeline itself.
- Where each operation happens: white balance in linear light (AP1); offset, contrast, lift/gamma/gain,
  saturation, tonal bands, detail and layer opacity in ACEScct; `effect` layers on the display picture.

`"colorSpace"` (on `video`, `image`, `comp` clips): an id, or `{"space": id, "range": "legal"|"full",
"toneMap": "soft"|"none"}`.

| id | |
|---|---|
| `rec709` | the default: Rec.709 / BT.1886 gamma 2.4, i.e. "as it is" |
| `srgb`, `linear-rec709`, `acescct`, `acescg` | display sRGB, linear Rec.709, ACES |
| `slog3-sgamut3`, `slog3-sgamut3cine` | Sony S-Log3 |
| `logc3-awg3` (EI 800), `logc4-awg4` | ARRI |
| `vlog-vgamut` | Panasonic |
| `clog3-cinemagamut` | Canon Log 3 |
| `flog2-fgamut` | Fujifilm F-Log2 (F-Gamut = Rec.2020 primaries) |
| `applelog-rec2020` | Apple Log |

The curves are implemented from the manufacturers' published specifications (anchor values such as
"S-Log3 code 420 = 18 % grey" are tested). Camera log curves are defined on the code values of a
legal-range ("video levels") signal: the decoded picture is mapped back to those code values first
(`"range": "full"` for files that hold full-range code values). Camera log inputs get a **soft
roll-off** by default (`"toneMap": "soft"`: the Rec.709 camera curve with a smooth knee above 80 %), so
log footage looks right as soon as it is declared; `"none"` keeps scene-linear light (values above
display white clip at the output unless the grade brings them down).

**Bit depth and HDR (current state).** Every video frame reaches the grade as 8 bits per channel, also
from 10-bit (or 12-bit) sources: the grade itself is float, but footage with more than 8 bits does not
yet bring its extra precision into it. HDR (PQ / HLG) sources are tone-mapped to SDR by ffmpeg (Hable)
before anything else, as before, and enter the grade as `rec709`. Not supported: HDR output, RAW.

## Precision: float chain, dither, 8-bit boundaries

- A grade stack becomes a few fused fragment shaders; every value stays in 32-bit float from the
  input transform to the output transform. Layers that need neighbours (midtone detail) or that run an
  effect's own passes split the stack; between those parts the picture is an RGBA32F texture.
- The output is quantized to 8 bits once, with **dither**: ±0.5 LSB of uniform noise from an integer hash of
  (pixel, frame, clip) — the same on every GPU, the same in the preview and the export. A value within
  0.01 LSB of an 8-bit code is not dithered, so 8-bit material passes a neutral path unchanged.
- **Reproducibility.** Within one browser the same frame always gives the same pixels, and the preview,
  `ave frame` and `ave render` run the same shaders. Across browser instances on a hardware GPU a graded
  frame is usually bit-identical, but not always: on an NVIDIA GPU (Direct3D 11 through ANGLE), about
  3 % of the graded frames rendered in a new browser (4 of ~130 in the tests) came out with 17–130 of
  the 921 600 pixels one code apart. The input texture, the shader text and the uniforms were the
  same, but in such a browser about 17 % of the float values before the output quantization differ,
  mostly by 1e-5–1e-4 of a code; every flipped code is one whose dither threshold lies between the two
  float results. **The same shader gives other results later in a page's life:** only frames drawn late
  in a browser's life were affected (frames 10/45/80 in that order: frame 80 in 5 of 28 browsers; in the
  order 80/45/10: never in 24) — the GPU driver replaces a compiled shader with another build of it while
  the page runs (on the WebGL side the program, its text and its inputs are unchanged).
- **This is not specific to the grade.** GPU effects without any grade vary the same way: the same frame
  of a film whose only GPU work was a film-grain adjustment layer (grades switched off in one render,
  removed from the file in the other: the same shaders and inputs) came out of two separate `ave frame`
  runs with 18 channel values one code apart. Any check that compares GPU frames rendered by different
  browser instances (the shader pipeline in general, not only grading) needs the same one-code
  tolerance; within one browser instance frames are identical.
- No quantizer can hide this: with an unbiased
  dither the expected number of flipped codes equals the sum of the float differences (in codes) —
  measured on a real frame, ±1 / 4 / 16 ulp on every value flips 21 / 93 / 388 codes with this
  quantizer, 22 / 91 / 386 with value and noise added as 16-bit integers, 18 / 99 / 364 with a fixed
  rounding direction near the threshold. So the quantizer stays as it is (same-instance exactness and
  the bit-exact neutral path are untouched). The grade uses no random or uninitialized data, and the
  variation was never seen within one browser. The acceptance checks therefore compare GPU frames
  across browsers with a tolerance (at most one code, at most 0.05 % of the pixels) and print how many
  pixels differed.
- 8-bit boundaries that remain, because compositing is 8-bit canvas: between a graded clip and the
  layers it is composited with, between two stacked adjustment layers, and the final frame. Each one is
  dithered, so none of them bands.
- `node scripts/color-check.ts` measures it: GPU against the CPU reference (every input space, every
  control: max error ≈ 1e-5 in ACEScct, the 8-bit output within one code), and the **banding proof** — a
  ramp through *offset −2.5 stops → contrast 1.25 → offset +2.2 stops*: as one float chain the local mean
  stays within 0.11 codes of the ideal curve with no missing codes; the same layers with 8-bit pictures
  between them miss 120 of 218 codes (the measure sees the bands).
- H.264 at 8 bits can smooth away part of a 1-LSB dither in flat areas; a 10-bit export is not part of
  this round.

## Hue angles

Hue is the **Rec.709 Y′CbCr chroma angle** of the display picture — the angle on the vectorscope
(0° = +Cb, counter-clockwise). `ave scope`, `ave color sample` and (later) qualifiers and hue curves use
it, so a number read on the vectorscope can be written into the project as it is.

| angle | color |
|---|---|
| 25° | purple |
| 50° | magenta |
| 103° | red |
| 123° | **skin tone line** |
| 126° | a typical skin tone (#e0ac90) |
| 138° | orange |
| 175° | yellow |
| 230° | green |
| 283° | cyan |
| 318° | sky blue (#5aa0e6) |
| 355° | blue |

`ave list grade` prints the same table from the code.

## Scopes, `ave scope` and `ave color sample`

```
ave scope film.json --time 4 -o scopes.png                        # waveform, RGB parade, vectorscope, histogram + numbers
ave scope film.json --time 4 --clip shot3 --json                   # only that clip's box on screen
ave scope film.json --time 4 --region 800,300,300,300              # a face, a sky …
ave scope film.json --time 4 --grade off                           # the same frame without any grade
ave color sample film.json --clip shot3 --time 4 --at 960,400,8,8            # one area, layer by layer
ave frame film.json --time 4 --grade split -o ab.png              # left: without grades, right: graded
```

`ave scope` prints, per frame (text; `--json` has the same as numbers):

```
luma  black 0.4% · shadows 0.4–3.9% · median 15.3% · highlights 38–90.6% · peak 94.1% (mean 26.6%, contrast p95−p5 90.2%)
clip  white 0.01% of pixels (R 0.01 G 0 B 0) · crushed black 1.03%
cast  shadows neutral · midtones yellow 3.6 % · highlights yellow 2.7 %
sat   mean 0.02 · median 0.01 · p95 0.07 (1 = 100 % circle; over it: 0%)
hues  155° orange 69.1% · 135° orange 0.6% · 175° yellow 0%
skin  0.01% of pixels near the skin line, mean 136.9° (+13.9° from 123°: toward yellow)
```
(a dark 3D plate, 1080p, ungraded)

- *luma*: Y′ percentiles in % of full scale (what the waveform shows).
- *clip*: share of pixels with a channel at 255, and with all channels at 0..1.
- *cast*: the mean color of the shadows (Y′ < 25 %), midtones and highlights (> 75 %) as a vectorscope
  direction and strength (% of the 100 % circle); "neutral" below 1.5 %.
- *sat*, *hues*, *skin*: saturation distribution, the strongest hue directions, pixels near the skin line.

`ave color sample` traces an area through one clip's grade: the input value, the value after every
active layer (display %, Y′, hue angle, saturation), what the finished frame shows there, and the frame
without grades. Display values are not clipped in the trace (above 100 % = clipped by the output). It also
runs the CPU reference on the same input and prints the largest difference.

**How an agent grades** (what the color page does with the eyes): read `ave scope` → fix exposure and
balance with `offset` (stops) and the casts (`temperature`/`tint`, or the wheels' R/G/B) until *cast*
says neutral where it should → set black and white points with `lift` / `gain` while watching *luma*
black/peak and *clip* → contrast and `saturation` → creative look on a second layer → check skin with
`--region` and `ave color sample`. The process log in the delivery notes of this round shows two looks
made this way.

## The color page

`ave preview` → **Color** (top right). The same picture, timeline position and undo history as the Edit
page:

- **left**: two scopes of the output (waveform / parade / vectorscope / histogram), updated with every
  frame and while a control is dragged;
- **center**: the picture — click a shot to grade it (Alt+click: any clip, e.g. a title); mouse wheel
  zooms around the cursor, drag pans, double-click fits; **Compare**: *Graded* / *Original* (`\` toggles)
  / *Split* (drag the line), for *This clip* or *All grades* — monitor only, never written;
- **right**: the clip's input color space and its grade layers — on/off, rename (double-click), opacity
  (drag, double-click to type), ↑/↓ order, ✕ remove, *+ Primary*, *+ Look / effect*;
- **bottom**: the selected layer's tools — for a primary layer four wheels (drag the puck for color, the
  outer ring for the master; the readout follows the pointer) and the scrub fields (drag left/right; Shift =
  fine 1/5; double-click a label to reset it, a number to type it; ◇/◆ = keyframe at the playhead); for a
  **curves** layer the tone curve (Luma / Red / Green / Blue) and the hue curves, with the picture's
  histogram (hue distribution for hue curves) behind them: press **on** the curve to add a point (a click
  elsewhere adds nothing), drag it (Shift = fine), double-click a point to remove it, double-click elsewhere
  to reset the curve, Alt+drag a point for Bezier handles, Delete removes the selected point. Under a hue
  curve is a **color bar**: press a color to put a point at that hue (with neutral points on both sides)
  and drag up or down — the hue is chosen by its color, the readout names it; Ctrl+click on the picture
  puts a point at the hue of the color there. For a **LUT** layer: the
  file (*Choose .cube…*), input / output encoding and interpolation. Two more tabs act on any layer:
  **Qualifier** (hue / saturation / luma bars, the eyedropper, matte finesse; ◇ keyframes a range at the
  playhead) and **Windows** (the list, handles on the picture); **Key** (*off / highlight / B/W*) shows the
  selected layer's key ([qualifiers and windows](#qualifiers-and-windows));
- **under the layer stack**: *Copy grade*, *Paste* (Shift: add after the clip's layers), *Presets*
  ([presets](#presets-copy-and-the-clip-strip)); **the clip strip** above the tools lists the shots of the
  film in order, the graded ones marked.

Every change is one file edit (one undo step per drag) through the same write path as the Edit page:
minimal diffs, undo/redo, external edits merged or refused. While a control is dragged, the picture and
the scopes follow a local draft that is never written. Delete / Backspace do nothing on the color page
(they delete clips on the Edit page).

Scripts and agents drive the page by markers that do not change with the language (`data-cmd`,
`data-param`, `data-curve`, `data-layer`; the list is in [i18n.md](i18n.md#scripts-and-tests-the-same-in-every-language)).
The page speaks the editor's interface language ([i18n.md](i18n.md): keys `grade.*`; in Chinese the
wheels are 暗部 / 中灰 / 亮部 / 偏移). The labels drawn inside the scope pictures stay English: they are
the same pictures `ave scope` writes.

## Presets, copy and the clip strip

**Presets** are starting points: an ordinary grade layer stack, copied into the clip and edited from
there (nothing links it back to the preset). Twelve are built in — restrained on purpose, looked at on
dark live-action-like footage and on saturated graphics (`node scripts/grade-presets-sheet.ts [--plate
footage.mp4]` renders them all side by side with the numbers):

| id | name | layers | what it does |
|---|---|---|---|
| `clean-balance` | Clean balance | primary | slightly deeper blacks, a touch of contrast, highlights held back |
| `vivid` | Vivid | primary, curves | saturation up, the strongest colors protected (`satSat`) |
| `cool-contrast` | Cool contrast | primary, curves | cooler, firmer contrast, a little less saturation |
| `warm-soft` | Warm and soft | primary | warm, low contrast, gentle saturation, milky blacks |
| `golden-hour` | Golden hour | primary | golden highlights, warm skin |
| `teal-orange` | Teal and orange | primary, curves | cool shadows, warm highlights, calmer greens |
| `film-print` | Film print | curves, primary | lifted toe, rolled-off highlights, cool shadows / warm highlights |
| `faded-matte` | Faded matte | curves, primary | matte blacks, softer color |
| `bleach-bypass` | Bleach bypass | primary | silvery, low saturation, high contrast |
| `day-for-night` | Day for night | primary, curves | darker (by `gain`: black stays), blue, desaturated, highlights down |
| `black-white` | Black and white | primary, curves | neutral monochrome, gentle S |
| `noir` | Noir | primary, curves | hard monochrome |

On the dark 3D plate (mean luma 31 %) none of them clips white and only the hard ones crush more
black: Noir 6.3 %, Bleach bypass 3.9 % of the pixels, the others at most 1.7 % (the shot itself: 0.4 %); Day
for night darkens it to a mean of 19 % with no pixel crushed. On the saturated test graphic none clips
more white than the picture itself (1.6 %; Noir 1.7 %). Film print and Faded matte lift black by design
(pure black comes out at 3.2 % and 7 % luma): a very dark shot gets brighter by about that much.

More presets are files `<id>.json` — `{ "name", "description", "category", "grade": [ … ] }` — in the
project's **`grades/`** folder (next to the project file) or in a shared library, the folder named by
**`AVE_GRADE_DIR`**. The same id in the project overrides the library, which overrides a built-in.

```
ave color preset list film.json
ave color preset apply film.json --preset film-print --clip shot3,shot4 [--append]
ave color preset save film.json --clip shot3 --name our-look [--library] [--layers 1-2]
ave color copy film.json --from shot3 --to shot4,shot5 [--layers 0-1] [--append]
```

`apply` and `copy` replace the clip's grade (or `--append` after its layers); keyframes are copied as
written; every change is a minimal edit of the file (comments and formatting stay) and is validated before
it is written. A grade that must stay identical on several shots is better shared than copied: a
constant (`"constants": { "look": [ … ] }`, `"grade": "$look"` on each clip; `ave guide recipes
match-shots`).

On the color page: *Copy grade* / *Paste* under the layer stack (Paste replaces; Shift+Paste adds after
the clip's layers), *Presets ▾* (apply; Shift+click adds; *Save* writes the clip's grade into `grades/`,
*To the library* into `$AVE_GRADE_DIR`). The presets are also in the editor's effect library (*Grade
presets*, with thumbnails of the current picture): a click applies one to the selected clip. **The clip
strip** above the tools lists the shots and adjustment layers of the film in order — a dot marks the
graded ones; click one to grade it (the playhead moves into it), Alt+click pastes the copied grade onto it.

## `ave lut`: info and export

```
ave lut info looks/print.cube [--json]
ave lut export film.json --clip shot3 -o looks/shot3.cube [--layers 0-1] [--time 4.2] [--size 33|65] [--input slog3-sgamut3cine] [--skip-spatial]
```

- `info`: sizes, input ranges, output range per channel and how far the LUT moves a color.
- `export`: the clip's grade layers (all, or `--layers a-b`, at `--time`; default: the clip's first
  frame) evaluated by the render engine on a size³ grid (default 33) and written as a 3D `.cube`. Input:
  the clip's own color space (`--input` another one), as full-range code values; output: Rec.709 gamma
  2.4, clipped to 0..1 — what other software expects of a Rec.709 LUT. A part that needs neighbouring
  pixels (`midtoneDetail`) cannot go into a LUT: the export stops with the layer's name, or leaves that
  part out with `--skip-spatial` (listed in the file's comments). Camera log clips: the LUT includes the
  clip's soft highlight roll-off (`toneMap`), so inside ave it belongs on a clip with `"toneMap": "none"`.
- `export` also measures the LUT it wrote: the same layers, run by the render engine on 20 000 random
  colors (a fixed set), against the LUT's tetrahedral interpolation of them, in codes of 255 (per color,
  its worst channel). It prints one line, writes it into the file's comments and returns it as
  `"sampledError"` with `--json`:
  ```
    sampled error against the grade (20000 random colors, tetrahedral, codes of 255): mean 0.09, p99 1.51, max 12.71
  ```
  Use it to choose the size: if p99 is above 1 code at 33, try 65 (or 128). An exported LUT is an
  approximation; see [lut](#lut).

## Performance

Measured with `node scripts/bench-grade.ts --seconds 8 --runs 3` (an 8 s 1080p30 clip with a title and a
card, `ave render` with warm render browsers, RTX 3080). The machine runs other work too, so single runs
vary (the first run of a variant up to 2× the others); the minimum of the runs:

| film | export | × no grades |
| --- | --- | --- |
| no grades | 5.92 s | 1.00 |
| whole-film adjustment layer with a grade | 6.61 s | 1.12 |
| one graded clip (2 primary layers, source domain) | 8.42 s | 1.42 |
| graded clip + graded adjustment layer | 8.15 s | 1.38 (noise: below the clip alone) |
| graded clip + a keyed layer (qualifier with denoise and blur, 2 windows) | 8.15 s | 1.38 |

(3 runs each, the minimum; an earlier series on a busier machine gave 8.09 s / ×1.12 / ×1.40 / ×1.26.) A
key costs next to nothing next to moving the picture to the GPU and back: windows and the qualifier's
ranges are computed inside the grade's own shader; denoise and blur add four small blur passes.

The grade itself costs well under a millisecond per 1080p frame on the GPU; what costs is moving
pictures between the canvas and the GPU: a graded media clip is one upload of its frame and one read-back
of the graded result; a top-level adjustment layer stays on the GPU (no extra read-back).

## Limits and what comes later

- Qualifiers are HSL only (no RGB or 3D qualifier); windows do not track motion by themselves (keyframes
  move them; a tracker is planned separately); a path window has 3..64 points (no SVG path data); 8 windows
  per layer.
- A key whose edge runs through a smooth, noisy gradient (a luma range ending in deep shadows) follows the
  noise however it is filtered within one frame; widen `soft` there ([qualifiers and windows](#qualifiers-and-windows)).
- A 3D LUT approximates a grade near clipped channels (see [lut](#lut)); hue curves take smooth points
  only (no Bezier handles); exported LUTs are 3D only, output clipped to 0..1.
- Sources above 8 bits enter as 8 bits (see above); HDR and RAW: see above.
- Undo restores values; a draft shown while dragging is never written, so a refused edit leaves the file
  and the picture as they were.
- Per-channel wheel values act on AP1 channels, so `gain` R = 1.1 is "warmer", not "Rec.709 red × 1.1".

## Extension points for later work

Where the three larger pieces that are not built yet would plug in — files and functions as of 2.0.0.

### Motion tracking (windows that follow something)

- **Nothing in the render path changes.** A window's `center`, `size`, `angle` (and a path window's
  points) are keyframable; `windowShape()` / `windowValue()` in `src/core/grade/key.ts` evaluate them per
  frame and `keyUniforms()` passes them to the shaders. A tracker writes keyframes.
- **Frames to measure on**: `ensureFrames()` / `framePath()` in `src/server/vframes.ts` give exact frame
  *k* of a source — the same pictures the render uses. To track what is on screen (after the clip's
  transform and crop) render through a page function instead (`mode: "call"` of `runFrameJob()` in
  `src/cli/frame-job.ts`, next to the scope and sample functions of `src/web/color-api.ts`).
- **Coordinates**: windows live in the graded object's box (fractions of the clip box, after the crop). The
  mapping between canvas, box and source pixels is `sourcePoint()` in `src/render/grade/apply.ts`, which
  uses `cropAt()` (`src/core/crop.ts`) like the drawing; a tracker working in source pixels converts
  through it.
- **Writing the result**: a subcommand next to `ave color window` in `src/cli/commands/color-edit.ts`
  (`colorEditCmd()`), writing through `applyEdits()` (`src/core/edit-ops.ts`, as the editor's server does in
  `src/server/editor.ts`) so the editor's undo and reload work; the color page shows the keyframed window with its existing tool
  (`src/web/color/window-ui.ts`, `window-geom.ts`).

### Input above 8 bits

- **Extraction**: `extractRunWith()` in `src/server/vframes.ts` writes JPEG (`yuvj444p`, q 2) or 8-bit PNG
  (`format=rgba`); `frameExt()` chooses. A 10/12-bit source would be extracted as 16-bit PNG
  (`rgba64be`) or raw half floats; `assetFromProbe()` (`src/server/probe.ts`) already reads the pixel
  format to decide. The frame cache grows 2–3× per frame (`src/server/cache.ts` limits it).
- **Into the page**: `PageMedia.videoFrame()` (`src/web/page-media.ts`) hands out `ImageBitmap`s, which are
  8-bit; a high-bit-depth frame needs its own kind there (a typed array) and an upload that keeps it:
  `upload()` in `src/render/grade/apply.ts` → `GpuHost.uploadSource()` (`src/render/gpu/host.ts`) as an
  RGBA16F / RGBA32F texture.
- **The grade itself is ready**: `runGrade()` (`src/render/grade/engine.ts`) works in RGBA32F from the
  input transform on (`src/core/grade/spaces.ts`); only the stage before it is 8-bit. Clips without a grade
  are drawn by the 2D canvas path and stay 8-bit.

### 10-bit output

- **The frame must stay on the GPU to the end**: the 2D canvas is 8-bit. The GPU-resident path already
  exists for projects that allow it (`takeGpuFinal()` in `src/render/renderer.ts`, the `gpuYuv` condition
  of `renderFrames()` in `src/web/render-entry.ts`); 10-bit output would require it.
- **Quantization**: the output transform quantizes to 8 bits with dither (`src/render/grade/engine.ts`,
  the dithered quantize step); a 10-bit output keeps float to the packing.
- **Packing and read-back**: `GpuHost.readI420()` (`src/render/gpu/host.ts`) packs BT.709 limited-range
  I420 at 1.5 bytes/pixel and reads it back as `UNSIGNED_BYTE`; a P010 / `yuv420p10le` packing reads
  16-bit samples (3 bytes/pixel). The CPU twin is `rgbaToI420()` in `src/render/yuv.ts`.
- **Encoder**: `ave render` (`src/cli/commands/render.ts`) feeds ffmpeg `-f rawvideo -pix_fmt yuv420p` into
  libx264; 10-bit is `-pix_fmt yuv420p10le` on both sides and `-profile:v high10` (or libx265 `main10`), with
  the frame size of the server's sink doubled.
- Frame hashes (`--hash`, the compatibility baselines) stay 8-bit RGBA of the picture, unchanged.
