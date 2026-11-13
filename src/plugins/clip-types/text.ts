// Text clip: fonts (local files or system), wrapping, stroke, shadow, background plate,
// and entrance/exit animations from the text-animation registry.
import { z } from 'zod';
import type { ClipTypeDef, Ctx2D, DrawEnv, TextAnimationDef, UnitStyle } from '../../core/plugin-types.ts';
import { animColor, animNum, colorSchema, easeSchema, forwardIssues, obj, paintSchema, textAnimationSchema, visualBase } from '../../core/schema-parts.ts';
import { clamp01, evalAnim, getEasing } from '../../core/anim.ts';
import { reg } from '../../core/hub.ts';
import type { RClip } from '../../core/types.ts';
import { makePaint, roundRectPath } from '../../render/draw-utils.ts';
import { inkBounds, measureLayout, measureRichLayout, type TextLayout } from '../../render/text-layout.ts';

const { size: _size, ...base } = visualBase();

const padding = z.union([z.number().min(0), z.tuple([z.number().min(0), z.number().min(0)]), z.tuple([z.number().min(0), z.number().min(0), z.number().min(0), z.number().min(0)])], {
  error: () => 'padding must be a number, [vertical, horizontal] or [top, right, bottom, left]',
});

const fontFamilySchema = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);
const fontWeightSchema = z.union([z.number().int().min(1).max(1000), z.enum(['normal', 'bold'])]);

/** underline / strike-through, growing with `progress` (0..1, line after line) */
const decoration = obj({
  color: animColor().optional(),
  width: z.number().positive().optional(),
  /** distance from the baseline (px, + = down) */
  offset: z.number().optional(),
  progress: animNum('0..1', 0, 1).optional(),
});

/** One styled run of a rich text: unset fields inherit the clip's. */
export const runSchema = obj({
  text: z.string(),
  color: animColor().optional(),
  fontFamily: fontFamilySchema.optional(),
  fontSize: z.number().positive().optional(),
  fontWeight: fontWeightSchema.optional(),
  fontStyle: z.enum(['normal', 'italic']).optional(),
  notes: z.string().optional(),
});

/** `text`: a string, or an array of runs: ["plain ", {"text": "bold", "fontWeight": 800, "color": "#5eead4"}, …]. */
const textSchema = z
  .unknown()
  .transform((input, ctx) => {
    if (typeof input === 'string') return input;
    if (!Array.isArray(input) || input.length === 0) {
      ctx.addIssue({
        code: 'custom',
        input,
        message: `expected a string, or a non-empty array of runs like ["plain ", {"text": "accent", "color": "#5eead4"}], got ${Array.isArray(input) ? 'an empty array' : JSON.stringify(input)?.slice(0, 60)}`,
      });
      return z.NEVER;
    }
    const out: Array<string | Record<string, unknown>> = [];
    let ok = true;
    input.forEach((run, i) => {
      if (typeof run === 'string') {
        out.push(run);
        return;
      }
      const r = runSchema.safeParse(run, { reportInput: true });
      if (!r.success) {
        ok = false;
        forwardIssues(ctx, r.error.issues, [i]);
      } else out.push(r.data);
    });
    return ok ? out : z.NEVER;
  })
  .describe('string, or array of runs (string | {text, color?, fontFamily?, fontSize?, fontWeight?, fontStyle?, style?})');

/** Plain text of a `text` value (string or runs). */
export function plainText(text: unknown): string {
  if (typeof text === 'string') return text;
  if (Array.isArray(text)) return text.map((r) => (typeof r === 'string' ? r : String(r?.text ?? ''))).join('');
  return '';
}

// ---------------------------------------------------------------- layout cache
const cache = new Map<string, TextLayout>();
const LAYOUT_KEYS = ['text', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'maxWidth', 'align'];

export function clearTextLayoutCache(): void {
  cache.clear();
}

/** The text of a "counter" at clip time `local`: from → to over its duration, formatted. */
export function counterText(c: any, local: number): string {
  const dur = c.duration ?? 1;
  const u = clamp01((local - (c.delay ?? 0)) / Math.max(1e-6, dur));
  const v = c.from + (c.to - c.from) * getEasing(c.ease ?? 'easeOutCubic')(u);
  let str = v.toFixed(c.decimals ?? 0);
  if (c.separator) {
    const [i, d] = str.split('.');
    str = i.replace(/\B(?=(\d{3})+(?!\d))/g, c.separator) + (d !== undefined ? '.' + d : '');
  }
  return `${c.prefix ?? ''}${str}${c.suffix ?? ''}`;
}

/** clip-local time of the frame being drawn (for measure/ink, which get no time) */
export const localOf = (clip: RClip, env: DrawEnv) => (env.frame - clip.startFrame) / env.project.fps;

