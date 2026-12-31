import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { base, check } from './helpers.ts';
import {
  applyVariant,
  listVariants,
  matchesWhen,
  parseSetOverrides,
  VariantError,
} from '../src/core/variants.ts';
import {
  conformProjectToBeats,
  validateTimelineContract,
} from '../src/core/timeline-contract.ts';
import { validateProject } from '../src/core/validate.ts';
import { infoCmd, loadProjectVariant } from '../src/cli/commands/info.ts';
import { beatsCmd } from '../src/cli/commands/beats.ts';
import { makePlaceholders } from '../src/server/placeholders.ts';
import { TMP_DIR } from '../src/server/paths.ts';
import { EXIT } from '../src/cli/util.ts';

function multiVariantProject() {
  return {
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080, fps: 30 },
    constants: {
      lang: 'en',
      title: 'Hello World',
      accent: '#38bdf8',
      showWatermark: false,
    },
    styles: {
      heading: { fontSize: 72, color: '$accent', align: 'center' },
      badge: { fontSize: 32, color: '#ffffff' },
    },
    variants: {
      vertical: {
        canvas: { width: 1080, height: 1920 },
        fps: 60,
        tags: ['portrait', 'social'],
        constants: { accent: '#f43f5e', showWatermark: true },
        styles: { heading: { fontSize: 88 } },
      },
      zh_square: {
        canvas: { width: 1080, height: 1080 },
        tags: ['square', 'social'],
        constants: { lang: 'zh', title: '你好世界' },
      },
    },
    tracks: [
      {
        id: 'bg',
        type: 'visual',
        clips: [
          { id: 'bg-clip', type: 'color', color: '#0f172a', start: 0, duration: 4 },
        ],
      },
      {
        id: 'fg',
        type: 'visual',
        clips: [
          {
            id: 'title-en',
            type: 'text',
            text: '$title',
            style: 'heading',
            when: { lang: 'en' },
            start: 0,
            duration: 4,
            position: [540, 400],
          },
          {
            id: 'title-zh',
            type: 'text',
            text: '$title',
            style: 'heading',
            when: { lang: 'zh' },
            start: 0,
            duration: 4,
            position: [540, 400],
          },
          {
            id: 'portrait-cta',
            type: 'text',
            text: 'Swipe Up',
            style: 'badge',
            when: 'portrait',
            start: 1,
            duration: 3,
            position: [540, 1500],
          },
          {
            id: 'desktop-footer',
            type: 'text',
            text: 'Desktop Only',
            when: '!social',
            start: 0,
            duration: 4,
            position: [960, 980],
          },
          {
            id: 'watermark',
            type: 'text',
            text: '@brand',
            when: { showWatermark: true, tag: ['portrait', 'square'] },
            start: 0,
            duration: 4,
            position: [120, 120],
          },
          {
            id: 'social-group',
            type: 'group',
            when: ['vertical', 'zh_square'],
            start: 0,
            duration: 4,
            clips: [
              { id: 'social-pill', type: 'color', color: '$accent', start: 0, duration: 2, size: [200, 60] },
              { id: 'only-vertical-child', type: 'color', color: '#ffffff', when: 'vertical', start: 2, duration: 2, size: [100, 40] },
            ],
          },
        ],
      },
      {
        id: 'social-only-track',
        type: 'visual',
        when: 'social',
        clips: [
          { id: 'frame-border', type: 'color', color: '#22c55e', start: 0, duration: 4, opacity: 0.1 },
        ],
      },
    ],
  };
}

// =========================================================================
// 1. Multi-Variant Matrix tests
// =========================================================================

test('variants: listVariants returns variant metadata and handles projects without variants', () => {
  assert.deepEqual(listVariants(base([])), []);
  const list = listVariants(multiVariantProject());
  assert.equal(list.length, 2);
  assert.equal(list[0].name, 'vertical');
  assert.deepEqual(list[0].tags, ['portrait', 'social']);
  assert.deepEqual(list[0].canvas, { width: 1080, height: 1920 });
  assert.equal(list[0].fps, 60);
  assert.deepEqual(list[0].constants.sort(), ['accent', 'showWatermark']);
  assert.deepEqual(list[0].styles, ['heading']);
});

