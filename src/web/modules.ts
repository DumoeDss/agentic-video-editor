// Runs module clips in the page (render page and preview). Contract (docs/modules.md):
//
//   export async function init(ctx) { … }          optional, awaited once per clip
//   export async function render(ctx) { … }        every frame; draw into ctx.canvas (2D or WebGL),
//                                                  or return a canvas / ImageBitmap
//   export function dispose(ctx) { … }             optional
//
// Each clip imports its own instance of the module (module-level state is per clip). Calls are
// serialized per clip; right after render() resolves the picture is copied into a 2D snapshot, so
// a WebGL drawing buffer that the browser would clear later can never be read blank.
import { evalDeep } from '../core/anim.ts';
import { hash32, rand01, rng } from '../core/random.ts';
import { clipKey, type AssetInfo, type RClip, type RProject } from '../core/types.ts';

export interface ModuleContext {
  /** the canvas to draw into (create a '2d', 'webgl2' or 'webgl' context on it, or use getContext) */
  canvas: HTMLCanvasElement;
  /** canvas size in pixels (= clip box × render scale × pixelRatio); may change between calls */
  width: number;
  height: number;
  /** canvas pixels per project pixel */
  scale: number;
  /** clip box in project pixels */
  boxWidth: number;
  boxHeight: number;
  /** clip-local time: frame number (fractional for motion-blur sub-samples) and seconds */
  frame: number;
  time: number;
  /** clip length in seconds and frames */
  duration: number;
  durationFrames: number;
  fps: number;
  /** project timeline position */
  projectFrame: number;
  projectTime: number;
  /** the clip's "params" (keyframed values evaluated at this time) */
  params: Record<string, any>;
  /** per-clip state that survives between calls (init's return value, if it returns an object) */
  state: Record<string, any>;
  /** deterministic random stream for a seed (same seed + clip = same numbers on every machine/run) */
  random(seed?: number | string): () => number;
  /** deterministic value in [0, 1) for any combination of keys (e.g. frame and index) */
  hash(...keys: Array<number | string>): number;
  /** URL of a file relative to the module (textures, fonts, models) */
  url(relativePath: string): string;
  /** '2d': CPU raster (willReadFrequently); WebGL: preserveDrawingBuffer, antialias, premultiplied alpha */
  getContext(type: '2d' | 'webgl' | 'webgl2', attrs?: Record<string, unknown>): any;
  /** false while the preview is playing (render something quick if you can) */
  exact: boolean;
  clipId: string;
}

interface Instance {
  asset: AssetInfo;
  clip: RClip;
  mod?: any;
  canvas: HTMLCanvasElement;
  gl?: any;
  state: Record<string, any>;
  ready?: Promise<void>;
  queue: Promise<unknown>;
  busy: boolean;
  snaps: Map<string, HTMLCanvasElement>;
  latest: HTMLCanvasElement | null;
  /** the WebGL context of `canvas` was lost (GPU out of memory, driver reset, GPU process crash) */
  lost: boolean;
  /** module instance generation: bumped when the module is re-initialized after a lost context */
  generation: number;
}

/** A fresh canvas for a module; records the WebGL context it gets and whether that context is lost. */
function moduleCanvas(inst: Pick<Instance, 'gl' | 'lost' | 'canvas'>): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const orig = canvas.getContext.bind(canvas) as (t: string, a?: unknown) => any;
  (canvas as any).getContext = (type: string, attrs?: unknown) => {
    const c = orig(type, attrs);
    if (c && type !== '2d' && inst.canvas === canvas) inst.gl = c;
    return c;
  };
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    // the event arrives asynchronously: it may be the canvas the module was just moved away from
    if (inst.canvas === canvas) inst.lost = true;
  });
  return canvas;
}

/** "[ave:<kind>:<retry|fatal>:<frame>] message": an error the render CLI can classify (see render-entry.ts). */
function taggedError(kind: string, frame: number, retriable: boolean, msg: string): Error {
  return new Error(`[ave:${kind}:${retriable ? 'retry' : 'fatal'}:${frame}] ${msg}`);
}

async function mapStack(stack: string): Promise<string> {
  try {
    const r = await fetch('/api/mapstack', { method: 'POST', body: JSON.stringify({ stack }) });
    return r.ok ? await r.text() : stack;
  } catch {
    return stack;
  }
}

export class ModuleHost {
  private project: RProject;
  private instances = new Map<string, Instance>();
  constructor(project: RProject) {
    this.project = project;
  }

  /** the project a clip belongs to (a nested composition, or the main project) */
  private projectOf(clip: RClip): RProject {
    return (clip.scope && this.project.comps?.[clip.scope]) || this.project;
  }

  private sizeFor(clip: RClip, scale: number): [number, number, number] {
    const pr = this.projectOf(clip);
    const [bw, bh] = clip.size ?? [pr.width, pr.height];
    const s = scale * (clip.props.pixelRatio ?? 1);
    return [Math.max(2, Math.round(bw * s)), Math.max(2, Math.round(bh * s)), s];
  }

