// Review annotation sidecar model (pure, browser + Node safe).
// Stores review notes in a sibling `<project-basename>.notes.json` file so `project.json` stays clean.
import { allClips } from './resolve.ts';
import type { RClip, RProject } from './types.ts';

export type NoteAuthor = 'human' | 'agent';
export type NoteStatus = 'open' | 'answered' | 'resolved';

export interface InkStroke {
  color: string;
  width: number;
  /** Normalized coordinates in [0, 1] x [0, 1] relative to the video frame. */
  points: Array<[number, number]>;
}

export interface ReviewNote {
  id: string;
  clipId?: string;
  clipLocalTime?: number;
  time: number;
  until?: number;
  ink?: InkStroke[];
  text: string;
  author: NoteAuthor;
  status: NoteStatus;
  answer?: string;
  renderRev: number;
  beforeImg?: string;
  afterImg?: string;
  orphaned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotesFile {
  version: 1;
  renderRev: number;
  notes: ReviewNote[];
}

export interface RelocatedEntry {
  id: string;
  clipId: string;
  fromTime: number;
  toTime: number;
  clamped?: boolean;
}

export interface RelocateResult {
  notesFile: NotesFile;
  relocated: RelocatedEntry[];
  orphaned: string[];
  restored: string[];
  changed: boolean;
}

export interface AddNoteInput {
  id?: string;
  clipId?: string;
  clipLocalTime?: number;
  time: number;
  until?: number;
  ink?: InkStroke[];
  text: string;
  author?: NoteAuthor;
  beforeImg?: string;
  afterImg?: string;
  now?: string;
}

export interface UpdateNotePatch {
  clipId?: string | null;
  clipLocalTime?: number | null;
  time?: number;
  until?: number | null;
  ink?: InkStroke[] | null;
  text?: string;
  author?: NoteAuthor;
  status?: NoteStatus;
  answer?: string | null;
  beforeImg?: string | null;
  afterImg?: string | null;
  orphaned?: boolean;
  now?: string;
}

const VALID_AUTHORS: ReadonlySet<string> = new Set<NoteAuthor>(['human', 'agent']);
const VALID_STATUSES: ReadonlySet<string> = new Set<NoteStatus>(['open', 'answered', 'resolved']);

export function roundNoteTime(t: number): number {
  return Math.round(t * 1000) / 1000;
}

/**
 * Sibling sidecar path for a project file:
 *   `film.json` -> `film.notes.json`
 *   `dir/film.jsonc` -> `dir/film.notes.json`
 */
export function notesPathFor(projectFile: string): string {
  if (/\.jsonc?$/i.test(projectFile)) {
    return projectFile.replace(/\.jsonc?$/i, '.notes.json');
  }
  return `${projectFile}.notes.json`;
}

/**
 * Sibling `.ave-notes` directory path next to a project file (pure string manipulation, preserves separator).
 */
export function notesMetaDirFor(projectFile: string): string {
  const lastSlash = Math.max(projectFile.lastIndexOf('/'), projectFile.lastIndexOf('\\'));
  if (lastSlash < 0) return '.ave-notes';
  const sep = projectFile[lastSlash];
  const dir = projectFile.slice(0, lastSlash);
  return `${dir}${sep}.ave-notes`;
}

export function createEmptyNotesFile(renderRev = 1): NotesFile {
  return {
    version: 1,
    renderRev: Math.max(1, Math.floor(renderRev)),
    notes: [],
  };
}

export function generateNoteId(existingIds?: Iterable<string>): string {
  const existing = new Set(existingIds ?? []);
  for (let i = 0; i < 64; i++) {
    let raw = '';
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      raw = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    } else {
      raw = (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 8);
    }
    const id = `n-${raw}`;
    if (!existing.has(id)) return id;
  }
  return `n-${Date.now().toString(36)}-${existing.size}`;
}

