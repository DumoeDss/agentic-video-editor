// The editor's write path. Every edit from the web page is a rewrite of the project file: the ops
// are applied as minimal text edits (src/core/edit-ops.ts), the result is validated exactly like a
// file on disk, and only a valid project is written (atomically: temp file + rename). Undo/redo
// replay the stored text (or, when the file changed on disk meanwhile, the inverse ops). The mix
// service renders what the mixer shows — including edits still being dragged and monitor-only
// solo/mute — with the same code as `ave render`.
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { applyEdits, changesOf, EditError, locate, replayChanges, type Change, type EditOp, type SourceOp } from '../core/edit-ops.ts';
import { valueAt } from '../core/jsonc-edit.ts';
import { loadProject, type LoadResult } from './project-loader.ts';
import { assetPeaks, monitorMix, wavFromFloat, audioKey } from './audio.ts';
import { cacheSubdir } from './paths.ts';
import { sha1 } from './probe.ts';
import { handleComponents } from './components.ts';
import { handleGradePresets } from './grade-presets.ts';
import { handleNewProject } from './new-project.ts';
import { handleLyricParts } from './lyric-parts-api.ts';
import type { RProject } from '../core/types.ts';

interface Entry {
  label: string;
  before: string;
  after: string;
  forward: SourceOp[];
  inverse: SourceOp[];
  /** per op: the value at its path before and after (for undo/redo on a file changed meanwhile) */
  changes: Change[];
}

export interface EditorHost {
  projectFile: string;
  /** a validated project was written: adopt it (and its file signature) without a reload */
  /** `client`: the page that wrote it (x-ave-client header), echoed to every page */
  adopt(load: LoadResult, label: string, client?: string): number;
  log(msg: string): void;
}

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function readBodyJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((res, rej) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        res(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        rej(e);
      }
    });
    req.on('error', rej);
  });
}

/** Write a file atomically next to itself (temp + rename); falls back to an in-place write if rename is refused. */
export function writeAtomic(file: string, text: string | Buffer): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, text);
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, text);
    fs.rmSync(tmp, { force: true });
  }
}

/** Monitor-only state (never written): solo / mute per track. */
export interface Monitor {
  solo?: string[];
  mute?: string[];
}

function applyMonitor(p: RProject, m: Monitor | undefined): RProject {
  if (!m || (!m.solo?.length && !m.mute?.length)) return p;
  const solo = new Set(m.solo ?? []);
  const mute = new Set(m.mute ?? []);
  return { ...p, tracks: p.tracks.map((t) => ((solo.size && !solo.has(t.id)) || mute.has(t.id) ? { ...t, muted: true } : t)) as RProject['tracks'] };
}

