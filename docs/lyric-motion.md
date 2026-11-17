# Lyric motion clips (`"type": "lyricMotion"`)

Timed lyric lines, laid out and animated — kinetic type, decorations, chromatic ghosts, glitch accents,
cut-to-cut transitions — as a **transparent text layer** over the clips below it, or as a **full
picture** with its own background. A lyric motion clip is an ordinary layer: position, scale, rotation,
opacity, fades, blend modes, filters, masks, transitions, groups and nested compositions all apply.

**The animation is drawn by a separate engine that is not part of ave.** This tool can load **your local
copy of the JIZURA engine** (a lyric-motion engine published by its author under
the MIT License) as a text-motion layer. The integration is ave's own: it is not a feature of JIZURA, and
JIZURA's author has not endorsed it or taken part in it. ave reads the engine's files without changing
them, never contacts its project, and keeps everything offline (see [offline](#offline)).
License and attribution: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

```jsonc
{ "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 17.5,
  "lyricsFile": "lyrics/song.lrc",          // or "lyrics": "[00:00.60]first line\n[00:03.40]second line"
  "look": "noir", "seed": 7,                // the engine's style, and the variation
  "typeset": true, "unify": true }
```

Example: [`examples/lyric-motion/project.json`](../examples/lyric-motion/project.json) (Japanese
lyrics over a gradient), `portrait-zh.json` (9:16, Chinese), `full.json` (full picture mode),
`composite.json` (lyric clips as ordinary layers: in a group, with keyframed opacity, a blend mode,
effects, a mask and a transition between two clips).

## Setup: point ave at the engine

The engine is looked up, in this order:

1. the environment variable **`AVE_LYRIC_ENGINE`** = the engine's folder (its repository root, or its `src` folder);
2. **`"lyricEngine"`** in **`ave.config.json`** in the tool folder (machine-local, not committed; the
   environment variable `AVE_CONFIG` names another file; a relative path is relative to that file):
   `{ "lyricEngine": "D:/tools/JIZURA" }` (see `ave.config.example.json`);
3. otherwise a folder named **`JIZURA` next to the tool folder** (`<tool>/../JIZURA`).

The folder must contain the engine's `src/01_util.js … src/09_render.js` (the layout of the JIZURA
repository). Its files are only read. When it is missing, `validate` (and every command) says so:

```
error: tracks[1].clips[0].type: lyric motion clips need a local copy of the JIZURA text-motion engine, which is not part of
  this tool; E:\…\JIZURA (default: a "JIZURA" folder next to the tool) does not exist. To use one, set the environment variable
  AVE_LYRIC_ENGINE=<folder>, or put "lyricEngine": "<folder>" into ave.config.json (…)
```

Tested with JIZURA 0.13.0. Another version usually works (styles and parts are read from the engine
itself), but its look and timing are its own.

## Fields

Besides the [common fields of visual clips](schema.md#common-fields-of-visual-clips) (`start`,
`duration`/`end` — required, `position`, `size`, `scale`, `opacity`, `blend`, `filters`, `mask`,
`transitionIn`, `fadeIn`/`fadeOut`, …):

| field | type | default | meaning |
|---|---|---|---|
| `lyrics` | string | – | the lyric text ([syntax](#lyric-syntax)); one of `lyrics` / `lyricsFile` is required |
| `lyricsFile` | path | – | a UTF-8 text file with the lyrics, relative to the project file (watched by the preview) |
| `look` | string | `"noir"` | the engine's **style**: palettes, fonts, textures, tendencies (27 in 0.13.0: `noir crimson caution magenta paper hud mint specimen transit blueprint rouge mono hrRuin hrNightRec hrCurse sakura ocean sunset forest vapor newsprint synth80 kraft candy acid sumi gold`). Called `look` because `style` is ave's [named styles](schema.md#styles-and-constants) field |
| `seed` | integer | `1` | the variation: same seed = same arrangement |
| `offset` | seconds | `0` | lyric time = clip time + offset (shifts all line times) |
| `mode` | `"layer"` / `"full"` | `"layer"` | text and its decorations on a transparent background, or the engine's whole picture (background graphics, paper/grain/scanlines, bloom, vignette) |
| `aspect` | `"auto"`, `"16:9"`, `"9:16"`, `"1:1"`, `"4:5"`, `"21:9"`, `"4:3"`, `"3:4"` | `"auto"` | the engine's design size; `auto` = the clip box's. Another box aspect is drawn centred (a warning says so) |
| `lang` | `"auto"`, `"ja"`, `"zh-Hans"`, `"zh-Hant"`, `"ko"`, `"en"` | `"auto"` | lyric language: font faces and how lines are cut into phrases |
| `typeset` | bool | `false` | 文字整列: kana set tighter, particles smaller, first character larger, lines shown 0.2 s before their time |
| `unify` | bool | `false` | 統一感: one look per section, repeated lines shown the same way, the `!` line becomes a big hit, morphs ([what a morph looks like](#unify-morphs)), thin → bold on a variable face |
| `repeats` | `"same"`, `"engine"` | `"engine"` | a line sung again: `"same"` = shown exactly as the first time it was sung — in this clip or an earlier one — without `unify` ([Repeated lines](#repeated-lines-shown-the-same)); `"engine"` = drawn anew |
| `centerFree`, `centerDir` | bool, `"tb"`/`"lr"` | `false`, `"tb"` | keep the centre free: lyrics in side bands |
| `title`, `artist` | string | – | a title card before the first line (when there is room) |
| `sets` | `{ extra, extra2, wa, typo, kinetic, horror }` (bools) | all `true` | the engine's part sets random picks may use: every one is on; `false` switches one off ([Part sets](#part-sets)). The old name `parts` is still read (`sets` wins) |
| `lastLineEnd` | seconds (lyric time) | an end mark, else the engine's guess | until when the last line is sung: the engine shows it until then ([The last line](#the-last-line)) |
| `fx` | `{ motion, glitch, chroma, decor, density, texture, bgSwitch }` 0…1, `flash` bool, `koma` 0/6/8/12/24, `hud` `"auto"`/`"on"`/`"off"`, `hideNo`, `hideTime` | engine defaults (.7 .55 .7 .5 .55 .6 .35, 12) | amounts; `koma` = drawings per second of the motion (0 = every frame); `decor` = how many decorations (0 = none; also how often treatments and background graphics come); `hud`: the engine's HUD frame (title, REC, counter; `auto` = as the style says); `hideNo`: decorative numbers layouts and decorations add (`No.01`, `#03`, `LIVE 16`); `hideTime`: decorative times (`00:12.34`) — numbers and times of the lyrics stay. What a layout draws as part of itself (`poster`'s disc and rule) has no switch: pin another layout or deny it |
| `timing` | `{ lineScale, start }` | – | lines without a time stamp: length factor, and the first line's time |
| `beatSync` | bool | `false` | beat-driven parts follow the project's beats: its beat map `"beats"` (every beat where it really is — `ave beats <song> --project`), or else its fixed grid (`bpm` / `beatOffset`) |
| `colors` | `{ bg, fg, sub, accent, ghostA, ghostB }` | – | colour overrides of the style |
| `fontRoles` | `{ display, serif, body }` | – | replace a role's fonts with an engine font key (`mincho_black`, `round`, …; an unknown key lists them): one font a role instead of the style's 1–3. Most parts keep to them; `@own-fonts` lists the ones that draw a font of their own ([Fonts](#fonts)) |
| `glyphRes` | 128…2048 | `768` | resolution limit of glyphs broken into pieces (shatter / assemble effects) |
| `lines` | array | – | parts pinned on lyric lines: `[{ "text": "<the line>", "enter": "slideL", "layout": "vcols", … }]` — the rest stays random ([Parts of a line](#parts-of-a-line)); a line's shots: `"single": true`, `"cuts": 2`, `"starts": [1.2]` ([How many shots a line gets](#how-many-shots-a-line-gets)) |
| `split` | `"engine"`, `"line"` | `"engine"` | how many shots a line gets: the engine's count, or one shot a line (`/` in the lyrics cuts it there) ([How many shots a line gets](#how-many-shots-a-line-gets)) |
| `lineLook` | `"shot"`, `"line"` | `"shot"` | the shots of one line: each its own random parts, or all in the first shot's layout and background |
| `deny` | array of strings | – | parts random picks must not use: ids, `"layout:kn*"`, `"*:hr*"`, named lists `"@opaque"` `"@slates"` `"@3d"` `"@ui"` `"@flashes"` `"@still-mv"` `"@own-fonts"` … ([Choosing what the engine picks](#choosing-what-the-engine-picks)) |
| `allow` | array of strings | – | random picks only from these parts, in the categories named: ids, `"enter:blur*"`, named list `"@readable"`; `deny` still applies on top |
| `moods` | array of strings | – | random picks only from parts tagged with one of these moods (`calm` `editorial` `emotional` `glitch` `graphic` `horror` `pop`) |
| `schemes` | `"dark-text"`, `"light-text"`, or `[indices]` | – | the colour schemes of the style the clip may use |
| `range` | `"clip"`, `{ "from", "to" }` (lyric seconds), `{ "fromLine", "toLine" }` | – | the lines this clip shows: those that **start** in the range ([Several lyric clips in a row](#several-lyric-clips-in-a-row)) |

Lyric motion clips do not loop or stretch: lines past the clip end are not shown (warned), and the
clip does not end when the lyrics do — give it the length you want.

## Lyric syntax

The engine's LRC-like syntax, one line of lyrics per line:

```
# a comment
[ti:Title] [ar:Artist]            title card text (or the fields title / artist)
[00:12.40]lyric line              the line's time (minutes:seconds); several stamps = sung several times
lyric/line                        "/" cuts the line into separate shots here
a *word* stands out               *…* emphasis
the last line hits!               a final "!" = flash and shake
lyric|small note                  an annotation shown with the line
[interlude 8]                     8 s without lyrics (backgrounds and decorations only)
```

Time stamps may have no, one, two or three digits after the point (`[01:23]`, `[01:23.4]`,
`[01:23.45]`, `[01:23.456]`). Lines are shown in time order, whatever order they are written in.

**LRC files of music players** (e.g. NetEase Cloud Music) can be used as they are. Lines that are not
lyrics are left out — the engine is given them as comments, so every other line keeps its line number:

| left out | example |
|---|---|
| a JSON object on a line of its own (the player's credits) | `{"t":0,"c":[{"tx":"作词: "},{"tx":"…"}]}` |
| a credit line, with or without a time stamp | `[00:00.00] 作曲 : …`, `编曲：…`, `Composer: …` |
| a header tag the engine does not read | `[length:03:45]`, `[re:…]`, `[ve:…]`, `[au:…]`, `[tool:…]` |
| a time stamp without text (players mark the end of a line that way; the engine ignores it) | `[00:25.565]` |

They are not problems: `validate` names them in one note (stderr after the `ok` line, `notes` in `--json`):

```
note: tracks[0].clips[0].lyricsFile: song.lrc left out, not lyrics: 3 JSON lines (lines 1–3); 8 bare time stamps (lines 15, 20, 29, …) — …
```

### The last line

The engine gives every line the time until the next one; the **last** line has no next one, and the engine
gives it a length from its characters (`0.8 s + 0.17 s` a character, 1.5–5.2 s: 2.5 s for 10) — often shorter
than it is sung, so its words leave the screen while the voice still holds the note. Two ways to say when it
ends:

- an **end mark** after the last line in the lyrics, as music players write it: `[04:07.39]-` (or a bare time
  stamp `[04:07.39]`). It is used as the end of the last line (`validate` says so in a note);
- the clip's **`"lastLineEnd"`** (lyric time, like the stamps), which wins over an end mark.

ave ends the last line there by giving the engine an interlude line at that time (the engine's own syntax),
which it then leaves out of the plan: the lines before it are planned exactly as without it. The engine still
shows a line at most `max(3.6 s, 0.5 s a character + 1.2 s)` from its start. Needs the last line to have a time
stamp of its own; a time before the line starts is named and left out.

Lines without a time stamp get estimated times (between the stamped lines around them; ~1–5 s by
length). Problems are reported with the line number (of the file for `lyricsFile`):

```
error: tracks[1].clips[0].lyrics: line 4: malformed time stamp "[01:2x.00]" (it would be shown as lyric text); write [mm:ss.xx], e.g. [01:23.45]
error: tracks[1].clips[0].lyricsFile: lyrics/song.lrc line 7: unclosed emphasis: a "*" has no partner (write *word*); it would be shown as a literal *
warning: …: line 9: time [00:31.00] is earlier than line 8 ([00:33.50]); the engine sorts lines by time, so they are shown in a different order than written
warning: …: line 12 ("最後の行") starts 18.2s into the clip, after it ends (17.5s): it is never shown
```

## Parts of a line

The engine cuts every lyric line into one or more **shots** and builds each shot from one **part** of each
category, picked at random from the seed. `lines` pins parts on chosen lines; everything not pinned stays
random. The parts are the engine's — ave lists them from your copy (1,715 in JIZURA 0.13.0):

| category | parts (0.13.0) | field of a line | what it is |
|---|---|---|---|
| `layout` | 364 | `"layout"` | how the text is set (centre, vertical, scattered, a sign, a scroll …) |
| `enter` | 251 | `"enter"` | how the text comes in |
| `hold` | 102 | `"hold"` | its motion while it stays |
| `exit` | 221 | `"exit"` | how it goes |
| `decor` | 260 | `"decor"` — a list of 0–3 | decorations around it |
| `treatment` | 122 | `"treatment"` | outline, extrusion, marker … (`"none"` = plain) |
| `background` | 130 | `"background"` | a graphic behind it (`"none"` = plain; drawn in `"mode": "full"`) |
| `camera` | 71 | `"camera"` | the camera move over the shot |
| `effect` | 138 | `"effect"` | the screen effect at the start of the shot (`"none"` = none) |
| `transition` | 56 | `"transitionOut"` | how the next line takes over (`"none"` = a plain cut) |

```sh
ave list lyric-parts                       # counts per category and set, how to look further
ave list lyric-parts enter                 # every entrance: id, names (Japanese / English / Chinese), set, mood tags
ave list lyric-parts --search petal        # search ids, names, sets, mood tags
ave lyric show film.json                   # what the engine picked: every line, every shot (* = pinned)
ave lyric show film.json --time 12.5       # the line and shot on screen at 12.5 s, and its parts
ave lyric pin film.json --line 12 enter=slideL layout=vcols    # pin parts on line #12
ave lyric pin film.json --line 3-5         # pin what lines #3–#5 show now (all categories)
ave lyric unpin film.json --line 12 --only enter
```

```jsonc
{ "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 60, "lyricsFile": "song.lrc", "look": "noir", "seed": 7,
  "lines": [
    { "text": "夜明けの色を覚えてる", "enter": "slideL", "layout": "vcols" },
    { "text": "サビの一行", "nth": 2, "decor": ["rings", "grid"], "transitionOut": "none" },
    { "text": "最後の行", "seed": 3, "shots": [{ "layout": "huge" }, null, { "exit": "explode" }] }
  ] }
```

| field of an entry | meaning |
|---|---|
| `text` | the line, as sung (time stamps, `*…*`, `/`, a final `!`, `\|note`, spaces and letter case do not matter) |
| `nth` | when the text is sung more than once: `1`, `2`, … (time order), or `"all"` |
| `seed` | the line's own variation of what is not pinned (`0` = the clip's) — the lines after it stay, see below |
| `layout` … `transitionOut` | the pinned parts; a value is for every shot of the line (`transitionOut`: the join into the next line — the joins between the line's own shots are pinned per shot, in `shots`) |
| `shots` | per shot (1st, 2nd, …): wins over the line's values; `null` / `{}` = as the line; `transitionOut` here = into the next shot |

**Why lines are found by their text.** A line number shifts when a line is added above, and a mistyped
number pins the wrong line without a word; a text that no longer matches (the lyrics changed) is an error
that names the closest lines. Repeated lines (a chorus) need `nth`, or `"all"` to pin every time it is
sung — an entry with a repeated text and no `nth` is an error that lists them with their times. A line sung
twice from one row (`[00:12.00][00:45.00]…`) counts twice. `ave lyric show` numbers the lines (`#12`) for
the command line; `ave lyric pin --line 12` writes the text for you.

**Checks** (`ave validate`; `ave lyric pin` prints the warnings its edit brought, and so does the storyboard's
`apply` in the skill):

```
error: tracks[1].clips[0].lines[0].enter: unknown entrance "slidel"; closest: "slideL" (左からスライド), "slideR" (右からスライド), "slice" (スライス) — ave list lyric-parts enter --search "slid"
error: tracks[1].clips[0].lines[0].camera: "vcols" (縦書き) is a layout, not a camera: put it in "layout"
error: tracks[1].clips[0].lines[1].text: no lyric line reads "夜の街に灯りがとも"; closest: #1 at 00:00.40 "夜の街に灯りがともる", #2 at 00:02.60 "ひとりで歩く帰り道", … (ave lyric show lists the lines)
error: tracks[1].clips[0].lines[2].text: "ひとりで歩く帰り道" is sung 2 times (#2 at 00:02.60, #5 at 00:08.50): add "nth": 1–2 for one of them, or "nth": "all"
warning: tracks[1].clips[0].lines[0].enter: line #3 at 00:04.80 shot 1: the entrance "slideL" is not shown: the shot takes over from the one before with the transition "knStripSlam", which replaces it — pin "transitionOut": "none" on line #2 to show it
note: tracks[1].clips[0].lines[1].layout: "hrCctv" (監視モニター) belongs to ホラー (horror), switched off for random picks ("parts"): a pinned part is used anyway — the switches only limit what the engine picks at random
```

### Part sets

Every part is in one set — base, extra (追加分), extra2 (追加分2), typo (文字PV系), kinetic (キネティック), horror
(ホラー); wa (和風) marks Japanese motifs in any set; typo / kinetic / horror parts of extra2 need both switches.
In JIZURA 0.13.0:

| category | parts | base | extra | extra2 | typo | kinetic | horror | wa (of them) |
|---|---|---|---|---|---|---|---|---|
| layout | 364 | 72 | 68 | 135 | 33 | 29 | 27 | 28 |
| enter | 251 | 53 | 47 | 99 | 17 | 19 | 16 | 11 |
| hold | 102 | 26 | 12 | 35 | 9 | 11 | 9 | 5 |
| exit | 221 | 47 | 39 | 88 | 16 | 16 | 15 | 9 |
| decor | 260 | 60 | 55 | 100 | 16 | 12 | 17 | 23 |
| treatment | 122 | 25 | 27 | 45 | 9 | 7 | 9 | 6 |
| background | 130 | 25 | 37 | 46 | 6 | 6 | 10 | 8 |
| camera | 71 | 16 | 12 | 23 | 4 | 10 | 6 | 3 |
| effect | 138 | 32 | 34 | 51 | 6 | 6 | 9 | 6 |
| transition | 56 | 0 | 20 | 20 | 5 | 6 | 5 | 3 |
| **all** | **1,715** | **356** | **351** | **642** | **121** | **122** | **123** | **102** |

(typo, kinetic and horror count their parts of extra2 too: 71 each.) **ave switches every set on**: random
picks may use all 1,715 parts (minus the engine's 8 built-in screen effects, which it fires itself). The
engine's own editor leaves extra, extra2 and horror off — random picks there use 457 parts — a choice of its
editor (a first start looks like its first version; horror is a genre), not a technical one: no set is tied
to a language or slower. Switch sets off per clip with `"sets": { "horror": false }`. The switches only decide
what the engine picks **at random**; a pinned part is always used (the engine's per-line override), and
`validate` says so in a note. `ave list lyric-parts --project film.json [--clip <id>]` marks for every part
whether random picks of that clip can use it, and why not.

### What a pin changes

ave gives the pins to the engine through its own per-line override (`project.overrides[line]`), without
changing the engine. The override has two kinds of entries, and they behave differently:

- **Line level** (`layout`, `enter`, …, `decor` as a list, `seed`): replaces the random pick — but then the
  line's random stream and the engine's "recently used" memory move on differently, so other parts of
  the line and of later lines change too (measured over 96 configurations, two decorations pinned this
  way on one line: the next line changed in about 60 % of the cases, a line after that in about 40 %).
- **Per shot** (`cutTech[shot]`: layout, entrance, hold, exit, one decoration, treatment, background, camera,
  transition): applied on top of the random draw with its own random stream; the draw and the memory stay
  as if nothing had changed. Its parameters (positions, sizes, colours of the part) are drawn anew, even for
  the part that was there.

ave uses the per-shot entries, and only where the pinned part differs from what the engine draws anyway —
so pinning what is shown changes nothing. Measured, frame by frame (`test/lyric-parts.test.ts`): pinning
every line's current parts changes **no frame**; a pinned layout + entrance, or hold + exit + two
decorations + treatment + background + camera + effect, changes only the frames of that line; the plans of
72 configurations (styles, seeds, `unify`, `typeset`, the extra sets) × every line × every category: no other
line changes. What the engine itself shows beyond the line:

- **The first moments of the next line** — up to 1.6/24 s + one animation step (≤ 0.15 s at the default 12
  drawings a second): the engine's chromatic ghost copies show what was on screen 1.6/24 s earlier, and
  the picture moves in steps.
- **A transition into the next line** (drawn by the engine, or pinned) shows both shots for its length
  (0.12–0.6 s): the end of this line is part of it.
- **`transitionOut`** changes this line's last shot (its exit becomes a cut) and the next line's first shot
  (its entrance becomes a cut, or comes back with `"none"`) — the two lines it joins, nothing else. ave also
  gives the engine the entrance it drew there, so its memory of entrances (which steers later lines) stays.
  (Under `unify`, "none" where the engine morphed two shots cannot be given that memory; `validate`
  names any other line that changes — none did in the measurements.)
- **A transition replaces the entrance and the exit around it**: a pinned `enter` on a shot that takes over
  with a transition is not shown (nor a pinned `exit` before one); `validate` warns and says which
  `transitionOut` to pin `"none"`. `typeset` shows one decoration per shot and never a treatment together
  with a decoration; `unify` morphs some shots out of the one before (warned the same way).
- **A line's own `seed` or shot count** (`single`, `cuts`, `starts`) uses the engine's line-level override: it
  re-rolls that line, and the engine's memory and colour scheme would move on differently for every line after
  it. ave locks those lines to what they show without it (the engine's lock of a line: shots, parts, parameters,
  colours, accents; the shot starts and the delay between characters, which the lock does not keep, ave gives
  back) and keeps the join into the line from the one before as it was: only that line changes (and, with
  `"repeats": "same"`, the times it is sung again). Measured on a film of 21 clips: two pins changed 7 lines of
  later clips before, none now (`test/lyric-style.test.ts`, `test/lyric-parts.test.ts`). `validate` names any
  other line that still changes.
- **`transitionOut` of a line** is its join into the next line. Between the line's own shots the engine joins
  them by itself (a transition, or `morph` under `unify`); those joins are pinned per shot — `"shots": [{
  "transitionOut": "none" }]`, `ave lyric pin … --shot 1 transition=none`. `validate` warns when a line pins
  `transitionOut` and its own shots are still joined by a transition.
- **The whole film as it is now**: `ave lyric pin film.json --all` (no `--clip`) pins what every line of every
  lyric clip shows — to keep the picks while a clip's settings change (`seed`, `deny`, `moods`, `sets`, the
  engine's version), which re-roll every line that is not pinned. A pin of one line never needs it.

**Done by ave, not by the engine.** The engine has no per-shot override for a second or third decoration
nor for screen effects. ave adds them to the engine's plan before drawing, the same in every page
(`src/core/lyric-parts.ts`): extra decorations take the drawing parameters the engine's own part preview
gives them (a decoration the engine drew keeps its own); `effect` replaces the library effect the engine
drew at the start of each shot of the line (or adds one, at the effect's own strength; `"none"` removes it)
— the built-in accents (colour split, shake, slice glitch, flash …, steered by `fx.glitch` / `fx.chroma`) stay.

### Parts in the editor

- **Inspector → Parts per line**: every line (● = pins); the selected line's categories with their values
  (one per shot when they differ), ▾ to pin another part (search by id or name; *random* unpins), ✕ to
  unpin, **Pin all as shown**, **Unpin this line**.
- **Library → Lyric parts**: every part of the engine by category, searchable (id, names, set, mood); a
  click pins it on the line selected in the inspector (Shift on a decoration: add it to the line's). The
  pictures are drawn by the engine from its own preview plan of a single part — a sample word (`字面`, or a
  longer one where a layout needs it), every other category at a neutral choice (layout centre, entrance
  pop or cut, hold breathe or still, no decoration or treatment, plain background, camera push, no screen
  effect; a transition between two shots) — in the clip's style, at 320×180: a still when the card scrolls
  into view, a 12-picture loop (2.4 s) on hover. Drawn on demand in the page, one at a time (about 5–80 ms
  a picture, 40–80 ms a loop on this machine), cached for the session (up to 3,000 pictures); never all 1,715
  at once.

Every change is an ordinary edit of the project file (minimal diff, undo/redo).

### At a time: which line and shot

```
$ ave lyric show film.json --time 3.0
00:03.000 (frame 90) · clip "lyric" at 00:03.000 · line #2 "让每一帧都听话" · shot 1 of 2
    shot 1/2  00:02.600–00:03.959  layout vcols* · enter slideL* · hold drift · exit knDiveGlyph · decor speedCorner · treatment none · background bigChar · camera stepZoom · effect none  → none
```

Every lyric clip on screen at that time (film time; several `--time`, `--json`). Between two shots (a
pause) it names the line and says so.

### Unify: morphs

With `"unify": true` the engine joins the shots of one line now and then (40 % of the joins, 85 % on a line
that comes back) with a morph of 0.28–0.6 s: the characters both shots share glide from their old place to
the new one, the rest of the old shot melts away (drips, swells, blurs out) and the new characters condense
out of a blur (the engine's `src/08_planner.js` and `drawMorph` in `src/09_render.js`; ave draws it as the
engine does). On the engine's own background it reads as a transition; over a picture, with big type, the
middle of a morph looks like two settings of the line on top of each other. `ave lyric show` marks the shot
before it `→ morph`; `ave lyric pin … --line <n> --shot <that shot> transition=none` makes that join a plain cut.

### Repeated lines shown the same

`"repeats": "same"`: a line sung again (the same text) shows what it showed the first time — the same shots, parts,
their parameters, colour scheme and accents. The first time may be in an earlier clip: clips are read in the order of
the project, each remembers what the lines it shows look like, and a later clip with `"repeats": "same"` takes them
over. A pin on the first time holds for the later times too (unless an entry pins them; an entry's own values win,
category by category; `ave lyric show` says `pins of its first time, in "<clip>"`). How: the engine's own lock of a
line (`overrides[line].lock` with the line's snapshot, `J.lineSnapshot`), worked out in Node and given to the page
with the plan. The lock is what the line showed **without** its pins — they are put on top of the later time like
pins of that clip — and a line a clip does not show is locked to what it showed without its own seed or shot count:
a pin changes its line and the times it is sung again, never what the engine remembers for the other lines. The engine's `unify` does this too, but in one switch with section palettes, キメ, morphs between the
shots of a line and thin → bold on Noto Sans / Serif JP's variable weights (which do not follow `fontRoles`); with
`repeats` it is not needed. A lock changes what the engine remembers for the lines after it (recently used parts), so
the other lines may draw otherwise than without it.

### Can a line be read: `ave lyric check`

```
$ ave lyric check film.json --sheet out/lines.png
#10  "…"  (clip lyric-2)  [layout tzHook · enter tzCountSet · hold wzFurin · exit cut]
    00:25.225 middle: 1 of 5 characters not drawn (yet / any more)
    00:25.620 before it leaves: reads
75 lines (77 shots) checked in 20 lyric clips: 71 shots read at both moments, 6 do not (above); 44 draw faint copies of their words around them (a note: the words themselves read)
```

Every shot of every line (one shot a line, or one per `/` part) at two moments: its middle (after its entrance) and
the last moment before its exit starts. The engine draws each moment in a page with its glyph log on (every glyph it
draws: character, centre, size, angle, opacity), and once more with the words left out: a glyph box that does not
change is covered by something opaque, or its glyph was broken into pieces flown elsewhere. Named per moment:
characters not drawn (yet / any more), faint (opacity under 0.5), covered, outside the frame, out of reading order
(each step from one character to the next must go forward — right, down, both, or to the next row / column — after
turning by the character's own angle), other characters instead (a count-in), too small (under 16 px at 1080 lines).
A character squashed to under half its width in height, or pulled to over 3.5 times (a condensed layout draws them
2–3 times taller than wide: that reads), and a copy as big and as opaque laid over the words 12–60 % of a character
off (a double image) are named too. Copies of the line around the one that reads (a layout repeating it in faint rows,
a trailing hold, a small caption) are a note. The box a glyph is sampled in follows its whole transform (a condensed
glyph is sampled as tall as it is drawn). Exit 1
when a shot does not read. `--sheet`: one frame per shot (its middle), labelled with the line; `--all`: every shot;
`--json`. What it does not see: a picture behind the words (that is `ave layout` / the storyboard check's words-check),
a blur that keeps the glyph in its box, glyphs cut into strips or torn by an effect on the pixels (the glyph log still
has them whole) — look at the sheet.

### Trying parts on a line: `ave lyric try`

Which of 364 layouts suits this picture and this line? Look, on your own film:

```
$ ave lyric try film.json --line 15 --parts layout --random 48 --seed 11 --measure -o out/try.png
…\out\try.png  (48 parts on line #15, 48 frames)
    1. layout:justified            版面 / Justified  covers 23 %
    3. layout:poster               ポスター / Poster  covers 35 %
    …
done in 13.12s
```

One labelled contact sheet: the line (`--line <n|text>` as `show` numbers it, or `--time t`: the line on screen
then) once per part, over the picture under it in the film (rendered once, the tracks with words left out),
in the clip's look, mode and box. `--parts` picks what to try: a category (`layout`), `"category:pattern"`
(`layout:ty*`), a part id (`huge`), a named list (`@opaque`, `@readable`) — repeatable; `--search`, `--pack`,
`--set`, `--mood`, `--flag`, `--covers` narrow all of it; `--random N` (`--seed`) draws N. `--frames hold` (one
frame each, the default) or `enter,hold,exit` / `all`. The other categories of the line: as the film shows
them (`--rest film`, default), plain (`--rest plain`: centre, fade in, blur out, nothing else) or the engine's
draw (`--rest random`). `--look`, `--mode full` try another look, or a full-screen card; `--font-roles look` draws
with the look's own fonts (comparing looks), `--font-roles display=shippori,serif=mincho,body=mincho_light` with those
(comparing fonts) — the clip's `fontRoles` otherwise. `--measure` records
how much of the frame each part covers (its hold frame against the picture: text, plates, backgrounds) for
`ave list lyric-parts --covers`. How: a temporary project next to the film — the picture as an image and one
lyric clip that sings the line once per part with that part pinned (`"lines"` with `nth`), planned once,
rendered as one sheet; removed afterwards (`--keep` keeps it). At most 400 frames on a sheet.

## How many shots a line gets

The engine cuts every line into **shots** (each with its own layout, entrance, exit …; `ave lyric show` lists
them). Its rule (`src/08_planner.js`): the line is split into word groups (by `/` in the lyrics where you put
one, else by its own phrase chunker); the number of shots is the line's visible time ÷ a shot length of
1.3 s (`"fx": { "density": 0 }`) to 0.5 s (`density` 1; the engine default 0.55 gives about 0.86 s), at most
one per word group; and when there is time left for more shots than groups, one more: the **recap shot**,
the whole line again (`ave lyric show` marks it `(recap: the whole line again)`). A `!` line is one big shot
only under `unify` (its キメ). In a whole song at the default density that is about three shots a line, some of
half a second, each drawn at random on its own — a line that changes its look two or three times before it
is sung.

What steers it:

| | what | where |
|---|---|---|
| `"split": "line"` | one shot a line, from when it appears to when it ends; a line with `/` gets one shot per part, no recap | the clip |
| `"fx": { "density": 0.2 }` | fewer, longer shots (the engine's count) | the clip |
| `/` in the lyrics | the line is cut exactly there (`風が少しだけ/冷たい夜に`) | the lyrics file |
| `"single": true` | this line in one shot (`false`: the engine's count, even under `"split": "line"`) | `lines` |
| `"cuts": 3` | exactly three shots (the word groups split to that count), no recap | `lines` |
| `"starts": [0.8, 1.9]` | where shots 2 and 3 start, seconds into the line (0.22 s apart at least) | `lines` |
| `"lineLook": "line"` | the shots of a line keep its first shot's layout and background (entrances, exits, cameras still differ); pins win | the clip |

The recap shot has **no switch of its own in the engine**; `"cuts"` (any count) and `"single"` leave it out, and
so does `"split": "line"`. `ave lyric pin film.json --line 12 cuts=2 starts=1.4` (or `single=true`, `cuts=none`)
writes them. A line's own count changes how the engine draws its parts, and through its memory of recently used
parts some later lines too: `validate` names them, as for a line's own `seed`.

## Choosing what the engine picks

Without them a clip draws from all of the engine's parts (every [part set](#part-sets) on). Four clip fields
steer its random picks — for a section, a mood, a picture (try parts on it first: `ave lyric try`); `sets`
switches whole part sets off; pinned parts (`lines`) are used whatever they say.

```jsonc
{ "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 60, "lyricsFile": "song.lrc", "look": "sakura",
  "deny": ["@opaque", "@slates", "layout:kn*", "decor:confetti"],
  "moods": ["calm", "emotional", "editorial"],
  "schemes": "dark-text" }
```

**`deny`** — parts random picks must not use, given to the engine as its own "enabled" map (what its random
picks may use; a category with nothing left falls back to its plain part — see [Random picks: what is
named](#random-picks-what-is-named)). An entry is
a part id (in every category that has it: `"cut"` is an entrance and an exit), `"<category>:<pattern>"` with
`*` for anything (`"layout:kn*"`, `"decor:*Bubble*"`), `"*:<pattern>"` (every category), or a named list:

| list | what | in 0.13.0 |
|---|---|---|
| `@opaque` | cards, plates, signs, paper, windows, and transitions that fill the frame — they cover the picture under a text layer. Measured: every part whose own preview (the engine's one-part plan, transparent layer, styles noir and paper, three moments) covers ≥ 35 % of the frame with opaque pixels, except where that is the text itself (layout `huge`, exit `knDiveGlyph`, entrance `stamp`). The plain centre layout covers 3.7 %. Added by hand after a whole song over an illustration: layouts `curtain` and `crossBands` (they close the frame in other styles) | 89 layouts, 23 transitions |
| `@slates` | SCENE / CUT / TAKE boards, REC monitors, screenplay slugs, timecodes, data columns, a news ticker (found in the parts' drawing code). The engine's HUD frame (title, REC, line counter) is not a part: `"fx": { "hud": "off" }` | 5 layouts, 2 decorations |
| `@3d` | faux-3D objects: cubes, cylinders, isometric stacks, a perspective wall, the cube transition | 9 |
| `@ui` | app / web interface gimmicks: search bar, chat, notifications, browser windows, dialogs, progress bars, cursors, like counters | 25 |
| `@flashes` | screen effects that flash the frame, and entrances / exits / transitions that sweep it with a block of the style's colour — they can fail the flash-safety check of `ave check` (in a whole-song test the diagonal wipe's orange block was a saturated red flash; later the transition `knCornerSwing` and the effect `posterize`, each confirmed alone on a test film) | 7 effects, 1 entrance, 1 exit, 2 transitions |
| `@still-mv` | parts that looked cheap or broke the words apart over one illustration in a whole-song still MV — plates, tapes, tags and capsules; text cut, split, stacked, repeated, rotated or flown along a path; giant glyphs over the subject; counters, dates, QR codes, lower thirds; effects that flash, burn, posterize or shift the hue; entrances and exits that shatter, spin, fall or assemble glyphs, or leave trailing copies; checked one by one, each pinned on a line over a picture. A coarse filter for a section that should stay restrained; it also takes away parts that make a chorus (`huge` is in it). Not a judgement of the parts in other films | 26 layouts, 1 entrance, 5 exits, 11 decorations, 4 backgrounds, 10 effects |

`ave list lyric-parts @opaque` lists what a list holds in your engine (ids another version lacks are left out).
The lists are curated for JIZURA 0.13.0: parts a later version adds are not in them. None of them is used
unless a clip names it.

**`allow`** — the other way round: random picks only from these parts, in each category an entry names
(the categories it does not name stay as they are). Same entries as `deny` (ids, `"<category>:<pattern>"`,
`"*:<pattern>"`) and one named list. `deny`, `moods` and the part sets still apply on top, and a category left
with nothing falls back to its plain part (named, see below — unless the plain part is one you allowed:
`"effect:none"` is how to say "no effects", `"layout:center"` puts the plain layout into the pool).

| list | what | in 0.13.0 |
|---|---|---|
| `@readable` | words you can read at once in every frame: plain horizontal settings (`center`, and `quote`: the line between corner brackets), entrances and exits that fade, blur, wipe or slide whole words, quiet holds, slow camera moves, a few thin rules; no effects, backgrounds or transitions. A choice for a quiet section, a long line, a busy picture — not a default for a whole film (it makes one kind of subtitle of everything). Left out on purpose: the vertical setting `vcols` (it repeats the line in faded columns), `tyBaseline` and `justified` (small, or under a texture of repeated lines), `tyFullTrack` (a long line spread thin across the frame, every glyph with its own block or bar when it types in or wipes out), the decoration `tyTextRule` (a rule of tiny copies of the line) | 2 layouts, 9 entrances, 5 exits, 6 holds, 2 decorations, 3 treatments, 6 camera moves (34 parts; and "none" for decoration, background, effect, transition) |

A list name is for one field: `"allow": ["@still-mv"]` is an error (it names a `deny` list), and the other way
round. `"<category>:@list"` takes the list's parts of one category only (`"enter:@readable"`: its entrances) — what a
storyboard writes when it merges `allow` category by category.

**Measured lists of parts that keep words from being read** (for `deny`; none is used unless named): `@scramble`
(characters out of reading order), `@slow-reveal` (an entrance needs 1.3 s or more before 10 characters are whole),
`@count-in` (other characters first: digits, random letters, a split-flap), `@occlude` (a screen effect or transition
covers, replaces or displaces the words at a shot's start), `@smear` (an exit breaks, blurs, burns or drops the
words 0.3–0.55 s before the line leaves; a hold or layout keeps characters faint or covered), `@faint-copies` (a hold or
layout draws the line again in rows of about its size, fainter). Measured by `scripts/lyric-readability.ts`: every part
pinned on a 10-character line of 4 s (the other categories plain), drawn by the engine at the moments its category
acts, judged from the engine's glyph log and the picture (see [Can a line be read](#can-a-line-be-read)). Each list
says below which length of a line it should not be used (`ave list lyric-parts @smear`). `@stars`: star and sparkle
decorations, the starfield background, the star glint effect (by their names and drawings).

**`@own-fonts`** (for `deny`): parts that draw text in a font of their own instead of the clip's `fontRoles` — the
lyric itself in a brush face (the 和風 boards), handwriting (notes, letters, postcards), a pixel face (LED, a
handheld), the style's mono face (a terminal, a receipt, a punch card, `knTypeSlam`, the outer ring of `orbit`), a
type specimen, ransom letters; or labels and numbers in a heavy gothic (signs, price tags, tickets). Measured by
`scripts/lyric-fonts.ts`: every part pinned on a 10-character line with the three roles pinned to one font each (two
sets of roles, five seeds for the categories that choose fonts), the page's font probe naming every family drawn
([Fonts](#fonts)); 52 parts measured, 4 more from the parts' code (they pick such a face at random less often). The
other 1,659 parts drew only the roles (and the HUD's mono face).

**`moods`** — the engine tags most parts with moods (`calm` `editorial` `emotional` `glitch` `graphic`
`horror` `pop`; `ave list lyric-parts` shows them per part). With `moods`, random picks use only parts with
at least one of them; parts without tags (the plain cut, "none") stay. Through the same "enabled" map. (The
engine's own `mood` project field is read only by its おまかせ randomiser, not by its planner; ave does not
use it.)

**`schemes`** — every style has 2–4 colour schemes (text and background colours) and switches between them
line by line. `"dark-text"`: only the schemes with dark text on a light background (a daylight or light
picture under a text layer); `"light-text"`: light text on a dark background; `[0, 2]`: those indices.
Each cut keeps the engine's pick of scheme, mapped into the allowed ones (ave's step on the plan: the
engine has no such setting). Some styles have no dark-text scheme (crimson, hud, transit, mono…): `validate`
warns and lists the style's schemes; pick another look, or set the text colour with `"colors": { "fg": … }`.

### Random picks: what is named

What a clip names that its random picks can **never** use is said by `validate` (and `ave lyric show`, `ave lyric
try`, the storyboard's `apply`), each message starting with `random picks:` — which id, kept out by what, how to
let it in:

```
warning: tracks[1].clips[0].allow[0]: random picks: "layout:xdSlowSpread" is never drawn at random here — its part set 追加分2 (extra2) is off ("sets": { "extra2": true } switches it on)
warning: tracks[1].clips[0].allow[2]: random picks: "layout:xd*": 30 of its 30 parts are never drawn at random here — part set 追加分2 (extra2) off ("sets": { "extra2": true }): xdTide, xdKaraoke, …
warning: tracks[1].clips[0].allow[1]: random picks: "layout:poster" is never drawn at random here — it is in "deny" (deny[1] "layout:poster")
warning: tracks[1].clips[0].allow[0]: random picks: "layout:xdSlowSpread" is never drawn at random here — it has none of the clip's moods (pop; its own: calm, emotional, editorial)
error: tracks[1].clips[0].allow: random picks: no layout is left for random picks: the engine would draw "center" for every shot — "allow" names xdSlowSpread (its part set 追加分2 (extra2) is off …). Switch the set on ("sets"), take the parts out of "deny" / "moods", or allow others ("layout:center" in "allow" if "center" for every shot is what you want)
warning: tracks[1].clips[0].allow: random picks: 2 shots are drawn with "center" — line #3 (shot 1, 9 characters), line #4 (shot 1, 10 characters): none of the layouts random picks may use here takes lines that long (huge: up to 8)
```

A category left with **nothing** is an **error** when its plain part is something you would see on every shot —
a layout (`center`), an entrance or exit (`cut`), a hold (`still`), a camera (`push`) — and a warning for the
others (no decoration, treatment, background, effect or transition is a normal state). A layout depends on the
line's length too (each says how many characters it takes: `huge` up to 8, `tile` up to 12, `poster` up to
16): the shots of lines no layout of the pool takes are drawn with `center`, named in one warning per clip.

## Several lyric clips in a row

One song, several clips (a look, a pool, a direction per part): put lyric motion clips one after another, each with `"offset"` = its start (lyric
time = film time) and **`"range": "clip"`** — a clip then shows exactly the lines that **start** while it is
on, each to its end. A line belongs to one clip only: never cut by the clip before, never repeated by the
next.

```jsonc
{ "id": "verse", "type": "lyricMotion", "start": 0, "duration": 31.2, "offset": 0, "range": "clip", "lyricsFile": "song.lrc", "look": "noir" },
{ "id": "chorus", "type": "lyricMotion", "start": 31.2, "duration": 28.8, "offset": 31.2, "range": "clip", "lyricsFile": "song.lrc", "look": "magenta" }
```

- Put each boundary **where a line starts** (`ave lyric show` lists the times; clip times are whole frames —
  31.2 s is frame 936 at 30 fps). A line that starts in a clip but runs past its end is cut there, and
  `validate` names it with the fix: `line #3 "…" starts in this clip (lyric time 00:05.00) but ends 1.50 s
  after it: lengthen the clip by that, or let the next clip start where the line starts`.
- The engine plans the whole song for every clip and ave leaves out the other lines (their cuts stay in
  their place with no length, so the cut numbers the engine draws — "CUT 07" — are those of the whole song).
  Measured (`test/lyric-select.test.ts`): the first clip gives the same frames as one clip over the whole
  song; the second the same as the same clip without `range`, except its first moments — the engine's
  ghost copies or a transition of the line before (up to 0.6 s) are not drawn there, that line being the
  first clip's. Compared with one clip over the whole song, the second clip's lyric time is clip time +
  offset: in that measurement 3 single frames of 78 differed where a short effect starts or ends exactly on
  an animation step (a rounding difference of that sum).
- Other ranges: `{ "from": 30.5, "to": 70 }` — the lines that start in that lyric time; `{ "fromLine": 12,
  "toLine": 30 }` — lines #12–#30 as `ave lyric show` numbers them. The same lyrics file serves every clip:
  no splitting by hand.

## Portrait and keeping the centre free

In a 1080×1920 project the clip takes the 9:16 design (`"aspect": "auto"` or `"9:16"`). `"centerFree": true`
lays every shot out in two bands around the middle — top and bottom (`"centerDir": "tb"`, default) or left and
right (`"lr"`, each 34 % of the width) — and the middle keeps only backgrounds and screen effects.
Measured on the lyric layer alone (`node scripts/lyric-vertical-check.ts`: the Chinese example lyrics,
crimson, 22 moments; and Japanese, noir):

| | lyric pixels in the centre band | outside the feed safe area (x 60–930, y 250–1520) |
|---|---|---|
| no `centerFree` | 55 % / 50 % | 31 % |
| `"centerDir": "tb"` | 0 % / 1 % | 54 % / 51 % |
| `"centerDir": "lr"` | 0.5 % / 0 % | 36 % / 24 % |
| `"tb"` in a 714×1270 box at [495, 885] | (the box's own middle) | **0 %** |

The bands are in the frame's top and bottom thirds — partly where a feed's interface sits. For feeds, give
the clip a 9:16 box inside the safe area (`"size": [714, 1270], "position": [495, 885]`; the clip draws only
inside its box). `ave layout --every 1` checks readability as usual. The script writes the frames it measures
to `out/lyric-vertical/` (`test/lyric-vertical.test.ts` checks the centre band and the safe-area box).

## Fonts

The styles name specific typefaces (e.g. `noir`: Noto Sans JP Black, Dela Gothic One, Zen Kaku Gothic
New, Noto Serif JP, IBM Plex Mono). A face is used when it is

- in the project's [`"fonts"`](schema.md#fonts), or mapped by its **`"fontMap"`** — a family name that code
  asks for, served from a local font file ([docs/modules.md](modules.md#options-for-third-party-engines)):
  ```jsonc
  "fontMap": { "Dela Gothic One": "fonts/DelaGothicOne-Regular.ttf",
               "Noto Sans JP": [{ "src": "fonts/NotoSansJP-VF.ttf", "weight": "100 900" }] }
  ```
- in the **font store** (an open font ave fetched), or installed on the machine.

A face nothing provides is **fetched** when the film is rendered, previewed or tried (`ave lyric try`) — only
open fonts (SIL OFL / Apache) from the Google Fonts repository, kept with their license, installed for the
user; `ave fonts install --project film.json` does it now, `ave fonts install --engine` for every family the
engine knows ([fonts.md](fonts.md): what is requested, where it goes, how to turn it off). Until then — and
when downloading is off — the engine's own fallback list applies and `validate` says which face is drawn instead:

```
warning: tracks[1].clips[0].look: look "noir" uses fonts that are not available here (not installed, not in the project's "fonts"
  or "fontMap"): "IBM Plex Mono" (mono) → drawn with "Noto Sans JP"; … — it is fetched from Google Fonts (open fonts only) when the
  film is rendered or previewed, or now with `ave fonts install`. A font file of your own: "fontMap": {"IBM Plex Mono": "fonts/…ttf"} …
```

`validate` reads the installed families from the font files' name tables (cached in
`.cache/system-fonts.json`); the render page checks again in the browser and reports (through the
module warning channel) a face that is missing only there.

### What a film really draws: `ave lyric fonts`

`ave fonts --project` lists the faces the styles and plans *ask for*. `ave lyric fonts film.json` measures what is
drawn: every shot of every line, at its middle and just before it leaves, drawn by the engine in a page with its glyph
log on (each glyph's canvas font, size, opacity) and with `fillText` / `strokeText` watched for text a part writes on a
canvas itself. Per family: in how many shots, for the lyric's own characters or for other text (labels, numbers);
a Latin-only face (IBM Plex Mono) draws Japanese with the next family of its list (IBM Plex Sans JP); text in the HUD's
mono face that is none of the lyric's characters is HUD — listed, not counted. Then the looks of the clips and their
colours (`colors`: accent, ghosts).

```
$ ave lyric fonts film.json
…ilm.json: 80 shots of 75 lines in 21 lyric clips, each drawn at its middle and before it leaves
font families drawn (shots that show them):
  Noto Serif JP 300/500                18 shots (23%)  lyric 17 · other text 4  — #2 00:05.085, …
  Zen Kaku Gothic New 900              17 shots (21%)  lyric 17 · other text 0  — #1 00:02.045, …
  …
  IBM Plex Mono 500 (HUD)              21 shots (26%)  lyric 0 · other text 21  — …
10 families (the HUD's mono face not counted)
looks: ocean 45 shots (10 clips) · sumi 19 shots (7 clips) · sunset 16 shots (4 clips)
colours: the look's own colours (no "colors") in every lyric clip
```
(A film with three looks and no `fontRoles`: each look has 1–3 faces a role, picked shot by shot.) `--json` gives
every shot's families too. Pinning `fontRoles` and denying `@own-fonts` brings such a film to the families of the
roles.

## In the editor

Select a lyric motion clip:

- **Inspector → Lyric motion**: *Style* opens a picker with a thumbnail of every style, drawn by the
  engine from the clip's own lyrics at the playhead (a click applies it); *Seed* (↻ = another
  arrangement), *Mode*, *Language*, *Offset*, *typeset* / *unify*, and the main amounts (motion, glitch,
  chroma, decor, density, texture). **Lyrics**: the text (inline lyrics) with its problems listed as you
  type, written to the file when the field loses focus; or the file it comes from. The lines with their
  times — click one to go there.
- **Timeline**: inside the clip, every line's span with a marker at its time stamp (filled flag; hollow
  = time estimated by the engine) and faint ticks where shots change. **Drag a marker** to move that
  line's time: the line's `[mm:ss.xx]` stamp in `"lyrics"` is rewritten (whole frames, between its
  neighbours). Lyrics from a `lyricsFile` are edited in that file (markers are read-only).

Every change is an ordinary edit of the project file: minimal diff, undo/redo, and the rules for
changes made on disk meanwhile apply. The section's texts follow the editor's interface language
(English / 简体中文, [i18n.md](i18n.md); keys `lyric.*`); field names and values in the file do not change.

## Determinism

A frame of a lyric motion clip is a function of (clip, time) only — the same pixels in the preview,
`ave frame` and `ave render`, with any number of workers and in any order. The engine itself keeps
state between frames, so ave's adapter (`src/web/lyric-adapter.ts`) neutralises it:

| engine behaviour | what ave does |
|---|---|
| helper canvases on the GPU when Chrome has one (moved between GPU and CPU by heuristics; ±1 differences that depend on frame order — 165 of 240 frames in the feasibility study) | the module declares the host option `canvas2d = 'cpu'` ([modules.md](modules.md#options-for-third-party-engines)): every 2D canvas is on the CPU raster path, like ave's own; projects whose only modules are lyric clips keep the GPU off |
| grain and paper textures from `Math.random` | the engine gets its own `Math` whose `random()` is seeded per clip (textures, built once in `init`) and per animation step |
| scratch canvases keep their last pixels and size between frames; **root cause of the last unexplained difference** (one 1 px line in 1 of 240 shuffled frames): the offscreen canvas for blurred / glowing text only grows and is cleared only where the next item goes, and drawing it back with a blur samples one pixel beyond — so an earlier, larger item showed at the edge. A second form (±1 at single pixel columns, style `transit`) came from the canvas size alone | a canvas made in an earlier frame is handed out like a new one (its creation size, no pixels) the first time the engine uses it in a frame |
| glyph pieces numbered in the order they are first needed; shatter fragments cached with the first seed that asks | piece ids from (font, character, resolution, index); fragments cached per (piece, seed) |
| per-shot memories (the lyric's last bounding box, for decorations while the text is hidden) | every frame draws with its own copies of the plan's shot objects |
| `J.glyphs.maxRes` and every cache are global in the engine | every clip has its own engine instance (the engine's scripts run inside a factory function: their `window`, `document`, `Math` are the adapter's) |

Checked by `node scripts/acceptance-lyric.ts` (also run by `scripts/acceptance.ts`: 4 workers = 1 worker,
`ave check`, the same frame twice, warm render browsers of the daemon = a fresh Chrome = the preview page) and by
`node scripts/lyric-bench.ts` over 44 configurations — all 27 styles as a text layer, 6 in full mode,
6 in portrait 9:16 with Chinese lyrics, plain lyrics, the extra / horror parts, `centerFree`,
`unify` / `typeset` off: 21,040 frames, each the same in order in one page, in a shuffled order after a
full pass in another page, and split over 4 fresh pages (8-frame batches round robin, like 4 workers);
no request left the page.

Possible consequence of the per-frame shot copies: when the lyric is hidden for a moment *after* it was
shown (end of some exits), decorations that follow the lyric could fall back to the centre instead of
staying where the lyric was last (the engine's own export renders frames in order and remembers it; the
chromatic ghost passes of the same frame usually provide the box). Measured against the engine's own
in-order memory: styles noir, magenta, hud and caution, 510 frames each — no frame differs.

## Performance

Measured on this machine (24 threads, Chrome 156, other renders running at the same time — absolute
times vary by ±30 % from run to run, so both sides were run alternately, twice). Content: the
feasibility study's clip — 4 lines of Japanese, style `noir`, text layer, 1920×1080, 246 frames.

| per 1080p frame | feasibility prototype (module clip) | lyric motion clip |
|---|---|---|
| `init` (per worker) | 2.3–4.9 s | 0.27–0.34 s |
| `render()` average / median / P95 | 39–42 ms / – / 170–200 ms | 18–19 ms / 2.3 ms / 83–93 ms |
| read-back into the renderer | 18–20 ms (`getImageData`/`putImageData`) | a canvas copy |
| same, all of ave's own speed-ups off (determinism measures on) | – | 35–42 ms, P95 172–234 ms |
| `ave render`, 1 worker (wall) | 38–40 s | 21–33 s |
| `ave render`, default workers (wall) | 40–56 s (2 workers: module clips) | 14–22 s (4 workers: CPU only) |
| frames that depend on the rendering order | 1 of 246 (frame 160) | none |

(`node scripts/lyric-bench.ts --seed 4242 --project '{"lang":"ja"}' --duration 8.2 --orders seq`; the
prototype through the same kind of bench.) Blur-heavy styles gain most: style `transit`, frames
380–470 of the example lyrics, 323 ms → 47 ms per frame (render + read-back).

Where the time went and what changed (all without changing what the engine draws, except as noted):

- **The transparent-mode "alpha guard"** — for every active screen event the engine copies the whole
  frame twice and masks it, also for events that draw nothing in that pass (chroma / shake bursts, which
  only move the camera): ~70 % of the render time of a text layer. ave arms the engine's guard only when
  the event really draws, right before its first drawing call. (For events that draw nothing the engine
  would also multiply the alpha of every semi-transparent pixel by itself — glows and edges thinner for
  exactly those frames; ave leaves the frame as it is there.)
- **Blurred glyphs**: on the CPU a canvas filter works on a layer as large as the clip region — the whole
  frame — so one blurred glyph cost ~50 ms (style `transit`: 23 per frame, ~1 s per frame). ave clips
  each blurred glyph to its box plus the blur's reach: a few hundred pixels. The faintest blur tail
  pixels differ by 1–3 levels from a full-frame layer (Skia rescales large blurs on a grid that depends
  on the layer size); the result is the same in every page and order.
- **Frames inside one animation step** (the motion runs at 12 drawings a second by default) are the same
  picture while no screen event, beat pulse or audio energy is active: copied instead of drawn.
- **Read-back**: the clip's picture reaches the renderer by a canvas copy instead of
  `getImageData`/`putImageData` (both canvases are on the CPU); this also keeps the premultiplied pixels exactly.
- `init` no longer warms the caches up by drawing every shot (determinism does not depend on it any more):
  ~0.3 s instead of 1.4–2.3 s per worker.

What is still slow: big glyphs (Skia rasterizes glyphs above ~256 px as paths every time; the engine draws
each glyph up to three times for its chromatic ghosts), full-frame blurs (camera focus pulls), and
the first frame of a shot that breaks big glyphs into pieces (decomposed once per worker).

## Offline

The engine's scripts get `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `Worker`, `indexedDB`,
`localStorage`, `sessionStorage`, `navigator`, `location` and `open` as `undefined`, a `document` without
`<head>` (its Google Fonts `<link>`s cannot be added) and the page's own `document.fonts`; ave never calls
its font loader. The acceptance check records every request of the render and preview pages and fails on
any that is not to the local server.

## Known limitations

- The engine is the user's: its version decides the styles, the parts and their look; a different
  version may lay the same lyrics out differently.
- Line-level times only (the engine has no word timing); karaoke-style word stamps are shown as text (warned).
- Fonts: without the styles' typefaces installed or provided, the engine's fallback faces are used
  (validate lists them).
- Decorations that follow the lyric could go to the centre while the lyric is hidden after an exit (see
  [determinism](#determinism); not seen in the 4 styles measured); blur tails differ by ≤ 3 levels from
  the engine's own rendering; in a text layer, events that draw nothing no longer square the alpha.
- Some layouts draw their own plates or panels (a page, a sign, a screen) — opaque areas also in a text layer (`"deny": ["@opaque"]` keeps them out of random picks).
- Pinned parts (`lines`): a pin keeps its category, not the part's own drawing parameters when the engine
  would have drawn another part there (they are drawn anew); a pin shows from the next line's first moments
  and through a transition into it; a line's own `seed` changes later lines; a second / third decoration and
  the screen effect are ave's addition to the plan, not the engine's mechanism. The part pictures in the
  library show a part on its own with neutral other categories — in a real line it is combined with the rest.
- The named `deny` lists are curated for JIZURA 0.13.0; `moods` follow the engine's own tags.
- `range`: a clip's lyric time is clip time + `offset`; compared with one clip over the whole song, single
  frames can differ where a short effect starts exactly on an animation step.
- Morph transitions (`unify`) compute their glyph positions again in every frame of the morph (slower there).
- Lyrics in a `lyricsFile` are edited in that file, not in the editor; style thumbnails are drawn in
  the preview page and take a moment.
- Audio analysis of the engine (beat detection from the song) is not used; `beatSync` uses the
  project's beat grid instead.