export function validateInkStrokes(raw: unknown): InkStroke[] {
  if (!Array.isArray(raw)) {
    throw new Error('ink must be an array of strokes');
  }
  const strokes: InkStroke[] = [];
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i];
    if (!s || typeof s !== 'object') {
      throw new Error(`ink[${i}] must be an object`);
    }
    const rec = s as Record<string, unknown>;
    const color = typeof rec.color === 'string' && rec.color.trim() ? rec.color.trim() : '#ff4d4f';
    const width = typeof rec.width === 'number' && Number.isFinite(rec.width) && rec.width > 0 ? rec.width : 3;
    if (!Array.isArray(rec.points) || rec.points.length === 0) {
      throw new Error(`ink[${i}].points must be a non-empty array of [x, y] pairs`);
    }
    const points: Array<[number, number]> = [];
    for (let j = 0; j < rec.points.length; j++) {
      const pt = rec.points[j];
      if (
        !Array.isArray(pt) ||
        pt.length !== 2 ||
        typeof pt[0] !== 'number' ||
        typeof pt[1] !== 'number' ||
        !Number.isFinite(pt[0]) ||
        !Number.isFinite(pt[1])
      ) {
        throw new Error(`ink[${i}].points[${j}] must be a [x, y] number pair`);
      }
      points.push([
        Math.round(Math.max(0, Math.min(1, pt[0])) * 10000) / 10000,
        Math.round(Math.max(0, Math.min(1, pt[1])) * 10000) / 10000,
      ]);
    }
    strokes.push({ color, width, points });
  }
  return strokes;
}

export function parseNotesFile(raw: unknown): NotesFile {
  if (!raw || typeof raw !== 'object') {
    throw new Error('notes file must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`unsupported notes file version: ${String(obj.version)} (expected 1)`);
  }
  const renderRev =
    typeof obj.renderRev === 'number' && Number.isInteger(obj.renderRev) && obj.renderRev >= 1
      ? obj.renderRev
      : 1;
  if (!Array.isArray(obj.notes)) {
    throw new Error('notes file "notes" must be an array');
  }
  const notes: ReviewNote[] = obj.notes.map((entry, i) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`notes[${i}] must be an object`);
    }
    const n = entry as Record<string, unknown>;
    if (typeof n.id !== 'string' || !n.id.trim()) {
      throw new Error(`notes[${i}].id must be a non-empty string`);
    }
    if (typeof n.time !== 'number' || !Number.isFinite(n.time) || n.time < 0) {
      throw new Error(`notes[${i}].time must be a non-negative number`);
    }
    const text = typeof n.text === 'string' ? n.text : '';
    const author: NoteAuthor =
      typeof n.author === 'string' && VALID_AUTHORS.has(n.author) ? (n.author as NoteAuthor) : 'human';
    const status: NoteStatus =
      typeof n.status === 'string' && VALID_STATUSES.has(n.status) ? (n.status as NoteStatus) : 'open';
    const noteRenderRev =
      typeof n.renderRev === 'number' && Number.isInteger(n.renderRev) && n.renderRev >= 1
        ? n.renderRev
        : renderRev;
    const now = new Date().toISOString();
    const note: ReviewNote = {
      id: n.id,
      time: roundNoteTime(n.time),
      text,
      author,
      status,
      renderRev: noteRenderRev,
      createdAt: typeof n.createdAt === 'string' ? n.createdAt : now,
      updatedAt: typeof n.updatedAt === 'string' ? n.updatedAt : now,
    };
    if (typeof n.clipId === 'string' && n.clipId.trim()) note.clipId = n.clipId;
    if (typeof n.clipLocalTime === 'number' && Number.isFinite(n.clipLocalTime)) {
      note.clipLocalTime = roundNoteTime(n.clipLocalTime);
    }
    if (typeof n.until === 'number' && Number.isFinite(n.until) && n.until >= note.time) {
      note.until = roundNoteTime(n.until);
    }
    if (n.ink !== undefined) note.ink = validateInkStrokes(n.ink);
    if (typeof n.answer === 'string') note.answer = n.answer;
    if (typeof n.beforeImg === 'string' && n.beforeImg) note.beforeImg = n.beforeImg;
    if (typeof n.afterImg === 'string' && n.afterImg) note.afterImg = n.afterImg;
    if (n.orphaned === true) note.orphaned = true;
    return note;
  });
  return { version: 1, renderRev, notes };
}

