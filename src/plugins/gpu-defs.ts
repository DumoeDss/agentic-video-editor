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
}): TransitionDef {
  return {
    name: o.name,
    description: o.description,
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
