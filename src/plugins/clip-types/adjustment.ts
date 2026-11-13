// Adjustment layer: no picture of its own; its "filters" act on everything below it (lower tracks and
// earlier clips of its track; inside a group, the group's content) for as long as it lasts. Opacity,
// fades, a blend mode and a mask control how much of the processed picture is put over the original.
// Drawn by the renderer itself (src/render/renderer.ts, drawAdjustment).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { animNum, clipBase, effectSchema, gradeSchema, maskSchema, obj } from '../../core/schema-parts.ts';

const adjustment: ClipTypeDef = {
  name: 'adjustment',
  description: 'adjustment layer: its `grade` and `filters` act on everything below it (whole-frame grading, bloom, film look …); `opacity`, fades, `blend` and `mask` mix it with the original',
  track: 'visual',
  defaultSize: 'canvas',
  singleDraw: false,
  clipToBox: false,
  schema: obj({
    ...clipBase(),
    type: z.literal('adjustment'),
    filters: z.array(effectSchema).optional(),
    /** color grade of everything below (docs/color.md); runs before `filters` */
    grade: gradeSchema.optional(),
    opacity: animNum('a number 0..1', 0, 1).optional(),
    fadeIn: z.number().min(0).optional(),
    fadeOut: z.number().min(0).optional(),
    blend: z.enum(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add', 'difference', 'soft-light', 'hard-light', 'color-dodge', 'color-burn']).optional(),
    mask: maskSchema.optional(),
  }).superRefine((v: any, ctx) => {
    if (v.filters === undefined && v.grade === undefined)
      ctx.addIssue({ code: 'custom', path: ['filters'], input: undefined, message: 'required field is missing (an adjustment layer needs "filters" and/or "grade")' });
  }),
  draw() {
    /* drawn by the renderer (drawAdjustment) */
  },
};

export default adjustment;
