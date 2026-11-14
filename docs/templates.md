# Project templates

A template is a complete, commented project with placeholder media: it renders at once, and you replace
the media and the words to make your film.

```
ave list templates
ave init film.json --template promo                 # film.json + media/ (placeholders) + components/ when used
```

| id | 中文 | what it is | canvas, length |
|---|---|---|---|
| `promo` | 产品宣传片 | five scenes of 8 beats on a sequence track (a slow push-in on every shot), captions tied to the scenes over a dark band, one adjustment layer for the grade (below the titles), whooshes that travel with their scenes, music whose final hit lands on the end card | 1920×1080, 20 s, 120 BPM |
| `interview` | 口播 / 访谈 | an opening card, the recording with the lower third `lt-bar` (a built-in title component) and captions on a sequence track, a closing card; the music ducks 14 dB under the voice of the recording | 1920×1080, 24 s |
| `vertical` | 竖屏短视频 | a hook at the top, four shots cut on the beat with two whip pans, big outlined captions over a dark band, a call to action | 1080×1920, 15 s, 128 BPM |
| `data` | 数据短片 | a title, a bar chart that grows with counting values (`repeat`), a big number (`card-data`), a before/after comparison (`card-compare`) over a slowly moving background, scenes in beats with push transitions | 1920×1080, 20 s, 110 BPM |
| `lyric-mv` | 歌词 MV | animated lyrics from `lyrics/song.lrc` drawn by your local lyric-motion engine (it must be set up: [lyric-motion.md](lyric-motion.md)) over darkened footage, on the song's beat grid, a title card | 1920×1080, 18 s, 120 BPM |
| `still-mv` | 静止系 MV | one layered illustration (vector layers in `art/`, wider than the film) carries the song: a slow camera push and parallax over the layers, `lineBoil` on the picture, birds on twos (`drawRate`), dust `particles`, the sun breathing and a beat zoom on the chorus downbeats (`pulse`), a palette `gradientMap` under the lyrics, lyrics as text clips (`ave lrc clips` rewrites them from `lyrics/song.lrc`), a title card in the open sky | 1920×1080, 24 s, 120 BPM |

Every template starts with a comment that says what to change; the parts have their own comments. They
use what makes a project easy to change: one group per scene on a `"sequence": true` track (a longer
scene moves everything after it), `styles` for every repeated look, lengths in beats (`"8b"`) or times
relative to other clips (`"@feature1.start+0.5"`), `"audio": { "loudness": -14 }`.

**Placeholders** are made with ffmpeg when the project is created (a few seconds): moving color
gradients for the shots (720p, scaled to the canvas), a beat track at the template's tempo with a final
hit, speech-like sound for the talking head, a whoosh, a ring as the logo. Existing files are kept, so
`--force` rewrites only the project file. Replace them with files of the same name, or change the `src`.

**In the editor**: *New…* in the header lists the templates (and a blank project); the new project is
written next to the open one — `<folder>/<name>/<name>.json` — and opens in a new editor (the page
goes there; the first editor keeps running).

Adding a template: a folder `templates/<id>/` with `project.json` (the project, comments welcome) and
`template.json` (`order`, `title`, `titleZh`, `description`, `descriptionZh`, `placeholders` — kinds
`video`, `music`, `whoosh`, `logo`, see `src/server/placeholders.ts` — and optionally `components`, the
built-in title components it uses, and `files`, other files copied as they are). `test/templates.test.ts`
checks that it validates and that every file it uses is made or brought by it.
