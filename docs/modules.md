# Module clips: your own code as a layer (2D canvas, WebGL, three.js)

A `module` clip runs an ES module from your project folder for every frame. Whatever it draws is
composited like any other layer: position, scale, rotation, opacity, fades, blend modes, filters,
masks, transitions, group clipping and motion blur all apply.

```jsonc
{ "id": "hero", "type": "module", "src": "scenes/phone.mjs", "start": 0, "duration": 6,
  "size": [1920, 1080],                       // the layer box (default: the canvas)
  "params": {                                 // anything you like, passed to the module
    "color": "#4cc9f0",
    "spin": [{ "t": 0, "v": 0 }, { "t": "end", "v": 360, "ease": "easeInOutCubic" }]   // keyframed: evaluated per frame
  },
  "pixelRatio": 1 }                           // canvas resolution multiplier (2 = supersampled)
```

Example: [`examples/module-cube/`](../examples/module-cube) (a lit cube in plain WebGL2 with a colour
and a keyframed `spin` parameter).

## The module

```js
// scenes/phone.mjs
import * as THREE from 'three';                  // bare imports: node_modules found from the module's folder upwards
import { makeLights } from './lib/lights.mjs';   // relative imports: fine (also .ts, .glsl/.vert/.frag as text)

export async function init(ctx) {               // optional; awaited once per clip before the first frame
  const renderer = new THREE.WebGLRenderer({ canvas: ctx.canvas, context: ctx.getContext('webgl2'), antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);           // transparent background: layers below show through
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, ctx.width / ctx.height, 0.1, 100);
  const tex = await new THREE.TextureLoader().loadAsync(ctx.url('textures/screen.png'));   // files next to the module
  makeLights(THREE, scene);
  return { renderer, scene, camera, tex };       // returned object = ctx.state in every later call
}

export async function render(ctx) {              // every frame; may be async: the frame is captured after it resolves
  const { renderer, scene, camera } = ctx.state;
  renderer.setSize(ctx.width, ctx.height, false); // the size can change (preview playback renders smaller)
  camera.aspect = ctx.width / ctx.height;
  camera.updateProjectionMatrix();
  camera.position.set(0, 0, 8 - ctx.time);       // depend on ctx.time / ctx.frame / ctx.params only
  renderer.render(scene, camera);
  // or: return someCanvasOrImageBitmap  (instead of drawing into ctx.canvas)
}

export function dispose(ctx) {}                  // optional (project reloaded in the preview)
```

### `ctx`

| field | meaning |
|---|---|
| `canvas` | the canvas to draw into; create a `'2d'`, `'webgl2'` or `'webgl'` context on it (or use `getContext`) |
| `getContext(type, attrs?)` | creates the context: `'2d'` on the CPU raster path like the rest of the renderer (same pixels on every machine); `'webgl2'`/`'webgl'` with `preserveDrawingBuffer`, `antialias`, `alpha`, premultiplied alpha |
| `width`, `height` | canvas size in pixels = box × render scale × `pixelRatio` (half size in `--preview` renders, display size while the preview plays) |
| `scale` | canvas pixels per project pixel; `boxWidth`, `boxHeight`: the box in project pixels |
| `frame`, `time` | position inside the clip: frame number (fractional for motion-blur sub-samples) and seconds |
| `duration`, `durationFrames`, `fps` | clip length, project frame rate |
| `projectFrame`, `projectTime` | position on the project timeline |
| `params` | the clip's `params`; keyframe arrays are already evaluated at this time |
| `state` | per-clip object that persists between calls (`init`'s return value is merged into it) |
| `random(seed?)` | deterministic random stream (mulberry32) for this clip and seed: `const r = ctx.random(7); r()` |
| `hash(...keys)` | deterministic number in [0, 1) for any keys, e.g. `ctx.hash(ctx.frame, i)` for per-frame noise |
| `url(path)` | URL of a file relative to the module (textures, HDR environment maps, fonts, models); limited to the project folder and the module's folder |
| `exact` | `false` while the preview is playing (you may skip expensive work) |
| `clipId` | the clip's id |
| `warn(message)` | report a problem: printed once per clip as `warning: module clip "x" (file): message` by `frame`, `render` and `ave check`, and shown in the preview's console |
| `fonts` | the project's fonts (`"fonts"` and `"fontMap"`): `[{family, url, weight, style}]`; load them yourself, e.g. `new FontFace(f.family, `url(${f.url})`)` |
| `features` | experimental Chrome capabilities on for this project (`"browser": {"features": [...]}`), e.g. `['html-in-canvas']` |

Each clip gets its **own instance** of the module (module-level variables are per clip, two clips
can use the same file). Calls are strictly sequential per clip, in frame order within a batch.

`ave render` runs several workers (separate headless Chromes); **each worker initializes its own copy**
of every module clip and renders batches of 8 consecutive frames — so `init` runs once per worker,
and a scene that takes 1 GB of GPU memory takes 1 GB per worker. With module clips the default is 2
workers; `--parallel 1` uses the least GPU memory.

**Lost WebGL context.** If the GPU drops a module's context (out of GPU memory, driver reset, GPU
process crash), nothing is drawn but nothing throws either. The tool watches for it: the module is
re-initialized on a fresh canvas (new instance, `init` again) and the frame rendered again, with a
warning `module clip "x": WebGL context lost before clip frame 20 …; re-initializing the module`. If it
is lost again right away, the render stops with the clip, module file, frame and advice — never with
black frames.

