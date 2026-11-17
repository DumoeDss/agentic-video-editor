# Changes

For people who use ave: what is new, and what behaves differently. **⚠** marks a change that can make an
existing project, script or habit work differently. Commands are written `ave …` (`node ave.mjs …`
without installing).

## 2.1 — unreleased

### ⚠ Behaves differently

- **HTML clips: HTML-in-Canvas works in Chrome 157.** Chrome renamed the markup during the API's trial
  (`<canvas layoutsubtree>` → `<canvas content="drawable">` with a `drawable` child) and refuses the old one; ave
  picks the markup by what the browser has. Chrome 157 also has the API without the CanvasDrawElement flag: a
  `"raster": "htmlInCanvas"` clip of a project that does not enable `"browser": {"features": ["html-in-canvas"]}` is
  still drawn with `foreignObject` (warning: `… is not enabled for this project …`), so a project draws the same in
  every Chrome. `ave doctor` reports whether HTML-in-Canvas works and with which markup.

- **Lyric motion: a pin changes its line, nothing else.** A pin of a line's parts (`ave lyric pin`) could change
  other lines in later clips with `"repeats": "same"` (the lock of a line sung again held what the pin showed, and a
  lock steers what the engine draws after it): measured on a film of 21 clips, two pins changed 7 other lines. The
  lock now holds what the line shows without pins, the pins are put on top. A line's own `seed` / shot count
  (`single`, `cuts`, `starts`) changed every later line of its clip: the lines after it are now locked to what they
  show without it. A film **with** such pins shows those other lines once more as they were before the pins (a film
  without pins is drawn as before). `ave lyric pin film.json --all` (without `--clip`) pins what every lyric clip
  shows now.
- **Lyric motion: `"exit": "cut"` together with `"transitionOut": "none"` holds.** Where the engine had joined the
  shot to the next one, the pinned exit was compared with the joined "cut" and left out; removing the join brought
  the drawn exit back ("the engine shows … instead of the exit").

- **Lyric motion: every part set of the engine is on by default.** The engine's own editor leaves 追加分
  (`extra`), 追加分2 (`extra2`) and ホラー (`horror`) off, so random picks could use 457 of its 1,715 parts; a
  lyric clip now switches all of them on (1,715). The same project draws other parts than before; the old picks:
  `"sets": { "extra": false, "extra2": false, "horror": false }`. The clip field is now called **`sets`**; the
  old name `parts` is still read (`sets` wins).
- **Lyric motion: what random picks can never use is named, and a category left with nothing is an error.**
  A part of `allow` switched off by its part set, in `deny` or outside `moods` is named by `validate`, `ave lyric
  show` and `ave lyric try` ("random picks: …": which id, kept out by what, how to let it in). When `allow` /
  `deny` / `moods` / the sets leave no layout, entrance, exit, hold or camera, the engine would draw its plain
  part ("center" …) for every shot: that was a warning, it is now an **error**. Shots drawn with "center"
  because no layout of the pool takes a line that long are named (a warning).
- **Lyric motion: the last line stays until it is sung.** An end mark after the last line of the lyrics
  (`[04:07.39]-`, or a bare time stamp) was left out; it is now where the last line ends — the engine itself
  gives a last line a length from its characters (2.5 s for 10). Or the clip's new **`lastLineEnd`**.
- **`ave check` checks flashes by default.** Besides determinism, every frame is checked for flashes
  (photosensitive epilepsy: more than three a second over a quarter of the screen, or a saturated red
  flash, fail with exit 1 and the times). A film that flashes on every beat now fails `ave check`;
  `--no-flashes` skips the check. `ave check <video>` checks a rendered film (flashes only).
- **Lyric motion: lines that are not lyrics are left out.** LRC files of music players (e.g. NetEase
  Cloud Music) start with their credits as JSON lines (`{"t":0,"c":[…]}`) — they were drawn as lyrics.
  JSON lines, credit lines (`作词 : …`, `Composer: …`, also with a time stamp) and header tags the engine
  does not read (`[length:…]`, `[re:…]`, …) are now given to the engine as comments; `validate` names them
  in one **note**. A bare time stamp (`[00:25.565]`, no text) was a warning per line; it is now part of that
  note (the engine has always ignored it). Lyrics without such lines are given to the engine unchanged.
