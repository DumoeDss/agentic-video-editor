// The fonts the lyric engine really draws with (ave lyric fonts, scripts/lyric-fonts.ts): what the page's font probe
// (src/web/lyric-adapter.ts, fonts()) saw at a moment — per canvas font, how many characters, how many of the shot's
// lyric line — read as font families. A Latin-only face (IBM Plex Mono, the engine's HUD face) draws Japanese with
// the next family of its list. HUD text (the mono face, none of the lyric's characters) is told apart: a film's
// family count leaves it out.

/** One canvas font of a probe frame (fonts() of the adapter). */
export interface ProbeFont {
  font: string;
  n: number;
  lyric: number;
  latin: number;
  size: number;
  a: number;
  chars: string;
}
export interface FontFrame {
  t: number;
  cut: { line: number; text: string; layout: string } | null;
  fonts: ProbeFont[];
  /** the families of the clip's font roles (the style's, after "fontRoles") */
  roles?: Record<string, string[]>;
}

/** A family drawn at a moment. */
export interface FamilyUse {
  family: string;
  weights: number[];
  /** characters of the shot's lyric line drawn in it / other characters */
  lyric: number;
  other: number;
  /** HUD: the engine's mono face, no lyric character */
  hud: boolean;
  /** largest size (px on the probe canvas) */
  size: number;
}

/** Faces with no Japanese: the browser draws Japanese characters with the next family of the list. */
const LATIN_ONLY = new Set(['ibm plex mono']);
/** The engine's HUD face. */
const HUD_FACE = 'ibm plex mono';
const GENERIC = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui']);

/** "900 64px "Noto Sans JP", sans-serif" → weight 900, families ["Noto Sans JP", "sans-serif"]. */
export function parseCanvasFont(font: string): { weight: number; families: string[] } {
  const m = /^(.*?)([\d.]+)px(?:\s*\/\s*\S+)?\s+(.+)$/.exec(String(font).trim());
  if (!m) return { weight: 400, families: [] };
  const pre = m[1].split(/\s+/).filter(Boolean);
  let weight = 400;
  for (const w of pre) {
    if (/^\d{3}$/.test(w)) weight = +w;
    else if (w === 'bold') weight = 700;
  }
  const families = m[3]
    .split(',')
    .map((f) => f.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
  return { weight, families };
}

/** The families a probe frame shows, merged by family. */
export function familiesOf(frame: FontFrame): FamilyUse[] {
  const by = new Map<string, FamilyUse>();
  const put = (family: string, weight: number, lyric: number, other: number, hud: boolean, size: number) => {
    if (lyric + other <= 0) return;
    const key = family.toLowerCase();
    const e = by.get(key) ?? { family, weights: [], lyric: 0, other: 0, hud, size: 0 };
    if (!e.weights.includes(weight)) e.weights.push(weight);
    e.lyric += lyric;
    e.other += other;
    e.hud = e.hud && hud;
    e.size = Math.max(e.size, size);
    by.set(key, e);
  };
  for (const f of frame.fonts) {
    const { weight, families } = parseCanvasFont(f.font);
    const first = families[0] ?? '?';
    const lyricShare = f.n ? f.lyric / f.n : 0;
    if (LATIN_ONLY.has(first.toLowerCase())) {
      // Latin characters in the face itself, the others in the next (non-generic) family
      const next = families.slice(1).find((x) => !GENERIC.has(x.toLowerCase())) ?? first;
      const hud = first.toLowerCase() === HUD_FACE && f.lyric === 0;
      const lat = f.latin;
      const jp = f.n - f.latin;
      put(first, weight, Math.round(lat * lyricShare), lat - Math.round(lat * lyricShare), hud, f.size);
      put(next, weight, Math.round(jp * lyricShare), jp - Math.round(jp * lyricShare), hud, f.size);
    } else put(first, weight, f.lyric, f.n - f.lyric, false, f.size);
  }
  return [...by.values()].map((e) => ({ ...e, weights: e.weights.sort((a, b) => a - b) }));
}

/** Families counted for a film's look (HUD left out). */
export const countedFamilies = (uses: FamilyUse[]): FamilyUse[] => uses.filter((u) => !u.hud);
