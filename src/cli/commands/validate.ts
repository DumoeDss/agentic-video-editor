import { loadProject } from '../../server/project-loader.ts';
import type { Issue } from '../../core/errors.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson, splitIssues, summary } from '../util.ts';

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
    });
    return load.ok ? EXIT.OK : EXIT.INVALID;
  }
  printIssues(load.issues);
  if (!load.ok) {
    err(`invalid: ${errors.length} error(s), ${warnings.length} warning(s) in ${load.file}`);
    return EXIT.INVALID;
  }
  out(`ok: ${load.file} — ${summary(load.project!)}${warnings.length ? `, ${warnings.length} warning(s)` : ''}`);
  return EXIT.OK;
}
