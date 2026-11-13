# Choosing building blocks

Start native; reach for code only when native clips cannot do it. Three costs decide:
**speed** (render time), **sameness** (identical frames on every machine and every run), **editability**
(can a person change it in the editor, can you change it with one field).

| building block | use it for | speed | sameness | editability |
|---|---|---|---|---|
| native clips: `video` `image` `text` `shape` `path` `color` `gradient` | almost everything: shots, titles, captions, cards, bars, lines, backgrounds | fastest | identical (fonts: see below) | every field, in the editor too |
| `group` + `"sequence": true` | one group per scene; scenes back to back | free (a group with opacity < 1, filters or a mask is drawn as one layer: a little more) | identical | move or stretch a scene with one number |
| `styles`, `constants`, `repeat`, `bpm` / markers / `"@clip.end"` | the same look many times, colors, grids of copies, timing to music | free: expanded before validation | identical | one place to change |
| text features: `animIn`/`animOut`, `counter`, `highlight`, `underline`, rich text runs | animated words, numbers that count, emphasis | fast | identical | fields; 16 presets in the editor's library |
| transitions (`transitionIn`) | cuts between shots or scenes | 2D: fast; GPU: a few ms | identical | type + duration |
| `filters` on a clip | blur, shadow, glow, grain, looks on one clip | 2D: fast; GPU: a pass each | identical | parameters |
| `adjustment` clip | one look over everything below it (a whole-film grade, a flash) — on a track above the footage and below titles | one pass per filter over the frame | identical | one clip for the film |
| `grade` (primary / effect layers) | exposure, balance, contrast, looks — read with `ave scope` | GPU, float | identical | numbers; the editor's color page |
| `mask`, `motionBlur`, 3D tilt (`rotateX/Y`) | reveals, video inside text, real motion blur, cards turning | mask: cheap; motion blur: × samples while moving; tilt: CPU, 30–60 ms for a full frame | identical | fields |
| `comp` | a reusable piece in its own project file (a screen recording with its own titles) | as its content | identical | its own file |
| `html` clip | layouts native clips cannot do: CSS layout, SVG, rich typography; the 20 built-in title components; imported components | rasterized each frame (ms to tens of ms) | identical when it follows the rules (below); fonts must be local | its `vars` in the inspector; the rest is code |
| `module` clip | drawing by code: WebGL / three.js, particles, generative art | slowest: every render worker initializes it (GPU memory, 2 workers instead of 4) | your code's job: `ave check` | `params`; the rest is code |
| `lyricMotion` clip | animated lyric lines for a lyric video | ~20 ms a frame, CPU only | identical (checked by `ave check`) | fields; style picker in the editor |

## Notes

- **Fonts.** Text uses the fonts of the machine unless the project declares its own (`"fonts"`), so the
  same file can wrap a line differently on another system. For a fixed look — or a brand font — put the
  font files in the project: `"fonts": [{ "family": "Brand", "src": "fonts/Brand-Bold.ttf", "weight": 700 }]`.
  Chinese falls back per glyph to the system's CJK font. `validate` warns when an HTML clip asks for a
  font nobody provides.
- **Title components.** 20 ready HTML titles (opening, chapter, lower thirds, badges, data / quote /
  comparison cards, lists, credits): `ave list components`; copy the folder `presets/titles/<id>/` next to
  the project (`components/<id>/`) and give `vars` (`ave guide recipes lower-third`). The editor's library
  does the copy itself. Text animation presets: `ave list text-presets` (the fields to merge into a text clip).
- **HTML clip rules** (`ave guide ref html-clips`): animation must be a function of the clip time — CSS
  animations, a GSAP timeline, or your own `ave.onSeek(t => …)`. No timers, no wall clock, no network
  (files next to the HTML file), no GSAP callbacks that write the page. Run `ave check`.
- **Module clips** (`ave guide ref modules`): `export function render(ctx)` draws the frame for `ctx.time`; keep
  state derivable from the time, or declare `sequential`. 2D-only modules: `"gpu": false` (no GPU needed,
  4 render workers).
- **Lyric motion** (`ave guide ref lyric-motion`) needs the user's local copy of the lyric-motion engine:
  `AVE_LYRIC_ENGINE=<folder>` or `"lyricEngine"` in `ave.config.json`; `ave list lyric-looks` lists its
  styles. Without it, use text clips per line (`ave guide recipes lyric-video`).
- **Effects.** `ave list effects` / `ave list transitions` show every one with its category, engine (2d /
  gpu) and parameters (`--names`: only the names; `ave list effects softBlur`: one). Items marked `legacy` have a better replacement — use the replacement (`softWipe`
  not `wipe`, `push` not `slide`, `filmGrain` not `grain`, `lensVignette` not `vignette`, `softBlur` not `blur`).
- **Imported components**: `ave import hyperframes <name>` turns a component of the public hyperframes
  registry into an HTML clip preset (`ave guide ref hyperframes`). Most need GSAP; check the result with
  `ave check`.
