# Recipes

Minimal projects that pass `ave validate`; copy one, replace the media and the words. Media paths are
relative to the project file (`media/clip.mp4` …). Every recipe is checked by the tests and rendered by
the acceptance. One recipe: `ave guide recipes <id>`.

Ids: `opening-title` · `lower-third` · `subtitles` · `beat-cut` · `picture-in-picture` · `split-screen` ·
`ken-burns` · `vertical-crop` · `vertical-blur` · `vertical-stack` · `duck-music` · `music-edit` · `film-grade`
· `film-look` · `grade-one-color` · `vignette-window` · `protect-skin` · `match-shots` · `data-chart` · `lyric-video` · `lyric-line-parts`
· `lyric-over-art` · `lyric-two-looks` · `lyric-vertical` · `still-mv` · `text-behind` · `freeze-shatter` · `end-card`

## opening-title — opening title over footage

Title with an accent rule and a subtitle, over darkened footage. The group holds the times: change its
`start`/`duration` to move or stretch everything.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "constants": { "accent": "#f5b942" },
  "tracks": [
    { "id": "bg", "type": "visual", "clips": [
      { "id": "plate", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 5, "muted": true,
        "filters": [{ "type": "brightness", "value": 0.55 }] }
    ] },
    { "id": "title", "type": "visual", "clips": [
      { "id": "opening", "type": "group", "start": 0.3, "duration": 4.4, "fadeOut": 0.5, "clips": [
        { "id": "open-title", "type": "text", "text": "光影之间 Between Light", "fontSize": 120, "fontWeight": 800,
          "position": [960, 500], "shadow": { "color": "#00000099", "blur": 24, "offsetY": 4 },
          "animIn": { "type": "chars", "duration": 1, "spread": 0.6 } },
        { "id": "open-rule", "type": "shape", "size": [240, 6], "fill": "$accent", "position": [960, 600],
          "scale": [{ "t": 0.4, "v": [0, 1] }, { "t": 1.1, "v": [1, 1], "ease": "easeOutCubic" }] },
        { "id": "open-sub", "type": "text", "text": "一部关于城市的短片 · A SHORT FILM", "start": 0.7,
          "fontSize": 40, "fontWeight": 500, "letterSpacing": 6, "color": "#ffffffd9", "position": [960, 660],
          "animIn": { "type": "fade", "duration": 0.6 } }
      ] }
    ] }
  ]
}
```

The built-in title component `title-hero` does the same as one HTML clip (see `lower-third`).

## lower-third — name and role

A bar that grows, the name, the role. Names at 1080p: 56–72 px; roles 32–40 px. The shadow keeps them
readable on bright footage.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "styles": {
    "lt": { "align": "left", "anchor": [0, 0.5], "shadow": { "color": "#000000a0", "blur": 12, "offsetY": 2 } }
  },
  "tracks": [
    { "id": "bg", "type": "visual", "clips": [
      { "id": "interview", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 6 }
    ] },
    { "id": "lower-thirds", "type": "visual", "clips": [
      { "id": "lt-guest", "type": "group", "start": 0.5, "duration": 4.5, "fadeOut": 0.4, "clips": [
        { "id": "lt-bar", "type": "shape", "size": [8, 116], "fill": "#3b82f6", "anchor": [0, 0.5], "position": [150, 900],
          "scale": [{ "t": 0, "v": [1, 0] }, { "t": 0.35, "v": [1, 1], "ease": "easeOutCubic" }] },
        { "id": "lt-name", "type": "text", "style": "lt", "text": "嘉宾姓名", "fontSize": 64, "fontWeight": 800,
          "position": [186, 872], "start": 0.15, "animIn": { "type": "slide", "direction": "right", "distance": 40, "duration": 0.5 } },
        { "id": "lt-role", "type": "text", "style": "lt", "text": "职位 · Organization", "fontSize": 36, "fontWeight": 500,
          "color": "#f1f5f9", "position": [188, 940], "start": 0.3, "animIn": { "type": "fade", "duration": 0.5 } }
      ] }
    ] }
  ]
}
```

Or a built-in title component (20 of them: `ave list components`): copy the folder
`presets/titles/lt-bar/` of the ave folder to `components/lt-bar/` next to the project, then:

```jsonc clip
{ "id": "guest", "type": "html", "src": "components/lt-bar/clip.html", "start": 0.5, "duration": 5,
  "vars": { "name": "嘉宾姓名", "role": "职位 · Organization", "accent": "#22c55e", "place": "left" } }
```

## subtitles — captions at the bottom

