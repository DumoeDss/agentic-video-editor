# Extending the editor

Every extensible concept is a **registry**: a folder under `src/plugins/` whose `index.ts` has one
export line per plugin file. The project schema, validation messages, `ave list`, the renderer and
the preview all read the registries, so a new plugin is picked up everywhere with no other changes
(the browser bundle is rebuilt automatically when any file under `src/` changes).

| registry | folder | used in the project as |
|---|---|---|
| transitions | `src/plugins/transitions/` | `"transitionIn": { "type": "<name>", "duration": 0.5, … }` |
| filters / effects | `src/plugins/effects/` | `"filters": [{ "type": "<name>", … }]` |
| text animations | `src/plugins/text-animations/` | `"animIn"` / `"animOut": { "type": "<name>", … }` |
| easings | `src/plugins/easings/` | `"ease": "<name>"` |
| clip types | `src/plugins/clip-types/` | `{ "type": "<name>", … }` in a track's `clips` |
| grade layers | `src/plugins/grade-layers/` | `"grade": [{ "type": "<name>", … }]` (interface: `src/core/grade/types.ts`; GLSL stage + CPU reference, see [color.md](color.md)) |

Interfaces are in `src/core/plugin-types.ts`; zod helpers for parameters in `src/core/schema-parts.ts`
(`animNum()`, `animColor()`, `anim(schema, what)`, `colorSchema`, `vec2`, `paintSchema`, `obj()`).

Rules that keep rendering deterministic (preview == export, frame N always identical):

- Derive everything from the arguments you get (progress, local time, frame, params). No `Date`, no `performance.now()`, no `Math.random()` — use `rand01(seed, frame, i)` / `rng(seed)` from `src/core/random.ts`.
- No CSS animations, no `requestAnimationFrame`, no async work inside draw/render functions.
- Lengths in params are canvas pixels; multiply by `scale` (transitions) or `env.scale` (effects) when drawing on device pixels.
- Give every param a default with `.default(...)` when one makes sense; use `z.enum([...])` for choices so typos get a did-you-mean.

After adding a plugin: `ave list` shows it, `npm test` must stay green, and render one frame to look at it.

---

## Add a transition (worked example: `iris`, already in the repo)

Files changed — exactly two:

1. **new** `src/plugins/transitions/iris.ts`
2. **one line** in `src/plugins/transitions/index.ts`: `export { default as iris } from './iris.ts';`

```ts
// src/plugins/transitions/iris.ts
import { z } from 'zod';
import type { TransitionDef } from '../../core/plugin-types.ts';
import { vec2 } from '../../core/schema-parts.ts';

const iris: TransitionDef = {
  name: 'iris',                                   // the "type" used in project files
  description: 'circular reveal …',               // shown by `ave list`
  params: {                                       // extra fields next to type/duration/ease/align
    mode: z.enum(['open', 'close']).default('open'),
    center: vec2.default([0.5, 0.5]),
    softness: z.number().min(0).default(0),
  },
  defaultEase: 'easeInOut',
  render({ ctx, from, to, progress, params, width, height, scale }) {
    // ctx: empty output layer (device pixels, identity transform)
    // from / to: canvases with clip A and clip B fully rendered
    // progress: eased 0..1;  scale: device px per canvas px
    …
  },
};
export default iris;
```

Use it: `"transitionIn": { "type": "iris", "duration": 0.8, "center": [0.3, 0.5], "softness": 40 }`
(see `examples/transitions.json`). Compositing tips: draw B, mask it with
`globalCompositeOperation = 'destination-in'`, then draw A behind it with `'destination-over'`
(see `wipe.ts`, `iris.ts`); for dissolves add B with `'lighter'` (see `crossfade.ts`).

## Add a filter / effect

New file `src/plugins/effects/<name>.ts` + one export line in `src/plugins/effects/index.ts`.
An effect can provide any of:

