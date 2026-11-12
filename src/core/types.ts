// Types of the *resolved* project: what the renderer consumes.
// The raw JSON file is validated by src/core/schema.ts and turned into this by src/core/resolve.ts.

/** A resolved keyframe (t is clip-local seconds, already numeric). */
export interface Key<T = unknown> {
  t: number;
  v: T;
  /** easing used for the segment that ARRIVES at this key */
  ease: string;
}

/** An animatable value: either a static value or `{ kf: [...] }`. */
export type AnimV<T> = T | { kf: Key<T>[] };

export type Vec2 = [number, number];

export interface AssetInfo {
  id: string;
  /** absolute path on disk (server side only) */
  path: string;
  /** URL the page loads it from */
  url: string;
  kind: 'video' | 'image' | 'audio' | 'font';
  version: string;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  hasVideo?: boolean;
  hasAudio?: boolean;
  hasAlpha?: boolean;
  isSvg?: boolean;
  /** absolute pts (s) of the first video frame */
  videoStart?: number;
  /** container start_time (s) */
  formatStart?: number;
  codec?: string;
  /** HDR transfer: frames are tone-mapped to SDR when extracted */
  hdr?: 'pq' | 'hlg';
  /** decoder to force so an alpha channel survives (VP8/VP9 alpha in WebM) */
  alphaDecoder?: string;
}

export interface RFont {
  family: string;
  asset: string;
  weight: string;
  style: string;
}

export interface RTransition {
  type: string;
  params: Record<string, unknown>;
  ease: string;
  /** window on the timeline, in frames [startFrame, endFrame) */
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  /** clip indices (in track.clips) */
  from: number;
  to: number;
  path: string;
}

export interface RClip {
  id: string;
  type: string;
  label?: string;
  /** JSON path of this clip in the project file, e.g. "tracks[1].clips[0]" or "tracks[1].clips[2].clips[0]" */
  path: string;
  /** the same path as an array */
  jsonPath: Array<string | number>;
  trackIndex: number;
  /** id of the enclosing group (undefined at track level) */
  parent?: string;
  /** index in its list (track.clips or the group's children) */
  index: number;
  startFrame: number;
  endFrame: number;
  /** seconds (frame-snapped) */
  start: number;
  end: number;
  duration: number;
  /** validated clip fields with defaults applied; animatable values are AnimV */
  props: Record<string, any>;
  /** asset id of `src`, if any */
  asset?: string;
  transitionIn?: RTransition;
  transitionOut?: RTransition;
  /** box size in project pixels; for text it is measured at render time (null here) */
  size: Vec2 | null;
  /** groups: resolved children (absolute frames), drawn in array order */
  children?: RClip[];
}

/** Master audio processing (project field "audio"). */
export interface RMaster {
  /** target integrated loudness (LUFS); undefined = no normalization */
  loudness?: number;
  /** limiter ceiling in dB; true-peak (dBTP) when truePeakMode, else sample peak (dBFS) */
  ceilingDb: number;
  truePeakMode: boolean;
  limiter: boolean;
}

export interface RVisualTrack {
  id: string;
  type: 'visual';
  index: number;
  hidden: boolean;
  clips: RClip[];
}

export interface RAudioTrack {
  id: string;
  type: 'audio';
  index: number;
  muted: boolean;
  volume: AnimV<number>;
  clips: RClip[];
}

export type RTrack = RVisualTrack | RAudioTrack;

export interface RProject {
  schemaVersion: 1;
  name?: string;
  /** absolute path of the project file */
  file: string;
  width: number;
  height: number;
  fps: number;
  /** seconds (= frameCount / fps) */
  duration: number;
  frameCount: number;
  background: string;
  fonts: RFont[];
  assets: Record<string, AssetInfo>;
  tracks: RTrack[];
  master: RMaster;
}

export type MediaNeed =
  | { kind: 'image'; asset: string }
  | { kind: 'video'; asset: string; clip: string; time: number };

export interface Box {
  w: number;
  h: number;
}