test('variants: parseSetOverrides parses booleans, numbers, JSON, strings and rejects invalid syntax', () => {
  const parsed = parseSetOverrides([
    'lang=zh',
    'count=42',
    'ratio=1.5',
    'enabled=true',
    'hidden=false',
    'pos=[100,200]',
    'title=Hello World',
  ]);
  assert.deepEqual(parsed, {
    lang: 'zh',
    count: 42,
    ratio: 1.5,
    enabled: true,
    hidden: false,
    pos: [100, 200],
    title: 'Hello World',
  });
  assert.throws(() => parseSetOverrides(['noequals']), VariantError);
  assert.throws(() => parseSetOverrides(['123bad=1']), VariantError);
});

test('variants: applyVariant merges canvas/fps/constants/styles, filters tracks & clips by when, and never mutates input', () => {
  const raw = multiVariantProject();
  const snapshotBefore = JSON.stringify(raw);

  // Vertical variant
  const vertical = applyVariant(raw, 'vertical', ['title=Launch Day']);
  assert.equal(JSON.stringify(raw), snapshotBefore, 'raw project must not be mutated');

  const rVert = check(vertical);
  assert.deepEqual(rVert.errors, []);
  const pv = rVert.project!;
  assert.equal(pv.width, 1080);
  assert.equal(pv.height, 1920);
  assert.equal(pv.fps, 60);
  assert.deepEqual(
    pv.tracks.map((t) => t.id),
    ['bg', 'fg', 'social-only-track'],
  );
  const fgIds = pv.tracks[1].clips.map((c) => c.id);
  assert.deepEqual(fgIds, ['title-en', 'portrait-cta', 'watermark', 'social-group']);
  const titleClip = pv.tracks[1].clips[0];
  assert.equal(titleClip.props.text, 'Launch Day');
  assert.equal(titleClip.props.fontSize, 88, 'variant style override merged');
  assert.equal(titleClip.props.color, '#f43f5e', 'variant constant substituted into inherited style field');
  assert.equal(titleClip.props.align, 'center', 'base style field preserved on shallow merge');
  const groupClip = pv.tracks[1].clips[3];
  assert.deepEqual(
    groupClip.children!.map((c) => c.id),
    ['social-pill', 'only-vertical-child'],
  );

  // zh_square variant
  const zhSq = applyVariant(raw, 'zh_square');
  const rZh = check(zhSq);
  assert.deepEqual(rZh.errors, []);
  const pz = rZh.project!;
  assert.equal(pz.width, 1080);
  assert.equal(pz.height, 1080);
  assert.equal(pz.fps, 30);
  assert.deepEqual(
    pz.tracks[1].clips.map((c) => c.id),
    ['title-zh', 'social-group'],
  );
  assert.equal(pz.tracks[1].clips[0].props.text, '你好世界');
  const zhGroup = pz.tracks[1].clips[1];
  assert.deepEqual(
    zhGroup.children!.map((c) => c.id),
    ['social-pill'],
  );

  // Base project without selecting a variant still validates cleanly
  const rBase = check(raw);
  assert.deepEqual(rBase.errors, []);
  assert.equal(rBase.project!.width, 1920);
  assert.deepEqual(
    rBase.project!.tracks.map((t) => t.id),
    ['bg', 'fg'],
  );
  assert.deepEqual(
    rBase.project!.tracks[1].clips.map((c) => c.id),
    ['title-en', 'desktop-footer'],
  );

  // Unknown variant gives a helpful did-you-mean error
  assert.throws(
    () => applyVariant(raw, 'vertcal'),
    (e: unknown) => e instanceof VariantError && /did you mean "vertical"/.test(e.message),
  );
});

