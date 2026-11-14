// Reusable zod building blocks for the project schema and for plugins.
// Everything that depends on the registries is resolved lazily via reg().
import { z } from 'zod';
import { reg } from './hub.ts';
import { COLOR_FORMATS_HINT, isColor } from './color.ts';
import { isEasingName } from './anim.ts';
import { didYouMean, preview, typeLabel } from './strings.ts';
import type { Registry, EntryBase } from './registry.ts';
import { COLOR_SPACE_IDS } from './grade/spaces.ts';

// ------------------------------------------------------------------ messages
// One global error map so every message says what was expected and what was found.
function describeGot(input: unknown): string {
  if (input === undefined) return 'nothing (field missing)';
  return `${typeLabel(input)} ${preview(input)}`;
}

z.config({
  customError: (iss: any) => {
    const input = iss.input;
    switch (iss.code) {
      case 'invalid_type':
        if (input === undefined) return `required field is missing (expected ${iss.expected})`;
        return `expected ${iss.expected}, got ${describeGot(input)}`;
      case 'too_small': {
        const op = iss.inclusive ? '>=' : '>';
        if (iss.origin === 'array') return `needs at least ${iss.minimum} item(s), got ${Array.isArray(input) ? input.length : '?'}`;
        if (iss.origin === 'string') return `must not be empty`;
        return `must be ${op} ${iss.minimum}, got ${preview(input)}`;
      }
      case 'too_big': {
        const op = iss.inclusive ? '<=' : '<';
        if (iss.origin === 'array') return `allows at most ${iss.maximum} item(s), got ${Array.isArray(input) ? input.length : '?'}`;
        return `must be ${op} ${iss.maximum}, got ${preview(input)}`;
      }
      case 'invalid_value': {
        const vals: unknown[] = iss.values ?? [];
        const list = vals.map((v) => JSON.stringify(v)).join(', ');
        const dym = typeof input === 'string' ? didYouMean(input, vals.filter((v): v is string => typeof v === 'string')) : '';
        return vals.length === 1 ? `must be ${list}, got ${preview(input)}` : `expected one of ${list}, got ${preview(input)}${dym}`;
      }
      case 'not_multiple_of':
        return `must be a multiple of ${iss.divisor}, got ${preview(input)}`;
      case 'invalid_format':
        return `invalid format (${iss.format}), got ${preview(input)}`;
      default:
        return undefined;
    }
  },
});

// ------------------------------------------------------------------ helpers
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Forward issues from a nested safeParse into the current context. */
export function forwardIssues(ctx: any, issues: readonly any[], base: PropertyKey[] = []): void {
  for (const iss of issues) {
    ctx.addIssue({
      ...iss,
      code: 'custom',
      params: iss.params ?? { origCode: iss.code, keys: iss.keys },
      path: [...base, ...iss.path],
    });
  }
}

/**
 * Strict object: unknown keys are errors, with a "did you mean" suggestion.
 * (Message lines are "key\tmessage"; src/core/errors.ts splits them per key.)
 */
export function obj<S extends z.ZodRawShape>(shape: S) {
  const keys = Object.keys(shape);
  return z.strictObject(shape, {
    error: (iss: any) => {
      if (iss.code === 'unrecognized_keys') {
        return (iss.keys as string[])
          .map((k) => `${k}\tunknown field "${k}"${didYouMean(k, keys)}; allowed fields: ${keys.join(', ')}`)
          .join('\n');
      }
      if (iss.code === 'invalid_type' && iss.input !== undefined) return `expected an object, got ${describeGot(iss.input)}`;
      return undefined;
    },
  });
}

export const num = () => z.number();

export const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export const colorSchema = z
  .string()
  .superRefine((s, ctx) => {
    if (!isColor(s)) ctx.addIssue({ code: 'custom', message: `invalid color ${preview(s)}; expected a ${COLOR_FORMATS_HINT}`, input: s });
  })
  .describe('CSS color');

