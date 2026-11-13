# Title components and text animations (标题组件 · 文字动画)

ave comes with its own presets for titles and text: **20 title components** (HTML clips: opening
titles, chapters, lower thirds, corner badges, data / quote / comparison cards, lists, credits …) and
**16 text animations** (entrances, exits and emphasis for any text clip). They are all part of ave
(MIT), written for it — no third-party designs, no web fonts, no network, no GSAP.

In the editor they fill the library's **标题组件 / Title components** and **文字动画 / Text animations**
kinds. Without the editor: `ave list components` and `ave list text-presets` (below).

Overview of every preset on dark live-action footage and on saturated graphics:
`node scripts/preset-overview.ts [outDir] [--plate real-footage.mp4]` (default `out/preset-overview`) writes
`titles-dark.png`, `titles-vivid.png`, `text-dark.png`, `text-vivid.png` (each preset on its way in and
settled) and the projects that make them. The dark footage is `--plate`, or the generated stand-in
`examples/assets/dark-plate.mp4` (`node scripts/make-test-assets.mjs`).

## Title components

Each one is a folder `presets/titles/<id>/clip.html`, registered in `src/presets/titles.ts`.

| id | 中文名 | category | length | vars (choices) |
|---|---|---|---|---|
| `title-hero` | 片头大标题 | opening | 4 s | title, subtitle, color, accent, align (center/left) |
| `title-kicker` | 眉题与主标题 | opening | 4 s | kicker, headline, color, accent, place (left/center) |
| `title-chapter` | 章节标题 | chapter | 3.5 s | number, title, caption, color, accent, place (left/center) |
| `lt-bar` | 字幕条·色条 | lower-third | 5 s | name, role, color, accent, place (left/center/right) |
| `lt-line` | 字幕条·细线 | lower-third | 5 s | name, role, color, accent, place (left/right) |
| `lt-plate` | 字幕条·底板 | lower-third | 5 s | name, role, color, accent, plate, place (left/center/right) |
| `lt-name` | 人名条 | lower-third | 5 s | name, role, color, plate, accent, place (left/right) |
| `caption-plate` | 说明字幕 | lower-third | 4 s | text, color, plate, place (bottom/top) |
| `badge-location` | 地点时间角标 | corner | 4 s | place_name, date, color, accent, corner (top-left/top-right/bottom-left/bottom-right) |
| `badge-tag` | 标签角标 | corner | 6 s | label, color, accent, plate, corner (…) |
| `watermark` | 角落水印 | corner | 10 s | mark, color, accent, strength, corner (…) |
| `progress-bar` | 进度条 | corner | 10 s | label, color, accent, thickness, place (bottom/top) |
| `card-data` | 数据卡片 | info | 5 s | label, value, decimals, prefix, suffix, note, color, accent, plate, place (left/center/right) |
| `card-quote` | 引用卡片 | info | 6 s | quote, source, color, accent, plate |
| `card-compare` | 对比卡片 | info | 5 s | title, leftLabel, leftValue, rightLabel, rightValue, unit, color, leftColor, accent, plate |
| `card-bars` | 条形数据卡 | info | 5 s | title, items ("label: value" per line, up to 6), unit, color, accent, plate |
| `list-steps` | 列表逐条出现 | list | 5 s | title, items (one per line), interval, color, accent, place (left/center) |
| `timeline-steps` | 时间线指示 | list | 5 s | items (one per line), active, color, accent, place (bottom/center/top) |
| `credits-roll` | 片尾署名滚动 | ending | 12 s | credits ("role：name" per line; a line without a colon is a heading), color, accent, speed |
| `end-card` | 片尾结束卡 | ending | 5 s | title, subtitle, handle, color, accent |

The length is the default; the clip's own `duration` decides — every animation is placed against the
clip's start and end (entrance at the start, exit in the last ~0.5 s, the progress bar and the credits
fill exactly the clip).

**Using one in the editor:** drag the card onto a picture track (or click it: at the playhead on the top
picture track). The component is copied into the project's `components/<id>/` first, so the project stays
self-contained; the inspector edits its vars (choices as menus, colors as color fields, multi-line text as
a text box). Hovering a card plays a short loop of it.

**Without the editor:** copy `presets/titles/<id>/` into the project folder (e.g. `components/<id>/`) and
add an HTML clip:

```jsonc
{ "id": "guest", "type": "html", "src": "components/lt-bar/clip.html", "start": 3, "duration": 5,
  "vars": { "name": "嘉宾姓名", "role": "职位 · Organization", "accent": "#22c55e", "place": "left" } }
```

`ave list components --json` lists them (`"where": "builtin"`, their `src`, vars and license).

### How they are made

- **Fonts:** `font-family: system-ui, sans-serif` (the quote mark: `serif`) — what the machine has, no
  files to ship; Chinese falls back to the system's CJK font. Nothing is loaded from the network.
- **Size:** they fill the clip box and scale with the frame: `1rem = min(W / 1920, H / 1080) × 10 px × scale`,
  so a 1080p layout keeps its proportions at 720p, 4K or vertical sizes (positions are relative to the
  edges). Every component has the var **`scale`** (Size, 整体大小; 0.5–2) for its overall size. Defaults:
  1.2 for lower thirds, badges, the watermark and the progress bar (a lower-third name is then ~65 px at
  1080p, the role ~34 px), 1.15 for cards, lists, captions, the timeline and the credits, 1 for the opening
  and chapter titles and the end card (already large).
- **Long texts:** every text is kept inside the frame's 5 % margin (cards: inside the card) with
  `ave.fit` — its size goes down to 60 % at most, and a text still too wide wraps. Nothing runs off.