export function serializeNotesFile(data: NotesFile): string {
  return JSON.stringify(data, null, 2) + '\n';
}

function indexProjectClips(project: RProject): Map<string, RClip> {
  const map = new Map<string, RClip>();
  for (const { clip } of allClips(project)) {
    if (!map.has(clip.id)) map.set(clip.id, clip);
  }
  return map;
}

/**
 * Recalculate clip-bound review note timestamps against the current resolved project.
 * - When a referenced clip moves or is trimmed, updates `note.time` from `clip.start + clipLocalTime`
 *   (clamping onto `[clip.start, clip.end]` if the clip was trimmed shorter).
 * - When a referenced clip has been deleted, marks `note.orphaned = true`.
 * - Pure: returns a new NotesFile without mutating the input.
 */
export function relocateNotes(
  notesFile: NotesFile,
  resolvedProject: RProject,
  now = new Date().toISOString(),
): RelocateResult {
  const clips = indexProjectClips(resolvedProject);
  const relocated: RelocatedEntry[] = [];
  const orphaned: string[] = [];
  const restored: string[] = [];
  let changed = false;

  const nextNotes: ReviewNote[] = notesFile.notes.map((orig) => {
    if (!orig.clipId) return { ...orig };

    const clip = clips.get(orig.clipId);
    if (!clip) {
      orphaned.push(orig.id);
      if (orig.orphaned === true) return { ...orig };
      changed = true;
      return { ...orig, orphaned: true, updatedAt: now };
    }

    const next: ReviewNote = { ...orig };
    let noteChanged = false;

    if (next.orphaned) {
      delete next.orphaned;
      restored.push(orig.id);
      noteChanged = true;
    }

    let localTime = orig.clipLocalTime;
    if (typeof localTime !== 'number' || !Number.isFinite(localTime)) {
      localTime = roundNoteTime(orig.time - clip.start);
      next.clipLocalTime = localTime;
      noteChanged = true;
    }

    const rawTime = clip.start + localTime;
    const clampedTime = Math.max(clip.start, Math.min(clip.end, rawTime));
    const clamped = Math.abs(clampedTime - rawTime) > 1e-4;
    const newTime = roundNoteTime(clampedTime);

    if (Math.abs(newTime - orig.time) > 1e-4) {
      const delta = newTime - orig.time;
      relocated.push({
        id: orig.id,
        clipId: orig.clipId,
        fromTime: orig.time,
        toTime: newTime,
        ...(clamped ? { clamped: true } : {}),
      });
      next.time = newTime;
      if (typeof orig.until === 'number') {
        let nextUntil = roundNoteTime(Math.max(newTime, orig.until + delta));
        if (clamped && nextUntil > clip.end) {
          nextUntil = roundNoteTime(Math.max(newTime, clip.end));
        }
        next.until = nextUntil;
      }
      noteChanged = true;
    }

    if (noteChanged) {
      next.updatedAt = now;
      changed = true;
    }
    return next;
  });

  return {
    notesFile: {
      version: 1,
      renderRev: notesFile.renderRev,
      notes: nextNotes,
    },
    relocated,
    orphaned,
    restored,
    changed,
  };
}

