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

/**
 * "frameBlend": the source frames before and after the source time, and how far between them it is
 * (null: not asked for, or the time falls on a frame).
 */
function blendTimes(clip: RClip, local: number, project: RProject): { a: number; b: number; f: number } | null {
  if (!clip.props.frameBlend) return null;
  const asset = clip.asset ? project.assets[clip.asset] : undefined;
  const fps = asset?.fps;
  if (!fps) return null;
  const t = videoSourceTime(clip, local, project);
  const pos = t * fps;
  const i = Math.floor(pos + 1e-6);
  const f = pos - i;
  if (f < 0.01 || f > 0.99) return null;
  const last = asset.duration !== undefined ? Math.max(0, Math.floor(asset.duration * fps - 1e-6)) : Infinity;
  if (i + 1 > last) return null;
  // the middle of each source frame: safely inside its display time
  return { a: (i + 0.5) / fps, b: (i + 1.5) / fps, f };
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
    /** slow motion: blend the two source frames around each output frame instead of showing one of them (smoother, a little soft) */
    frameBlend: z.boolean().optional(),
  }),
  needs(clip, local, project) {
    const blend = blendTimes(clip, local, project);
    if (blend) return [{ kind: 'video', asset: clip.asset!, clip: clip.id, time: blend.a }, { kind: 'video', asset: clip.asset!, clip: clip.id, time: blend.b }];
    return [{ kind: 'video', asset: clip.asset!, clip: clip.id, time: videoSourceTime(clip, local, project) }];
  },
  draw(ctx, clip, local, box, env) {
    const asset = env.project.assets[clip.asset!];
    if (!asset?.width || !asset.height) return;
    const blend = blendTimes(clip, local, env.project);
    if (blend) {
      // the frame before, then the frame after over it in proportion ("frameBlend")
      const a = env.media.videoFrame(clip, clip.asset!, blend.a);
      const b = env.media.videoFrame(clip, clip.asset!, blend.b);
      if (a) drawMedia(ctx, a, asset.width, asset.height, clip.props, local, box);
      if (b) {
        const g = ctx.globalAlpha;
        ctx.globalAlpha = g * (a ? blend.f : 1);
        drawMedia(ctx, b, asset.width, asset.height, clip.props, local, box);
        ctx.globalAlpha = g;
      }
      return;
    }
    const frame = env.media.videoFrame(clip, clip.asset!, videoSourceTime(clip, local, env.project));
    if (!frame) return;
    drawMedia(ctx, frame, asset.width, asset.height, clip.props, local, box);
  },
};

export default video;
