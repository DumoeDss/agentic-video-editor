// HTML clip: a piece of HTML/CSS/SVG (+ script, e.g. a GSAP timeline) shown as a layer. Each clip
// runs in its own same-origin iframe; an animation driver puts the document at the clip time, and
// the page rasterizes it (SVG foreignObject, or Chrome's HTML-in-Canvas when the project enables it).
// See docs/html-clips.md. Composited like any layer (transform, opacity, blend, filters, masks …).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { anim, forwardIssues, isPlainObject, obj, visualBase } from '../../core/schema-parts.ts';
import { preview } from '../../core/strings.ts';
import { clipKey } from '../../core/types.ts';

const keyframed = anim(z.number(), 'a number');
/** "vars": values for the document's declared variables; a keyframe array animates a number */
const varsSchema = z
  .unknown()
  .transform((input, ctx) => {
    if (!isPlainObject(input)) {
      ctx.addIssue({ code: 'custom', input, message: `"vars" must be an object of values for the document's variables, got ${preview(input)}` });
      return z.NEVER;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      if (Array.isArray(v) && v.length > 0 && v.every((x) => isPlainObject(x) && 't' in x && 'v' in x)) {
        const r = keyframed.safeParse(v, { reportInput: true });
        if (!r.success) forwardIssues(ctx, r.error.issues, [k]);
        else out[k] = r.data;
      } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
      else ctx.addIssue({ code: 'custom', input: v, path: [k], message: `a var value must be text, a number, true/false or number keyframes, got ${preview(v)}` });
    }
    return out;
  })
  .describe('object (var values; number keyframes are animated)');

const htmlClip: ClipTypeDef = {
  name: 'html',
  description:
    'HTML/CSS/SVG (+ GSAP, CSS animations or your own script) from a file ("src") or inline ("html"), animated to the clip time and composited like any layer; "vars" fill the variables it declares. See docs/html-clips.md',
  track: 'visual',
  media: 'html',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: false,
  schema: obj({
    ...visualBase(),
    type: z.literal('html'),
    /** an .html file (relative to the project file) */
    src: z.string().min(1).optional(),
    /** inline document or fragment (instead of "src"); "css" and "js" are added to it */
    html: z.string().optional(),
    css: z.string().optional(),
    js: z.string().optional(),
    /** animation driver: "auto" (GSAP when the document uses it, else CSS/Web Animations), "gsap", "css", "custom" */
    driver: z.string().min(1).optional(),
    vars: varsSchema.optional(),
    /** rasterizer: "auto", "foreignObject" (any Chrome), "htmlInCanvas" (needs "browser": {"features": ["html-in-canvas"]}) */
    raster: z.enum(['auto', 'foreignObject', 'htmlInCanvas']).optional(),
    /** allow remote resources (http/https URLs) — off: clips render offline */
    allowRemote: z.boolean().optional(),
    /** seed of the clip's Math.random (default: the clip id) */
    seed: z.union([z.number(), z.string()]).optional(),
    /** render resolution multiplier (2 = supersampled) */
    pixelRatio: z.number().min(0.1).max(4).optional(),
    /** render this clip's frames in time order in every worker (for documents with history); see docs/modules.md */
    sequential: z.boolean().optional(),
  }).superRefine((v: any, ctx) => {
    if (v.src === undefined && v.html === undefined) ctx.addIssue({ code: 'custom', path: ['src'], message: 'an HTML clip needs "src" (an .html file) or "html" (inline markup)' });
    if (v.src !== undefined && v.html !== undefined) ctx.addIssue({ code: 'custom', path: ['html'], message: 'give either "src" or "html", not both' });
    if (v.src !== undefined && (v.css !== undefined || v.js !== undefined))
      ctx.addIssue({ code: 'custom', path: [v.css !== undefined ? 'css' : 'js'], message: '"css" / "js" go with an inline "html"; for a file put them into the file' });
  }),
  needs(clip, local) {
    return [{ kind: 'module', asset: clip.asset!, clip: clipKey(clip), time: local }];
  },
  draw(ctx, clip, local, box, env) {
    const src = env.media.moduleFrame?.(clip, local);
    if (!src) return;
    // the runtime draws only the region its content covers (fractions of the box), or the whole box
    const r = (src as { __aveRegion?: { x: number; y: number; w: number; h: number } | null }).__aveRegion;
    if (r) ctx.drawImage(src, r.x * box.w, r.y * box.h, r.w * box.w, r.h * box.h);
    else ctx.drawImage(src, 0, 0, box.w, box.h);
  },
};

export default htmlClip;
