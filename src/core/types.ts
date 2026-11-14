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
  kind: 'video' | 'image' | 'audio' | 'font' | 'module' | 'comp' | 'shader' | 'html' | 'lut';
  version: string;
  /** .cube LUT (color grading): one-line description of the file (src/core/grade/cube.ts) */
  lut?: string;
  /** HTML clip document: what it declares and references (src/core/html-doc.ts) */
  html?: import('./html-doc.ts').HtmlDocInfo;
  /** custom shader file: its parsed contents (sent to the page with the project) */
  shader?: import('./shader-source.ts').ShaderFileInfo;
  /** module: export names of the bundled module; deps: its source files (watched by the preview) */
  exports?: string[];
  deps?: string[];
  /** module that draws only on CPU 2D canvases (lyric motion clips; module clips with "gpu": false): needs no GPU, copied without a read-back */
  cpu?: boolean;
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
  /** clips of a nested composition: the composition's asset id (keeps ids of different files apart) */
  scope?: string;
  /** an inline clip used as this clip's mask ("mask": {"type": "clip", "clip": {…}}) */
  maskClip?: RClip;
}

/** Key of a clip that is unique across nested compositions. */
export function clipKey(c: Pick<RClip, 'id' | 'scope'>): string {
  return `${c.scope ?? ''}/${c.id}`;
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

/** A track's mixer channel processing (src/core/dsp.ts), in the order EQ → compressor → volume/pan → duck. */
export interface TrackMix {
  /** stereo balance, keyframes in project time */
  pan?: AnimV<number>;
  eq?: import('./dsp.ts').EqBand[];
  compressor?: import('./dsp.ts').CompressorSpec;
  duck?: import('./dsp.ts').DuckSpec;
}

export interface RVisualTrack {
  id: string;
  type: 'visual';
  index: number;
  hidden: boolean;
  /** audio of the videos on this track muted (picture unaffected) */
  muted: boolean;
  volume: AnimV<number>;
  mix?: TrackMix;
  clips: RClip[];
}

export interface RAudioTrack {
  id: string;
  type: 'audio';
  index: number;
  muted: boolean;
  volume: AnimV<number>;
  mix?: TrackMix;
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
  /** nested compositions used by "comp" clips (at any depth), by asset id */
  comps?: Record<string, RProject>;
  /** default motion blur for moving clips (project field "motionBlur") */
  motionBlur?: { samples: number; shutter: number } | null;
  /** beat grid and markers (seconds) when the project declares them */
  timing?: { bpm?: number; beatOffset: number; beatsPerBar: number; markers: Record<string, number> };
  /** uses GPU transitions/effects (here or in a nested composition): rendered with WebGL */
  gpu?: boolean;
  /** has HTML clips (here or in a nested composition) */
  html?: boolean;
  /** experimental Chrome capabilities the project asks for ("browser": {"features": [...]}) */
  browserFeatures?: string[];
  /** requests to hosts other than the local server: reported (default), blocked (offline) or allowed silently */
  network?: 'report' | 'offline' | 'allow';
  /** lyric motion clips: the local text-motion engine found for them (styles for the editor) */
  lyricEngine?: { version: string; root: string; styles: Array<{ key: string; name: string; desc: string }>; fontKeys: string[] };
  /** not problems, worth knowing (validate prints them as notes): e.g. lines of a lyrics file that are not lyrics */
  notes?: Array<{ path: string; message: string }>;
}

export type MediaNeed =
  | { kind: 'image'; asset: string }
  | { kind: 'video'; asset: string; clip: string; time: number }
  /** a module clip rendered at clip-local `time` (seconds) */
  | { kind: 'module'; asset: string; clip: string; time: number };

export interface Box {
  w: number;
  h: number;
}