export const easeSchema = z.string().superRefine((s, ctx) => {
  if (!isEasingName(s)) {
    const names = reg().easings.names();
    ctx.addIssue({
      code: 'custom',
      input: s,
      message: `unknown easing "${s}"${didYouMean(s, names)}; use one of: ${names.join(', ')}, or "cubic-bezier(x1,y1,x2,y2)"`,
    });
  }
});

/** Keyframe time: clip-local seconds, or "end" / "end-0.5" (relative to the clip end). */
export const keyTimeSchema = z.union([z.number(), z.string().regex(/^end(\s*-\s*\d*\.?\d+)?$/)], {
  error: (iss: any) => `keyframe "t" must be seconds (number) or "end" / "end-0.5", got ${preview(iss.input)}`,
});

function looksLikeKeyframes(input: unknown): boolean {
  return Array.isArray(input) && input.length > 0 && input.every((x) => isPlainObject(x));
}

/**
 * Animatable value: either a static value, or an array of keyframes
 *   [{ "t": 0, "v": 0 }, { "t": 1.5, "v": 1, "ease": "easeOut" }]
 * or a beat pulse { "pulse": { "on": "beats", "base": 1, "peak": 1.05, "decay": 0.3 } } (keyframes made at resolve)
 * Output: the static value, or { kf: Key[] } (t may still be "end-x" until resolve()).
 */
export function anim<T extends z.ZodType>(value: T, what: string) {
  const key = obj({ t: keyTimeSchema, v: value, ease: easeSchema.optional() });
  const keys = z.array(key).min(1);
  const pulse = obj({
    on: z.union([z.enum(['beats', 'downbeats', 'bars', 'halfbeats']), z.array(z.union([z.number(), z.string().min(1)])).min(1)], {
      error: () => `"on" must be "beats", "downbeats", "bars", "halfbeats" or a list of times ([12.5, "@drop", "16b"])`,
    }),
    from: z.union([z.number().min(0), z.string().min(1)]).optional(),
    to: z.union([z.number().min(0), z.string().min(1)]).optional(),
    every: z.number().int().min(1).optional(),
    shift: z.number().optional(),
    base: value,
    peak: value,
    attack: z.number().min(0).max(10).optional(),
    decay: z.number().positive().max(60).optional(),
    ease: easeSchema.optional(),
    notes: z.string().optional(),
  });
  return z.unknown().transform((input, ctx) => {
    if (isPlainObject(input) && 'pulse' in (input as object) && Object.keys(input as object).length === 1) {
      // a beat pulse: keyframes made from the beat grid when the project is resolved (src/core/pulse.ts)
      const r = pulse.safeParse((input as any).pulse, { reportInput: true });
      if (!r.success) {
        forwardIssues(ctx, r.error.issues, ['pulse']);
        return z.NEVER;
      }
      return { kf: [], pulse: r.data };
    }
    if (looksLikeKeyframes(input)) {
      const r = keys.safeParse(input, { reportInput: true });
      if (!r.success) {
        forwardIssues(ctx, r.error.issues);
        return z.NEVER;
      }
      return { kf: r.data };
    }
    const r = value.safeParse(input, { reportInput: true });
    if (!r.success) {
      const top = r.error.issues.find((i) => i.path.length === 0 && (i.code === 'invalid_type' || i.code === 'invalid_union'));
      if (top) {
        ctx.addIssue({
          code: 'custom',
          input,
          message:
            input === undefined
              ? `required field is missing (expected ${what})`
              : `expected ${what} or a keyframe array like [{"t":0,"v":…},{"t":1,"v":…,"ease":"easeOut"}], got ${describeGot(input)}`,
        });
      } else forwardIssues(ctx, r.error.issues);
      return z.NEVER;
    }
    return r.data;
  }).describe(`${what} (animatable)`);
}

export const vec2 = z.tuple([z.number(), z.number()], {
  error: (iss: any) => `expected [x, y] (two numbers), got ${describeGot(iss.input)}`,
});

export const animNum = (what = 'a number', min?: number, max?: number) => {
  let s = z.number();
  if (min !== undefined) s = s.min(min);
  if (max !== undefined) s = s.max(max);
  return anim(s, what);
};

export const animColor = (what = 'a color') => anim(colorSchema, what);