export function getLayout(clip: RClip, measure: Ctx2D, local = 0): TextLayout {
  const base = clip.props;
  const p = base.counter ? { ...base, text: counterText(base.counter, local) } : base;
  const key = JSON.stringify([LAYOUT_KEYS.map((k) => p[k]), p.background?.padding ?? null, !!p.background]);
  let l = cache.get(key);
  if (!l) {
    l = Array.isArray(p.text) ? measureRichLayout(measure, p, p.text) : measureLayout(measure, p);
    if (cache.size > 500) cache.clear();
    cache.set(key, l);
  }
  return l;
}

// ---------------------------------------------------------------- animation evaluation
interface Phase {
  def: TextAnimationDef;
  unit: 'block' | 'line' | 'word' | 'char';
  params: any;
  progress: number;
  phase: 'in' | 'out';
  ease: (t: number) => number;
}

/** Active in/out animation phases at local time (empty when the text is fully shown). */
function activePhases(clip: RClip, local: number, unitCount: (unit: string) => number): Phase[] {
  const out: Phase[] = [];
  for (const phase of ['in', 'out'] as const) {
    const a = phase === 'in' ? clip.props.animIn : clip.props.animOut;
    if (!a) continue;
    const def = reg().textAnimations.get(a.type);
    if (!def) continue;
    const unit = def.unitFrom?.(a) ?? def.unit;
    const dur = a.duration ?? def.durationFor?.(a, unitCount(unit)) ?? def.defaultDuration;
    let progress: number;
    if (phase === 'in') {
      if (local >= dur) continue;
      progress = clamp01(local / dur);
    } else {
      const startOut = clip.duration - dur;
      if (local <= startOut) continue;
      progress = clamp01((clip.duration - local) / dur);
    }
    out.push({ def, unit, params: a, progress, phase, ease: getEasing(a.ease ?? def.defaultEase) });
  }
  return out;
}

/**
 * Is the text entering or leaving at clip time `local` (its animIn / animOut running)? `end`: the
 * clip time the entrance is over (in), or the clip's end (out). Used by `ave layout`'s readability check.
 */
export function textAnimState(clip: RClip, local: number, env: DrawEnv): { phase: 'in' | 'out'; end: number } | null {
  const p = clip.props;
  if (!p.animIn && !p.animOut) return null;
  const l = getLayout(clip, env.measure, local);
  const ph = activePhases(clip, local, counts(l));
  const pin = ph.find((x) => x.phase === 'in');
  if (pin) {
    const a = p.animIn;
    const dur = a.duration ?? pin.def.durationFor?.(a, counts(l)(pin.unit)) ?? pin.def.defaultDuration;
    return { phase: 'in', end: dur };
  }
  return ph.length ? { phase: 'out', end: clip.duration } : null;
}

function combine(into: Required<Omit<UnitStyle, 'char'>> & { char?: string }, s: UnitStyle): void {
  if (s.opacity !== undefined) into.opacity *= s.opacity;
  if (s.dx) into.dx += s.dx;
  if (s.dy) into.dy += s.dy;
  if (s.scale !== undefined) into.scale *= s.scale;
  if (s.rotate) into.rotate += s.rotate;
  if (s.blur) into.blur = Math.max(into.blur, s.blur);
  if (s.visible === false) into.visible = false;
  if (s.char !== undefined) into.char = s.char;
}

type Style = Required<Omit<UnitStyle, 'char'>> & { char?: string };
const neutral = (): Style => ({ opacity: 1, dx: 0, dy: 0, scale: 1, rotate: 0, blur: 0, visible: true });

function counts(l: TextLayout) {
  return (unit: string) => (unit === 'char' ? l.glyphs.length : unit === 'word' ? l.wordCount : unit === 'line' ? l.lines.length : 1);
}

/** Block-level style (whole clip) from block-unit animations; applied by the renderer to the clip transform. */
export function textBlockStyle(clip: RClip, local: number, env: DrawEnv): UnitStyle | null {
  const l = getLayout(clip, env.measure, local);
  const phases = activePhases(clip, local, counts(l)).filter((p) => p.unit === 'block');
  if (!phases.length) return null;
  const st = neutral();
  for (const p of phases) {
    combine(st, p.def.apply({ progress: p.progress, ease: p.ease, index: 0, count: 1, params: p.params, phase: p.phase, fontSize: l.fontSize, time: local }));
  }
  return st;
}