export function addNote(
  notesFile: NotesFile,
  input: AddNoteInput,
  resolvedProject?: RProject,
): { notesFile: NotesFile; note: ReviewNote } {
  if (typeof input.time !== 'number' || !Number.isFinite(input.time) || input.time < 0) {
    throw new Error('note time must be a non-negative finite number');
  }
  const time = roundNoteTime(input.time);
  let until: number | undefined;
  if (input.until !== undefined) {
    if (typeof input.until !== 'number' || !Number.isFinite(input.until) || input.until < time) {
      throw new Error('note until must be a finite number >= time');
    }
    until = roundNoteTime(input.until);
  }
  const ink = input.ink && input.ink.length > 0 ? validateInkStrokes(input.ink) : undefined;
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text && !ink?.length) {
    throw new Error('note requires non-empty text or at least one ink stroke');
  }
  const author: NoteAuthor = input.author ?? 'human';
  if (!VALID_AUTHORS.has(author)) {
    throw new Error(`invalid author "${String(author)}" (expected "human" or "agent")`);
  }

  let clipLocalTime =
    typeof input.clipLocalTime === 'number' && Number.isFinite(input.clipLocalTime)
      ? roundNoteTime(input.clipLocalTime)
      : undefined;
  if (input.clipId && clipLocalTime === undefined && resolvedProject) {
    const clip = indexProjectClips(resolvedProject).get(input.clipId);
    if (clip) {
      clipLocalTime = roundNoteTime(time - clip.start);
    }
  }

  const now = input.now ?? new Date().toISOString();
  const id = input.id?.trim() || generateNoteId(notesFile.notes.map((n) => n.id));
  if (notesFile.notes.some((n) => n.id === id)) {
    throw new Error(`note id already exists: ${id}`);
  }

  const note: ReviewNote = {
    id,
    ...(input.clipId ? { clipId: input.clipId } : {}),
    ...(clipLocalTime !== undefined ? { clipLocalTime } : {}),
    time,
    ...(until !== undefined ? { until } : {}),
    ...(ink ? { ink } : {}),
    text,
    author,
    status: 'open',
    renderRev: notesFile.renderRev,
    ...(input.beforeImg ? { beforeImg: input.beforeImg } : {}),
    ...(input.afterImg ? { afterImg: input.afterImg } : {}),
    createdAt: now,
    updatedAt: now,
  };

  return {
    notesFile: {
      version: 1,
      renderRev: notesFile.renderRev,
      notes: [...notesFile.notes, note],
    },
    note,
  };
}

export function answerNote(
  notesFile: NotesFile,
  noteId: string,
  opts: { text: string; afterImg?: string; now?: string },
): { notesFile: NotesFile; note: ReviewNote } {
  const answer = typeof opts.text === 'string' ? opts.text.trim() : '';
  if (!answer) throw new Error('answer text must be non-empty');
  return updateNote(notesFile, noteId, {
    answer,
    status: 'answered',
    ...(opts.afterImg ? { afterImg: opts.afterImg } : {}),
    now: opts.now,
  });
}

export function resolveNote(
  notesFile: NotesFile,
  noteId: string,
  now?: string,
): { notesFile: NotesFile; note: ReviewNote } {
  return updateNote(notesFile, noteId, { status: 'resolved', now });
}

