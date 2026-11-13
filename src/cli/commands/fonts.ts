// ave fonts: the font families installed on this machine (with their files), or the fonts a project's text
// clips ask for and where each comes from — the project's "fonts", this machine, or nowhere (a fallback).
import path from 'node:path';
import { installedFonts } from '../../server/system-fonts.ts';
import { loadProject } from '../../server/project-loader.ts';
import { stackSource, textFontStacks, textsWithoutFont, idList, type FontSource } from '../../core/font-usage.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson } from '../util.ts';

export const usage =
  'ave fonts [<text>] [--json]                 the font families installed here (names containing <text>), with their files\n' +
  '       ave fonts --project <project.json> [--json]  the fonts its text clips use and where each comes from';

export async function fontsCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' }, project: { type: 'string' } }, usage);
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

const SOURCE: Record<FontSource, string> = {
  project: 'in the project ("fonts" / "fontMap")',
  installed: 'installed on this machine only',
  generic: 'generic family (each machine picks one)',
  missing: 'MISSING: not installed, not in the project (a fallback font is drawn)',
};

async function projectFonts(file: string, json: boolean): Promise<number> {
  const load = await loadProject(file);
  if (!load.ok || !load.project) {
    if (json) printJson({ ok: false, file: load.file, issues: load.issues });
    else printIssues(load.issues);
    return EXIT.INVALID;
  }
  const p = load.project;
  const own = new Set(p.fonts.map((f) => f.family.toLowerCase()));
  const index = installedFonts();
  const rows = textFontStacks(p).map((u) => {
    const s = stackSource(u.stack, own, (f) => index.has(f.toLowerCase()));
    const files =
      s.source === 'project'
        ? p.fonts.filter((f) => f.family.toLowerCase() === s.family.toLowerCase()).map((f) => p.assets[f.asset].path)
        : s.source === 'installed'
          ? (index.get(s.family.toLowerCase())?.files ?? [])
          : [];
    return { stack: u.stack, family: s.family, source: s.source, files, clips: u.clips };
  });
  const bare = textsWithoutFont(p);
  if (json) {
    printJson({ ok: true, file: load.file, fonts: rows, noFontFamily: bare });
    return EXIT.OK;
  }
  out(`fonts of the text clips in ${load.file}`);
  for (const r of rows) {
    out(`  ${r.stack.map((f) => `"${f}"`).join(', ')}${r.stack.length > 1 && r.family !== r.stack[0] ? ` → "${r.family}"` : ''}  — ${SOURCE[r.source]}`);
    for (const f of r.files.slice(0, 3)) out(`      ${f}`);
    out(`      text: ${idList(r.clips, 8)}`);
  }
  if (bare.length) out(`  (no fontFamily) — the system's UI font: Segoe UI / Microsoft YaHei on Windows, PingFang SC on macOS, Noto Sans on Linux\n      text: ${idList(bare, 8)}`);
  if (!rows.length && !bare.length) out('  (no text clips)');
  return EXIT.OK;
}
