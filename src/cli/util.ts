import { parseArgs, type ParseArgsConfig } from 'node:util';
import { formatIssue, type Issue } from '../core/errors.ts';
import { parseTimeSpec, specToFrame, formatTime } from '../core/time.ts';
import { allClips } from '../core/resolve.ts';
import type { RProject } from '../core/types.ts';

export const EXIT = { OK: 0, INVALID: 1, USAGE: 2, RUNTIME: 3 } as const;

export class UsageError extends Error {}

/** Tests (test/guide.test.ts): with `on`, every command stops right after its arguments parsed. */
export const parseOnly = { on: false };
export class ParsedOnly extends Error {
  values: Record<string, unknown>;
  positionals: string[];
  constructor(values: Record<string, unknown>, positionals: string[]) {
    super('arguments parsed');
    this.values = values;
    this.positionals = positionals;
  }
}

export function parse<O extends NonNullable<ParseArgsConfig['options']>>(argv: string[], options: O, usage: string) {
  let r;
  try {
    r = parseArgs({ args: argv, options, allowPositionals: true as const, strict: true as const });
  } catch (e) {
    const known = Object.keys(options)
      .map((k) => `--${k}`)
      .join(', ');
    throw new UsageError(`${(e as Error).message.split('\n')[0]}\nusage: ${usage}\noptions: ${known}`);
  }
  if (parseOnly.on) throw new ParsedOnly(r.values as Record<string, unknown>, r.positionals);
  return r;
}

export function out(s: string): void {
  process.stdout.write(s + '\n');
}

export function err(s: string): void {
  process.stderr.write(s + '\n');
}

export function printJson(v: unknown): void {
  process.stdout.write(JSON.stringify(v, null, 2) + '\n');
}

export function printIssues(issues: Issue[], max = 60): void {
  const sorted = [...issues.filter((i) => i.severity === 'error'), ...issues.filter((i) => i.severity === 'warning')];
  for (const i of sorted.slice(0, max)) err(formatIssue(i));
  if (sorted.length > max) err(`… and ${sorted.length - max} more`);
}

export function splitIssues(issues: Issue[]) {
  return {
    errors: issues.filter((i) => i.severity === 'error'),
    warnings: issues.filter((i) => i.severity === 'warning'),
  };
}

/** Parse --time style values (repeatable, comma separated) into frame indices. */
export function parseFrames(values: string[], p: RProject, flag = '--time'): number[] {
  const frames: number[] = [];
  for (const v of values.flatMap((x) => x.split(','))) {
    const spec = parseTimeSpec(v);
    if (!spec) throw new UsageError(`${flag} "${v}": expected seconds ("2.5"), frames ("75f") or m:ss.xxx ("0:02.5")`);
    const f = specToFrame(spec, p.fps);
    if (f < 0 || f >= p.frameCount) {
      throw new UsageError(
        `${flag} "${v}" is frame ${f}, outside the project (frames 0–${p.frameCount - 1}, ${formatTime(0)}–${formatTime((p.frameCount - 1) / p.fps)})`,
      );
    }
    frames.push(f);
  }
  return frames;
}

/** Parse a single time value into a frame index, allowing the frame right after the end (for --to). */
export function parseBoundary(v: string, p: RProject, flag: string): number {
  const spec = parseTimeSpec(v);
  if (!spec) throw new UsageError(`${flag} "${v}": expected seconds ("2.5"), frames ("75f") or m:ss.xxx`);
  const f = 'frame' in spec ? spec.frame : Math.round(spec.seconds * p.fps);
  if (f < 0 || f > p.frameCount) throw new UsageError(`${flag} "${v}" (frame ${f}) is outside the project (0–${p.frameCount} frames)`);
  return f;
}

export function summary(p: RProject): string {
  let clips = 0;
  let groups = 0;
  for (const { clip } of allClips(p)) {
    if (clip.children) groups++;
    else clips++;
  }
  return `${p.width}x${p.height} @ ${p.fps} fps, ${p.duration.toFixed(3)}s (${p.frameCount} frames), ${p.tracks.length} tracks, ${clips} clips${groups ? ` in ${groups} group(s)` : ''}`;
}

export function ms(n: number): string {
  return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(2)}s`;
}