// ------------------------------------------------------------------ paint (color or gradient)
const stop = obj({ offset: z.number().min(0).max(1), color: animColor() });

export const linearGradient = obj({
  type: z.literal('linear'),
  /** CSS semantics: 0 = to top, 90 = to right, 180 = to bottom (default) */
  angle: animNum('an angle in degrees').optional(),
  stops: z.array(stop).min(2),
});

export const radialGradient = obj({
  type: z.literal('radial'),
  /** center as fractions of the box, default [0.5, 0.5] */
  center: anim(vec2, '[x, y] as fractions of the box').optional(),
  /** radius as a fraction of the distance from center to the farthest corner, default 1 */
  radius: animNum('a positive number', 0).optional(),
  stops: z.array(stop).min(2),
});

export const gradientSchema = z.discriminatedUnion('type', [linearGradient, radialGradient], {
  error: (iss: any) =>
    iss.code === 'invalid_union'
      ? `gradient "type" must be "linear" or "radial", got ${preview(iss.input?.type)}`
      : undefined,
});

/** A paint is an (animatable) color or a gradient object. */
export const paintSchema = z.unknown().transform((input, ctx) => {
  const schema = isPlainObject(input) && 'type' in input ? gradientSchema : animColor('a color or a gradient {"type":"linear",…}');
  const r = schema.safeParse(input, { reportInput: true });
  if (!r.success) {
    forwardIssues(ctx, r.error.issues);
    return z.NEVER;
  }
  return r.data;
});

// ------------------------------------------------------------------ registry-dispatched unions
/**
 * Validate an object whose `type` selects a registry entry, with a precise error for
 * unknown types (lists registered names + did-you-mean) and per-entry param validation.
 */
export function registryUnion<E extends EntryBase>(
  what: string,
  getRegistry: () => Registry<E>,
  build: (entry: E) => z.ZodType,
  filter?: (entry: E) => string | null,
) {
  const cache = new Map<string, z.ZodType>();
  return z.unknown().transform((input, ctx) => {
    if (!isPlainObject(input)) {
      ctx.addIssue({ code: 'custom', input, message: `expected a ${what} object like {"type": "…", …}, got ${describeGot(input)}` });
      return z.NEVER;
    }
    const r = getRegistry();
    const t = input.type;
    const names = r.list().filter((e) => !filter || filter(e) === null).map((e) => e.name);
    if (typeof t !== 'string' || !r.has(t)) {
      ctx.addIssue({
        code: 'custom',
        path: ['type'],
        input: t,
        message:
          t === undefined
            ? `required field is missing: ${what} "type"; registered: ${names.join(', ')}`
            : `unknown ${what} type ${preview(t)}${typeof t === 'string' ? didYouMean(t, names) : ''}; registered: ${names.join(', ')}`,
      });
      return z.NEVER;
    }
    const entry = r.get(t)!;
    const rejected = filter?.(entry);
    if (rejected) {
      ctx.addIssue({ code: 'custom', path: ['type'], input: t, message: rejected });
      return z.NEVER;
    }
    let schema = cache.get(t);
    if (!schema) {
      schema = build(entry);
      cache.set(t, schema);
    }
    const res = schema.safeParse(input, { reportInput: true });
    if (!res.success) {
      forwardIssues(ctx, res.error.issues);
      return z.NEVER;
    }
    return res.data;
  });
}

export const transitionSchema = registryUnion(
  'transition',
  () => reg().transitions,
  (e) =>
    obj({
      type: z.literal(e.name),
      duration: z.number().positive(),
      ease: easeSchema.optional(),
      align: z.enum(['center', 'start', 'end']).optional(),
      ...e.params,
    }),
);

export const effectSchema = registryUnion(
  'filter/effect',
  () => reg().effects,
  // enabled: false keeps an effect in the file but switches it off (the editor's on/off switch)
  (e) => obj({ type: z.literal(e.name), enabled: z.boolean().optional(), ...e.params }),
);

/** "grade": the ordered color-grading layers of a clip, group or adjustment layer (docs/color.md) */
export const gradeSchema = z.array(registryUnion('grade layer', () => reg().gradeLayers, (e) => e.schema()));

