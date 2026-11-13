# GPU transitions and effects (shaders)

Besides the canvas-2D transitions and filters, `ave` runs **WebGL2 fragment shaders**: a transition
or an effect is a piece of GLSL plus a parameter declaration. They are used exactly like the others:

```jsonc
{ "id": "b", "type": "group", "start": 4, "duration": 3,
  "transitionIn": { "type": "pageCurl", "duration": 0.9, "angle": 30 } }        // a GPU transition
{ "type": "text", "text": "Glow", "filters": [ { "type": "bloom", "threshold": 0.5 } ] }   // a GPU effect
{ "type": "adjustment", "start": 0, "duration": 12,                              // whole-picture grading
  "filters": [ { "type": "look", "look": "warmFilm" }, { "type": "filmGrain", "amount": 0.25 } ] }
```

The full list with parameters (types, ranges, defaults) is in [fx-library.md](fx-library.md), or
`ave list transitions` / `ave list effects` (each entry is marked `2d` or `gpu`).

## Where GPU effects act

- **On a clip** (`filters` of any visual clip): on the clip's own layer, before it is composited
  (like `glow` or `blur`). Effects that spread beyond the clip (bloom, aberration, blurs) enlarge the
  processed area by themselves.
- **On a group** (`filters` of a group): on the group as one layer (the whole scene).
- **On an adjustment layer** (clip type `adjustment`): on everything drawn **below** it — lower tracks and
  earlier clips of its own track; inside a group, the group's own content (the group becomes one
  layer). It has `start`/`duration` like any clip, `opacity` (animatable), `fadeIn`/`fadeOut`, `blend`
  and `mask`; the processed picture is put over the original with that opacity. A whole-film grade is
  an adjustment layer on the top track spanning the film. 2D filters work on adjustment layers too.
- **Several effects** run in order. Consecutive GPU effects of one clip/layer run as **one GPU chain**:
  one upload, all passes on the GPU (half-float intermediates), one read-back.
- **Parameters are animatable** like everywhere else (keyframes in clip-local time). For GPU
  **transitions** the keyframe `t` is seconds from the start of the transition window, and `"end"` is
  its end: `"angle": [{"t": 0, "v": 0}, {"t": "end", "v": 90, "ease": "easeOut"}]`. The transition's own
  `ease` shapes `progress`.

## Your own shader files

```jsonc
"transitionIn": { "type": "shader", "src": "fx/ripple.glsl", "duration": 0.8, "params": { "amplitude": 30 } }
"filters": [ { "type": "shader", "src": "fx/tint.glsl", "params": { "amount": [{"t":0,"v":0},{"t":2,"v":1}] } } ]
```

A file defines `vec4 transition(vec2 uv)` (usable in `transitionIn`) **or** `vec4 effect(vec2 uv)`
(usable in `filters`). Its parameters are its own uniforms, annotated in a comment:

```glsl
uniform float amount;  // = 0.5 [0, 1] how strong the tint is
uniform vec3 tint;     // = "#ffcc88"  (vec3/vec4 accept CSS colors)
uniform vec2 center;   // = vec2(0.5, 0.5)
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  c.rgb = mix(c.rgb, c.rgb * tint, amount);
  return ave_premul(c);
}
```

`= value` is the default, `[min, max]` the allowed range, the rest a description. `ave validate`
checks the `params` against the declarations (unknown names with a did-you-mean, types, ranges,
keyframes only for float/vecN) and that the file has the right entry point. The page compiles the
file; a compile error stops the render with the file, the line and the compiler's message:

```
error: custom shader effect "fx/bad.glsl" (clip "bg"): the shader does not compile:
  fx/bad.glsl:3: 'undefinedThing' : undeclared identifier
      3 | return c * undefinedThing;
```

Shaders written for **gl-transitions** compile unchanged (same `transition(uv)`, `getFromColor`,
`getToColor`, `progress`, `ratio`, y-up `uv`; their own `uniform float progress;` re-declarations are
dropped). Check the license of anything you copy (see `THIRD_PARTY_NOTICES`). The preview reloads
when a shader file is saved.

## What every shader gets

| name | meaning |
|---|---|
| `uv` (argument) | 0..1 over the output, origin **bottom-left**, y up (gl-transitions convention) |
| `resolution` | output size in pixels |
| `ratio` | `resolution.x / resolution.y` |
| `time` | seconds: clip-local for effects, since the window started for transitions |
| `frame` | project frame number (use `floor(frame)` to change things per frame) |
| `progress` | transitions: eased progress 0..1; effects: position in the clip 0..1 |
| `pxScale` | output pixels per project pixel: multiply lengths given in px |
| `seed` | per clip and effect, stable 0..65535 |
| `contentRect` | effects on a clip: the clip's bounds inside the processed region (uv x0, y0, x1, y1) |
| transitions | `getFromColor(uv)`, `getToColor(uv)` |
| effects | `getColor(uv)` (the input), `imageSize`; multi-pass: `getPrev(uv)`, `prevSize`, `pass_<name>`; `getBackdrop(uv)` = what is below the clip (uploaded only if used) |
| randomness | `ave_hash(vec2/vec3/float)` (integer hashing: bit-exact on every GPU), `ave_hash2`, `ave_noise(vec2/vec3)`, `ave_fbm(p, octaves)` |
| color | `ave_unpremul`, `ave_premul`, `ave_luma`, `ave_toLinear`, `ave_toSrgb`, `ave_rgb2hsv`, `ave_hsv2rgb`, `ave_screen` |
| misc | `ave_tex(sampler, uv)`, `ave_inside(uv)`, `AVE_PI` |

