// Solid color and gradient fills (backgrounds, color cards).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { animColor, gradientSchema, obj, visualBase } from '../../core/schema-parts.ts';
import { makePaint } from '../../render/draw-utils.ts';

const color: ClipTypeDef = {
  name: 'color',
  description: 'solid color fill of the box (default: whole canvas); `color` is animatable',
  track: 'visual',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: true,
  schema: obj({ ...visualBase(), type: z.literal('color'), color: animColor() }),
  draw(ctx, clip, local, box) {
    ctx.fillStyle = makePaint(ctx, clip.props.color, local, box);
    ctx.fillRect(0, 0, box.w, box.h);
  },
};

const gradient: ClipTypeDef = {
  name: 'gradient',
  description: 'linear or radial gradient fill of the box (default: whole canvas)',
  track: 'visual',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: true,
  schema: obj({ ...visualBase(), type: z.literal('gradient'), gradient: gradientSchema }),
  draw(ctx, clip, local, box) {
    ctx.fillStyle = makePaint(ctx, clip.props.gradient, local, box);
    ctx.fillRect(0, 0, box.w, box.h);
  },
};

export default [color, gradient];
