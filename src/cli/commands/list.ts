import { reg } from '../../core/hub.ts';
import { EXIT, UsageError, err, out, parse, printJson } from '../util.ts';
import { describeParam, paramMeta } from '../../core/param-meta.ts';
import { listPresets } from '../../hyperframes/preset.ts';
import { TEXT_ANIMATIONS } from '../../presets/text-animations.ts';
import { gradeListing } from '../grade-list.ts';
import { listTemplates } from '../../server/templates.ts';
import { didYouMean } from '../../core/strings.ts';

export const usage =
  'ave list [transitions|effects|text-animations|text-presets|easings|clip-types|html-drivers|components|grade|lyric-looks|lyric-parts|templates] [<name> …] [--names] [--project p.json] [--json]\n' +
  '  ave list effects softBlur        one entry (several names: several entries)\n' +
  '  ave list blurDissolve            a name alone is looked up in every list\n' +
  '  ave list effects --names         only the names\n' +
  '  ave list lyric-parts [<category> | <part id> | @list …] [--search <text>] [--set <set>] [--pack <pack>] [--mood <tag>]… [--flag <mark>]… [--covers ">=30"] [--project <film.json> [--clip <id>]]   parts of lyric motion clips';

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
  const { values, positionals } = parse(
    argv,
    {
      json: { type: 'boolean' },
      project: { type: 'string' },
      names: { type: 'boolean' },
      search: { type: 'string' },
      set: { type: 'string' },
      pack: { type: 'string' },
      mood: { type: 'string', multiple: true },
      flag: { type: 'string', multiple: true },
      covers: { type: 'string' },
      clip: { type: 'string' },
    },
    usage,
  );
  // the parts of lyric motion clips come from the user's local engine too (src/cli/lyric-parts-list.ts)
  if (positionals[0] === 'lyric-parts')
    return (await import('../lyric-parts-list.ts')).lyricPartsList(positionals.slice(1), {
      json: !!values.json,
      names: !!values.names,
      search: values.search,
      set: values.set,
      pack: values.pack,
      mood: values.mood,
      flag: values.flag,
      covers: values.covers,
      project: values.project,
      clip: values.clip,
    });
  if (values.search !== undefined || values.set !== undefined || values.pack !== undefined || values.mood || values.flag || values.covers !== undefined)
    throw new UsageError('--search, --set, --pack, --mood, --flag and --covers are options of "ave list lyric-parts"');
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
    // the library's text animation presets: fields to merge into a text clip (docs/titles.md)
    'text-presets': TEXT_ANIMATIONS.map((p) => ({ name: p.id, description: p.description, category: p.category, fields: p.patch })),
    easings: r.easings.list().map((e) => ({ name: e.name, description: e.description })),
    'clip-types': r.clipTypes.list().map((e) => ({ name: e.name, description: e.description, track: e.track })),
    // HTML-clip presets: the project's (with --project), this machine's imported library (ave import
    // hyperframes) and the built-in title components (presets/titles)
    components: listPresets(values.project).map((c) => ({
      name: c.id,
      description: `${c.meta.title}: ${c.meta.description || '(no description)'}`,
      where: c.where,
      category: c.meta.category,
      src: c.dir.replace(/\\/g, '/') + '/' + c.meta.entry,
      duration: c.meta.duration,
      size: c.meta.size,
      vars: c.meta.vars.map((v) => v.name),
      license: c.meta.license,
    })),
    grade: gradeListing().layers,
    // project templates (ave init --template <id>)
    templates: listTemplates().map((t) => ({ name: t.id, description: `${t.title}: ${t.description}`, canvas: `${t.canvas.width}x${t.canvas.height} @ ${t.canvas.fps}` })),
  };
  // the styles ("look") of lyric motion clips come from the user's local engine: listed on request only
  if (positionals[0] === 'lyric-looks') return lyricLooks(!!values.json, positionals.slice(1));
  const kinds = Object.keys(all) as Array<keyof typeof all>;
  let pick = positionals[0] as keyof typeof all | undefined;
  let names = positionals.slice(1);
  // `ave list softBlur`: not a list but a name — look it up in every list
  if (pick && !kinds.includes(pick)) {
    names = positionals;
    pick = undefined;
  }
  let sel: Record<string, any[]> = pick ? { [pick]: all[pick] } : all;
  if (names.length) {
    const found: Record<string, any[]> = {};
    const hit = new Set<string>();
    for (const [kind, items] of Object.entries(sel)) {
      const m = items.filter((it) => names.some((n) => n.toLowerCase() === String(it.name).toLowerCase()));
      if (!m.length) continue;
      found[kind] = m;
      for (const it of m) hit.add(String(it.name).toLowerCase());
    }
    const pool = Object.values(sel).flatMap((items) => items.map((it) => String(it.name)));
    const missing = names.filter((n) => !hit.has(n.toLowerCase()));
    if (missing.length && !Object.keys(found).length && !pick && positionals.length === 1) {
      throw new UsageError(`"${missing[0]}" is neither a list (${kinds.join(', ')}, lyric-looks, lyric-parts) nor the name of an entry${didYouMean(missing[0], [...kinds, ...pool])}`);
    }
    for (const n of missing) err(`"${n}" is not in ${pick ?? 'any list'}${didYouMean(n, pool)}${pick ? ` — ave list ${pick} --names lists them` : ''}`);
    if (!Object.keys(found).length) return EXIT.INVALID;
    sel = found;
  }
  if (values.names) {
    if (values.json) printJson(Object.fromEntries(Object.entries(sel).map(([k, items]) => [k, items.map((it) => it.name)])));
    else for (const [kind, items] of Object.entries(sel)) out(`${kind} (${items.length}): ${items.map((it) => it.name).join(' ')}`);
    return EXIT.OK;
  }
  if (values.json) {
    printJson('grade' in sel ? { ...sel, colorSpaces: gradeListing().colorSpaces, hueAngles: gradeListing().hueAngles } : sel);
    return EXIT.OK;
  }
  for (const [kind, items] of Object.entries(sel)) {
    out(`${kind}:`);
    for (const it of items as any[]) {
      if (kind === 'components') {
        out(`  ${it.name} [${it.category}, ${it.where}] — ${it.description}`);
        out(`      src: ${it.src} · ${it.size ? `${it.size[0]}x${it.size[1]}` : 'fills the clip box'} · ${it.duration} s · vars: ${it.vars.join(', ') || 'none'} · license: ${it.license}`);
        continue;
      }
      if (kind === 'text-presets') {
        out(`  ${it.name} [${it.category}] — ${it.description}`);
        out(`      fields: ${JSON.stringify(it.fields)}`);
        continue;
      }
      out(`  ${it.name}${it.unit ? ` [${it.unit}]` : ''}${it.track ? ` [${it.track} track]` : ''}${it.category ? ` [${it.category}, ${it.engine}]` : ''}${it.library ? ` [loads ${it.library}]` : ''}${it.legacy ? ` [legacy: use ${it.legacy}; not in the library]` : ''} — ${it.description}`);
      if (it.params) for (const [k, v] of Object.entries(it.params)) out(`      ${k}: ${v}`);
    }
    if (kind === 'components' && !(items as any[]).length) out('  (none yet: ave import hyperframes <name> — docs/hyperframes.md)');
    if (kind === 'grade') for (const l of gradeListing().notes) out(`  ${l}`);
    out('');
  }
  if (!pick && !names.length) out('easings also accept "cubic-bezier(x1,y1,x2,y2)".');
  if (!pick && !names.length) out('lyric-looks: the styles of lyric motion clips, read from your local JIZURA engine: ave list lyric-looks');
  return EXIT.OK;
}