test('variants: validateProject accepts variant/overrides options and reports bad when predicates', () => {
  const raw = multiVariantProject();
  const v = validateProject(raw, { variant: 'vertical', overrides: { title: 'Opt Title' } });
  assert.equal(v.rep.errorCount, 0);
  assert.equal(v.input.canvas.width, 1080);
  assert.equal(v.input.tracks[1].clips[0].text, 'Opt Title');

  const badWhen = base([{ id: 'x', type: 'color', color: '#000', start: 0, duration: 1, when: 123 }]);
  const rBad = check(badWhen);
  assert.ok(rBad.errors.some((e) => e.path === 'tracks[0].clips[0].when'));

  // matchesWhen direct checks
  const ctx = { variant: 'tiktok', tags: new Set(['portrait', 'short']), constants: { lang: 'ja', hd: true } };
  assert.equal(matchesWhen('tiktok', ctx), true);
  assert.equal(matchesWhen('!youtube', ctx), true);
  assert.equal(matchesWhen('lang=ja', ctx), true);
  assert.equal(matchesWhen(['reels', 'portrait'], ctx), true);
  assert.equal(matchesWhen({ lang: ['en', 'ja'], hd: true, tag: 'short' }, ctx), true);
  assert.equal(matchesWhen({ lang: 'en', hd: true }, ctx), false);
});

test('variants: CLI infoCmd and loadProjectVariant support --variant and --set', async () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'variants-info-')));
  const projFile = path.join(dir, 'project.json');
  fs.writeFileSync(projFile, JSON.stringify(multiVariantProject(), null, 2));

  const loaded = await loadProjectVariant(projFile, { variant: 'vertical', set: ['title=CLI Title'] });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.variant, 'vertical');
  assert.equal(loaded.variants.length, 2);
  assert.equal(loaded.project!.width, 1080);
  assert.equal(loaded.project!.height, 1920);
  assert.equal(loaded.project!.fps, 60);
  assert.equal(loaded.project!.tracks[1].clips[0].props.text, 'CLI Title');

  // infoCmd --json captures variant output
  let captured = '';
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    captured += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    return true;
  }) as typeof process.stdout.write;
  let exitCode: number;
  try {
    exitCode = await infoCmd([projFile, '--variant', 'vertical', '--set', 'title=JSON Title', '--json']);
  } finally {
    process.stdout.write = origWrite;
  }
  assert.equal(exitCode, EXIT.OK);
  const parsed = JSON.parse(captured);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.variant, 'vertical');
  assert.equal(parsed.canvas.width, 1080);
  assert.equal(parsed.canvas.fps, 60);
  assert.equal(parsed.tracks[1].clips[0].text, 'JSON Title');

  // Unknown variant returns EXIT.INVALID cleanly
  const badLoaded = await loadProjectVariant(projFile, { variant: 'nope' });
  assert.equal(badLoaded.ok, false);
  assert.match(badLoaded.issues[0].message, /unknown variant "nope"/);
});

// =========================================================================
// 2. Timeline Hard/Soft Contract (`moments`) tests
// =========================================================================

function beatProject(moments: unknown[], extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    bpm: 120,
    beatOffset: 0,
    beatsPerBar: 4,
    tracks: [
      {
        id: 'main',
        type: 'visual',
        clips: [
          { id: 'shot1', type: 'color', color: '#111111', start: 0, duration: 2 },
          { id: 'shot2', type: 'color', color: '#222222', start: 2, duration: 2 },
          { id: 'shot3', type: 'color', color: '#333333', start: 4, duration: 2 },
        ],
      },
      {
        id: 'captions',
        type: 'visual',
        clips: [
          { id: 'sub1', type: 'text', text: 'Caption inside hold', start: 2.2, duration: 0.6, position: [640, 600] },
        ],
      },
    ],
    moments,
    ...extra,
  };
}

