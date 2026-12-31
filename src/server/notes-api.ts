// Preview server REST API & disk persistence for review annotation sidecar notes.
// Never mutates `project.json`: stores notes in `<project-basename>.notes.json` and
// revision snapshot metadata in sibling `.ave-notes/`.
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import {
  addNote,
  createEmptyNotesFile,
  deleteNote,
  filterNotes,
  notesMetaDirFor,
  notesPathFor,
  parseNotesFile,
  relocateNotes,
  serializeNotesFile,
  updateNote,
  type InkStroke,
  type NoteAuthor,
  type NotesFile,
  type NoteStatus,
  type UpdateNotePatch,
} from '../core/notes.ts';
import type { RProject } from '../core/types.ts';
import { writeAtomic } from './editor.ts';

export interface RevisionSnapshotItem {
  noteId: string;
  time: number;
  until?: number;
  clipId?: string;
  status: NoteStatus;
  noteRenderRev: number;
  beforeImg?: string;
  beforeExists?: boolean;
  afterImg?: string;
  afterExists?: boolean;
}

export interface RevisionSnapshotMeta {
  version: 1;
  projectFile: string;
  prevRenderRev: number;
  renderRev: number;
  bumpedAt: string;
  counts: {
    total: number;
    open: number;
    answered: number;
    resolved: number;
  };
  snapshots: RevisionSnapshotItem[];
}

export interface BumpResult {
  notesFilePath: string;
  prevRenderRev: number;
  renderRev: number;
  metaDir: string;
  snapshotFile: string;
  revisionsFile: string;
  snapshot: RevisionSnapshotMeta;
  notesFile: NotesFile;
}

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};

