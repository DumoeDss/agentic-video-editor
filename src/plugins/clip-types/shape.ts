// Basic shapes: rectangle (use `radius` for rounded corners) and ellipse.
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { animColor, animNum, obj, paintSchema, visualBase } from '../../core/schema-parts.ts';
import { evalAnim } from '../../core/anim.ts';
import { makePaint, roundRectPath } from '../../render/draw-utils.ts';

const shape: ClipTypeDef = {
  name: 'shape',
  description: 'rectangle / rounded rectangle (`radius`) / ellipse with fill (color or gradient) and optional stroke; `size` is required',
  track: 'visual',
  defaultSize: 'required',
  singleDraw: false,
  clipToBox: false,
  schema: obj({
    ...visualBase(),
    type: z.literal('shape'),
    shape: z.enum(['rect', 'ellipse']).optional(),
    fill: paintSchema.optional(),
    stroke: obj({ color: animColor(), width: animNum('stroke width in pixels', 0) }).optional(),
  }),
  draw(ctx, clip, local, box) {
    const p = clip.props;
    const path = () => {
      if (p.shape === 'ellipse') {
        ctx.beginPath();
        ctx.ellipse(box.w / 2, box.h / 2, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
      } else {
        roundRectPath(ctx, { x: 0, y: 0, w: box.w, h: box.h }, p.radius === undefined ? 0 : (evalAnim(p.radius, local) as number));
      }
    };
    path();
    if (p.fill !== undefined || !p.stroke) {
      ctx.fillStyle = makePaint(ctx, p.fill ?? '#ffffff', local, box);
      ctx.fill();
    }
    if (p.stroke) {
      const w = evalAnim(p.stroke.width, local) as number;
      if (w > 0) {
        ctx.lineWidth = w;
        ctx.strokeStyle = evalAnim(p.stroke.color, local) as string;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }
  },
  overflow(clip, local) {
    const s = clip.props.stroke;
    return s ? (evalAnim(s.width, local) as number) : 0;
  },
};

export default shape;
