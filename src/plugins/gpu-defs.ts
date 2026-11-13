// Helpers for GPU transitions/effects (one file per transition / effect under
// src/plugins/transitions/gl and src/plugins/effects/gl). GLSL conventions: src/render/gpu/prelude.ts.
import type { z } from 'zod';
import type { EffectCategory, EffectDef, EffectEnv, ShaderPass, TransitionCategory, TransitionDef, UniformValue } from '../core/plugin-types.ts';

export function glTransition(o: {
  name: string;
  description: string;
  category: TransitionCategory;
  params: z.ZodRawShape;
  /** default easing of the progress */
  ease?: string;
  /** GLSL defining vec4 transition(vec2 uv) */
  glsl: string;
  uniforms?: (params: any, env: { width: number; height: number; scale: number }) => Record<string, UniformValue>;
  legacy?: string;
}): TransitionDef {
  return {
    name: o.name,
    description: o.description,
    ...(o.legacy ? { legacy: o.legacy } : {}),
    category: o.category,
    params: o.params,
    defaultEase: o.ease ?? 'easeInOut',
    gpu: { passes: [{ glsl: o.glsl }], uniforms: o.uniforms },
  };
}

export function glEffect(o: {
  name: string;
  description: string;
  category: EffectCategory;
  params: z.ZodRawShape;
  /** GLSL defining vec4 effect(vec2 uv), or several passes */
  glsl?: string;
  passes?: ShaderPass[];
  uniforms?: (params: any, env: { width: number; height: number; scale: number }) => Record<string, UniformValue>;
  /** device px the effect can paint beyond the clip's content (layer bounds of clips) */
  spread?: (params: any, env: EffectEnv) => number;
}): EffectDef {
  return {
    name: o.name,
    description: o.description,
    category: o.category,
    params: o.params,
    gpu: { passes: o.passes ?? [{ glsl: o.glsl! }], uniforms: o.uniforms },
    spread: o.spread,
  };
}

/** GLSL: canvas-pixel coordinates (origin top-left, y down) of a uv, and back. */
export const PX = `
vec2 toPx(vec2 uv) { return vec2(uv.x, 1.0 - uv.y) * resolution; }
vec2 toUv(vec2 px) { vec2 u = px / resolution; return vec2(u.x, 1.0 - u.y); }
`;

/** GLSL: 0..1 bell that is 0 at both ends and 1 in the middle of the transition. */
export const BELL = `float bell(float p) { return sin(AVE_PI * clamp(p, 0.0, 1.0)); }`;

/** GLSL: mirrored-repeat uv (motion that reaches past the edge shows the picture mirrored, not smeared). */
export const MIRROR = `vec2 mirrorUv(vec2 u) { u = mod(u, 2.0); return 1.0 - abs(1.0 - u); }`;

/** GLSL: 2D rotation. */
export const ROT = `vec2 rot2(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }`;

/** GLSL: a direction picked by an int (0 left, 1 right, 2 up, 3 down) as a uv vector (y up). */
export const DIR4 = `vec2 dir4(int d) { return d == 0 ? vec2(-1.0, 0.0) : d == 1 ? vec2(1.0, 0.0) : d == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0); }`;

/**
 * GLSL: perspective view of flat rectangles in 3D (cards, cube faces, folds). The screen is the plane
 * z = 0 with x in [-ratio/2, ratio/2] and y in [-0.5, 0.5]; the camera sits at (0, 0, cam).
 * plane(): where the view ray through screen point s hits the rectangle with center c, unit axes ex/ey
 * (half sizes hx/hy) — returns (u, v) in 0..1, or (-1) when missed; .z = facing (> 0: front side).
 */
export const PLANE3D = `
const float cam = 2.2;
vec2 screenPt(vec2 uv) { return vec2((uv.x - 0.5) * ratio, uv.y - 0.5); }
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
vec4 plane(vec2 s, vec3 c, vec3 ex, vec3 ey, float hx, float hy) {
  vec3 o = vec3(0.0, 0.0, cam);
  vec3 d = normalize(vec3(s, 0.0) - o);
  vec3 n = normalize(cross(ex, ey));
  float dn = dot(d, n);
  if (abs(dn) < 1e-5) return vec4(-1.0);
  float t = dot(c - o, n) / dn;
  if (t <= 0.0) return vec4(-1.0);
  vec3 p = o + d * t - c;
  vec2 q = vec2(dot(p, ex) / hx, dot(p, ey) / hy) * 0.5 + 0.5;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return vec4(-1.0);
  return vec4(q, -dn, t);
}
`;