export function readNotesFile(projectFile: string): { path: string; exists: boolean; data: NotesFile } {
  const absProject = path.resolve(projectFile);
  const filePath = notesPathFor(absProject);
  if (!fs.existsSync(filePath)) {
    return { path: filePath, exists: false, data: createEmptyNotesFile(1) };
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return { path: filePath, exists: true, data: parseNotesFile(raw) };
}

export function writeNotesFile(projectFile: string, data: NotesFile): string {
  const absProject = path.resolve(projectFile);
  const filePath = notesPathFor(absProject);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  writeAtomic(filePath, serializeNotesFile(data));
  return filePath;
}

/** Normalize an image path stored in a note relative to the project folder when inside it. */
export function normalizeNoteImagePath(projectFile: string, imgPath: string): string {
  const trimmed = imgPath.trim();
  if (!trimmed) return '';
  const projectDir = path.dirname(path.resolve(projectFile));
  const abs = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(projectDir, trimmed);
  const rel = path.relative(projectDir, abs);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return abs.replace(/\\/g, '/');
}

function resolveExistingImage(projectFile: string, imgPath: string | undefined): { resolved: string; exists: boolean } | null {
  if (!imgPath) return null;
  const projectDir = path.dirname(path.resolve(projectFile));
  const resolved = path.isAbsolute(imgPath) ? path.resolve(imgPath) : path.resolve(projectDir, imgPath);
  return { resolved, exists: fs.existsSync(resolved) && fs.statSync(resolved).isFile() };
}

/**
 * Increment `renderRev` in the sidecar notes file and write snapshot metadata for
 * before/after images into sibling `.ave-notes/` directory.
 */
export function bumpRenderRev(projectFile: string, resolvedProject?: RProject, now = new Date().toISOString()): BumpResult {
  const absProject = path.resolve(projectFile);
  const loaded = readNotesFile(absProject);
  const current = resolvedProject ? relocateNotes(loaded.data, resolvedProject, now).notesFile : loaded.data;

  const prevRenderRev = current.renderRev;
  const renderRev = prevRenderRev + 1;
  const nextNotesFile: NotesFile = {
    version: 1,
    renderRev,
    notes: current.notes,
  };

  const metaDir = notesMetaDirFor(absProject);
  fs.mkdirSync(metaDir, { recursive: true });

  const snapshots: RevisionSnapshotItem[] = nextNotesFile.notes.map((n) => {
    const before = resolveExistingImage(absProject, n.beforeImg);
    const after = resolveExistingImage(absProject, n.afterImg);
    return {
      noteId: n.id,
      time: n.time,
      ...(n.until !== undefined ? { until: n.until } : {}),
      ...(n.clipId ? { clipId: n.clipId } : {}),
      status: n.status,
      noteRenderRev: n.renderRev,
      ...(n.beforeImg ? { beforeImg: n.beforeImg, beforeExists: before?.exists ?? false } : {}),
      ...(n.afterImg ? { afterImg: n.afterImg, afterExists: after?.exists ?? false } : {}),
    };
  });

  const snapshot: RevisionSnapshotMeta = {
    version: 1,
    projectFile: path.basename(absProject),
    prevRenderRev,
    renderRev,
    bumpedAt: now,
    counts: {
      total: nextNotesFile.notes.length,
      open: nextNotesFile.notes.filter((n) => n.status === 'open').length,
      answered: nextNotesFile.notes.filter((n) => n.status === 'answered').length,
      resolved: nextNotesFile.notes.filter((n) => n.status === 'resolved').length,
    },
    snapshots,
  };

  const snapshotFile = path.join(metaDir, `rev-${renderRev}.json`);
  writeAtomic(snapshotFile, JSON.stringify(snapshot, null, 2) + '\n');

  const revisionsFile = path.join(metaDir, 'revisions.json');
  let history: Array<{ renderRev: number; prevRenderRev: number; bumpedAt: string; snapshotFile: string; counts: RevisionSnapshotMeta['counts'] }> = [];
  if (fs.existsSync(revisionsFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(revisionsFile, 'utf8'));
      if (Array.isArray(parsed?.revisions)) history = parsed.revisions;
    } catch {
      /* reset corrupt index */
    }
  }
  history.push({
    renderRev,
    prevRenderRev,
    bumpedAt: now,
    snapshotFile: path.basename(snapshotFile),
    counts: snapshot.counts,
  });
  writeAtomic(revisionsFile, JSON.stringify({ version: 1, projectFile: path.basename(absProject), revisions: history }, null, 2) + '\n');

  const notesFilePath = writeNotesFile(absProject, nextNotesFile);

  return {
    notesFilePath,
    prevRenderRev,
    renderRev,
    metaDir,
    snapshotFile,
    revisionsFile,
    snapshot,
    notesFile: nextNotesFile,
  };
}