One style, one clip per caption on a sequence track: each caption starts where the previous ends.
`maxWidth` wraps long lines; the plate keeps them readable on any picture.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "styles": {
    "sub": { "type": "text", "fontSize": 46, "fontWeight": 600, "maxWidth": 1500, "position": [960, 968],
             "background": { "color": "#000000a6", "padding": [10, 22], "radius": 8 } }
  },
  "tracks": [
    { "id": "bg", "type": "visual", "clips": [
      { "id": "talk", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 6 }
    ] },
    { "id": "subs", "type": "visual", "sequence": true, "clips": [
      { "id": "sub-1", "style": "sub", "start": 0.4, "duration": 2.2, "text": "我们花了三年，只为把一件事做好。" },
      { "id": "sub-2", "style": "sub", "duration": 2.6, "text": "It took us three years to get one thing right." }
    ] }
  ]
}
```

## beat-cut — cuts on the beat

`bpm` + `beatOffset` (the time of the first downbeat in the song: `ave beats media/music.mp3` prints both,
and markers for the sections and the strongest hit) make a grid; `"2b"` is two beats long,
`"8b"` as an end is beat 8. A marker names the drop; the white flash sits on it. The zoom into c4 has
`"align": "end"`: the whole transition runs **before** the cut, so c4 is complete and sharp exactly on its
beat (with the default `"center"` the beat falls in the middle of the zoom; `"start"` begins it on the
beat). `"end"` starts the new shot early: it needs `in` ≥ the transition's duration.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "bpm": 120, "beatOffset": 0.1,
  "markers": { "drop": "8b" },
  "audio": { "loudness": -14 },
  "tracks": [
    { "id": "cuts", "type": "visual", "sequence": true, "clips": [
      { "id": "c1", "type": "video", "src": "media/clip.mp4", "start": 0, "end": "8b", "muted": true },
      { "id": "c2", "type": "video", "src": "media/clip2.mp4", "duration": "2b", "in": 1, "muted": true },
      { "id": "c3", "type": "video", "src": "media/clip.mp4", "duration": "2b", "in": 2, "muted": true },
      { "id": "c4", "type": "video", "src": "media/clip2.mp4", "duration": "4b", "in": 3, "muted": true,
        "transitionIn": { "type": "zoom", "duration": 0.3, "align": "end" } }
    ] },
    { "id": "flash", "type": "visual", "clips": [
      { "id": "drop-flash", "type": "color", "color": "#ffffff", "start": "@drop", "duration": "1b", "opacity": 0.8, "fadeOut": 0.45 }
    ] },
    { "id": "music", "type": "audio", "clips": [
      { "id": "song", "type": "audio", "src": "media/music.mp3", "start": 0, "end": "16b", "fadeOut": 1 }
    ] }
  ]
}
```

`ave info` prints every resolved time in seconds and frames. Cut on beats, not on every beat: shots of
2–4 beats, a transition only where the music changes.

## picture-in-picture — a second picture in a corner

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "main", "type": "visual", "clips": [
      { "id": "screen", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 6 }
    ] },
    { "id": "pip", "type": "visual", "clips": [
      { "id": "cam", "type": "video", "src": "media/clip2.mp4", "start": 0.5, "duration": 5, "muted": true,
        "size": [560, 315], "anchor": [1, 1], "position": [1824, 1002], "radius": 18,
        "filters": [{ "type": "dropShadow", "color": "#00000099", "blur": 24, "offsetY": 8 }],
        "scale": [{ "t": 0, "v": 0.85 }, { "t": 0.4, "v": 1, "ease": "easeOutBack" }],
        "fadeIn": 0.3, "fadeOut": 0.3 }
    ] }
  ]
}
```

`anchor: [1, 1]` puts the box's bottom-right corner at `position` (inside the 5 % margin).

## split-screen — two pictures side by side

Each half is a video sized to half the frame; `fit` (default `cover`) crops the overflow. The 8 px gap
shows the background. The right half slides in.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30, "background": "#0b0f17" },
  "styles": {
    "half": { "type": "video", "start": 0, "duration": 5, "muted": true, "size": [956, 1080] },
    "tag": { "type": "text", "fontSize": 40, "fontWeight": 700, "start": 0.6, "duration": 4.4,
             "background": { "color": "#000000a0", "padding": [8, 18], "radius": 6 } }
  },
  "tracks": [
    { "id": "halves", "type": "visual", "clips": [
      { "id": "left-shot", "style": "half", "src": "media/clip.mp4", "anchor": [0, 0.5], "position": [0, 540] },
      { "id": "right-shot", "style": "half", "src": "media/clip2.mp4", "anchor": [1, 0.5],
        "position": [{ "t": 0, "v": [2400, 540] }, { "t": 0.6, "v": [1920, 540], "ease": "easeOutCubic" }] }
    ] },
    { "id": "tags", "type": "visual", "clips": [
      { "id": "tag-before", "style": "tag", "text": "之前 BEFORE", "position": [478, 980] },
      { "id": "tag-after", "style": "tag", "text": "之后 AFTER", "position": [1442, 980] }
    ] }
  ]
}
```

## ken-burns — slow moves on stills

Start scaled above 1 so moving `position` never shows an edge; ease both ends; alternate the direction.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "photos", "type": "visual", "sequence": true, "clips": [
      { "id": "p1", "type": "image", "src": "media/photo.jpg", "start": 0, "duration": 4,
        "scale": [{ "t": 0, "v": 1.08 }, { "t": "end", "v": 1.2, "ease": "easeInOutSine" }],
        "position": [{ "t": 0, "v": [1000, 560] }, { "t": "end", "v": [920, 520], "ease": "easeInOutSine" }] },
      { "id": "p2", "type": "image", "src": "media/photo2.png", "duration": 4,
        "scale": [{ "t": 0, "v": 1.2 }, { "t": "end", "v": 1.08, "ease": "easeInOutSine" }],
        "transitionIn": { "type": "crossfade", "duration": 0.8 } }
    ] }
  ]
}
```

## vertical-crop — landscape footage full-frame in a vertical film, panning

A 16:9 shot in a 1080×1920 frame. `fit: "cover"` alone already shows its middle: the window that fills
the box has the box's aspect, so it is **9/16 ÷ 16/9 = 31.6 %** of the source width (a 1920×1080 source:
608×1080 px). `"crop": { "aspect": "box", "center": [x, y] }` takes that same window and puts its center
where you say (fractions of the source; x from 0.158 to 0.842 keeps it inside) — keyframe `center` for a
pan, `zoom` above 1 for a push-in. No fractions to compute and no second crop.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1080, "height": 1920, "fps": 30 },
  "audio": { "loudness": -14 },
  "tracks": [
    { "id": "shots", "type": "visual", "sequence": true, "clips": [
      { "id": "v1", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 3, "muted": true,
        "crop": { "aspect": "box", "center": [{ "t": 0, "v": [0.35, 0.5] }, { "t": "end", "v": [0.6, 0.5], "ease": "easeInOutSine" }] } },
      { "id": "v2", "type": "video", "src": "media/clip2.mp4", "duration": 3, "in": 0.5, "muted": true,
        "crop": { "aspect": "box", "center": [0.5, 0.45], "zoom": [{ "t": 0, "v": 1 }, { "t": "end", "v": 1.15 }] } }
    ] },
    { "id": "titles", "type": "visual", "clips": [
      { "id": "hook", "type": "text", "text": "横拍的素材\n竖屏也满屏", "start": 0, "duration": 3, "fontSize": 104, "fontWeight": 900,
        "lineHeight": 1.15, "maxWidth": 860, "position": [495, 560], "stroke": { "color": "#000000", "width": 6 } }
    ] }
  ]
}
```

