// Lyric motion clip: timed lyric lines (LRC-like text, inline or in a file) animated as a text layer —
// a transparent layer over the clips below (default) or a full picture with its own background. The
// frames are drawn by a text-motion engine that is NOT part of ave: the user's local copy of JIZURA
// (MIT License, see THIRD_PARTY_NOTICES.md and docs/lyric-motion.md). The loader finds the engine,
// checks the lyrics, style and fonts, and attaches the engine module to the clip
// (src/server/lyric-clips.ts); the page runs it like a module clip (src/web/lyric-adapter.ts).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { colorSchema, obj, visualBase } from '../../core/schema-parts.ts';
import { clipKey } from '../../core/types.ts';

const unit = (what: string) => z.number().min(0).max(1).describe(what);

/** a part id of the engine (ave list lyric-parts); checked against the engine by the loader */
const partId = z.string().min(1);
/** pinned parts of a line or of one shot of it (docs/lyric-motion.md, "Parts of a line") */
const pinFields = () => ({
  layout: partId.optional(),
  enter: partId.optional(),
  hold: partId.optional(),
  exit: partId.optional(),
  /** 0–3 decorations ([] or "" = none, as \`ave lyric pin … decor=\` writes it) */
  decor: z.union([z.literal(''), partId, z.array(partId).max(3)]).optional(),
  treatment: partId.optional(),
  background: partId.optional(),
  camera: partId.optional(),
  /** the screen effect at the start of each shot, or "none" */
  effect: partId.optional(),
  /** the transition into the next line ("shots": into the next shot), or "none" */
  transitionOut: partId.optional(),
});
export const lyricLineSchema = obj({
  /** the line's text as it is sung (markup, time stamps, spaces and letter case do not matter) */
  text: z.string().min(1),
  /** which one, when the text is sung more than once: 1, 2, … in time order, or "all" */
  nth: z.union([z.number().int().min(1), z.literal('all')]).optional(),
  /** the line's own variation of the parts that are not pinned (0 = the clip's) */
  seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
  /** the line in one shot: one setting from its start to its end */
  single: z.boolean().optional(),
  /** exactly this many shots (the engine splits the line's word groups to that count; no recap shot) */
  cuts: z.number().int().min(1).max(12).optional(),
  /** where shots 2, 3, … start: seconds from the line's start, rising (with "cuts", or the engine's count) */
  starts: z.array(z.number().min(0)).min(1).max(11).optional(),
  ...pinFields(),
  /** per shot of the line (1st, 2nd, …): wins over the line's values */
  shots: z.array(z.union([obj(pinFields()), z.null()])).max(12).optional(),
});

/** the engine's part sets, each on (true) or off (false): 追加分, 追加分2, 和風, 文字PV系, キネティック, ホラー */
const setSwitches = obj({
  extra: z.boolean().optional(),
  extra2: z.boolean().optional(),
  wa: z.boolean().optional(),
  typo: z.boolean().optional(),
  kinetic: z.boolean().optional(),
  horror: z.boolean().optional(),
});

export const LYRIC_ASPECTS = ['auto', '16:9', '9:16', '1:1', '4:5', '21:9', '4:3', '3:4'] as const;
export const LYRIC_LANGS = ['auto', 'ja', 'zh-Hans', 'zh-Hant', 'ko', 'en'] as const;