function sendJson(res: http.ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

export interface NotesApiOptions {
  projectFile: string;
  project?: RProject;
  broadcast?: (event: string, data: unknown) => void;
}

/**
 * Handle `/api/notes` REST endpoints on the preview server.
 * Supports:
 *   GET    /api/notes[?status=open|answered|resolved|all]
 *   POST   /api/notes
 *   POST   /api/notes/bump
 *   PATCH  /api/notes[/:id]
 *   DELETE /api/notes[/:id]
 *   GET    /api/notes/image?path=...
 */
export async function handleNotesApi(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  opts: NotesApiOptions,
): Promise<boolean> {
  if (pathname !== '/api/notes' && !pathname.startsWith('/api/notes/')) {
    return false;
  }

  const url = new URL(req.url ?? pathname, 'http://x');
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    // Serve before/after thumbnail image safely from project directory or `.ave-notes/`
    if (method === 'GET' && pathname === '/api/notes/image') {
      const rel = url.searchParams.get('path') ?? '';
      if (!rel) return sendJson(res, 400, { ok: false, error: 'missing path parameter' }), true;
      const projectDir = path.dirname(path.resolve(opts.projectFile));
      const metaDir = path.resolve(notesMetaDirFor(opts.projectFile));
      const target = path.isAbsolute(rel) ? path.resolve(rel) : path.resolve(projectDir, rel);
      const isInside = (root: string) => {
        const r = path.relative(root, target);
        return !r.startsWith('..') && !path.isAbsolute(r);
      };
      if (!isInside(projectDir) && !isInside(metaDir)) {
        return sendJson(res, 403, { ok: false, error: 'image path must be inside the project folder' }), true;
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return sendJson(res, 404, { ok: false, error: `image not found: ${rel}` }), true;
      }
      const ext = path.extname(target).toLowerCase();
      const mime = IMAGE_MIME[ext];
      if (!mime) {
        return sendJson(res, 415, { ok: false, error: `unsupported image format: ${ext || '(none)'}` }), true;
      }
      const buf = fs.readFileSync(target);
      res.writeHead(200, { 'content-type': mime, 'content-length': String(buf.length), 'cache-control': 'no-cache' });
      res.end(buf);
      return true;
    }

    // GET /api/notes
    if (method === 'GET' && pathname === '/api/notes') {
      const loaded = readNotesFile(opts.projectFile);
      let data = loaded.data;
      let relocated: ReturnType<typeof relocateNotes>['relocated'] = [];
      let orphaned: string[] = [];
      if (opts.project) {
        const reloc = relocateNotes(data, opts.project);
        data = reloc.notesFile;
        relocated = reloc.relocated;
        orphaned = reloc.orphaned;
        if (reloc.changed && loaded.exists) {
          writeNotesFile(opts.projectFile, data);
        }
      }
      const statusParam = url.searchParams.get('status') as NoteStatus | 'all' | null;
      if (statusParam && !['open', 'answered', 'resolved', 'all'].includes(statusParam)) {
        return sendJson(res, 400, { ok: false, error: `invalid status "${statusParam}"` }), true;
      }
      const notes = statusParam ? filterNotes(data, { status: statusParam }) : data.notes;
      return (
        sendJson(res, 200, {
          ok: true,
          path: loaded.path,
          version: data.version,
          renderRev: data.renderRev,
          notes,
          relocated,
          orphaned,
        }),
        true
      );
    }

    // POST /api/notes/bump
    if (method === 'POST' && pathname === '/api/notes/bump') {
      const result = bumpRenderRev(opts.projectFile, opts.project);
      opts.broadcast?.('notes', { action: 'bump', renderRev: result.renderRev });
      return (
        sendJson(res, 200, {
          ok: true,
          prevRenderRev: result.prevRenderRev,
          renderRev: result.renderRev,
          metaDir: result.metaDir,
          snapshotFile: result.snapshotFile,
          snapshot: result.snapshot,
          notes: result.notesFile.notes,
        }),
        true
      );
    }

    // POST /api/notes
    if (method === 'POST' && pathname === '/api/notes') {
      const body = await readJsonBody(req);
      const loaded = readNotesFile(opts.projectFile);
      const base = opts.project ? relocateNotes(loaded.data, opts.project).notesFile : loaded.data;
      const beforeImg = typeof body.beforeImg === 'string' && body.beforeImg.trim() ? normalizeNoteImagePath(opts.projectFile, body.beforeImg) : undefined;
      const afterImg = typeof body.afterImg === 'string' && body.afterImg.trim() ? normalizeNoteImagePath(opts.projectFile, body.afterImg) : undefined;
      const { notesFile, note } = addNote(
        base,
        {
          id: typeof body.id === 'string' ? body.id : undefined,
          clipId: typeof body.clipId === 'string' && body.clipId.trim() ? body.clipId.trim() : undefined,
          clipLocalTime: typeof body.clipLocalTime === 'number' ? body.clipLocalTime : undefined,
          time: Number(body.time),
          until: body.until !== undefined && body.until !== null ? Number(body.until) : undefined,
          ink: body.ink as InkStroke[] | undefined,
          text: typeof body.text === 'string' ? body.text : '',
          author: (body.author as NoteAuthor | undefined) ?? 'human',
          beforeImg,
          afterImg,
        },
        opts.project,
      );
      writeNotesFile(opts.projectFile, notesFile);
      opts.broadcast?.('notes', { action: 'add', id: note.id, renderRev: notesFile.renderRev });
      return sendJson(res, 201, { ok: true, note, renderRev: notesFile.renderRev, notes: notesFile.notes }), true;
    }

    // PATCH /api/notes or PATCH /api/notes/:id
    if (method === 'PATCH') {
      const m = /^\/api\/notes(?:\/([^/]+))?$/.exec(pathname);
      if (!m) return false;
      const body = await readJsonBody(req);
      const noteId = m[1] ? decodeURIComponent(m[1]) : typeof body.id === 'string' ? body.id : '';
      if (!noteId) return sendJson(res, 400, { ok: false, error: 'missing note id' }), true;
      const loaded = readNotesFile(opts.projectFile);
      if (!loaded.data.notes.some((n) => n.id === noteId)) {
        return sendJson(res, 404, { ok: false, error: `note not found: ${noteId}` }), true;
      }
      const patch: UpdateNotePatch = {};
      if ('text' in body && typeof body.text === 'string') patch.text = body.text;
      if ('status' in body && typeof body.status === 'string') patch.status = body.status as NoteStatus;
      if ('author' in body && typeof body.author === 'string') patch.author = body.author as NoteAuthor;
      if ('answer' in body) patch.answer = body.answer === null ? null : String(body.answer);
      if ('time' in body && body.time !== undefined) patch.time = Number(body.time);
      if ('until' in body) patch.until = body.until === null ? null : Number(body.until);
      if ('clipId' in body) patch.clipId = body.clipId === null || body.clipId === '' ? null : String(body.clipId);
      if ('clipLocalTime' in body) patch.clipLocalTime = body.clipLocalTime === null ? null : Number(body.clipLocalTime);
      if ('ink' in body) patch.ink = body.ink === null ? null : (body.ink as InkStroke[]);
      if ('beforeImg' in body) {
        patch.beforeImg = body.beforeImg === null || body.beforeImg === '' ? null : normalizeNoteImagePath(opts.projectFile, String(body.beforeImg));
      }
      if ('afterImg' in body) {
        patch.afterImg = body.afterImg === null || body.afterImg === '' ? null : normalizeNoteImagePath(opts.projectFile, String(body.afterImg));
      }
      if ('orphaned' in body && typeof body.orphaned === 'boolean') patch.orphaned = body.orphaned;

      const { notesFile, note } = updateNote(loaded.data, noteId, patch, opts.project);
      writeNotesFile(opts.projectFile, notesFile);
      opts.broadcast?.('notes', { action: 'update', id: note.id, renderRev: notesFile.renderRev });
      return sendJson(res, 200, { ok: true, note, renderRev: notesFile.renderRev, notes: notesFile.notes }), true;
    }

    // DELETE /api/notes or DELETE /api/notes/:id
    if (method === 'DELETE') {
      const m = /^\/api\/notes(?:\/([^/]+))?$/.exec(pathname);
      if (!m) return false;
      let noteId = m[1] ? decodeURIComponent(m[1]) : url.searchParams.get('id') ?? '';
      if (!noteId) {
        const body = await readJsonBody(req).catch((): Record<string, unknown> => ({}));
        if (typeof body.id === 'string') noteId = body.id;
      }
      if (!noteId) return sendJson(res, 400, { ok: false, error: 'missing note id' }), true;
      const loaded = readNotesFile(opts.projectFile);
      const { notesFile, deleted } = deleteNote(loaded.data, noteId);
      if (!deleted) {
        return sendJson(res, 404, { ok: false, error: `note not found: ${noteId}` }), true;
      }
      writeNotesFile(opts.projectFile, notesFile);
      opts.broadcast?.('notes', { action: 'delete', id: noteId, renderRev: notesFile.renderRev });
      return sendJson(res, 200, { ok: true, deleted: noteId, renderRev: notesFile.renderRev, notes: notesFile.notes }), true;
    }

    return sendJson(res, 405, { ok: false, error: `method ${method} not allowed on ${pathname}` }), true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = /not found/i.test(msg) ? 404 : 400;
    return sendJson(res, code, { ok: false, error: msg }), true;
  }
}