- `filter(params, env)` → a CSS filter string for canvas (`blur(4px)`, `sepia(0.5)`, …) — cheapest;
- `shadow(params, env)` → `{ color, blur, offsetX, offsetY }` drawn with the canvas shadow API;
- `postDraw(ctx, params, box, env)` → extra drawing over the clip content in its local box (see `vignette.ts`);
- `spread(params, env)` → how many device pixels the effect can bleed outside the content (for layer bounds);
- `layer(ctx, rect, params, env)` → works on the clip's finished pixels: `ctx` is the clip's isolated layer in
  device pixels, `rect` the region that holds it; `env.matrix`/`env.box` give the clip's transform and box,
  `env.scratch()` a temporary canvas (release it). On a group it receives the whole scene. See `glow.ts`
  (blurred copy added with `'lighter'`), `pixelate.ts`, `rgb-split.ts`, `grain.ts` (deterministic noise
  from `env.frame` and a seed), `motion-blurs.ts`;
- `offset(params, env)` → `{ dx, dy, rotate }` added to the clip's transform (see `shake.ts`): moves the
  clip, or a whole scene when used on a group.

```ts
// src/plugins/effects/tint.ts
import type { EffectDef } from '../../core/plugin-types.ts';
import { animColor, animNum } from '../../core/schema-parts.ts';

const tint: EffectDef = {
  name: 'tint',
  description: 'overlay a color on the clip; amount 0..1',
  params: { color: animColor().default('#ff8800'), amount: animNum('0..1', 0, 1).default(0.3) },
  postDraw(ctx, p, box) {
    ctx.globalAlpha *= p.amount;
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = p.color;
    ctx.fillRect(0, 0, box.w, box.h);
  },
};
export default tint;
```

Animatable params (`animNum`, `animColor`, `anim(...)`) are evaluated at the clip-local time
before your function is called, so `p.amount` is always a plain number.

## Add a GPU (shader) transition or effect

New file `src/plugins/transitions/gl/<name>.ts` or `src/plugins/effects/gl/<name>.ts` + one export
line in that folder's `index.ts`:

```ts
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

export default glEffect({
  name: 'tintShadows',
  description: 'pushes a color into the shadows',
  category: 'color',
  params: {
    color: P.color('color for the shadows', '#204060'),
    amount: P.num('strength', 0.5, 0, 1),
  },
  glsl: `
uniform vec4 color;
uniform float amount;
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  float w = (1.0 - ave_luma(c.rgb)) * amount;
  c.rgb = mix(c.rgb, c.rgb * color.rgb * 2.0, w);
  return ave_premul(c);
}`,
});
```

`P.num / P.int / P.bool / P.color / P.pick / P.vec2` declare type, range, default and description in
one place (validation, `ave list`, docs, editor sliders). Each param reaches the uniform of the same
name (enums as their index, colors as straight RGBA, positions with y up). Multi-pass effects give
`passes: [{ glsl, scale, name }]`. Conventions, built-in uniforms and helpers: [shaders.md](shaders.md).
Then `node scripts/gen-fx-docs.ts` (docs table) and `node scripts/fx-overview.ts` (look at it).

## Add a text animation

New file `src/plugins/text-animations/<name>.ts` + one export line in its `index.ts`.

```ts
const drop: TextAnimationDef = {
  name: 'drop',
  description: 'characters fall into place',
  unit: 'char',                     // 'block' | 'line' | 'word' | 'char'
  params: { height: z.number().default(120) },
  defaultDuration: 0.7,
  defaultEase: 'easeOutBounce',
  apply({ progress, index, count, ease, params }) {
    const u = stagger(progress, index, count, 0.6);     // from src/core/text-anim-util.ts
    return { opacity: u > 0 ? 1 : 0, dy: -(1 - ease(u)) * params.height };
  },
};
```

`apply` returns a `UnitStyle` (`opacity`, `dx`, `dy`, `scale`, `rotate`, `blur`, `visible`) for one
unit. `progress` runs 0→1 for `animIn` and 1→0 for `animOut`, so one function serves both.
`unit: 'block'` styles are applied to the whole clip transform (cheapest); per-unit styles are
applied per glyph. Optional `durationFor(params, unitCount)` derives a default duration (see `typewriter.ts`).
`unitFrom(params)` lets a parameter choose the unit (`custom` has `"unit": "word"`), `apply` also
receives the clip-local `time`, and a per-character style may return `char` to draw a different glyph
in the same slot (`scramble` uses it). All of these live in `advanced.ts`.

## Add an easing

