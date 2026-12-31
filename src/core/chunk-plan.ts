// Cut-aligned, content-addressed chunk planner for deterministic video rendering.
//
// Splits [fromFrame, toFrame) at every clip / transition enter or exit boundary and subdivides
// longer spans so no chunk exceeds `maxChunkSec` (default 2.0 s). Each chunk receives a SHA-256
// content hash computed from render settings, duration in frames, and a local-time-normalized
// snapshot of every active clip, transition, effect, grade, media fingerprint and font.
//
// Chunks containing opaque or non-local-stateful clips (html, custom module, lyricMotion,
// sequential clips, or cross-chunk temporal effects such as motionTrail) are conservatively
// marked `cacheable: false` so stale frames are never served.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { reg } from './hub.ts';
import { clipKey, type AssetInfo, type RClip, type RFont, type RProject, type RTransition, type RVisualTrack } from './types.ts';

export const CHUNK_PLAN_VERSION = 1;
export const DEFAULT_MAX_CHUNK_SEC = 2.0;

/** Clip types whose pixels may depend on opaque/external or cross-chunk state. */
const OPAQUE_CLIP_TYPES = new Set(['html', 'module', 'lyricMotion']);

/** Filter/effect types that sample earlier frames across potential chunk boundaries. */
const TEMPORAL_EFFECT_TYPES = new Set(['motionTrail']);

/**
 * Deterministic effects that read absolute project `frame` (rather than clip-local time).
 * Chunks using these remain cacheable, but their hash binds `chunkStartFrame` so shifting
 * the clip in time invalidates the chunk instead of serving mismatched grain/glitch noise.
 */
const ABS_FRAME_EFFECT_TYPES = new Set(['grain', 'filmGrain', 'crt', 'glitch', 'vhs', 'gateWeave']);

export interface ChunkPlanOptions {
  /** Inclusive start frame (default 0). */
  fromFrame?: number;
  /** Exclusive end frame (default project.frameCount). */
  toFrame?: number;
  /** Maximum chunk length in seconds (default 2.0). */
  maxChunkSec?: number;
  /** Output raster width in pixels. */
  width: number;
  /** Output raster height in pixels. */
  height: number;
  /** Render scale factor. */
  scale: number;
  /** Encoder CRF value. */
  crf: string | number;
  /** Encoder preset name. */
  preset: string;
  /** Render engine / tool version string (changes invalidate cached chunks). */
  engineVersion: string;
  /**
   * Optional override for computing an asset's disk fingerprint (useful in unit tests with
   * virtual paths). Defaults to AssetInfo metadata + fs.statSync(mtimeMs, size).
   */
  assetFingerprint?: (asset: AssetInfo) => Record<string, unknown>;
}

export interface PlannedChunk {
  index: number;
  startFrame: number;
  endFrame: number;
  frameCount: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  /** 64-char hex SHA-256 content hash. */
  hash: string;
  /** False when the chunk contains opaque/stateful/cross-chunk-temporal clips or effects. */
  cacheable: boolean;
  /** Human-readable reasons why `cacheable` is false (empty when cacheable). */
  uncacheableReasons: string[];
  /** Unique clip IDs active in this chunk. */
  activeClipIds: string[];
}

export interface ChunkPlan {
  version: number;
  fromFrame: number;
  toFrame: number;
  totalFrames: number;
  fps: number;
  maxChunkSec: number;
  /** Cut/boundary frames strictly inside (fromFrame, toFrame) from clip/transition enter/exit. */
  cutFrames: number[];
  chunks: PlannedChunk[];
}