test('timeline-contract: hard pin within slack passes; beyond slack fails via validateProject & direct call', () => {
  // 120 BPM => 1 bar = 2.0s. shot2 starts at 2.0s.
  const okProj = beatProject([
    { id: 'drop', clip: 'shot2', at: { bar: 1, beat: 0 }, pin: 'hard', slack: 0.05 },
  ]);
  const rOk = check(okProj);
  assert.deepEqual(rOk.errors, []);
  const directOk = validateTimelineContract(rOk.project!, okProj);
  assert.equal(directOk.ok, true);
  assert.equal(directOk.moments[0].deviation, 0);

  // Move shot2 off bar 1 by 0.1s (> 0.05s slack) -> hard pin error
  const badProj = beatProject([
    { id: 'drop', clip: 'shot2', at: { bar: 1, beat: 0 }, pin: 'hard', slack: 0.05 },
  ]);
  badProj.tracks[0].clips[1].start = 2.1;
  const rBad = check(badProj);
  assert.ok(rBad.errors.some((e) => e.path === 'moments[0]' && /hard pin moment "drop"/.test(e.message)), JSON.stringify(rBad.errors));

  // Direct validateTimelineContract against a resolved RProject (without moments) + raw moments
  const resolvedNoMoments = check(beatProject([])).project!;
  const directBad = validateTimelineContract(resolvedNoMoments, {
    ...beatProject([]),
    moments: [{ id: 'drop', clip: 'shot2', at: '5b', pin: 'hard', slack: 0.05 }],
  });
  assert.equal(directBad.ok, false);
  assert.equal(directBad.errors[0].kind, 'hard-pin');
});

test('timeline-contract: soft pin warns without movedReason, stays clean with movedReason', () => {
  const noReason = beatProject([
    { id: 'beat-nudge', clip: 'shot2', at: '5b', pin: 'soft', slack: 0.05 },
  ]);
  const rWarn = check(noReason);
  assert.deepEqual(rWarn.errors, []);
  assert.ok(rWarn.project, 'soft pin warning does not block resolution');
  assert.ok(
    rWarn.warnings.some((w) => w.path === 'moments[0]' && /soft pin moment "beat-nudge".*without "movedReason"/.test(w.message)),
    JSON.stringify(rWarn.warnings),
  );

  const withReason = beatProject([
    { id: 'beat-nudge', clip: 'shot2', at: '5b', pin: 'soft', slack: 0.05, movedReason: 'Aligned to vocal breath' },
  ]);
  const rClean = check(withReason);
  assert.deepEqual(rClean.errors, []);
  assert.deepEqual(rClean.warnings, []);
});

test('timeline-contract: hold window protects main video cuts, exempts anchored cut & secondary text overlays', () => {
  // Anchored cut at shot2 (2.0s) with hold [0.5, 1.0]: shot1 ends at 2.0s, shot2 starts at 2.0s, shot3 starts at 4.0s -> clean!
  // Caption clip on secondary text track at 2.2s..2.8s should NOT trigger video hold violation.
  const okHold = beatProject([
    { id: 'drop', clip: 'shot2', at: { bar: 1, beat: 0 }, pin: 'hard', hold: [0.5, 1.0] },
  ]);
  const rOk = check(okHold);
  assert.deepEqual(rOk.errors, []);

  // Extend hold after to 2.5s -> window [1.5, 4.5] now catches cut at 4.0s (shot2 end / shot3 start)
  const badHold = beatProject([
    { id: 'drop', clip: 'shot2', at: { bar: 1, beat: 0 }, pin: 'hard', hold: [0.5, 2.5] },
  ]);
  const rBad = check(badHold);
  assert.ok(rBad.errors.some((e) => e.path === 'moments[0].hold' && /hold window/.test(e.message)), JSON.stringify(rBad.errors));

  // Unanchored time moment at 2.0s with hold [0.5, 0.5] catches the video cut right at 2.0s
  const cutAcrossMoment = beatProject([
    { id: 'hero-expression', time: 2.0, hold: [0.5, 0.5] },
  ]);
  const rCut = check(cutAcrossMoment);
  assert.ok(rCut.errors.some((e) => /hold window/.test(e.message)), JSON.stringify(rCut.errors));

  // Soft-pinned hold violation emits warning rather than error
  const softHold = beatProject([
    { id: 'soft-hold', clip: 'shot2', at: { bar: 1, beat: 0 }, pin: 'soft', hold: [0.5, 2.5] },
  ]);
  const rSoft = check(softHold);
  assert.deepEqual(rSoft.errors, []);
  assert.ok(rSoft.warnings.some((w) => w.path === 'moments[0].hold' && /hold window/.test(w.message)));
});

