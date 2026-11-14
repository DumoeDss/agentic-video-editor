// Particles: embers, fireflies, snow, rain, dust, petals, bokeh, sparkles, stars, speed lines, focus
// lines (集中線) and light rays, drawn into the clip's box. Closed form: where every particle is follows from
// (clip time, its index, the seed) alone — no simulation, no state — so any frame renders the same, in any
// order, in the preview and the export.
import { z } from 'zod';
import type { ClipTypeDef, Ctx2D } from '../../core/plugin-types.ts';
import { animColor, animNum, colorSchema, obj, vec2, visualBase } from '../../core/schema-parts.ts';
import { evalAnim } from '../../core/anim.ts';
import { rand01 } from '../../core/random.ts';
import { parseColor } from '../../core/color.ts';

export const PARTICLE_KINDS = ['embers', 'fireflies', 'snow', 'rain', 'dust', 'petals', 'bokeh', 'sparkles', 'stars', 'speedLines', 'focusLines', 'rays'] as const;
type Kind = (typeof PARTICLE_KINDS)[number];

/** defaults per kind: count, color, second color, size (px), angle (deg) */
const DEF: Record<Kind, { count: number; color: string; color2?: string; size: number; angle?: number; drawRate?: number }> = {
  embers: { count: 70, color: '#ff9a3c', color2: '#ff5a24', size: 3.5 },
  fireflies: { count: 36, color: '#ddff7a', size: 3 },
  snow: { count: 160, color: '#ffffff', size: 3 },
  rain: { count: 240, color: '#c8dcff', size: 1, angle: 12 },
  dust: { count: 80, color: '#ffe6be', size: 1.5 },
  petals: { count: 28, color: '#ffc8d8', color2: '#ffe4ec', size: 1.6 },
  bokeh: { count: 22, color: '#ffd9a0', color2: '#9fd2ff', size: 1 },
  sparkles: { count: 30, color: '#ffffff', size: 1 },
  stars: { count: 260, color: '#ffffff', color2: '#cfe0ff', size: 1 },
  speedLines: { count: 60, color: '#ffffff', size: 2, angle: 180 },
  focusLines: { count: 90, color: '#000000', size: 1, drawRate: 12 },
  rays: { count: 14, color: '#fff2d0', size: 1 },
};

const r = (seed: number, i: number, k: number) => rand01('particles', seed, i, k);
const frac = (x: number) => x - Math.floor(x);
const TAU = Math.PI * 2;

function rgba(c: string, a: number): string {
  const p = parseColor(c) ?? [255, 255, 255, 1];
  return `rgba(${p[0]},${p[1]},${p[2]},${Math.max(0, Math.min(1, a * p[3])).toFixed(4)})`;
}
function mixColor(a: string, b: string, k: number): string {
  const p = parseColor(a) ?? [255, 255, 255, 1];
  const q = parseColor(b) ?? p;
  return `rgb(${Math.round(p[0] + (q[0] - p[0]) * k)},${Math.round(p[1] + (q[1] - p[1]) * k)},${Math.round(p[2] + (q[2] - p[2]) * k)})`;
}
/** a soft round glow: core color in the middle, `color` around, fading out */
function glow(ctx: Ctx2D, x: number, y: number, rad: number, core: string, color: string, a: number) {
  if (a <= 0.004 || rad <= 0.05) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
  g.addColorStop(0, rgba(core, a));
  g.addColorStop(0.25, rgba(color, a * 0.7));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
}

interface P {
  kind: Kind;
  count: number;
  seed: number;
  color: string;
  color2: string;
  size: number;
  speed: number;
  angle: number;
  wind: number;
  depth: number;
  center: [number, number];
  inner: number;
}