- **Motion:** a seek function (`ave.onSeek(t => …)`) with the tool's easings — `ave.progress(t, start,
  duration, ease)`, `ave.ease(name, p)`, `ave.lerp(a, b, p)` ([html-clips.md](html-clips.md)) — so any
  frame is drawn the same in any order (checked with `ave check`, also in the acceptance).
- **No GSAP:** they stay in the library when GSAP is turned off (`AVE_GSAP=off`); components that need
  GSAP are marked "GSAP" in the library and hidden while it is off.
- **Readability:** a soft text shadow or a plate (with its own color var) keeps text readable on bright,
  busy and saturated pictures; the overview checks both kinds of background.

### Adding one

1. `presets/titles/<id>/clip.html` with a `<script type="application/json" data-ave-vars>` block (every
   look a var, each with an English `"label"`; choices as `"options"`), the scaling line and an
   `ave.onSeek` driver — copy a similar component.
2. An entry in `TITLE_PRESETS` (`src/presets/titles.ts`: id, title, description, category, length).
3. Chinese in `src/i18n/fx-zh-CN.ts`: the name and description under `title`, new var labels under
   `varLabel`, new choices under `varValue`.
4. `npm test` (`test/presets.test.ts`: valid, no GSAP / web fonts / network, vars declared;
   `test/i18n.test.ts`: the Chinese is there) and `node scripts/preset-overview.ts` to look at it.

## Text animations

Presets of the **native** text fields — `animIn` / `animOut` with the built-in text animations,
`highlight`, `underline`, `strike` ([schema.md](schema.md)) — so they render like any text clip and stay
editable field by field. Applying one writes its fields into the clip: an entrance replaces `animIn`, an
exit `animOut`, an emphasis its own field (its keyframes count from the clip's start).

| id | 中文名 | kind | fields written |
|---|---|---|---|
| `fadeRise` | 渐显上浮 | in | `{"animIn":{"type":"slideUp","duration":0.7,"distance":36}}` |
| `blurReveal` | 模糊渐显 | in | `{"animIn":{"type":"blurIn","duration":0.8,"radius":18}}` |
| `charsRise` | 逐字浮现 | in | `{"animIn":{"type":"chars","duration":0.9,"spread":0.6,"distance":28}}` |
| `wordsRise` | 逐词出现 | in | `{"animIn":{"type":"words","duration":0.9,"spread":0.65,"distance":22}}` |
| `linesRise` | 逐行出现 | in | `{"animIn":{"type":"lines","duration":1,"spread":0.5,"distance":40}}` |
| `typewriter` | 打字机 | in | `{"animIn":{"type":"typewriter","cps":16}}` |
| `decode` | 解码 | in | `{"animIn":{"type":"scramble","duration":1.1,"spread":0.6,"reveal":true}}` |
| `popIn` | 弹出 | in | `{"animIn":{"type":"pop","duration":0.5,"from":0.7}}` |
| `centerOut` | 居中展开 | in | `{"animIn":{"type":"custom","unit":"char","duration":0.9,"order":"center","spread":0.7,"from":{"opacity":0,"scale":0.6}}}` |
| `slideFromLeft` | 左侧滑入 | in | `{"animIn":{"type":"slide","direction":"right","distance":70,"duration":0.7}}` |
| `fadeSink` | 下沉淡出 | out | `{"animOut":{"type":"slideUp","duration":0.5,"distance":30}}` |
| `blurAway` | 模糊消失 | out | `{"animOut":{"type":"blurIn","duration":0.6,"radius":18}}` |
| `charsAway` | 逐字消失 | out | `{"animOut":{"type":"chars","duration":0.7,"spread":0.6,"distance":24}}` |
| `highlightSweep` | 高亮扫过 | emphasis | `highlight` with `progress` keyframes 0.3 s → 1 s |
| `underlineDraw` | 下划线描出 | emphasis | `underline` with `progress` keyframes 0.3 s → 0.9 s |
| `strikeThrough` | 删除线划过 | emphasis | `strike` with `progress` keyframes 0.3 s → 0.9 s |

**In the editor:** drag one onto a text clip, or select text clips and click it. The library card shows it
on a sample line; hovering plays it. **Without the editor:** `ave list text-presets [--json]` prints the
fields of each one — merge them into the clip.

## Previews (hover)

Every component card has a **poster** and a **looping preview** that plays on hover: at most 60 frames at
12 fps, 320 px wide, H.264, no sound.

- Imported components (`ave import hyperframes`): rendered at import into the preset folder
  (`poster.png`, `preview.mp4`).
- Built-in title components: rendered in the background when the editor starts (`ave preview`; the ones
  missing, one at a time, a few seconds after the start — about a minute for all 20 the first time), and
  on request if the library asks first. Cached in `.cache/presets/<id>-<hash>.png|.mp4` (the hash follows
  the component's file, so an edited component gets a new preview). `AVE_PRERENDER=off` turns the
  background rendering off.

## Known limits

- The look depends on the machine's `system-ui` font (Segoe UI / Microsoft YaHei on Windows, PingFang /
  SF on macOS, Noto on Linux): the same project can wrap a long line differently on another system. For
  a fixed look, map a font file in the project (`fonts` / `fontMap`, [schema.md](schema.md)).
- A very long text gets smaller (to 60 %) and then wraps; a lower third with three wrapped lines is still
  not a good lower third — keep names short, or lower `scale` for that clip.
- Var labels and choices are shown in Chinese only for the words `fx-zh-CN.ts` knows (all of the built-in
  ones); an imported component's own labels stay as its author wrote them.
