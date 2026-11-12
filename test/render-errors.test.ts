// Classification of render-page failures and `frame` output names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPageError, frameRanges } from '../src/cli/commands/render.ts';

test('frame ranges for messages', () => {
  assert.equal(frameRanges([400, 401, 402, 410, 412, 413]), '400–402, 410, 412–413');
  assert.equal(frameRanges([]), '');
});
import { outputNames } from '../src/cli/commands/frame.ts';

test('page errors: tagged upload failures are retriable and say which side failed', () => {
  const e = new Error(
    'page.evaluate: Error: [ave:upload:retry:688] browser side: could not send frame 688 to the local server after 4 attempts: the browser could not keep the frame in memory (TypeError: Failed to fetch)\n' +
      '    at taggedError2 (http://127.0.0.1:62525/bundle/render.js:24445:10)\n    at async <anonymous>:381:23',
  );
  const none = classifyPageError(e, []);
  assert.equal(none.kind, 'upload');
  assert.equal(none.retriable, true);
  assert.equal(none.frame, 688);
  assert.doesNotMatch(none.message, /bundle\/render\.js|<anonymous>/);
  assert.match(none.message, /server side: the local server never received this upload/);
  const seen = classifyPageError(e, [{ key: '688', message: 'the browser closed the connection while sending after 65536 of 3110400 bytes' }]);
  assert.match(seen.message, /server side: the browser closed the connection while sending after 65536 of 3110400 bytes/);
});

test('page errors: module failures and lost contexts are fatal; module stacks are kept; crashes are retriable', () => {
  const m = classifyPageError(
    new Error('page.evaluate: Error: [ave:render:fatal:35] module clip "m" (E:\\x\\boom.mjs) failed in render() at clip frame 5 (project frame 35): boom\nError: boom\n    at explode (E:\\x\\boom.mjs:8:9)'),
  );
  assert.equal(m.retriable, false);
  assert.equal(m.frame, 35);
  assert.match(m.message, /at explode \(E:\\x\\boom\.mjs:8:9\)/);
  const w = classifyPageError(new Error('[ave:webgl:fatal:20] module clip "scene": the WebGL context was lost at clip frame 20'));
  assert.equal(w.kind, 'webgl');
  assert.equal(w.retriable, false);
  const c = classifyPageError(new Error('page.evaluate: Target crashed'));
  assert.equal(c.kind, 'crash');
  assert.equal(c.retriable, true);
  const u = classifyPageError(new Error('something else'));
  assert.equal(u.retriable, false);
});

test('frame output names: exact for one frame, _fNNNNN for several or with --suffix, placeholders', () => {
  assert.deepEqual(outputNames('out/m.png', [30], 30), ['out/m.png']);
  assert.deepEqual(outputNames('out/m.png', [30, 75], 30), ['out/m_f00030.png', 'out/m_f00075.png']);
  assert.deepEqual(outputNames('out/m.png', [30], 30, true), ['out/m_f00030.png']);
  assert.deepEqual(outputNames('out/m_{frame}.png', [30], 30), ['out/m_00030.png']);
  assert.deepEqual(outputNames('out/t{time}.png', [75], 30), ['out/t2.500.png']);
});
