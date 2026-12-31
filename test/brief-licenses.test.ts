import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBrief, checkBrief } from '../src/core/brief-check.ts';
import {
  MIN_FONT_HEIGHT_RATIO,
  checkLayout,
  checkWrapConsistency,
  enrichLayoutItems,
  minReadingTime,
  problems,
  type LayoutItem,
} from '../src/core/layout-check.ts';
import { createOwnerResolver, resolveOwner } from '../src/core/reason-codes.ts';
import { formatLicensesMarkdown, scanProjectLicenses } from '../src/core/licenses.ts';
import { validateCmd } from '../src/cli/commands/validate.ts';
import { layoutCmd } from '../src/cli/commands/layout.ts';
import { licensesCmd, LICENSES_USAGE } from '../src/cli/commands/licenses.ts';
import { EXIT, ParsedOnly, parseOnly } from '../src/cli/util.ts';
import { base, check } from './helpers.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function mkTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function captureCmd(fn: () => Promise<number>): Promise<{ code: number; stdout: string; stderr: string }> {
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
    const code = await fn();
    return { code, stdout, stderr };
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
}

const makeItem = (id: string, x: number, y: number, w: number, h: number, extra: Partial<LayoutItem> = {}): LayoutItem => ({
  id,
  type: 'text',
  track: 'captions',
  trackIndex: 1,
  groups: [],
  path: `tracks[1].clips[0]`,
  local: 0,
  opacity: 1,
  size: { w, h },
  corners: [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ],
  bounds: { x, y, w, h },
  ...extra,
});

// ------------------------------------------------------------------ 1. Brief parser & checker

test('brief-check: parses Markdown checklist (EN & ZH headings) and verifies project + layout boxes', () => {
  const md = [
    '# Product Promo Brief',
    '',
    '## Background',
    '- Ignore "unquoted background note" here',
    '',
    '## 必达要求',
    '- [ ] 分辨率 1080×1920，帧率 30 fps',
    '- [ ] 时长 6s ± 0.5s',
    '- [ ] 开头必须包含标题「新品发布」',
    '- [ ] 结尾出现 CTA "Learn More"',
  ].join('\n');

  const spec = parseBrief(md, 'brief.md');
  assert.equal(spec.format, 'markdown');
  assert.equal(spec.width, 1080);
  assert.equal(spec.height, 1920);
  assert.equal(spec.fps, 30);
  assert.equal(spec.duration, 6);
  assert.equal(spec.durationTolerance, 0.5);
  assert.deepEqual(spec.mustContainText, ['新品发布', 'Learn More']);

  const okProj = check({
    schemaVersion: 1,
    canvas: { width: 1080, height: 1920, fps: 30 },
    tracks: [
      {
        id: 'main',
        type: 'visual',
        clips: [
          { id: 'bg', type: 'color', color: '#111', start: 0, duration: 6 },
          { id: 't1', type: 'text', text: '2026 新品发布 来了', start: 0, duration: 3, fontSize: 64 },
          { id: 't2', type: 'text', text: 'Learn More →', start: 3, duration: 3, fontSize: 56 },
        ],
      },
    ],
  }).project!;

  const pass = checkBrief(okProj, spec, {
    layoutFrames: [{ frame: 10, time: 10 / 30, items: [makeItem('t1', 100, 300, 500, 80, { text: '2026 新品发布 来了' })] }],
  });
  assert.equal(pass.ok, true, JSON.stringify(pass, null, 2));
  assert.equal(pass.passed, 5);
  assert.equal(pass.failed, 0);
  assert.equal(pass.items.find((i) => i.expected === '"新品发布"')?.seenInLayout, true);

  // Failing project: wrong canvas, wrong fps, wrong duration, missing CTA text
  const badProj = check({
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080, fps: 24 },
    tracks: [
      {
        id: 'main',
        type: 'visual',
        clips: [{ id: 't1', type: 'text', text: '新品发布', start: 0, duration: 10, fontSize: 64 }],
      },
    ],
  }).project!;
  const fail = checkBrief(badProj, spec);
  assert.equal(fail.ok, false);
  const codes = fail.items.filter((i) => !i.ok).map((i) => i.code);
  assert.deepEqual(codes, ['BRIEF_CANVAS_MISMATCH', 'BRIEF_FPS_MISMATCH', 'BRIEF_DURATION_MISMATCH', 'BRIEF_MISSING_TEXT']);
});