/** "colorSpace" of a media clip: an id, or { space, range: legal|full, toneMap: soft|none } (docs/color.md) */
const spaceId = z.string().superRefine((s, ctx) => {
  if (!(COLOR_SPACE_IDS as string[]).includes(s))
    ctx.addIssue({ code: 'custom', input: s, message: `unknown color space ${preview(s)}${didYouMean(s, COLOR_SPACE_IDS)}; known: ${COLOR_SPACE_IDS.join(', ')}` });
});
export const colorSpaceSchema = z.union([spaceId, obj({ space: spaceId, range: z.enum(['legal', 'full']).optional(), toneMap: z.enum(['soft', 'none']).optional() })], {
  error: (iss: any) => (iss.code === 'invalid_union' ? `"colorSpace" must be a color space id or {"space": …, "range": "legal"|"full", "toneMap": "soft"|"none"}, got ${describeGot(iss.input)}` : undefined),
});

export const textAnimationSchema = registryUnion(
  'text animation',
  () => reg().textAnimations,
  (e) =>
    obj({
      type: z.literal(e.name),
      duration: z.number().positive().optional(),
      ease: easeSchema.optional(),
      ...e.params,
    }),
);

// ------------------------------------------------------------------ common clip fields
const sizeDim = z.union([z.number().positive(), z.literal('auto')], {
  error: (iss: any) => `size entries must be positive numbers or "auto", got ${preview(iss.input)}`,
});

/** "end" / "end-0.5": a time relative to the end of the enclosing group. */
export const REL_END_RE = /^end(?:\s*-\s*(\d*\.?\d+))?$/;

/**
 * Time expression: terms joined by + / -, e.g. "8b", "2bar+1b", "@drop-2b", "@title.end+0.3", "45f"; a
 * position may end in "~b" / "~bar" / "~8" / "~16" (snapped to the nearest grid point).
 * Checked term by term in resolve (src/core/timeexpr.ts).
 */
const TERM = String.raw`(@[A-Za-z_][\w-]*(\.(start|end))?|\d*\.?\d+(s|f|b|bar|bars)?)`;
export const TIME_EXPR_RE = new RegExp(String.raw`^\s*[-+]?\s*${TERM}(\s*[-+]\s*${TERM})*\s*(~(b|bar|8|16))?\s*$`);
const timeExpr = z.string().regex(TIME_EXPR_RE);

const endSchema = z.union([z.number().positive(), z.string().regex(REL_END_RE), timeExpr], {
  error: (iss: any) =>
    typeof iss.input === 'number'
      ? `must be > 0, got ${preview(iss.input)}`
      : `"end" must be seconds (number), "end" / "end-0.5" (relative to the end of the enclosing group), or a time like "8b", "2bar+1b", "@marker", "@clip.end+0.5", "14.9~b" (snapped to the nearest beat), got ${describeGot(iss.input)}`,
});

const durationSchema = z.union([z.number().positive(), timeExpr], {
  error: (iss: any) =>
    typeof iss.input === 'number' ? `must be > 0, got ${preview(iss.input)}` : `"duration" must be seconds (number) or a length like "4b", "2bar", "45f", got ${describeGot(iss.input)}`,
});

const startSchema = z.union([z.number().min(0), z.string().regex(REL_END_RE), timeExpr], {
  error: (iss: any) =>
    typeof iss.input === 'number'
      ? `must be >= 0, got ${preview(iss.input)}`
      : `"start" must be seconds >= 0, "end-0.5" (inside a group: that long before the group ends), or a time like "8b", "2bar+1b", "@marker", "@clip.end+0.5", "14.9~b" (snapped to the nearest beat), got ${describeGot(iss.input)}`,
});

/**
 * Fields shared by every clip (visual and audio).
 * `start` is required at track level (checked in resolve); inside a group it defaults to 0 and in a
 * sequence to the end of the previous clip.
 */
