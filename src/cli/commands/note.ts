// `ave note ...`: manage review annotations in sibling `<project-basename>.notes.json`.
// Keeps `project.json` completely untouched and automatically relocates clip-bound notes.
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import {
  bumpRenderRev,
  normalizeNoteImagePath,
  readNotesFile,
  writeNotesFile,
} from '../../server/notes-api.ts';
import {
  addNote,
  answerNote,
  filterNotes,
  relocateNotes,
  resolveNote,
  roundNoteTime,
  validateInkStrokes,
  type InkStroke,
  type NoteAuthor,
  type NoteStatus,
  type ReviewNote,
} from '../../core/notes.ts';
import { allClips } from '../../core/resolve.ts';
import { formatTime, parseTimeSpec } from '../../core/time.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson, splitIssues } from '../util.ts';

export const NOTE_USAGE =
  'ave note list <project.json> [--status open|answered|resolved|all] [--json]\n' +
  '       ave note add <project.json> --time <t> [--until <t>] [--clip <id>] --text "..." [--ink \'<json>\'] [--before <imgPath>] [--author human|agent] [--json]\n' +
  '       ave note answer <project.json> <noteId> --text "..." [--after <imgPath>] [--json]\n' +
  '       ave note resolve <project.json> <noteId> [--json]\n' +
  '       ave note bump <project.json> [--json]';

export const usage = NOTE_USAGE;

function parseTimeSeconds(raw: string, fps: number, flag: string): number {
  const spec = parseTimeSpec(raw);
  if (!spec) {
    throw new UsageError(`${flag} "${raw}": expected seconds ("2.5"), frames ("75f") or m:ss.xxx ("0:02.5")`);
  }
  const sec = 'frame' in spec ? spec.frame / fps : spec.seconds;
  if (!Number.isFinite(sec) || sec < 0) {
    throw new UsageError(`${flag} "${raw}": time must be non-negative`);
  }
  return roundNoteTime(sec);
}

function formatNoteLine(n: ReviewNote): string {
  const statusTag = `[${n.status}]`.padEnd(10);
  const timeStr = n.until !== undefined ? `${formatTime(n.time)}–${formatTime(n.until)}` : formatTime(n.time);
  const clipStr = n.clipId ? ` #${n.clipId}${n.orphaned ? ' (ORPHANED)' : ''}` : '';
  const inkStr = n.ink?.length ? ` [ink:${n.ink.length}]` : '';
  const imgStr = n.beforeImg || n.afterImg ? ` [${[n.beforeImg ? 'before' : '', n.afterImg ? 'after' : ''].filter(Boolean).join('/')}]` : '';
  const lines = [`  ${n.id}  ${statusTag} ${timeStr}${clipStr}  (${n.author}, rev ${n.renderRev})${inkStr}${imgStr}`, `    ${n.text || '(ink only)'}`];
  if (n.answer) lines.push(`    -> ${n.answer}`);
  return lines.join('\n');
}

