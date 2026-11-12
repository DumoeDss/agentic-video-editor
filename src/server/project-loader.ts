// Load a project file from disk: parse (JSONC), validate (zod), probe media, resolve.
import fs from 'node:fs';
import path from 'node:path';
import '../core/registries.ts';
import { parseJsonc, JsonParseError } from '../core/jsonc.ts';
import { projectSchema } from '../core/schema.ts';
import { fromZod, issue, type Issue } from '../core/errors.ts';
import { collectMediaRefs, resolveProject, type MediaLookup } from '../core/resolve.ts';
import { suggest } from '../core/strings.ts';
import { assetFromProbe, probe } from './probe.ts';
import { getPtsIndex } from './vframes.ts';
import type { RProject } from '../core/types.ts';

export interface LoadResult {
  ok: boolean;
  file: string;
  project?: RProject;
  issues: Issue[];
}

function missingFileMessage(abs: string, src: string): string {
  let msg = `file not found: ${abs}`;
  if (!path.isAbsolute(src)) msg += ` (from "${src}", relative to the project file's folder)`;
  const dir = path.dirname(abs);
  if (fs.existsSync(dir)) {
    try {
      const names = fs.readdirSync(dir);
      const s = suggest(path.basename(abs), names);
      if (s) msg += `; did you mean "${path.join(path.dirname(src), s).replace(/\\/g, '/')}"?`;
    } catch {
      /* ignore */
    }
  } else msg += `; folder does not exist: ${dir}`;
  return msg;
}

export async function loadProject(file: string): Promise<LoadResult> {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) {
    return { ok: false, file: abs, issues: [{ severity: 'error', path: '', message: `project file not found: ${abs}` }] };
  }
  let raw: unknown;
  try {
    raw = parseJsonc(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    if (e instanceof JsonParseError) {
      return {
        ok: false,
        file: abs,
        issues: [{ severity: 'error', path: '', message: `${e.message}${e.snippet ? `\n    ${e.line} | ${e.snippet.trim()}` : ''}` }],
      };
    }
    throw e;
  }
  const parsed = projectSchema().safeParse(raw, { reportInput: true });
  if (!parsed.success) return { ok: false, file: abs, issues: fromZod(parsed.error.issues, raw) };
  const input: any = parsed.data;

  // probe all referenced media (in parallel)
  const dir = path.dirname(abs);
  const media = new Map<string, MediaLookup>();
  const refs = collectMediaRefs(input);
  await Promise.all(
    [...new Set(refs.map((r) => r.src))].map(async (src) => {
      const p = path.resolve(dir, src);
      if (!fs.existsSync(p)) {
        media.set(src, { abs: p, error: missingFileMessage(p, src) });
        return;
      }
      try {
        const info = await probe(p);
        const asset = assetFromProbe(info);
        if (asset.kind === 'video') {
          const idx = await getPtsIndex(asset);
          asset.videoStart = idx.first;
        }
        media.set(src, { abs: p, asset });
      } catch (e) {
        media.set(src, { abs: p, error: (e as Error).message });
      }
    }),
  );
  const res = resolveProject(input, raw, abs, media);
  const issues = res.issues;
  return { ok: !!res.project && !issues.some((i) => i.severity === 'error'), file: abs, project: res.project, issues };
}

export { issue };