export function clipBase() {
  return {
    id: z.string().min(1).optional(),
    label: z.string().optional(),
    notes: z.string().optional(),
    start: startSchema.optional(),
    duration: durationSchema.optional(),
    end: endSchema.optional(),
  };
}

// ------------------------------------------------------------------ masks, motion blur
const maskCommon = {
  /** keep what is OUTSIDE the mask instead */
  invert: z.boolean().optional(),
  /** soft edge in pixels */
  feather: animNum('feather radius in pixels', 0).optional(),
};

const rect4 = z.tuple([z.number(), z.number(), z.number(), z.number()], {
  error: (iss: any) => `expected [x, y, width, height], got ${describeGot(iss.input)}`,
});

export const maskSchema = z.discriminatedUnion(
  'type',
  [
    obj({ type: z.literal('rect'), rect: anim(rect4, '[x, y, width, height]'), radius: animNum('corner radius', 0).optional(), ...maskCommon }),
    obj({ type: z.literal('ellipse'), center: anim(vec2, '[x, y]'), radius: anim(z.union([z.number().min(0), vec2]), 'a radius or [rx, ry]'), ...maskCommon }),
    obj({
      type: z.literal('path'),
      d: z.string().min(1).optional(),
      points: z.array(vec2).min(2).optional(),
      smooth: z.boolean().optional(),
      ...maskCommon,
    }),
    /** another clip (any type, defined inline) whose alpha is the mask; its times are relative to this clip */
    obj({ type: z.literal('clip'), clip: z.unknown(), ...maskCommon }),
  ],
  {
    error: (iss: any) =>
      iss.code === 'invalid_union' ? `mask "type" must be "rect", "ellipse", "path" or "clip", got ${preview(iss.input?.type)}` : undefined,
  },
);

// ------------------------------------------------------------------ mixing (audio tracks and clips)
const freq = z.number().min(10).max(24000);
const bandCommon = { q: z.number().min(0.1).max(24).optional(), bypass: z.boolean().optional(), notes: z.string().optional() };
/** EQ: a list of bands applied in order (src/core/dsp.ts) */
export const eqSchema = z.array(
  z.discriminatedUnion(
    'type',
    [
      obj({ type: z.literal('highpass'), freq, ...bandCommon }),
      obj({ type: z.literal('lowpass'), freq, ...bandCommon }),
      obj({ type: z.literal('lowshelf'), freq, gain: z.number().min(-36).max(36), ...bandCommon }),
      obj({ type: z.literal('highshelf'), freq, gain: z.number().min(-36).max(36), ...bandCommon }),
      obj({ type: z.literal('peak'), freq, gain: z.number().min(-36).max(36), ...bandCommon }),
    ],
    { error: (iss: any) => `EQ band "type" must be highpass, lowpass, lowshelf, highshelf or peak, got ${describeGot(iss.input?.type)}` },
  ),
);
export const compressorSchema = obj({
  threshold: z.number().min(-80).max(0).optional(),
  ratio: z.number().min(1).max(50).optional(),
  attack: z.number().min(0.05).max(500).optional(),
  release: z.number().min(5).max(5000).optional(),
  knee: z.number().min(0).max(30).optional(),
  makeup: z.number().min(-24).max(36).optional(),
  bypass: z.boolean().optional(),
  notes: z.string().optional(),
});
export const duckSchema = obj({
  under: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  amount: z.number().min(-60).max(0).optional(),
  threshold: z.number().min(-90).max(0).optional(),
  attack: z.number().min(0.001).max(5).optional(),
  release: z.number().min(0.01).max(10).optional(),
  bypass: z.boolean().optional(),
  notes: z.string().optional(),
});
/** stereo balance -1 (left) … 0 … 1 (right) */
export const panSchema = () => animNum('a balance -1 (left) … 1 (right)', -1, 1);

/** true, or { samples (default 8), shutter (fraction of a frame, default 0.5) } */
export const motionBlurSchema = z.union([z.boolean(), obj({ samples: z.number().int().min(2).max(64).optional(), shutter: z.number().positive().max(2).optional() })], {
  error: (iss: any) => `"motionBlur" must be true/false or { "samples": 8, "shutter": 0.5 }, got ${describeGot(iss.input)}`,
});

