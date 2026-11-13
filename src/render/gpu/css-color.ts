// CSS color filter functions (brightness, contrast, saturate, grayscale, sepia, invert, hue-rotate)
// as one GPU pass. A clip whose effect list ends with a GPU effect gets its 2D color effects
// (src/plugins/effects/color-adjust.ts, applied with canvas `filter` when the layer is composited)
// as the last pass of the same GPU chain instead: no extra round trip and no CPU filter (~20 ms per
// 1080p frame). Same math as the Filter Effects spec / Chrome's canvas filter: each function in
// order on unpremultiplied sRGB values, clamped to 0..1 after each.
import type { EffectDef } from '../../core/plugin-types.ts';

const OPS: Record<string, number> = { brightness: 1, contrast: 2, saturate: 3, grayscale: 4, sepia: 5, invert: 6, 'hue-rotate': 7 };
const MAX = 8;

/** The functions of CSS filter strings ("brightness(0.6)", "hue-rotate(90deg)"), or null when one is not a color function. */
export function cssColorOps(parts: string[]): Array<[number, number]> | null {
  const out: Array<[number, number]> = [];
  for (const part of parts)
    for (const fn of part.trim().split(/\s+(?=[a-z-]+\()/)) {
      const m = /^([a-z-]+)\(\s*(-?[\d.]+(?:e-?\d+)?)\s*(deg|%)?\s*\)$/.exec(fn.trim());
      if (!m || !OPS[m[1]]) return null;
      let v = parseFloat(m[2]);
      if (m[3] === '%') v /= 100;
      if (m[1] === 'hue-rotate') v = (v * Math.PI) / 180;
      // CSS clamps these amounts to 0..1; the multipliers are >= 0
      else if (m[1] === 'grayscale' || m[1] === 'sepia' || m[1] === 'invert') v = Math.min(1, Math.max(0, v));
      else v = Math.max(0, v);
      out.push([OPS[m[1]], v]);
    }
  return out.length && out.length <= MAX ? out : null;
}

const GLSL = `
uniform vec4 opsA;
uniform vec4 opsB;
uniform vec4 argA;
uniform vec4 argB;
vec3 cssOp(vec3 c, float op, float a) {
  if (op < 0.5) return c;
  if (op < 1.5) return clamp(c * a, 0.0, 1.0);
  if (op < 2.5) return clamp((c - 0.5) * a + 0.5, 0.0, 1.0);
  mat3 m;
  if (op < 3.5) {
    m = mat3(vec3(0.213 + 0.787 * a, 0.715 - 0.715 * a, 0.072 - 0.072 * a),
             vec3(0.213 - 0.213 * a, 0.715 + 0.285 * a, 0.072 - 0.072 * a),
             vec3(0.213 - 0.213 * a, 0.715 - 0.715 * a, 0.072 + 0.928 * a));
  } else if (op < 4.5) {
    float g = 1.0 - a;
    m = mat3(vec3(0.2126 + 0.7874 * g, 0.7152 - 0.7152 * g, 0.0722 - 0.0722 * g),
             vec3(0.2126 - 0.2126 * g, 0.7152 + 0.2848 * g, 0.0722 - 0.0722 * g),
             vec3(0.2126 - 0.2126 * g, 0.7152 - 0.7152 * g, 0.0722 + 0.9278 * g));
  } else if (op < 5.5) {
    float g = 1.0 - a;
    m = mat3(vec3(0.393 + 0.607 * g, 0.769 - 0.769 * g, 0.189 - 0.189 * g),
             vec3(0.349 - 0.349 * g, 0.686 + 0.314 * g, 0.168 - 0.168 * g),
             vec3(0.272 - 0.272 * g, 0.534 - 0.534 * g, 0.131 + 0.869 * g));
  } else if (op < 6.5) {
    return clamp(a + c * (1.0 - 2.0 * a), 0.0, 1.0);
  } else {
    float cs = cos(a);
    float sn = sin(a);
    m = mat3(vec3(0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928),
             vec3(0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.140, 0.072 - cs * 0.072 - sn * 0.283),
             vec3(0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072));
  }
  // rows of the spec's matrix are the columns here: (c * m)_j = dot(row_j, c)
  return clamp(c * m, 0.0, 1.0);
}
vec4 effect(vec2 uv) {
  vec4 p = getColor(uv);
  if (p.a <= 0.0) return p;
  vec3 c = p.rgb / p.a;
  c = cssOp(c, opsA.x, argA.x);
  c = cssOp(c, opsA.y, argA.y);
  c = cssOp(c, opsA.z, argA.z);
  c = cssOp(c, opsA.w, argA.w);
  c = cssOp(c, opsB.x, argB.x);
  c = cssOp(c, opsB.y, argB.y);
  c = cssOp(c, opsB.z, argB.z);
  c = cssOp(c, opsB.w, argB.w);
  return vec4(c * p.a, p.a);
}`;

/** Internal effect (not in the registry): params = { ops: [[op, amount], …] } from cssColorOps. */
export const CSS_COLOR_FX: EffectDef = {
  name: '__cssColor',
  description: 'CSS color filter functions on the GPU (internal)',
  params: {},
  gpu: {
    passes: [{ glsl: GLSL }],
    uniforms: (p: { ops: Array<[number, number]> }) => {
      const o = [0, 0, 0, 0, 0, 0, 0, 0];
      const a = [0, 0, 0, 0, 0, 0, 0, 0];
      p.ops.forEach(([op, v], i) => {
        o[i] = op;
        a[i] = v;
      });
      return { opsA: o.slice(0, 4), opsB: o.slice(4), argA: a.slice(0, 4), argB: a.slice(4) };
    },
  },
};
