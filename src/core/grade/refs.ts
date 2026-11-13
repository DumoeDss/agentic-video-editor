// Files referenced by grade layers ("lut" layers: "src": "luts/x.cube"): collected with the other
// media of a project, resolved to asset ids (the layer gets "asset"). Called from src/core/resolve.ts.
import type { AssetInfo } from '../types.ts';

/** The .cube files of a clip's grade stack: [src, path of the "src" field]. */
export function gradeFileRefs(clip: any, path: PropertyKey[]): Array<{ src: string; path: PropertyKey[] }> {
  const out: Array<{ src: string; path: PropertyKey[] }> = [];
  if (Array.isArray(clip?.grade))
    clip.grade.forEach((l: any, i: number) => l?.type === 'lut' && typeof l.src === 'string' && out.push({ src: l.src, path: [...path, 'grade', i, 'src'] }));
  return out;
}

/** Resolved props: each "lut" layer gets the asset id of its file (lookup reports a missing / unreadable file). */
export function gradeAssets(grade: unknown, path: PropertyKey[], lookup: (src: string, path: PropertyKey[]) => AssetInfo | undefined): unknown {
  if (!Array.isArray(grade) || !grade.some((l) => l?.type === 'lut')) return grade;
  return grade.map((l: any, i: number) => {
    if (l?.type !== 'lut' || typeof l.src !== 'string') return l;
    const a = lookup(l.src, [...path, i, 'src']);
    return a ? { ...l, asset: a.id } : l;
  });
}