/** Deterministic key-sorted JSON serializer for stable SHA-256 hashing. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) return JSON.stringify(String(n));
    return Object.is(n, -0) ? '0' : JSON.stringify(n);
  }
  if (t === 'string') return JSON.stringify(value);
  if (t === 'bigint') return JSON.stringify(String(value));
  if (Array.isArray(value)) {
    return '[' + value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',') + ']';
  }
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const parts: string[] = [];
    for (const k of keys) {
      const v = obj[k];
      if (v === undefined) continue;
      parts.push(`${JSON.stringify(k)}:${canonicalJson(v)}`);
    }
    return '{' + parts.join(',') + '}';
  }
  return 'null';
}

function statSignature(filePath: string): { size: number; mtimeMs: number } | 'missing' {
  try {
    const st = fs.statSync(filePath);
    return { size: st.size, mtimeMs: Math.trunc(st.mtimeMs) };
  } catch {
    return 'missing';
  }
}

export function defaultAssetFingerprint(asset: AssetInfo): Record<string, unknown> {
  const deps = asset.deps?.length ? [...asset.deps].sort().map((d) => ({ path: d, stat: statSignature(d) })) : undefined;
  return {
    kind: asset.kind,
    version: asset.version,
    stat: asset.path ? statSignature(asset.path) : 'none',
    deps,
    width: asset.width,
    height: asset.height,
    duration: asset.duration,
    fps: asset.fps,
    hasAlpha: asset.hasAlpha,
    isSvg: asset.isSvg,
    videoStart: asset.videoStart,
    formatStart: asset.formatStart,
    codec: asset.codec,
    hdr: asset.hdr,
    alphaDecoder: asset.alphaDecoder,
    lut: asset.lut,
  };
}

/** Collect all frame boundaries where any visual clip or transition enters/exits. */
function collectCutBoundaries(project: RProject, fromFrame: number, toFrame: number): number[] {
  const cuts = new Set<number>();
  const add = (f: number | undefined) => {
    if (typeof f === 'number' && Number.isFinite(f) && f > fromFrame && f < toFrame) {
      cuts.add(Math.round(f));
    }
  };
  const walkClip = (clip: RClip) => {
    add(clip.startFrame);
    add(clip.endFrame);
    if (clip.transitionIn) {
      add(clip.transitionIn.startFrame);
      add(clip.transitionIn.endFrame);
    }
    if (clip.transitionOut) {
      add(clip.transitionOut.startFrame);
      add(clip.transitionOut.endFrame);
    }
    if (clip.maskClip) walkClip(clip.maskClip);
    if (clip.children) {
      for (const ch of clip.children) walkClip(ch);
    }
  };
  for (const track of project.tracks) {
    if (track.type !== 'visual' || track.hidden) continue;
    for (const clip of track.clips) walkClip(clip);
  }
  return [...cuts].sort((a, b) => a - b);
}

function overlaps(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && endA > startB;
}

function clipOverlapsChunk(clip: RClip, startFrame: number, endFrame: number): boolean {
  if (overlaps(clip.startFrame, clip.endFrame, startFrame, endFrame)) return true;
  if (clip.transitionIn && overlaps(clip.transitionIn.startFrame, clip.transitionIn.endFrame, startFrame, endFrame)) return true;
  if (clip.transitionOut && overlaps(clip.transitionOut.startFrame, clip.transitionOut.endFrame, startFrame, endFrame)) return true;
  return false;
}

function hasEchoEffect(type: string): boolean {
  if (TEMPORAL_EFFECT_TYPES.has(type)) return true;
  try {
    return !!reg().effects.get(type)?.echo;
  } catch {
    return false;
  }
}

interface SnapshotCtx {
  project: RProject;
  chunkStartFrame: number;
  chunkEndFrame: number;
  assetFp: (asset: AssetInfo) => Record<string, unknown>;
  assetsUsed: Map<string, Record<string, unknown>>;
  reasons: Set<string>;
  activeClipIds: Set<string>;
  usesAbsoluteFrame: boolean;
  compStack: Set<string>;
}

function recordAsset(ctx: SnapshotCtx, assetId: string | undefined, ownerProject: RProject): string | undefined {
  if (!assetId) return undefined;
  if (!ctx.assetsUsed.has(assetId)) {
    const a = ownerProject.assets[assetId] ?? ctx.project.assets[assetId];
    if (a) {
      ctx.assetsUsed.set(assetId, ctx.assetFp(a));
    } else {
      ctx.assetsUsed.set(assetId, { missing: true, id: assetId });
    }
  }
  return assetId;
}

function inspectFilterCacheability(ctx: SnapshotCtx, clip: RClip, ownerProject: RProject): void {
  const filters = clip.props?.filters;
  if (!Array.isArray(filters)) return;
  for (const f of filters) {
    if (!f || typeof f !== 'object' || f.enabled === false) continue;
    const ftype = String(f.type ?? '');
    if (hasEchoEffect(ftype)) {
      ctx.reasons.add(`temporal effect "${ftype}" on clip "${clip.id}"`);
    }
    if (ABS_FRAME_EFFECT_TYPES.has(ftype)) {
      ctx.usesAbsoluteFrame = true;
    }
    if (typeof f.asset === 'string') {
      recordAsset(ctx, f.asset, ownerProject);
      const a = ownerProject.assets[f.asset] ?? ctx.project.assets[f.asset];
      if (a?.shader?.source && /\bframe\b/.test(a.shader.source)) {
        ctx.usesAbsoluteFrame = true;
      }
    }
  }
}

