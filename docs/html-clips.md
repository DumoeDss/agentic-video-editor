# HTML clips: HTML / CSS / SVG + animation as a layer

An `html` clip shows a document — markup, CSS, SVG, and script such as a GSAP timeline — as an
ordinary layer: position, scale, opacity, blend modes, effects, masks, transitions, groups and
adjustment layers apply to it like to any clip. Every frame the document is **put at the clip
time** and turned into pixels, so the same frame is the same picture in the preview, in `ave frame`
and in `ave render`, in any order and in any worker.

```json
{ "id": "title", "type": "html", "src": "html/title.html", "start": 0, "duration": 4,
  "vars": { "title": "光影之间 Between Light", "accent": "#ffb86b" } }
```

Inline, without a file (`css` and `js` are added to the markup):

```json
{ "id": "live", "type": "html", "start": 4, "duration": 4,
  "html": "<div class=\"badge\">LIVE</div>",
  "css": ".badge { … animation: pulse 1s infinite alternate } @keyframes pulse { … }" }
```

Examples: `examples/e10-html.json` with `examples/html/title.html` (mixed Chinese/English title,
GSAP + SplitText + DrawSVG), `lower-third.html` (GSAP, `window.__timelines`) and `chart.html` (its own
seek function, animated values).

| field | default | meaning |
|---|---|---|
| `src` / `html` | one of them | an `.html` file (relative to the project file) or inline markup (a fragment or a whole document) |
| `css`, `js` | – | added to an inline `html` |
| `driver` | `"auto"` | how the document is put at the clip time, see [drivers](#drivers) |
| `vars` | – | values for the variables the document declares, see [variables](#variables) |
| `raster` | `"auto"` | `"foreignObject"`, `"htmlInCanvas"` (or `"auto"`: HTML-in-Canvas when the project enables it), see [rasterizers](#rasterizers) |
| `size` | the canvas | the layout box in CSS pixels (= project pixels) |
| `allowRemote` | `false` | allow `http(s)://` resources (off: clips render offline) |
| `seed` | the clip id | seed of the clip's `Math.random` |
| `pixelRatio` | `1` | render resolution multiplier (2 = supersampled) |
| `sequential` | `false` | render the clip's frames in time order (documents with history; see modules.md) |

## The document

Any HTML: a fragment (`<div>…</div><style>…</style><script>…</script>`) or a full document. The page
is transparent; `html, body` fill the box. Relative URLs (images, stylesheets, fonts, scripts) are
files next to the HTML file; nothing may come from the network unless `allowRemote` is set. GSAP
loaded from a CDN (`<script src="https://cdn.jsdelivr.net/npm/gsap@3…/dist/gsap.min.js">`, also its
plugins) is recognized and replaced by the tool's own GSAP — nothing is downloaded.

**When things run.** The document's scripts run **after** it has loaded and after the fonts it names
in its CSS are loaded (so text can be measured and split correctly), in document order. Handlers for
`DOMContentLoaded` / `load` run too (the events are replayed after the scripts). `window.ave` is
there from the start:

| `ave.…` | meaning |
|---|---|
| `vars` | the variables' values (numbers follow their keyframes every frame) |
| `time`, `frame` | the clip time of the frame being drawn |
| `duration`, `fps`, `width`, `height`, `clipId` | the clip |
| `timeline(tl)` | register a GSAP timeline that follows the clip time (returns it) |
| `onSeek((t, vars) => …)` | register a function called with the clip time every frame |
| `warn(message)` | report a problem (shown by `render`, `check` and the preview) |
| `format(v, { decimals, separator, prefix, suffix })` | a number as text: fixed decimals, thousands separator (`true` = `,`, or the character), prefix / suffix |
| `counter(el, options)` | an object whose `value` writes `format(value, options)` into `el` (a selector or element): tween it with GSAP, see [recipes](#deterministic-recipes) |
| `ease(name, p)` | one of the tool's easings (`ave list easings`) at `p` (0..1): the same curves keyframes use |
| `progress(t, start, duration, ease?)` | 0..1 of an animation from `start` lasting `duration` seconds at clip time `t`, eased (default `easeOutCubic`) — motion without a library: `ave.onSeek((t) => el.style.opacity = ave.progress(t, 0.2, 0.6))` |
| `lerp(a, b, p)` | `a + (b − a) · p` |
| `fit(target, { within, margin, min })` | keep texts inside: each element (a selector, an element or a list) gets a smaller font size — at most down to `min` × its size (0.6) — until its text lies inside the frame minus `margin` (default 5 % of the width), or inside the content box of its `within` ancestor; a text still too wide then wraps. Call it once after the layout is set: `ave.fit('[data-ave-text]')`, `ave.fit('.card .label', { within: '.card' })`. Returns the smallest factor used |

`<span data-ave-counter="to">` counts without a script: `to` is a number or a number var;
`data-ave-from` (default 0), `data-ave-start` (s, default 0), `data-ave-duration` (s, default 1),
`data-ave-ease` (an easing of `ave list easings`, default `easeOutCubic`), `data-ave-decimals` (default:
those of `to`), `data-ave-separator` (empty = `,`), `data-ave-prefix`, `data-ave-suffix`. It is set every
frame before the drivers seek, so it works with every driver.

## Drivers

A driver puts the document at the clip time. `ave list html-drivers` lists them; the registry is
`src/plugins/html-drivers/` (one file per driver, one line in `index.ts`).

| driver | when | what it does |
|---|---|---|
| `gsap` | `"auto"` picks it when the document uses GSAP | loads GSAP into the clip (`gsap` and the plugins the code names: SplitText, DrawSVGPlugin, MorphSVGPlugin, MotionPathPlugin, TextPlugin, ScrambleTextPlugin, CustomEase …), stops GSAP's ticker, and every frame puts the clip's timelines at the clip time |
| `css` | `"auto"` for documents without GSAP | CSS animations and Web Animations (`element.animate`) are paused and set to the clip time |
| `custom` | `"auto"` when the document registers a seek function and uses no GSAP | the document positions itself: `ave.onSeek((t, vars) => …)` or `window.__seek = (t) => …` |
| `hyperframes` | `"auto"` for documents converted by `ave import hyperframes` (`<meta name="ave-runtime" content="hyperframes">`) | GSAP as above plus what the hyperframes runtime gives a composition: its eases, nested `window.__timelines`, `data-start`/`data-duration` visibility, the `hf-seek` event, `window.__hyperframes` — see [hyperframes.md](hyperframes.md) |

CSS / Web Animations pinning and `ave.onSeek` functions are active for **every** clip, whatever the
driver (otherwise CSS animations would run on the wall clock).

**Which GSAP animations follow the clip time:** timelines registered with `ave.timeline(tl)` or in
`window.__timelines = { id: tl }` (the convention of hyperframes compositions); otherwise every
**paused** top-level timeline (`gsap.timeline({ paused: true })`); otherwise — when nothing is paused
or registered — every top-level animation, from its own start. Anything outside is **frozen** at its
start, with a warning.

**GSAP is replaceable.** It is an optional npm dependency, loaded only into the iframes of clips that
use it (never into the tool's own pages). Without it — `AVE_GSAP=off`, `npm install --omit=optional`,
or the `gsap` line removed from `src/plugins/html-drivers/index.ts` — everything else works and a
clip that uses GSAP fails validation:

```
error: tracks[1].clips[0].src: html/title.html needs the "gsap" driver (it uses gsap), but GSAP is turned off (AVE_GSAP=off): clips that use GSAP cannot be rendered in this setup
```

GSAP's license is **not open source**: see THIRD_PARTY_NOTICES.md before distributing the tool.

## Fonts

`ave validate` warns when a `font-family` stack of the document has no family that this machine
provides — the project's `fonts` / `fontMap`, the document's own `@font-face`, or a font installed on
the system (read from the system font folders, cached in `<cache>/system-fonts.json`): the text would be
drawn with a fallback font. A stack is fine when one of its named families is there
(`"Helvetica Neue", Arial, sans-serif` on Windows: Arial); a stack of generic families only
(`system-ui, sans-serif`) is never reported. The warning names the family and the line, and the
`fontMap` entry that would provide it.

## Determinism rules

What the clip runtime does for you, and what remains the document's job:

| problem (measured in the spike, REPORT.md §1.1) | what the runtime does | check |
|---|---|---|
| `Math.random`, `gsap.utils.random`, `stagger: { from: "random" }`, `"random(…)"` differ per page / worker | `Math.random` is a seeded stream (seed = clip id or `seed`), seeded before the scripts run and again before every frame | `ave check` |
| GSAP initializes a tween on its first render: random/function-based values would depend on which frame was rendered first | **warm-up**: right after the scripts, every timeline is played to the clip end and back once, with the clip's seed | `ave check` |
| tweens outside the timeline run on the wall clock | GSAP's ticker is stopped before the document runs; animations outside the clip's timelines stay frozen at their start | warning: `N GSAP animation(s) are outside the clip's … timeline(s) and stay frozen` |
| CSS transitions interpolate on the wall clock | `transition: none !important` on everything | – |
| CSS animations / Web Animations run on the wall clock | paused and set to the clip time every frame | – |
| `seek(t)` skips callbacks; other ways of seeking depend on the order | every frame: rewind to 0 **without** callbacks, then play to `t` **with** callbacks; at t = 0 to 1e-6, so a zero-length `tl.set()` at 0 always applies | – |
| text measured before its font loaded (SplitText …) | the fonts the document names are loaded before its scripts; text that needs a font that is still loading is waited for before drawing | warning when a named font is missing |
| `repeatRefresh` re-randomizes in rendering order | – (cannot be fixed) | warning (static and at run time): remove it |
| callbacks (`onStart`, `onUpdate`, `call()`) that change the page: what they write stays at the last value, also before their tween starts | – | warning in `validate` (with the lines) and at run time, with the replacement: see [recipes](#deterministic-recipes) |
| `requestAnimationFrame` | never fires | warning |
| `setTimeout` / `setInterval`, `Date.now()`, `performance.now()`, `crypto.getRandomValues` | – | warnings with the line |
| 2D canvases inside the document move between GPU and CPU | every 2D canvas in a clip rasterizes on the CPU | – |

Not detectable, so: **anything a script computes must depend only on the clip time and the vars** —
not on what was drawn before, the frame rate of the machine, the network, or the wall clock. Run
**`ave check <project>`** after writing a document: it renders sample frames in two separate
browsers (in order / shuffled) and names the clip that differs.

## Deterministic recipes

How to write the usual motion so that every frame is the same whatever was rendered before it (all
checked by `ave check`). The rule behind them: **everything on screen must be a tween value of the
timeline at that time** — never something a callback wrote.

**Why callbacks go wrong.** Every frame, the timeline is rewound to 0 *without* callbacks and played
forward to the frame *with* them (and once, before the first frame, to the clip end: the warm-up).
Going back never undoes what a callback wrote. So `tl.to(obj, { n: 42, onUpdate: () => el.textContent = obj.n })`
shows the *final* number already on the frames before the count starts. `validate` warns about every
callback (with its line) and says this.

**A number counting up** — three ways, all tween values:

```js
// GSAP's own textContent tween (integers, or snap to the decimals you want)
tl.fromTo('#n', { textContent: 0 }, { textContent: 1240, duration: 1.2, snap: { textContent: 1 } }, 0.5);
// fixed decimals, thousands separator, prefix / suffix: ave.counter (also with snap-free easing)
tl.fromTo(ave.counter('#n', { decimals: 2, separator: ',', suffix: ' s' }), { value: 0 }, { value: 1.11, duration: 1 }, 0.5);
```

```html
<!-- no script at all: counts from data-ave-from (default 0) to a number or a number var -->
<span data-ave-counter="ours" data-ave-decimals="2" data-ave-separator data-ave-prefix="$"
      data-ave-start="0.9" data-ave-duration="1" data-ave-ease="easeOutCubic"></span>
```

`textContent` + `snap: { textContent: 0.01 }` shows `0` instead of `0.00` (the number of digits jumps):
use `ave.counter` / `data-ave-counter` when the digits must stay fixed. `ave.format(v, { decimals,
separator, prefix, suffix })` formats a number the same way in your own code. A `data-ave-counter`
whose target is a var follows the var's keyframes.

**Switching a text or a state at a time:** `tl.set(el, { textContent: 'Live' }, 2)`, `tl.set(el,
{ className: 'card on' }, 2)` — not `tl.call(() => …)`.

**Characters / words appearing one after another:** `SplitText.create(el, { type: 'chars' })` (the
fonts are loaded before your script runs, so the split measures the real font), then
`tl.from(split.chars, { opacity: 0, y: 20, stagger: 0.04 })`. Bind the text with `data-ave-text` so a
var change is split correctly.

**Loops** (a pulsing dot, a rotating ring): inside the paused timeline, `tl.to(dot, { scale: 1.3,
duration: 0.5, repeat: 7, yoyo: true }, 0)` — or a CSS animation (`animation: pulse 1s infinite
alternate`, put at the clip time automatically). Give a finite `repeat` that covers the clip: an
infinite one has no length, and the clip's animation length cannot be checked.

**Random staggers / random values:** `stagger: { each: 0.05, from: 'random' }`, `gsap.utils.random(-30, 30)`,
`Math.random()` are fine — seeded per clip (`"seed"` on the clip changes the pattern). Never
`repeatRefresh` (re-randomizes in rendering order).

**Never:** `requestAnimationFrame` loops, `setInterval`, `Date.now()` / `performance.now()` for motion,
animations created outside the timeline (`gsap.to` at top level next to a paused timeline: frozen),
reading layout in a callback and writing it back.

## Rasterizers

| | `foreignObject` (default) | `htmlInCanvas` |
|---|---|---|
| needs | any Chrome | `"browser": {"features": ["html-in-canvas"]}` (Chrome's CanvasDrawElement; started with it by the tool) |
| how | the body is cloned (images and `<canvas>` contents inlined as data: URIs, values of running CSS/Web Animations written into the clone) and drawn as an SVG `<foreignObject>` image with the document's CSS (url()s and the fonts **in use** inlined) | Chrome paints the document itself (`drawElementImage`) into a CPU canvas |
| shows | HTML, CSS, SVG, images, 2D/WebGL canvases (as pictures) | everything Chrome paints (incl. animated pseudo-elements) |
| limits | animations of `::before` / `::after` are not shown (warning); web fonts are embedded in every frame (large CJK fonts make it slow — prefer installed fonts or subsetted files) | experimental Chrome API (may change); the document's body content is placed inside the canvas — `<canvas content="drawable">` with a `drawable` child, or `<canvas layoutsubtree>` in a Chrome from before that rename, picked by what the browser has (selectors like `body > .x` do not match) |

A `htmlInCanvas` clip falls back to `foreignObject` with a warning when the project does not enable the feature
(`HTML-in-Canvas is not enabled for this project …`) or the browser has no HTML-in-Canvas (`… is not available in this
browser …`). Chrome 157 has HTML-in-Canvas even without the flag; ave still uses it only for projects that enable it,
so a project is drawn the same way in every Chrome. `ave doctor` says whether it works here and which markup this
Chrome takes. **The
preview** runs in your own Chrome, which normally lacks HTML-in-Canvas: for such projects paused
frames are rendered by the headless renderer (the warm daemon) and shown in the preview — exactly
the exported frame, ~0.2–0.5 s per new frame — while playback shows the `foreignObject` version.
Projects without `htmlInCanvas` clips are drawn in the preview itself (same Chrome build: the same
pixels as the export).

## Variables

A document declares its variables in a JSON block:

```html
<script type="application/json" data-ave-vars>
{ "title":  { "type": "text",   "default": "Hello", "description": "the headline" },
  "accent": { "type": "color",  "default": "#ff7ab6" },
  "value":  { "type": "number", "default": 42, "min": 0, "max": 100 },
  "logo":   { "type": "image",  "default": "logo.png" },
  "dark":   { "type": "bool",   "default": false },
  "unit":   { "type": "text",   "default": "letter", "options": ["letter", "word"], "label": "Split unit" } }
</script>
```

`"options"` (text vars) lists the only values allowed (the inspector shows a choice); `"label"` is
the name the inspector shows; `"description"` its tooltip.

The clip gives values in `"vars"`; **numbers can have keyframes** (`"value": [{"t": 0, "v": 10}, {"t": 2, "v": 80}]`)
unless declared `"animatable": false`. The document reads them as:

- CSS custom properties on `<html>`: `var(--accent)`, `var(--value)` (a number), `var(--title)` (a quoted string), `var(--logo)` (`url("…")`);
- bindings: `<h1 data-ave-text="title">` gets the text before the scripts run (so SplitText splits the real text), `<img data-ave-src="logo">` the image;
- `ave.vars.title` in scripts, and the `vars` argument of `ave.onSeek`.

Image values in the project are paths relative to the project file; defaults in the document are
relative to the HTML file. Validation checks names (did-you-mean), types, ranges and colors:

```
error: tracks[0].clips[0].vars.titel: t.html declares no var "titel" (did you mean "title"?); its vars: title, accent, value, logo
error: tracks[0].clips[0].vars.value: var "value" (number, t.html:14): 11 is above its maximum 10
```

In the editor (`ave preview`) the inspector of an HTML clip lists the variables: text fields write
the file while you type (the picture follows ~0.3 s later), colors, images and bools on change,
numbers with a slider and ◆/◇ keyframe buttons.

## Isolation

Each HTML clip runs in **its own iframe** (same origin as the page): its own document, CSS, global
variables, GSAP instance and timelines. Two clips with the same class names, the same global
variable names or the same file do not affect each other (checked by the acceptance test). An edit
in the editor keeps the clips it does not change running.

## Checks and errors

`validate` (static): the file exists; every script parses (`file:line`); local files it references
exist; remote resources are errors unless `allowRemote` (each with its line); font stylesheets from
Google Fonts are dropped when the project provides the families (`fonts` or `fontMap`), errors
otherwise; the driver exists and its library is available; vars as above; the determinism warnings
above.

At run time, errors name the clip, the frame and the place in the document:

```
error: HTML clip "chart" (E:\…\html\chart.html) failed in render() at clip frame 36 (project frame 291): seek: html/chart.html:43:13: TypeError: Cannot read properties of null (reading 'style')
```

## Performance

Measured with `node scripts/bench-html.ts` (1920×1080, one worker, 300 frames, three interleaved
rounds, medians; other renders were running on the machine at the same time, so absolute times are
high): the background alone **30.9 ms/frame**; with the animated full-screen title
(`examples/html/title.html`) **40.5 ms/frame (+9.6 ms)**; with a static full-screen HTML card
**32.6 ms/frame (+1.7 ms)**. Per animated frame the clip itself spends ≈0.8 ms putting the
document at the time, ≈0.4 ms cloning/serializing, ≈3 ms decoding the SVG and ≈1 ms drawing; the
rest is compositing a full-size layer. (The spike measured ≈30 ms for a 1600×640 title.)

- **Unchanged pictures are not rasterized again**: when the serialized document is the same as the
  clip's previous frame, the previous picture is reused (the static card: 1 raster in 300 frames).
- HTML clips draw straight into the picture the renderer composites (no read-back / copy).
- A clip's box is the whole canvas by default: give small elements (badges, bugs) a `size` and
  `position` so less is drawn.
- Each worker loads each HTML clip once (≈0.1–0.7 s: the document, its fonts and scripts).

**A whole render** (`node scripts/bench-html.ts` part 2, 6 s of 1080p film, default 4 workers, 2026-11-13,
other programs using 65–94 % of the CPU): a video with a clip-level GPU effect (softBlur), a 2D
color filter and two HTML overlays (chart card + lower third) takes **10.0–12.1 s ≈ 1.7–2.0 s per
second of film with warm browsers** (the render daemon keeps the workers' Chromes: every render after
the first, or after `ave preview` started; docs/cli.md "render"), against 17.7–40 s with fresh browsers
(a headless Chrome took 3–16 s to start on that machine; its shutdown 1–3 s). The frame phase is
7.7–9.8 s (≈ 45–55 ms per frame over 4 workers): the GPU effect costs one upload and one read-back of
the 1080p frame (~20 ms each), the HTML overlays ≈ 15–25 ms per frame and worker. Colour filters next
to a GPU effect run in the same GPU pass, and only the region an HTML clip covers is rasterized.