The pan crosses 25 % of the source width (0.35 → 0.6: 480 px of 1920) in 3 s — slow enough to read. The
same window by hand: width `w = (src height × box width / box height) / src width` = 1080 × 1080 / 1920 /
1920 = 0.316; then `"left": cx − w/2`, `"right": 1 − cx − w/2`, or in source pixels
`"rect": [cx × 1920 − 304, 0, 608, 1080]` (`ave frame media/clip.mp4 --time 1 --grid -o out/grid.png` shows
the pixels). `ave validate` warns when a window's aspect is not the box's (`fit` would crop it again).
The hook is on the screen from frame 0, with no animation: frame 0 is the cover a feed shows.

## vertical-blur — the whole landscape picture, on a blurred copy of itself

Nothing of the shot is cut: it sits full-width in the middle (1080 × 9/16 = 608 px high), the same video
fills the frame behind it, blurred and darkened. The text goes in the free space under it.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1080, "height": 1920, "fps": 30 },
  "audio": { "loudness": -14 },
  "tracks": [
    { "id": "back", "type": "visual", "clips": [
      { "id": "bg", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 5, "muted": true, "scale": 1.1,
        "filters": [{ "type": "softBlur", "radius": 60 }, { "type": "brightness", "value": 0.55 }] }
    ] },
    { "id": "front", "type": "visual", "clips": [
      { "id": "tile", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 5, "size": [1080, 608], "position": [540, 860] },
      { "id": "under", "type": "text", "text": "画面完整，背景不空", "start": 0, "duration": 5, "fontSize": 64, "fontWeight": 800,
        "maxWidth": 860, "position": [495, 1320], "shadow": { "color": "#000000cc", "blur": 16, "offsetY": 4 } }
    ] }
  ]
}
```

`scale: 1.1` on the blurred copy pushes its soft edges out of the frame. One source, two clips: only the
tile keeps its sound. A rounded tile with a margin: `"size": [1000, 563]`, `"radius": 28`.

## vertical-stack — picture on top, text below

The shot in a 4:3 box at the top (`"aspect": "box"` crops the 16:9 source to it, centered where you
say), a title and two lines of text under it, left-aligned inside the safe area.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1080, "height": 1920, "fps": 30, "background": "#101418" },
  "audio": { "loudness": -14 },
  "tracks": [
    { "id": "pic", "type": "visual", "clips": [
      { "id": "shot", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 5, "muted": true,
        "size": [1080, 810], "anchor": [0.5, 0], "position": [540, 250], "crop": { "aspect": "box", "center": [0.45, 0.5] } }
    ] },
    { "id": "copy", "type": "visual", "clips": [
      { "id": "head", "type": "text", "text": "上图下文", "start": 0, "duration": 5, "fontSize": 96, "fontWeight": 900,
        "anchor": [0, 0], "align": "left", "position": [60, 1110] },
      { "id": "body", "type": "text", "text": "画面在上方，文字在下方左对齐，宽度不超过 870 像素。", "start": 0, "duration": 5,
        "fontSize": 52, "lineHeight": 1.4, "maxWidth": 870, "anchor": [0, 0], "align": "left", "position": [60, 1250], "color": "#cbd5e1" }
    ] }
  ]
}
```

The picture may go to the edges; text and logos stay inside x 60–930, y 250–1520 (`ave guide checklist`).

## duck-music — music under a voice-over

The music track goes down 12 dB while the voice track has sound; the master brings the mix to −14 LUFS.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "audio": { "loudness": -14 },
  "tracks": [
    { "id": "pic", "type": "visual", "clips": [
      { "id": "shot", "type": "video", "src": "media/clip2.mp4", "start": 0, "duration": 8, "muted": true }
    ] },
    { "id": "voice", "type": "audio", "clips": [
      { "id": "vo-1", "type": "audio", "src": "media/voice.wav", "start": 1.5 }
    ] },
    { "id": "music", "type": "audio", "duck": { "under": "voice", "amount": -12, "release": 0.6 }, "clips": [
      { "id": "bgm", "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 8, "fadeIn": 1, "fadeOut": 2 }
    ] }
  ]
}
```

Check with `ave audio`: the `music` lane must drop while `voice` speaks; voice about 10 dB above the
music. Without a voice track, keyframe the music: `"volume": [{ "t": 2.8, "v": 0.8 }, { "t": 3.2, "v": 0.25 }]`.

## music-edit — a long song cut short, its final hit on the end card

Two clips of the same song on one track: the opening, then a jump to the song's ending, joined by a short
crossfade. The song's last hit is at 13.5 s in the file; clip B starts at 5 s with `in` 9, so file time
13.5 plays at 5 + (13.5 − 9) = **9.5 s** — the marker `end` puts the end card there. Make the jump
where both places are at the same point of a bar (the difference of the two file times is a whole number
of bars), so the cut is not heard. `ave beats media/music.mp3` prints the song's `last strong hit` and its
tail (where it starts to fall, 20 dB down, silent); `ave frame … --waveform` shows the hits.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "markers": { "end": 9.5 },
  "audio": { "loudness": -14 },
  "tracks": [
    { "id": "shots", "type": "visual", "sequence": true, "clips": [
      { "id": "s1", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 5, "muted": true },
      { "id": "s2", "type": "video", "src": "media/clip2.mp4", "end": "@end", "muted": true },
      { "id": "end-card", "type": "group", "duration": 2.5, "fadeOut": 0.8, "clips": [
        { "type": "color", "color": "#0f172a" },
        { "id": "end-name", "type": "text", "text": "品牌名 BRAND", "fontSize": 96, "fontWeight": 800, "animIn": { "type": "pop", "duration": 0.4 } }
      ] }
    ] },
    { "id": "music", "type": "audio", "clips": [
      { "id": "song-a", "type": "audio", "src": "media/music.mp3", "start": 0, "in": 0, "duration": 5, "fadeIn": 0.3 },
      { "id": "song-b", "type": "audio", "src": "media/music.mp3", "start": 5, "in": 9, "duration": 7, "crossfade": 0.3, "fadeOut": 1.5 }
    ] }
  ]
}
```

