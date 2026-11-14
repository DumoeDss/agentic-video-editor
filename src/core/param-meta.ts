// Parameter declarations with metadata (type, range, default, description) for GPU transitions and
// effects: one place that feeds validation (zod), `ave list`, the docs table and the editor's
// sliders. Every helper returns a zod schema (animatable unless noted) and records its metadata.
import { z } from 'zod';
import { anim, animNum, colorSchema, vec2 } from './schema-parts.ts';

export interface ParamMeta {
  kind: 'number' | 'int' | 'bool' | 'color' | 'enum' | 'vec2' | 'colors';
  default: unknown;
  /** validation bounds */
  min?: number;
  max?: number;
  /** suggested slider range (default: min..max) and step */
  ui?: [number, number];
  step?: number;
  /** what the unit of a number is: px are project pixels, deg degrees, s seconds, x a factor */
  unit?: 'px' | 'deg' | 's' | 'x' | '%' | '';
  options?: readonly string[];
  description: string;
  animatable: boolean;
}

const META = new WeakMap<object, ParamMeta>();

export function paramMeta(schema: unknown): ParamMeta | undefined {
  return schema && typeof schema === 'object' ? META.get(schema) : undefined;
}

function tag<T extends z.ZodType>(s: T, m: ParamMeta): T {
  META.set(s, m);
  return s;
}

export const P = {
  /** animatable number */
  num(description: string, def: number, min?: number, max?: number, o: { ui?: [number, number]; step?: number; unit?: ParamMeta['unit'] } = {}) {
    return tag(animNum(description, min, max).default(def), { kind: 'number', default: def, min, max, description, animatable: true, ...o });
  },
  /** whole number (not animatable: e.g. a sample count or a grid size) */
  int(description: string, def: number, min: number, max: number) {
    return tag(z.number().int().min(min).max(max).default(def), { kind: 'int', default: def, min, max, step: 1, description, animatable: false });
  },
  bool(description: string, def: boolean) {
    return tag(z.boolean().default(def), { kind: 'bool', default: def, description, animatable: false });
  },
  /** animatable CSS color; reaches the shader as vec3/vec4 straight RGB(A) 0..1 */
  color(description: string, def: string) {
    return tag(anim(colorSchema, description).default(def), { kind: 'color', default: def, description, animatable: true });
  },
  /** one of a few names; reaches the shader as an int (the index in `options`) */
  pick<const O extends readonly [string, ...string[]]>(description: string, options: O, def: O[number]) {
    return tag(z.enum(options).default(def as any), { kind: 'enum', default: def, options, description, animatable: false });
  },
  /** a list of colors (not animatable), e.g. the stops of a gradient map; `schema` checks the list */
  colors<T extends z.ZodType>(description: string, schema: T, def: unknown) {
    return tag(schema, { kind: 'colors', default: def, description, animatable: false });
  },
  /** animatable [x, y]; positions are fractions of the frame (0..1, y down like the canvas) */
  vec2(description: string, def: [number, number]) {
    return tag(anim(vec2, description).default(def), { kind: 'vec2', default: def, description, animatable: true });
  },
};

/** One line for `ave list` / docs, e.g. `number 0..1 = 0.5 (animatable) — how strong`. */
export function describeParam(m: ParamMeta): string {
  let t: string;
  if (m.kind === 'enum') t = m.options!.map((o) => JSON.stringify(o)).join(' | ');
  else if (m.kind === 'number' || m.kind === 'int') {
    const range = m.min !== undefined || m.max !== undefined ? ` ${m.min ?? '…'}..${m.max ?? '…'}` : '';
    const typical = m.ui && (m.ui[0] !== m.min || m.ui[1] !== m.max) ? ` (typical ${m.ui[0]}..${m.ui[1]})` : '';
    t = `${m.kind === 'int' ? 'integer' : 'number'}${range}${m.unit ? ` ${m.unit}` : ''}${typical}`;
  } else t = m.kind === 'vec2' ? '[x, y]' : m.kind === 'color' ? 'color' : m.kind === 'colors' ? 'list of colors' : 'boolean';
  return `${t} = ${JSON.stringify(m.default)}${m.animatable ? ' (animatable)' : ''} — ${m.description}`;
}
