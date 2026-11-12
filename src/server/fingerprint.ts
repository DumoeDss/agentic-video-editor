import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TOOL_ROOT } from './paths.ts';

function esbuildVersion(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(TOOL_ROOT, 'node_modules', 'esbuild', 'package.json'), 'utf8')).version;
  } catch {
    return '?';
  }
}

/** Fingerprint of the tool's sources (changes whenever any file under src/ changes). */
export function sourceFingerprint(): string {
  const parts: string[] = [esbuildVersion(), process.version];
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
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}