export async function noteCmd(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') {
    out(`usage: ${NOTE_USAGE}`);
    return sub ? EXIT.OK : EXIT.USAGE;
  }

  if (sub === 'list') {
    const { values, positionals } = parse(
      rest,
      {
        status: { type: 'string' },
        json: { type: 'boolean' },
      },
      NOTE_USAGE,
    );
    if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${NOTE_USAGE}`);
    const status = (values.status ?? 'all') as NoteStatus | 'all';
    if (!['open', 'answered', 'resolved', 'all'].includes(status)) {
      throw new UsageError(`--status must be open, answered, resolved or all (got "${status}")`);
    }

    const load = await loadProject(positionals[0]);
    if (!load.ok || !load.project) {
      if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
      else {
        printIssues(load.issues);
        err('project is invalid; fix the errors above (see: ave validate)');
      }
      return EXIT.INVALID;
    }

    const loaded = readNotesFile(load.file);
    const reloc = relocateNotes(loaded.data, load.project);
    if (reloc.changed && loaded.exists) {
      writeNotesFile(load.file, reloc.notesFile);
    }
    const notes = filterNotes(reloc.notesFile, { status });

    if (values.json) {
      printJson({
        ok: true,
        file: load.file,
        notesFile: loaded.path,
        version: reloc.notesFile.version,
        renderRev: reloc.notesFile.renderRev,
        status,
        notes,
        relocated: reloc.relocated,
        orphaned: reloc.orphaned,
        restored: reloc.restored,
      });
      return EXIT.OK;
    }

    out(`notes    ${loaded.path} (rev ${reloc.notesFile.renderRev}, ${notes.length} shown / ${reloc.notesFile.notes.length} total)`);
    if (reloc.relocated.length) {
      for (const r of reloc.relocated) {
        out(`  relocated ${r.id} (#${r.clipId}): ${formatTime(r.fromTime)} -> ${formatTime(r.toTime)}${r.clamped ? ' (clamped to clip)' : ''}`);
      }
    }
    if (reloc.orphaned.length) {
      out(`  orphaned  ${reloc.orphaned.join(', ')}`);
    }
    if (!notes.length) {
      out('  (no notes)');
    } else {
      for (const n of notes) out(formatNoteLine(n));
    }
    return EXIT.OK;
  }

  if (sub === 'add') {
    const { values, positionals } = parse(
      rest,
      {
        time: { type: 'string', short: 't' },
        until: { type: 'string' },
        clip: { type: 'string' },
        text: { type: 'string' },
        ink: { type: 'string' },
        before: { type: 'string' },
        author: { type: 'string' },
        json: { type: 'boolean' },
      },
      NOTE_USAGE,
    );
    if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${NOTE_USAGE}`);
    if (!values.time) throw new UsageError(`--time is required\nusage: ${NOTE_USAGE}`);
    if (values.text === undefined && values.ink === undefined) {
      throw new UsageError(`--text (or --ink) is required\nusage: ${NOTE_USAGE}`);
    }

    const author = (values.author ?? 'human') as NoteAuthor;
    if (author !== 'human' && author !== 'agent') {
      throw new UsageError(`--author must be "human" or "agent" (got "${author}")`);
    }

    let ink: InkStroke[] | undefined;
    if (values.ink !== undefined) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(values.ink);
      } catch (e) {
        throw new UsageError(`--ink must be valid JSON: ${(e as Error).message}`);
      }
      try {
        ink = validateInkStrokes(parsed);
      } catch (e) {
        throw new UsageError(`invalid --ink: ${(e as Error).message}`);
      }
    }

    const load = await loadProject(positionals[0]);
    if (!load.ok || !load.project) {
      if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
      else {
        printIssues(load.issues);
        err('project is invalid; fix the errors above (see: ave validate)');
      }
      return EXIT.INVALID;
    }

    const p = load.project;
    const time = parseTimeSeconds(values.time, p.fps, '--time');
    const until = values.until !== undefined ? parseTimeSeconds(values.until, p.fps, '--until') : undefined;
    if (until !== undefined && until < time) {
      throw new UsageError(`--until (${until}s) must be >= --time (${time}s)`);
    }

    let clipId: string | undefined;
    if (values.clip !== undefined) {
      const found = [...allClips(p)].find(({ clip }) => clip.id === values.clip);
      if (!found) {
        throw new UsageError(`no clip "${values.clip}" in ${path.basename(p.file)}`);
      }
      clipId = found.clip.id;
    }

    const loaded = readNotesFile(load.file);
    const base = relocateNotes(loaded.data, p).notesFile;
    const beforeImg = values.before ? normalizeNoteImagePath(load.file, values.before) : undefined;
    const { notesFile, note } = addNote(
      base,
      {
        clipId,
        time,
        until,
        ink,
        text: values.text ?? '',
        author,
        beforeImg,
      },
      p,
    );
    const savedPath = writeNotesFile(load.file, notesFile);

    if (values.json) {
      printJson({
        ok: true,
        file: load.file,
        notesFile: savedPath,
        renderRev: notesFile.renderRev,
        note,
      });
      return EXIT.OK;
    }

    out(`added ${note.id} @ ${formatTime(note.time)}${note.clipId ? ` (#${note.clipId}, local ${note.clipLocalTime}s)` : ''} -> ${savedPath}`);
    return EXIT.OK;
  }

  if (sub === 'answer') {
    const { values, positionals } = parse(
      rest,
      {
        text: { type: 'string' },
        after: { type: 'string' },
        json: { type: 'boolean' },
      },
      NOTE_USAGE,
    );
    if (positionals.length !== 2) throw new UsageError(`expected <project.json> <noteId>\nusage: ${NOTE_USAGE}`);
    if (!values.text || !values.text.trim()) throw new UsageError(`--text is required\nusage: ${NOTE_USAGE}`);

    const projectFile = path.resolve(positionals[0]);
    const noteId = positionals[1];
    if (!fs.existsSync(projectFile)) {
      const msg = `project file not found: ${projectFile}`;
      if (values.json) printJson({ ok: false, error: msg });
      else err(`error: ${msg}`);
      return EXIT.INVALID;
    }

    const loaded = readNotesFile(projectFile);
    if (!loaded.data.notes.some((n) => n.id === noteId)) {
      const msg = `note not found: ${noteId}`;
      if (values.json) printJson({ ok: false, error: msg, notesFile: loaded.path });
      else err(`error: ${msg}`);
      return EXIT.INVALID;
    }

    const afterImg = values.after ? normalizeNoteImagePath(projectFile, values.after) : undefined;
    const { notesFile, note } = answerNote(loaded.data, noteId, { text: values.text, afterImg });
    const savedPath = writeNotesFile(projectFile, notesFile);

    if (values.json) {
      printJson({ ok: true, file: projectFile, notesFile: savedPath, renderRev: notesFile.renderRev, note });
      return EXIT.OK;
    }
    out(`answered ${note.id} (${note.status}) -> ${savedPath}`);
    return EXIT.OK;
  }

  if (sub === 'resolve') {
    const { values, positionals } = parse(
      rest,
      {
        json: { type: 'boolean' },
      },
      NOTE_USAGE,
    );
    if (positionals.length !== 2) throw new UsageError(`expected <project.json> <noteId>\nusage: ${NOTE_USAGE}`);

    const projectFile = path.resolve(positionals[0]);
    const noteId = positionals[1];
    if (!fs.existsSync(projectFile)) {
      const msg = `project file not found: ${projectFile}`;
      if (values.json) printJson({ ok: false, error: msg });
      else err(`error: ${msg}`);
      return EXIT.INVALID;
    }

    const loaded = readNotesFile(projectFile);
    if (!loaded.data.notes.some((n) => n.id === noteId)) {
      const msg = `note not found: ${noteId}`;
      if (values.json) printJson({ ok: false, error: msg, notesFile: loaded.path });
      else err(`error: ${msg}`);
      return EXIT.INVALID;
    }

    const { notesFile, note } = resolveNote(loaded.data, noteId);
    const savedPath = writeNotesFile(projectFile, notesFile);

    if (values.json) {
      printJson({ ok: true, file: projectFile, notesFile: savedPath, renderRev: notesFile.renderRev, note });
      return EXIT.OK;
    }
    out(`resolved ${note.id} -> ${savedPath}`);
    return EXIT.OK;
  }

  if (sub === 'bump') {
    const { values, positionals } = parse(
      rest,
      {
        json: { type: 'boolean' },
      },
      NOTE_USAGE,
    );
    if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${NOTE_USAGE}`);

    const projectFile = path.resolve(positionals[0]);
    if (!fs.existsSync(projectFile)) {
      const msg = `project file not found: ${projectFile}`;
      if (values.json) printJson({ ok: false, error: msg });
      else err(`error: ${msg}`);
      return EXIT.INVALID;
    }

    const load = await loadProject(projectFile);
    const res = bumpRenderRev(projectFile, load.ok ? load.project : undefined);

    if (values.json) {
      printJson({
        ok: true,
        file: projectFile,
        notesFile: res.notesFilePath,
        prevRenderRev: res.prevRenderRev,
        renderRev: res.renderRev,
        metaDir: res.metaDir,
        snapshotFile: res.snapshotFile,
        revisionsFile: res.revisionsFile,
        snapshot: res.snapshot,
      });
      return EXIT.OK;
    }

    out(`bumped renderRev ${res.prevRenderRev} -> ${res.renderRev} (${res.snapshot.counts.total} note(s))`);
    out(`snapshot ${res.snapshotFile}`);
    return EXIT.OK;
  }

  throw new UsageError(`unknown "ave note" subcommand "${sub}"\nusage: ${NOTE_USAGE}`);
}
