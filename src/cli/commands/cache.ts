import { KINDS, cacheStatus, clearCache, fmtBytes, getLimit, maintainCache, parseSize, setLimit, type CacheKind } from '../../server/cache.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';

export const usage = 'ave cache [status | clear [vframes|vindex|probe|audio|bundle|chunks|tmp|all] | prune | limit [size]] [--json]';

export async function cacheCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' } }, usage);
  const [sub = 'status', arg] = positionals;
  if (sub === 'status') {
    const s = cacheStatus();
    if (values.json) {
      printJson(s);
      return EXIT.OK;
    }
    out(`cache    ${s.dir}  total ${fmtBytes(s.total)}`);
    for (const k of s.kinds) out(`  ${k.kind.padEnd(8)} ${fmtBytes(k.bytes).padStart(10)}  ${String(k.files).padStart(7)} files  ${k.dir}`);
    out(`vframes limit ${fmtBytes(s.vframes.limit)} (${s.vframes.limitSource}); ${s.vframes.assets} video version(s) cached; least recently used ones are evicted above the limit`);
    return EXIT.OK;
  }
  if (sub === 'clear') {
    const what = arg ?? 'all';
    const kinds: CacheKind[] = what === 'all' ? ['vframes', 'vindex', 'probe', 'audio', 'bundle', 'chunks', 'tmp'] : (KINDS.includes(what as CacheKind) ? [what as CacheKind] : []);
    if (!kinds.length) throw new UsageError(`unknown cache kind "${what}"; use one of: ${KINDS.join(', ')}, all`);
    const r = clearCache(kinds);
    if (values.json) printJson({ ok: true, cleared: r });
    else for (const c of r) out(`cleared ${c.kind.padEnd(8)} ${fmtBytes(c.freed)}`);
    return EXIT.OK;
  }
  if (sub === 'prune') {
    const r = await maintainCache();
    if (values.json) printJson({ ok: true, ...r });
    else {
      out(`vframes ${fmtBytes(r.before)} -> ${fmtBytes(r.after)} (limit ${fmtBytes(r.limit)})`);
      for (const d of r.removed) out(`  evicted ${d.name} (${fmtBytes(d.bytes)}, last used ${d.lastUsed})`);
    }
    return EXIT.OK;
  }
  if (sub === 'limit') {
    if (arg) {
      if (parseSize(arg) === null) throw new UsageError(`expected a size like 5GB, 800MB, got "${arg}"`);
      setLimit(arg);
    }
    const l = getLimit();
    if (values.json) printJson({ limit: l.bytes, source: l.source });
    else out(`vframes limit ${fmtBytes(l.bytes)} (${l.source})${process.env.AVE_CACHE_LIMIT && arg ? ' — note: AVE_CACHE_LIMIT overrides it' : ''}`);
    return EXIT.OK;
  }
  throw new UsageError(`unknown subcommand "${sub}"\nusage: ${usage}`);
}