- **Missing open fonts are fetched.** A family a project asks for (a text clip's `fontFamily`, a lyric motion
  look's faces) that the project and this machine lack is fetched when the film is rendered, previewed, tried
  (`ave lyric try`), checked or laid out — only SIL OFL / Apache families, from the Google Fonts repository
  (github.com/google/fonts), with their license text — kept in `.cache/fonts/` and installed for the current
  user (Windows: `%LOCALAPPDATA%\Microsoft\Windows\Fonts` + the HKCU font list; no administrator rights). Pages
  load a fetched family from that file, so the render that fetched it uses it. Before, a fallback face was
  drawn ("Nothing is downloaded"). Off: `--no-font-download`, `AVE_FONT_DOWNLOAD=0`, or `ave.config.json`
  `"fonts": { "download": false }`; store only: `AVE_FONT_INSTALL=0` (docs/fonts.md).

### New for agents and scripts

- **A render never waits for ever.** A render page that stops responding (a frozen main thread, a browser silent
  after a crash) is replaced by a new browser and its batch rendered again; when no frame reaches the encoder for
  `--stall` seconds (default 180) the render stops with an error naming the frame it waits for and what each worker
  does. Before, a page that crashed and did not come back left the render waiting with ffmpeg open (seen: 20 minutes
  at 3890/7477). `ave render --stall s`. A browser that is ended (its page stopped responding, or at the end of a
  command) is ended with all its processes: on Windows a renderer whose script never returned outlived its browser
  and kept a CPU core busy until it was killed by hand.
- **Lyric engine module: one entry per version.** The generated entry of the lyric clips' module is named by its
  content and written once; it was one shared file that every ave process rewrote — an older ave still running on the
  same cache (an editor left open from before an update) made pages import a module without the newer exports
  (`ave lyric fonts`: "(intermediate value).fonts is not a function", now and then). A bundle built while one of
  its files was being written is built again.
- `ave lyric check`: a glyph is sampled through its whole transform (a condensed character, drawn twice as tall as
  wide, was judged covered); squashed characters and a double image (the words over themselves, shifted) are named.
- **`ave lyric fonts`**: the font families a film's lyric clips really draw — every shot drawn by the engine at its
  middle and before it leaves (its glyph log, and text a part writes on a canvas itself): per family the shots, for the
  lyric or for other text, the HUD's mono face apart; the looks and colours of the clips. `ave fonts --project` lists
  what the looks ask for; this is what is on screen.
- **`@own-fonts`** (for `deny`): the 56 parts that draw text in a font of their own instead of the clip's
  `fontRoles` (brush, handwriting, pixel, mono faces; labels in a heavy gothic), measured by `scripts/lyric-fonts.ts`.
- `ave lyric try --font-roles look | display=…,serif=…,body=…`: try parts with the look's own fonts, or other fonts.
- **`ave lyric check`**: can every lyric line be read? Every shot at its middle and just before its exit, judged by the
  lyric engine's own glyph log and the picture (characters not drawn, faint, covered, outside the frame, out of reading
  order, other characters instead, too small); `--sheet` one frame per shot.
- Named lists measured by `scripts/lyric-readability.ts`: `@scramble`, `@slow-reveal`, `@count-in`, `@occlude`, `@smear`,
  `@faint-copies` (for `deny`; each says below which length of a line not to use it); `@stars`. `"<category>:@list"`.
- `ave lyric try` leaves out parts the clip never draws at random (its `deny`, `sets`, `moods`); `--all-parts` shows them,
  marked. "random picks:" issues of the same id and reason in several clips are said once, with the clips.
- `ave list lyric-parts … --project <film.json> [--clip <id>]`: each part says whether random picks can use it
  in that clip (`random: yes`, or `random: no — <why>`), or in how many of the film's lyric clips.
- `ave lyric unpin <film.json> --all` without `--clip`: every pin of every lyric clip of the film.
- `ave lrc clean` keeps the end mark after the last line (`[04:07.39]-`): it says when the last line stops being sung.
- `ave fonts --project`: each family's status at a glance (`[ok, installed]`, `[ok, from the font store]`,
  `[ok, in the project]`, `[MISSING]`), a legend, and one line on what another machine needs.
