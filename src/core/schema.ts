// The project file schema (schemaVersion 1). Clip schemas come from the clip-type registry.
// Validation walks the file node by node (src/core/validate.ts) so that one bad clip does not hide
// the issues of the others; these are the per-node schemas it uses.
import { z } from 'zod';
import { reg } from './hub.ts';
import { anim, colorSchema, compressorSchema, duckSchema, eqSchema, IDENT_RE, motionBlurSchema, obj, panSchema, registryUnion } from './schema-parts.ts';
import { preview } from './strings.ts';

export const SCHEMA_VERSION = 1;

/** Experimental Chrome capabilities a project may switch on ("browser": {"features": [...]}). */
export const BROWSER_FEATURES = ['html-in-canvas'] as const;

const fontMapEntry = obj({
  src: z.string().min(1),
  weight: z.union([z.number().int().min(1).max(1000), z.string()]).optional(),
  style: z.enum(['normal', 'italic']).optional(),
});

export type ClipContainer = 'visual' | 'audio' | 'group';

const unions = new Map<ClipContainer, z.ZodType>();

/** Clip schema for a container: visual track, audio track, or a group (visual and audio clips). */
export function clipSchema(container: ClipContainer): z.ZodType {
  let u = unions.get(container);
  if (!u) {
    u = registryUnion(
      container === 'audio' ? 'audio clip' : container === 'visual' ? 'visual clip' : 'clip',
      () => reg().clipTypes,
      (e) => e.schema,
      (e) =>
        container === 'group' || e.track === container
          ? null
          : e.name === 'group'
            ? `groups belong on visual tracks (a group may contain audio clips)`
            : `clip type "${e.name}" belongs on ${e.track} tracks, not on a ${container} track (move it to a track with "type": "${e.track}", or into a group)`,
    );
    unions.set(container, u);
  }
  return u;
}

let cache: { visualTrack: z.ZodType; audioTrack: z.ZodType; font: z.ZodType; shell: z.ZodType; master: z.ZodType } | null = null;

