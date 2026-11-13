// Automatic contact-sheet frames: the first frame (the cover a player shows), shortly after every
// visual clip starts, the middle of every transition (the best frames to check scene changes) and the
// last frame. Pure.
import { reg } from './hub.ts';
import { allClips } from './resolve.ts';
import type { RProject } from './types.ts';

export interface SheetPick {
  frame: number;
  label: string;
  kind: 'clip' | 'transition' | 'first' | 'last';
}

/**
 * Picks in [from, to): the first frame `from` and the last frame `to - 1`; a clip contributes the
 * frame `min(0.5 s, half its length)` after its start; clip picks closer than ~0.35 s are merged into
 * one (the latest, so every merged clip has started).
 */
export function autoPicks(p: RProject, from = 0, to = p.frameCount): SheetPick[] {
  const fps = p.fps;
  const clipPicks: SheetPick[] = [];
  const transPicks: SheetPick[] = [];
  for (const { clip, track, groups } of allClips(p)) {
    const def = reg().clipTypes.get(clip.type);
    if (!def || def.track !== 'visual') continue;
    if (track.type === 'visual' && track.hidden) continue;
    const len = clip.endFrame - clip.startFrame;
    const f = clip.startFrame + Math.min(Math.round(0.5 * fps), Math.floor(len / 2));
    if (f >= from && f < to) clipPicks.push({ frame: f, label: clip.id, kind: 'clip' });
    const t = clip.transitionIn;
    if (t) {
      const list = groups.length ? groups[groups.length - 1].children! : track.clips;
      const mid = Math.floor((t.startFrame + t.endFrame - 1) / 2);
      if (mid >= from && mid < to) transPicks.push({ frame: mid, label: `${t.type} ${list[t.from]?.id ?? '?'}→${clip.id}`, kind: 'transition' });
    }
  }
  clipPicks.sort((a, b) => a.frame - b.frame);
  const gap = Math.max(1, Math.round(0.35 * fps));
  const merged: Array<{ first: number; frame: number; ids: string[] }> = [];
  for (const c of clipPicks) {
    const last = merged[merged.length - 1];
    if (last && c.frame - last.first <= gap) {
      last.frame = Math.max(last.frame, c.frame);
      last.ids.push(c.label);
    } else merged.push({ first: c.frame, frame: c.frame, ids: [c.label] });
  }
  const out: SheetPick[] = merged.map((m) => ({
    frame: m.frame,
    kind: 'clip',
    label: m.ids.length > 3 ? `${m.ids.slice(0, 3).join(', ')} +${m.ids.length - 3}` : m.ids.join(', '),
  }));
  for (const t of transPicks) {
    const same = out.find((o) => o.kind === 'transition' && o.frame === t.frame);
    if (same) same.label += `; ${t.label}`;
    else out.push(t);
  }
  // the ends, unless a pick already shows that very frame
  if (to > from && !out.some((o) => o.frame === from)) out.push({ frame: from, kind: 'first', label: from === 0 ? 'first frame (cover)' : 'first frame' });
  if (to - 1 > from && !out.some((o) => o.frame === to - 1)) out.push({ frame: to - 1, kind: 'last', label: 'last frame' });
  const order = { first: 0, clip: 1, transition: 2, last: 3 };
  return out.sort((a, b) => a.frame - b.frame || order[a.kind] - order[b.kind]);
}
