import { loadProject } from '../../server/project-loader.ts';
import type { Issue } from '../../core/errors.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson, splitIssues, summary } from '../util.ts';
import { installedFamilies } from '../../server/system-fonts.ts';
import { idList, stackSource, textFontStacks } from '../../core/font-usage.ts';
import type { RProject } from '../../core/types.ts';

/** Not problems here, but on another machine: text fonts that only this machine provides. */
export function portabilityNotes(p: RProject): string[] {
  const own = new Set(p.fonts.map((f) => f.family.toLowerCase()));
  const installed = installedFamilies();
  const local = textFontStacks(p)
    .map((u) => ({ u, s: stackSource(u.stack, own, (f) => installed.has(f.toLowerCase())) }))
    .filter((x) => x.s.source === 'installed');
  if (!local.length) return [];
  const byFamily = new Map<string, string[]>();
  for (const { u, s } of local) byFamily.set(s.family, [...(byFamily.get(s.family) ?? []), ...u.clips]);
  return [
    `text uses fonts installed on this machine but not in the project: ${[...byFamily].map(([f, ids]) => `"${f}" (${idList(ids)})`).join(', ')}. ` +
      'Another machine may not have them (macOS and Linux lack most Windows fonts, and the reverse): the text falls back to another font and gets wider or narrower. ' +
      'To render the same everywhere, put a font file next to the project and list it in "fonts" — one whose license allows that (open fonts such as Noto Sans SC or Inter do; ' +
      'system fonts such as Microsoft YaHei or Segoe UI usually do not). ave fonts --project lists where each font comes from.',
  ];
}

/** Notes the loader left on the project (e.g. lines of a lyrics file that are not lyrics), "path: message". */
export function projectNotes(p: RProject): string[] {
  return (p.notes ?? []).map((n) => (n.path ? `${n.path}: ${n.message}` : n.message));
}

export const usage = 'ave validate <project.json> [--no-audio-check] [--json]';

/** Audio loudness / clipping warnings for a valid project (cached; the mix is computed once per change). */
export async function audioIssues(p: NonNullable<Awaited<ReturnType<typeof loadProject>>['project']>): Promise<{ issues: Issue[]; summary: unknown }> {
  const { cachedReport } = await import('../../server/audio.ts');
  const r = await cachedReport(p);
  if (!r) return { issues: [], summary: null };
  return {
    issues: r.warnings.map((message) => ({ severity: 'warning' as const, path: 'audio', message })),
    summary: {
      integratedLufs: r.output.integrated,
      truePeakDbtp: r.output.truePeakDb,
      loudnessRange: r.output.loudnessRange,
      limiterMaxReductionDb: r.master.limiterMaxReductionDb,
      loudnessTarget: r.master.loudnessTarget,
    },
  };
}

export async function validateCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' }, 'no-audio-check': { type: 'boolean' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  const load = await loadProject(positionals[0]);
  let audio: unknown = null;
  if (load.ok && load.project && !values['no-audio-check']) {
    try {
      const a = await audioIssues(load.project);
      load.issues.push(...a.issues);
      audio = a.summary;
    } catch (e) {
      load.issues.push({ severity: 'warning', path: 'audio', message: `audio check failed: ${(e as Error).message}` });
    }
  }
  const { errors, warnings } = splitIssues(load.issues);
  if (values.json) {
    printJson({
      ok: load.ok,
      file: load.file,
      errors,
      warnings,
      summary: load.project ? { width: load.project.width, height: load.project.height, fps: load.project.fps, duration: load.project.duration, frames: load.project.frameCount } : null,
      audio,
      notes: load.project ? [...projectNotes(load.project), ...portabilityNotes(load.project)] : [],
    });
    return load.ok ? EXIT.OK : EXIT.INVALID;
  }
  printIssues(load.issues);
  if (!load.ok) {
    err(`invalid: ${errors.length} error(s), ${warnings.length} warning(s) in ${load.file}`);
    return EXIT.INVALID;
  }
  out(`ok: ${load.file} — ${summary(load.project!)}${warnings.length ? `, ${warnings.length} warning(s)` : ''}`);
  for (const n of [...projectNotes(load.project!), ...portabilityNotes(load.project!)]) err(`note: ${n}`);
  return EXIT.OK;
}