test('brief-check: parses JSON brief with durationTolerance and approximate Markdown ranges', () => {
  const jsonSpec = parseBrief(
    JSON.stringify({
      width: 1920,
      height: 1080,
      fps: 30,
      duration: 5,
      durationTolerance: 0.5,
      mustContainText: ['Hello World'],
    }),
    'brief.json',
  );
  assert.equal(jsonSpec.format, 'json');
  const proj = check(
    base([{ id: 't1', type: 'text', text: 'Hello World!', start: 0, duration: 5.3, fontSize: 64 }]),
  ).project!;
  assert.equal(checkBrief(proj, jsonSpec).ok, true);

  const approxSpec = parseBrief('## Must have\n- 1920x1080, ~5s\n- Show "Hello World"');
  assert.equal(approxSpec.duration, 5);
  assert.ok((approxSpec.durationTolerance ?? 0) >= 1);
  assert.equal(checkBrief(proj, approxSpec).ok, true);

  const rangeSpec = parseBrief('## Requirements\n- Duration 4-6s');
  assert.equal(rangeSpec.duration, 5);
  assert.equal(rangeSpec.durationTolerance, 1);
});

// ------------------------------------------------------------------ 2. Layout time, size & wrap checks

test('layout-check: tooBrief checks English word count and CJK character reading time', () => {
  const en = minReadingTime('One two three four five six');
  assert.equal(en.words, 6);
  assert.equal(en.cjkChars, 0);
  assert.ok(en.seconds > 2.0, `expected > 2s, got ${en.seconds}`);

  const zh = minReadingTime('欢迎来到我们的新品发布会现场');
  assert.equal(zh.cjkChars, 14);
  assert.equal(zh.words, 0);
  assert.ok(zh.seconds > 3.0, `expected > 3s, got ${zh.seconds}`);

  const briefItem = makeItem('fast', 200, 500, 600, 60, {
    text: 'This subtitle has way too many English words for half a second',
    duration: 0.5,
    fontSize: 48,
    ink: { x: 200, y: 505, w: 580, h: 48 },
  });
  const okItem = makeItem('slow', 200, 700, 400, 60, {
    text: 'Short ok',
    duration: 3.0,
    fontSize: 48,
    ink: { x: 200, y: 705, w: 380, h: 48 },
  });
  const ws = checkLayout([briefItem, okItem], 1920, 1080);
  const tb = ws.filter((w) => w.kind === 'tooBrief');
  assert.equal(tb.length, 1);
  assert.equal(tb[0].ids[0], 'fast');
  assert.equal(tb[0].code, 'LAYOUT_TEXT_TOO_BRIEF');
});

test('layout-check: tooSmall flags font height < 0.024 * min(W, H)', () => {
  const threshold = MIN_FONT_HEIGHT_RATIO * 1080; // 25.92 px
  const tiny = makeItem('tiny', 100, 200, 200, 24, {
    text: 'Tiny label',
    fontSize: 20,
    ink: { x: 100, y: 202, w: 150, h: 20 },
  });
  const normal = makeItem('normal', 100, 400, 400, 50, {
    text: 'Readable label',
    fontSize: 42,
    ink: { x: 100, y: 405, w: 350, h: 42 },
  });
  const decoTiny = makeItem('deco', 100, 600, 100, 18, {
    text: 'watermark',
    fontSize: 14,
    decorative: true,
    ink: { x: 100, y: 602, w: 80, h: 14 },
  });
  const all = checkLayout([tiny, normal, decoTiny], 1920, 1080);
  const real = problems(all).filter((w) => w.kind === 'tooSmall');
  assert.equal(real.length, 1);
  assert.equal(real[0].ids[0], 'tiny');
  assert.equal(real[0].code, 'LAYOUT_TEXT_TOO_SMALL');
  assert.ok(Number(real[0].details?.minHeight) === Math.round(threshold * 100) / 100);
  assert.ok(all.some((w) => w.kind === 'tooSmall' && w.ids[0] === 'deco' && w.quiet === 'decorative'));
});