  private key(local: number, w: number, h: number): string {
    return `${local.toFixed(6)}@${w}x${h}`;
  }

  private instance(clip: RClip): Instance {
    let inst = this.instances.get(clipKey(clip));
    if (!inst) {
      const asset = this.project.assets[clip.asset!];
      const partial = { gl: undefined, lost: false };
      inst = { asset, clip, ...partial, canvas: null as unknown as HTMLCanvasElement, state: {}, queue: Promise.resolve(), busy: false, snaps: new Map(), latest: null, generation: 0 };
      inst.canvas = moduleCanvas(inst);
      this.instances.set(clipKey(clip), inst);
    }
    return inst;
  }

  private context(inst: Instance, local: number, scale: number, exact: boolean): ModuleContext {
    const { clip, asset, canvas } = inst;
    const p = this.projectOf(clip);
    const [w, h, s] = this.sizeFor(clip, scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const [bw, bh] = clip.size ?? [p.width, p.height];
    return {
      canvas,
      width: w,
      height: h,
      scale: s,
      boxWidth: bw,
      boxHeight: bh,
      frame: local * p.fps,
      time: local,
      duration: clip.duration,
      durationFrames: clip.endFrame - clip.startFrame,
      fps: p.fps,
      projectFrame: clip.startFrame + local * p.fps,
      projectTime: clip.start + local,
      params: evalDeep(clip.props.params ?? {}, local),
      state: inst.state,
      random: (seed: number | string = 0) => rng(hash32(clip.id, seed)),
      hash: (...keys) => rand01(clip.id, ...keys),
      url: (rel: string) => `/mod/${asset.id}/file?p=${encodeURIComponent(rel)}`,
      getContext: (type, attrs = {}) => {
        // 2D: the CPU raster path like every other canvas of the renderer (same pixels on every machine)
        const base = type === '2d' ? { willReadFrequently: true, alpha: true, colorSpace: 'srgb' } : { preserveDrawingBuffer: true, antialias: true, alpha: true, premultipliedAlpha: true };
        const c = canvas.getContext(type as any, { ...base, ...attrs });
        if (type !== '2d') inst.gl = c;
        return c;
      },
      exact,
      clipId: clip.id,
    };
  }

  private async fail(inst: Instance, phase: string, local: number, e: unknown): Promise<never> {
    const err = e as Error;
    const stack = await mapStack(String(err?.stack ?? err));
    const f = local * this.projectOf(inst.clip).fps;
    const out = new Error(
      `module clip "${inst.clip.id}" (${inst.asset.path}) failed in ${phase}() at clip frame ${Number.isInteger(f) ? f : f.toFixed(2)} ` +
        `(project frame ${Math.round(inst.clip.startFrame + f)}): ${err?.message ?? err}\n${stack.split('\n').filter((l) => !/\/bundle\/(render|preview)\.js/.test(l)).join('\n')}`,
    );
    out.stack = out.message; // the module's own (mapped) stack is in the message; the tool's frames are noise
    throw out;
  }

  private ensureReady(inst: Instance, scale: number): Promise<void> {
    inst.ready ??= (async () => {
      try {
        // one module instance per clip (and per generation: a lost WebGL context gets a fresh instance)
        const g = inst.generation ? `&g=${inst.generation}` : '';
        inst.mod = await import(/* @vite-ignore */ `${inst.asset.url}&i=${encodeURIComponent(clipKey(inst.clip))}${g}`);
      } catch (e) {
        await this.fail(inst, 'import', 0, e);
      }
      if (typeof inst.mod.render !== 'function') throw new Error(`module clip "${inst.clip.id}" (${inst.asset.path}): "render" is not a function`);
      if (typeof inst.mod.init === 'function') {
        try {
          const st = await inst.mod.init(this.context(inst, 0, scale, true));
          if (st && typeof st === 'object') Object.assign(inst.state, st);
        } catch (e) {
          await this.fail(inst, 'init', 0, e);
        }
      }
    })();
    return inst.ready;
  }

  /** Drop a module instance's state and canvas so the next render initializes it again (fresh module instance). */
  private reset(inst: Instance): void {
    try {
      inst.mod?.dispose?.(this.context(inst, 0, 1, true));
    } catch {
      /* the old instance may be unusable */
    }
    inst.mod = undefined;
    inst.ready = undefined;
    inst.state = {};
    inst.gl = undefined;
    inst.lost = false;
    inst.generation++;
    inst.canvas = moduleCanvas(inst);
  }

  private readCanvas: HTMLCanvasElement | null = null;

  /** The pixels of a module's output (2D or WebGL canvas, ImageBitmap) through a private readback canvas. */
  private readback(src: CanvasImageSource & { width: number; height: number }): ImageData {
    const c = (this.readCanvas ??= document.createElement('canvas'));
    if (c.width !== src.width || c.height !== src.height) {
      c.width = src.width;
      c.height = src.height;
    }
    const g = c.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' })!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'copy';
    g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-over';
    return g.getImageData(0, 0, c.width, c.height);
  }

  has(clip: RClip, local: number, scale: number): boolean {
    const inst = this.instances.get(clipKey(clip));
    if (!inst) return false;
    const [w, h] = this.sizeFor(clip, scale);
    return inst.snaps.has(this.key(local, w, h));
  }

  /** Render the clip at clip-local time `local` (awaits init and every previous call of this clip). */
  render(clip: RClip, local: number, scale: number, exact = true): Promise<void> {
    const inst = this.instance(clip);
    const [w, h] = this.sizeFor(clip, scale);
    const k = this.key(local, w, h);
    if (inst.snaps.has(k)) return Promise.resolve();
    const job = inst.queue.then(async () => {
      if (inst.snaps.has(k)) return;
      inst.busy = true;
      try {
        const fps = this.projectOf(clip).fps;
        const clipFrame = Math.round(local * fps * 100) / 100;
        const projectFrame = Math.round(clip.startFrame + local * fps);
        let src: any;
        for (let attempt = 0; ; attempt++) {
          if (inst.lost) {
            // the GPU dropped this clip's context (out of memory, driver reset, GPU process crash):
            // re-initialize the module on a new canvas; frames are pure functions of time, so this is safe
            if (attempt > 1)
              throw taggedError(
                'webgl',
                projectFrame,
                false,
                `module clip "${clip.id}" (${inst.asset.path}): the WebGL context was lost at clip frame ${clipFrame} (project frame ${projectFrame}) ` +
                  `and again after re-initializing the module. The GPU ran out of memory or its driver was reset; render with fewer workers (--parallel 1) or AVE_GPU=software.`,
              );
            console.error(`[ave] module clip "${clip.id}": WebGL context lost before clip frame ${clipFrame} (project frame ${projectFrame}); re-initializing the module`);
            this.reset(inst);
          }
          await this.ensureReady(inst, scale);
          const ctx = this.context(inst, local, scale, exact);
          let res: any;
          try {
            res = await inst.mod.render(ctx);
          } catch (e) {
            if (inst.lost || inst.gl?.isContextLost?.()) {
              inst.lost = true;
              continue;
            }
            await this.fail(inst, 'render', local, e);
          }
          // a lost context draws nothing (no exception): never keep that picture
          if (inst.lost || inst.gl?.isContextLost?.()) {
            inst.lost = true;
            continue;
          }
          // copy NOW, in the same task as the module's last drawing call
          src = res && (res instanceof HTMLCanvasElement || res instanceof ImageBitmap || (typeof OffscreenCanvas !== 'undefined' && res instanceof OffscreenCanvas)) ? res : inst.canvas;
          break;
        }
        // reuse the canvas of the snapshot that drops out (6 are kept): no 8 MB canvas per frame
        let snap: HTMLCanvasElement | null = null;
        while (inst.snaps.size >= 6) {
          const oldest = inst.snaps.keys().next().value as string;
          const old = inst.snaps.get(oldest)!;
          inst.snaps.delete(oldest);
          if (old !== inst.latest) snap ??= old;
        }
        snap ??= document.createElement('canvas');
        if (snap.width !== src.width) snap.width = src.width;
        if (snap.height !== src.height) snap.height = src.height;
        const sctx = snap.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' })!;
        // Pixels go through getImageData/putImageData, never drawImage(GPU canvas) into the renderer's
        // canvases: with the GPU on, Chrome moves a CPU canvas that receives a GPU-backed image onto the
        // GPU, and from then on it rasterizes gradients/text/shadows slightly differently (±1), so the
        // preview's redraws would stop matching the export.
        sctx.putImageData(this.readback(src), 0, 0);
        inst.snaps.set(k, snap);
        inst.latest = snap;
      } finally {
        inst.busy = false;
      }
    });
    inst.queue = job.catch(() => {});
    return job;
  }

  /** Best effort while playing: start a render unless one is running; never waits. */
  kick(clip: RClip, local: number, scale: number): void {
    const inst = this.instance(clip);
    if (inst.busy) return;
    void this.render(clip, local, scale, false).catch((e) => console.error(e));
  }

  /** The picture for `local`; when `exact` is false the latest picture of the clip stands in. */
  frame(clip: RClip, local: number, scale: number, exact: boolean): CanvasImageSource | null {
    const inst = this.instances.get(clipKey(clip));
    if (!inst) return null;
    const [w, h] = this.sizeFor(clip, scale);
    return inst.snaps.get(this.key(local, w, h)) ?? (exact ? null : inst.latest);
  }

  dispose(): void {
    for (const inst of this.instances.values()) {
      try {
        inst.mod?.dispose?.(this.context(inst, 0, 1, true));
      } catch {
        /* ignore */
      }
      try {
        inst.gl?.getExtension?.('WEBGL_lose_context')?.loseContext();
      } catch {
        /* ignore */
      }
    }
    this.instances.clear();
  }
}