New file in `src/plugins/easings/` exporting one `EasingDef` (`{ name, description, fn }`) or an
array of them, plus one export line in `index.ts`. `fn(0)` must be 0 and `fn(1)` must be 1 (a unit
test checks every registered easing).

## Add a clip type

New file `src/plugins/clip-types/<name>.ts` + one export line. A clip type declares its full zod
schema (spread `visualBase()` for the common transform/opacity/filters/transition fields), which
track type it lives on, how its box size is found (`defaultSize: 'canvas' | 'required' | 'measured'`),
whether it draws in one canvas operation (`singleDraw`), and a `draw(ctx, clip, local, box, env)` that
paints into the box `(0,0)-(box.w, box.h)` with the transform and opacity already applied.
Media it needs must be declared in `needs()` so the exact frames/images are loaded before drawing
(see `video.ts`, `image.ts`). `shape.ts` is the smallest complete example.

New clip types work inside groups, with styles/constants and in `ave layout` without extra code:
timing (`start`/`end` incl. the group-relative forms) comes from `clipBase()`/`visualBase()` and is
resolved centrally, and styles/constants are expanded before your schema sees the clip. Optional:
`ink(clip, env)` returns the area actually painted (box coordinates) when it is much smaller than the box
(text does this), so `ave layout` checks overlaps on what is visible. `group.ts` is a registered clip
type too, but its children are handled by `src/core/validate.ts`, `resolve.ts` and the renderer.

Every clip type automatically supports masks, motion blur, the 3D tilt, `repeat` and time
expressions — they are applied around `draw()` by the renderer and resolver. For drawing with your own
code *without* writing a plugin, use a [module clip](modules.md) in the project instead.

## External runtime plugins (`ave plugin`)

Workflows that live outside ave's dependency-free MIT core (transcript analyzers, domain-specific editing
helpers, or tools with optional downloaded model weights) can be packaged as **external runtime plugins**.

A plugin folder contains an `ave-plugin.json` manifest validated with Zod (`src/core/ext-plugins.ts`):

- `name`, `version`, `description`, `license`, `aveVersion` (semver compatibility check)
- `entry`: relative path to the plugin's ESM module (confined strictly inside the plugin directory)
- `capabilities`: subset of `commands`, `analyzers`, `transforms`, `models`
- `commands`: declared CLI subcommands exposed through `ave plugin run <name> <action> [args...]`
- `models`: optional upstream model descriptors (`id`, `url`, `sha256`, `license`, `upstream`, `optional`)

Discovery order (`src/server/plugin-host.ts`): built-in optional plugins under `<repo>/plugins/` (such as
`plugins/speech-interview/`), user plugins under `.ave/plugins/`, and explicit entries in `ave.config.json`
(`"plugins": { "dir", "allowModelDownload", "entries" }`).

Model downloads are opt-in and verifiable: `ave plugin models <name> --download` fetches weights into
`.cache/models/<plugin>/<modelId>/`, checks SHA-256 checksums before moving into place, supports
`--dry-run` and `--offline` (`AVE_PLUGIN_MODEL_DOWNLOAD=0`), and records attribution in `LICENCES.json`
(also surfaced by `ave licenses`).

## Where things live

```
ave.mjs                     CLI entry (node ave.mjs …)
src/core/                   isomorphic: expand (styles/constants), validate (per node), schema, resolve
                            (groups, sequences), timeline, keyframes, loudness (BS.1770, limiter),
                            layout checks, contact-sheet picks, time, color
src/plugins/<registry>/     plugins (one file each) + index.ts registration lines
src/render/                 canvas renderer (renderFrame, groups), text layout (plain + rich), layout
                            boxes + debug overlay, waveform drawing, I420 conversion
src/web/                    browser entries: headless render page API, preview UI, media loading
src/server/                 local HTTP server, ffprobe, frame extraction (HDR tone mapping, VP9 alpha,
                            seek fallback), audio mix + master stage + analysis, cache, bundling, Chrome
src/cli/                    commands
test/                       node:test unit tests (npm test)
scripts/                    asset generators (make-test-assets, make-edge-assets), acceptance checks,
                            check-media (media robustness), frame-hashes (backward-compatibility proof)
```
