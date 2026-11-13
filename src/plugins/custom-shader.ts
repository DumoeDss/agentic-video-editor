// "type": "shader": a GLSL file from the project folder as a transition or an effect.
//   "transitionIn": { "type": "shader", "src": "fx/ripple.glsl", "duration": 0.8, "params": { "amplitude": 30 } }
//   "filters": [ { "type": "shader", "src": "fx/tint.glsl", "params": { "amount": [{"t":0,"v":0},{"t":2,"v":1}] } } ]
// The file's parameters are its own uniforms (src/core/shader-source.ts); resolve checks the given
// values against them, the page compiles the file (errors with file:line and the compiler log).
import { z } from 'zod';
import type { EffectDef, TransitionDef } from '../core/plugin-types.ts';
import { anim, forwardIssues, isPlainObject } from '../core/schema-parts.ts';
import { preview } from '../core/strings.ts';

const keyframed = anim(z.any(), 'a value');
const paramsSchema = z
  .unknown()
  .transform((input, ctx) => {
    if (!isPlainObject(input)) {
      ctx.addIssue({ code: 'custom', input, message: `"params" must be an object of uniform values, got ${preview(input)}` });
      return z.NEVER;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      if (Array.isArray(v) && v.length > 0 && v.every((x) => isPlainObject(x) && 't' in x && 'v' in x)) {
        const r = keyframed.safeParse(v, { reportInput: true });
        if (!r.success) forwardIssues(ctx, r.error.issues, [k]);
        else out[k] = r.data;
      } else out[k] = v;
    }
    return out;
  })
  .describe('object: values for the uniforms the file declares (keyframe arrays are animated)');

const shape = {
  src: z.string().min(1).describe('path of the .glsl file, relative to the project file'),
  params: paramsSchema.optional(),
};

export const shaderTransition: TransitionDef = {
  name: 'shader',
  description: 'your own GLSL transition file (`src`, defines vec4 transition(vec2 uv) like gl-transitions); `params` set its uniforms. See docs/shaders.md',
  params: shape,
  defaultEase: 'linear',
  custom: true,
  category: 'custom',
};

export const shaderEffect: EffectDef = {
  name: 'shader',
  description: 'your own GLSL effect file (`src`, defines vec4 effect(vec2 uv)); `params` set its uniforms. See docs/shaders.md',
  params: shape,
  custom: true,
  category: 'custom',
};
