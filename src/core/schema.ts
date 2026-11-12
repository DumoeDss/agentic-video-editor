// The project file schema (schemaVersion 1). Clip schemas come from the clip-type registry.
import { z } from 'zod';
import { reg } from './hub.ts';
import { anim, colorSchema, obj, registryUnion } from './schema-parts.ts';
import { preview } from './strings.ts';

export const SCHEMA_VERSION = 1;

function clipUnion(track: 'visual' | 'audio') {
  return registryUnion(
    track === 'visual' ? 'visual clip' : 'audio clip',
    () => reg().clipTypes,
    (e) => e.schema,
    (e) =>
      e.track === track
        ? null
        : `clip type "${e.name}" belongs on ${e.track} tracks, not on a ${track} track (move it to a track with "type": "${e.track}")`,
  );
}

let cached: z.ZodType | null = null;

export function projectSchema(): z.ZodType {
  if (cached) return cached;
  const visualTrack = obj({
    id: z.string().min(1),
    type: z.literal('visual'),
    label: z.string().optional(),
    notes: z.string().optional(),
    hidden: z.boolean().optional(),
    clips: z.array(clipUnion('visual')),
  });
  const audioTrack = obj({
    id: z.string().min(1),
    type: z.literal('audio'),
    label: z.string().optional(),
    notes: z.string().optional(),
    muted: z.boolean().optional(),
    volume: anim(z.number().min(0), 'a volume multiplier (1 = unchanged)').optional(),
    clips: z.array(clipUnion('audio')),
  });
  const track = z.discriminatedUnion('type', [visualTrack, audioTrack], {
    error: (iss: any) =>
      iss.code === 'invalid_union'
        ? iss.input?.type === undefined
          ? `track needs "type": "visual" or "audio"`
          : `track "type" must be "visual" or "audio", got ${preview(iss.input?.type)}`
        : undefined,
  });
  const font = obj({
    family: z.string().min(1),
    src: z.string().min(1),
    weight: z.union([z.number().int().min(1).max(1000), z.string()]).optional(),
    style: z.enum(['normal', 'italic']).optional(),
  });
  cached = obj({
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
    fonts: z.array(font).optional(),
    tracks: z.array(track).min(1),
  });
  return cached;
}
