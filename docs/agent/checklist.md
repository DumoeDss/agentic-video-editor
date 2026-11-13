# Before you deliver

Check each item on rendered frames (`ave frame … --sheet auto`, `--at`, `--boxes`) and on the numbers
(`ave layout`, `ave audio`, `ave scope`) — not on the project file. Then the mistakes we made before.

## The checklist

1. **Valid, no ignored warnings.** `ave validate` has no errors; every warning is fixed or deliberate.
2. **Safe margins.** Text and logos stay inside 5 % of each edge (1920×1080: x 96–1824, y 54–1026;
   1080×1920: x 54–1026, y 96–1824). `ave layout --time …` gives the boxes in pixels.
3. **Readable text.** Body text ≥ 36 px and names ≥ 56 px at 1080p (scale with the canvas height); white
   text on a bright or busy area needs help: a `shadow`, a `background` plate, a darker picture under it
   (`filters: [{ "type": "brightness", "value": 0.6 }]`) or a dark gradient band behind it (`scrim` in
   `ave guide fields`). Look at the frame where the picture is brightest, not at the first frame.
   `ave layout film.json --every 1` reports text hard to read on the picture behind it; a text over a logo
   or lettering in the footage with enough contrast still needs a look at the frames.
4. **Nothing collides.** `ave layout` lists overlaps; `--boxes` shows them in red. A caption and a lower
   third at the same time need different heights.
5. **Rhythm.** Shots of 2–5 s for most films (shorter on music, longer for interviews); cuts on beats when
   there is music (`bpm`, `"2b"`); titles stay long enough to be read twice (≈ 0.3 s per Chinese
   character or English word, at least 2 s).
6. **Transitions with restraint.** Most cuts are plain cuts; a transition marks a change of scene or a
   beat. 0.3–0.8 s; one or two kinds per film. `fadeIn` on the first shot and `fadeOut` on the last
   instead of transitions from or to nothing.
7. **Sound.** `"audio": { "loudness": -14 }` on the project; `ave audio` shows −14 LUFS and true peak
   ≤ −1 dBTP; voice clearly above music (duck the music); music fades out at the end; no clip starts or
   ends abruptly.
8. **Effects with restraint.** Defaults are already moderate: do not stack glow + grain + shake + RGB
   split; a look at 0.3–0.5, grain 0.1–0.25, vignette ≤ 0.3. One adjustment layer for the whole film
   rather than the same filters on every clip.
9. **Color.** Shots that follow each other match (`ave scope`: similar black, median and cast); no large
   clipped areas unless intended; skin looks like skin (`ave scope film.json --time 4 --region 800,300,300,300` on a face).
10. **Determinism.** With HTML, module or lyric clips: `ave check` says identical.
11. **The end.** The last frame is intended (an end card, or a fade to black), the music ends with it,
    nothing runs past the project's `duration`.
12. **Look at the whole film.** You cannot watch a video, so sample it: a sheet every second over the
    whole film, the cuts and transitions (`--sheet auto --waveform`), the sound — and after the render, the
    same on the finished file itself (`ave frame out/film.mp4 --every 1 --width 240 -o out/check.png`,
    `ave audio out/film.mp4`), plus the warnings the render prints (held frames, audio level).

## Mistakes we made before

- **A title on the bright part of the picture.** The first frame was dark, the frame two seconds later
  had a bright sky right behind the white title. Check several frames per title (`--at`), and give titles
  a shadow or a plate by default.
- **Names too small.** A lower-third name at 30-something pixels looked fine in the project file and was
  unreadable on a phone. Use the sizes in item 3; check at 100 % (`--time`, not only the sheet).
- **Elements on top of each other.** A caption under a lower third, a logo over a title. `ave layout`
  would have said so — run it at every moment two texts can be on screen together.
- **A quiet film.** −24 LUFS is half as loud as other videos; people turn it off. Set the loudness target.
- **Heavy default looks.** Every effect added "because it was there". Each effect needs a reason you can
  say in one sentence.
- **Numbers that show their final value first.** In HTML clips, GSAP `onUpdate` / `onComplete` callbacks
  that write the page are not replayed when a frame is rendered on its own: the counter showed its final
  value before its animation started. Use `ave.counter` / `data-ave-counter`, or plain tweens of
  properties; `validate` warns about such callbacks.
- **Text that runs off the frame.** Long Chinese or English lines without `maxWidth`. Wrap them, or
  shorten them.
- **Transitions on every cut.** A slideshow feeling. Plain cuts, and a transition only where something
  changes.
- **Music ending mid-phrase.** A hard cut at the film's end. `fadeOut` of 1–2 s, or cut the music on a
  bar (`"end": "16bar"` with a beat grid).
- **The wrong clip hidden by a later track.** Tracks draw in order: a full-frame clip on a later track
  covers everything below. Overlays (titles, PiP) go on tracks after the footage.
