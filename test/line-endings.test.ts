// Line endings: tracked text files are LF (.gitattributes). A file written with CRLF by an editor or a
// tool turns its diff into a whole-file change and makes merges conflict on every line. Files committed
// with CRLF before .gitattributes existed are listed there as -text (left as they are); nothing else may
// have a CR. Skipped outside a git checkout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = spawnSync('git', ['ls-files', '--eol'], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });

test('tracked text files have LF line endings (in the index and in the checkout)', { skip: git.status !== 0 && 'not a git checkout' }, () => {
  const bad: string[] = [];
  let n = 0;
  for (const line of git.stdout.split('\n')) {
    // "i/lf    w/crlf  attr/text=auto eol=lf \tpath"
    const m = /^i\/(\S*)\s+w\/(\S*)\s+attr\/(.*?)\s*\t(.+)$/.exec(line);
    if (!m) continue;
    n++;
    const [, index, work, attr, file] = m;
    if (/(^|\s)-text(\s|$)/.test(attr)) continue;
    if (/crlf|mixed/.test(index) || /crlf|mixed/.test(work)) bad.push(`${file} (index ${index}, checkout ${work})`);
  }
  assert.ok(n > 100, `git ls-files --eol listed ${n} files`);
  assert.deepEqual(bad, [], 'files with CR line endings — convert them to LF (the content unchanged)');
});