const lyricMotion: ClipTypeDef = {
  name: 'lyricMotion',
  description:
    'animated lyrics: timed lines ("[mm:ss.xx]line", inline "lyrics" or a "lyricsFile") laid out and animated in an engine style ("look"; ave list lyric-looks) — a transparent text layer, or the full picture with "mode": "full". Drawn by the local JIZURA engine (not part of ave, MIT License; AVE_LYRIC_ENGINE / ave.config.json). See docs/lyric-motion.md',
  track: 'visual',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: false,
  schema: obj({
    ...visualBase(),
    type: z.literal('lyricMotion'),
    /** lyric text: "[mm:ss.xx]line" per line; markup: "/" cut, *emphasis*, final "!" hit, "|note", [interlude 8], # comment */
    lyrics: z.string().optional(),
    /** a text file with the lyrics (same syntax), relative to the project file */
    lyricsFile: z.string().min(1).optional(),
    /**
     * the engine's style (palettes, fonts, textures, tendencies), e.g. "noir"; an unknown name lists them.
     * (Called "look" because "style" is ave's named-styles field on every clip.)
     */
    look: z.string().min(1).optional(),
    /** variation seed: same seed = same arrangement */
    seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
    /** seconds added to the clip time to get the lyric time (lyric time = clip time + offset) */
    offset: z.number().optional(),
    /** "layer": text and its decorations on a transparent background (default); "full": the engine's whole picture (background, textures, post effects) */
    mode: z.enum(['layer', 'full']).optional(),
    /** design aspect; "auto" (default) = the clip box's */
    aspect: z.enum(LYRIC_ASPECTS).optional(),
    /** lyric language (font faces and chunking); "auto" detects it */
    lang: z.enum(LYRIC_LANGS).optional(),
    /** 文字整列: kana set tighter, particles smaller, first character larger, lyrics 0.2 s before the voice */
    typeset: z.boolean().optional(),
    /** 統一感: one look per section, repeated lines shown the same way, the "!" line becomes a big hit, morphs */
    unify: z.boolean().optional(),
    /**
     * how many shots a line gets: "engine" (default: its length, "fx.density", "/" in the lyrics, a recap shot of
     * the whole line when there is time left) or "line" (one shot per line; a line with "/" gets one per part)
     */
    split: z.enum(['engine', 'line']).optional(),
    /** the shots of one line: "shot" (default: each its own random parts) or "line" (every shot keeps the first shot's layout and background) */
    lineLook: z.enum(['shot', 'line']).optional(),
    /** keep the centre free: the lyric goes to side bands (left/right, or top/bottom when "centerDir": "tb") */
    centerFree: z.boolean().optional(),
    centerDir: z.enum(['tb', 'lr']).optional(),
    /** a title card before the first line (when there is room) */
    title: z.string().optional(),
    artist: z.string().optional(),
    /**
     * the engine's part sets random picks may use — every one is on unless switched off here
     * ({ "horror": false }); a pinned part is used whatever the switches
     */
    sets: setSwitches.optional(),
    /** the old name of "sets" (read when "sets" does not give the switch) */
    parts: setSwitches.optional(),
    /**
     * lyric time (as the time stamps) until which the last line is sung: the engine shows it until then (default:
     * an end mark after the last line in the lyrics — "[mm:ss.xx]-" or a bare time stamp — else the engine's guess
     * from the line's length)
     */
    lastLineEnd: z.number().min(0).optional(),
    /** effect amounts 0..1 (engine defaults: motion .7, glitch .55, chroma .7, decor .5, density .55, texture .6) */
    fx: obj({
      motion: unit('amount of motion').optional(),
      glitch: unit('glitch accents').optional(),
      chroma: unit('chromatic ghost copies').optional(),
      decor: unit('decorations').optional(),
      density: unit('cuts per line').optional(),
      texture: unit('grain / paper / scanlines (full mode)').optional(),
      bgSwitch: unit('how often the background graphic changes').optional(),
      flash: z.boolean().optional(),
      /** drawings per second of the motion (12 = on twos, 8 = on threes, 0 = every frame) */
      koma: z.union([z.literal(0), z.literal(6), z.literal(8), z.literal(12), z.literal(24)]).optional(),
      hud: z.enum(['auto', 'on', 'off']).optional(),
      hideNo: z.boolean().optional(),
      hideTime: z.boolean().optional(),
    }).optional(),
    timing: obj({
      /** multiplies the estimated length of lines without a time stamp */
      lineScale: z.number().positive().max(10).optional(),
      /** lyric time of the first line when no line has a time stamp (engine default 0.4) */
      start: z.number().min(0).optional(),
    }).optional(),
    /** lock beat-driven parts to the project's beat grid ("bpm" / "beatOffset") */
    beatSync: z.boolean().optional(),
    /** colour overrides: main scheme background/text/sub, accent and ghost colours */
    colors: obj({
      bg: colorSchema.optional(),
      fg: colorSchema.optional(),
      sub: colorSchema.optional(),
      accent: colorSchema.optional(),
      ghostA: colorSchema.optional(),
      ghostB: colorSchema.optional(),
    }).optional(),
    /** font roles of the style replaced by engine font keys (e.g. "mincho_black"); validate lists the keys */
    fontRoles: obj({ display: z.string().optional(), serif: z.string().optional(), body: z.string().optional() }).optional(),
    /**
     * a line sung again: "same" = shown exactly as the first time it was sung (in this clip or an earlier one: its
     * shots, parts, their parameters, colour scheme, accents), without "unify"; "engine" (default) = drawn anew
     */
    repeats: z.enum(['same', 'engine']).optional(),
    /** glyph raster resolution limit in pixels (pieces / shatter effects); default 768 */
    glyphRes: z.number().int().min(128).max(2048).optional(),
    /**
     * parts pinned per lyric line — the rest stays random (seed): [{ "text": "<the line>", "enter": "slideL",
     * "layout": "vcols", … }]. ave list lyric-parts lists the parts, ave lyric show what each line got
     */
    lines: z.array(lyricLineSchema).optional(),
    /** parts random picks must not use: part ids, "category:pattern" (* = anything; "*:pattern" any category), named lists "@opaque" "@slates" "@3d" "@ui" */
    deny: z.array(z.string().min(1)).optional(),
    /**
     * random picks only from these parts, in the categories they name (the other categories stay as they are):
     * part ids, "category:pattern", named lists "@readable" (deny still applies on top)
     */
    allow: z.array(z.string().min(1)).optional(),
    /** random picks only from parts tagged with one of these moods (the engine's tags; ave list lyric-parts shows them) */
    moods: z.array(z.string().min(1)).min(1).optional(),
    /** the colour schemes of the style the clip may use: "dark-text", "light-text", or their indices */
    schemes: z.union([z.enum(['dark-text', 'light-text']), z.array(z.number().int().min(0)).min(1)]).optional(),
    /** the lines this clip shows: "clip" = those that start while it is on; or { from, to } lyric seconds; or { fromLine, toLine } (as ave lyric show numbers them) */
    range: z
      .union([
        z.literal('clip'),
        obj({ from: z.number().optional(), to: z.number().optional() }),
        obj({ fromLine: z.number().int().min(1).optional(), toLine: z.number().int().min(1).optional() }),
      ])
      .optional(),
  }),
  needs(clip, local) {
    return clip.asset ? [{ kind: 'module', asset: clip.asset, clip: clipKey(clip), time: local }] : [];
  },
  draw(ctx, clip, local, box, env) {
    const src = env.media.moduleFrame?.(clip, local);
    if (src) ctx.drawImage(src, 0, 0, box.w, box.h);
  },
};

export default lyricMotion;
