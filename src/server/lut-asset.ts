// .cube files of "lut" grade layers as project assets: read and checked when the project loads
// (errors with the line number), served to the page by id (/media/<id>), loaded into the LUT store
// for the Node-side tools (CPU reference, tests).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { describeCube, parseCube } from '../core/grade/cube.ts';
import { lutStore } from '../core/grade/lut-store.ts';
import type { AssetInfo, RProject } from '../core/types.ts';

const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex');

/** The asset of a .cube file, or an error message that names the line. */
export function loadLutAsset(abs: string, src: string): { abs: string; asset?: AssetInfo; error?: string } {
  if (!/\.cube$/i.test(abs)) return { abs, error: `"${src}" is not a .cube LUT file` };
  try {
    const text = fs.readFileSync(abs, 'utf8');
    const lut = parseCube(text);
    const id = sha1('lut|' + abs.toLowerCase()).slice(0, 12);
    const version = sha1(text).slice(0, 12);
    return { abs, asset: { id, path: abs, url: `/media/${id}?v=${version}`, kind: 'lut', version, lut: describeCube(lut), deps: [abs] } };
  } catch (e) {
    return { abs, error: `LUT "${src}" ${(e as Error).message}` };
  }
}

/** Load the LUT files of a project into the LUT store (Node side: tools and tests). */
export function loadProjectLuts(p: RProject): void {
  for (const a of [p, ...Object.values(p.comps ?? {})].flatMap((x) => Object.values(x.assets)))
    if (a.kind === 'lut' && !lutStore.has(a.id, a.version)) lutStore.load(a.id, a.version, fs.readFileSync(a.path, 'utf8'));
}
