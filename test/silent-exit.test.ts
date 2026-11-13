// A command never ends silently: the render daemon's answer cut off mid-way is an error (it used to
// leave the client waiting forever — and Node then ended the command with exit code 0 and no output),
// and a command whose awaited work can no longer finish says so and exits 3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { post } from '../src/cli/daemon-client.ts';

test('daemon client: an answer cut off mid-way rejects instead of hanging', async () => {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"result":');
      setTimeout(() => req.socket.destroy(), 30);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  try {
    await assert.rejects(post(port, '/job', {}, 60000), /the render daemon closed the connection before its answer to \/job was complete/);
    // a whole answer still arrives
    const ok = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => res.end('{"ok":true}'));
    });
    await new Promise<void>((r) => ok.listen(0, '127.0.0.1', () => r()));
    assert.deepEqual(await post((ok.address() as { port: number }).port, '/status', {}, 5000), { ok: true });
    ok.close();
  } finally {
    server.close();
  }
});

test('ave: a command left waiting for nothing ends with exit 3 and a message, not silently', () => {
  const r = spawnSync(process.execPath, ['ave.mjs', 'validate', 'examples/demo.json'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, AVE_TEST_HANG: '1' } });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /error: ave validate examples\/demo\.json stopped before it finished: it was waiting for work that can no longer complete/);
});