Check: `ave audio` (no jump in the levels at 5 s), `ave frame … --sheet auto --waveform` (the hit under
the end card's first frame). The film is as long as its pictures: the song's tail after 12 s is cut —
end the music with the picture (`fadeOut`).

## film-grade — one grade for the whole film

Balance each shot on its own clip first (exposure `offset` in stops, `temperature`), then one adjustment
layer for the look on a track **above the footage and below the titles** (an adjustment layer works on
everything below it: titles above it stay clean). Read `ave scope` before and after.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "shots", "type": "visual", "sequence": true, "clips": [
      { "id": "s1", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 3, "muted": true,
        "grade": [{ "type": "primary", "name": "match", "offset": [0, 0, 0, 0.15], "temperature": -6 }] },
      { "id": "s2", "type": "video", "src": "media/clip2.mp4", "duration": 3, "muted": true }
    ] },
    { "id": "grade", "type": "visual", "clips": [
      { "id": "look", "type": "adjustment", "start": 0, "duration": 6, "grade": [
        { "type": "primary", "name": "base", "contrast": 1.08, "saturation": 0.95 },
        { "type": "effect", "name": "look", "effect": "look", "look": "tealOrange", "amount": 0.35 }
      ] }
    ] },
    { "id": "titles", "type": "visual", "clips": [
      { "id": "caption", "type": "text", "text": "不被调色 Not graded", "start": 0.5, "duration": 5, "fontSize": 56, "position": [960, 960] }
    ] }
  ]
}
```

## film-look — a filmic finish on live action

A gentle print look, grain and a vignette on an adjustment layer above the footage — below titles and
captions, which should not get grain; optional letterbox bars on top. Restraint: grain 0.1–0.25,
vignette ≤ 0.3, look amount 0.3–0.5.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "shots", "type": "visual", "clips": [
      { "id": "shot", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 6 }
    ] },
    { "id": "film", "type": "visual", "clips": [
      { "id": "film-look", "type": "adjustment", "start": 0, "duration": 6,
        "grade": [{ "type": "effect", "effect": "look", "look": "warmFilm", "amount": 0.4 }],
        "filters": [{ "type": "filmGrain", "amount": 0.18, "size": 1.4 }, { "type": "lensVignette", "amount": 0.25 }] }
    ] },
    { "id": "titles", "type": "visual", "clips": [
      { "id": "place", "type": "text", "text": "清晨 · 码头", "start": 0.5, "duration": 4, "fontSize": 48, "position": [960, 880],
        "shadow": { "color": "#00000099", "blur": 12, "offsetY": 2 } }
    ] },
    { "id": "bars", "type": "visual", "clips": [
      { "id": "bar-top", "type": "shape", "size": [1920, 132], "fill": "#000000", "anchor": [0.5, 0], "position": [960, 0], "start": 0, "duration": 6 },
      { "id": "bar-bottom", "type": "shape", "size": [1920, 132], "fill": "#000000", "anchor": [0.5, 1], "position": [960, 1080], "start": 0, "duration": 6 }
    ] }
  ]
}
```

## grade-one-color — change one color only (a qualifier)

A layer with a `qualifier` acts only on the colors it selects — of **its own input**, i.e. after the
layers above it. Get the numbers from the picture, paste them, check the key, then make the change. Grays
have no hue: an area that is nearly neutral gets a luma range only (the command says so).

```sh
ave color sample film.json --clip s1 --time 1 --at 640,180,200,90 --suggest-qualifier
ave frame film.json --time 1 --matte s1:1 -o out/key.png
```

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "shots", "type": "visual", "clips": [
      { "id": "s1", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 3, "muted": true,
        "grade": [
          { "type": "primary", "name": "balance", "temperature": -4 },
          { "type": "primary", "name": "bluer sky", "saturation": 1.25, "temperature": -8,
            "qualifier": { "hue": { "center": 318, "width": 40, "soft": 20 }, "sat": { "low": 0.12, "soft": 0.06 },
                           "lum": { "low": 0.35, "soft": 0.1 }, "denoise": 1.5, "blur": 1 } }
        ] }
    ] }
  ]
}
```

318° is sky blue on the vectorscope (`ave list grade` has the table; red 103°, skin 123°, green 230°).
`"invert": true` in the qualifier acts on everything except those colors (all gray but the red dress).

## vignette-window — darken the edges, keep the middle (a window)

A window written as just its type is centred in the graded object's box and takes 60 % of it;
`invert` selects the outside; a wide `feather` hides the shape. On an adjustment layer the box is the
frame, so one layer darkens the edges of the whole film. `gain` (not `offset`) darkens without crushing
black.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "shots", "type": "visual", "clips": [
      { "id": "s1", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 3, "muted": true }
    ] },
    { "id": "grade", "type": "visual", "clips": [
      { "id": "edges", "type": "adjustment", "start": 0, "duration": 3, "grade": [
        { "type": "primary", "name": "vignette", "gain": [1, 1, 1, 0.75],
          "windows": [{ "type": "ellipse", "invert": true, "feather": 500 }] }
      ] }
    ] }
  ]
}
```