function draw(ctx: Ctx2D, p: P, t: number, W: number, H: number) {
  const { seed, count: n, size, speed: sp, depth } = p;
  const d = (i: number) => 1 - depth + depth * r(seed, i, 99); // per-particle depth 0..1 (near = 1)
  ctx.save();
  switch (p.kind) {
    case 'embers': {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const life = (3 + 4 * r(seed, i, 1)) / sp;
        const k = frac((t + r(seed, i, 2) * life) / life);
        const di = d(i);
        const x = r(seed, i, 3) * W + Math.sin(t * (0.6 + r(seed, i, 4)) * sp + i) * 30 * k * di + p.wind * k * life;
        const y = H * (1.02 - 0.25 * r(seed, i, 5)) - k * H * (0.55 + 0.6 * r(seed, i, 6)) * di;
        const a = Math.sin(k * Math.PI) * (0.55 + 0.45 * Math.sin(t * 13 + i * 3.1));
        const rad = size * (0.5 + r(seed, i, 7)) * (1 - 0.5 * k) * (0.5 + 0.5 * di) * 4;
        glow(ctx, x, y, rad, '#fff1d0', mixColor(p.color, p.color2, r(seed, i, 8)), a);
      }
      break;
    }
    case 'fireflies': {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const f1 = 0.15 + 0.2 * r(seed, i, 3), f2 = 0.11 + 0.17 * r(seed, i, 4);
        const x = r(seed, i, 1) * W + (Math.sin(t * f1 * sp + i) + 0.5 * Math.sin(t * f1 * 2.3 * sp + i * 1.7)) * 0.06 * W;
        const y = r(seed, i, 2) * H + (Math.sin(t * f2 * sp + i * 2.1) + 0.5 * Math.sin(t * f2 * 1.9 * sp + i)) * 0.05 * H;
        const blink = Math.pow(Math.max(0, Math.sin(t * (0.9 + r(seed, i, 5)) * sp + i * 2.3)), 3);
        const rad = size * (0.7 + 0.8 * r(seed, i, 6)) * 7 * (0.5 + 0.5 * d(i));
        glow(ctx, x, y, rad, '#f6ffe0', p.color, blink);
      }
      break;
    }
    case 'snow': {
      for (let i = 0; i < n; i++) {
        const di = d(i);
        const v = (0.06 + 0.12 * di) * sp;
        const y = frac(r(seed, i, 1) + (t * v * 1080) / (H + 40)) * (H + 40) - 20;
        const x0 = r(seed, i, 2) * W + Math.sin(t * (0.5 + r(seed, i, 3)) * sp + i) * 22 * di + p.wind * t * di;
        const x = ((x0 % W) + W) % W;
        const rad = size * (0.35 + 0.9 * di);
        ctx.fillStyle = rgba(p.color, 0.35 + 0.6 * di);
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'rain': {
      const a = (p.angle * Math.PI) / 180;
      const dx = Math.sin(a), dy = Math.cos(a);
      ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const di = d(i);
        const len = (24 + 56 * di) * Math.max(0.3, size);
        const span = H + len + Math.abs(dx / Math.max(0.2, dy)) * H;
        const s = frac(r(seed, i, 1) + (t * sp * (900 + 900 * di)) / span) * span - len;
        const x = r(seed, i, 2) * (W + H * Math.abs(dx)) - (dx > 0 ? H * dx : 0) + s * dx;
        const y = s * dy;
        ctx.strokeStyle = rgba(p.color, 0.18 + 0.4 * di);
        ctx.lineWidth = size * (0.6 + 0.9 * di);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + dx * len, y + dy * len);
        ctx.stroke();
      }
      break;
    }
    case 'dust': {
      for (let i = 0; i < n; i++) {
        const x = frac(r(seed, i, 1) + t * 0.004 * (1 + r(seed, i, 3)) * sp + p.wind * t * 0.0005) * W;
        const y = frac(r(seed, i, 2) + Math.sin(t * 0.3 * sp + i) * 0.01 - t * 0.003 * sp) * H;
        const rad = size * (0.6 + 1.6 * r(seed, i, 4));
        ctx.fillStyle = rgba(p.color, (0.25 + 0.6 * Math.abs(Math.sin(t * 0.7 * sp + i))) * (0.4 + 0.6 * d(i)));
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'petals': {
      for (let i = 0; i < n; i++) {
        const di = d(i);
        const life = (6 + 5 * r(seed, i, 1)) / sp;
        const k = frac((t + r(seed, i, 2) * life) / life);
        const x = r(seed, i, 3) * W + Math.sin(k * 7 + i) * 0.07 * W + p.wind * k * life;
        const y = -0.06 * H + k * 1.12 * H;
        const rot = Math.sin(k * 9 + i) * 1.2 + t * 0.6 * (r(seed, i, 4) - 0.5);
        const tumble = Math.cos(t * (1.4 + r(seed, i, 5)) * sp + i * 1.3);
        const w = 13 * size * (0.55 + 0.6 * di);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.scale(Math.max(0.12, Math.abs(tumble)), 1);
        ctx.fillStyle = mixColor(p.color, p.color2, r(seed, i, 6));
        ctx.globalAlpha = 0.55 + 0.45 * di;
        ctx.beginPath();
        // a petal: round body, a small notch at the tip
        ctx.moveTo(0, -w * 0.62);
        ctx.bezierCurveTo(w * 0.62, -w * 0.5, w * 0.5, w * 0.42, 0, w * 0.6);
        ctx.bezierCurveTo(-w * 0.5, w * 0.42, -w * 0.62, -w * 0.5, 0, -w * 0.62);
        ctx.fill();
        ctx.fillStyle = rgba('#ffffff', 0.25);
        ctx.beginPath();
        ctx.ellipse(-w * 0.12, -w * 0.1, w * 0.12, w * 0.32, 0.3, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'bokeh': {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const di = d(i);
        const x = r(seed, i, 1) * W + Math.sin(t * 0.07 * sp + i) * 0.05 * W + p.wind * t * di;
        const y = r(seed, i, 2) * H + Math.cos(t * 0.05 * sp + i * 1.3) * 0.04 * H;
        const rad = size * (18 + 70 * r(seed, i, 3)) * (0.6 + 0.6 * di);
        const a = (0.07 + 0.16 * r(seed, i, 4)) * (0.75 + 0.25 * Math.sin(t * (0.4 + r(seed, i, 5)) * sp + i));
        const col = mixColor(p.color, p.color2, r(seed, i, 6));
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        g.addColorStop(0, rgba(col, a * 0.75));
        g.addColorStop(0.82, rgba(col, a));
        g.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'sparkles': {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const per = (1.4 + 2.2 * r(seed, i, 1)) / sp;
        const u = (t + r(seed, i, 2) * per) / per;
        const cyc = Math.floor(u);
        const k = u - cyc;
        if (k > 0.32) continue;
        const a = Math.sin((k / 0.32) * Math.PI);
        const x = rand01('sparkle', seed, i, cyc, 1) * W, y = rand01('sparkle', seed, i, cyc, 2) * H;
        const len = size * (8 + 18 * rand01('sparkle', seed, i, cyc, 3)) * a;
        glow(ctx, x, y, len * 0.9, '#ffffff', p.color, a * 0.6);
        ctx.fillStyle = rgba(p.color, a);
        for (const rot of [0, Math.PI / 2]) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(rot + Math.PI / 4 * (rand01('sparkle', seed, i, cyc, 4) > 0.7 ? 1 : 0));
          ctx.beginPath();
          ctx.moveTo(-len, 0);
          ctx.lineTo(0, -len * 0.09);
          ctx.lineTo(len, 0);
          ctx.lineTo(0, len * 0.09);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
      break;
    }
    case 'stars': {
      for (let i = 0; i < n; i++) {
        const x = r(seed, i, 1) * W, y = r(seed, i, 2) * H;
        const big = Math.pow(r(seed, i, 3), 6);
        const rad = size * (0.45 + 2.2 * big);
        const tw = r(seed, i, 4) < 0.35 ? 0.55 + 0.45 * Math.sin(t * (1 + 2.5 * r(seed, i, 5)) * sp + i * 5) : 1;
        const col = mixColor(p.color, p.color2, r(seed, i, 6));
        ctx.fillStyle = rgba(col, (0.35 + 0.65 * r(seed, i, 7)) * tw);
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, TAU);
        ctx.fill();
        if (big > 0.35) glow(ctx, x, y, rad * 6, col, col, 0.25 * tw);
      }
      break;
    }
    case 'speedLines': {
      const a = (p.angle * Math.PI) / 180;
      const ux = Math.cos(a), uy = Math.sin(a);
      const diag = Math.hypot(W, H);
      ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const di = d(i);
        const len = diag * (0.08 + 0.3 * r(seed, i, 1));
        const span = diag + len;
        const s = frac(r(seed, i, 2) + (t * sp * (1.5 + 2 * di) * diag) / span) * span - len - diag / 2;
        const o = (r(seed, i, 3) - 0.5) * diag;
        const cx = W / 2 + ux * s - uy * o, cy = H / 2 + uy * s + ux * o;
        const g = ctx.createLinearGradient(cx, cy, cx + ux * len, cy + uy * len);
        g.addColorStop(0, rgba(p.color, 0));
        g.addColorStop(0.7, rgba(p.color, 0.25 + 0.55 * di));
        g.addColorStop(1, rgba(p.color, 0));
        ctx.strokeStyle = g;
        ctx.lineWidth = size * (0.5 + 1.5 * di);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + ux * len, cy + uy * len);
        ctx.stroke();
      }
      break;
    }
    case 'focusLines': {
      const cx = p.center[0] * W, cy = p.center[1] * H;
      const R = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) * 1.05;
      const step = Math.floor(t * 1e6) / 1e6; // already quantized by drawRate
      ctx.fillStyle = rgba(p.color, 1);
      for (let i = 0; i < n; i++) {
        const ang = ((i + rand01('focus', seed, i, step, 1)) / n) * TAU;
        const ri = R * p.inner * (0.82 + 0.4 * rand01('focus', seed, i, step, 2));
        const w = size * (3 + 9 * rand01('focus', seed, i, step, 3)) * (R / 1100);
        const ca = Math.cos(ang), sa = Math.sin(ang);
        ctx.globalAlpha = 0.55 + 0.45 * rand01('focus', seed, i, step, 4);
        ctx.beginPath();
        ctx.moveTo(cx + ca * R - sa * w, cy + sa * R + ca * w);
        ctx.lineTo(cx + ca * ri, cy + sa * ri);
        ctx.lineTo(cx + ca * R + sa * w, cy + sa * R - ca * w);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'rays': {
      ctx.globalCompositeOperation = 'lighter';
      const cx = p.center[0] * W, cy = p.center[1] * H;
      const R = Math.hypot(W, H) * 1.1;
      for (let i = 0; i < n; i++) {
        const ang = ((i + 0.6 * r(seed, i, 1)) / n) * TAU + t * 0.02 * sp + (p.angle * Math.PI) / 180;
        const wd = (0.015 + 0.05 * r(seed, i, 2)) * size;
        const a = (0.05 + 0.12 * r(seed, i, 3)) * (0.6 + 0.4 * Math.sin(t * (0.3 + 0.5 * r(seed, i, 4)) * sp + i));
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
        g.addColorStop(0, rgba(p.color, a));
        g.addColorStop(1, rgba(p.color, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, R, ang - wd, ang + wd);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
  }
  ctx.restore();
}

const particles: ClipTypeDef = {
  name: 'particles',
  description:
    'deterministic particles in the box (default: the canvas): `kind` embers | fireflies | snow | rain | dust | petals | bokeh | sparkles | stars | speedLines | focusLines (集中線) | rays; ' +
    '`count`, `seed`, `color` / `color2`, `particleSize`, `speed`, `angle` (rain, speed lines, rays), `wind` (px/s sideways), `depth` (0 flat … 1 near and far), `center` + `inner` (focus lines, rays), ' +
    '`drawRate` (drawings per second: 12 = on twos; focus lines default 12). Positions are a pure function of time (no simulation); left out of `ave layout`',
  track: 'visual',
  defaultSize: 'canvas',
  singleDraw: false,
  clipToBox: true,
  schema: obj({
    ...visualBase(),
    type: z.literal('particles'),
    kind: z.enum(PARTICLE_KINDS, { error: () => `"kind" must be one of ${PARTICLE_KINDS.join(', ')}` }),
    count: z.number().int().min(1).max(5000).optional().describe('number of particles (default per kind)'),
    seed: z.number().int().optional().describe('another arrangement'),
    color: animColor().optional(),
    color2: colorSchema.optional().describe('a second color: each particle is somewhere between the two'),
    particleSize: animNum('size of the particles (px for dots, a factor for the others)', 0).optional(),
    speed: animNum('speed factor (1 = natural)', 0).optional(),
    angle: animNum('direction in degrees (rain: from vertical; speed lines: of travel, 180 = to the left)').optional(),
    wind: animNum('sideways drift in px per second').optional(),
    depth: z.number().min(0).max(1).optional().describe('0 = all alike, 1 = near ones bigger, brighter and faster than far ones (default 0.6)'),
    center: vec2.optional().describe('focus lines / rays: the point they aim at, fractions of the box (default [0.5, 0.5])'),
    inner: z.number().min(0).max(1).optional().describe('focus lines: the empty middle as a share of the radius (default 0.35)'),
    drawRate: z.number().min(0).max(120).optional().describe('the particles move N times a second (12 = on twos, a drawn feel; 0 = every frame)'),
  }),
  normalize(props) {
    // particles are atmosphere, not content: ave layout leaves them out unless the project says otherwise
    return props.decorative === undefined ? { ...props, decorative: true } : props;
  },
  draw(ctx, clip, local, box) {
    const c = clip.props;
    const kind = c.kind as Kind;
    const def = DEF[kind];
    const rate = c.drawRate ?? def.drawRate ?? 0;
    const t = rate > 0 ? Math.floor(local * rate + 1e-6) / rate : local;
    const p: P = {
      kind,
      count: c.count ?? def.count,
      seed: c.seed ?? 1,
      color: c.color === undefined ? def.color : (evalAnim(c.color, local) as string),
      color2: c.color2 ?? def.color2 ?? (c.color === undefined ? def.color : (evalAnim(c.color, local) as string)),
      size: c.particleSize === undefined ? def.size : (evalAnim(c.particleSize, local) as number),
      speed: c.speed === undefined ? 1 : Math.max(0, evalAnim(c.speed, local) as number),
      angle: c.angle === undefined ? (def.angle ?? 0) : (evalAnim(c.angle, local) as number),
      wind: c.wind === undefined ? 0 : (evalAnim(c.wind, local) as number),
      depth: c.depth ?? 0.6,
      center: (c.center as [number, number] | undefined) ?? [0.5, 0.5],
      inner: c.inner ?? 0.35,
    };
    draw(ctx, p, t, box.w, box.h);
  },
};

export default particles;
