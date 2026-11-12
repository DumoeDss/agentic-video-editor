import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';
import { plainText } from '../src/plugins/clip-types/text.ts';

const proj = (clips: unknown[], extra: object = {}) => ({ ...base(clips), ...extra });

test('styles: merged into clips, clip fields win, later styles win, styles can extend styles', () => {
  const r = check(
    proj(
      [
        { id: 'a', type: 'text', text: '01', start: 0, duration: 1, style: 'num' },
        { id: 'b', type: 'text', text: 'x', start: 0, duration: 1, style: ['num', 'big'], color: '#ff0000' },
      ],
      {
        styles: {
          base: { fontWeight: 700, align: 'left', anchor: [0, 0.5] },
          num: { style: 'base', fontFamily: 'Mono', fontSize: 56, color: '#5eead4' },
          big: { fontSize: 90 },
        },
      },
    ),
  );
  assert.deepEqual(r.errors, []);
  const [a, b] = r.project!.tracks[0].clips;
  assert.equal(a.props.fontWeight, 700);
  assert.equal(a.props.fontFamily, 'Mono');
  assert.deepEqual(a.props.anchor, [0, 0.5]);
  assert.equal(b.props.fontSize, 90);
  assert.equal(b.props.color, '#ff0000');
  assert.equal(a.props.style, undefined);
});

test('constants: "$name" anywhere (numbers, colors, arrays, inside styles); "$$" escapes', () => {
  const r = check(
    proj(
      [
        { id: 'a', type: 'text', text: '$$5 off', start: 0, duration: '$len', position: ['$left', 190], style: 'accent' },
        { id: 'b', type: 'text', text: '$ ave frame', start: 0, duration: 1 },
      ],
      { constants: { left: 160, len: 2.5, accent: '#5eead4' }, styles: { accent: { color: '$accent' } } },
    ),
  );
  assert.deepEqual(r.errors, []);
  const [a, b] = r.project!.tracks[0].clips;
  assert.deepEqual(a.props.position, [160, 190]);
  assert.equal(a.duration, 2.5);
  assert.equal(a.props.color, '#5eead4');
  assert.equal(a.props.text, '$5 off');
  assert.equal(b.props.text, '$ ave frame'); // not a reference (not an identifier)
});

test('unknown style / constant: error at the reference, with did-you-mean', () => {
  const r = check(
    proj([{ type: 'text', text: 'x', start: 0, duration: 1, style: 'nmu', color: '$acent' }], {
      constants: { accent: '#fff' },
      styles: { num: { fontSize: 50 } },
    }),
  );
  const s = r.errors.find((e) => e.path === 'tracks[0].clips[0].style')!;
  assert.match(s.message, /unknown style "nmu" \(did you mean "num"\?\)/);
  const c = r.errors.find((e) => e.path === 'tracks[0].clips[0].color')!;
  assert.match(c.message, /unknown constant "\$acent" \(did you mean "accent"\?\)/);
});

test('an invalid value from a style is reported at the style, naming the clip that uses it', () => {
  const r = check(
    proj([{ id: 'title', type: 'text', text: 'x', start: 0, duration: 1, style: 'head' }], {
      styles: { head: { fontSize: -5, fontWieght: 800 } },
    }),
  );
  const size = r.errors.find((e) => e.path === 'styles.head.fontSize')!;
  assert.ok(size, JSON.stringify(r.errors, null, 1));
  assert.match(size.message, /must be > 0, got -5 \(used at tracks\[0\]\.clips\[0\]\.fontSize\)/);
  assert.equal(size.context, 'clip "title" (text) on track "main"');
  const typo = r.errors.find((e) => e.path === 'styles.head.fontWieght')!;
  assert.match(typo.message, /did you mean "fontWeight"/);
});

test('an invalid constant value is reported at the constant, via the style that uses it', () => {
  const r = check(
    proj([{ id: 't', type: 'text', text: 'x', start: 0, duration: 1, style: 's' }], {
      constants: { accent: 'blurple' },
      styles: { s: { color: '$accent' } },
    }),
  );
  const e = r.errors.find((i) => i.path === 'constants.accent')!;
  assert.ok(e, JSON.stringify(r.errors, null, 1));
  assert.match(e.message, /invalid color "blurple"/);
  assert.match(e.message, /via styles\.s\.color; used at tracks\[0\]\.clips\[0\]\.color/);
});

test('style cycles and unused definitions', () => {
  const r = check(proj([{ type: 'text', text: 'x', start: 0, duration: 1, style: 'a' }], { styles: { a: { style: 'b' }, b: { style: 'a' }, c: {} }, constants: { k: 1 } }));
  assert.ok(r.errors.some((e) => /extends itself/.test(e.message)), JSON.stringify(r.errors));
  assert.ok(r.warnings.some((w) => w.path === 'styles.c' && /never used/.test(w.message)));
  assert.ok(r.warnings.some((w) => w.path === 'constants.k' && /never used/.test(w.message)));
});

test('rich text: runs validate per run; styles apply to runs', () => {
  const r = check(
    proj([{ id: 'h', type: 'text', start: 0, duration: 1, text: [{ text: '01 ', style: 'num' }, '工程文件是唯一真相'] }], {
      styles: { num: { fontFamily: 'Mono', color: '#5eead4', fontWeight: 700 } },
    }),
  );
  assert.deepEqual(r.errors, []);
  const t = r.project!.tracks[0].clips[0].props.text;
  assert.deepEqual(t[0], { text: '01 ', fontFamily: 'Mono', color: '#5eead4', fontWeight: 700 });
  assert.equal(plainText(t), '01 工程文件是唯一真相');
  const bad = check(proj([{ type: 'text', start: 0, duration: 1, text: ['a', { text: 'b', fontWeight: 'heavy', size: 3 }] }]));
  assert.ok(bad.errors.some((e) => e.path === 'tracks[0].clips[0].text[1].fontWeight'), JSON.stringify(bad.errors));
  assert.ok(bad.errors.some((e) => e.path === 'tracks[0].clips[0].text[1].size'));
});

test('one round: field errors and semantic errors of different clips, and of the same clip, are reported together', () => {
  const r = check(
    base([
      { id: 'a', type: 'text', text: 'x', start: 0, duration: 1, fontsize: 40, opacity: [{ t: 1, v: 1 }, { t: 0.5, v: 0 }] },
      { id: 'b', type: 'color', color: '#000', start: 2, end: 1 },
      { id: 'c', type: 'color', color: 'blurple', start: 0, duration: 1 },
    ]),
  );
  const paths = r.errors.map((e) => e.path);
  assert.ok(paths.includes('tracks[0].clips[0].fontsize'), paths.join('\n'));
  assert.ok(paths.includes('tracks[0].clips[0].opacity[1].t'), paths.join('\n')); // keyframe order, same clip
  assert.ok(paths.includes('tracks[0].clips[1].end'), paths.join('\n')); // end before start
  assert.ok(paths.includes('tracks[0].clips[2].color'), paths.join('\n'));
  assert.equal(r.project, undefined);
});

test('one round: a misspelled timing field does not cascade into a "duration required" error', () => {
  const r = check(base([{ type: 'color', color: '#000', start: 0, durration: 2 }]));
  assert.equal(r.errors.length, 1, JSON.stringify(r.errors));
  assert.match(r.errors[0].message, /did you mean "duration"/);
});