test('layout-check: wrapOutlier flags captions whose line count deviates from median of same track/style', () => {
  const caps = [
    makeItem('c1', 100, 900, 800, 60, { path: 'tracks[1].clips[0]', style: 'caption', lineCount: 1, fontSize: 48 }),
    makeItem('c2', 100, 900, 800, 60, { path: 'tracks[1].clips[1]', style: 'caption', lineCount: 1, fontSize: 48 }),
    makeItem('c3', 100, 900, 800, 60, { path: 'tracks[1].clips[2]', style: 'caption', lineCount: 1, fontSize: 48 }),
    makeItem('c4', 100, 840, 800, 180, { path: 'tracks[1].clips[3]', style: 'caption', lineCount: 3, fontSize: 48 }),
    // Different style on same track should not affect the caption group
    makeItem('title', 100, 120, 600, 140, { path: 'tracks[1].clips[4]', style: 'title', lineCount: 2, fontSize: 72 }),
  ];
  const outliers = checkWrapConsistency(caps);
  assert.equal(outliers.length, 1);
  assert.equal(outliers[0].kind, 'wrapOutlier');
  assert.equal(outliers[0].code, 'LAYOUT_WRAP_OUTLIER');
  assert.equal(outliers[0].ids[0], 'c4');
  assert.equal(outliers[0].details?.median, 1);
  assert.equal(outliers[0].details?.lines, 3);

  // Enrich helper transfers duration and effective fontSize from resolved project
  const proj = check(
    base([{ id: 'c1', type: 'text', text: 'Hello', start: 0, duration: 2.5, fontSize: 40, scale: 1.5 }]),
  ).project!;
  const enriched = enrichLayoutItems(
    [makeItem('c1', 100, 100, 200, 75, { path: 'tracks[0].clips[0]', size: { w: 200, h: 50 }, corners: [[100, 100], [400, 100], [400, 175], [100, 175]] })],
    proj,
    new Map([['tracks[0].clips[0]', 'caption']]),
  );
  assert.equal(enriched[0].duration, 2.5);
  assert.equal(enriched[0].fontSize, 60);
  assert.equal(enriched[0].style, 'caption');
});

// ------------------------------------------------------------------ 3. Provenance owner attribution

test('provenance owner attribution resolves direct, style, constant, repeat, and group owners', () => {
  const raw = {
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080, fps: 30 },
    constants: { accent: '#ff0066' },
    styles: { caption: { fontSize: 48, color: '$accent' } },
    tracks: [
      {
        id: 'main',
        type: 'visual',
        clips: [
          { id: 'directClip', type: 'text', text: 'Hi', start: 0, duration: 2, fontSize: 40 },
          { id: 'styledClip', type: 'text', style: 'caption', text: 'Styled', start: 2, duration: 2 },
          {
            id: 'dot',
            type: 'shape',
            shape: 'circle',
            start: 0,
            duration: 1,
            position: [100, 100],
            repeat: { count: 3, stagger: 0.5, offset: [50, 0] },
          },
          {
            id: 'scene1',
            type: 'group',
            start: 4,
            duration: 3,
            clips: [{ id: 'childText', type: 'text', text: 'Inside', start: 0, duration: 2, fontSize: 44 }],
          },
        ],
      },
    ],
  };

  const resolver = createOwnerResolver(raw);
  assert.deepEqual(resolver.ownerOf('tracks[0].clips[0].fontSize'), {
    kind: 'direct',
    path: 'tracks[0].clips[0].fontSize',
  });
  assert.deepEqual(resolver.ownerOf('tracks[0].clips[1].fontSize'), {
    kind: 'style',
    path: 'styles.caption.fontSize',
    sourceKey: 'caption',
  });
  assert.deepEqual(resolver.ownerOf('tracks[0].clips[1].color'), {
    kind: 'constant',
    path: 'constants.accent',
    sourceKey: 'accent',
  });
  // Repeat copy 2 sits at expanded index 3 (after directClip=0, styledClip=1, dot-1=2, dot-2=3, dot-3=4)
  assert.deepEqual(resolver.ownerOf('tracks[0].clips[3].position'), {
    kind: 'repeat',
    path: 'tracks[0].clips[2]',
    sourceKey: 'dot',
  });
  // Group sits at expanded index 5 (raw index 3)
  assert.deepEqual(resolveOwner(raw, 'tracks[0].clips[5].clips[0].fontSize'), {
    kind: 'group',
    path: 'tracks[0].clips[3]',
    sourceKey: 'scene1',
  });
});

