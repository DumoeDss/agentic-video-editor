# ave for agents

`ave` edits video as a **JSON project file**: you write the file, the tool renders it — the same file always
gives the same frames. You never drag anything: every change is an edit of the file, and you check every
change by looking at rendered frames and reading the tool's numbers.

Commands are `ave …` (installed with `npm link` in the ave folder; without installing: `node ave.mjs …`
there, or `node <ave folder>/ave.mjs …`). `ave doctor` says what works on this machine. This page is the
short version; the rest is one command away:

| `ave guide <topic>` | what is in it |
|---|---|
| `loop` | every step of the work loop: the command, what to read in its output, the usual fixes |
| `choose` | which building block for which job, and what each costs |
| `recipes` | 28 projects to copy (`ave guide recipes lower-third` prints one) |
| `checklist` | what to check before you deliver, and the mistakes we made before |
| `fields` | the fields of the project file on one page |

Exact parameters of every effect, transition, text animation or clip type: `ave list <kind> <name>`
(generated from the code, always current): `ave list effects --names`, then `ave list effects softBlur`.
The full reference, one document or heading at a time: `ave guide ref schema`, `ave guide ref cli frame`
(`ave guide ref` lists them).

## The loop

```sh
ave probe media/a.mp4 media/song.mp3     # 1 what the media is: length, size, fps, audio
ave frame media/a.mp4 --sheet auto -o out/a.png   #   look at a clip (12 frames over it; no project needed)
ave beats media/song.mp3                 #   tempo, first downbeat, sections, hits → "bpm", "beatOffset", markers
ave init film.json --template promo      # 2 a commented project with placeholder media (ave list templates)
ave validate film.json                   # 3 errors name the JSON path, what was found, what is expected
ave info film.json                       #   every clip with its resolved start/end
ave frame film.json --sheet auto -o out/sheet.png        # 4 look: first/last frame, every cut and transition
ave frame film.json --time 2.5 --boxes -o out/f.png      #   one frame, with clip boxes drawn
ave layout film.json --every 1           # 5 overlaps, text off the canvas, text hard to read on the picture
ave audio film.json                      # 6 loudness, peaks, per-track levels
ave scope film.json --time 2.5           # 7 exposure, clipping, color casts (when grading)
ave check film.json                      # 8 determinism (only for HTML / module / lyric clips)
ave render film.json -o out/draft.mp4 --preview   # 9 fast half-size draft
ave render film.json -o out/film.mp4              # 10 the film
ave frame out/film.mp4 --every 1 --width 240 -o out/check.png   # 11 check the file itself (and: ave audio out/film.mp4)
```

Repeat 3–7 after every edit. Fix every `error`; read every `warning` (they are about real problems:
a quiet mix, media too short for its clip or its transition, missing fonts, unused styles; a `note`
names fonts only this machine has — `ave fonts`; `layout` adds overlaps, text off the canvas and text
hard to read on the picture behind it). Look at the pictures you render — a valid file can still be an
ugly or unreadable film. Details per step: `ave guide loop`.

## A project in one screen

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "audio": { "loudness": -14 },
  "styles": { "caption": { "fontSize": 48, "fontWeight": 700, "position": [960, 968],
                           "background": { "color": "#000000a0", "padding": [10, 22], "radius": 8 } } },
  "tracks": [
    { "id": "shots", "type": "visual", "sequence": true, "clips": [
      { "id": "a", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 3 },
      { "id": "b", "type": "image", "src": "media/photo.jpg", "duration": 3,
        "scale": [{ "t": 0, "v": 1.05 }, { "t": "end", "v": 1.15 }],
        "transitionIn": { "type": "crossfade", "duration": 0.6 } }
    ] },
    { "id": "titles", "type": "visual", "clips": [
      { "id": "cap", "type": "text", "style": "caption", "text": "第一行字幕 First caption", "start": 0.5, "duration": 2.2,
        "animIn": { "type": "fade", "duration": 0.3 } }
    ] },
    { "id": "music", "type": "audio", "clips": [
      { "id": "bgm", "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 6, "fadeOut": 1.5 }
    ] }
  ]
}
```

## Rules that save time

- Times are seconds, lengths are canvas pixels (origin top-left). Tracks draw in order: the first is the
  bottom layer. Unknown fields are errors — misspellings get a "did you mean".
- One **group** per scene, scenes on a `"sequence": true` track, `transitionIn` between scenes: a scene
  then moves or stretches by changing one number. Repeated looks go into `styles`, colors into
  `constants`, copies into `repeat`, music timing into `bpm` + `"8b"` / markers `"@drop"`.
- `transitionIn` blends from the clip that **ends exactly where this one starts** on the same track; the
  window is centered on the cut, so both clips need half the duration of extra material (`ave guide fields`).
  For a fade from or to black use `fadeIn` / `fadeOut`.
- Keyframes: `[{ "t": 0, "v": 0 }, { "t": "end", "v": 1, "ease": "easeOutCubic" }]`, `t` local to the
  clip; `"end-0.5"` follows the clip's end when you change its length.
- Prefer native clips (text, shape, image, video, groups). Use HTML clips, module clips or lyric motion
  clips only for what native clips cannot do — then run `ave check`. Why: `ave guide choose`.
- An `adjustment` layer (grade, grain, vignette) acts on everything **below** it: put it on a track above
  the footage and below titles and captions.
- Start every film with `"audio": { "loudness": -14 }` and keep text inside the 5 % margin
  (1920×1080: x 96–1824, y 54–1026; vertical 1080×1920 for feeds: x 60–930, y 250–1520). Look at frame 0
  (the cover) and the last frame. Before delivering: `ave guide checklist`.

## Recipes

`opening-title` · `lower-third` · `subtitles` · `beat-cut` · `picture-in-picture` · `split-screen` ·
`ken-burns` · `vertical-crop` · `vertical-blur` · `vertical-stack` · `duck-music` · `music-edit` · `film-grade`
· `film-look` · `grade-one-color` · `vignette-window` · `protect-skin` · `match-shots` · `data-chart` · `lyric-video` · `lyric-line-parts`
· `lyric-over-art` · `lyric-two-looks` · `lyric-vertical` · `still-mv` · `text-behind` · `freeze-shatter` · `end-card`

```sh
ave guide recipes lower-third
```
