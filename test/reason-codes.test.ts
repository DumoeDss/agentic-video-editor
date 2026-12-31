// Bidirectional contract test between registered reason codes (src/core/reason-codes.ts),
// agent/reference docs under docs/, and the real validators that emit those codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REASON_CODES,
  REASON_CODE_MAP,
  classifyIssueCode,
  isRegisteredReasonCode,
  type ReasonCategory,
} from '../src/core/reason-codes.ts';
import { checkLayout, checkWrapConsistency, type LayoutItem } from '../src/core/layout-check.ts';
import { checkBrief, parseBrief } from '../src/core/brief-check.ts';
import { scanProjectLicenses } from '../src/core/licenses.ts';
import { base, check } from './helpers.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('reason-codes: registry is unique, covers all core categories, and every guideFile contains its guideNeedle', () => {
  const seen = new Set<string>();
  const categories = new Set<ReasonCategory>();
  const missingDocs: string[] = [];
  const missingNeedles: string[] = [];

  for (const def of REASON_CODES) {
    assert.ok(!seen.has(def.code), `duplicate reason code: ${def.code}`);
    seen.add(def.code);
    categories.add(def.category);
    assert.ok(def.severity === 'error' || def.severity === 'warning', `invalid severity on ${def.code}`);
    assert.ok(def.guideFile.startsWith('docs/'), `${def.code}: guideFile must be under docs/ (got ${def.guideFile})`);
    assert.ok(def.guideNeedle.trim().length > 0, `${def.code}: guideNeedle must be non-empty`);
    assert.equal(REASON_CODE_MAP.get(def.code), def);

    const abs = path.join(root, def.guideFile);
    if (!fs.existsSync(abs)) {
      missingDocs.push(`${def.code} -> ${def.guideFile}`);
      continue;
    }
    const text = fs.readFileSync(abs, 'utf8');
    if (!text.includes(def.guideNeedle)) {
      missingNeedles.push(`${def.code}: "${def.guideNeedle}" not found in ${def.guideFile}`);
    }
  }

  assert.deepEqual(missingDocs, []);
  assert.deepEqual(missingNeedles, []);
  for (const reqCat of ['validation', 'layout', 'brief', 'qc', 'timeline', 'license'] as const) {
    assert.ok(categories.has(reqCat), `missing category "${reqCat}" in REASON_CODES`);
  }
});

