// The fonts text clips ask for (font stacks with the clips using them), for `ave validate` and `ave fonts`.
// Pure: whether a family is installed is the caller's question (src/server/system-fonts.ts).
import { allClips } from './resolve.ts';
import type { JsonPath } from './errors.ts';
import type { RClip, RProject } from './types.ts';

/** CSS generic families: every machine resolves them to something. */
export const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'emoji', 'math', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded']);

export interface FontUse {
  /** the stack as written (first choice first) */
  stack: string[];
  /** ids of the text clips using it */
  clips: string[];
  /** where the first one is (the clip's fontFamily, or a run's) */
  path: JsonPath;
}

/** Every distinct font stack of the text clips (clip fontFamily and runs' fontFamily), in project order. */
export function textFontStacks(p: RProject): FontUse[] {
  const uses = new Map<string, FontUse>();
  const add = (fam: unknown, clip: RClip, sub: Array<string | number>) => {
    const stack = (Array.isArray(fam) ? fam : [fam]).filter((f): f is string => typeof f === 'string' && f.trim() !== '').map((f) => f.trim());
    if (!stack.length) return;
    const key = stack.map((f) => f.toLowerCase()).join('\n');
    let u = uses.get(key);
    if (!u) uses.set(key, (u = { stack, clips: [], path: [...clip.jsonPath, ...sub] }));
    if (!u.clips.includes(clip.id)) u.clips.push(clip.id);
  };
  for (const { clip } of allClips(p)) {
    if (clip.type !== 'text') continue;
    add(clip.props.fontFamily, clip, ['fontFamily']);
    if (Array.isArray(clip.props.text)) clip.props.text.forEach((r: any, i: number) => r && typeof r === 'object' && add(r.fontFamily, clip, ['text', i, 'fontFamily']));
  }
  return [...uses.values()];
}

/** Ids of text clips that name no font at all (they get the system's UI font). */
export function textsWithoutFont(p: RProject): string[] {
  const ids: string[] = [];
  for (const { clip } of allClips(p)) if (clip.type === 'text' && clip.props.fontFamily === undefined) ids.push(clip.id);
  return ids;
}

export type FontSource = 'generic' | 'project' | 'installed' | 'missing';

/** Where the family a stack really gets comes from: the first family that is generic, in the project or installed. */
export function stackSource(stack: string[], projectFamilies: Set<string>, installed: (family: string) => boolean): { family: string; source: FontSource } {
  for (const f of stack) {
    const l = f.toLowerCase();
    if (GENERIC_FAMILIES.has(l)) return { family: f, source: 'generic' };
    if (projectFamilies.has(l)) return { family: f, source: 'project' };
    if (installed(f)) return { family: f, source: 'installed' };
  }
  return { family: stack[0], source: 'missing' };
}

/** "a, b, c +4" */
export function idList(ids: string[], max = 4): string {
  return ids.length > max ? `${ids.slice(0, max).join(', ')} +${ids.length - max}` : ids.join(', ');
}