## Options for third-party engines

A module can declare options as **exports** (or the clip can set the matching field):

| export | clip field | effect |
|---|---|---|
| `export const canvas2d = 'cpu'` | `"canvas2d": "cpu"` | every 2D canvas created in the page from then on rasterizes on the CPU (`willReadFrequently`), like the renderer's own canvases. Third-party Canvas2D code otherwise gets GPU canvases that Chrome moves between GPU and CPU by heuristics — the pixels then depend on what was rendered before (the main cause of order-dependent ±1 differences). Harmless for the renderer. |
| `export const sequential = true` | `"sequential": true` | for engines with history: the clip's frames are rendered **in time order** in every worker. When a worker (or the preview) is asked for a later frame, the frames in between are rendered first ("pre-roll", not shown); going back starts the clip over (a fresh instance, `init` again). `ave render` then gives each worker one contiguous part of the film, so it pre-rolls at most once, at its start. Cost: the pre-roll (up to the clip's length per worker; in the preview, every backwards jump). |
| — | `"gpu": false` | the module draws only on 2D canvases (no WebGL): its canvases rasterize on the CPU (as with `canvas2d: 'cpu'`), its frames are copied without a GPU read-back, and when every clip of that module file says so the film gets as many render workers (and `ave preview` prewarms as many browsers) as one without module clips — 4 instead of 2. A module that does use WebGL must not set it. |
| `export const requires = ['html-in-canvas']` | — | the project must enable these capabilities (`"browser": {"features": [...]}`); otherwise `init` fails with a message that says which line to add |

Project fields that go with them (docs/schema.md):