A window on a clip follows the clip (its position, scale, rotation); keyframe `center` to follow a
subject. `ave color window film.json --clip s1 --layer 0 --add ellipse --size 0.5` writes a default one
with its numbers.

## protect-skin — a strong look that leaves faces alone

Put the look on its own layer and give that layer an **inverted** qualifier on the skin line (123°,
moderate saturation): it acts everywhere except skin. Check with `--matte look:0` — faces must be black.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "shots", "type": "visual", "clips": [
      { "id": "s1", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 3, "muted": true }
    ] },
    { "id": "grade", "type": "visual", "clips": [
      { "id": "look", "type": "adjustment", "start": 0, "duration": 3, "grade": [
        { "type": "primary", "name": "teal and orange, not on skin", "lift": [-0.01, 0, 0.015, 0], "gain": [1.04, 1, 0.94, 1], "saturation": 1.1,
          "qualifier": { "hue": { "center": 123, "width": 30, "soft": 15 }, "sat": { "low": 0.08, "high": 0.6, "soft": 0.05 },
                         "lum": { "low": 0.2, "soft": 0.1 }, "invert": true, "blur": 2 } }
      ] }
    ] }
  ]
}
```

## match-shots — one look on several shots

Balance each shot on its own first layer, then give them the same look: a preset (copied into each shot,
then edited per shot) or a constant (one grade shared by every shot: change it once). Copy a grade from
shot to shot, or save one as a preset for the next film:

```sh
ave color preset list film.json
ave color preset apply film.json --preset film-print --clip s1,s2 --append
ave color copy film.json --from s1 --to s2 --layers 1-2
ave color preset save film.json --clip s1 --name our-look
```

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "constants": {
    "look": [
      { "type": "curves", "name": "print curve", "luma": [[0, 0.03], [0.2, 0.17], [0.5, 0.5], [0.85, 0.86], [1, 0.95]] },
      { "type": "primary", "name": "print color", "saturation": 0.9, "gain": [1.02, 1, 0.97, 1] }
    ]
  },
  "tracks": [
    { "id": "shots", "type": "visual", "sequence": true, "clips": [
      { "id": "s1", "type": "video", "src": "media/clip.mp4", "duration": 3, "muted": true, "grade": "$look" },
      { "id": "s2", "type": "video", "src": "media/clip2.mp4", "duration": 3, "muted": true, "grade": "$look" }
    ] }
  ]
}
```

## data-chart — bars that grow, numbers that count

Native shapes and counters: sharp at any size, deterministic, editable. `repeat` makes the four bars,
values and labels from one template each (`vars`: one value per copy).

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30, "background": "#0b1020" },
  "styles": {
    "grow": { "anchor": [0.5, 1], "scale": [{ "t": 0, "v": [1, 0] }, { "t": 0.9, "v": [1, 1], "ease": "easeOutCubic" }] }
  },
  "tracks": [
    { "id": "chart", "type": "visual", "clips": [
      { "id": "chart-title", "type": "text", "text": "季度营收 Revenue (M)", "fontSize": 56, "fontWeight": 800,
        "start": 0, "duration": 6, "position": [960, 160], "animIn": { "type": "slideUp", "duration": 0.6 } },
      { "id": "axis", "type": "shape", "size": [1240, 4], "fill": "#475569", "position": [960, 862], "start": 0, "duration": 6 },
      { "id": "bar-{n}", "type": "shape", "style": "grow", "fill": "#38bdf8", "radius": 6, "size": [160, 240],
        "position": [570, 860], "start": 0.4, "end": 6,
        "repeat": { "count": 4, "stagger": 0.15, "offset": [260, 0],
                    "vars": { "size": [[160, 240], [160, 380], [160, 300], [160, 520]] } } },
      { "id": "value-{n}", "type": "text", "fontSize": 44, "fontWeight": 800, "anchor": [0.5, 1],
        "position": [570, 604], "start": 0.4, "end": 6,
        "counter": { "from": 0, "to": 12.4, "decimals": 1, "duration": 0.9 },
        "repeat": { "count": 4, "stagger": 0.15, "offset": [260, 0],
                    "vars": { "position": [[570, 604], [830, 464], [1090, 544], [1350, 324]],
                              "counter": [{ "from": 0, "to": 12.4, "decimals": 1, "duration": 0.9 },
                                          { "from": 0, "to": 19.0, "decimals": 1, "duration": 0.9 },
                                          { "from": 0, "to": 15.2, "decimals": 1, "duration": 0.9 },
                                          { "from": 0, "to": 26.8, "decimals": 1, "duration": 0.9 }] } } },
      { "id": "label-{n}", "type": "text", "text": "Q{n}", "fontSize": 36, "color": "#94a3b8",
        "position": [570, 900], "start": 0.4, "end": 6, "repeat": { "count": 4, "offset": [260, 0] } }
    ] }
  ]
}
```

A designed card instead: the built-in title components `card-bars`, `card-data`, `card-compare`
(see `lower-third` for how to use one).

## lyric-video — the text layer of a lyric MV

`lyricMotion` draws timed lyric lines with the user's local lyric-motion engine (it must be set up:
`ave guide choose`, lyric motion). The footage below is darkened so the lyrics read.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "bg", "type": "visual", "clips": [
      { "id": "plate", "type": "video", "src": "media/clip2.mp4", "start": 0, "duration": 8, "muted": true,
        "filters": [{ "type": "brightness", "value": 0.5 }] }
    ] },
    { "id": "lyrics", "type": "visual", "clips": [
      { "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 8, "look": "noir", "seed": 7,
        "lyrics": "[00:00.50]第一句歌词\n[00:03.20]第二句歌词\n[00:05.60]The third line" }
    ] },
    { "id": "song", "type": "audio", "clips": [
      { "id": "track", "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 8, "fadeOut": 1 }
    ] }
  ]
}
```

