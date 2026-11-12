// Vector path: line, polyline, smooth curve through points, or any SVG path string; stroke (caps,
// joins, dashes) and fill; keyframable trimStart/trimEnd draw the stroke on (0 -> 1); arrowheads
// follow the growing end. Coordinates are canvas coordinates by default (the box is the canvas).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { anim, animColor, animNum, obj, paintSchema, vec2, visualBase } from '../../core/schema-parts.ts';
import { evalAnim } from '../../core/anim.ts';
import { makePaint } from '../../render/draw-utils.ts';
import { flatten, path2D, pathData, pointAt, trimmed, type PathSpec } from '../../render/path-geom.ts';
import type { RClip } from '../../core/types.ts';

const { radius: _r, ...base } = visualBase();

export function pathSpecOf(p: Record<string, any>, local: number): PathSpec {
  return {
    d: p.d,
    points: p.points === undefined ? undefined : (evalAnim(p.points, local) as Array<[number, number]>),
    smooth: p.smooth,
    closed: p.closed,
  };
}

function strokeWidth(clip: RClip, local: number): number {
  const s = clip.props.stroke;
  return s ? (evalAnim(s.width ?? 4, local) as number) : 0;
}

const pathClip: ClipTypeDef = {
  name: 'path',
  description:
    'vector path: `points` (line / polyline, `smooth` curve, `closed`) or `d` (SVG path data); `stroke` {color, width, cap, join, dash, dashOffset}, ' +
    '`fill`; keyframe `trimStart`/`trimEnd` (0..1) to draw it on; `arrow` heads follow the drawn end. Canvas coordinates (box = canvas)',
  track: 'visual',
  defaultSize: 'canvas',
  singleDraw: false,
  clipToBox: false,
  schema: obj({
    ...base,
    type: z.literal('path'),
    d: z.string().min(1).optional(),
    points: anim(z.array(vec2).min(2), 'an array of [x, y] points (at least 2)').optional(),
    smooth: z.boolean().optional(),
    closed: z.boolean().optional(),
    stroke: obj({
      color: animColor().optional(),
      width: animNum('stroke width in pixels', 0).optional(),
      cap: z.enum(['butt', 'round', 'square']).optional(),
      join: z.enum(['miter', 'round', 'bevel']).optional(),
      miterLimit: z.number().positive().optional(),
      dash: z.array(z.number().min(0)).optional(),
      dashOffset: animNum('dash offset in pixels').optional(),
    }).optional(),
    fill: paintSchema.optional(),
    /** fractions of the length: the stroke is drawn from trimStart to trimEnd */
    trimStart: animNum('a fraction 0..1', 0, 1).optional(),
    trimEnd: animNum('a fraction 0..1', 0, 1).optional(),
    arrow: obj({
      start: z.boolean().optional(),
      end: z.boolean().optional(),
      /** head length in pixels (default 4 × stroke width) */
      size: z.number().positive().optional(),
      shape: z.enum(['filled', 'open']).optional(),
    }).optional(),
  }).superRefine((v: any, ctx) => {
    if ((v.d === undefined) === (v.points === undefined))
      ctx.addIssue({ code: 'custom', path: [v.d === undefined ? 'points' : 'd'], message: 'give exactly one of "points" ([[x, y], …]) or "d" (SVG path data)' });
  }),
  draw(ctx, clip, local) {
    const p = clip.props;
    const d = pathData(pathSpecOf(p, local));
    if (!d) return;
    const full = path2D(d);
    if (p.fill !== undefined) {
      ctx.fillStyle = makePaint(ctx, p.fill, local, { w: 1, h: 1 });
      ctx.fill(full);
    }
    const w = strokeWidth(clip, local);
    if (!p.stroke || w <= 0) return;
    const a = p.trimStart === undefined ? 0 : (evalAnim(p.trimStart, local) as number);
    const b = p.trimEnd === undefined ? 1 : (evalAnim(p.trimEnd, local) as number);
    if (b <= a) return;
    const s = p.stroke;
    const color = s.color === undefined ? '#ffffff' : (evalAnim(s.color, local) as string);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.lineCap = s.cap ?? 'round';
    ctx.lineJoin = s.join ?? 'round';
    ctx.miterLimit = s.miterLimit ?? 10;
    ctx.setLineDash(s.dash ?? []);
    ctx.lineDashOffset = s.dashOffset === undefined ? 0 : (evalAnim(s.dashOffset, local) as number);
    const trim = a > 0 || b < 1;
    const flat = trim || p.arrow ? flatten(d) : null;
    ctx.stroke(trim ? trimmed(flat!, a, b) : full);
    ctx.setLineDash([]);
    if (p.arrow && flat && (b - a) * flat.length > (p.arrow.size ?? w * 4) * 0.8) {
      const size = p.arrow.size ?? w * 4;
      const head = (u: number, back: boolean) => {
        const pt = pointAt(flat, u);
        const ang = pt.angle + (back ? Math.PI : 0);
        const spread = 0.45;
        ctx.beginPath();
        ctx.moveTo(pt.x - Math.cos(ang - spread) * size, pt.y - Math.sin(ang - spread) * size);
        ctx.lineTo(pt.x, pt.y);
        ctx.lineTo(pt.x - Math.cos(ang + spread) * size, pt.y - Math.sin(ang + spread) * size);
        if ((p.arrow.shape ?? 'filled') === 'filled') {
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
        } else ctx.stroke();
      };
      if (p.arrow.end) head(b, false);
      if (p.arrow.start) head(a, true);
    }
  },
  overflow(clip, local) {
    return strokeWidth(clip, local) * 4 + 4;
  },
  ink(clip) {
    const d = pathData(pathSpecOf(clip.props, 0));
    if (!d) return null;
    const bb = flatten(d).bbox;
    const w = strokeWidth(clip, 0) / 2;
    return { x: bb.x - w, y: bb.y - w, w: bb.w + 2 * w, h: bb.h + 2 * w };
  },
};

export default pathClip;