/** Fields shared by every visual clip. Plugins may omit some (e.g. text has no size/fit/crop). */
export function visualBase() {
  return {
    ...clipBase(),
    position: anim(vec2, '[x, y] in canvas pixels').optional(),
    anchor: anim(vec2, '[ax, ay] as fractions of the clip box').optional(),
    size: z.tuple([sizeDim, sizeDim], { error: (iss: any) => `expected [width, height] (numbers or "auto"), got ${describeGot(iss.input)}` }).optional(),
    scale: anim(z.union([z.number(), vec2]), 'a number or [sx, sy]').optional(),
    rotation: animNum('degrees').optional(),
    /** 3D tilt around the anchor (degrees): > 0 tips the top edge away; past 90 the back (mirrored) shows */
    rotateX: animNum('degrees').optional(),
    /** 3D turn around the anchor (degrees): > 0 turns the right edge away; past 90 the back (mirrored) shows */
    rotateY: animNum('degrees').optional(),
    /** camera distance for rotateX/rotateY, in canvas pixels (default 1000; smaller = stronger perspective) */
    perspective: animNum('camera distance in pixels', 50).optional(),
    opacity: animNum('a number 0..1', 0, 1).optional(),
    flipX: z.boolean().optional(),
    flipY: z.boolean().optional(),
    radius: animNum('corner radius in pixels', 0).optional(),
    fadeIn: z.number().min(0).optional(),
    fadeOut: z.number().min(0).optional(),
    blend: z.enum(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add', 'difference', 'soft-light', 'hard-light', 'color-dodge', 'color-burn']).optional(),
    filters: z.array(effectSchema).optional(),
    grade: gradeSchema.optional(),
    transitionIn: transitionSchema.optional(),
    /** show the clip only inside (or outside) a shape or another clip's alpha */
    mask: maskSchema.optional(),
    /** sub-frame motion blur for this clip (overrides the project's "motionBlur") */
    motionBlur: motionBlurSchema.optional(),
    /** `ave layout` (overlaps, off-canvas, readability) skips this clip: a scrim, an ornament, a picture enlarged on purpose */
    decorative: z.boolean().optional(),
  };
}

/** Fields for clips that show media (video/image). */
export function mediaFields() {
  return {
    src: z.string().min(1),
    fit: z.enum(['cover', 'contain', 'fill', 'none']).optional(),
    /** the window of the source: fractions cut away, a source rectangle, or an aspect + center (src/core/crop.ts) */
    crop: obj({
      left: animNum('a fraction 0..1', 0, 1).optional(),
      top: animNum('a fraction 0..1', 0, 1).optional(),
      right: animNum('a fraction 0..1', 0, 1).optional(),
      bottom: animNum('a fraction 0..1', 0, 1).optional(),
      /** [x, y, width, height] in source pixels (instead of left/top/right/bottom) */
      rect: anim(
        z.tuple([z.number(), z.number(), z.number().positive(), z.number().positive()], { error: (iss: any) => `expected [x, y, width, height] in source pixels, got ${describeGot(iss.input)}` }),
        '[x, y, width, height] in source pixels',
      ).optional(),
      /** the largest window of this aspect inside the source: "box" (the clip box's, default), "9:16" or a number */
      aspect: z
        .union([z.number().positive(), z.string().regex(/^(box|\d*\.?\d+:\d*\.?\d+)$/, { error: (iss: any) => `expected "box", "w:h" (e.g. "9:16") or a number, got ${describeGot(iss.input)}` })], { error: (iss: any) => `expected "box", "w:h" (e.g. "9:16") or a number, got ${describeGot(iss.input)}` })
        .optional(),
      /** where that window sits: its center as fractions of the source (default [0.5, 0.5]) */
      center: anim(vec2, '[x, y] as fractions of the source').optional(),
      /** 1 = the largest window of the aspect, 2 = half as wide and high */
      zoom: animNum('a zoom ≥ 1', 1).optional(),
    }).optional(),
    colorSpace: colorSpaceSchema.optional(),
  };
}

export { z };
