// From evaluated params to shader uniform values.
import { parseColor } from '../../core/color.ts';
import { paramMeta } from '../../core/param-meta.ts';
import type { UniformValue } from '../../core/plugin-types.ts';
import type { ShaderParamDecl } from '../../core/shader-source.ts';

/** CSS color → straight RGBA 0..1 */
export function colorVec(c: string): [number, number, number, number] {
  const p = parseColor(c) ?? [0, 0, 0, 1];
  return [p[0] / 255, p[1] / 255, p[2] / 255, p[3]];
}

/** Options of a zod enum (inside default/optional wrappers), or null. */
function enumOptions(s: any): string[] | null {
  let d = s?._zod?.def ?? s?.def;
  for (let i = 0; d && i < 4; i++) {
    if (d.type === 'enum') return Object.values(d.entries) as string[];
    if (d.type === 'default' || d.type === 'optional' || d.type === 'nullable') d = d.innerType?._zod?.def ?? d.innerType?.def;
    else break;
  }
  return null;
}

/**
 * Built-in GPU plugins: each param goes to the uniform of the same name. Enums become their index,
 * colors vec4 straight RGBA, positions ([x, y] fractions of the frame, y down) uv with y up.
 */
export function autoUniforms(shape: Record<string, unknown>, params: Record<string, unknown>): Record<string, UniformValue> {
  const out: Record<string, UniformValue> = {};
  for (const [k, v] of Object.entries(params)) {
    if (k === 'type') continue;
    const m = paramMeta(shape[k]);
    if (typeof v === 'string') {
      const opts = m?.options ?? enumOptions(shape[k]);
      if (opts) out[k] = Math.max(0, opts.indexOf(v));
      else out[k] = colorVec(v);
    } else if (m?.kind === 'vec2' && Array.isArray(v)) out[k] = [v[0] as number, 1 - (v[1] as number)];
    else if (typeof v === 'number' || typeof v === 'boolean' || (Array.isArray(v) && v.every((x) => typeof x === 'number'))) out[k] = v as UniformValue;
  }
  return out;
}

/** Custom shader files: the declared uniforms, with defaults for params not given. */
export function customUniforms(decls: ShaderParamDecl[], params: Record<string, unknown>): Record<string, UniformValue> {
  const out: Record<string, UniformValue> = {};
  for (const d of decls) {
    const v = params[d.name] ?? d.default;
    if (v === undefined) continue;
    if (typeof v === 'string') {
      const c = colorVec(v);
      out[d.name] = d.type === 'vec3' ? c.slice(0, 3) : c;
    } else out[d.name] = v as UniformValue;
  }
  return out;
}