/** `ave list lyric-looks`: the "look" values of lyric motion clips (docs/lyric-motion.md). */
async function lyricLooks(json: boolean, names: string[] = []): Promise<number> {
  const { locateEngine, engineMeta } = await import('../../server/lyric-engine.ts');
  const { engine, error } = locateEngine();
  if (!engine) {
    if (json) printJson({ 'lyric-looks': [], error });
    else err(`error: ${error}`);
    return EXIT.INVALID;
  }
  const meta = engineMeta(engine);
  if (names.length) {
    const want = new Set(names.map((n) => n.toLowerCase()));
    const keys = meta.styles.map((st) => st.key);
    for (const n of names) if (!keys.some((k) => k.toLowerCase() === n.toLowerCase())) err(`no lyric look named "${n}"${didYouMean(n, keys)}`);
    meta.styles = meta.styles.filter((st) => want.has(st.key.toLowerCase()));
    if (!meta.styles.length) return EXIT.INVALID;
  }
  if (json) {
    printJson({ engine: { name: 'JIZURA', version: meta.version, folder: engine.root }, 'lyric-looks': meta.styles });
    return EXIT.OK;
  }
  out(`lyric-looks (styles of the local JIZURA ${meta.version} engine in ${engine.root}; not part of ave):`);
  for (const st of meta.styles) out(`  ${st.key} — ${st.name}: ${st.desc}`);
  return EXIT.OK;
}
