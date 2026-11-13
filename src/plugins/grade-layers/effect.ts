// A GPU color effect of the effects library (colorGrade, look, curves, selectiveColor, splitTone,
// duotone …) as a layer of the grade stack. It runs its own shader passes on the display picture
// (Rec.709 gamma 2.4 — the encoding these effects were written for, the same values they get in
// "filters") and is clipped to 0..1 like there; the result goes back into the working space.
import { z } from 'zod';
import { reg } from '../../core/hub.ts';
import type { EffectDef } from '../../core/plugin-types.ts';
import type { GradeLayerDef } from '../../core/grade/types.ts';
import { forwardIssues, isPlainObject, obj } from '../../core/schema-parts.ts';
import { didYouMean, preview } from '../../core/strings.ts';
import { layerCommon } from './common.ts';

/** Effects that can be a grade layer: built-in GPU effects of the "color" category. */
export function gradeEffects(): EffectDef[] {
  return reg()
    .effects.list()
    .filter((e) => !!e.gpu && !e.custom && e.category === 'color');
}

const cache = new Map<string, z.ZodType>();

const effectLayer: GradeLayerDef = {
  name: 'effect',
  description:
    'a GPU color effect from the effects library as a layer ("effect": "look", then its parameters as in "filters"); runs on the display picture and is clipped to 0..1 there, so put it at the end of the stack',
  kind: 'effect',
  params: { effect: z.string() },
  meta: { effect: { kind: 'enum', description: 'the effect (ave list effects, category color)', default: undefined, animatable: false } },
  schema: () =>
    z.unknown().transform((input, ctx) => {
      if (!isPlainObject(input)) {
        ctx.addIssue({ code: 'custom', input, message: `expected a grade layer object, got ${preview(input)}` });
        return z.NEVER;
      }
      const names = gradeEffects().map((e) => e.name);
      const name = input.effect;
      const def = typeof name === 'string' ? gradeEffects().find((e) => e.name === name) : undefined;
      if (!def) {
        ctx.addIssue({
          code: 'custom',
          path: ['effect'],
          input: name,
          message:
            name === undefined
              ? `required field is missing: "effect" (one of: ${names.join(', ')})`
              : `"effect" must be a GPU color effect, got ${preview(name)}${typeof name === 'string' ? didYouMean(name, names) : ''}; allowed: ${names.join(', ')}`,
        });
        return z.NEVER;
      }
      let s = cache.get(def.name);
      if (!s) {
        s = obj({ type: z.literal('effect'), effect: z.literal(def.name), ...layerCommon(), ...def.params });
        cache.set(def.name, s);
      }
      const r = s.safeParse(input, { reportInput: true });
      if (!r.success) {
        forwardIssues(ctx, r.error.issues);
        return z.NEVER;
      }
      return r.data;
    }),
  structure: (p) => String(p.effect),
};

export default effectLayer;
