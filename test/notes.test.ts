// Review annotation sidecar model, CLI (`ave note ...`), and preview server `/api/notes` API tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../src/core/registries.ts';
import {
  addNote,
  answerNote,
  createEmptyNotesFile,
  deleteNote,
  filterNotes,
  isNoteVisibleAtTime,
  notesMetaDirFor,
  notesPathFor,
  parseNotesFile,
  relocateNotes,
  resolveNote,
  validateInkStrokes,
} from '../src/core/notes.ts';
import { noteCmd, NOTE_USAGE } from '../src/cli/commands/note.ts';
import { startServer } from '../src/server/server.ts';
import { getBundleInfo } from '../src/server/bundle.ts';
import { base, check } from './helpers.ts';

function makeTempProject(rawProject: unknown): { dir: string; projectFile: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ave-notes-test-'));
  const projectFile = path.join(dir, 'film.json');
  fs.writeFileSync(projectFile, JSON.stringify(rawProject, null, 2) + '\n', 'utf8');
  return {
    dir,
    projectFile,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

async function runCliCapture(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: unknown) => {
    stdout += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: unknown) => {
    stderr += String(chunk);
    return true;
  }) as typeof process.stderr.write;
  try {
    const code = await noteCmd(argv);
    return { code, stdout, stderr };
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
}

test('sidecar path derivation and schema parsing/validation', () => {
  assert.equal(notesPathFor('/tmp/work/film.json'), '/tmp/work/film.notes.json');
  assert.equal(notesPathFor('C:\\proj\\demo.jsonc'), 'C:\\proj\\demo.notes.json');
  assert.equal(notesPathFor('film'), 'film.notes.json');
  assert.equal(notesMetaDirFor('/tmp/work/film.json'), '/tmp/work/.ave-notes');
  assert.equal(notesMetaDirFor('C:\\proj\\demo.json'), 'C:\\proj\\.ave-notes');

  const strokes = validateInkStrokes([
    { color: '#ff4d4f', width: 4, points: [[0.1, 0.2], [1.5, -0.2]] },
  ]);
  assert.deepEqual(strokes, [
    { color: '#ff4d4f', width: 4, points: [[0.1, 0.2], [1, 0]] },
  ]);
  assert.throws(() => validateInkStrokes([{ color: '#fff', width: 2, points: [] }]), /non-empty/);
  assert.throws(() => parseNotesFile({ version: 2, renderRev: 1, notes: [] }), /unsupported notes file version/);

  const empty = createEmptyNotesFile();
  assert.deepEqual(empty, { version: 1, renderRev: 1, notes: [] });
});

test('relocateNotes recalculates time when clips move/trim and marks deleted clips orphaned', () => {
  const projV1 = check(
    base([
      { id: 'intro', type: 'color', color: '#112233', start: 0, duration: 4 },
      { id: 'title', type: 'text', text: 'Hello', start: 2, duration: 5 },
      { id: 'outro', type: 'color', color: '#223344', start: 7, duration: 3 },
    ]),
  ).project!;

  let nf = createEmptyNotesFile(1);
  // Note bound to `title` at t=3.5 (clipLocalTime = 1.5), spanning until 4.5
  let r1 = addNote(nf, { clipId: 'title', time: 3.5, until: 4.5, text: 'Shift headline up' }, projV1);
  nf = r1.notesFile;
  assert.equal(r1.note.clipLocalTime, 1.5);

  // Note bound to `outro` at t=9.0 (clipLocalTime = 2.0)
  let r2 = addNote(nf, { clipId: 'outro', time: 9.0, text: 'Fade out smoother' }, projV1);
  nf = r2.notesFile;
  assert.equal(r2.note.clipLocalTime, 2.0);

  // Note bound to `intro` at t=3.5 (clipLocalTime = 3.5) — will be clamped when intro is trimmed
  let r3 = addNote(nf, { clipId: 'intro', time: 3.5, text: 'Trim test' }, projV1);
  nf = r3.notesFile;
  assert.equal(r3.note.clipLocalTime, 3.5);

  // Timeline-only note (no clipId)
  let r4 = addNote(nf, { time: 1.0, text: 'Global timing check' }, projV1);
  nf = r4.notesFile;

  // V2: `intro` trimmed to 2s, `title` moved from start=2 to start=5, `outro` deleted
  const projV2 = check(
    base([
      { id: 'intro', type: 'color', color: '#112233', start: 0, duration: 2 },
      { id: 'title', type: 'text', text: 'Hello', start: 5, duration: 5 },
    ]),
  ).project!;

  const reloc = relocateNotes(nf, projV2);
  assert.equal(reloc.changed, true);
  assert.deepEqual(reloc.orphaned, [r2.note.id]);
  assert.equal(reloc.relocated.length, 2);

  const nTitle = reloc.notesFile.notes.find((n) => n.id === r1.note.id)!;
  assert.equal(nTitle.time, 6.5);
  assert.equal(nTitle.until, 7.5);
  assert.equal(nTitle.clipLocalTime, 1.5);
  assert.equal(nTitle.orphaned, undefined);

  const nOutro = reloc.notesFile.notes.find((n) => n.id === r2.note.id)!;
  assert.equal(nOutro.orphaned, true);

  const nIntro = reloc.notesFile.notes.find((n) => n.id === r3.note.id)!;
  assert.equal(nIntro.time, 2); // clamped from 3.5 onto trimmed [0, 2]
  assert.equal(reloc.relocated.find((e) => e.id === r3.note.id)?.clamped, true);

  const nGlobal = reloc.notesFile.notes.find((n) => n.id === r4.note.id)!;
  assert.equal(nGlobal.time, 1.0);
  assert.equal(nGlobal.orphaned, undefined);

  // V3: `outro` restored at start=10 -> orphaned cleared and time relocated to 12.0
  const projV3 = check(
    base([
      { id: 'intro', type: 'color', color: '#112233', start: 0, duration: 2 },
      { id: 'title', type: 'text', text: 'Hello', start: 5, duration: 5 },
      { id: 'outro', type: 'color', color: '#223344', start: 10, duration: 3 },
    ]),
  ).project!;
  const reloc3 = relocateNotes(reloc.notesFile, projV3);
  assert.deepEqual(reloc3.restored, [r2.note.id]);
  const nOutroRestored = reloc3.notesFile.notes.find((n) => n.id === r2.note.id)!;
  assert.equal(nOutroRestored.orphaned, undefined);
  assert.equal(nOutroRestored.time, 12);

  // Visibility helper
  assert.equal(isNoteVisibleAtTime(nTitle, 6.5, 30), true);
  assert.equal(isNoteVisibleAtTime(nTitle, 7.0, 30), true);
  assert.equal(isNoteVisibleAtTime(nTitle, 9.0, 30), false);
});

test('CRUD helpers: add, answer, resolve, filter, delete', () => {
  let nf = createEmptyNotesFile(2);
  const a = addNote(nf, { time: 1.25, text: 'Fix spacing', author: 'human' });
  nf = a.notesFile;
  assert.equal(a.note.renderRev, 2);
  assert.equal(a.note.status, 'open');

  const ans = answerNote(nf, a.note.id, { text: 'Adjusted padding by +12px', afterImg: 'after.png' });
  nf = ans.notesFile;
  assert.equal(ans.note.status, 'answered');
  assert.equal(ans.note.answer, 'Adjusted padding by +12px');
  assert.equal(ans.note.afterImg, 'after.png');

  assert.equal(filterNotes(nf, { status: 'answered' }).length, 1);
  assert.equal(filterNotes(nf, { status: 'open' }).length, 0);

  const res = resolveNote(nf, a.note.id);
  nf = res.notesFile;
  assert.equal(res.note.status, 'resolved');

  const del = deleteNote(nf, a.note.id);
  assert.equal(del.deleted, true);
  assert.equal(del.notesFile.notes.length, 0);
});

test('CLI `ave note` subcommands keep project.json clean, auto-relocate, and bump renderRev', async () => {
  assert.match(NOTE_USAGE, /ave note list/);
  assert.match(NOTE_USAGE, /ave note bump/);

  const rawV1 = base([
    { id: 'bg', type: 'color', color: '#10141c', start: 0, duration: 6 },
    { id: 'hero', type: 'text', text: 'Launch', start: 1, duration: 3 },
  ]);
  const { dir, projectFile, cleanup } = makeTempProject(rawV1);
  try {
    const beforeImgFile = path.join(dir, 'before.png');
    const afterImgFile = path.join(dir, 'after.png');
    // Minimal 1x1 PNG bytes
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    fs.writeFileSync(beforeImgFile, png1x1);
    fs.writeFileSync(afterImgFile, png1x1);

    const projectTextBefore = fs.readFileSync(projectFile, 'utf8');

    // 1. ave note add
    const inkJson = JSON.stringify([{ color: '#ff4d4f', width: 4, points: [[0.2, 0.3], [0.6, 0.3]] }]);
    const addRes = await runCliCapture([
      'add',
      projectFile,
      '--time',
      '2.25',
      '--until',
      '3.0',
      '--clip',
      'hero',
      '--text',
      'Center the headline',
      '--ink',
      inkJson,
      '--before',
      beforeImgFile,
      '--json',
    ]);
    assert.equal(addRes.code, 0, addRes.stderr);
    const added = JSON.parse(addRes.stdout);
    assert.equal(added.ok, true);
    assert.equal(added.note.clipId, 'hero');
    assert.equal(added.note.clipLocalTime, 1.25);
    assert.equal(added.note.time, 2.25);
    assert.equal(added.note.until, 3);
    assert.equal(added.note.beforeImg, 'before.png');
    assert.equal(added.note.ink.length, 1);

    // Sidecar exists; project.json completely untouched!
    assert.equal(fs.existsSync(path.join(dir, 'film.notes.json')), true);
    assert.equal(fs.readFileSync(projectFile, 'utf8'), projectTextBefore);

    // 2. ave note answer
    const ansRes = await runCliCapture([
      'answer',
      projectFile,
      added.note.id,
      '--text',
      'Centered at x=960',
      '--after',
      afterImgFile,
      '--json',
    ]);
    assert.equal(ansRes.code, 0, ansRes.stderr);
    const answered = JSON.parse(ansRes.stdout);
    assert.equal(answered.note.status, 'answered');
    assert.equal(answered.note.answer, 'Centered at x=960');
    assert.equal(answered.note.afterImg, 'after.png');

    // 3. Move `hero` clip in film.json from start=1 to start=3, then run `ave note list`
    const movedProject = base([
      { id: 'bg', type: 'color', color: '#10141c', start: 0, duration: 8 },
      { id: 'hero', type: 'text', text: 'Launch', start: 3, duration: 3 },
    ]);
    fs.writeFileSync(projectFile, JSON.stringify(movedProject, null, 2) + '\n', 'utf8');
    const movedProjectText = fs.readFileSync(projectFile, 'utf8');

    const listRes = await runCliCapture(['list', projectFile, '--status', 'answered', '--json']);
    assert.equal(listRes.code, 0, listRes.stderr);
    const listed = JSON.parse(listRes.stdout);
    assert.equal(listed.ok, true);
    assert.equal(listed.notes.length, 1);
    assert.equal(listed.notes[0].time, 4.25); // 3 + 1.25
    assert.equal(listed.notes[0].until, 5); // shifted by +2s
    assert.equal(listed.relocated.length, 1);
    assert.equal(listed.relocated[0].fromTime, 2.25);
    assert.equal(listed.relocated[0].toTime, 4.25);

    // 4. ave note resolve
    const resRes = await runCliCapture(['resolve', projectFile, added.note.id, '--json']);
    assert.equal(resRes.code, 0, resRes.stderr);
    const resolved = JSON.parse(resRes.stdout);
    assert.equal(resolved.note.status, 'resolved');

    // 5. ave note bump
    const bumpRes = await runCliCapture(['bump', projectFile, '--json']);
    assert.equal(bumpRes.code, 0, bumpRes.stderr);
    const bumped = JSON.parse(bumpRes.stdout);
    assert.equal(bumped.prevRenderRev, 1);
    assert.equal(bumped.renderRev, 2);
    assert.equal(fs.existsSync(bumped.snapshotFile), true);
    assert.equal(fs.existsSync(bumped.revisionsFile), true);
    assert.equal(path.basename(bumped.metaDir), '.ave-notes');
    assert.equal(bumped.snapshot.snapshots[0].beforeImg, 'before.png');
    assert.equal(bumped.snapshot.snapshots[0].beforeExists, true);
    assert.equal(bumped.snapshot.snapshots[0].afterImg, 'after.png');
    assert.equal(bumped.snapshot.snapshots[0].afterExists, true);

    // film.json never touched by any note command
    assert.equal(fs.readFileSync(projectFile, 'utf8'), movedProjectText);
  } finally {
    cleanup();
  }
});

test('Preview server `/api/notes` REST endpoints & preview bundle build', async () => {
  const raw = base([
    { id: 'bg', type: 'color', color: '#0d0f13', start: 0, duration: 5 },
    { id: 'card', type: 'text', text: 'Card', start: 1, duration: 3 },
  ]);
  const { dir, projectFile, cleanup } = makeTempProject(raw);
  const png1x1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  fs.writeFileSync(path.join(dir, 'shot.png'), png1x1);

  const srv = await startServer({ projectFile, port: 0, watch: false });
  try {
    // Verify preview bundle compiles cleanly with notes-ui.ts included
    const bundle = await getBundleInfo('preview');
    assert.ok(bundle.code.length > 1000);
    assert.ok(bundle.code.includes('/api/notes'));

    // GET empty
    let r = await fetch(`${srv.url}/api/notes`);
    assert.equal(r.status, 200);
    let j = (await r.json()) as any;
    assert.equal(j.ok, true);
    assert.equal(j.renderRev, 1);
    assert.deepEqual(j.notes, []);

    // POST new note
    r = await fetch(`${srv.url}/api/notes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        time: 2.5,
        clipId: 'card',
        text: 'Make font bolder',
        ink: [{ color: '#6aa8ff', width: 3, points: [[0.25, 0.5], [0.75, 0.5]] }],
        beforeImg: 'shot.png',
      }),
    });
    assert.equal(r.status, 201);
    j = (await r.json()) as any;
    assert.equal(j.ok, true);
    const noteId = j.note.id as string;
    assert.equal(j.note.clipLocalTime, 1.5);
    assert.equal(j.note.beforeImg, 'shot.png');

    // GET image endpoint serves thumbnail & blocks path traversal
    const imgOk = await fetch(`${srv.url}/api/notes/image?path=shot.png`);
    assert.equal(imgOk.status, 200);
    assert.equal(imgOk.headers.get('content-type'), 'image/png');

    const imgTraversal = await fetch(`${srv.url}/api/notes/image?path=../../etc/passwd`);
    assert.equal(imgTraversal.status, 403);

    // PATCH note by id
    r = await fetch(`${srv.url}/api/notes/${encodeURIComponent(noteId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: 'Bumped weight to 700', status: 'answered', afterImg: 'shot.png' }),
    });
    assert.equal(r.status, 200);
    j = (await r.json()) as any;
    assert.equal(j.note.status, 'answered');
    assert.equal(j.note.answer, 'Bumped weight to 700');

    // GET with status filter
    r = await fetch(`${srv.url}/api/notes?status=open`);
    j = (await r.json()) as any;
    assert.equal(j.notes.length, 0);

    r = await fetch(`${srv.url}/api/notes?status=answered`);
    j = (await r.json()) as any;
    assert.equal(j.notes.length, 1);

    // POST /api/notes/bump
    r = await fetch(`${srv.url}/api/notes/bump`, { method: 'POST' });
    assert.equal(r.status, 200);
    j = (await r.json()) as any;
    assert.equal(j.renderRev, 2);

    // DELETE note
    r = await fetch(`${srv.url}/api/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' });
    assert.equal(r.status, 200);
    j = (await r.json()) as any;
    assert.equal(j.deleted, noteId);
    assert.equal(j.notes.length, 0);

    // DELETE missing returns 404
    r = await fetch(`${srv.url}/api/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' });
    assert.equal(r.status, 404);
  } finally {
    await srv.close();
    cleanup();
  }
});