test('reason-codes: layout, brief, license, and validation checkers all emit registered reason codes', () => {
  // 1. Layout checker: outside, overlap, tooSmall, tooBrief, wrapOutlier
  const mk = (id: string, x: number, y: number, w: number, h: number, extra: Partial<LayoutItem> = {}): LayoutItem => ({
    id,
    type: 'text',
    track: 'caps',
    trackIndex: 0,
    groups: [],
    path: `tracks[0].clips[${id}]`,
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

  const layoutWarnings = [
    ...checkLayout(
      [
        mk('off', 1800, 100, 300, 40, { ink: { x: 1800, y: 100, w: 300, h: 40 }, fontSize: 40 }),
        mk('a', 100, 100, 200, 40, { ink: { x: 100, y: 100, w: 200, h: 40 }, fontSize: 40 }),
        mk('b', 250, 100, 200, 40, { ink: { x: 250, y: 100, w: 200, h: 40 }, fontSize: 40 }),
        mk('tiny', 100, 300, 100, 16, { ink: { x: 100, y: 300, w: 100, h: 16 }, fontSize: 14 }),
        mk('brief', 100, 500, 500, 48, {
          text: 'Too many English words shown way too briefly',
          duration: 0.4,
          fontSize: 48,
          ink: { x: 100, y: 500, w: 500, h: 48 },
        }),
      ],
      1920,
      1080,
    ),
    ...checkWrapConsistency([
      mk('w1', 100, 900, 600, 50, { lineCount: 1, fontSize: 48 }),
      mk('w2', 100, 900, 600, 50, { lineCount: 1, fontSize: 48 }),
      mk('w3', 100, 900, 600, 50, { lineCount: 1, fontSize: 48 }),
      mk('w4', 100, 800, 600, 150, { lineCount: 3, fontSize: 48 }),
    ]),
  ];

  const layoutCodes = new Set(layoutWarnings.map((w) => w.code));
  for (const w of layoutWarnings) {
    assert.ok(w.code && isRegisteredReasonCode(w.code), `unregistered layout code: ${String(w.code)}`);
  }
  for (const expected of [
    'LAYOUT_OUTSIDE_CANVAS',
    'LAYOUT_OVERLAP',
    'LAYOUT_TEXT_TOO_SMALL',
    'LAYOUT_TEXT_TOO_BRIEF',
    'LAYOUT_WRAP_OUTLIER',
  ]) {
    assert.ok(layoutCodes.has(expected as any), `expected layout checker to emit ${expected}`);
  }

  // 2. Brief checker
  const proj = check(base([{ id: 't1', type: 'text', text: 'Alpha', start: 0, duration: 5, fontSize: 48 }])).project!;
  const briefRes = checkBrief(
    proj,
    parseBrief(JSON.stringify({ width: 1080, height: 1920, fps: 60, duration: 10, mustContainText: ['Beta'] }), 'b.json'),
  );
  const briefCodes = new Set(briefRes.items.filter((i) => !i.ok).map((i) => i.code));
  for (const c of briefCodes) assert.ok(c && isRegisteredReasonCode(c), `unregistered brief code: ${String(c)}`);
  for (const expected of ['BRIEF_CANVAS_MISMATCH', 'BRIEF_FPS_MISMATCH', 'BRIEF_DURATION_MISMATCH', 'BRIEF_MISSING_TEXT']) {
    assert.ok(briefCodes.has(expected as any), `expected brief checker to emit ${expected}`);
  }

  // 3. License checker
  const licProj = check(
    base([
      { id: 'img', type: 'image', src: 'media/photo.png', start: 0, duration: 3 },
      { id: 'txt', type: 'text', text: 'Hi', start: 0, duration: 3, fontFamily: 'Segoe UI' },
    ]),
  ).project!;
  const ledger = scanProjectLicenses(licProj, { installedFamilies: new Set(['segoe ui']) });
  const licCodes = new Set(ledger.warnings.map((w) => w.code));
  for (const w of ledger.warnings) assert.ok(isRegisteredReasonCode(w.code), `unregistered license code: ${w.code}`);
  assert.ok(licCodes.has('LICENSE_MISSING_MEDIA'));
  assert.ok(licCodes.has('LICENSE_SYSTEM_FONT'));

  // 4. Core validate/resolve issues classified to registered codes
  const badChecks = [
    check(base([{ id: 'c1', type: 'text', text: 'x', start: 0, duration: 2, durration: 1 }])),
    check(base([{ id: 'c1', type: 'text', style: 'nope', text: 'x', start: 0, duration: 2 }])),
    check(base([{ id: 'c1', type: 'text', text: '$missingConst', start: 0, duration: 2 }])),
    check(
      base([
        {
          id: 'c1',
          type: 'text',
          text: 'x',
          start: 0,
          duration: 3,
          opacity: [
            { t: 2, v: 1 },
            { t: 1, v: 0 },
          ],
        },
      ]),
    ),
    check(
      base([
        { id: 'c1', type: 'color', color: '#000', start: 0, duration: 2 },
        { id: 'c2', type: 'color', color: '#111', start: 3, duration: 2, transitionIn: { type: 'crossfade', duration: 0.5 } },
      ]),
    ),
  ];
  const valCodes = new Set(
    badChecks.flatMap((r) => r.issues.map((i) => classifyIssueCode(i)).filter((c): c is NonNullable<typeof c> => !!c)),
  );
  for (const c of valCodes) assert.ok(isRegisteredReasonCode(c), `unregistered classified code: ${c}`);
  for (const expected of [
    'VAL_UNKNOWN_FIELD',
    'VAL_UNKNOWN_STYLE',
    'VAL_UNKNOWN_CONSTANT',
    'TL_KEYFRAME_ORDER',
    'TL_TRANSITION_ADJACENCY',
  ]) {
    assert.ok(valCodes.has(expected as any), `expected classifyIssueCode to emit ${expected}`);
  }
});
