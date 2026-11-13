// Fields every grade layer has, and helpers for layer parameters.
import { z } from 'zod';
import { anim, animNum, obj } from '../../core/schema-parts.ts';
import { preview } from '../../core/strings.ts';
import type { GradeParamMeta } from '../../core/grade/types.ts';
import { qualifierSchema, windowsSchema } from '../../core/grade/key.ts';

export function layerCommon() {
  return {
    /** shown in the layer stack of the color page */
    name: z.string().optional(),
    /** false: kept in the file, not applied */
    enabled: z.boolean().optional(),
    /** how much of the layer is applied (0..1, animatable) */
    opacity: animNum('a number 0..1', 0, 1).optional(),
    notes: z.string().optional(),
    /** select by color: the layer acts where its input has these hues / saturations / lumas (docs/color.md) */
    qualifier: qualifierSchema.optional(),
    /** select by shape: ellipse, rect, path, gradient in the graded object's own box (project px) */
    windows: windowsSchema.optional(),
  };
}

export function layerSchema(type: string, params: z.ZodRawShape) {
  return obj({ type: z.literal(type), ...layerCommon(), ...params });
}

/** A color wheel: [R, G, B, master], animatable. */
export function wheel(description: string, def: [number, number, number, number], min: number, max: number) {
  const n = z.number().min(min).max(max);
  const t = z.tuple([n, n, n, n], { error: (iss: any) => `expected [R, G, B, master] (four numbers ${min}..${max}), got ${preview(iss.input)}` });
  return anim(t, `[R, G, B, master] (${description})`).default(def);
}

export function numMeta(description: string, def: number, min: number, max: number, ui?: [number, number], unit?: string): GradeParamMeta {
  return { kind: 'number', description, default: def, min, max, ui: ui ?? [min, max], unit, animatable: true };
}

export function wheelMeta(description: string, def: [number, number, number, number], min: number, max: number, ui: [number, number], unit?: string): GradeParamMeta {
  return { kind: 'wheel', description, default: def, min, max, ui, unit, animatable: true };
}
