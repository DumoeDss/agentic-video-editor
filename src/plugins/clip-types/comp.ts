// Nested composition: another project file used as a clip, with its own canvas size, frame rate and
// timeline. `in` / `speed` map clip time to the nested timeline; `fit` / `crop` place its picture in
// the box like a video. Loaded (with cycle detection) by src/server/project-loader.ts; rendered by
// the renderer into its own canvas (src/render/renderer.ts, renderComp).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { anim, mediaFields, obj, visualBase } from '../../core/schema-parts.ts';
import { frameNeeds } from '../../core/timeline.ts';
import { drawMedia } from '../../render/draw-utils.ts';
import type { RClip, RProject } from '../../core/types.ts';

/** Frame of the nested project shown at clip-local time `local`. */
export function compFrame(clip: RClip, local: number, nested: RProject): number {
  const t = (clip.props.in ?? 0) + local * (clip.props.speed ?? 1);
  const f = Math.floor(t * nested.fps + 1e-6);
  return Math.max(0, Math.min(nested.frameCount - 1, f));
}

const comp: ClipTypeDef = {
  name: 'comp',
  description:
    'another project file (.json) as a clip: its own canvas, fps and timeline; `in` (s of the nested timeline), `speed`, `fit`, `crop`; ' +
    'its audio is mixed (speed 1) unless `muted`. Cycles are errors',
  track: 'visual',
  media: 'comp',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: false,
  schema: obj({
    ...visualBase(),
    ...mediaFields(),
    type: z.literal('comp'),
    in: z.number().min(0).optional(),
    speed: z.number().positive().max(16).optional(),
    volume: anim(z.number().min(0), 'a volume multiplier (1 = original)').optional(),
    muted: z.boolean().optional(),
  }),
  needs(clip, local, project) {
    const nested = project.comps?.[clip.asset!];
    return nested ? frameNeeds(nested, compFrame(clip, local, nested)) : [];
  },
  draw(ctx, clip, local, box, env) {
    const nested = env.project.comps?.[clip.asset!];
    if (!nested || !env.comp) return;
    // render the nested frame at about the resolution it is shown at
    const m = ctx.getTransform();
    const devPerBox = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    const fit = clip.props.fit ?? 'cover';
    const k = fit === 'fill' ? Math.max(box.w / nested.width, box.h / nested.height) : fit === 'contain' ? Math.min(box.w / nested.width, box.h / nested.height) : fit === 'none' ? 1 : Math.max(box.w / nested.width, box.h / nested.height);
    const scale = Math.max(0.05, Math.min(4, Math.round(devPerBox * k * 20) / 20));
    const canvas = env.comp(clip, local, scale);
    if (canvas) drawMedia(ctx, canvas, nested.width, nested.height, clip.props, local, box);
  },
};

export default comp;
