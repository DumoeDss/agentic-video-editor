// Shatter: A breaks into triangular shards (a jittered grid) that fly apart from an impact point, spin
// and fall, revealing B; the shard edges catch the light. B may be transparent: an object on its own
// layer breaks apart and leaves nothing behind.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'shatter',
  description:
    'A breaks like glass into triangular shards that burst from `center`, spin and fall away, revealing B (shards near the impact go first); the edges glint. With a transparent B (an empty clip on an overlay track) an object shatters and is gone',
  category: 'distort',
  ease: 'linear',
  params: {
    center: P.vec2('the impact point (fractions of the frame)', [0.5, 0.5]),
    pieces: P.int('shards across the frame (rows follow the frame shape)', 9, 3, 24),
    spread: P.num('how long the break takes to travel out from the impact (0 = everything at once)', 0.55, 0, 0.95),
    burst: P.num('how far shards fly away from the impact', 0.6, 0, 3),
    fall: P.num('gravity on the shards', 1, 0, 4),
    spin: P.num('how much shards turn', 1, 0, 6),
    edge: P.num('brightness of the shard edges', 0.6, 0, 2),
    edgeColor: P.color('color of the shard edges', '#fff3d6'),
  },
  glsl: `${PX}
uniform vec2 center;
uniform int pieces;
uniform float spread;
uniform float burst;
uniform float fall;
uniform float spin;
uniform float edge;
uniform vec4 edgeColor;
float h1(vec2 p, float k) { return ave_hash(vec3(p, k)); }
// grid vertex (i, j) in canvas pixels; inner vertices are jittered
vec2 vert(float i, float j, vec2 cells) {
  vec2 jit = vec2(0.0);
  if (i > 0.0 && i < cells.x && j > 0.0 && j < cells.y) jit = (vec2(h1(vec2(i, j), 11.0), h1(vec2(i, j), 12.0)) - 0.5) * 0.7;
  return (vec2(i, j) + jit) / cells * resolution;
}
float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv);
  float cols = float(pieces);
  vec2 cells = vec2(cols, max(2.0, floor(cols / ratio + 0.5)));
  vec2 imp = vec2(center.x, 1.0 - center.y) * resolution;   // center arrives as uv (y up): back to px
  float diag = length(resolution);
  vec4 bestCol = vec4(0.0);
  float bestE = -1.0;
  float glint = 0.0;
  for (int j = 0; j < 24; j++) {
    if (float(j) >= cells.y) break;
    for (int i = 0; i < 24; i++) {
      if (float(i) >= cells.x) break;
      vec2 v00 = vert(float(i), float(j), cells), v10 = vert(float(i) + 1.0, float(j), cells);
      vec2 v01 = vert(float(i), float(j) + 1.0, cells), v11 = vert(float(i) + 1.0, float(j) + 1.0, cells);
      bool flipDiag = h1(vec2(i, j), 13.0) > 0.5;
      for (int t = 0; t < 2; t++) {
        vec2 a, b, c;
        if (!flipDiag) { if (t == 0) { a = v00; b = v10; c = v11; } else { a = v00; b = v11; c = v01; } }
        else { if (t == 0) { a = v00; b = v10; c = v01; } else { a = v10; b = v11; c = v01; } }
        vec2 cen = (a + b + c) / 3.0;
        float id = float(j * 48 + i * 2 + t);
        float d = length(cen - imp) / diag;
        float start = clamp(d * 1.6, 0.0, 1.0) * spread + h1(vec2(id, 1.0), 14.0) * 0.05;
        float e = clamp((progress - start) / max(1.0 - spread, 0.05), 0.0, 1.0);
        // the shard's motion: out from the impact, down with gravity, a turn, slightly towards the camera
        vec2 away = normalize(cen - imp + vec2(1e-3, 0.0));
        vec2 off = away * burst * 0.35 * diag * e * (0.6 + 0.8 * h1(vec2(id, 2.0), 15.0))
                 + vec2(0.0, fall * 0.9 * resolution.y * e * e)
                 + (vec2(h1(vec2(id, 3.0), 16.0), h1(vec2(id, 4.0), 17.0)) - 0.5) * 0.08 * diag * e;
        float ang = spin * (h1(vec2(id, 5.0), 18.0) - 0.5) * 3.0 * e;
        float sc = 1.0 + 0.15 * e;
        // inverse: where in A this output pixel comes from, if it is on this shard
        vec2 r = q - cen - off;
        float cs = cos(-ang), sn = sin(-ang);
        vec2 src = cen + vec2(cs * r.x - sn * r.y, sn * r.x + cs * r.y) / sc;
        float w0 = cross2(b - a, src - a), w1 = cross2(c - b, src - b), w2 = cross2(a - c, src - c);
        bool inside = (w0 >= 0.0 && w1 >= 0.0 && w2 >= 0.0) || (w0 <= 0.0 && w1 <= 0.0 && w2 <= 0.0);
        if (inside && e > bestE) {
          bestE = e;
          bestCol = getFromColor(toUv(src));
          // distance to the nearest edge (px) for the glint
          float de = min(min(abs(w0) / length(b - a), abs(w1) / length(c - b)), abs(w2) / length(a - c));
          glint = e > 0.0 ? (1.0 - smoothstep(0.0, 2.5 * pxScale, de)) * (1.0 - e) * smoothstep(0.0, 0.08, e) : 0.0;
        }
      }
    }
  }
  vec4 to = getToColor(uv);
  if (bestE < 0.0) return to;
  float fade = 1.0 - smoothstep(0.65, 1.0, bestE);
  vec4 shard = bestCol * fade;
  shard.rgb += edgeColor.rgb * edge * glint * shard.a;
  return shard + to * (1.0 - shard.a);
}`,
});
