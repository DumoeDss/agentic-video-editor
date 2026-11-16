// Families from the font store (src/server/font-store.ts) for a loaded project: a family the project asks for
// and the store has is loaded by every page from the store's file (like a "fontMap" entry), whether or not it
// is installed — so a render uses it the moment it was fetched, and every render uses the same file.
import type { RProject } from '../core/types.ts';
import { probe, assetFromProbe } from './probe.ts';
import { ensureFamilies, fontFetchAllowed, fontSettings, storeFamily, type EnsureResult } from './font-store.ts';
import { resetInstalledFonts } from './system-fonts.ts';

/** Add a stored family's faces to the project's fonts (once). */
export async function attachStoreFamily(p: RProject, family: string): Promise<boolean> {
  const fam = storeFamily(family);
  if (!fam) return false;
  for (const face of fam.faces) {
    const a = assetFromProbe(await probe(face.file));
    if (p.fonts.some((f) => f.asset === a.id && f.family.toLowerCase() === fam.family.toLowerCase())) continue;
    p.assets[a.id] = a;
    p.fonts.push({ family: family, asset: a.id, weight: face.weight, style: face.style });
  }
  return true;
}

/**
 * The families a project wants that nothing else provides: from the store, fetched first when the command
 * draws (render, frame, preview, lyric try …) and downloading is on. Returns what happened per family.
 */
export async function provideFamilies(p: RProject | undefined, families: string[]): Promise<Map<string, EnsureResult>> {
  const res = await ensureFamilies(families, { fetch: fontFetchAllowed(), log: (s) => process.stderr.write(`${s}\n`) });
  if (res.some((r) => r.state === 'fetched')) resetInstalledFonts();
  if (p) for (const r of res) if (r.state === 'store' || r.state === 'fetched') await attachStoreFamily(p, r.family);
  return new Map(res.map((r) => [r.family.toLowerCase(), r]));
}

/** What to tell about a family nothing provides (the end of a warning). */
export function missingFontHint(r: EnsureResult | undefined): string {
  const s = fontSettings();
  if (!s.download) return 'downloading fonts is off (AVE_FONT_DOWNLOAD / ave.config.json "fonts": { "download": false })';
  if (!r || r.state === 'off') return 'it is fetched from Google Fonts (open fonts only) when the film is rendered or previewed, or now with `ave fonts install`';
  if (r.state === 'unavailable') return `it could not be fetched: ${r.reason}`;
  return '';
}
