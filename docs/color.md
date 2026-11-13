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
      "hueSat": [[190, 1], [215, 1.3], [240, 1]] },                    // hue (vectorscope °) → saturation ×
    { "type": "lut", "name": "print", "src": "luts/print.cube", "opacity": 0.6 },
    { "type": "effect", "effect": "look", "look": "warmFilm", "amount": 0.3, "opacity": 0.6 }
  ] }

{ "id": "film", "type": "adjustment", "start": 0, "duration": 90,    // a whole-film grade (top track)
  "grade": [ { "type": "primary", "contrast": 1.04, "saturation": 0.95 } ] }
```

Contents: [the grade stack](#the-grade-stack) · [primary](#primary) · [curves](#curves) · [lut](#lut) · [effect layers](#effect-layers) ·
[color spaces](#color-spaces-and-the-working-space) · [precision](#precision-float-chain-dither-8-bit-boundaries) ·
[hue angles](#hue-angles) · [scopes and agents](#scopes-ave-scope-and-ave-color-sample) · [color page](#the-color-page) ·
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

**Accuracy of a LUT (what a LUT can hold).** A 3D LUT samples a grade on a grid and interpolates
between the samples. Where the grade is smooth it is very close; where a channel is pushed through 0 and
clipped (a color shift or a saturation boost on a saturated color), or right next to 0 where the display
encoding is steep, the grid cannot follow the kink. Measured with `ave lut export` on 20 000 random
colors against the grade itself (codes of 255, tetrahedral):

| grade | LUT | mean | p99 | max |
|---|---|---|---|---|
| contrast, color offset / gain, luma curve, hue-vs-sat bump | 33³ | 0.29 | 4.2 | 15.7 |
| the same | 65³ | 0.09 | 1.6 | 11.8 |
| the same + saturation 1.1 | 65³ | 0.16 | 3.3 | 14.0 |

The large single errors are all at such kinks (the CPU reference shows the true values there); a 128³
LUT brings p99 to about 1 code (max still ~11). Inside ave the grade itself is exact; a baked LUT is for other software, or for freezing a
look.

## effect layers

```json
{ "type": "effect", "effect": "look", "look": "tealOrange", "amount": 0.5 }
```

Any GPU effect of the effects library in the `color` category (`colorGrade`, `look`, `curves`,
`selectiveColor`, `splitTone`, `duotone`) can be a layer; its parameters are the same as in `"filters"`.
It runs on the display picture (Rec.709, gamma 2.4 — the values these effects were written for) and is
clipped to 0..1 there like in `"filters"`, so put such layers at the end of a stack.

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
  float results. Only frames drawn late in a browser's life were affected (frames 10/45/80 in that
  order: frame 80 in 5 of 28 browsers; in the order 80/45/10: never in 24), which points at the GPU
  driver replacing a compiled shader while the page runs. No quantizer can hide this: with an unbiased
  dither the expected number of flipped codes equals the sum of the float differences (in codes) —
  measured on a real frame, ±1 / 4 / 16 ulp on every value flips 21 / 93 / 388 codes with this
  quantizer, 22 / 91 / 386 with value and noise added as 16-bit integers, 18 / 99 / 364 with a fixed
  rounding direction near the threshold. The grade uses no random or uninitialized data, and the
  variation was never seen within one browser. The acceptance checks therefore compare graded frames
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
node ave.mjs scope film.json --time 4 -o scopes.png               # waveform, RGB parade, vectorscope, histogram + numbers
node ave.mjs scope film.json --time 4 --clip shot3 --json          # only that clip's box on screen
node ave.mjs scope film.json --time 4 --region 800,300,300,300     # a face, a sky …
node ave.mjs scope film.json --time 4 --grade off                  # the same frame without any grade
node ave.mjs color sample film.json --clip shot3 --time 4 --at 960,400,8,8   # one area, layer by layer
node ave.mjs frame film.json --time 4 --grade split -o ab.png     # left: without grades, right: graded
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
  file (*Choose .cube…*), input / output encoding and interpolation.

Every change is one file edit (one undo step per drag) through the same write path as the Edit page:
minimal diffs, undo/redo, external edits merged or refused. While a control is dragged, the picture and
the scopes follow a local draft that is never written. Delete / Backspace do nothing on the color page
(they delete clips on the Edit page).

Scripts and agents drive the page by markers that do not change with the language (`data-cmd`,
`data-param`, `data-curve`, `data-layer`; the list is in [i18n.md](i18n.md#scripts-and-tests-the-same-in-every-language)).
The page speaks the editor's interface language ([i18n.md](i18n.md): keys `grade.*`; in Chinese the
wheels are 暗部 / 中灰 / 亮部 / 偏移). The labels drawn inside the scope pictures stay English: they are
the same pictures `ave scope` writes.

## `ave lut`: info and export

```
node ave.mjs lut info looks/print.cube [--json]
node ave.mjs lut export film.json --clip shot3 -o looks/shot3.cube [--layers 0-1] [--time 4.2] [--size 33|65] [--input slog3-sgamut3cine] [--skip-spatial]
```

- `info`: sizes, input ranges, output range per channel and how far the LUT moves a color.
- `export`: the clip's grade layers (all, or `--layers a-b`, at `--time`; default: the clip's first
  frame) evaluated by the render engine on a size³ grid (default 33) and written as a 3D `.cube`. Input:
  the clip's own color space (`--input` another one), as full-range code values; output: Rec.709 gamma
  2.4, clipped to 0..1 — what other software expects of a Rec.709 LUT. A part that needs neighbouring
  pixels (`midtoneDetail`) cannot go into a LUT: the export stops with the layer's name, or leaves that
  part out with `--skip-spatial` (listed in the file's comments). Camera log clips: the LUT includes the
  clip's soft highlight roll-off (`toneMap`), so inside ave it belongs on a clip with `"toneMap": "none"`.

## Performance

Measured with `node scripts/bench-grade.ts --seconds 8 --runs 5` (an 8 s 1080p30 live-action plate with a
title and a card, `ave render` with warm render browsers, RTX 3080). The machine was busy with other work
(CPU load 38–100 %, mostly above 90 %), so single runs vary by up to 50 %; the minimum of five runs:

| film | export | × no grades |
| --- | --- | --- |
| no grades | 8.09 s | 1.00 |
| whole-film adjustment layer with a grade | 9.08 s | 1.12 |
| one graded clip (2 primary layers, source domain) | 11.35 s | 1.40 |
| graded clip + graded adjustment layer | 10.16 s | 1.26 (noise: below the clip alone) |

The grade itself costs well under a millisecond per 1080p frame on the GPU; what costs is moving
pictures between the canvas and the GPU: a graded media clip is one upload of its frame and one read-back
of the graded result; a top-level adjustment layer stays on the GPU (no extra read-back).

## Limits and what comes later

- Qualifiers and windows (secondary grading) — next round.
- A 3D LUT approximates a grade near clipped channels (see [lut](#lut)); hue curves take smooth points
  only (no Bezier handles); exported LUTs are 3D only, output clipped to 0..1.
- Sources above 8 bits enter as 8 bits (see above); HDR and RAW: see above.
- Undo restores values; a draft shown while dragging is never written, so a refused edit leaves the file
  and the picture as they were.
- Per-channel wheel values act on AP1 channels, so `gain` R = 1.1 is "warmer", not "Rec.709 red × 1.1".
