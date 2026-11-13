// Browser-side media loading: fonts, images and EXACT video frames (served by the local server).
import { frameIndexAt, frameNeeds } from '../core/timeline.ts';
import type { MediaAccess } from '../core/plugin-types.ts';
import { clipKey, type AssetInfo, type RClip, type RProject } from '../core/types.ts';
import { clearTextLayoutCache } from '../plugins/clip-types/text.ts';
import { allClips } from '../core/resolve.ts';
import { ModuleHost } from './modules.ts';
import { lutStore } from '../core/grade/lut-store.ts';

type Source = ImageBitmap | HTMLImageElement;

async function fetchOk(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) {
    let msg = '';
    try {
      msg = await r.text();
    } catch {
      /* ignore */
    }
    throw new Error(`GET ${url} -> ${r.status} ${msg.slice(0, 300)}`);
  }
  return r;
}

async function loadImage(asset: AssetInfo): Promise<Source> {
  if (asset.isSvg) {
    const img = new Image();
    img.decoding = 'sync';
    img.src = asset.url;
    await img.decode();
    return img;
  }
  const blob = await (await fetchOk(asset.url)).blob();
  return createImageBitmap(blob);
}

export class PageMedia implements MediaAccess {
  project: RProject;
  private images = new Map<string, Source>();
  private imageLoads = new Map<string, Promise<void>>();
  private indexes = new Map<string, Float64Array>();
  private indexLoads = new Map<string, Promise<Float64Array>>();
  private frames = new Map<string, ImageBitmap>();
  private frameLoads = new Map<string, Promise<void>>();
  /** max decoded video frames kept */
  capacity = 96;
  /** optional override used by the preview while playing (e.g. live <video> elements) */
  videoOverride: ((clip: RClip, asset: string, time: number) => CanvasImageSource | null) | null = null;
  /** module clips (see ./modules.ts) */
  modules: ModuleHost;
  /** render scale used for module canvases (set by the caller before prepare + draw) */
  renderScale = 1;
  /** preview playback: module clips may show their latest picture instead of the exact one */
  approximate = false;
  private clipsById = new Map<string, RClip>();

  constructor(project: RProject) {
    this.project = project;
    this.modules = new ModuleHost(project);
    for (const { clip } of allClips(project)) this.clipsById.set(clipKey(clip), clip);
    for (const comp of Object.values(project.comps ?? {})) for (const { clip } of allClips(comp)) this.clipsById.set(clipKey(clip), clip);
  }

  moduleFrame(clip: RClip, local: number): CanvasImageSource | null {
    return this.modules.frame(clip, local, this.renderScale, !this.approximate);
  }

  /**
   * Show another version of the same project (an edit): decoded images and video frames stay
   * cached (they are keyed by asset id + version). Module clips are re-initialized.
   */
  setProject(p: RProject): void {
    this.project = p;
    this.clipsById.clear();
    for (const { clip } of allClips(p)) this.clipsById.set(clipKey(clip), clip);
    for (const comp of Object.values(p.comps ?? {})) for (const { clip } of allClips(comp)) this.clipsById.set(clipKey(clip), clip);
    const old = this.modules;
    this.modules = new ModuleHost(p);
    // HTML clips the edit did not change keep running (no reload of their documents)
    this.modules.adoptFrom(old);
    old.dispose();
  }

  async loadFonts(): Promise<string[]> {
    const errors: string[] = [];
    await Promise.all(
      this.project.fonts.map(async (f) => {
        const a = this.project.assets[f.asset];
        try {
          const face = new FontFace(f.family, `url(${a.url})`, { weight: f.weight, style: f.style });
          await face.load();
          document.fonts.add(face);
        } catch (e) {
          errors.push(`font "${f.family}" (${a?.path}): ${(e as Error).message}`);
        }
      }),
    );
    clearTextLayoutCache();
    return errors;
  }

  image(asset: string): CanvasImageSource | null {
    return this.images.get(asset) ?? null;
  }

  videoFrame(clip: RClip, asset: string, time: number): CanvasImageSource | null {
    if (this.videoOverride) {
      const v = this.videoOverride(clip, asset, time);
      if (v) return v;
    }
    const idx = this.indexes.get(asset);
    if (!idx) return null;
    return this.frames.get(`${asset}:${frameIndexAt(idx, time)}`) ?? null;
  }

  /** true when everything needed for the frame is already decoded */
  isReady(frame: number): boolean {
    if (this.lutAssets().length) return false;
    for (const n of frameNeeds(this.project, frame)) {
      if (n.kind === 'module') {
        const c = this.clipsById.get(n.clip);
        if (c && !this.modules.has(c, n.time, this.renderScale)) return false;
        continue;
      }
      if (n.kind === 'image' && !this.images.has(n.asset)) return false;
      if (n.kind === 'video') {
        const idx = this.indexes.get(n.asset);
        if (!idx || !this.frames.has(`${n.asset}:${frameIndexAt(idx, n.time)}`)) return false;
      }
    }
    return true;
  }