## Color and alpha conventions

- Values are **sRGB-encoded** (not linearized), as in canvas 2D compositing, so a GPU effect and the
  rest of the picture agree. Use `ave_toLinear`/`ave_toSrgb` for light math (exposure, white balance).
- Alpha is **premultiplied**: `getColor`/`getFromColor`/`getToColor` return premultiplied RGBA and the
  shader returns premultiplied RGBA. Mixing and blurring premultiplied colors never darkens or lightens
  transparent edges; to change a color, unpremultiply → change → premultiply. Measured: a neutral GPU
  effect on anti-aliased text and a half-transparent shape changes **0** of 255 levels anywhere.
- Textures sample with clamp-to-edge and bilinear filtering.

## Consistency, determinism, GPU switch

- A project **without** GPU transitions/effects never creates a WebGL context and renders exactly as
  before, in a browser started with `--disable-gpu` (verified frame by frame against the baseline).
- A project **with** them is rendered like projects with module clips: in a browser with the GPU on.
  On one machine, preview, `ave frame` (warm daemon or fresh Chrome) and `ave render` give identical
  pixels; another GPU or driver may differ in the last bits. `AVE_GPU=software` renders with
  SwiftShader (the same on every machine, much slower: ~0.75 s per 1080p frame for a heavy stack below);
  `ave gpu` shows which GPU is used.
- Pixels never travel GPU → 2D canvas as a GPU image: the read-back goes through `readPixels` →
  `putImageData`, so the renderer's CPU canvases stay on CPU rasterization (text and gradients drawn
  after a GPU effect are identical to a project without one).
- Randomness comes from integer hashes of position, frame and seed: grain, glitches and dust are
  different on every frame and identical on every render.
- Errors: a shader compile error stops with `[shader]` and the message above; a lost WebGL context is
  re-created once and the frames rendered again.

## Performance (measured)

`node scripts/bench-gpu.ts` — 1920×1080, 60 frames in a transition window, one render worker, RTX 3080:

| frames | draw per frame |
|---|---|
| 2D crossfade, no effects | 13.3 ms (+ the JS RGB→YUV conversion in the read stage) |
| GPU `crossZoom` + adjustment layer with `bloom` (4 passes), `look`, `filmGrain` | 28.5 ms |
| of which: 2 uploads (the two sides of the transition) | 18.3 ms |
| of which: 8 shader passes (submission; GPU time shows in the read-back) | 0.1 ms |
| of which: 1 read-back (already YUV, 1.5 bytes/pixel) | 5.5 ms |

**The frame stays on the GPU between GPU steps.** In a GPU project, a GPU transition that is the first
thing on the frame (it is composited over the background on the GPU) and any number of adjustment
layers above it whose effects are all GPU effects run without reading the picture back in between.
The frame comes back once: into the canvas for preview and `frame`, or for a video export as YUV
computed on the GPU with the same integer math as the CPU path (a lossless render is byte-identical
to the JS conversion of the exported PNG). Anything drawn with canvas 2D in between (a title above
the transition, say) costs one more round trip (≈ 8 ms up, ≈ 7 ms down at 1080p).

Whole films (`node scripts/bench-film.ts <project>`; it builds the same film without its GPU features):
the 16 s 1080p test film with seven GPU transitions and a full-length adjustment layer
(look + bloom + grain) renders in ×1.02 / ×1.24 / ×1.14 the time of its shader-free version with
1 / 2 / 4 render workers (24-thread CPU, RTX 3080). Shader-only projects get as many workers as plain
ones; projects with module clips keep 2. With `AVE_GPU=software` frames take ~0.75 s each.

## Defaults

Every built-in has restrained defaults — "drop it on and it works" — and bigger looks are up to the
parameters: `look` starts at amount 0.6 (luma-preserving toning, no crushed blacks, checked on dark,
bright and saturated pictures and on tone ramps: `node scripts/fx-overview.ts` writes `looks-check.txt`),
`bloom` starts at threshold 0.82 and is screen-blended so highlights never flood to white.
The older canvas effects keep their defaults (existing projects render the same); where those are
too strong to drop on (`glow`) or show nothing (`brightness`, `blur`, …) the library writes explicit
values instead (`src/plugins/effects/drop-in.ts`, listed in [fx-library.md](fx-library.md)).
`node scripts/fx-overview.ts` renders every transition (in / middle / out) and every effect as the
library drops it (before / after) on dark live action, flat graphics and a bright picture.

## Switching effects off, motion trail

`"enabled": false` on a filter entry keeps it in the file but skips it (the editor's on/off switch).
`motionTrail` (a canvas effect, not a shader) draws fading copies of a clip or group at earlier moments
of its own timeline: like motion blur it is a pure function of time, so rendering from any frame or
jumping in the preview gives the same picture. It does not work on adjustment layers (that would need
whole earlier frames).

## Adding a built-in transition or effect

One file under `src/plugins/transitions/gl/` or `src/plugins/effects/gl/`, one line in that folder's
`index.ts`. Use `glTransition` / `glEffect` from `src/plugins/gpu-defs.ts` and declare params with `P.*`
from `src/core/param-meta.ts` (type, range, default, description: these feed validation, `ave list`,
the docs table and the editor). Then `node scripts/gen-fx-docs.ts` and `node scripts/fx-overview.ts`
to look at it next to the others.