- **`ave fonts install`** (`--project`, `--engine`, family names; `--no-install`) and **`ave fonts store`**; `ave fonts
  --project` lists the lyric looks' families too. `ave doctor` says whether fonts are fetched and installed.
- **Lyric motion: how many shots a line gets.** Clip fields `"split": "line"` (one shot a line; a line with `/`
  one shot per part; no recap shot) and `"lineLook": "line"` (a line's shots keep its first shot's layout and
  background); per line in `"lines"`: `"single": true`, `"cuts": n`, `"starts": [s, …]`; `ave lyric pin … single=true
  cuts=2 starts=1.4`; `ave lyric show` marks the engine's recap shot. The engine's recap shot has no switch of its
  own; `cuts` / `single` / `split: "line"` leave it out.
- **`@flashes`** adds the transition `knCornerSwing` and the effect `posterize` (each gave a saturated red flash
  alone on a test film).

- **`ave list lyric-parts`** — the parts lyric motion clips are built from (1,715 in JIZURA 0.13.0: layouts,
  entrances, holds, exits, decorations, text treatments, backgrounds, cameras, screen effects, transitions),
  read from the local engine: an overview with counts, then a category, `--search`, `--set`, one part,
  `--json`; the engine's names in Japanese, English and Chinese where its copy has them; the switches random
  picks need.
- **`ave lyric show | pin | unpin`** — what the engine picked for every line and shot of a lyric clip (or
  the line and shot on screen at `--time t`); pin given parts on lines (`--line 12 enter=slideL layout=vcols`)
  or what lines show now (`--line 3-5`, `--all`); unpin. Written with the minimal-diff edit engine.

### New in projects

- Lyric motion `"lines"`: `"decor": ""` means no decoration, like `[]` (what `ave lyric pin … decor=` writes).
- **Lyric motion `"repeats": "same"`**: a line sung again shows exactly what it showed the first time — its shots,
  parts, their parameters, colour scheme and accents — also when the first time is in an earlier clip; a pin on the
  first time holds for the later ones. Without `unify` (which binds this to section palettes, キメ and morphs): the
  engine's own lock of a line, worked out by ave. The default stays `"engine"` (drawn anew).
- **Lyric motion `"lines"`**: parts pinned per lyric line — found by its text (`nth` for a repeated line),
  any of the ten categories (0–3 decorations), a line's own `seed`, per shot in `shots`; the rest stays
  random. Given to the engine through its own per-shot override, only where the part differs from the
  engine's draw: pinning what is shown changes no frame; a pin changes only its line (plus the first
  ~0.15 s of the next one, and a transition into it — docs/lyric-motion.md, "What a pin changes"). A second /
  third decoration and the screen effect are ave's own addition to the plan (the engine has no per-shot
  override for them). `validate`: the line and category of a wrong id with the closest ones, a part of
  another category, a text no line has, a repeated text without `nth`, a pinned part that is not shown and
  why, other lines a line's seed changes; a part of a switched-off set is used anyway (a note).
- **Lyric motion `"deny"` and `"moods"`**: parts the engine's random picks must not use — ids,
  `"category:pattern"`, `"*:pattern"`, named lists `@opaque` (cards, plates and full-frame transitions,
  measured), `@slates` (SCENE / CUT boards, REC monitors, timecodes), `@3d`, `@ui`; and only parts with one of
  these mood tags. Given to the engine as its own "enabled" map. `ave list lyric-parts @opaque` shows a list.
- **Lyric motion `"schemes"`**: only the colour schemes with dark text (`"dark-text"`, for light pictures),
  light text, or given indices.
- **Lyric motion `"range"`**: the lines a clip shows — `"clip"` (those that start while it is on: several
  clips in a row, one look each, no line cut or shown twice), `{ "from", "to" }` in lyric seconds,
  `{ "fromLine", "toLine" }`. A line that runs past its clip is named with the fix.
- `ave lyric show --time <t>`: which line and shot of which lyric clip is on screen, and its parts.
- Portrait: measured how `centerFree` places the lyrics in 9:16 (`node scripts/lyric-vertical-check.ts`); the
  bands lie partly outside a feed's safe area — docs/lyric-motion.md shows the 9:16 box inside it.