test('timeline-contract: notBefore enforces chronological ordering and validates referenced moment ids', () => {
  const okOrder = beatProject([
    { id: 'intro', clip: 'shot1' },
    { id: 'drop', clip: 'shot2', notBefore: ['intro'] },
    { id: 'outro', clip: 'shot3', notBefore: ['drop'] },
  ]);
  assert.deepEqual(check(okOrder).errors, []);

  const badOrder = beatProject([
    { id: 'intro', clip: 'shot3' }, // 4.0s
    { id: 'drop', clip: 'shot2', notBefore: ['intro'] }, // 2.0s < 4.0s -> error!
  ]);
  const rBad = check(badOrder);
  assert.ok(
    rBad.errors.some((e) => e.path === 'moments[1].notBefore[0]' && /occurs before "intro"/.test(e.message)),
    JSON.stringify(rBad.errors),
  );

  const missingRef = beatProject([
    { id: 'intro', clip: 'shot1' },
    { id: 'drop', clip: 'shot2', notBefore: ['intor'] },
  ]);
  const rMissing = check(missingRef);
  assert.ok(
    rMissing.errors.some((e) => /unknown moment "intor" in "notBefore" \(did you mean "intro"\?\)/.test(e.message)),
    JSON.stringify(rMissing.errors),
  );
});

// =========================================================================
// 3. Beats Conform (`conformProjectToBeats` & `ave beats --conform`) tests
// =========================================================================

test('beats-conform: proportionally remaps clips onto new beat map and verifies hard pin / hold / min-shot all-or-nothing', () => {
  // Old project at 120 BPM (0.5s/beat): 3 shots of 4 beats each (0-2s, 2-4s, 4-6s)
  const oldProj = beatProject([
    { id: 'drop', clip: 'shot2', at: { bar: 1, beat: 0 }, pin: 'hard', slack: 0.05, hold: [0.4, 0.8] },
    { id: 'outro', clip: 'shot3', at: { bar: 2, beat: 0 }, pin: 'hard', slack: 0.05, notBefore: ['drop'] },
  ]);

  // New song at 150 BPM (0.4s/beat => 1 bar = 1.6s)
  const beats150 = Array.from({ length: 20 }, (_, i) => Math.round(i * 0.4 * 1000) / 1000);
  const resOk = conformProjectToBeats(oldProj, { beats: beats150, bpm: 150, beatsPerBar: 4 }, { minShot: 1.0 });
  assert.equal(resOk.ok, true, JSON.stringify(resOk.violations));
  assert.ok(resOk.project);
  const conformedCheck = check(resOk.project);
  assert.deepEqual(conformedCheck.errors, []);
  const clips = conformedCheck.project!.tracks[0].clips;
  assert.equal(clips[0].start, 0);
  assert.ok(Math.abs(clips[0].end - 1.6) < 0.04, `got ${clips[0].end}`);
  assert.ok(Math.abs(clips[1].start - 1.6) < 0.04, `got ${clips[1].start}`);
  assert.ok(Math.abs(clips[1].end - 3.2) < 0.04, `got ${clips[1].end}`);
  assert.ok(Math.abs(clips[2].start - 3.2) < 0.04, `got ${clips[2].start}`);
  assert.ok(Math.abs(clips[2].end - 4.8) < 0.04, `got ${clips[2].end}`);

  // min-shot violation: requiring 2.0s shots on 150 BPM (shots are 1.6s) -> refused!
  const resMinShot = conformProjectToBeats(oldProj, { beats: beats150, bpm: 150, beatsPerBar: 4 }, { minShot: 2.0 });
  assert.equal(resMinShot.ok, false);
  assert.equal(resMinShot.project, undefined);
  assert.ok(resMinShot.violations.some((v) => v.kind === 'min-shot' && v.clipId === 'shot1'));

  // hold violation: very fast 300 BPM (0.2s/beat => 1 bar = 0.8s) shrinks shot2 to 0.8s, violating hold [0.4, 0.8] -> wait: 0.8s is right on boundary, use 360 BPM (1 bar = 0.667s)
  const beats360 = Array.from({ length: 24 }, (_, i) => Math.round(i * (60 / 360) * 1000) / 1000);
  const resHold = conformProjectToBeats(oldProj, { beats: beats360, bpm: 360, beatsPerBar: 4 });
  assert.equal(resHold.ok, false);
  assert.equal(resHold.project, undefined);
  assert.ok(resHold.violations.some((v) => v.kind === 'hold' && v.momentId === 'drop'), JSON.stringify(resHold.violations));

  // fixed wall-clock hard pin violation: shot2 pinned to 2.0s fails when remapped to 1.6s
  const wallPinned = beatProject([
    { id: 'fixed-drop', clip: 'shot2', time: 2.0, pin: 'hard', slack: 0.05 },
  ]);
  const resHard = conformProjectToBeats(wallPinned, { beats: beats150, bpm: 150, beatsPerBar: 4 });
  assert.equal(resHard.ok, false);
  assert.equal(resHard.project, undefined);
  assert.ok(resHard.violations.some((v) => v.kind === 'hard-pin' && v.momentId === 'fixed-drop'), JSON.stringify(resHard.violations));
});