export function schemas() {
  if (cache) return cache;
  // mixer channel of a track (its audio clips, or the audio of the videos on a visual track)
  const mixFields = {
    volume: anim(z.number().min(0), 'a volume multiplier (1 = unchanged)').optional(),
    pan: panSchema().optional(),
    eq: eqSchema.optional(),
    compressor: compressorSchema.optional(),
    duck: duckSchema.optional(),
  };
  const visualTrack = obj({
    id: z.string().min(1),
    type: z.literal('visual'),
    label: z.string().optional(),
    notes: z.string().optional(),
    hidden: z.boolean().optional(),
    /** silence the audio of this track's videos (the picture stays) */
    muted: z.boolean().optional(),
    sequence: z.boolean().optional(),
    ...mixFields,
    clips: z.array(z.unknown()),
  });
  const audioTrack = obj({
    id: z.string().min(1),
    type: z.literal('audio'),
    label: z.string().optional(),
    notes: z.string().optional(),
    muted: z.boolean().optional(),
    sequence: z.boolean().optional(),
    ...mixFields,
    clips: z.array(z.unknown()),
  });
  const font = obj({
    family: z.string().min(1),
    src: z.string().min(1),
    weight: z.union([z.number().int().min(1).max(1000), z.string()]).optional(),
    style: z.enum(['normal', 'italic']).optional(),
  });
  const master = obj({
    /** target integrated loudness in LUFS (e.g. -14 for online video, -23 for EBU R128 broadcast) */
    loudness: z.number().min(-40).max(-5).optional(),
    /** limiter ceiling in dBTP (true peak); default -1 when loudness is set, else a 0 dBFS sample-peak safety limiter */
    truePeak: z.number().min(-12).max(0).optional(),
    /** false = no limiter (samples above 0 dBFS are hard-clipped, as before) */
    limiter: z.boolean().optional(),
    notes: z.string().optional(),
  });
  const variantCanvas = obj({
    width: z.number().int().min(16).max(8192).optional(),
    height: z.number().int().min(16).max(8192).optional(),
    fps: z.number().positive().max(240).optional(),
    background: colorSchema.optional(),
  });
  const variantDef = obj({
    constants: z.record(z.string().regex(IDENT_RE), z.unknown()).optional(),
    styles: z.record(z.string().regex(IDENT_RE), z.record(z.string(), z.unknown())).optional(),
    canvas: variantCanvas.optional(),
    fps: z.number().positive().max(240).optional(),
    tags: z.array(z.string().min(1)).optional(),
    notes: z.string().optional(),
  });
  const momentAt = z.union([
    z.number().min(0),
    z.string().min(1),
    obj({
      bar: z.number().min(0).optional(),
      beat: z.number().min(0).optional(),
    }),
  ]);
  const moment = obj({
    id: z.string().regex(/\S/),
    clip: z.string().min(1).optional(),
    time: z.union([z.number().min(0), z.string().min(1)]).optional(),
    at: momentAt.optional(),
    pin: z.enum(['hard', 'soft']).optional(),
    slack: z.number().min(0).optional(),
    hold: z.tuple([z.number().min(0), z.number().min(0)]).optional(),
    notBefore: z.array(z.string().min(1)).optional(),
    movedReason: z.string().optional(),
    notes: z.string().optional(),
  });
  const shell = obj({
    $schema: z.string().optional(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    name: z.string().optional(),
    notes: z.string().optional(),
    canvas: obj({
      width: z.number().int().min(16).max(8192),
      height: z.number().int().min(16).max(8192),
      fps: z.number().positive().max(240),
      background: colorSchema.optional(),
    }),
    duration: z.number().positive().optional(),
    sections: z.array(obj({
      id: z.string().regex(/\S/), label: z.string().regex(/\S/),
      startFrame: z.number().int().nonnegative(), endFrame: z.number().int().positive(),
    })).optional(),
    constants: z.unknown().optional(),
    styles: z.unknown().optional(),
    /** multi-variant overrides (aspect ratios, languages, platforms) */
    variants: z.record(z.string().regex(IDENT_RE), variantDef).optional(),
    /** timeline hard/soft moment contracts (pins, hold windows, chronological ordering) */
    moments: z.array(moment).optional(),
    audio: master.optional(),
    motionBlur: motionBlurSchema.optional(),
    /** beat grid for times like "8b" / "2bar+1b" */
    bpm: z.number().positive().max(999).optional(),
    beatOffset: z.number().optional(),
    beatsPerBar: z.number().int().min(1).max(32).optional(),
    /** beat map: the time (s) of every beat, beat 0 = the first downbeat (ave beats --project writes it) */
    beats: z.array(z.number().min(0)).min(2).optional(),
    /** named points in time: seconds or a time expression ("16b", "@intro+2b") */
    markers: z.record(z.string().regex(/^[A-Za-z_][\w-]*$/), z.union([z.number().min(0), z.string().min(1)])).optional(),
    fonts: z.array(z.unknown()).optional(),
    /** a font family that HTML (or a module) asks for by name -> local font file(s), e.g. a Google Fonts family */
    fontMap: z.record(z.string().min(1), z.union([z.string().min(1), fontMapEntry, z.array(z.union([z.string().min(1), fontMapEntry])).min(1)])).optional(),
    /** experimental Chrome capabilities the project needs (Chrome is started with them) */
    browser: obj({ features: z.array(z.enum(BROWSER_FEATURES)).optional(), notes: z.string().optional() }).optional(),
    /** requests to other hosts while rendering: "report" (default: listed as warnings), "offline" (blocked), "allow" */
    network: z.enum(['report', 'offline', 'allow']).optional(),
    tracks: z.array(z.unknown()).min(1),
  });
  cache = { visualTrack, audioTrack, font, shell, master };
  return cache;
}

export function trackTypeError(input: unknown): string {
  const t = (input as any)?.type;
  return t === undefined ? `track needs "type": "visual" or "audio"` : `track "type" must be "visual" or "audio", got ${preview(t)}`;
}
