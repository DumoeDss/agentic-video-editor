import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

/** Root of the tool's repository. */
export const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Cache directory (decoded frames, probe results, bundles, audio mixes). Override with AVE_CACHE_DIR. */
export const CACHE_DIR = process.env.AVE_CACHE_DIR ? path.resolve(process.env.AVE_CACHE_DIR) : path.join(TOOL_ROOT, '.cache');

export function cacheSubdir(name: string): string {
  const d = path.join(CACHE_DIR, name);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
