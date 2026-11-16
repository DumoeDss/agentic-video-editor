// ave fonts: the font families installed on this machine (with their files); the fonts a project uses and where
// each comes from — the project's "fonts", the font store (open fonts ave fetched), this machine, or nowhere;
// `install`: fetch open fonts (Google Fonts, OFL / Apache) into the store and install them for the user;
// `store`: what the store holds, with sources, licenses and sizes (docs/fonts.md).
import path from 'node:path';
import { installedFonts, resetInstalledFonts } from '../../server/system-fonts.ts';
import { loadProject } from '../../server/project-loader.ts';
import { stackSource, textFontStacks, textsWithoutFont, idList, type FontSource } from '../../core/font-usage.ts';
import { allClips } from '../../core/resolve.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson } from '../util.ts';

export const usage =
  'ave fonts [<text>] [--json]                 the font families installed here (names containing <text>), with their files\n' +
  '       ave fonts --project <project.json> [--json]  the fonts it uses (text clips, lyric motion looks) and where each comes from\n' +
  '       ave fonts install [<family> …] [--project <project.json>] [--engine] [--no-install] [--json]\n' +
  '                                            fetch open fonts (Google Fonts: OFL / Apache) the project / the lyric engine / you name,\n' +
  '                                            keep them in the font store, install them for this user (--no-install: store only)\n' +
  '       ave fonts store [--json]             the fetched fonts: source, license, files, size\n' +
  '  off: --no-font-download, AVE_FONT_DOWNLOAD=0, or ave.config.json "fonts": { "download": false } (docs/fonts.md)';

export async function fontsCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' }, project: { type: 'string' }, engine: { type: 'boolean' }, 'no-install': { type: 'boolean' } }, usage);
  if (positionals[0] === 'install') return install(positionals.slice(1), values);
  if (positionals[0] === 'store') return store(!!values.json);
  if (positionals.length > 1) throw new UsageError(`expected at most one name filter\nusage: ${usage}`);
  if (values.project) {
    if (positionals.length) throw new UsageError('give either a name filter or --project');
    return projectFonts(values.project, !!values.json);
  }
  const q = positionals[0]?.toLowerCase();
  const all = [...installedFonts().values()].filter((f) => !q || f.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  if (values.json) {
    printJson({ ok: true, count: all.length, fonts: all });
    return EXIT.OK;
  }
  if (!all.length) {
    err(q ? `no installed font family contains "${positionals[0]}"` : 'no fonts found in the system font folders');
    return EXIT.INVALID;
  }
  for (const f of all) {
    if (q) {
      out(f.name);
      for (const file of f.files) out(`  ${file}`);
    } else out(`${f.name.padEnd(36)} ${path.basename(f.files[0])}${f.files.length > 1 ? ` +${f.files.length - 1}` : ''}`);
  }
  out(
    `${all.length} famil${all.length === 1 ? 'y' : 'ies'}${q ? ` matching "${positionals[0]}"` : ' installed here'} (names in every language the files carry). ` +
      'Installed fonts are only on this machine: for a project that renders the same elsewhere, list a font file in its "fonts" (one whose license allows that, e.g. an open font).',
  );
  return EXIT.OK;
}

/** One status a glance can read: where the family comes from (ok) or that it is missing. */
const STATUS: Record<FontSource | 'store', string> = {
  project: 'ok, in the project',
  store: 'ok, from the font store',
  installed: 'ok, installed',
  generic: 'ok, generic family',
  missing: 'MISSING',
};
/** What each status means (the legend under the list). */
const SOURCE: Record<FontSource | 'store', string> = {
  project: 'a font file of the project ("fonts" / "fontMap"): renders the same on any machine',
  store: 'an open font ave fetched into its font store (.cache/fonts), loaded from that file',
  installed: 'installed on this machine (its font folders)',
  generic: 'a generic family: each machine picks its own face',
  missing: 'not installed, not in the project, not fetched: a fallback font is drawn',
};
const tag = (s: FontSource | 'store') => `[${STATUS[s]}]`;

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

