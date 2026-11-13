import { reg } from '../../core/hub.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';
import { describeParam, paramMeta } from '../../core/param-meta.ts';

export const usage = 'ave list [transitions|effects|text-animations|easings|clip-types|html-drivers] [--json]';

/** Short human description of a zod schema (params of plugins). */
export function describeSchema(s: any): string {
  const def = s?._zod?.def ?? s?.def;
  if (!def) return 'any';
  const desc: string | undefined = s.description;
  switch (def.type) {
    case 'default': {
      const v = typeof def.defaultValue === 'function' ? def.defaultValue() : def.defaultValue;
      return `${describeSchema(def.innerType)} = ${JSON.stringify(v)}`;
    }
    case 'optional':
      return `${describeSchema(def.innerType)} (optional)`;
    case 'enum':
      return Object.values(def.entries)
        .map((v) => JSON.stringify(v))
        .join(' | ');
    case 'literal':
      return def.values.map((v: unknown) => JSON.stringify(v)).join(' | ');
    case 'number': {
      const checks = (def.checks ?? []).map((c: any) => c._zod?.def).filter(Boolean);
      const bits = checks
        .map((c: any) => (c.check === 'greater_than' ? `${c.inclusive ? '>=' : '>'}${c.value}` : c.check === 'less_than' ? `${c.inclusive ? '<=' : '<'}${c.value}` : ''))
        .filter(Boolean);
      return `number${bits.length ? ` (${bits.join(', ')})` : ''}`;
    }
    case 'string':
      return desc ?? 'string';
    case 'boolean':
      return 'boolean';
    case 'array':
      return `array of ${describeSchema(def.element)}`;
    case 'pipe':
    case 'transform':
      return desc ?? 'value (animatable)';
    case 'tuple':
      return `[${def.items.map((o: any) => describeSchema(o)).join(', ')}]`;
    case 'union':
      return def.options.map((o: any) => describeSchema(o)).join(' | ');
    default:
      return desc ?? def.type;
  }
}

function params(shape: Record<string, any>): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(shape)) {
    const m = paramMeta(v);
    o[k] = m ? describeParam(m) : describeSchema(v);
  }
  return o;
}

/** "gpu" (WebGL shader) or "2d" (canvas, CPU) */
const engine = (e: { gpu?: unknown; custom?: unknown }) => (e.gpu || e.custom ? 'gpu' : '2d');

export async function listCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' } }, usage);
  const r = reg();
  const all = {
    transitions: r.transitions.list().map((e) => ({
      name: e.name,
      description: e.description,
      category: e.category ?? 'basic',
      engine: engine(e),
      ...(e.legacy ? { legacy: e.legacy } : {}),
      defaultEase: e.defaultEase,
      params: { duration: 'number (seconds, required)', ease: `easing name = "${e.defaultEase}"`, align: '"center" | "start" | "end" = "center"', ...params(e.params) },
    })),
    effects: r.effects.list().map((e) => ({ name: e.name, description: e.description, category: e.category ?? 'basic', engine: engine(e), ...(e.legacy ? { legacy: e.legacy } : {}), params: params(e.params) })),
    'html-drivers': r.htmlDrivers.list().map((e) => ({ name: e.name, description: e.description, ...(e.vendor ? { library: e.vendor.lib } : {}) })),
    'text-animations': r.textAnimations.list().map((e) => ({
      name: e.name,
      description: e.description,
      unit: e.unit,
      params: { duration: `number (seconds) = ${e.defaultDuration}`, ease: `easing name = "${e.defaultEase}"`, ...params(e.params) },
    })),
    easings: r.easings.list().map((e) => ({ name: e.name, description: e.description })),
    'clip-types': r.clipTypes.list().map((e) => ({ name: e.name, description: e.description, track: e.track })),
  };
  const kinds = Object.keys(all) as Array<keyof typeof all>;
  const pick = positionals[0] as keyof typeof all | undefined;
  if (pick && !kinds.includes(pick)) throw new UsageError(`unknown list "${pick}"; choose one of: ${kinds.join(', ')}`);
  const sel = pick ? { [pick]: all[pick] } : all;
  if (values.json) {
    printJson(sel);
    return EXIT.OK;
  }
  for (const [kind, items] of Object.entries(sel)) {
    out(`${kind}:`);
    for (const it of items as any[]) {
      out(`  ${it.name}${it.unit ? ` [${it.unit}]` : ''}${it.track ? ` [${it.track} track]` : ''}${it.category ? ` [${it.category}, ${it.engine}]` : ''}${it.library ? ` [loads ${it.library}]` : ''}${it.legacy ? ` [legacy: use ${it.legacy}; not in the library]` : ''} — ${it.description}`);
      if (it.params) for (const [k, v] of Object.entries(it.params)) out(`      ${k}: ${v}`);
    }
    out('');
  }
  if (!pick) out('easings also accept "cubic-bezier(x1,y1,x2,y2)".');
  return EXIT.OK;
}