test('beats-conform CLI: ave beats <audio> --conform writes on pass and refuses write on violation', async () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'beats-conform-')));
  await makePlaceholders(dir, [{ file: 'fast.mp3', kind: 'music', duration: 16, bpm: 140 }]);
  const audioFile = path.join(dir, 'fast.mp3');
  const projFile = path.join(dir, 'in.json');
  const outOk = path.join(dir, 'out-ok.json');
  const outFail = path.join(dir, 'out-fail.json');

  const proj = beatProject([
    { id: 'drop', clip: 'shot2', at: { bar: 1, beat: 0 }, pin: 'hard', slack: 0.05, hold: [0.3, 0.5] },
  ]);
  fs.writeFileSync(projFile, JSON.stringify(proj, null, 2));

  // Capture stdout to inspect JSON result
  const runCapture = async (args: string[]) => {
    let stdout = '';
    const origOut = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await beatsCmd(args);
      return { code, json: JSON.parse(stdout) };
    } finally {
      process.stdout.write = origOut;
    }
  };

  // Passing conform writes out-ok.json
  const ok = await runCapture([audioFile, '--conform', projFile, '--write', outOk, '--min-shot', '1.0', '--json']);
  assert.equal(ok.code, EXIT.OK, JSON.stringify(ok.json));
  assert.equal(ok.json.ok, true);
  assert.equal(fs.existsSync(outOk), true);
  const written = JSON.parse(fs.readFileSync(outOk, 'utf8'));
  assert.deepEqual(check(written).errors, []);
  assert.ok(written.beats.length >= 16);

  // Failing --min-shot returns EXIT.INVALID and MUST NOT write out-fail.json
  const fail = await runCapture([audioFile, '--conform', projFile, '--write', outFail, '--min-shot', '3.0', '--json']);
  assert.equal(fail.code, EXIT.INVALID);
  assert.equal(fail.json.ok, false);
  assert.equal(fail.json.written, null);
  assert.equal(fs.existsSync(outFail), false, 'must refuse partial write when hard constraints fail');
  assert.ok(fail.json.violations.some((v: { kind: string }) => v.kind === 'min-shot'));
});