Lyrics from a music player's `.lrc` file (credits as JSON lines, `作词 : …` lines, bare time stamps,
three-digit fractions): point `"lyricsFile"` at it as it is — do not clean it by hand. Lines that are not
lyrics are left out; `ave validate` names them in a `note:` line (not a warning).

Without the engine: one text clip per line, on the line's time, with a text animation.

```jsonc clip
[
  { "id": "line-1", "type": "text", "text": "第一句歌词", "start": 0.5, "end": 3.1, "fontSize": 84, "fontWeight": 800,
    "position": [960, 860], "animIn": { "type": "chars", "duration": 0.8 }, "animOut": { "type": "fade", "duration": 0.3 } },
  { "id": "line-2", "type": "text", "text": "第二句歌词", "start": 3.2, "end": 5.5, "fontSize": 84, "fontWeight": 800,
    "position": [960, 860], "animIn": { "type": "chars", "duration": 0.8 }, "animOut": { "type": "fade", "duration": 0.3 } }
]
```

## lyric-line-parts — give one lyric line its own motion

The lyric engine builds every shot of a line from one part per category (layout, entrance, hold, exit,
decorations, text treatment, background, camera, screen effect, transition), at random from the seed.
Pin the parts you want on that line; everything else stays as the engine drew it.

```sh
ave lyric show film.json                                  # every line (#12 …) and shot, with its parts
ave lyric show film.json --time 41.2                      # which line and shot is on screen at 41.2 s
ave list lyric-parts enter                                # the entrances (ids, names); --search to find one
ave lyric pin film.json --line 12 enter=slideL layout=vcols
ave validate film.json                                    # a pinned part that is not shown is named, with why
ave frame film.json --time 41.2 -o out/line12.png
```

The same in the file — a line is found by its text (`nth` when it is sung more than once):

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "bg", "type": "visual", "clips": [
      { "id": "plate", "type": "video", "src": "media/clip2.mp4", "start": 0, "duration": 8, "muted": true,
        "filters": [{ "type": "brightness", "value": 0.5 }] }
    ] },
    { "id": "lyrics", "type": "visual", "clips": [
      { "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 8, "look": "noir", "seed": 7,
        "lyrics": "[00:00.50]第一句歌词\n[00:03.20]第二句歌词\n[00:05.60]The third line",
        "lines": [
          { "text": "第二句歌词", "enter": "slideL", "layout": "vcols" },
          { "text": "The third line", "decor": [], "transitionOut": "none" }
        ] }
    ] }
  ]
}
```

- Like the result and want to change one thing? Freeze it first: `ave lyric pin film.json --all` pins what
  every line shows; then change that one line. Pinning what is shown changes no frame.
- A pin changes only its line — plus the first ~0.15 s of the next line (the engine's colour ghosts lag)
  and a transition into the next line, which shows both. A transition replaces the entrance after it:
  to see a pinned `enter`, pin `"transitionOut": "none"` on the line before (`validate` says so).
- A line's own `"seed"` re-rolls the parts that are not pinned — and usually later lines too (`validate`
  lists them). Every part set is on by default; parts of sets switched off in `"sets"` can be pinned all the same.

## lyric-over-art — lyrics over an illustration or a light picture

Keep the lyric engine from covering the picture: no cards, plates, slates, 3D boxes or interface gimmicks
(`deny` with named lists), calm parts only (`moods`), and dark text for a light picture (`schemes`).

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "art", "type": "visual", "clips": [
      { "id": "illustration", "type": "image", "src": "media/photo.jpg", "start": 0, "duration": 8, "fit": "cover",
        "scale": [{ "t": 0, "v": 1.04 }, { "t": "end", "v": 1.1 }] }
    ] },
    { "id": "lyrics", "type": "visual", "clips": [
      { "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 8, "look": "sakura", "seed": 7,
        "lyrics": "[00:00.50]第一句歌词\n[00:03.20]第二句歌词\n[00:05.60]The third line",
        "deny": ["@opaque", "@slates", "@3d", "@ui"], "moods": ["calm", "emotional", "editorial"],
        "schemes": "dark-text", "fx": { "hud": "off" } }
    ] }
  ]
}
```

```sh
ave list lyric-parts @opaque              # what a named list holds (cards, plates, full-frame transitions …)
ave validate film.json                    # a style without dark-text schemes, a category left empty: warned
ave frame film.json --sheet auto -o out/art.png
```

On a dark picture use `"schemes": "light-text"`. A part you want anyway can still be pinned on a line
(`lines`): `deny` and `moods` only steer the engine's random picks.

## lyric-two-looks — one song, two lyric looks