async function projectFonts(file: string, json: boolean): Promise<number> {
  const load = await loadProject(file);
  if (!load.ok || !load.project) {
    if (json) printJson({ ok: false, file: load.file, issues: load.issues });
    else printIssues(load.issues);
    return EXIT.INVALID;
  }
  const { storeFamily } = await import('../../server/font-store.ts');
  const p = load.project;
  const own = new Set(p.fonts.map((f) => f.family.toLowerCase()));
  const index = installedFonts();
  const sourceOf = (family: string, s: FontSource): FontSource | 'store' => (storeFamily(family) && own.has(family.toLowerCase()) ? 'store' : s);
  const rows = textFontStacks(p).map((u) => {
    const s = stackSource(u.stack, own, (f) => index.has(f.toLowerCase()));
    const src = sourceOf(s.family, s.source);
    const files =
      src === 'project' || src === 'store'
        ? p.fonts.filter((f) => f.family.toLowerCase() === s.family.toLowerCase()).map((f) => p.assets[f.asset].path)
        : s.source === 'installed'
          ? (index.get(s.family.toLowerCase())?.files ?? [])
          : [];
    return { stack: u.stack, family: s.family, source: src, files, clips: u.clips };
  });
  // the lyric motion clips' looks: the families their plans draw with
  const lyric = new Map<string, { family: string; roles: Set<string>; clips: string[] }>();
  for (const { clip } of allClips(p)) {
    if (clip.type !== 'lyricMotion') continue;
    for (const f of (clip.props.lyricInfo?.fonts ?? []) as Array<{ family: string; roles: string[] }>) {
      const k = f.family.toLowerCase();
      if (!lyric.has(k)) lyric.set(k, { family: f.family, roles: new Set(), clips: [] });
      const e = lyric.get(k)!;
      for (const r of f.roles) e.roles.add(r);
      if (!e.clips.includes(clip.id)) e.clips.push(clip.id);
    }
  }
  const lyricRows = [...lyric.values()].map((e) => {
    const k = e.family.toLowerCase();
    const source: FontSource | 'store' = own.has(k) ? (storeFamily(e.family) ? 'store' : 'project') : index.has(k) ? 'installed' : 'missing';
    return { family: e.family, roles: [...e.roles], clips: e.clips, source };
  });
  const bare = textsWithoutFont(p);
  if (json) {
    printJson({ ok: true, file: load.file, fonts: rows, lyricFonts: lyricRows, noFontFamily: bare });
    return EXIT.OK;
  }
  out(`fonts of ${load.file}`);
  for (const r of rows) {
    out(`  ${tag(r.source).padEnd(26)}${r.stack.map((f) => `"${f}"`).join(', ')}${r.stack.length > 1 && r.family !== r.stack[0] ? ` → "${r.family}"` : ''}`);
    for (const f of r.files.slice(0, 3)) out(`      ${f}`);
    out(`      text: ${idList(r.clips, 8)}`);
  }
  if (bare.length) out(`  (no fontFamily) — the system's UI font: Segoe UI / Microsoft YaHei on Windows, PingFang SC on macOS, Noto Sans on Linux\n      text: ${idList(bare, 8)}`);
  for (const r of lyricRows) out(`  ${tag(r.source).padEnd(26)}"${r.family}" (lyric looks: ${r.roles.join(', ')})\n      lyric clips: ${idList(r.clips, 8)}`);
  if (!rows.length && !bare.length && !lyricRows.length) out('  (no text)');
  const used = new Set<FontSource | 'store'>([...rows.map((r) => r.source), ...lyricRows.map((r) => r.source)]);
  for (const s of ['project', 'store', 'installed', 'generic', 'missing'] as const) if (used.has(s)) out(`  ${tag(s)}: ${SOURCE[s]}`);
  const missing = [...rows.filter((r) => r.source === 'missing').map((r) => r.stack[0]), ...lyricRows.filter((r) => r.source === 'missing').map((r) => r.family)];
  if (missing.length) out(`missing: ${[...new Set(missing)].map((f) => `"${f}"`).join(', ')} — ave fonts install --project ${file} fetches the open ones (rendering does it too)`);
  // on another machine: what has to be there again
  const elsewhere = [...new Set([...rows.filter((r) => r.source === 'installed').map((r) => r.family), ...lyricRows.filter((r) => r.source === 'installed').map((r) => r.family)])];
  const fetched = [...new Set([...rows.filter((r) => r.source === 'store').map((r) => r.family), ...lyricRows.filter((r) => r.source === 'store').map((r) => r.family)])];
  if (elsewhere.length || fetched.length)
    out(
      `another machine: ${[elsewhere.length ? `${elsewhere.length} installed famil${elsewhere.length === 1 ? 'y' : 'ies'} must be installed there too (ave fonts install --project ${file} fetches the open ones; or list the files in the project's "fonts")` : '', fetched.length ? `the font store's ${fetched.length} famil${fetched.length === 1 ? 'y is' : 'ies are'} fetched there again when it renders` : ''].filter(Boolean).join('; ')}`,
    );
  // the lyric looks name the faces they may draw with; which ones a film really draws, in how many shots, is measured
  if (lyricRows.length) out(`the lyric looks' faces above are what they may draw with; what the film really draws, shot by shot: ave lyric fonts ${file}`);
  return EXIT.OK;
}

async function install(names: string[], values: { json?: boolean; project?: string; engine?: boolean; 'no-install'?: boolean }): Promise<number> {
  const fs = await import('../../server/font-store.ts');
  const s = fs.fontSettings();
  if (!s.download) throw new UsageError('downloading fonts is off (--no-font-download, AVE_FONT_DOWNLOAD=0 or ave.config.json "fonts": { "download": false })');
  if (values['no-install']) process.env.AVE_FONT_INSTALL = '0';
  const want = new Set<string>(names);
  if (values.project) {
    // what the project asks for that nothing provides (loaded without fetching)
    const load = await loadProject(values.project);
    if (!load.project) {
      printIssues(load.issues);
      return EXIT.INVALID;
    }
    const p = load.project;
    const own = new Set(p.fonts.map((f) => f.family.toLowerCase()));
    const index = installedFonts();
    for (const u of textFontStacks(p)) if (stackSource(u.stack, own, (f) => index.has(f.toLowerCase())).source === 'missing') want.add(u.stack[0]);
    for (const { clip } of allClips(p)) if (clip.type === 'lyricMotion') for (const f of (clip.props.lyricInfo?.fonts ?? []) as Array<{ family: string }>) if (!own.has(f.family.toLowerCase()) && !index.has(f.family.toLowerCase())) want.add(f.family);
  }
  if (values.engine) {
    const { locateEngine, engineMeta } = await import('../../server/lyric-engine.ts');
    const { engineFamilies } = await import('../../server/lyric-clips.ts');
    const { engine, error } = locateEngine();
    if (!engine) throw new UsageError(error ?? 'no lyric motion engine');
    const index = installedFonts();
    for (const f of engineFamilies(engineMeta(engine).J)) if (!index.has(f.family.toLowerCase()) || fs.storeFamily(f.family)) want.add(f.family);
  }
  if (!want.size) {
    if (values.json) printJson({ ok: true, families: [] });
    else out('nothing to fetch: every family asked for is installed or in the project');
    return EXIT.OK;
  }
  const res = await fs.ensureFamilies([...want], { fetch: true, log: values.json ? undefined : (x) => err(x) });
  resetInstalledFonts();
  const rows = res.map((r) => {
    const fam = fs.storeFamily(r.family);
    return { family: r.family, state: r.state, reason: r.reason, source: fam?.source, license: fam?.license, files: fam?.files ?? [], size: (fam?.files ?? []).reduce((a, f) => a + f.size, 0), installed: r.installed };
  });
  if (values.json) printJson({ ok: rows.every((r) => r.state !== 'unavailable'), families: rows });
  else
    for (const r of rows) {
      if (r.state === 'unavailable') out(`  "${r.family}": not fetched — ${r.reason}`);
      else out(`  "${r.family}": ${r.state === 'store' ? 'already in the store' : 'fetched'} — ${r.license}, ${r.files.filter((f) => !/\.txt$/i.test(f.name)).length} font file(s) + license, ${mb(r.size)} from ${r.source}${r.installed ? `; ${r.installed.message}` : ''}`);
    }
  return rows.some((r) => r.state === 'unavailable') ? EXIT.INVALID : EXIT.OK;
}

async function store(json: boolean): Promise<number> {
  const fs = await import('../../server/font-store.ts');
  const all = fs.storeFamilies();
  if (json) {
    printJson({ ok: true, store: fs.storeDir(), families: all });
    return EXIT.OK;
  }
  out(`font store ${fs.storeDir()}: ${all.length} famil${all.length === 1 ? 'y' : 'ies'}`);
  for (const f of all) {
    out(`  ${f.family.padEnd(28)} ${f.license.padEnd(7)} ${String(f.files.filter((x) => !/\.txt$/i.test(x.name)).length).padStart(2)} font file(s)  ${mb(f.files.reduce((a, x) => a + x.size, 0)).padStart(8)}  ${f.source}`);
  }
  return EXIT.OK;
}
