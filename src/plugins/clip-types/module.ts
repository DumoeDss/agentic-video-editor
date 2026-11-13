// Module clip: an ES module from the project folder (2D canvas, WebGL, three.js …) renders each
// frame; the result is composited like any other layer. See docs/modules.md for the contract.
// The module is bundled by the server (src/server/modules.ts) and run by the page (src/web/modules.ts).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { anim, forwardIssues, isPlainObject, obj, visualBase } from '../../core/schema-parts.ts';
import { preview } from '../../core/strings.ts';
import { clipKey } from '../../core/types.ts';

/**
 * `params`: any JSON object handed to the module. A value that is a keyframe array
 * ([{"t":0,"v":0},{"t":"end","v":360}]) is animated: the module receives its value at the current time.
 */
const keyframed = anim(z.any(), 'a value');
const paramsSchema = z
  .unknown()
  .transform((input, ctx) => {
    if (!isPlainObject(input)) {
      ctx.addIssue({ code: 'custom', input, message: `"params" must be an object of values for the module, got ${preview(input)}` });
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
  .describe('object (values; keyframe arrays are animated)');

const moduleClip: ClipTypeDef = {
  name: 'module',
  description:
    'an ES module from the project folder renders each frame (2D canvas or WebGL, e.g. three.js); `params` are passed to it; composited like any layer. See docs/modules.md',
  track: 'visual',
  media: 'module',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: false,
  schema: obj({
    ...visualBase(),
    type: z.literal('module'),
    src: z.string().min(1),
    params: paramsSchema.optional(),
    /** render resolution multiplier (1 = box size × render scale; 2 = supersampled) */
    pixelRatio: z.number().min(0.1).max(4).optional(),
    /** "cpu": every 2D canvas created from now on rasterizes on the CPU (same as the module export canvas2d = 'cpu') */
    canvas2d: z.enum(['cpu', 'default']).optional(),
    /** render this clip's frames in time order in every worker (module export sequential = true) */
    sequential: z.boolean().optional(),
    /**
     * false: the module draws only on 2D canvases (no WebGL) — it needs no GPU: its canvases rasterize on
     * the CPU (as with canvas2d: "cpu"), its frames are copied without a GPU read-back, and the film gets as
     * many render workers as one without module clips (when every clip of the module says so)
     */
    gpu: z.literal(false).optional(),
  }),
  needs(clip, local) {
    return [{ kind: 'module', asset: clip.asset!, clip: clipKey(clip), time: local }];
  },
  draw(ctx, clip, local, box, env) {
    const src = env.media.moduleFrame?.(clip, local);
    if (src) ctx.drawImage(src, 0, 0, box.w, box.h);
  },
};

export default moduleClip;
