// Bundles the browser entry points with esbuild. Cached on disk, keyed by the source files'
// sizes/mtimes, so editing a plugin is picked up automatically (no build step to remember).
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { TOOL_ROOT, cacheSubdir } from './paths.ts';
import { sha1 } from './probe.ts';

export type BundleName = 'render' | 'preview';

const ENTRY: Record<BundleName, string> = {
  render: path.join(TOOL_ROOT, 'src', 'web', 'render-entry.ts'),
  preview: path.join(TOOL_ROOT, 'src', 'web', 'preview-entry.ts'),
};

function sourceFingerprint(): string {
  const parts: string[] = [esbuild.version];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) {
        const st = fs.statSync(p);
        parts.push(`${p}:${st.size}:${st.mtimeMs}`);
      }
    }
  };
  walk(path.join(TOOL_ROOT, 'src'));
  return sha1(parts.join('|')).slice(0, 16);
}

const memo = new Map<string, Promise<string>>();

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
  return code;
}
