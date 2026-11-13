// Bundles the browser entry points with esbuild. Cached on disk, keyed by the source files'
// sizes/mtimes, so editing a plugin is picked up automatically (no build step to remember).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import { TOOL_ROOT, cacheSubdir } from './paths.ts';
import { sourceFingerprint } from './fingerprint.ts';

export type BundleName = 'render' | 'preview';

const ENTRY: Record<BundleName, string> = {
  render: path.join(TOOL_ROOT, 'src', 'web', 'render-entry.ts'),
  preview: path.join(TOOL_ROOT, 'src', 'web', 'preview-entry.ts'),
};

const memo = new Map<string, Promise<string>>();
const hashes = new Map<string, string>();

export function getBundle(name: BundleName): Promise<string> {
  const key = `${name}-${sourceFingerprint()}`;
  let p = memo.get(key);
  if (!p) {
    p = build(name, key);
    memo.set(key, p);
    p.catch(() => memo.delete(key));
  }
  return p;
}

/** The bundle and the hash of its content (pages load /bundle/<name>.<hash>.js: a new build is a new URL). */
export async function getBundleInfo(name: BundleName): Promise<{ code: string; hash: string }> {
  const key = `${name}-${sourceFingerprint()}`;
  const code = await getBundle(name);
  let hash = hashes.get(key);
  if (!hash) {
    hash = crypto.createHash('sha1').update(code).digest('hex').slice(0, 12);
    hashes.set(key, hash);
  }
  return { code, hash };
}

async function build(name: BundleName, key: string): Promise<string> {
  const file = path.join(cacheSubdir('bundle'), key + '.js');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const r = await esbuild.build({
    entryPoints: [ENTRY[name]],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'chrome110',
    platform: 'browser',
    sourcemap: name === 'preview' ? 'inline' : false,
    logLevel: 'silent',
    legalComments: 'none',
  });
  const code = r.outputFiles[0].text;
  fs.writeFileSync(file, code);
  pruneBundles(path.dirname(file));
  return code;
}

/** Keep only the newest bundles (one per source state is written whenever the tool's code changes). */
function pruneBundles(dir: string): void {
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.js'))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(6)) fs.rmSync(path.join(dir, f), { force: true });
  } catch {
    /* best effort */
  }
}
