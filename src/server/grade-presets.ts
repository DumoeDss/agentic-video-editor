// Grade presets (docs/color.md, "Presets"): the built-in ones (src/presets/grade-presets.ts), a shared
// library ($AVE_GRADE_DIR, when set) and the project's own grades/ folder. A preset file is
//   { "name": "…", "description": "…", "category": "look", "grade": [ …layers… ] }
// named <id>.json. The same id in the project overrides the library, which overrides a built-in.
// Applying a preset copies its layers into a clip's "grade": an ordinary stack, edited from there.
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import '../core/registries.ts';
import { reg } from '../core/hub.ts';
import { GRADE_PRESETS } from '../presets/grade-presets.ts';

export interface GradePresetEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  where: 'builtin' | 'library' | 'project';
  file?: string;
  grade: Array<Record<string, unknown>>;
  /** a file that could not be read or whose layers are invalid */
  error?: string;
}

export const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
export const libraryDir = () => (process.env.AVE_GRADE_DIR ? path.resolve(process.env.AVE_GRADE_DIR) : null);
export const projectDir = (projectFile: string) => path.join(path.dirname(path.resolve(projectFile)), 'grades');

/** the layers of a grade, checked with the layer schemas: the first problem, or null */
export function gradeProblem(grade: unknown): string | null {
  if (!Array.isArray(grade) || !grade.length) return '"grade" must be a non-empty array of grade layers';
  for (const [i, l] of grade.entries()) {
    const def = l && typeof l === 'object' ? reg().gradeLayers.get((l as any).type) : undefined;
    if (!def) return `layer ${i}: unknown "type" ${JSON.stringify((l as any)?.type)} (${reg().gradeLayers.list().map((d) => d.name).join(', ')})`;
    const r = def.schema().safeParse(l);
    if (!r.success) {
      const iss = r.error.issues[0];
      return `layer ${i} (${def.name})${iss.path.length ? ` ${iss.path.join('.')}` : ''}: ${iss.message}`;
    }
  }
  return null;
}

function readDir(dir: string | null, where: 'library' | 'project'): GradePresetEntry[] {
  if (!dir || !fs.existsSync(dir)) return [];
  const out: GradePresetEntry[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.toLowerCase().endsWith('.json')).sort()) {
    const id = f.slice(0, -5);
    const file = path.join(dir, f);
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      const error = gradeProblem(j.grade) ?? undefined;
      out.push({ id, name: typeof j.name === 'string' ? j.name : id, description: typeof j.description === 'string' ? j.description : '', category: typeof j.category === 'string' ? j.category : 'look', where, file, grade: Array.isArray(j.grade) ? j.grade : [], error });
    } catch (e) {
      out.push({ id, name: id, description: '', category: 'look', where, file, grade: [], error: (e as Error).message });
    }
  }
  return out;
}

/** every preset (built-in, library, project); later ones of the same id replace earlier ones */
export function listGradePresets(projectFile?: string): GradePresetEntry[] {
  const byId = new Map<string, GradePresetEntry>();
  for (const p of GRADE_PRESETS) byId.set(p.id, { ...p, where: 'builtin' });
  for (const p of readDir(libraryDir(), 'library')) byId.set(p.id, p);
  if (projectFile) for (const p of readDir(projectDir(projectFile), 'project')) byId.set(p.id, p);
  return [...byId.values()];
}

export function findGradePreset(id: string, projectFile?: string): GradePresetEntry | undefined {
  return listGradePresets(projectFile).find((p) => p.id === id);
}

/** Write a preset file (project: grades/ next to the project; library: $AVE_GRADE_DIR). */
export function saveGradePreset(o: { id: string; name?: string; description?: string; category?: string; grade: unknown[]; where: 'project' | 'library'; projectFile?: string; overwrite?: boolean }): string {
  if (!ID_RE.test(o.id)) throw new Error(`preset id "${o.id}": letters, digits, . _ - (up to 64)`);
  const problem = gradeProblem(o.grade);
  if (problem) throw new Error(problem);
  const dir = o.where === 'library' ? libraryDir() : o.projectFile ? projectDir(o.projectFile) : null;
  if (!dir) throw new Error(o.where === 'library' ? 'no preset library: set AVE_GRADE_DIR to a folder' : 'no project to save next to');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${o.id}.json`);
  if (fs.existsSync(file) && !o.overwrite) throw new Error(`${file} exists (overwrite it explicitly)`);
  // one layer per line: readable and diff-friendly
  const body = `{\n  "name": ${JSON.stringify(o.name ?? o.id)},\n  "description": ${JSON.stringify(o.description ?? '')},\n  "category": ${JSON.stringify(o.category ?? 'look')},\n  "grade": [\n${(o.grade as unknown[]).map((l) => `    ${JSON.stringify(l)}`).join(',\n')}\n  ]\n}\n`;
  fs.writeFileSync(file, body);
  return file;
}

// ------------------------------------------------------------------ the editor's API
const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

/** /api/grade-presets: GET the list; POST { id, name, description, category, grade, where, overwrite } saves one. False: not ours. */
export async function handleGradePresets(req: http.IncomingMessage, res: http.ServerResponse, p: string, projectFile: string): Promise<boolean> {
  if (p !== '/api/grade-presets') return false;
  if (req.method === 'GET') {
    json(res, 200, { items: listGradePresets(projectFile).map(({ file: _f, ...x }) => x), library: libraryDir() });
    return true;
  }
  if (req.method === 'POST') {
    try {
      const b = await readBody(req);
      const file = saveGradePreset({ ...b, where: b.where === 'library' ? 'library' : 'project', projectFile });
      json(res, 200, { ok: true, file, items: listGradePresets(projectFile).map(({ file: _f, ...x }) => x) });
    } catch (e) {
      json(res, 422, { error: (e as Error).message });
    }
    return true;
  }
  return false;
}
