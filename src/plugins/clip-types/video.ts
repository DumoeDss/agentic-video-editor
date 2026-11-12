// Video clip: frame-accurate frames extracted by ffmpeg (see src/server/vframes.ts).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { anim, mediaFields, obj, visualBase, eqSchema, panSchema } from '../../core/schema-parts.ts';
import { drawMedia } from '../../render/draw-utils.ts';
import type { RClip, RProject } from '../../core/types.ts';

/** Source time (s, relative to the first video frame) shown at clip-local time `local`. */
export function videoSourceTime(clip: RClip, local: number, project: RProject): number {
  const p = clip.props;
  const t = (p.in ?? 0) + local * (p.speed ?? 1);
  const dur = clip.asset ? project.assets[clip.asset]?.duration : undefined;
  if (t < 0) return 0;
  if (dur !== undefined && t > dur) return dur;
  return t;
}

const video: ClipTypeDef = {
  name: 'video',
  description: 'a video file; `in` = source in-point (s), `speed` = playback rate, `volume`/`muted` control its audio',
  track: 'visual',
  media: 'video',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: false,
  schema: obj({
    ...visualBase(),
    ...mediaFields(),
    type: z.literal('video'),
    in: z.number().min(0).optional(),
    speed: z.number().positive().max(16).optional(),
    volume: anim(z.number().min(0), 'a volume multiplier (1 = original)').optional(),
    muted: z.boolean().optional(),
    /** its audio: stereo balance (animatable) and EQ, like an audio clip */
    pan: panSchema().optional(),
    eq: eqSchema.optional(),
  }),
  needs(clip, local, project) {
    return [{ kind: 'video', asset: clip.asset!, clip: clip.id, time: videoSourceTime(clip, local, project) }];
  },
  draw(ctx, clip, local, box, env) {
    const asset = env.project.assets[clip.asset!];
    const frame = env.media.videoFrame(clip, clip.asset!, videoSourceTime(clip, local, env.project));
    if (!frame || !asset?.width || !asset.height) return;
    drawMedia(ctx, frame, asset.width, asset.height, clip.props, local, box);
  },
};

export default video;