  private index(asset: string): Promise<Float64Array> {
    const have = this.indexes.get(asset);
    if (have) return Promise.resolve(have);
    let p = this.indexLoads.get(asset);
    if (!p) {
      const a = this.project.assets[asset];
      p = fetchOk(`/api/vindex/${asset}?v=${a.version}`)
        .then((r) => r.json())
        .then((j: { pts: number[] }) => {
          const arr = Float64Array.from(j.pts);
          this.indexes.set(asset, arr);
          return arr;
        });
      this.indexLoads.set(asset, p);
      p.catch(() => this.indexLoads.delete(asset));
    }
    return p;
  }

  private loadImageAsset(asset: string): Promise<void> {
    if (this.images.has(asset)) return Promise.resolve();
    let p = this.imageLoads.get(asset);
    if (!p) {
      p = loadImage(this.project.assets[asset]).then((img) => {
        this.images.set(asset, img);
      });
      this.imageLoads.set(asset, p);
      p.catch(() => this.imageLoads.delete(asset));
    }
    return p;
  }

  private loadFrame(asset: string, k: number): Promise<void> {
    const key = `${asset}:${k}`;
    if (this.frames.has(key)) {
      // refresh LRU position
      const b = this.frames.get(key)!;
      this.frames.delete(key);
      this.frames.set(key, b);
      return Promise.resolve();
    }
    let p = this.frameLoads.get(key);
    if (!p) {
      const a = this.project.assets[asset];
      p = fetchOk(`/api/vframe/${asset}/${k}?v=${a.version}`)
        .then((r) => r.blob())
        .then((b) => createImageBitmap(b))
        .then((bmp) => {
          this.frames.set(key, bmp);
          while (this.frames.size > this.capacity) {
            const oldest = this.frames.keys().next().value as string;
            this.frames.get(oldest)?.close();
            this.frames.delete(oldest);
          }
        })
        .finally(() => this.frameLoads.delete(key));
      this.frameLoads.set(key, p);
    }
    return p;
  }

  /**
   * Used while playing: load the still images needed for `frame` (videos come from <video>), and
   * start module renders without waiting (their latest picture is shown meanwhile).
   */
  async prepareImages(frame: number): Promise<void> {
    const needs = frameNeeds(this.project, frame);
    for (const n of needs) {
      if (n.kind !== 'module') continue;
      const c = this.clipsById.get(n.clip);
      if (c) this.modules.kick(c, n.time, this.renderScale);
    }
    await Promise.all([...needs.filter((n) => n.kind === 'image').map((n) => this.loadImageAsset(n.asset as string)), this.loadLuts()]);
  }

  // LUT files of grade layers (docs/color.md): fetched and parsed once per version
  private lutLoads = new Map<string, Promise<void>>();
  private lutAssets(): AssetInfo[] {
    return [this.project, ...Object.values(this.project.comps ?? {})].flatMap((p) => Object.values(p.assets)).filter((a) => a.kind === 'lut' && !lutStore.has(a.id, a.version));
  }
  loadLuts(): Promise<void> {
    return Promise.all(
      this.lutAssets().map((a) => {
        const k = `${a.id}:${a.version}`;
        let p = this.lutLoads.get(k);
        if (!p) {
          p = fetchOk(a.url)
            .then((r) => r.text())
            .then((t) => void lutStore.load(a.id, a.version, t));
          this.lutLoads.set(k, p);
          p.catch(() => this.lutLoads.delete(k));
        }
        return p;
      }),
    ).then(() => {});
  }

  /**
   * Load everything needed to draw `frame` exactly. `modules: false` skips module renders (used
   * for look-ahead: modules render strictly in frame order, one call at a time).
   */
  async prepare(frame: number, opts: { modules?: boolean } = {}): Promise<void> {
    const jobs: Promise<void>[] = [this.loadLuts()];
    for (const n of frameNeeds(this.project, frame)) {
      if (n.kind === 'image') jobs.push(this.loadImageAsset(n.asset));
      else if (n.kind === 'module') {
        const c = this.clipsById.get(n.clip);
        if (c && opts.modules !== false) jobs.push(this.modules.render(c, n.time, this.renderScale, true));
      } else jobs.push(this.index(n.asset).then((idx) => this.loadFrame(n.asset, frameIndexAt(idx, n.time))));
    }
    await Promise.all(jobs);
  }

  /** Ask the server to pre-extract the exact frames for a list of timeline frames (one batch request). */
  async warm(frames: number[]): Promise<void> {
    const want: Record<string, number[]> = {};
    for (const f of frames) {
      for (const n of frameNeeds(this.project, f)) {
        if (n.kind !== 'video') continue;
        const idx = await this.index(n.asset);
        (want[n.asset] ??= []).push(frameIndexAt(idx, n.time));
      }
    }
    if (!Object.keys(want).length) return;
    await fetch('/api/vframes/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(want) });
  }

  dispose(): void {
    for (const b of this.frames.values()) b.close();
    this.frames.clear();
    this.modules.dispose();
  }
}
