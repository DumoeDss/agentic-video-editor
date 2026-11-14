// Timeline resolution: which clips/transitions are drawn at a frame, and what media they need.
// Pure functions of (project, frame).
import { reg } from './hub.ts';
import { evalAnim, evalDeep, getEasing } from './anim.ts';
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

/** Items to draw for one list of clips (a track, or a group's children) at a frame, in draw order. */
export function itemsAt(clips: RClip[], frame: number, fps: number): DrawItem[] {
  const items: DrawItem[] = [];
  for (const clip of clips) {
    const tin = clip.transitionIn;
    const tout = clip.transitionOut;
    // inside the incoming transition window: drawn by the transition item (emitted once, for B)
    if (tin && frame >= tin.startFrame && frame < tin.endFrame) {
      const a = clips[tin.from];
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

/** Items to draw for one visual track at a frame, in draw order. */
export function trackItemsAt(track: RVisualTrack, frame: number, fps: number): DrawItem[] {
  return itemsAt(track.clips, frame, fps);
}

/**
 * The frame at which a group's children are evaluated when the group is drawn at group-local time
 * `local` (after its `timeRemap` and `drawRate`). Outside the group's own range (while it takes part in
 * a transition, or a remap reaching past it) the content holds its first / last frame.
 */
export function groupContentFrame(group: RClip, local: number, fps: number): number {
  // time remap: the content's time at this moment (a freeze, a rewind, slow motion); draw rate: the
  // content changes only drawRate times a second (12 = on twos) while the group itself moves smoothly
  let t = local;
  const p = group.props;
  if (p.timeRemap !== undefined) t = evalAnim(p.timeRemap, local) as number;
  if (p.drawRate) t = Math.floor(t * p.drawRate + 1e-6) / p.drawRate;
  const f = group.startFrame + Math.round(t * fps);
  return Math.max(group.startFrame, Math.min(group.endFrame - 1, f));
}

/** Media that must be decoded to draw `frame`. */
export function frameNeeds(project: RProject, frame: number): MediaNeed[] {
  const out: MediaNeed[] = [];
  const seen = new Set<string>();
  const add = (clip: RClip, local: number, sub = false) => {
    // motion blur draws the clip at several instants around `local`
    const mbv = clip.props.motionBlur;
    const mb = sub || mbv === false ? null : mbv === true ? { samples: 8, shutter: 0.5 } : mbv && typeof mbv === 'object' ? { samples: mbv.samples ?? 8, shutter: mbv.shutter ?? 0.5 } : (project.motionBlur ?? null);
    if (mb) for (let k = 0; k < mb.samples; k++) add(clip, local + ((k + 0.5) / mb.samples - 0.5) * (mb.shutter / project.fps), true);
    // motion trail: the clip is also drawn at earlier moments
    if (!sub)
      for (const f of (clip.props.filters ?? []) as any[]) {
        if (f.enabled === false) continue;
        const e = reg().effects.get(f.type);
        if (!e?.echo) continue;
        const ep = e.echo(evalDeep(f, local));
        for (let k = 1; k <= ep.count; k++) if (local - k * ep.interval >= 0) add(clip, local - k * ep.interval, true);
      }
    if (clip.maskClip) add(clip.maskClip, local + (clip.startFrame - clip.maskClip.startFrame) / project.fps, sub);
    if (clip.children) {
      const f = groupContentFrame(clip, local, project.fps);
      visit(itemsAt(clip.children, f, project.fps));
      return;
    }
    const def = reg().clipTypes.get(clip.type);
    if (!def?.needs || def.track !== 'visual') return;
    for (const n of def.needs(clip, local, project)) {
      const k = n.kind === 'image' ? `i:${n.asset}` : n.kind === 'module' ? `m:${n.clip}:${n.time}` : `v:${n.asset}:${n.time}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(n);
    }
  };
  const visit = (items: DrawItem[]) => {
    for (const it of items) {
      if (it.kind === 'clip') add(it.clip, it.local);
      else {
        add(it.a, it.localA);
        add(it.b, it.localB);
      }
    }
  };
  for (const t of project.tracks) {
    if (t.type !== 'visual' || t.hidden) continue;
    visit(trackItemsAt(t, frame, project.fps));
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