### Editor

- **Inspector → Parts per line** (lyric motion clips): every line's parts, pin another one, unpin, pin all
  as shown, unpin a line — undo/redo as usual.
- **Library → Lyric parts**: every part of the engine by category, searchable; hover plays a small preview
  drawn by the engine (one part, a sample word, the other categories neutral; on demand, cached); a click
  pins it on the selected line.

### Fixed

- Lyric motion: three-digit fractions in time stamps (`[00:03.516]`) are documented and tested; lines
  written out of time order are shown in time order (docs/lyric-motion.md, "Lyric syntax").
- Lyric motion: a time stamp with only a dash, dots or a music sign (`[04:07.39]-`, `♪`) — players mark the end
  of the lyrics that way — was drawn as a line; it is left out like the other non-lyric lines (the note names
  it: "end mark").
- Lyric motion clips with `"range"`: `ave lyric show / pin / unpin --line <n>` take the numbers `ave lyric show`
  prints (the song's line numbers) — they were counted inside the clip, and a pin on such a clip changed
  nothing; the editor's "Parts per line" showed the wrong line's parts for them.
- Lyric motion `"range"`: a line "running past the clip" is judged by its own shots — not by the engine's
  "interlude" shot it adds in a long instrumental gap (a clip ending before the gap is right) — and a line ending
  within one frame after the clip (clips end on whole frames) is not named.

### New for music videos

- **Still MV skill: one film, one style.** A new step before choosing lyric parts (references/11-style.md): one look,
  `fontRoles` pinned one font a role (at most 3 families), one set of `colors` — set once in the storyboard's
  `lyricEngine` and inherited by key; a second look only for one or two parts with a `styleWhy`. The table of the
  engine's 27 styles and their fonts, the fonts' characters, starting configurations by the song's mood (look, fonts,
  colours, moods, sets, deny lists), comparing on one's own picture (`ave lyric try --font-roles`). The storyboard's
  default no longer changes the look for the choruses (they open with size, weight, layout, framing, particles,
  light); a line sung again is shown as the first time (`"repeats": "same"`); `check` adds **one film** (the families
  really drawn ≤ 3, one look, one set of colours; each extra named by shot); the review adds the whole-film look.
- **Beat map**: `"beats"` in a project lists the time of every beat; `"8b"`, `"2bar"`, `"@drop+2b"`,
  `"duration": "2b"` then follow the music when its tempo moves. `ave beats <song> --map` tracks every
  beat (a steady song keeps its grid), finds sections (and which are alike), stops and impacts (drops,
  breakdowns, returns after a stop, the last hit); `--project film.json` writes the beat map and markers,
  `--write` a JSON with a 30 fps envelope, `--click` the song with clicks. docs/cli.md, docs/schema.md.
- **Snapping**: a time may end in `~b`, `~bar`, `~8`, `~16` — the nearest beat, bar line, half / quarter
  beat (`"start": "@l12~b"`).
- **Beat pulses**: any animatable field may be `{ "pulse": { "on": "beats" | "downbeats" | … , "base",
  "peak", "decay" } }` — keyframes on the beats (a zoom on every downbeat, aberration or a glow on the
  beat, flashes on listed times). docs/schema.md "Beat pulses".
- **Groups**: `timeRemap` (the content's time: freeze, rewind, slow motion) and `drawRate` (the content
  changes N times a second — 12 = on twos — while the camera around it stays smooth).
- **Comp clips**: `hideTracks` leaves tracks of the nested project out (a vertical edit of a film
  without its lyrics).
- **Clip type `particles`**: embers, fireflies, snow, rain, dust, petals, bokeh, sparkles, stars, speed
  lines, focus lines (集中線), rays — closed form (a pure function of time), `drawRate` for a drawn cadence.
- **Effects** `lineBoil` (the hand-drawn line boil, a new wobble `drawRate` times a second) and
  `gradientMap` (brightness → a ramp of 2–8 colors in OKLab: one palette for the whole film); **transition**
  `shatter` (A breaks into falling shards; over a transparent B an object shatters).
- **`ave lrc`**: check LRC lyrics (times, reading time, the beat of each line), clean players' files,
  write the lines as markers, or as a track of text clips (`/` breaks, `*emphasis*` runs, `!` hit lines).