// ---------------------------------------------------------------- clip type
const text: ClipTypeDef = {
  name: 'text',
  description: 'text with font, size, weight, color/gradient, stroke, shadow, background plate, wrapping and animIn/animOut',
  track: 'visual',
  defaultSize: 'measured',
  singleDraw: false,
  clipToBox: false,
  schema: obj({
    ...base,
    type: z.literal('text'),
    text: textSchema.optional(), // required unless "counter" (checked below)
    fontFamily: fontFamilySchema.optional(),
    fontSize: z.number().positive().optional(),
    fontWeight: fontWeightSchema.optional(),
    fontStyle: z.enum(['normal', 'italic']).optional(),
    color: paintSchema.optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    lineHeight: z.number().positive().optional(),
    letterSpacing: z.number().optional(),
    maxWidth: z.number().positive().optional(),
    stroke: obj({ color: animColor(), width: animNum('outline width in pixels', 0) }).optional(),
    shadow: obj({
      color: colorSchema.optional(),
      blur: z.number().min(0).optional(),
      offsetX: z.number().optional(),
      offsetY: z.number().optional(),
    }).optional(),
    background: obj({ color: paintSchema, padding: padding.optional(), radius: z.number().min(0).optional() }).optional(),
    animIn: textAnimationSchema.optional(),
    animOut: textAnimationSchema.optional(),
    /** a number that counts from `from` to `to` (replaces `text`) */
    counter: obj({
      from: z.number(),
      to: z.number(),
      decimals: z.number().int().min(0).max(8).optional(),
      prefix: z.string().optional(),
      suffix: z.string().optional(),
      /** thousands separator, e.g. "," */
      separator: z.string().optional(),
      duration: z.number().positive().optional(),
      delay: z.number().min(0).optional(),
      ease: easeSchema.optional(),
    }).optional(),
    /** a colour band behind the text that sweeps in with `progress` (0..1, line after line) */
    highlight: obj({
      color: animColor(),
      progress: animNum('0..1', 0, 1).optional(),
      padding: z.tuple([z.number(), z.number()]).optional(),
      radius: z.number().min(0).optional(),
    }).optional(),
    underline: decoration.optional(),
    strike: decoration.optional(),
  }).superRefine((v: any, ctx) => {
    if (v.text === undefined && !v.counter)
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'required field is missing (expected a string, or an array of runs like ["plain ", {"text": "accent", "color": "#5eead4"}]; or give "counter")' });
  }),
  normalize(props) {
    // text shadow = a dropShadow filter on the whole (isolated) text layer
    if (props.shadow) {
      const s = props.shadow;
      props.filters = [
        ...(props.filters ?? []),
        { type: 'dropShadow', color: s.color ?? 'rgba(0,0,0,0.6)', blur: s.blur ?? 8, offsetX: s.offsetX ?? 0, offsetY: s.offsetY ?? 4 },
      ];
    }
    return props;
  },
  measure(clip, env) {
    const l = getLayout(clip, env.measure, localOf(clip, env));
    return { w: Math.max(1, l.boxW), h: Math.max(1, l.boxH) };
  },
  ink(clip, env) {
    return inkBounds(env.measure, getLayout(clip, env.measure, localOf(clip, env)));
  },
  blockStyle: textBlockStyle,
  overflow(clip, local, box, env) {
    const p = clip.props;
    const l = getLayout(clip, env.measure, local);
    const sw = p.stroke ? (evalAnim(p.stroke.width, local) as number) : 0;
    const dist = Math.max(Math.abs(p.animIn?.distance ?? 0), Math.abs(p.animOut?.distance ?? 0), Math.abs(p.animIn?.from?.dx ?? 0), Math.abs(p.animIn?.from?.dy ?? 0));
    return l.fontSize * 0.6 + sw + dist + (p.highlight ? l.fontSize * 0.4 : 0);
  },
  draw(ctx, clip, local, box, env) {
    const p = clip.props;
    const l = getLayout(clip, env.measure, local);
    const phases = activePhases(clip, local, counts(l)).filter((ph) => ph.unit !== 'block');
    const [pt, , , pl] = l.padding;

    // background plate (fades with unit-level animations' overall progress)
    if (p.background) {
      let a = 1;
      for (const ph of phases) a *= clamp01(ph.progress);
      if (a > 0) {
        ctx.save();
        ctx.globalAlpha *= a;
        ctx.fillStyle = makePaint(ctx, p.background.color, local, box);
        roundRectPath(ctx, { x: 0, y: 0, w: box.w, h: box.h }, p.background.radius ?? 0);
        ctx.fill();
        ctx.restore();
      }
    }

    // per-glyph styles
    const styles = l.glyphs.map(() => neutral());
    for (const ph of phases) {
      const unit = ph.unit;
      const count = counts(l)(unit);
      for (const g of l.glyphs) {
        const index = unit === 'char' ? g.index : unit === 'word' ? g.word : g.line;
        combine(styles[g.index], ph.def.apply({ progress: ph.progress, ease: ph.ease, index, count, params: ph.params, phase: ph.phase, fontSize: l.fontSize, time: local }));
      }
    }
    const unitOf = phases.find((ph) => ph.unit !== 'char')?.unit ?? 'char';
    const center = (gi: number): [number, number] => {
      const g = l.glyphs[gi];
      if (unitOf === 'word') return l.wordCenter.get(`${g.line}:${g.word}`) ?? [g.x + g.w / 2, g.baseline];
      if (unitOf === 'line') {
        const li = l.lines[g.line];
        return [li.x + li.width / 2, li.top + (li.height ?? l.lineHeightPx) / 2];
      }
      const li = l.lines[g.line];
      return [g.x + g.w / 2, li.top + (li.height ?? l.lineHeightPx) / 2];
    };

    ctx.font = l.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.letterSpacing = '0px';
    ctx.fontKerning = 'normal';
    const fill = makePaint(ctx, p.color ?? '#ffffff', local, { w: l.width, h: l.height });
    if (p.highlight) {
      const h = p.highlight;
      const [pv, ph] = h.padding ?? [l.fontSize * 0.08, l.fontSize * 0.18];
      ctx.save();
      ctx.fillStyle = evalAnim(h.color, local) as string;
      sweep(l, h.progress === undefined ? 1 : (evalAnim(h.progress, local) as number), (li, x0, w) => {
        roundRectPath(ctx, { x: pl + x0 - ph, y: pt + li.top + ((li.height ?? l.lineHeightPx) - l.fontSize * 1.1) / 2 - pv, w: w + 2 * ph, h: l.fontSize * 1.1 + 2 * pv }, h.radius ?? l.fontSize * 0.12);
        ctx.fill();
      });
      ctx.restore();
    }
    const decorate = (d: any, dy: number) => {
      const plain = typeof p.color === 'string' || (p.color && 'kf' in p.color) ? (evalAnim(p.color, local) as string) : '#ffffff';
      ctx.save();
      ctx.strokeStyle = d.color === undefined ? plain : (evalAnim(d.color, local) as string);
      ctx.lineWidth = d.width ?? Math.max(1, l.fontSize * 0.07);
      ctx.lineCap = 'butt';
      sweep(l, d.progress === undefined ? 1 : (evalAnim(d.progress, local) as number), (li, x0, w) => {
        ctx.beginPath();
        ctx.moveTo(pl + x0, pt + li.baseline + dy);
        ctx.lineTo(pl + x0 + w, pt + li.baseline + dy);
        ctx.stroke();
      });
      ctx.restore();
    };
    if (p.underline) decorate(p.underline, p.underline.offset ?? l.fontSize * 0.14);
    const strokeW = p.stroke ? (evalAnim(p.stroke.width, local) as number) : 0;
    const baseAlpha = ctx.globalAlpha;
    const passes: Array<'stroke' | 'fill'> = strokeW > 0 ? ['stroke', 'fill'] : ['fill'];
    for (const pass of passes) {
      if (pass === 'stroke') {
        ctx.strokeStyle = evalAnim(p.stroke.color, local) as string;
        ctx.lineWidth = strokeW * 2;
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
      } else ctx.fillStyle = fill;
      for (const g of l.glyphs) {
        if (!/\S/.test(g.ch)) continue;
        const st = styles[g.index];
        if (!st.visible || st.opacity <= 0) continue;
        ctx.save();
        if (l.runs) {
          // rich text: each run has its own font and (optionally) color
          const rs = l.runs[g.run!];
          ctx.font = rs.font;
          if (pass === 'fill' && rs.color !== undefined) ctx.fillStyle = evalAnim(rs.color as any, local) as string;
        }
        ctx.globalAlpha = baseAlpha * Math.min(1, st.opacity);
        ctx.translate(pl + st.dx, pt + st.dy);
        if (st.scale !== 1 || st.rotate) {
          const [cx, cy] = center(g.index);
          ctx.translate(cx, cy);
          ctx.rotate((st.rotate * Math.PI) / 180);
          ctx.scale(st.scale, st.scale);
          ctx.translate(-cx, -cy);
        }
        if (st.blur > 0) ctx.filter = `blur(${st.blur * env.scale}px)`;
        const ch = st.char ?? g.ch;
        if (pass === 'stroke') ctx.strokeText(ch, g.x, g.baseline);
        else ctx.fillText(ch, g.x, g.baseline);
        ctx.restore();
      }
    }
    if (p.strike) decorate(p.strike, p.strike.offset ?? -l.fontSize * 0.28);
  },
};

/** Call `fn` for the covered part of each line: `progress` 0..1 covers the lines one after another. */
function sweep(l: TextLayout, progress: number, fn: (li: TextLayout['lines'][number], x: number, w: number) => void): void {
  const total = l.lines.reduce((s, li) => s + li.width, 0);
  let left = clamp01(progress) * total;
  for (const li of l.lines) {
    if (left <= 0) break;
    const w = Math.min(li.width, left);
    if (w > 0.5) fn(li, li.x, w);
    left -= li.width;
  }
}

export default text;