Verse in one style, chorus in another, from the same lyrics file. Each clip: `offset` = its start, and
`"range": "clip"` — it shows the lines that start while it is on, each to its end; none is cut or shown
twice. Put the boundary where a line starts (`ave lyric show` lists the times).

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "bg", "type": "visual", "clips": [
      { "id": "plate", "type": "video", "src": "media/clip2.mp4", "start": 0, "duration": 8, "muted": true,
        "filters": [{ "type": "brightness", "value": 0.5 }] }
    ] },
    { "id": "lyrics", "type": "visual", "clips": [
      { "id": "verse", "type": "lyricMotion", "start": 0, "duration": 5.6, "offset": 0, "range": "clip", "look": "noir",
        "lyrics": "[00:00.50]第一句歌词\n[00:03.20]第二句歌词\n[00:05.60]The third line\n[00:07.00]The last line" },
      { "id": "chorus", "type": "lyricMotion", "start": 5.6, "duration": 2.4, "offset": 5.6, "range": "clip", "look": "magenta",
        "lyrics": "[00:00.50]第一句歌词\n[00:03.20]第二句歌词\n[00:05.60]The third line\n[00:07.00]The last line" }
    ] }
  ]
}
```

With a `lyricsFile`, every clip names the same file. `{ "fromLine": 12, "toLine": 30 }` or `{ "from": 30.5,
"to": 70 }` (lyric seconds) take a span instead. A line that runs past its clip's end is named by `validate`
with the fix.

## lyric-vertical — lyrics in a 9:16 film, the middle free

`"centerFree": true` keeps the lyrics in two bands, the middle free for a face or a figure (measured: 0–1 %
of the lyric pixels in the middle third, against ~50 % without). The bands sit in the top and bottom thirds,
partly under a feed's interface — so the clip gets a 9:16 box inside the safe area (x 60–930, y 250–1520);
it draws only inside its box.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1080, "height": 1920, "fps": 30 },
  "tracks": [
    { "id": "bg", "type": "visual", "clips": [
      { "id": "plate", "type": "video", "src": "media/clip.mp4", "start": 0, "duration": 8, "muted": true,
        "crop": { "aspect": "box" }, "filters": [{ "type": "brightness", "value": 0.55 }] }
    ] },
    { "id": "lyrics", "type": "visual", "clips": [
      { "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 8, "look": "crimson", "seed": 13,
        "aspect": "9:16", "centerFree": true, "centerDir": "tb", "size": [714, 1270], "position": [495, 885],
        "fx": { "hud": "off" }, "lyrics": "[00:00.50]第一句歌词\n[00:03.20]第二句歌词\n[00:05.60]第三句歌词" }
    ] },
    { "id": "hook", "type": "visual", "clips": [
      { "id": "title", "type": "text", "text": "歌名 Song Title", "start": 0, "duration": 2.5, "fadeOut": 0.4,
        "fontSize": 72, "fontWeight": 800, "position": [495, 960], "shadow": { "color": "#000000b0", "blur": 16 } }
    ] }
  ]
}
```

The song title sits in the free middle at frame 0 (the cover) and leaves before the lyrics fill the bands.

`"centerDir": "lr"` puts the bands left and right (narrow columns: short lines read best).
`ave layout film.json --every 1` checks readability; `ave frame film.json --time 0 -o out/cover.png` the cover.

## still-mv — one picture carries a song

A lyric MV without footage: one illustration in layers, a slow camera push, the layers drifting at
different speeds (parallax), the hand-drawn `lineBoil`, dust, a palette `gradientMap` on the picture only
(the adjustment sits below the lyrics), a beat zoom on the chorus downbeats (`pulse`). The beat map
`"beats"` comes from `ave beats media/music.mp3 --project film.json`; the lyric lines from `ave lrc clips`.
`ave init film.json --template still-mv` is the whole film, with drawn layers (`ave guide ref templates`).

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "beats": [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10],
  "markers": { "chorus": "8b" },
  "audio": { "loudness": -14 },
  "styles": {
    "lyric": { "fontSize": 60, "fontWeight": 700, "color": "#f4efe6", "position": [960, 1000], "anchor": [0.5, 1], "lineHeight": 1.3,
               "shadow": { "color": "#000000aa", "blur": 16, "offsetY": 2 }, "animIn": { "type": "chars", "duration": 0.45 }, "animOut": { "type": "fade", "duration": 0.25 } },
    "lyricEmph": { "color": "#ffb35c" }
  },
  "tracks": [
    { "id": "scene", "type": "visual", "sequence": true, "clips": [
      { "id": "still", "type": "group", "start": 0, "duration": 10, "fadeIn": 1,
        "scale": [{ "t": 0, "v": 1 }, { "t": "end", "v": 1.08, "ease": "easeInOutSine" }],
        "filters": [{ "type": "lineBoil", "amount": 1.5, "scale": 40 }],
        "clips": [
          { "id": "kick", "type": "group", "scale": { "pulse": { "on": "downbeats", "from": "@chorus", "base": 1, "peak": 1.03, "decay": 0.3 } },
            "clips": [
              { "id": "far", "type": "image", "src": "media/photo.jpg", "size": [2200, 1238], "position": [{ "t": 0, "v": [960, 540] }, { "t": "end", "v": [925, 530] }] },
              { "id": "dust", "type": "particles", "kind": "dust", "count": 60, "color": "#ffd9a6" },
              { "id": "near", "type": "shape", "shape": "ellipse", "size": [2800, 520], "fill": "#120a1a",
                "position": [{ "t": 0, "v": [960, 1160] }, { "t": "end", "v": [880, 1150] }] }
            ] }
        ] }
    ] },
    { "id": "grade", "type": "visual", "clips": [
      { "id": "look", "type": "adjustment", "start": 0, "duration": 10,
        "filters": [{ "type": "gradientMap", "stops": ["#120a22", "#3a2058", "#a2406a", "#f08a5a", "#ffe2b0"], "amount": 0.45 }] }
    ] },
    { "id": "lyrics", "type": "visual", "clips": [
      { "id": "line1", "type": "text", "style": "lyric", "start": "1.9~b", "end": "4.9~b", "text": "一枚の絵が\n歌を最後まで運ぶ" },
      { "id": "line2", "type": "text", "style": "lyric", "start": "@line1.end", "end": 9.6, "text": ["サビで", { "text": "光", "style": "lyricEmph" }, "が脈を打つ"] }
    ] },
    { "id": "music", "type": "audio", "clips": [
      { "id": "song", "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 10, "fadeOut": 1 }
    ] }
  ]
}
```

`"start": "1.9~b"` is the beat nearest to 1.9 s. Layers: the farther, the less it moves (here 35 px for the
picture, 80 px for the near hill over 10 s); keep moves slow — one picture is on screen for minutes.

## text-behind — the lyric passes behind the singer

Three tracks, bottom to top: the picture, the lyric, the subject cut out (a PNG with transparency, e.g. made
with `ave matte`). The subject gets the same filters as the picture (a style), so it boils and grades the same.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "audio": { "loudness": -14 },
  "styles": { "drawn": { "filters": [{ "type": "lineBoil", "amount": 1.4 }] } },
  "tracks": [
    { "id": "scene", "type": "visual", "sequence": true, "clips": [
      { "id": "bg", "type": "image", "src": "media/photo.jpg", "style": "drawn", "start": 0, "duration": 4,
        "scale": [{ "t": 0, "v": 1.04 }, { "t": "end", "v": 1.1 }] }
    ] },
    { "id": "lyrics", "type": "visual", "clips": [
      { "id": "big", "type": "text", "text": "わたしは行くよ", "start": 0.3, "end": 3.8, "fontSize": 230, "fontWeight": 900,
        "color": "#fff3dc", "position": [{ "t": 0, "v": [1180, 560] }, { "t": "end", "v": [760, 560] }],
        "animIn": { "type": "chars", "duration": 0.5 }, "animOut": { "type": "fade", "duration": 0.3 } }
    ] },
    { "id": "front", "type": "visual", "clips": [
      { "id": "singer", "type": "image", "src": "media/logo.png", "style": "drawn", "start": 0, "duration": 4,
        "size": [620, "auto"], "position": [960, 560] }
    ] },
    { "id": "music", "type": "audio", "clips": [
      { "id": "song", "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 4, "fadeOut": 0.5 }
    ] }
  ]
}
```