function inspectGradeAssets(ctx: SnapshotCtx, clip: RClip, ownerProject: RProject): void {
  const grade = clip.props?.grade;
  if (!Array.isArray(grade)) return;
  for (const layer of grade) {
    if (layer && typeof layer === 'object' && typeof layer.asset === 'string') {
      recordAsset(ctx, layer.asset, ownerProject);
    }
  }
}

function inspectTransition(
  ctx: SnapshotCtx,
  tr: RTransition,
  trackClips: RClip[],
  ownerProject: RProject,
  includeFromClip: boolean,
): Record<string, unknown> {
  const shaderAsset = typeof (tr.params as Record<string, unknown> | undefined)?.asset === 'string'
    ? ((tr.params as Record<string, unknown>).asset as string)
    : undefined;
  if (shaderAsset) {
    recordAsset(ctx, shaderAsset, ownerProject);
    const a = ownerProject.assets[shaderAsset] ?? ctx.project.assets[shaderAsset];
    if (a?.shader?.source && /\bframe\b/.test(a.shader.source)) {
      ctx.usesAbsoluteFrame = true;
    }
  }
  const out: Record<string, unknown> = {
    type: tr.type,
    params: tr.params,
    ease: tr.ease,
    relStartFrame: tr.startFrame - ctx.chunkStartFrame,
    relEndFrame: tr.endFrame - ctx.chunkStartFrame,
    durationFrames: tr.durationFrames,
  };
  if (includeFromClip) {
    const fromClip = trackClips[tr.from];
    if (fromClip) {
      out.fromClip = snapshotClip(ctx, fromClip, trackClips, ownerProject, false);
    }
  }
  return out;
}

function snapshotNestedComp(ctx: SnapshotCtx, compAssetId: string, nested: RProject): Record<string, unknown> {
  if (ctx.compStack.has(compAssetId)) {
    ctx.reasons.add(`recursive comp "${compAssetId}"`);
    return { cyclic: compAssetId };
  }
  ctx.compStack.add(compAssetId);
  try {
    const tracks: unknown[] = [];
    for (const track of nested.tracks) {
      if (track.type !== 'visual' || track.hidden) continue;
      // Include all clips in the nested comp because comp speed/trim/start can sample any span
      const clips = track.clips.map((c) => snapshotClip(ctx, c, track.clips, nested, false, 0));
      tracks.push({ id: track.id, clips });
    }
    const fonts = snapshotFonts(ctx, nested);
    return {
      width: nested.width,
      height: nested.height,
      fps: nested.fps,
      frameCount: nested.frameCount,
      background: nested.background,
      motionBlur: nested.motionBlur ?? null,
      gpu: !!nested.gpu,
      fonts,
      tracks,
    };
  } finally {
    ctx.compStack.delete(compAssetId);
  }
}

/**
 * Raw clip fields that describe timeline placement or non-visual metadata rather than pixel output.
 * Placement is captured relative to chunk start via `relStartFrame` / `relEndFrame` / `duration`,
 * and transitions are captured separately when active in the chunk.
 */
const STRIPPED_CLIP_PROPS = new Set([
  'start',
  'end',
  'duration',
  'after',
  'label',
  'note',
  'notes',
  'transitionIn',
  'transitionOut',
  'clips',
  'when',
]);

