// ave list <kind> <name>, ave list <name>, --names: one entry instead of a 65 KB listing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ave = (...args: string[]) => {
  const r = spawnSync(process.execPath, ['ave.mjs', 'list', ...args], { encoding: 'utf8', windowsHide: true });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

test('list: one entry by kind and name, a name alone in every list, names only, suggestions', () => {
  const one = ave('effects', 'softBlur', '--json');
  assert.equal(one.code, 0, one.err);
  const j = JSON.parse(one.out);
  assert.deepEqual(Object.keys(j), ['effects']);
  assert.deepEqual(
    j.effects.map((e: any) => e.name),
    ['softBlur'],
  );
  assert.ok(j.effects[0].params.radius);

  const any = ave('blurDissolve');
  assert.equal(any.code, 0, any.err);
  assert.match(any.out, /^transitions:\n {2}blurDissolve /);
  assert.ok(any.out.length < 1500, `one entry, not the whole list (${any.out.length} chars)`);

  const names = ave('transitions', '--names');
  assert.equal(names.code, 0);
  assert.match(names.out, /^transitions \(\d+\): .*\bcrossfade\b/);
  assert.equal(names.out.trim().split('\n').length, 1);

  const typo = ave('effects', 'softblr');
  assert.equal(typo.code, 1);
  assert.match(typo.err, /"softblr" is not in effects \(did you mean "softBlur"\?\)/);

  const kind = ave('efects');
  assert.equal(kind.code, 2);
  assert.match(kind.err, /neither a list .* nor the name of an entry \(did you mean "effects"\?\)/);
});