The text is big and moves: whole words stay readable around the subject. A transition on the picture
track does not move the front track: give the subject its own `transitionIn` or a `fadeIn`.

## freeze-shatter — the picture stops, then breaks

On a stop in the song (`ave beats --map` lists them) the shot freezes (`timeRemap` holds its content), the
color drains, and the next shot comes in through `shatter`.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "audio": { "loudness": -14 },
  "tracks": [
    { "id": "shots", "type": "visual", "sequence": true, "clips": [
      { "id": "run", "type": "group", "start": 0, "duration": 3,
        "timeRemap": [{ "t": 0, "v": 0 }, { "t": 1.5, "v": 1.5 }, { "t": 3, "v": 1.5 }],
        "filters": [{ "type": "saturation", "value": [{ "t": 1.5, "v": 1 }, { "t": 1.9, "v": 0.15 }] }],
        "clips": [{ "type": "video", "src": "media/clip.mp4", "end": "end", "muted": true }] },
      { "id": "after", "type": "group", "duration": 3,
        "transitionIn": { "type": "shatter", "duration": 0.8, "center": [0.5, 0.45] },
        "clips": [{ "type": "video", "src": "media/clip2.mp4", "in": 1, "end": "end", "muted": true }] }
    ] },
    { "id": "music", "type": "audio", "clips": [
      { "id": "song", "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 6, "fadeOut": 1 }
    ] }
  ]
}
```

A freeze is the content's frame at that time — the camera around it (the group's own `scale`, `position`,
filters) keeps moving, so a slow push during the freeze keeps the moment alive. Rewind: falling keys
(`{ "t": 3, "v": 0 }`); slow motion: a gentler slope.

## end-card — closing card

Thanks, a line, a logo; the scene fades out and the music with it.

```jsonc project
{
  "schemaVersion": 1,
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "tracks": [
    { "id": "scenes", "type": "visual", "clips": [
      { "id": "end", "type": "group", "start": 0, "duration": 5, "fadeOut": 0.8, "clips": [
        { "type": "gradient", "gradient": { "type": "linear", "angle": 160,
          "stops": [{ "offset": 0, "color": "#0f172a" }, { "offset": 1, "color": "#1e293b" }] } },
        { "id": "end-thanks", "type": "text", "text": "谢谢观看", "fontSize": 110, "fontWeight": 800, "position": [960, 470],
          "animIn": { "type": "blurIn", "duration": 0.8 } },
        { "id": "end-line", "type": "text", "text": "THANKS FOR WATCHING", "fontSize": 34, "letterSpacing": 8,
          "color": "#cbd5e1", "position": [960, 570], "start": 0.4, "animIn": { "type": "fade", "duration": 0.6 } },
        { "id": "end-logo", "type": "image", "src": "media/logo.png", "size": [120, "auto"], "position": [960, 740],
          "start": 0.8, "fadeIn": 0.4 }
      ] }
    ] },
    { "id": "music", "type": "audio", "clips": [
      { "id": "outro", "type": "audio", "src": "media/music.mp3", "start": 0, "duration": 5, "fadeOut": 1.5 }
    ] }
  ]
}
```

Credits that roll: the built-in title component `credits-roll` (one line per credit, `role：name`).

When the logo is a **video** (an animated logo, or the last shot shows the product): make it the last
shot, `fit: "contain"` if nothing may be cut off, and keep the text clear of it — check with
`--boxes` on a frame, `layout` cannot see what is inside the video. A logo video with transparency
(ProRes 4444, VP9 with alpha) can also sit over a background like an image.

```jsonc clip
[
  { "id": "logo-shot", "type": "video", "src": "media/clip2.mp4", "start": 0, "duration": 4, "fit": "contain",
    "size": [1920, 760], "anchor": [0.5, 0], "position": [960, 60], "fadeOut": 0.8, "muted": true },
  { "id": "logo-line", "type": "text", "text": "写下来，就是成片。", "start": 1, "duration": 3, "fontSize": 44,
    "letterSpacing": 6, "position": [960, 930], "animIn": { "type": "fade", "duration": 0.6 }, "fadeOut": 0.8 }
]
```
