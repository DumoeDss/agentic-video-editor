// Timeline resolution: which clips/transitions are drawn at a frame, and what media they need.
// Pure functions of (project, frame).
import { reg } from './hub.ts';
import { getEasing } from './anim.ts';
import type { MediaNeed, RClip, RProject, RTransition, RVisualTrack } from './types.ts';

export type DrawItem =
  | { kind: 'clip'; clip: RClip; local: number }
  | { kind: 'transition'; transition: RTransition; a: RClip; b: RClip; localA: number; localB: number; progress: number };

export function localTime(clip: RClip, frame: number, fps: number): number {
  return (frame - clip.startFrame) / fps;
}

/** Linear progress of a transition at a frame, strictly inside (0, 1). */
export function transitionProgress(t: RTransition, frame: number): number {
  return (frame - t.startFrame + 1) / (t.durationFrames + 1);
}

/** Items to draw for one visual track at a frame, in draw order. */
export function trackItemsAt(track: RVisualTrack, frame: number, fps: number): DrawItem[] {
  const items: DrawItem[] = [];
  for (const clip of track.clips) {
    const tin = clip.transitionIn;
    const tout = clip.transitionOut;
    // inside the incoming transition window: drawn by the transition item (emitted once, for B)
    if (tin && frame >= tin.startFrame && frame < tin.endFrame) {
      const a = track.clips[tin.from];
      const lin = transitionProgress(tin, frame);
      items.push({
        kind: 'transition',
        transition: tin,
        a,
        b: clip,
        localA: localTime(a, frame, fps),
        localB: localTime(clip, frame, fps),
        progress: getEasing(tin.ease)(lin),
      });
      continue;
    }
    if (tout && frame >= tout.startFrame && frame < tout.endFrame) continue;
    if (frame >= clip.startFrame && frame < clip.endFrame) items.push({ kind: 'clip', clip, local: localTime(clip, frame, fps) });
  }
  return items;
}

/** Media that must be decoded to draw `frame`. */
export function frameNeeds(project: RProject, frame: number): MediaNeed[] {
  const out: MediaNeed[] = [];
  const seen = new Set<string>();
  const add = (clip: RClip, local: number) => {
    const def = reg().clipTypes.get(clip.type);
    if (!def?.needs) return;
    for (const n of def.needs(clip, local, project)) {
      const k = n.kind === 'image' ? `i:${n.asset}` : `v:${n.asset}:${n.time}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(n);
    }
  };
  for (const t of project.tracks) {
    if (t.type !== 'visual' || t.hidden) continue;
    for (const it of trackItemsAt(t, frame, project.fps)) {
      if (it.kind === 'clip') add(it.clip, it.local);
      else {
        add(it.a, it.localA);
        add(it.b, it.localB);
      }
    }
  }
  return out;
}

/** Binary search: index of the source frame displayed at time t (last frame with pts <= t). */
export function frameIndexAt(pts: ArrayLike<number>, t: number): number {
  const n = pts.length;
  if (n === 0) return 0;
  const x = t + 1e-4;
  if (x < pts[0]) return 0;
  let lo = 0;
  let hi = n - 1;
  if (pts[hi] <= x) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid] <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Visual clips that are visible at some point in [from, to). */
export function clipsInRange(project: RProject, from: number, to: number): RClip[] {
  const out: RClip[] = [];
  for (const t of project.tracks) {
    if (t.type !== 'visual') continue;
    for (const c of t.clips) {
      const s = Math.min(c.startFrame, c.transitionIn?.startFrame ?? Infinity);
      const e = Math.max(c.endFrame, c.transitionOut?.endFrame ?? -Infinity);
      if (s < to && e > from) out.push(c);
    }
  }
  return out;
}