export function createEditor(host: EditorHost) {
  const file = host.projectFile;
  const undo: Entry[] = [];
  const redo: Entry[] = [];
  const read = () => fs.readFileSync(file, 'utf8');
  const mixes = new Map<string, Promise<unknown>>();

  async function validate(text: string): Promise<LoadResult> {
    const load = await loadProject(file, [], text);
    if (!load.ok || !load.project) {
      const errors = load.issues.filter((i) => i.severity === 'error');
      throw Object.assign(new EditError(`the edit would make the project invalid: ${errors[0]?.message ?? 'unknown error'}`), { issues: errors });
    }
    return load;
  }

  async function commit(text: string, label: string, client?: string): Promise<LoadResult & { rev: number }> {
    const load = await validate(text);
    writeAtomic(file, text);
    const rev = host.adopt(load, label, client);
    return { ...load, rev };
  }

  const state = () => ({ undo: undo.length ? undo[undo.length - 1].label : null, redo: redo.length ? redo[redo.length - 1].label : null });

  async function edit(body: { ops: EditOp[]; label?: string }, client?: string) {
    const before = read();
    const r = applyEdits(before, body.ops ?? []);
    if (r.text === before) return { changed: false, notes: r.notes, history: state() };
    const label = body.label ?? 'edit';
    const load = await commit(r.text, label, client);
    undo.push({ label, before, after: r.text, forward: r.forward, inverse: r.inverse, changes: changesOf(before, r.forward) });
    if (undo.length > 200) undo.shift();
    redo.length = 0;
    return { changed: true, rev: load.rev, notes: r.notes, project: load.project, issues: load.issues, history: state() };
  }

  /**
   * Step through history. When the file is exactly as this edit left it, its previous bytes come
   * back. When it changed on disk since (another program, the agent), the edit is reverted change by
   * change, and only where the file still holds what the edit wrote — down to single keyframes and
   * fields; anything changed meanwhile is a conflict: nothing is written and the history is cleared.
   */
  async function step(dir: 'undo' | 'redo', client?: string) {
    const from = dir === 'undo' ? undo : redo;
    const to = dir === 'undo' ? redo : undo;
    const e = from[from.length - 1];
    if (!e) throw new EditError(`nothing to ${dir}`);
    const cur = read();
    let text: string;
    if (cur === (dir === 'undo' ? e.after : e.before)) text = dir === 'undo' ? e.before : e.after;
    else {
      try {
        text = replayChanges(cur, e.changes, dir);
      } catch (err) {
        undo.length = 0;
        redo.length = 0;
        throw new EditError(
          `cannot ${dir} "${e.label}": ${(err as Error).message}. The file on disk is unchanged; the undo history was cleared because it no longer matches the file.`,
          409,
        );
      }
    }
    const load = await commit(text, `${dir} ${e.label}`, client);
    from.pop();
    // the entry moves to the other stack, in terms of what is on disk now
    to.push(dir === 'undo' ? { ...e, before: text, after: cur } : { ...e, before: cur, after: text });
    return { rev: load.rev, project: load.project, issues: load.issues, label: e.label, history: state() };
  }

  /** The mix of the project as the editor shows it: plus draft ops (not saved) and monitor solo/mute. */
  async function mix(body: { draft?: EditOp[]; monitor?: Monitor }) {
    let text = read();
    if (body.draft?.length) text = applyEdits(text, body.draft).text;
    const load = await loadProject(file, [], text);
    if (!load.project) throw Object.assign(new EditError('the draft is not a valid project'), { issues: load.issues.filter((i) => i.severity === 'error') });
    const p = applyMonitor(load.project, body.monitor);
    const key = audioKey(p, 0, p.frameCount, 'monitor');
    let pr = mixes.get(key);
    if (!pr) {
      pr = (async () => {
        const m = await monitorMix(p);
        if (!m) return { silent: true };
        const wav = path.join(cacheSubdir('audio'), `monitor-${key}.wav`);
        if (!fs.existsSync(wav)) writeAtomic(wav, wavFromFloat(m.samples));
        const { samples: _s, ...rest } = m;
        return { wav: `/api/monitorwav/${key}`, ...rest };
      })();
      mixes.set(key, pr);
      if (mixes.size > 40) mixes.delete(mixes.keys().next().value as string);
      pr.catch(() => mixes.delete(key));
    }
    return pr;
  }

  /** Routes under /api/edit, /api/undo, /api/redo, /api/mix, /api/monitorwav, /api/peaks. Returns false if not ours. */
  async function handle(req: http.IncomingMessage, res: http.ServerResponse, p: string, project: RProject | undefined): Promise<boolean> {
    try {
      const client = typeof req.headers['x-ave-client'] === 'string' ? req.headers['x-ave-client'] : undefined;
      if (req.method === 'POST' && p === '/api/edit') return json(res, 200, await edit(await readBodyJson(req), client)), true;
      if (req.method === 'POST' && (p === '/api/undo' || p === '/api/redo')) return json(res, 200, await step(p === '/api/undo' ? 'undo' : 'redo', client)), true;
      if (req.method === 'GET' && p === '/api/history') return json(res, 200, state()), true;
      if (req.method === 'POST' && p === '/api/source') {
        // what is written at an (expanded) path, and where: the editor keeps "end-0.5" keys and styles intact
        const body = await readBodyJson(req);
        const text = read();
        const loc = locate(text, body.path);
        return json(res, 200, { value: valueAt(text, loc.path), location: loc }), true;
      }
      if (req.method === 'POST' && p === '/api/mix') return json(res, 200, await mix(await readBodyJson(req))), true;
      if (p.startsWith('/api/components') && (await handleComponents(req, res, p, file))) return true;
      if (p === '/api/grade-presets' && (await handleGradePresets(req, res, p, file))) return true;
      if (handleLyricParts(req, res, p)) return true;
      if ((p === '/api/templates' || p === '/api/new') && (await handleNewProject(req, res, p, file))) return true;
      let m = /^\/api\/monitorwav\/([0-9a-f]+)$/.exec(p);
      if (req.method === 'GET' && m) {
        const f = path.join(cacheSubdir('audio'), `monitor-${m[1]}.wav`);
        if (!fs.existsSync(f)) return json(res, 404, { error: 'no such mix' }), true;
        res.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'public, max-age=3600' });
        fs.createReadStream(f).pipe(res);
        return true;
      }
      if (req.method === 'POST' && p === '/api/upload') {
        // a media file dropped / picked in the page: saved next to the project (assets/), never overwriting
        const url = new URL(req.url ?? '/', 'http://x');
        const name = path.basename(url.searchParams.get('name') ?? '').replace(/[^\w.\- ]+/g, '_');
        const ext = path.extname(name).toLowerCase();
        const kind = /^\.(mp4|mov|m4v|webm|mkv)$/.test(ext) ? 'video' : /^\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(ext) ? 'image' : /^\.(wav|mp3|m4a|aac|flac|ogg|opus)$/.test(ext) ? 'audio' : ext === '.cube' ? 'lut' : null;
        if (!name || !kind) return json(res, 415, { error: `not a video, image, audio or .cube LUT file: ${name}` }), true;
        const dir = path.join(path.dirname(file), kind === 'lut' ? 'luts' : 'assets');
        fs.mkdirSync(dir, { recursive: true });
        let target = path.join(dir, name);
        for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${path.basename(name, ext)}-${i}${ext}`);
        await new Promise<void>((resolve, reject) => {
          const out = fs.createWriteStream(target);
          req.pipe(out);
          out.on('finish', () => resolve());
          out.on('error', reject);
          req.on('error', reject);
        });
        return json(res, 200, { src: path.relative(path.dirname(file), target).replace(/\\/g, '/'), kind }), true;
      }
      m = /^\/api\/peaks\/([0-9a-f]+)$/.exec(p);
      if (req.method === 'GET' && m) {
        const a = project?.assets[m[1]];
        if (!a || !a.hasAudio) return json(res, 404, { error: 'no audio asset' }), true;
        return json(res, 200, await assetPeaks(a)), true;
      }
    } catch (e) {
      const status = e instanceof EditError ? e.status : 500;
      if (status === 500) host.log(`editor error: ${(e as Error).stack ?? e}`);
      return json(res, status, { error: (e as Error).message, issues: (e as any).issues ?? [] }), true;
    }
    return false;
  }

  return { handle, edit, step, mix, history: state, hash: () => sha1(read()) };
}