export function updateNote(
  notesFile: NotesFile,
  noteId: string,
  patch: UpdateNotePatch,
  resolvedProject?: RProject,
): { notesFile: NotesFile; note: ReviewNote } {
  const idx = notesFile.notes.findIndex((n) => n.id === noteId);
  if (idx < 0) {
    throw new Error(`note not found: ${noteId}`);
  }
  const prev = notesFile.notes[idx];
  const next: ReviewNote = { ...prev };

  if (patch.time !== undefined) {
    if (typeof patch.time !== 'number' || !Number.isFinite(patch.time) || patch.time < 0) {
      throw new Error('note time must be a non-negative finite number');
    }
    next.time = roundNoteTime(patch.time);
  }
  if (patch.until === null) {
    delete next.until;
  } else if (patch.until !== undefined) {
    if (typeof patch.until !== 'number' || !Number.isFinite(patch.until) || patch.until < next.time) {
      throw new Error('note until must be a finite number >= time');
    }
    next.until = roundNoteTime(patch.until);
  }
  if (patch.clipId === null) {
    delete next.clipId;
    delete next.clipLocalTime;
    delete next.orphaned;
  } else if (patch.clipId !== undefined) {
    next.clipId = patch.clipId;
    delete next.orphaned;
    if (patch.clipLocalTime === undefined && resolvedProject) {
      const clip = indexProjectClips(resolvedProject).get(patch.clipId);
      if (clip) next.clipLocalTime = roundNoteTime(next.time - clip.start);
    }
  }
  if (patch.clipLocalTime === null) {
    delete next.clipLocalTime;
  } else if (patch.clipLocalTime !== undefined) {
    if (typeof patch.clipLocalTime !== 'number' || !Number.isFinite(patch.clipLocalTime)) {
      throw new Error('clipLocalTime must be a finite number');
    }
    next.clipLocalTime = roundNoteTime(patch.clipLocalTime);
  }
  if (patch.ink === null) {
    delete next.ink;
  } else if (patch.ink !== undefined) {
    const strokes = validateInkStrokes(patch.ink);
    if (strokes.length) next.ink = strokes;
    else delete next.ink;
  }
  if (patch.text !== undefined) {
    next.text = patch.text.trim();
  }
  if (patch.author !== undefined) {
    if (!VALID_AUTHORS.has(patch.author)) throw new Error(`invalid author "${String(patch.author)}"`);
    next.author = patch.author;
  }
  if (patch.status !== undefined) {
    if (!VALID_STATUSES.has(patch.status)) throw new Error(`invalid status "${String(patch.status)}"`);
    next.status = patch.status;
  }
  if (patch.answer === null) {
    delete next.answer;
  } else if (patch.answer !== undefined) {
    next.answer = patch.answer.trim();
  }
  if (patch.beforeImg === null) {
    delete next.beforeImg;
  } else if (patch.beforeImg !== undefined) {
    if (patch.beforeImg) next.beforeImg = patch.beforeImg;
    else delete next.beforeImg;
  }
  if (patch.afterImg === null) {
    delete next.afterImg;
  } else if (patch.afterImg !== undefined) {
    if (patch.afterImg) next.afterImg = patch.afterImg;
    else delete next.afterImg;
  }
  if (patch.orphaned !== undefined) {
    if (patch.orphaned) next.orphaned = true;
    else delete next.orphaned;
  }

  next.updatedAt = patch.now ?? new Date().toISOString();

  const notes = notesFile.notes.slice();
  notes[idx] = next;
  return {
    notesFile: { version: 1, renderRev: notesFile.renderRev, notes },
    note: next,
  };
}

export function deleteNote(
  notesFile: NotesFile,
  noteId: string,
): { notesFile: NotesFile; deleted: boolean } {
  const next = notesFile.notes.filter((n) => n.id !== noteId);
  if (next.length === notesFile.notes.length) {
    return { notesFile, deleted: false };
  }
  return {
    notesFile: { version: 1, renderRev: notesFile.renderRev, notes: next },
    deleted: true,
  };
}

export function filterNotes(
  notesFile: NotesFile,
  opts?: { status?: NoteStatus | 'all'; clipId?: string; renderRev?: number },
): ReviewNote[] {
  return notesFile.notes.filter((n) => {
    if (opts?.status && opts.status !== 'all' && n.status !== opts.status) return false;
    if (opts?.clipId && n.clipId !== opts.clipId) return false;
    if (opts?.renderRev !== undefined && n.renderRev !== opts.renderRev) return false;
    return true;
  });
}

/** Whether a note's ink overlay should be displayed at timeline time `time` (seconds). */
export function isNoteVisibleAtTime(note: ReviewNote, time: number, fps = 30): boolean {
  const eps = Math.max(0.5 / Math.max(1, fps), 0.04);
  if (typeof note.until === 'number' && note.until > note.time) {
    return time >= note.time - eps && time <= note.until + eps;
  }
  const curFrame = Math.round(time * fps);
  const noteFrame = Math.round(note.time * fps);
  return curFrame === noteFrame || Math.abs(time - note.time) <= eps;
}