- **`ave matte`**: a picture on a green / magenta screen or a white sheet → a transparent PNG with clean
  edges (un-mixed, no color spill), trimmed; a preview over black, white and orange.
- **Lyric motion deny lists**: `@flashes` (new: screen flashes and blocks of colour swept across the frame — they can
  fail `ave check`'s flash safety); `@opaque` adds the layouts `curtain` and `crossBands`, `@slates` the news
  `ticker` (found covering an illustration in a whole-song test).
- **`ave lyric try`**: try a batch of lyric parts on one line of your film, over the picture under it — a
  category, `"category:pattern"`, ids, a named list, filtered by search / pack / set / mood / mark / measured
  share, or N at random — one labelled contact sheet (one frame per part, or entrance / hold / exit); the other
  parts of the line as the film shows them, plain, or drawn by the engine. 48 parts in about 13 s. `--measure`
  remembers how much of the frame each part covers.
- **`ave list lyric-parts`** shows and filters what the engine itself says about a part: its pack (`--pack`), its
  marks (`--flag busy|subtle|back|strong|glitchy|pieces|shatter|cursor|bar|safe`), its moods (`--mood`), the English
  names newer parts carry in the engine; and the measured share of the frame (`--covers ">=30"`, from `ave lyric
  try --measure`; parts nobody tried have no number).
- **Lyric motion `"allow"`**: the other way round from `deny` — random picks only from the listed parts, in the
  categories an entry names (ids, `"category:pattern"`, `"*:pattern"`, named lists); `deny` and `moods` still apply on
  top. Named list `@readable` (words readable at once in every frame: plain horizontal settings, whole-word fades,
  blurs, wipes and slides, quiet holds, slow camera moves; no effects, backgrounds or transitions) and deny list
  `@still-mv` (57 parts that looked cheap or broke the words apart over one illustration in a whole-song still MV):
  lists to choose for a section, not defaults. The other lists mean what they meant.
- **Lyric motion `"range": "clip"`**: a line that starts where one clip ends and the next begins belongs to the next
  one (half a frame either way). With `typeset` (lines 0.2 s early) and a clip whose start had three decimals, such a
  line was counted in both clips and the first warned that it cut it — before a frame of it was shown.
- **`ave lrc check`** never shows a negative time on screen: the song ends at the project's `"musicEnd"` marker
  (`ave beats … --project` writes it); before that (a template's placeholder length) the lines after the project's
  end are counted to their own length, with a remark in brackets that it is not a problem of the lyrics; the JSON
  has `projectEnd` and `linesAfterProjectEnd`. Lines out of time order are named in a warning (`time [00:30.00] is
  earlier than line 2`).
- **Lyric motion `beatSync` follows the beat map**: with `"beats"` in the project, beat-driven parts use
  every beat where it really is (a song whose tempo moves stays on the beat); without it, the fixed grid as before.
- **Template `still-mv`**: one layered illustration carries a lyric MV (`ave init film.json --template still-mv`).
- **Recipes** `still-mv`, `text-behind`, `freeze-shatter` (`ave guide recipes …`).
- `ave doctor` reports optional tools outside ave (Python with librosa / faster-whisper, Blender, an
  image-generator CLI) — never required.

## 2.0.0 — the next tagged version (after the last color grading stage)

### ⚠ Behaves differently

- **`ave frame --sheet auto`** now starts with the first frame (labelled `first frame (cover)`) and ends
  with the last frame (`last frame`); with `--from/--to` those of the range. Sheets have up to two more
  thumbnails, and scripts that count them or read the labels see the new ones.
- **`ave validate` has new warnings** (exit code unchanged, still 0): a transition that needs source frames
  a video does not have (its first/last frame would be held); a text font that is neither installed nor in
  the project's `"fonts"`; a font stack of an HTML clip nothing on this machine provides; a crop window whose
  aspect differs from the clip box so that `fit` cuts it again (> 10 %) or stretches it; a crop rectangle past
  the source or a crop that leaves nothing. New **errors**: two ways of cropping mixed in one `crop`.
  New **notes** (stderr, after the `ok` line; `notes` in `--json`): text fonts only this machine has.
- **`ave layout`**: findings with a scrim (a fill running edge to edge), with a picture enlarged past both
  edges, or with a clip marked `"decorative": true` are no longer listed as problems — they are counted on one
  line (`--all` lists them; `--json`: `warnings` holds the problems only, `folded` the rest). It now also
  renders the frames with text to check **readability** (text clips, the texts inside HTML clips and title
  components, lyric motion layers) — slower; `--no-contrast` skips it. A text is judged only when fully
  shown: while it enters, leaves, fades or is in a transition it is named instead (`--every` adds the frame
  where it is fully shown). Texts inside two scene groups in a transition are no longer reported as
  overlapping each other (the groups' transition now counts for their children). `--every` lists each problem once,
  at the first sampled frame it shows, with the times it recurs; the problem count counts it once.
- **`ave list <word>`**: a word that is not a list name is looked up as an entry name in every list (it
  used to be an error); unknown names exit 1 with the closest match.
- **Resident processes**: `ave frame`, `ave render` and `ave preview` use a **render daemon** — a background
  ave process with warm headless browsers (up to 4 per kind of project) that exits after 10 idle minutes
  (`ave daemon status | stop`; `--no-daemon` per command). `ave preview` starts the render browsers and renders
  the title components' previews in the background at start (`AVE_PRERENDER=off`).
- **Motion blur** now also applies to a crop that pans or zooms (before, only position, scale, rotation and
  opacity counted as movement): projects with `motionBlur` and an animated `crop` render differently.
- **HTML clips use GSAP** (an optional npm dependency under a proprietary license) as their default
  animation driver when a document uses GSAP; `AVE_GSAP=off` or `npm install --omit=optional` switches it off.
- **The editor follows the browser's language** (简体中文 / English, switchable); scripts that drove it by
  its English texts use the `data-*` hooks instead (docs/i18n.md).
- **Legacy effects and transitions** (`wipe`, `slide`, `blur`, `grain`, `vignette`, …) still work but are
  hidden from the library; `ave list` marks them `legacy` with their replacement.
- **The `vertical` template** shows its hook line from frame 0 (the cover) and keeps text inside the feeds'
  safe area (x 60–930, y 250–1520).
- **Version numbers**: the package goes from 0.1.0 to 2.0.0 (the `v1.0` tag was 0.1.0); `ave --version`.

### New for agents and scripts

- **`ave lyric check`**: can every lyric line be read? Every shot at its middle and just before its exit, judged by the
  lyric engine's own glyph log and the picture (characters not drawn, faint, covered, outside the frame, out of reading
  order, other characters instead, too small); `--sheet` one frame per shot.
- Named lists measured by `scripts/lyric-readability.ts`: `@scramble`, `@slow-reveal`, `@count-in`, `@occlude`, `@smear`,
  `@faint-copies` (for `deny`; each says below which length of a line not to use it); `@stars`. `"<category>:@list"`.
- `ave lyric try` leaves out parts the clip never draws at random (its `deny`, `sets`, `moods`); `--all-parts` shows them,
  marked. "random picks:" issues of the same id and reason in several clips are said once, with the clips.
- **`ave guide`** — the guide for AI agents: the work loop, choosing building blocks, 21 recipes (including
  three for landscape footage in vertical films and four for secondary grading), the project fields on one page, a checklist before
  delivering (safe areas, sizes, effect levels, the first and last frame); `ave guide ref <doc> [heading]`
  prints the full reference. Every command and project in it is checked by the tests.
- **`ave doctor`** — is this machine ready, and which features work here (Node, packages, ffmpeg and its
  encoders, Chrome/Edge and its GPU, free disk space with loud warnings, GSAP, the lyric engine, fonts).
- **`ave beats <song>`** — tempo, first downbeat, sections, the strongest hits and the ending (the last
  strong hit, where its tail holds, is 20 dB down, is silent), with `bpm` / `beatOffset` / `markers` to paste.
- **`ave fonts`** — installed font families with their files; `--project`: where each font of a project
  comes from.
- **`ave frame`, `ave audio`, `ave scope` take a media file** (footage, a song, a rendered mp4) without a
  project. `ave frame --grid` draws a pixel grid with coordinates; `--sheet` stays under 8000 px / 40 MP.
- **`ave audio`**: each short clip's loudest 0.4 s against the rest of the mix in LU (how loud an effect sits
  over the music); each track's loudest 3 s and 0.4 s in the measured span.
- **`ave list <kind> <name>`**, `--names`.
- **`ave init --template`** (promo, interview, vertical, data, lyric-mv) with placeholder media.
- **`ave check`** renders sample frames in two separate browsers and names the module or HTML clip whose
  frames differ (determinism).
- `ave info` shows audio clips' volume in dB and their crossfades; `ave render` shows no rate or ETA until
  the first frames are out.

### New in projects

- **Crop** by a source rectangle (`"rect": [x, y, w, h]`) or by an aspect and a center (`"aspect": "box"`,
  `"center"`, `"zoom"` — keyframe the center for a pan).
- **`"decorative": true`** on any visual clip: left out of the layout and readability checks.
- **`"frameBlend": true`** on slowed-down video: the two source frames around each output frame, blended.
- **Color grading**: `grade` layers (primary, curves and hue curves, `.cube` LUTs, looks, effects) on clips,
  groups and adjustment layers, each limited by **qualifiers and windows** (keys); input color spaces
  (camera log curves) into an ACEScct working space; `ave scope`, `ave color sample` (`--suggest-qualifier`),
  `ave lut info | export`, `ave frame --matte`, `--grade off | split`; the editor's color page.
  12 built-in **grade presets** (`ave color preset list | apply | save`, the color page's preset menu, the
  library's Grade presets), `ave color copy` (a grade onto other clips), `ave color window --add` (a
  default window from the clip's box); qualifier ranges with keyframes.
- **GPU transitions and effects**: 41 WebGL transitions and 31 WebGL effects next to the canvas ones,
  adjustment layers, motion trail, your own `.glsl` files.
- **HTML clips** (HTML/CSS/SVG as a layer) with replaceable animation drivers, variables editable in the
  editor, 20 built-in **title components** and 16 **text animation presets**; `ave import hyperframes` turns
  registry components into presets.
- **Module clips**: `"gpu": false` for CPU-only modules; module bundles cached on disk.
- **Lyric motion clips** (`"type": "lyricMotion"`), drawn by the user's local copy of the JIZURA engine
  (not part of ave; THIRD_PARTY_NOTICES.md).
- Machine-local settings in `ave.config.json` (`AVE_CONFIG`): the lyric engine folder, the library folder.

### Editor

- Effects library with drag and drop (transitions, effects, text animations, title components, imported
  components), hover previews, transition markers on the timeline, per-clip effect lists.
- Color page: wheels, curves, LUT layers, qualifiers (range bars, eyedropper), windows with handles on the
  picture, the key view; copy / paste of grades, presets, the clip strip.
- Lyric motion inspector (style picker, line markers); *New…* from a template; resizable panels; the
  interface in 简体中文 and English.

### Fixed

- Long renders no longer fail after ~690 frames in one worker (browser blob storage); lost WebGL contexts
  are recovered or explained; cut uploads are retried.
- A command no longer ends silently: when the render daemon's answer was cut off mid-way (the daemon
  exiting or crashing under load), the client waited forever and Node ended the command with exit code 0
  and no output; now it reports the daemon's failure and renders in-process. Any command left waiting
  for work that can no longer finish says so and exits 3.
- The acceptance's memory sampling tells "not measured" from "0 MB"; the manual's screenshots are
  compared tile by tile (a new button is found, not only a changed page).

## 1.0 — 2026-11-13 (tag `v1.0`, package 0.1.0)

The JSON project format with groups, sequences, styles, constants, keyframes, beat grid and markers, masks,
3D tilt, nested compositions and `repeat`; text with CJK line breaking and rich runs; the canvas renderer
shared by every page; exact video frames from an ffprobe index; parallel mp4 export; the audio mix with
envelopes, fades, crossfades, pan, EQ, compressor, ducking and loudness normalization with a true-peak
limiter; `validate`, `info`, `probe`, `frame` (sheets, `--boxes`, `--waveform`), `layout`, `audio`,
`render`, `preview`, `list`, `init`, `gpu`, `cache`, `daemon`; module clips (your own ES module, 2D or
WebGL); the browser editor with the timeline, the mixer, on-canvas
editing, the inspector and undo.
