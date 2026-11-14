// `ave list lyric-parts`: the parts lyric motion clips are built from, read from the user's local engine
// (docs/lyric-motion.md, "Parts of a line"). Without filters an overview (counts and how to look further),
// not 1,715 lines.
import { EXIT, UsageError, err, out, printJson } from './util.ts';
import { didYouMean } from '../core/strings.ts';
import { CAT_KEYS, PART_CATEGORIES, PART_SETS, fieldOf } from '../core/lyric-parts.ts';

export async function lyricPartsList(args: string[], o: { json: boolean; names: boolean; search?: string; set?: string }): Promise<number> {
  const { locateEngine } = await import('../server/lyric-engine.ts');
  const { partsCatalog, searchText } = await import('../server/lyric-catalog.ts');
  const { engine, error } = locateEngine();
  if (!engine) {
    if (o.json) printJson({ 'lyric-parts': [], error });
    else err(`error: ${error}`);
    return EXIT.INVALID;
  }
  const cat = partsCatalog(engine);
  if (o.set !== undefined && !(PART_SETS as readonly string[]).includes(o.set)) throw new UsageError(`--set "${o.set}": the sets are ${PART_SETS.join(', ')}${didYouMean(o.set, [...PART_SETS])}`);
  // a named list for "deny" (@opaque …): its parts in this engine
  const named = args.filter((a) => a.startsWith('@'));
  if (named.length) {
    const { DENY_LISTS, ALLOW_LISTS } = await import('../core/lyric-deny-lists.ts');
    const { denyTargets, allowTargets } = await import('../server/lyric-select.ts');
    const { engineMeta } = await import('../server/lyric-engine.ts');
    const J = engineMeta(engine).J;
    const res: Record<string, unknown> = {};
    for (const n of named) {
      const isAllow = !!ALLOW_LISTS[n.slice(1)];
      const r = isAllow ? allowTargets(J, n) : denyTargets(J, n);
      if (r.error) {
        err(`error: ${r.error}`);
        return EXIT.INVALID;
      }
      const L = (isAllow ? ALLOW_LISTS : DENY_LISTS)[n.slice(1)];
      res[n] = { description: L.en, field: isAllow ? 'allow' : 'deny', parts: r.parts };
      if (!o.json) {
        out(`${n} — ${L.en} (${L.zh}): ${r.parts.length} parts in this engine, for "${isAllow ? 'allow' : 'deny'}": ["${n}"]`);
        for (const c of PART_CATEGORIES) {
          const ps = r.parts.filter((p) => p.startsWith(`${c.key}:`)).map((p) => p.slice(c.key.length + 1));
          if (ps.length) out(`  ${c.key} (${ps.length}): ${ps.join(' ')}`);
        }
      }
    }
    if (o.json) printJson({ engine: cat.engine, lists: res });
    return EXIT.OK;
  }
  // positionals: categories, or part ids
  const isCat = (a: string) => (CAT_KEYS as string[]).includes(a);
  const cats = args.filter(isCat);
  const ids = args.filter((a) => !isCat(a));
  const allIds = cat.parts.map((p) => p.id);
  const found = (id: string) => cat.parts.some((p) => p.id.toLowerCase() === id.toLowerCase());
  for (const id of ids) {
    if (found(id)) continue;
    const c = PART_CATEGORIES.find((x) => x.en === id || x.group === id || x.zh === id || x.ja === id);
    err(c ? `"${id}": the category is called "${c.key}" here (ave list lyric-parts ${c.key})` : `no lyric part or category "${id}"${didYouMean(id, [...CAT_KEYS, ...allIds])} — categories: ${CAT_KEYS.join(', ')}`);
  }
  if (ids.length && !ids.some(found)) return EXIT.INVALID;
  const q = o.search?.trim().toLowerCase();
  const parts = cat.parts.filter(
    (p) =>
      (!cats.length || cats.includes(p.category)) &&
      (!ids.length || ids.some((id) => id.toLowerCase() === p.id.toLowerCase())) &&
      (!o.set || p.set === o.set || (p.switches as string[]).includes(o.set)) &&
      (!q || searchText(p).includes(q)),
  );
  const head = `local JIZURA ${cat.engine.version} engine in ${cat.engine.folder} (not part of ave)`;
  const filtered = !!(cats.length || ids.length || q || o.set);
  if (o.json) {
    printJson({ engine: cat.engine, categories: cat.categories, sets: PART_SETS, 'lyric-parts': filtered ? parts : cat.parts });
    return EXIT.OK;
  }
  if (!filtered) {
    out(`lyric-parts: ${cat.parts.length.toLocaleString('en')} parts of the ${head}`);
    const sets = PART_SETS.filter((s) => s !== 'base');
    out(`  ${'category'.padEnd(11)}${'parts'.padStart(6)}${'base'.padStart(6)}${sets.map((s) => s.padStart(8)).join('')}   field of a line in "lines"`);
    for (const c of cat.categories) {
      const mine = cat.parts.filter((p) => p.category === c.key);
      const n = (s: string) => String(mine.filter((p) => (s === 'base' ? p.set === 'base' : (p.switches as string[]).includes(s))).length);
      out(`  ${c.key.padEnd(11)}${String(c.count).padStart(6)}${n('base').padStart(6)}${sets.map((s) => n(s).padStart(8)).join('')}   "${fieldOf(c.key)}"${c.key === 'decor' ? ' (0–3)' : ''} — ${c.en} · ${c.zh}`);
    }
    out('');
    out('Every part is in one set: base, extra, extra2, typo, kinetic or horror (typo / kinetic / horror parts of extra2 need both');
    out('switches; wa marks Japanese motifs in any set). Random picks use a part only when its switches are on ("parts" of the clip;');
    out('engine defaults: extra off, extra2 off, typo on, kinetic on, horror off, wa on). A pinned part is used whatever the switches.');
    out('');
    out('  ave list lyric-parts enter                every entrance: id, names (Japanese / English / Chinese), switches, mood tags');
    out('  ave list lyric-parts --search petal       search ids, names, sets and mood tags (also: --search 花)');
    out('  ave list lyric-parts layout --set wa      one category, one set (--names: ids only)');
    out('  ave list lyric-parts slideL               one part');
    out('  ave lyric show <project.json>             what the engine picked for each line of a clip, shot by shot');
    out('Pin parts on a line: "lines": [{ "text": "<the line>", "enter": "<id>", "layout": "<id>" }] (docs/lyric-motion.md, "Parts of a line")');
    return EXIT.OK;
  }
  if (!parts.length) {
    err(`no lyric part matches${q ? ` "${o.search}"` : ''}${o.set ? ` in set ${o.set}` : ''}${cats.length ? ` among ${cats.join(', ')}` : ''}`);
    return EXIT.INVALID;
  }
  if (o.names) {
    for (const c of PART_CATEGORIES) {
      const ps = parts.filter((p) => p.category === c.key);
      if (ps.length) out(`${c.key} (${ps.length}): ${ps.map((p) => p.id).join(' ')}`);
    }
    return EXIT.OK;
  }
  out(`lyric-parts of the ${head}:`);
  for (const c of PART_CATEGORIES) {
    const ps = parts.filter((p) => p.category === c.key);
    if (!ps.length) continue;
    const all = cat.categories.find((x) => x.key === c.key)!.count;
    out(`${c.key} — ${c.en} · ${c.zh} (${ps.length}${ps.length !== all ? ` of ${all}` : ''}; field "${fieldOf(c.key)}"):`);
    const w = Math.min(22, Math.max(...ps.map((p) => p.id.length)));
    for (const p of ps) {
      const names = [p.name, p.en, p.zh].filter(Boolean).join(' / ');
      const set = p.switches.length ? p.switches.join('+') : 'base';
      out(`  ${p.id.padEnd(w)}  ${names}  [${set}${p.byDefault ? '' : ', not picked by default'}]${p.tags.length ? `  ${p.tags.join(' ')}` : ''}`);
    }
  }
  return EXIT.OK;
}
