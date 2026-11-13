// GLSL wrapped around every transition / effect shader (WebGL2, GLSL ES 3.00). docs/shaders.md
// documents what authors can use; keep the two in sync.
//
// Conventions
// - `uv` is 0..1 over the output with the origin at the BOTTOM-left (y up), as in gl-transitions.
// - Colors are sRGB-encoded (no linearization, like canvas 2D compositing) with PREMULTIPLIED alpha:
//   getFromColor / getToColor / getColor return premultiplied RGBA and the shader must return
//   premultiplied RGBA. Mixing premultiplied colors (mix, averages, blurs) gives no dark or light
//   fringes at transparent edges; to change a color (grading), unpremultiply → change → premultiply
//   (ave_unpremul / ave_premul).
// - Textures sample with clamp-to-edge and bilinear filtering.

export const VERTEX = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  // memory row 0 of every texture/framebuffer is the TOP row of the picture (as in a canvas):
  // the first framebuffer row (clip y = -1) gets uv.y = 1
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const COMMON = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
out vec4 aveOut;
uniform vec2 resolution;   // output size in pixels
uniform float ratio;       // resolution.x / resolution.y
uniform float time;        // seconds: clip-local (effects) / since the transition started (transitions)
uniform float frame;       // project frame number
uniform float progress;    // transitions: eased progress 0..1; effects: position in the clip 0..1
uniform float pxScale;     // output pixels per project pixel (multiply lengths given in px)
uniform float seed;        // per clip and effect, stable (0..65535)
uniform vec4 contentRect;  // effects on a clip: the clip's bounds inside the region (uv x0, y0, x1, y1)
uniform int aveFinal;
const float AVE_PI = 3.141592653589793;

vec4 ave_tex(sampler2D s, vec2 uv) { return texture(s, vec2(uv.x, 1.0 - uv.y)); }
float ave_inside(vec2 uv) { return step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0); }

// ---- deterministic randomness: integer hashing (bit-exact on every GPU)
uint ave_pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
uint ave_seedU() { return uint(seed); }
/** random 0..1 for an integer cell (floor of p) */
float ave_hash(vec2 p) {
  ivec2 i = ivec2(floor(p));
  return float(ave_pcg(uint(i.x) ^ ave_pcg(uint(i.y) ^ ave_pcg(ave_seedU())))) / 4294967295.0;
}
float ave_hash(vec3 p) {
  ivec3 i = ivec3(floor(p));
  return float(ave_pcg(uint(i.x) ^ ave_pcg(uint(i.y) ^ ave_pcg(uint(i.z) ^ ave_pcg(ave_seedU()))))) / 4294967295.0;
}
float ave_hash(float x) { return ave_hash(vec2(x, 0.0)); }
vec2 ave_hash2(vec2 p) { return vec2(ave_hash(vec3(p, 1.0)), ave_hash(vec3(p, 2.0))); }
/** smooth value noise, about 0..1 */
float ave_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(ave_hash(i), ave_hash(i + vec2(1.0, 0.0)), u.x), mix(ave_hash(i + vec2(0.0, 1.0)), ave_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float ave_noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(ave_hash(i), ave_hash(i + vec3(1, 0, 0)), u.x), mix(ave_hash(i + vec3(0, 1, 0)), ave_hash(i + vec3(1, 1, 0)), u.x), u.y);
  float b = mix(mix(ave_hash(i + vec3(0, 0, 1)), ave_hash(i + vec3(1, 0, 1)), u.x), mix(ave_hash(i + vec3(0, 1, 1)), ave_hash(i + vec3(1, 1, 1)), u.x), u.y);
  return mix(a, b, u.z);
}
/** fractal noise (octaves 1..8), about 0..1 */
float ave_fbm(vec2 p, int octaves) {
  float v = 0.0, a = 0.5, n = 0.0;
  for (int k = 0; k < 8; k++) {
    if (k >= octaves) break;
    v += a * ave_noise(p);
    n += a;
    p = p * 2.03 + vec2(17.13, 9.71);
    a *= 0.5;
  }
  return v / n;
}

/** smooth gradient noise (no grid artifacts), about 0..1 */
vec2 ave_grad(vec2 i) { float a = ave_hash(i) * 6.2831853; return vec2(cos(a), sin(a)); }
float ave_gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(ave_grad(i), f);
  float b = dot(ave_grad(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(ave_grad(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(ave_grad(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return clamp(0.5 + 0.75 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y), 0.0, 1.0);
}
/** fractal gradient noise (octaves 1..8, rotated between octaves), about 0..1 */
float ave_gfbm(vec2 p, int octaves) {
  float v = 0.0, a = 0.5, n = 0.0;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int k = 0; k < 8; k++) {
    if (k >= octaves) break;
    v += a * ave_gnoise(p);
    n += a;
    p = r * p * 2.03 + vec2(17.13, 9.71);
    a *= 0.5;
  }
  return v / n;
}

// ---- color
vec4 ave_unpremul(vec4 c) { return c.a > 1e-5 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 ave_premul(vec4 c) { return vec4(c.rgb * c.a, c.a); }
float ave_luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 ave_toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 ave_toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 ave_rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 ave_hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
/** screen-blend b over a (premultiplied, opaque-ish) */
vec3 ave_screen(vec3 a, vec3 b) { return 1.0 - (1.0 - a) * (1.0 - b); }
`;

const TRANSITION_HEAD = `
uniform sampler2D aveFrom;
uniform sampler2D aveTo;
vec4 getFromColor(vec2 uv) { return ave_tex(aveFrom, uv); }
vec4 getToColor(vec2 uv) { return ave_tex(aveTo, uv); }
`;

const EFFECT_HEAD = `
uniform sampler2D image;     // the effect's input (the layer as it is before this effect)
uniform vec2 imageSize;
uniform sampler2D prev;      // the previous pass of this effect (= image in the first pass)
uniform vec2 prevSize;
uniform sampler2D backdrop;  // what is below the clip (only bound when the shader uses it)
vec4 getColor(vec2 uv) { return ave_tex(image, uv); }
vec4 getPrev(vec2 uv) { return ave_tex(prev, uv); }
vec4 getBackdrop(vec2 uv) { return ave_tex(backdrop, uv); }
`;

// transitions: a premultiplied color composited below (the background, when the transition is the
// first thing drawn on the frame and its result stays on the GPU); 0 = nothing
const UNDER_DECL = 'uniform vec4 aveUnder;\n';
const UNDER_USE = '\n  c += aveUnder * (1.0 - c.a);';
const MAIN = (fn: string) => `
${fn === 'transition' ? UNDER_DECL : ''}void main() {
  vec4 c = ${fn}(vUv);${fn === 'transition' ? UNDER_USE : ''}
  // the read-back pass writes straight (unpremultiplied) 8-bit RGBA for putImageData
  aveOut = aveFinal == 1 ? clamp(ave_unpremul(c), 0.0, 1.0) : c;
}
`;

export interface BuiltSource {
  text: string;
  /** lines before the author's first line (to map compiler line numbers back) */
  offset: number;
}

/** Full fragment source for a transition or an effect pass. `passNames`: earlier named passes. */
export function fragmentSource(kind: 'transition' | 'effect', glsl: string, passNames: string[] = []): BuiltSource {
  const head = COMMON + (kind === 'transition' ? TRANSITION_HEAD : EFFECT_HEAD + passNames.map((n) => `uniform sampler2D pass_${n};\n`).join(''));
  const offset = head.split('\n').length - 1;
  return { text: `${head}${glsl}\n${MAIN(kind)}`, offset };
}