// ------------------------------------------------------------------ 4. validateCmd with --brief and provenance owner in JSON

test('validateCmd: supports --brief and attaches provenance owner + reason code in --json', async () => {
  const dir = mkTmpDir('ave-validate-brief-');
  try {
    const projFile = path.join(dir, 'film.json');
    const briefFile = path.join(dir, 'brief.md');
    fs.writeFileSync(
      projFile,
      JSON.stringify({
        schemaVersion: 1,
        canvas: { width: 1920, height: 1080, fps: 30 },
        styles: { badStyle: { fontSize: 48, durration: 2 } },
        tracks: [
          {
            id: 'main',
            type: 'visual',
            clips: [{ id: 't1', type: 'text', style: 'badStyle', text: 'Hello', start: 0, duration: 3 }],
          },
        ],
      }),
    );
    const badRes = await captureCmd(() => validateCmd([projFile, '--no-audio-check', '--json']));
    assert.equal(badRes.code, EXIT.INVALID);
    const badJson = JSON.parse(badRes.stdout);
    assert.equal(badJson.ok, false);
    assert.equal(badJson.errors[0].code, 'VAL_UNKNOWN_FIELD');
    assert.deepEqual(badJson.errors[0].owner, {
      kind: 'style',
      path: 'styles.badStyle.durration',
      sourceKey: 'badStyle',
    });

    // Valid project + brief check (pass and fail)
    fs.writeFileSync(
      projFile,
      JSON.stringify({
        schemaVersion: 1,
        canvas: { width: 1920, height: 1080, fps: 30 },
        tracks: [
          {
            id: 'main',
            type: 'visual',
            clips: [{ id: 't1', type: 'text', text: 'Launch Day', start: 0, duration: 5, fontSize: 64 }],
          },
        ],
      }),
    );
    fs.writeFileSync(briefFile, '## Must have\n- 1920x1080, 30 fps, 5s\n- Include "Launch Day"\n');
    const passRes = await captureCmd(() => validateCmd([projFile, '--no-audio-check', '--brief', briefFile, '--json']));
    assert.equal(passRes.code, EXIT.OK);
    const passJson = JSON.parse(passRes.stdout);
    assert.equal(passJson.ok, true);
    assert.equal(passJson.brief.ok, true);
    assert.equal(passJson.brief.passed, 4);

    // Failing brief
    fs.writeFileSync(briefFile, '## Must have\n- 1080x1920\n- Include "Missing Copy"\n');
    const failRes = await captureCmd(() => validateCmd([projFile, '--no-audio-check', '--brief', briefFile, '--json']));
    assert.equal(failRes.code, EXIT.INVALID);
    const failJson = JSON.parse(failRes.stdout);
    assert.equal(failJson.ok, false);
    assert.equal(failJson.brief.ok, false);
    assert.equal(failJson.brief.failed, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 5. Project License Ledger (core + CLI)

test('licenses: scans fonts, HyperFrames LICENSE.md, vendored JIZURA, and media vs declared licenses', () => {
  const dir = mkTmpDir('ave-licenses-unit-');
  try {
    // Fake font with sibling OFL.txt and one without
    const fontsDir = path.join(dir, 'fonts');
    fs.mkdirSync(fontsDir, { recursive: true });
    const fontOk = path.join(fontsDir, 'OpenBrand.ttf');
    fs.writeFileSync(fontOk, 'fake-font');
    fs.writeFileSync(path.join(fontsDir, 'OFL.txt'), 'SIL Open Font License 1.1\n');

    // Fake HyperFrames component with LICENSE.md
    const hfDir = path.join(dir, 'components', 'pill-karaoke');
    fs.mkdirSync(hfDir, { recursive: true });
    const hfHtml = path.join(hfDir, 'clip.html');
    fs.writeFileSync(hfHtml, '<html><body>hi</body></html>');
    fs.writeFileSync(
      path.join(hfDir, 'component.json'),
      JSON.stringify({
        ave: 1,
        id: 'pill-karaoke',
        title: 'Pill Karaoke',
        source: { kind: 'hyperframes', origin: 'https://example.com/hf/pill-karaoke' },
        license: 'Apache-2.0',
        author: 'HeyGen',
      }),
    );
    fs.writeFileSync(
      path.join(hfDir, 'LICENSE.md'),
      '# Pill Karaoke\n- Source: https://example.com/hf/pill-karaoke\n- Author: HeyGen\n- License: Apache-2.0\n',
    );

    // Fake media files: one declared in meta.licenses, one undeclared
    const mediaDir = path.join(dir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    const picDeclared = path.join(mediaDir, 'hero.png');
    const picMissing = path.join(mediaDir, 'uncredited.png');
    fs.writeFileSync(picDeclared, 'png');
    fs.writeFileSync(picMissing, 'png');

    const projectFile = path.join(dir, 'film.json');
    const proj: any = {
      schemaVersion: 1,
      file: projectFile,
      width: 1920,
      height: 1080,
      fps: 30,
      duration: 5,
      frameCount: 150,
      background: '#000000',
      fonts: [{ family: 'OpenBrand', asset: 'f1', weight: '400', style: 'normal' }],
      assets: {
        f1: { id: 'f1', path: fontOk, url: '', kind: 'font', version: '1' },
        h1: { id: 'h1', path: hfHtml, url: '', kind: 'html', version: '1' },
        m1: { id: 'm1', path: picDeclared, url: '', kind: 'image', version: '1' },
        m2: { id: 'm2', path: picMissing, url: '', kind: 'image', version: '1' },
      },
      tracks: [
        {
          id: 'main',
          type: 'visual',
          index: 0,
          hidden: false,
          muted: false,
          volume: 1,
          clips: [
            { id: 't1', type: 'text', path: 'tracks[0].clips[0]', jsonPath: ['tracks', 0, 'clips', 0], trackIndex: 0, index: 0, startFrame: 0, endFrame: 90, start: 0, end: 3, duration: 3, props: { text: 'Hi', fontFamily: 'OpenBrand' }, size: null },
            { id: 't2', type: 'text', path: 'tracks[0].clips[1]', jsonPath: ['tracks', 0, 'clips', 1], trackIndex: 0, index: 1, startFrame: 0, endFrame: 90, start: 0, end: 3, duration: 3, props: { text: 'Store', fontFamily: 'Inter' }, size: null },
            { id: 't3', type: 'text', path: 'tracks[0].clips[2]', jsonPath: ['tracks', 0, 'clips', 2], trackIndex: 0, index: 2, startFrame: 0, endFrame: 90, start: 0, end: 3, duration: 3, props: { text: 'OS', fontFamily: 'Segoe UI' }, size: null },
            { id: 'hf1', type: 'html', asset: 'h1', path: 'tracks[0].clips[3]', jsonPath: ['tracks', 0, 'clips', 3], trackIndex: 0, index: 3, startFrame: 0, endFrame: 90, start: 0, end: 3, duration: 3, props: {}, size: [1920, 1080] },
            { id: 'ly1', type: 'lyricMotion', path: 'tracks[0].clips[4]', jsonPath: ['tracks', 0, 'clips', 4], trackIndex: 0, index: 4, startFrame: 0, endFrame: 150, start: 0, end: 5, duration: 5, props: {}, size: [1920, 1080] },
            { id: 'img1', type: 'image', asset: 'm1', path: 'tracks[0].clips[5]', jsonPath: ['tracks', 0, 'clips', 5], trackIndex: 0, index: 5, startFrame: 0, endFrame: 90, start: 0, end: 3, duration: 3, props: {}, size: [800, 600] },
            { id: 'img2', type: 'image', asset: 'm2', path: 'tracks[0].clips[6]', jsonPath: ['tracks', 0, 'clips', 6], trackIndex: 0, index: 6, startFrame: 0, endFrame: 90, start: 0, end: 3, duration: 3, props: {}, size: [800, 600] },
          ],
        },
      ],
      master: { ceilingDb: 0, truePeakMode: false, limiter: true },
    };

    const ledger = scanProjectLicenses(proj, {
      rawProject: {
        meta: {
          licenses: [{ path: 'media/hero.png', license: 'CC-BY-4.0', author: 'Studio A' }],
        },
      },
      fontStoreLookup: (fam) =>
        fam.toLowerCase() === 'inter'
          ? { family: 'Inter', license: 'OFL', licenseFile: '/store/inter/OFL.txt', source: 'https://github.com/google/fonts/ofl/inter/' }
          : undefined,
      installedFamilies: new Set(['segoe ui']),
      toolRoot: repoRoot,
    });

    assert.equal(ledger.ok, false);
    assert.ok(ledger.entries.some((e) => e.category === 'font' && e.name === 'OpenBrand' && e.license === 'OFL-1.1' && e.status === 'ok'));
    assert.ok(ledger.entries.some((e) => e.category === 'font' && e.name === 'Inter' && e.license === 'OFL-1.1' && e.status === 'ok'));
    assert.ok(ledger.entries.some((e) => e.category === 'font' && e.name === 'Segoe UI' && e.status === 'warning'));
    assert.ok(ledger.entries.some((e) => e.category === 'component' && e.kind === 'hyperframes' && e.license === 'Apache-2.0' && e.status === 'ok'));
    assert.ok(ledger.entries.some((e) => e.category === 'engine' && e.id === 'engine:jizura' && e.license === 'MIT' && e.noticeText?.includes('hakoniwa')));
    assert.ok(ledger.entries.some((e) => e.category === 'media' && e.path === 'media/hero.png' && e.license === 'CC-BY-4.0' && e.status === 'ok'));
    assert.ok(ledger.entries.some((e) => e.category === 'media' && e.path === 'media/uncredited.png' && e.status === 'missing'));
    assert.ok(ledger.warnings.some((w) => w.code === 'LICENSE_MISSING_MEDIA' && w.target === 'media/uncredited.png'));
    assert.ok(ledger.warnings.some((w) => w.code === 'LICENSE_SYSTEM_FONT' && w.target === 'Segoe UI'));

    const md = formatLicensesMarkdown(ledger);
    assert.match(md, /# Project License & Attribution Ledger/);
    assert.match(md, /JIZURA/);
    assert.match(md, /Pill Karaoke/);
    assert.match(md, /LICENSE_MISSING_MEDIA/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('licensesCmd: writes --out LICENCES.json and --md LICENCES.md and returns expected exit codes', async () => {
  assert.match(LICENSES_USAGE, /ave licenses/);
  const dir = mkTmpDir('ave-licenses-cli-');
  try {
    const projFile = path.join(dir, 'film.json');
    const outJson = path.join(dir, 'out', 'LICENCES.json');
    const outMd = path.join(dir, 'out', 'LICENCES.md');
    fs.writeFileSync(
      projFile,
      JSON.stringify({
        schemaVersion: 1,
        canvas: { width: 1920, height: 1080, fps: 30 },
        tracks: [
          {
            id: 'main',
            type: 'visual',
            clips: [{ id: 't1', type: 'text', text: 'Clean', start: 0, duration: 3, fontFamily: 'sans-serif', fontSize: 64 }],
          },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(dir, 'licenses.json'),
      JSON.stringify({ licenses: [{ path: 'bgm.mp3', license: 'CC0-1.0', author: 'Public Domain' }] }),
    );

    const r = await captureCmd(() => licensesCmd([projFile, '--json', '--out', outJson, '--md', outMd]));
    assert.equal(r.code, EXIT.OK);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.ok, true);
    assert.ok(fs.existsSync(outJson));
    assert.ok(fs.existsSync(outMd));
    assert.deepEqual(JSON.parse(fs.readFileSync(outJson, 'utf8')).entries, parsed.entries);
    assert.match(fs.readFileSync(outMd, 'utf8'), /CC0-1\.0/);

    // Verify missing LICENSE.md on HyperFrames component triggers LICENSE_MISSING_COMPONENT_NOTICE
    const hfNoLicDir = path.join(dir, 'components', 'no-lic');
    fs.mkdirSync(hfNoLicDir, { recursive: true });
    const hfHtml = path.join(hfNoLicDir, 'clip.html');
    fs.writeFileSync(hfHtml, '<html><body>x</body></html>');
    fs.writeFileSync(
      path.join(hfNoLicDir, 'component.json'),
      JSON.stringify({ ave: 1, id: 'no-lic', title: 'No Lic', source: { kind: 'hyperframes', origin: 'https://example.com' }, license: 'Apache-2.0' }),
    );
    const fakeProj: any = {
      schemaVersion: 1,
      file: projFile,
      width: 1920,
      height: 1080,
      fps: 30,
      duration: 3,
      frameCount: 90,
      background: '#000',
      fonts: [],
      assets: { h1: { id: 'h1', path: hfHtml, url: '', kind: 'html', version: '1' } },
      tracks: [
        {
          id: 'main',
          type: 'visual',
          index: 0,
          hidden: false,
          muted: false,
          volume: 1,
          clips: [{ id: 'hf', type: 'html', asset: 'h1', path: 'tracks[0].clips[0]', jsonPath: ['tracks', 0, 'clips', 0], trackIndex: 0, index: 0, startFrame: 0, endFrame: 90, start: 0, end: 3, duration: 3, props: {}, size: [1920, 1080] }],
        },
      ],
      master: { ceilingDb: 0, truePeakMode: false, limiter: true },
    };
    const warnLedger = scanProjectLicenses(fakeProj);
    assert.ok(warnLedger.warnings.some((w) => w.code === 'LICENSE_MISSING_COMPONENT_NOTICE'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('brief-check: matches lyricMotion lyrics and HTML clip vars; layoutCmd accepts --brief', async () => {
  const proj: any = {
    schemaVersion: 1,
    file: '/abs/film.json',
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 6,
    frameCount: 180,
    background: '#000',
    fonts: [],
    assets: {},
    tracks: [
      {
        id: 'main',
        type: 'visual',
        index: 0,
        hidden: false,
        muted: false,
        volume: 1,
        clips: [
          { id: 'ly', type: 'lyricMotion', path: 'tracks[0].clips[0]', jsonPath: ['tracks', 0, 'clips', 0], trackIndex: 0, index: 0, startFrame: 0, endFrame: 180, start: 0, end: 6, duration: 6, props: { lyrics: '[00:00.50]Starlight *falls*/tonight' }, size: [1920, 1080] },
          { id: 'card', type: 'html', path: 'tracks[0].clips[1]', jsonPath: ['tracks', 0, 'clips', 1], trackIndex: 0, index: 1, startFrame: 0, endFrame: 180, start: 0, end: 6, duration: 6, props: { vars: { heading: 'Episode 01' } }, size: [1920, 1080] },
        ],
      },
    ],
    master: { ceilingDb: 0, truePeakMode: false, limiter: true },
  };
  const spec = parseBrief(JSON.stringify({ width: 1920, height: 1080, mustContainText: ['Starlight falls tonight', 'Episode 01'] }), 'b.json');
  const res = checkBrief(proj, spec);
  assert.equal(res.ok, true, JSON.stringify(res));

  // layoutCmd argument parser accepts --brief
  parseOnly.on = true;
  try {
    await assert.rejects(
      () => layoutCmd(['film.json', '--every', '1', '--brief', 'brief.md', '--json']),
      (e: unknown) => e instanceof ParsedOnly && e.values.brief === 'brief.md' && e.values.json === true,
    );
  } finally {
    parseOnly.on = false;
  }
});