function normalizeClipProps(props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) {
    if (STRIPPED_CLIP_PROPS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

function snapshotClip(
  ctx: SnapshotCtx,
  clip: RClip,
  siblingClips: RClip[],
  ownerProject: RProject,
  includeTransitions = true,
  refFrame = ctx.chunkStartFrame,
): Record<string, unknown> {
  ctx.activeClipIds.add(clip.id);

  // Conservative cacheability checks
  if (clip.props?.sequential === true) {
    ctx.reasons.add(`sequential clip "${clip.id}"`);
  }
  if (OPAQUE_CLIP_TYPES.has(clip.type) && clip.props?.cacheable !== true) {
    ctx.reasons.add(`opaque ${clip.type} clip "${clip.id}"`);
  }
  if (clip.type === 'module' && clip.asset) {
    const a = ownerProject.assets[clip.asset] ?? ctx.project.assets[clip.asset];
    if (a?.exports?.includes('sequential')) {
      ctx.reasons.add(`sequential module clip "${clip.id}"`);
    }
  }

  inspectFilterCacheability(ctx, clip, ownerProject);
  inspectGradeAssets(ctx, clip, ownerProject);
  const assetRef = recordAsset(ctx, clip.asset, ownerProject);

  // GPU effects/transitions seed PRNG from clipKey(clip)
  const hasFilters = Array.isArray(clip.props?.filters) && clip.props.filters.length > 0;
  const hasTransition = !!(clip.transitionIn || clip.transitionOut);

  const snap: Record<string, unknown> = {
    type: clip.type,
    relStartFrame: clip.startFrame - refFrame,
    relEndFrame: clip.endFrame - refFrame,
    duration: clip.duration,
    size: clip.size,
    props: normalizeClipProps(clip.props),
    asset: assetRef,
  };

  if (ownerProject.gpu || hasFilters || hasTransition) {
    snap.seedKey = clipKey(clip);
  }

  if (includeTransitions) {
    if (clip.transitionIn && overlaps(clip.transitionIn.startFrame, clip.transitionIn.endFrame, ctx.chunkStartFrame, ctx.chunkEndFrame)) {
      snap.transitionIn = inspectTransition(ctx, clip.transitionIn, siblingClips, ownerProject, true);
    }
    if (clip.transitionOut && overlaps(clip.transitionOut.startFrame, clip.transitionOut.endFrame, ctx.chunkStartFrame, ctx.chunkEndFrame)) {
      snap.transitionOut = inspectTransition(ctx, clip.transitionOut, siblingClips, ownerProject, false);
    }
  }

  if (clip.maskClip) {
    snap.maskClip = snapshotClip(ctx, clip.maskClip, [], ownerProject, false, refFrame);
  }

  if (clip.children) {
    const hasTimeRemap = clip.props?.timeRemap !== undefined || !!clip.props?.drawRate;
    const childList = hasTimeRemap
      ? clip.children
      : clip.children.filter((ch) => clipOverlapsChunk(ch, ctx.chunkStartFrame, ctx.chunkEndFrame));
    snap.children = childList.map((ch) => snapshotClip(ctx, ch, clip.children!, ownerProject, true, refFrame));
  }

  if (clip.type === 'comp') {
    const compId = clip.asset;
    const nested = compId ? (ownerProject.comps?.[compId] ?? ctx.project.comps?.[compId]) : undefined;
    if (!compId || !nested) {
      ctx.reasons.add(`unresolved comp clip "${clip.id}"`);
    } else {
      snap.comp = snapshotNestedComp(ctx, compId, nested);
    }
  }

  return snap;
}

function snapshotFonts(ctx: SnapshotCtx, project: RProject): Array<Record<string, unknown>> {
  const sorted = [...project.fonts].sort((a: RFont, b: RFont) =>
    `${a.family}|${a.weight}|${a.style}|${a.asset}`.localeCompare(`${b.family}|${b.weight}|${b.style}|${b.asset}`),
  );
  return sorted.map((f) => ({
    family: f.family,
    weight: f.weight,
    style: f.style,
    asset: recordAsset(ctx, f.asset, project),
  }));
}

/**
 * Plan cut-aligned, content-addressed chunks for rendering `[fromFrame, toFrame)` of `project`.
 */
export function planChunks(project: RProject, opts: ChunkPlanOptions): ChunkPlan {
  const fromFrame = opts.fromFrame ?? 0;
  const toFrame = opts.toFrame ?? project.frameCount;
  if (!Number.isInteger(fromFrame) || !Number.isInteger(toFrame) || fromFrame < 0 || toFrame <= fromFrame) {
    throw new Error(`invalid chunk frame range [${fromFrame}, ${toFrame})`);
  }
  const maxChunkSec = opts.maxChunkSec ?? DEFAULT_MAX_CHUNK_SEC;
  if (!(maxChunkSec > 0 && Number.isFinite(maxChunkSec))) {
    throw new Error(`maxChunkSec must be a positive number, got ${maxChunkSec}`);
  }

  const fps = project.fps;
  const maxChunkFrames = Math.max(1, Math.round(maxChunkSec * fps));
  const cutFrames = collectCutBoundaries(project, fromFrame, toFrame);
  const boundaries = [fromFrame, ...cutFrames, toFrame];

  const spans: Array<{ startFrame: number; endFrame: number }> = [];
  for (let i = 0; i + 1 < boundaries.length; i++) {
    let cur = boundaries[i];
    const segEnd = boundaries[i + 1];
    while (cur < segEnd) {
      const next = Math.min(segEnd, cur + maxChunkFrames);
      spans.push({ startFrame: cur, endFrame: next });
      cur = next;
    }
  }

  const assetFp = opts.assetFingerprint ?? defaultAssetFingerprint;
  const visualTracks = project.tracks.filter((t): t is RVisualTrack => t.type === 'visual' && !t.hidden);

  const chunks: PlannedChunk[] = spans.map((span, index) => {
    const frameCount = span.endFrame - span.startFrame;
    const ctx: SnapshotCtx = {
      project,
      chunkStartFrame: span.startFrame,
      chunkEndFrame: span.endFrame,
      assetFp,
      assetsUsed: new Map(),
      reasons: new Set(),
      activeClipIds: new Set(),
      usesAbsoluteFrame: false,
      compStack: new Set(),
    };

    const tracksSnapshot: Array<{ trackOrder: number; clips: Record<string, unknown>[] }> = [];
    visualTracks.forEach((track, trackOrder) => {
      const activeClips: Record<string, unknown>[] = [];
      for (const clip of track.clips) {
        if (!clipOverlapsChunk(clip, span.startFrame, span.endFrame)) continue;
        // If clip is only active via outgoing transition, the incoming clip's transitionIn captures it.
        const inTransitionOutOnly =
          !overlaps(clip.startFrame, clip.endFrame, span.startFrame, span.endFrame) &&
          !(clip.transitionIn && overlaps(clip.transitionIn.startFrame, clip.transitionIn.endFrame, span.startFrame, span.endFrame)) &&
          !!(clip.transitionOut && overlaps(clip.transitionOut.startFrame, clip.transitionOut.endFrame, span.startFrame, span.endFrame));
        if (inTransitionOutOnly) continue;
        activeClips.push(snapshotClip(ctx, clip, track.clips, project, true));
      }
      if (activeClips.length > 0) {
        tracksSnapshot.push({ trackOrder, clips: activeClips });
      }
    });

    const fontsSnapshot = snapshotFonts(ctx, project);
    const assetsSnapshot: Record<string, Record<string, unknown>> = {};
    for (const key of [...ctx.assetsUsed.keys()].sort()) {
      assetsSnapshot[key] = ctx.assetsUsed.get(key)!;
    }

    const payload: Record<string, unknown> = {
      planVersion: CHUNK_PLAN_VERSION,
      engineVersion: opts.engineVersion,
      canvas: {
        width: opts.width,
        height: opts.height,
        projectWidth: project.width,
        projectHeight: project.height,
        fps,
        scale: opts.scale,
        crf: String(opts.crf),
        preset: opts.preset,
        background: project.background,
        motionBlur: project.motionBlur ?? null,
        gpu: !!project.gpu,
      },
      frameCount,
      fonts: fontsSnapshot,
      assets: assetsSnapshot,
      tracks: tracksSnapshot,
    };

    if (ctx.usesAbsoluteFrame) {
      payload.absStartFrame = span.startFrame;
    }

    const hash = crypto.createHash('sha256').update(canonicalJson(payload)).digest('hex');
    const uncacheableReasons = [...ctx.reasons].sort();

    return {
      index,
      startFrame: span.startFrame,
      endFrame: span.endFrame,
      frameCount,
      startSec: span.startFrame / fps,
      endSec: span.endFrame / fps,
      durationSec: frameCount / fps,
      hash,
      cacheable: uncacheableReasons.length === 0,
      uncacheableReasons,
      activeClipIds: [...ctx.activeClipIds],
    };
  });

  return {
    version: CHUNK_PLAN_VERSION,
    fromFrame,
    toFrame,
    totalFrames: toFrame - fromFrame,
    fps,
    maxChunkSec,
    cutFrames,
    chunks,
  };
}