- `"browser": {"features": ["html-in-canvas"]}` — headless Chrome is started with the capability
  (`--enable-blink-features=CanvasDrawElement`); one browser per combination of features. Extra
  Chrome flags for every browser of the tool: `AVE_CHROME_ARGS` (space-separated). Chrome honours
  only the last `--enable-features` / `--disable-features` / `--enable-blink-features` flag: the tool
  merges all of them (its own, the features', `AVE_CHROME_ARGS`) into one each.
- `"network"`: requests to anything but the local server are **reported** as warnings by default
  (`warning: network: a page requested https://… (host …)`), **blocked** with `"offline"` (no host name
  but the local server resolves; blocked requests are reported too), or allowed silently with `"allow"`.
- `"fontMap": {"Poppins": "fonts/Poppins-Regular.ttf", "Inter": [{"src": "fonts/Inter.ttf", "weight": "100 900"}]}`
  — a family that code asks for by name (a Google Font of an HTML document, an engine's font list)
  served from a local file: it becomes a project font of that family (`ctx.fonts`, HTML clips, text
  clips can use it).

Files next to the module (`ctx.url(path)`, `/mod/<id>/file?p=…`) are served with their real MIME
types (`.js`/`.mjs` as JavaScript, `.css`, `.json`, `.wasm`, `.html` …), so `<script src>`, module
`import`s, stylesheets and `WebAssembly.instantiateStreaming` accept them.

**Determinism self-check: `ave check <project>`** renders sample frames (24 spread over the film plus
the first, second, middle and last frame of every module/HTML clip) in two separate Chrome
processes — one in time order, one shuffled — and compares the whole frame and every module/HTML
clip's picture. Differences name the clip and the frames; exit code 1 when anything differs:

```
checked 40 frames at scale 1 in two separate browsers (one in time order, one shuffled) in 9.2s
clips drawn by code: "title" (html, html/title.html), "engine" (module, engine/clip.mjs)
NOT deterministic: 3 of 40 frames differ
  clip "engine" (module, engine/clip.mjs): 3 frame(s) differ: 160, 171, 199
```

## Rules (determinism is the module's job)

The tool renders each frame by calling `render` with that frame's time and captures the canvas when
the promise resolves. To get the same picture in the preview, in `ave frame` and in `ave render`:

- **Never** use `Date.now()`, `performance.now()`, `requestAnimationFrame`, `setTimeout`-based
  animation, `Math.random()`, or three.js `Clock`/`AnimationMixer.update(delta)` with real deltas.
  Compute everything from `ctx.time` / `ctx.frame` (e.g. `mixer.setTime(ctx.time)`), and random values
  from `ctx.random(seed)` / `ctx.hash(...)`.
- Do not assume frames arrive in order or one by one: a render may start at any frame, the preview
  jumps around. Make `render(ctx)` a pure function of `ctx` (cache what you like in `ctx.state`).
- Finish drawing before `render` resolves. The tool copies the canvas immediately after it resolves
  (so a WebGL drawing buffer is never read after the browser cleared it); with `getContext()` the
  buffer is also preserved.
- Wait for your assets in `init` (or in `render`), not in a callback the tool does not know about.
- Use a transparent clear colour if layers below should show through.

## GPU

Projects with module clips run headless Chrome **with the GPU** (WebGL through ANGLE/Direct3D 11 on
Windows); all other projects keep the GPU off, so their pixels never depend on it. Check with
`node ave.mjs gpu`:

```
projects with module clips   AVE_GPU=hardware  HARDWARE  ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (0x00002216) Direct3D11 vs_5_0 ps_5_0, D3D11)
all other projects           AVE_GPU=off       software  ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)
```

`AVE_GPU=software` forces SwiftShader (slower, but the same pixels on every machine);
`AVE_GPU=hardware` is the default. Measured with `ave render` on this machine (RTX 3080, other load
running, so absolute times are high):

| project | `AVE_GPU=hardware` | `AVE_GPU=software` |
|---|---|---|
| `examples/module-cube` (4 s, 1280×720, 1 WebGL cube) | 14.1 s | 22.0 s |
| three.js torus knot, PBR material (2 s, 960×540) | 9.4 s | 17.7 s |

In both modes a module's output is copied into the renderer through `getImageData`/`putImageData`,
never by drawing the GPU canvas into the renderer's 2D canvases (that would move them onto the GPU
and change how gradients and text are rasterized), so the rest of the frame is pixel-identical with
and without module clips. GPU output is deterministic on one machine (same GPU, driver and
Chrome); across machines WebGL pixels may differ slightly. The preview runs in your normal Chrome,
which also uses the GPU.

## Checks and errors

- `validate`: the file exists and **bundles** (syntax errors and unresolved imports are reported with
  `file:line:col`), and it exports a function named `render` (`init`/`dispose` optional):
  ```
  error: tracks[0].clips[1].src: module "scenes/phone.mjs" must export a function render(ctx) (see docs/modules.md); it exports: init, draw
  ```
- When `init` or `render` throws, `frame`/`render` stop with the clip, the module path, the frame,
  the message and the **original** stack (mapped back from the bundle through its source map):
  ```
  error: module clip "knot" (E:\…\scenes\three-scene.mjs) failed in render() at clip frame 10 (project frame 40): deliberate failure at frame 10
  Error: deliberate failure at frame 10
      at explode (E:\…\scenes\three-scene.mjs:34:9)
      at Object.render (E:\…\scenes\three-scene.mjs:28:62)
  ```
- Preview: the module file and every source file it imports are watched; saving one rebuilds the
  bundle and re-initializes the clip (`reloaded: module source changed: scenes/phone.mjs`). Paused
  frames are exact; while playing, each module renders as fast as it can and the latest picture is
  shown.
