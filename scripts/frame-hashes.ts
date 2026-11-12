#!/usr/bin/env node
// Backward-compatibility proof: sha256 of the raw RGBA pixels of EVERY frame of each project, plus a
// sha256 of the float audio mix. Run it before and after a change and compare.
//
//   node scripts/frame-hashes.ts <project.json>... --out hashes.json [--step n] [--compare baseline.json]
//
// Exit code 1 when --compare finds a difference.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { redirectTempDir } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { openSession, prefetchVideoFrames } from '../src/cli/session.ts';
import { mixAudio } from '../src/server/audio.ts';

redirectTempDir();
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' }, step: { type: 'string' }, compare: { type: 'string' }, parallel: { type: 'string' } },
});
const step = values.step ? parseInt(values.step, 10) : 1;
const parallel = values.parallel ? parseInt(values.parallel, 10) : 4;
const result: Record<string, { frames: number; audio: string | null; hashes: Record<string, string> }> = {};

for (const file of positionals) {
  const t0 = Date.now();
  const load = await loadProject(file);
  if (!load.ok || !load.project) {
    console.error(`${file}: invalid\n${load.issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`);
    process.exit(2);
  }
  const p = load.project;
  const frames = Array.from({ length: Math.ceil(p.frameCount / step) }, (_, i) => i * step);
  await prefetchVideoFrames(p, frames);
  const mix = await mixAudio(p);
  const audio = mix.sources ? crypto.createHash('sha256').update(Buffer.from(mix.samples.buffer, mix.samples.byteOffset, mix.samples.byteLength)).digest('hex') : null;
  const session = await openSession(load, parallel);
  const hashes: Record<string, string> = {};
  try {
    session.server.addSink('drop', () => {});
    const parts = await Promise.all(
      session.pages.map((page, r) =>
        page.evaluate((o) => (window as any).__ave.renderFrames(o), {
          frames: frames.filter((_, i) => i % session.pages.length === r),
          scale: 1,
          sink: '/api/sink/drop',
          // the hash is taken over the raw RGBA pixels; only a small JPEG is uploaded (and dropped)
          format: 'jpeg',
          quality: 0.3,
          hash: true,
        }),
      ),
    );
    for (const part of parts) Object.assign(hashes, part);
  } finally {
    await session.close();
  }
  const key = path.relative(process.cwd(), path.resolve(file)).replace(/\\/g, '/');
  result[key] = { frames: frames.length, audio, hashes };
  console.log(`${key}: ${frames.length} frames hashed, audio ${audio ? audio.slice(0, 16) + '…' : 'none'} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

if (values.out) {
  fs.mkdirSync(path.dirname(path.resolve(values.out)), { recursive: true });
  fs.writeFileSync(values.out, JSON.stringify(result, null, 1));
}

if (values.compare) {
  const base = JSON.parse(fs.readFileSync(values.compare, 'utf8')) as typeof result;
  let bad = 0;
  for (const [key, r] of Object.entries(result)) {
    const b = base[key];
    if (!b) {
      console.log(`${key}: not in baseline`);
      bad++;
      continue;
    }
    const diff = Object.keys(r.hashes).filter((f) => b.hashes[f] !== r.hashes[f]);
    const audioSame = b.audio === r.audio;
    console.log(`${key}: ${Object.keys(r.hashes).length - diff.length}/${Object.keys(r.hashes).length} frames identical${diff.length ? ` (differ: ${diff.slice(0, 20).join(',')})` : ''}; audio mix ${audioSame ? 'identical' : 'DIFFERS'}`);
    if (diff.length || !audioSame) bad++;
  }
  process.exit(bad ? 1 : 0);
}
process.exit(0);
