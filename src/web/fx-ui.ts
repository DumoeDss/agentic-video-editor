// The editor's effect library (transitions, effects; room for text animations and title components
// later), the effects list of a clip and the transition inspector. Every change is a file edit
// through the editor's commit() (minimal diff, undo/redo, external edits merged or refused).
//
// Thumbnails are rendered by the real renderer from a tiny project built in the page: the current
// picture (A) and a sample graphic (B). Hovering an item plays it.
import { reg } from '../core/hub.ts';
import { evalAnim, isKeyframed } from '../core/anim.ts';
import { paramMeta, type ParamMeta } from '../core/param-meta.ts';
import { validateProject } from '../core/validate.ts';
import { resolveProject, type MediaLookup } from '../core/resolve.ts';
import type { EffectDef, TransitionDef } from '../core/plugin-types.ts';
import type { AssetInfo, RClip, RProject, RTrack } from '../core/types.ts';
import { createFrameRenderer, ctx2d, renderFrame, type FrameRenderer } from '../render/renderer.ts';
import { dropInEffect } from '../plugins/effects/drop-in.ts';
import { categoryText, itemText, paramText, t as tx, valueText, varLabelText, varValueText } from '../i18n/index.ts';
import { TEXT_ANIMATIONS, type TextAnimationPreset } from '../presets/text-animations.ts';
import { GRADE_PRESETS } from '../presets/grade-presets.ts';
import { gradeInto } from './color/stack-tools.ts';
import { animTimes, catLabel, loadCatalog, partName, partPictures, pinOnSelected, previewClip, setLabel, stillTime } from './lyric-parts-ui.ts';
import type { PartInfo } from '../server/lyric-catalog.ts';
import { CAT_KEYS, type CatKey } from '../core/lyric-parts.ts';

type Path = Array<string | number>;
type Op = Record<string, unknown> & { op: string; path: Path };

export interface FxHost {
  project(): RProject | null;
  /** project time of the playhead (s) */
  playT(): number;
  /** the preview picture (thumbnails start from it) */
  canvas: HTMLCanvasElement;
  toast(msg: string, err?: boolean): void;
  commit(ops: Op[], label: string): Promise<void>;
  sourceOf(path: Path): Promise<{ value: unknown; location: { path: Path; kind: string; note?: string } }>;
  /** the selected clip, if exactly one */
  selectedClip(): RClip | null;
  /** the selected transition (by its incoming clip), if any */
  selectedSeam(): RClip | null;
  selectSeam(b: RClip | null): void;
  uniqueId(base: string): string;
  /** a visual track to put a new adjustment layer on */
  topVisualTrack(): RTrack | undefined;
  /** the library as a large panel (true) or in the side panel (false); returns the new state */
  setLibraryWide?(on: boolean): boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The kinds of things in the library: built-in transitions and effects, imported components (HTML-clip presets). */
export type FxKind = 'transition' | 'effect' | 'textAnim' | 'title' | 'component' | 'grade' | 'lyricPart';
export const DRAG_TYPE: Record<FxKind, string> = {
  transition: 'application/x-ave-transition',
  effect: 'application/x-ave-effect',
  textAnim: 'application/x-ave-textanim',
  // title components are components (the built-in ones)
  title: 'application/x-ave-component',
  component: 'application/x-ave-component',
  // grade presets are applied with a click (docs/color.md, "Presets")
  grade: 'application/x-ave-grade',
  // parts of lyric motion clips are pinned on a line with a click (docs/lyric-motion.md, "Parts of a line")
  lyricPart: 'application/x-ave-lyricpart',
};

/** grade presets of the library: the layers by id (built-in ones; the project's and the library's are added when listed) */
const gradeLayers = new Map<string, { layers: unknown[]; name: string; builtin: boolean }>(GRADE_PRESETS.map((p) => [p.id, { layers: p.grade, name: p.name, builtin: true }]));

/** An imported component as the server lists it (src/server/components.ts). */
export interface ComponentItem {
  id: string;
  where: 'project' | 'library' | 'builtin';
  title: string;
  description: string;
  category: string;
  size: [number, number] | null;
  duration: number;
  vars: string[];
  license: string;
  /** it needs GSAP (listed only while GSAP is available) */
  gsap?: boolean;
  poster: boolean;
  preview?: boolean;
}

/** Write a text animation preset into a text clip (its fields replace the clip's). */
export async function applyTextAnim(host: FxHost, c: RClip, id: string): Promise<void> {
  const a = TEXT_ANIMATIONS.find((x) => x.id === id);
  if (!a) return;
  if (c.type !== 'text') return host.toast(tx('lib.textOnly'), true);
  await host.commit(
    Object.entries(a.patch).map(([k, v]) => ({ op: 'set', path: [...c.jsonPath, k], value: v })),
    tx('h.textAnim', { name: itemText('textAnimation', a.id, a.description).name, id: c.id }),
  );
}

/**
 * A component as a new HTML clip on `track` at time `t`: a library component is copied into the
 * project's components/ folder first (server side); one bigger or smaller than the canvas keeps its
 * own size and is scaled to fit.
 */
export async function addComponent(host: FxHost, track: RTrack, t: number, ref: { id: string; where: string }): Promise<void> {
  const p = host.project();
  if (!p) return;
  let j: any;
  try {
    const r = await fetch('/api/components/use', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ref) });
    j = await r.json();
    if (!r.ok) return host.toast(j.error ?? tx('lib.cannotUse', { id: ref.id }), true);
  } catch (e) {
    return host.toast(tx('lib.cannotUseWhy', { id: ref.id, msg: (e as Error).message }), true);
  }
  const start = r3(Math.round(Math.max(0, t) * p.fps) / p.fps);
  const clip: Record<string, unknown> = { id: host.uniqueId(ref.id), type: 'html', src: j.src, start, duration: r3(Math.max(1 / p.fps, j.duration ?? 4)) };
  if (Array.isArray(j.size) && (j.size[0] !== p.width || j.size[1] !== p.height)) {
    clip.size = j.size;
    clip.scale = r3(Math.min(p.width / j.size[0], p.height / j.size[1]));
  }
  // its script uses GSAP callbacks: rendered in time order (what a callback wrote is that of the frame before)
  if (j.sequential) clip.sequential = true;
  await host.commit([{ op: 'insert', path: ['tracks', track.index, 'clips'], index: track.clips.length, value: clip }], tx('h.component', { id: ref.id }));
  if (j.copied) host.toast(tx('lib.copied', { title: j.title ?? ref.id }));
}

/** What a new effect entry starts with: its type, plus drop-in values for the few that need them. */
export function newEffectEntry(type: string): Record<string, unknown> {
  return dropInEffect(type);
}

// ------------------------------------------------------------------ thumbnails
const TW = 160;
const TH = 90;
const FPS = 30;

class Thumbs {
  a = Object.assign(document.createElement('canvas'), { width: TW * 2, height: TH * 2 });
  b = Object.assign(document.createElement('canvas'), { width: TW * 2, height: TH * 2 });
  private cache = new Map<string, { r: FrameRenderer } | null>();
  private host: FxHost;
  constructor(host: FxHost) {
    this.host = host;
    this.drawSample();
    this.snapshot();
  }
  /** B: a calm graphic with shapes, color and a title */
  private drawSample() {
    const g = this.b.getContext('2d')!;
    const W = this.b.width;
    const H = this.b.height;
    const grd = g.createLinearGradient(0, 0, W, H);
    grd.addColorStop(0, '#1d2b6e');
    grd.addColorStop(1, '#7b2d8f');
    g.fillStyle = grd;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#ff8a3d';
    g.beginPath();
    g.arc(W * 0.7, H * 0.48, H * 0.3, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffd34d';
    g.fillRect(W * 0.1, H * 0.66, W * 0.3, H * 0.06);
    g.fillStyle = '#fff';
    g.font = `800 ${Math.round(H * 0.22)}px "Segoe UI", system-ui, sans-serif`;
    g.fillText('B', W * 0.12, H * 0.55);
  }
  /** A: the current preview picture */
  snapshot() {
    const g = this.a.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, this.a.width, this.a.height);
    try {
      g.drawImage(this.host.canvas, 0, 0, this.a.width, this.a.height);
    } catch {
      /* no picture yet */
    }
  }
  private build(kind: FxKind, type: string): { r: FrameRenderer } | null {
    if (kind === 'textAnim') return this.buildText(type);
    if (kind === 'grade') return this.buildGrade(type);
    const def = kind === 'transition' ? reg().transitions.get(type) : reg().effects.get(type);
    if (!def || (def as any).custom) return null;
    const img = (id: string, src: string, start: number, extra: Record<string, unknown> = {}) => ({ id, type: 'image', src, start, duration: kind === 'transition' ? 1 : 2, fit: 'cover', ...extra });
    let clips: unknown[];
    if (kind === 'transition') clips = [img('a', 'snap-a', 0), img('b', 'snap-b', 1, { transitionIn: { type, duration: 1 } })];
    else if ((def as EffectDef).echo || (def as EffectDef).offset)
      // effects of motion need motion
      clips = [img('a', 'snap-b', 0, { size: [TW, TH], position: [{ t: 0, v: [TW * 0.35, TH] }, { t: 2, v: [TW * 1.65, TH], ease: 'easeInOut' }], filters: [newEffectEntry(type)] })];
    else clips = [img('a', 'snap-a', 0, { filters: [newEffectEntry(type)] })];
    const raw = { schemaVersion: 1, canvas: { width: TW * 2, height: TH * 2, fps: FPS, background: '#000000' }, tracks: [{ id: 'v', type: 'visual', clips }] };
    const v = validateProject(raw);
    if (!v.input) return null;
    const asset = (id: string): AssetInfo => ({ id, path: '', url: '', kind: 'image', version: '1', width: TW * 2, height: TH * 2 });
    const media = new Map<string, MediaLookup>([
      ['snap-a', { abs: 'snap-a', asset: asset('snapa') }],
      ['snap-b', { abs: 'snap-b', asset: asset('snapb') }],
    ]);
    const res = resolveProject(v.input, v.rep, '/library.json', media, v);
    if (!res.project) return null;
    const access = { image: (a: string) => (a === 'snapa' ? this.a : a === 'snapb' ? this.b : null), videoFrame: () => null };
    return { r: createFrameRenderer(res.project, access, 0.5) };
  }
  /** a grade preset on the current picture */
  private buildGrade(id: string): { r: FrameRenderer } | null {
    const g = gradeLayers.get(id);
    if (!g) return null;
    const raw = { schemaVersion: 1, canvas: { width: TW * 2, height: TH * 2, fps: FPS, background: '#000000' }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'a', type: 'image', src: 'snap-a', start: 0, duration: 2, fit: 'cover', grade: g.layers }] }] };
    const v = validateProject(raw);
    if (!v.input) return null;
    const media = new Map<string, MediaLookup>([['snap-a', { abs: 'snap-a', asset: { id: 'snapa', path: '', url: '', kind: 'image', version: '1', width: TW * 2, height: TH * 2 } }]]);
    const res = resolveProject(v.input, v.rep, '/library.json', media, v);
    if (!res.project) return null;
    return { r: createFrameRenderer(res.project, { image: (x: string) => (x === 'snapa' ? this.a : null), videoFrame: () => null }, 0.5) };
  }
  private buildText(id: string): { r: FrameRenderer } | null {
    const a = TEXT_ANIMATIONS.find((x) => x.id === id);
    if (!a) return null;
    const clips = [
      { id: 'b', type: 'image', src: 'snap-b', start: 0, duration: 2, fit: 'cover' },
      { id: 't', type: 'text', text: tx('lib.sampleText'), start: 0, duration: 2, fontSize: 40, fontWeight: 800, color: '#ffffff', shadow: { color: '#00000080', blur: 8, offsetY: 2 }, ...a.patch },
    ];
    const raw = { schemaVersion: 1, canvas: { width: TW * 2, height: TH * 2, fps: FPS, background: '#000000' }, tracks: [{ id: 'v', type: 'visual', clips }] };
    const v = validateProject(raw);
    if (!v.input) return null;
    const media = new Map<string, MediaLookup>([['snap-b', { abs: 'snap-b', asset: { id: 'snapb', path: '', url: '', kind: 'image', version: '1', width: TW * 2, height: TH * 2 } }]]);
    const res = resolveProject(v.input, v.rep, '/library.json', media, v);
    if (!res.project) return null;
    const access = { image: (x: string) => (x === 'snapb' ? this.b : null), videoFrame: () => null };
    return { r: createFrameRenderer(res.project, access, 0.5) };
  }
  draw(kind: FxKind, type: string, frame: number, out: HTMLCanvasElement): boolean {
    const key = `${kind}:${type}`;
    if (!this.cache.has(key)) this.cache.set(key, this.build(kind, type));
    const e = this.cache.get(key);
    if (!e) return false;
    try {
      renderFrame(e.r, ctx2d(out), frame);
      return true;
    } catch (err) {
      console.warn(`thumbnail of ${key}:`, err);
      this.cache.set(key, null);
      return false;
    }
  }
  /** the still frame shown when not hovered */
  stillFrame(kind: FxKind, type = ''): number {
    if (kind === 'textAnim') return TEXT_ANIMATIONS.find((x) => x.id === type)?.category === 'out' ? 50 : 52;
    return kind === 'transition' ? 30 : 40;
  }
  frames(kind: FxKind): [number, number] {
    return kind === 'transition' ? [8, 52] : [0, 59];
  }
}

// ------------------------------------------------------------------ the library panel
interface Item {
  kind: FxKind;
  def: TransitionDef | EffectDef | { name: string; description: string; category?: string; gpu?: boolean };
  /** kind "component": what the server listed */
  comp?: ComponentItem;
  /** kind "lyricPart": the part as the engine lists it */
  part?: PartInfo;
}

export function createLibrary(host: FxHost, root: HTMLElement) {
  const thumbs = new Thumbs(host);
  root.innerHTML = '';
  const search = el('input', 'libsearch') as HTMLInputElement;
  search.type = 'search';
  search.placeholder = tx('lib.search');
  const kinds = el('div', 'libkinds');
  const cats = el('div', 'libcats');
  const list = el('div', 'liblist');
  const hint = el(
    'div',
    'note',
    tx('lib.hint'),
  );
  // search and filters stay at the top while the list scrolls; ⤢ makes the library a large panel
  const head = el('div', 'libhead');
  const row = el('div', 'librow');
  const wide = el('button', 'btn', '⤢');
  wide.title = tx('lib.wideTip');
  wide.onclick = () => {
    const on = host.setLibraryWide?.(!wide.classList.contains('on')) ?? false;
    wide.classList.toggle('on', on);
    wide.textContent = on ? '⤡' : '⤢';
    wide.title = on ? tx('lib.narrowTip') : tx('lib.wideTip');
  };
  row.append(search, wide);
  head.append(row, kinds, cats);
  root.append(head, list, hint);
  let kind: FxKind | 'all' = 'all';
  let cat = 'all';
  const items: Item[] = [
    // legacy items (an older version of something better) stay valid in files but are not offered
    ...reg().transitions.list().filter((d) => !d.custom && !d.legacy).map((def) => ({ kind: 'transition' as const, def })),
    ...reg().effects.list().filter((d) => !d.custom && !d.legacy).map((def) => ({ kind: 'effect' as const, def })),
    ...TEXT_ANIMATIONS.map((a: TextAnimationPreset) => ({ kind: 'textAnim' as const, def: { name: a.id, description: a.description, category: a.category } })),
    ...GRADE_PRESETS.map((p) => ({ kind: 'grade' as const, def: { name: p.id, description: p.description, category: p.category } })),
  ];
  const kindBtns: Array<[FxKind | 'all', string]> = [
    ['all', tx('lib.all')],
    ['transition', tx('lib.transitions')],
    ['effect', tx('lib.effects')],
    ['textAnim', tx('lib.textAnims')],
    ['title', tx('lib.titles')],
    ['component', tx('lib.components')],
    ['grade', tx('lib.grades')],
    ['lyricPart', tx('lib.lyricParts')],
  ];
  // imported components (the project's and this machine's library), listed by the server
  let lastComps = '';
  const loadComponents = async () => {
    try {
      const r = await fetch('/api/components');
      if (!r.ok) return;
      const j = (await r.json()) as { items: ComponentItem[] };
      const key = JSON.stringify(j.items);
      if (key === lastComps) return;
      lastComps = key;
      for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'component' || items[i].kind === 'title') items.splice(i, 1);
      // the built-in title components first, then the imported components
      for (const c of [...j.items.filter((x) => x.where === 'builtin'), ...j.items.filter((x) => x.where !== 'builtin')])
        items.push({ kind: c.where === 'builtin' ? 'title' : 'component', def: { name: c.id, description: `${c.title} — ${c.description}`, category: c.category }, comp: c });
      fill();
    } catch {
      /* no server: no components */
    }
  };
  void loadComponents();
  // grade presets of the project (grades/) and of the library ($AVE_GRADE_DIR)
  void (async () => {
    try {
      const r = await fetch('/api/grade-presets');
      if (!r.ok) return;
      const j = (await r.json()) as { items: Array<{ id: string; name: string; description: string; category: string; where: string; grade: unknown[]; error?: string }> };
      let added = false;
      for (const p of j.items) {
        if (p.where === 'builtin' || p.error) continue;
        gradeLayers.set(p.id, { layers: p.grade, name: p.name, builtin: false });
        const it = items.find((x) => x.kind === 'grade' && x.def.name === p.id);
        if (it) it.def = { name: p.id, description: p.description, category: p.category };
        else items.push({ kind: 'grade', def: { name: p.id, description: p.description, category: p.category } });
        added = true;
      }
      if (added) fill();
    } catch {
      /* no server */
    }
  })();
  // the parts of lyric motion clips: from the user's local engine (only under their own chip: 1,715 of them)
  let lyricError = '';
  void loadCatalog().then((cat) => {
    if ('error' in cat) {
      lyricError = cat.error;
      return;
    }
    for (const part of cat.parts) items.push({ kind: 'lyricPart', def: { name: part.id, description: [part.name, part.en, part.zh, setLabel(part), ...part.tags].filter(Boolean).join(' '), category: part.category }, part });
    if (kind === 'lyricPart') fill();
  });
  for (const [k, lbl] of kindBtns) {
    const b = el('button', `chip${k === kind ? ' on' : ''}`, lbl);
    b.dataset.kind = k;
    b.onclick = () => {
      kind = k;
      cat = 'all';
      for (const x of kinds.children) x.classList.toggle('on', (x as HTMLElement).dataset.kind === k);
      fill();
    };
    kinds.append(b);
  }
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const cv = en.target as HTMLCanvasElement;
      io.unobserve(cv);
      thumbs.draw(cv.dataset.kind as FxKind, cv.dataset.type!, thumbs.stillFrame(cv.dataset.kind as FxKind, cv.dataset.type), cv);
    }
  });
  let playing: { cv: HTMLCanvasElement; raf: number } | null = null;
  const stop = () => {
    if (!playing) return;
    cancelAnimationFrame(playing.raf);
    const cv = playing.cv;
    playing = null;
    thumbs.draw(cv.dataset.kind as FxKind, cv.dataset.type!, thumbs.stillFrame(cv.dataset.kind as FxKind, cv.dataset.type), cv);
  };
  const play = (cv: HTMLCanvasElement) => {
    stop();
    thumbs.snapshot();
    const k = cv.dataset.kind as FxKind;
    const [f0, f1] = thumbs.frames(k);
    const t0 = performance.now();
    const step = () => {
      const f = f0 + (Math.floor(((performance.now() - t0) / 1000) * FPS) % (f1 - f0 + 1));
      thumbs.draw(k, cv.dataset.type!, f, cv);
      playing = { cv, raf: requestAnimationFrame(step) };
    };
    step();
  };

  const shownText = (it: Item) =>
    it.part
      ? { name: partName(it.part), desc: `${it.part.id} · ${setLabel(it.part)}` }
      : it.kind === 'transition' || it.kind === 'effect'
      ? itemText(it.kind, it.def.name, it.def.description)
      : it.kind === 'textAnim'
        ? itemText('textAnimation', it.def.name, it.def.description)
        : it.kind === 'title'
          ? itemText('title', it.def.name, it.comp?.description ?? it.def.description)
          : it.kind === 'grade'
            ? gradeLayers.get(it.def.name)?.builtin
              ? itemText('gradePreset', it.def.name, it.def.description)
              : { name: gradeLayers.get(it.def.name)?.name ?? it.def.name, desc: it.def.description }
            : { name: it.comp?.title ?? it.def.name, desc: it.def.description };
  const shownName = (it: Item) => (it.kind === 'title' && shownText(it).name === it.def.name ? (it.comp?.title ?? it.def.name) : shownText(it).name);
  const shownDesc = (it: Item) => shownText(it).desc;
  function fill() {
    const q = search.value.trim().toLowerCase();
    // search in both languages: the id, the description, the shown name and category
    const visible = items.filter((it) => (kind === 'all' ? it.kind !== 'lyricPart' : it.kind === kind) && (!q || `${it.def.name} ${it.def.description} ${it.def.category ?? ''} ${shownName(it)} ${shownDesc(it)} ${categoryText(it.def.category ?? 'basic')}`.toLowerCase().includes(q)));
    // category chips of what is visible
    cats.innerHTML = '';
    const catNames = [...new Set(visible.map((it) => it.def.category ?? 'basic'))].sort((a, b) => (kind === 'lyricPart' ? (CAT_KEYS as string[]).indexOf(a) - (CAT_KEYS as string[]).indexOf(b) : a < b ? -1 : a > b ? 1 : 0));
    for (const c of ['all', ...catNames]) {
      const b = el('button', `chip small${c === cat ? ' on' : ''}`, c === 'all' ? tx('lib.allCats') : kind === 'lyricPart' && (CAT_KEYS as string[]).includes(c) ? catLabel(c as CatKey) : categoryText(c));
      b.onclick = () => {
        cat = c;
        fill();
      };
      cats.append(b);
    }
    list.innerHTML = '';
    const shown = visible.filter((it) => cat === 'all' || (it.def.category ?? 'basic') === cat);
    let lastKind = '';
    for (const it of shown) {
      if (it.kind !== lastKind) {
        const n = shown.filter((x) => x.kind === it.kind).length;
        list.append(el('div', 'libsec', tx(it.kind === 'transition' ? 'lib.secTransitions' : it.kind === 'effect' ? 'lib.secEffects' : it.kind === 'textAnim' ? 'lib.secTextAnims' : it.kind === 'title' ? 'lib.secTitles' : it.kind === 'grade' ? 'lib.secGrades' : it.kind === 'lyricPart' ? 'lib.secLyricParts' : 'lib.secComponents', { n })));
        if (it.kind === 'lyricPart') {
          const note = el('div', 'note', previewClip(host.project()) ? tx('lib.lyricPartsHint') : tx('lib.lyricPartsNoClip'));
          note.style.gridColumn = '1 / -1';
          list.append(note);
        }
        lastKind = it.kind;
      }
      if (it.part) {
        list.append(lyricPartCard(it.part, shownName(it)));
        continue;
      }
      if (it.comp) {
        list.append(componentCard(it.comp, shownName(it), shownDesc(it)));
        continue;
      }
      const card = el('div', 'fxitem');
      card.draggable = true;
      card.title = `${shownName(it)}${shownName(it) !== it.def.name ? ` (${it.def.name})` : ''}: ${shownDesc(it)}\n${tx(it.kind === 'transition' ? 'lib.dragTransition' : it.kind === 'textAnim' ? 'lib.dragTextAnim' : it.kind === 'grade' ? 'lib.applyGrade' : 'lib.dragEffect')}`;
      if (it.kind === 'grade') card.draggable = false;
      card.dataset.kind = it.kind;
      card.dataset.type = it.def.name;
      const cv = el('canvas', 'thumb') as HTMLCanvasElement;
      cv.width = TW;
      cv.height = TH;
      cv.dataset.kind = it.kind;
      cv.dataset.type = it.def.name;
      io.observe(cv);
      const name = el('div', 'fxname', shownName(it));
      const tag = el('span', `fxtag ${(it.def as any).gpu || it.kind === 'grade' ? 'gpu' : ''}`, it.kind === 'textAnim' || it.kind === 'grade' ? categoryText(it.def.category ?? 'in') : (it.def as any).gpu ? 'gpu' : '2d');
      name.append(tag);
      card.append(cv, name);
      card.onmouseenter = () => play(cv);
      card.onmouseleave = () => stop();
      card.ondragstart = (e) => {
        stop();
        e.dataTransfer!.setData(DRAG_TYPE[it.kind], it.def.name);
        e.dataTransfer!.setData('text/plain', it.def.name);
        e.dataTransfer!.effectAllowed = 'copy';
      };
      card.onclick = (e) => (it.kind === 'textAnim' ? void applyTextAnimToSelection(it.def.name) : it.kind === 'grade' ? void applyGradeToSelection(it.def.name, shownName(it), e.shiftKey) : void applyToSelection(host, it.kind, it.def.name));
      list.append(card);
    }
    if (!shown.length) list.append(el('div', 'note', kind === 'component' ? tx('lib.noComponents') : kind === 'lyricPart' && lyricError ? tx('lib.lyricPartsNoEngine', { msg: lyricError }) : tx('lib.nothing')));
    // i18n-keys: lib.secTextAnims, lib.secTitles
  }
  /** an imported component: its poster (rendered at import); drag onto a picture track, click: at the playhead */
  function componentCard(c: ComponentItem, shown: string, desc: string): HTMLElement {
    const card = el('div', 'fxitem');
    card.draggable = true;
    card.dataset.kind = c.where === 'builtin' ? 'title' : 'component';
    card.dataset.type = c.id;
    card.title = `${shown}: ${desc}\n${tx(c.where === 'project' ? 'lib.inProject' : c.where === 'builtin' ? 'lib.builtin' : 'lib.inLibrary')} · ${c.duration} s${c.vars.length ? ` · ${tx('lib.vars', { list: c.vars.join(', ') })}` : ''}${c.gsap ? ` · ${tx('lib.usesGsap')}` : ''}\n${tx('lib.license', { license: c.license })}\n${tx('lib.dragComponent')}`;
    const q = `where=${encodeURIComponent(c.where)}&id=${encodeURIComponent(c.id)}`;
    const box = el('div', 'thumbbox');
    const img = el('img', 'thumb') as HTMLImageElement;
    img.alt = shown;
    img.draggable = false;
    img.loading = 'lazy';
    if (c.poster) img.src = `/api/components/poster?${q}`;
    box.append(img);
    // hover: the looping preview plays over the poster
    let video: HTMLVideoElement | null = null;
    card.onmouseenter = () => {
      if (!c.preview || video) return;
      video = el('video', 'thumb preview') as HTMLVideoElement;
      video.muted = true;
      video.loop = true;
      video.autoplay = true;
      video.playsInline = true;
      video.src = `/api/components/preview?${q}`;
      box.append(video);
    };
    card.onmouseleave = () => {
      video?.remove();
      video = null;
    };
    const name = el('div', 'fxname', shown);
    name.append(el('span', `fxtag${c.gsap ? ' gsap' : ''}`, c.gsap ? 'GSAP' : c.where === 'project' ? tx('lib.tagProject') : 'html'));
    card.append(box, name);
    card.ondragstart = (e) => {
      e.dataTransfer!.setData(DRAG_TYPE.component, JSON.stringify({ id: c.id, where: c.where }));
      e.dataTransfer!.setData('text/plain', c.id);
      e.dataTransfer!.effectAllowed = 'copy';
    };
    card.onclick = () => {
      const t = host.topVisualTrack();
      if (!t) return host.toast(tx('ed.needPictureTrack'), true);
      void addComponent(host, t, host.playT(), { id: c.id, where: c.where });
    };
    return card;
  }
  /**
   * A part of lyric motion clips: a still picture when it scrolls into view, a short loop on hover — drawn
   * by the engine module of a lyric clip of the project, on demand, cached (src/web/lyric-parts-ui.ts).
   * Click: pin it on the line selected in the inspector (Shift on a decoration: add it to the line's).
   */
  function lyricPartCard(part: PartInfo, shown: string): HTMLElement {
    const card = el('div', 'fxitem');
    card.dataset.kind = 'lyricPart';
    card.dataset.type = part.id;
    card.title = `${shown} (${part.id})
${[part.name, part.en, part.zh].filter(Boolean).join(' / ')}
${catLabel(part.category)} · ${setLabel(part)}${part.tags.length ? ` · ${part.tags.join(' ')}` : ''}
${tx('lib.lyricPartClick')}`;
    const cv = el('canvas', 'thumb') as HTMLCanvasElement;
    cv.width = TW;
    cv.height = TH;
    const g = cv.getContext('2d')!;
    const show = (url: string) => {
      if (!url) return;
      const im = new Image();
      im.onload = () => g.drawImage(im, 0, 0, TW, TH);
      im.src = url;
    };
    const pics = (times: number[]) => {
      const p = host.project();
      const c = previewClip(p);
      return p && c ? partPictures(p, c, part.category, part.id, times, TW * 2, TH * 2) : Promise.resolve([] as string[]);
    };
    const still = () => void pics([stillTime(part.category)]).then((u) => show(u[0] ?? '')).catch(() => {});
    partIo.observe(cv);
    (cv as any).__still = still;
    let hover = false;
    let timer = 0;
    card.onmouseenter = () => {
      hover = true;
      void pics(animTimes()).then((urls) => {
        if (!hover || !urls.length) return;
        let i = 0;
        const step = () => {
          if (!hover) return;
          show(urls[i++ % urls.length]);
          timer = window.setTimeout(step, 200);
        };
        step();
      }).catch(() => {});
    };
    card.onmouseleave = () => {
      hover = false;
      clearTimeout(timer);
      still();
    };
    const name = el('div', 'fxname', shown);
    name.append(el('span', 'fxtag', setLabel(part)));
    card.append(cv, name);
    card.onclick = (e) => void pinOnSelected(host, part.category, part.id, e.shiftKey);
    return card;
  }
  const partIo = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      partIo.unobserve(en.target);
      (en.target as any).__still?.();
    }
  });
  /** click on a grade preset: it becomes the grade of the selected clip (Shift: added after its layers) */
  async function applyGradeToSelection(id: string, shown: string, append: boolean) {
    const c = host.selectedClip();
    const g = gradeLayers.get(id);
    if (!c || !g) return host.toast(tx('lib.selectClipForGrade'));
    await host.commit(gradeInto(c, g.layers, append), tx(append ? 'grade.undo.presetAppend' : 'grade.undo.preset', { name: shown, clip: c.id }));
  }
  /** click on a text animation: apply it to the selected text clip */
  async function applyTextAnimToSelection(id: string) {
    const c = host.selectedClip();
    if (!c || c.type !== 'text') return host.toast(tx('lib.selectText'));
    await applyTextAnim(host, c, id);
  }
  search.oninput = () => fill();
  fill();
  return {
    /** the project changed: thumbnails of the current picture are re-taken on the next hover */
    refresh() {
      thumbs.snapshot();
      // a component used from the library is now also in the project's components/
      void loadComponents();
    },
    get count() {
      return items.length;
    },
  };
}

// ------------------------------------------------------------------ applying
/** The clip that ends exactly where `b` starts in the same list (the A of a transition), if any. */
export function leftNeighbour(p: RProject, b: RClip): RClip | undefined {
  const list = b.parent ? findClip(p, b.parent)?.children : p.tracks[b.trackIndex]?.clips;
  return list?.find((x) => x !== b && x.endFrame === b.startFrame && reg().clipTypes.get(x.type)?.track === 'visual');
}
function findClip(p: RProject, id: string): RClip | undefined {
  const walk = (cs: RClip[]): RClip | undefined => {
    for (const c of cs) {
      if (c.id === id) return c;
      const k = c.children && walk(c.children);
      if (k) return k;
    }
    return undefined;
  };
  for (const t of p.tracks) {
    const c = walk(t.clips);
    if (c) return c;
  }
  return undefined;
}

/** Put a transition on the cut before clip `b` (keeps the duration/alignment of one that is there). */
export async function applyTransition(host: FxHost, b: RClip, type: string): Promise<void> {
  const p = host.project();
  if (!p) return;
  const a = leftNeighbour(p, b);
  if (!a) return host.toast(tx('lib.noNeighbour', { id: b.id }), true);
  const cur = b.props.transitionIn as Record<string, unknown> | undefined;
  const fit = r3(Math.max(1 / p.fps, Math.min(0.8, 2 * Math.min(a.duration, b.duration) * 0.9)));
  const value = cur ? { type, duration: cur.duration ?? fit, ...(cur.align ? { align: cur.align } : {}) } : { type, duration: fit };
  await host.commit([{ op: 'set', path: [...b.jsonPath, 'transitionIn'], value }], tx('h.transitionInto', { type, id: b.id }));
  host.selectSeam(b);
}

/** Add an effect at the end of a clip's (or group's, or adjustment layer's) effects. */
export async function applyEffect(host: FxHost, c: RClip, type: string): Promise<void> {
  const entry = newEffectEntry(type);
  const has = Array.isArray(c.props.filters) && c.props.filters.length > 0;
  const op: Op = has ? { op: 'insert', path: [...c.jsonPath, 'filters'], index: c.props.filters.length, value: entry } : { op: 'set', path: [...c.jsonPath, 'filters'], value: [entry] };
  await host.commit([op], tx('h.addFx', { type, id: c.id }));
}

/** A new adjustment layer with one effect, on `track` at time `t` (3 s, or until the film ends). */
export async function addAdjustment(host: FxHost, track: RTrack, t: number, type: string): Promise<void> {
  const p = host.project();
  if (!p) return;
  const id = host.uniqueId('adjust');
  const start = r3(Math.round(Math.max(0, Math.min(t, p.duration - 0.5)) * p.fps) / p.fps);
  const duration = r3(Math.max(0.5, Math.min(3, p.duration - start)));
  await host.commit([{ op: 'insert', path: ['tracks', track.index, 'clips'], index: track.clips.length, value: { id, type: 'adjustment', start, duration, filters: [newEffectEntry(type)] } }], tx('h.adjustment', { type }));
}

/** Click on a library item: apply it to what is selected. */
export async function applyToSelection(host: FxHost, kind: FxKind, type: string): Promise<void> {
  const p = host.project();
  if (!p) return;
  if (kind === 'transition') {
    const b = host.selectedSeam() ?? host.selectedClip();
    if (!b) return host.toast(tx('lib.selectFirst'));
    return applyTransition(host, b, type);
  }
  const c = host.selectedClip();
  if (c && reg().clipTypes.get(c.type)?.track === 'visual') return applyEffect(host, c, type);
  const t = host.topVisualTrack();
  if (!t) return host.toast(tx('ed.needPictureTrack'), true);
  return addAdjustment(host, t, host.playT(), type);
}

// ------------------------------------------------------------------ param controls
/** One parameter control from its metadata: slider + number, color, select, toggle or [x, y]. */
function paramControl(meta: ParamMeta | undefined, value: unknown, onCommit: (v: unknown) => void, choiceText: (v: string) => string = valueText): HTMLElement {
  if (meta?.kind === 'enum') {
    const s = el('select') as HTMLSelectElement;
    for (const o of meta.options ?? []) {
      const op = el('option', '', choiceText(o)) as HTMLOptionElement;
      op.value = o;
      op.selected = o === value;
      s.append(op);
    }
    s.onchange = () => onCommit(s.value);
    return s;
  }
  if (meta?.kind === 'colors') {
    // a ramp of colors (plain colors or [position, color] pairs): one color well per stop
    const w = el('span', 'pair');
    const list = (Array.isArray(value) ? value : (meta.default as unknown[])) as Array<string | [number, string]>;
    list.forEach((s, k) => {
      const c = Array.isArray(s) ? s[1] : s;
      const i = el('input') as HTMLInputElement;
      i.type = 'color';
      i.value = /^#[0-9a-f]{6}$/i.test(c) ? c : '#ffffff';
      i.onchange = () => onCommit(list.map((x, j) => (j !== k ? x : Array.isArray(x) ? [x[0], i.value] : i.value)));
      w.append(i);
    });
    return w;
  }
  if (meta?.kind === 'bool') {
    const i = el('input') as HTMLInputElement;
    i.type = 'checkbox';
    i.checked = !!value;
    i.onchange = () => onCommit(i.checked);
    return i;
  }
  if (meta?.kind === 'color' || (typeof value === 'string' && /^#|^rgb|^hsl/i.test(value))) {
    const i = el('input') as HTMLInputElement;
    i.type = 'color';
    i.value = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff';
    i.onchange = () => onCommit(i.value);
    return i;
  }
  if (meta?.kind === 'vec2' || (Array.isArray(value) && value.length === 2)) {
    const w = el('span', 'pair');
    const v = (Array.isArray(value) ? value : [0.5, 0.5]) as number[];
    for (const k of [0, 1]) {
      const i = el('input') as HTMLInputElement;
      i.type = 'number';
      i.step = '0.01';
      i.value = String(r3(v[k]));
      i.onchange = () => {
        const nv = [...v];
        nv[k] = parseFloat(i.value);
        if (Number.isFinite(nv[k])) onCommit(nv.map(r3));
      };
      w.append(i);
    }
    return w;
  }
  // number: a slider over the typical range plus an exact number
  const w = el('span', 'slidenum');
  const lo = meta?.ui?.[0] ?? meta?.min ?? 0;
  const hi = meta?.ui?.[1] ?? meta?.max ?? Math.max(1, Number(value) * 2 || 1);
  const step = meta?.step ?? (meta?.kind === 'int' ? 1 : Math.max((hi - lo) / 200, 0.001));
  const range = el('input', 'slider') as HTMLInputElement;
  range.type = 'range';
  range.min = String(lo);
  range.max = String(hi);
  range.step = String(step);
  range.value = String(value ?? meta?.default ?? 0);
  const num = el('input') as HTMLInputElement;
  num.type = 'number';
  num.step = String(step);
  num.value = String(typeof value === 'number' ? r3(value) : (value ?? ''));
  range.oninput = () => (num.value = range.value);
  range.onchange = () => onCommit(meta?.kind === 'int' ? Math.round(parseFloat(range.value)) : r3(parseFloat(range.value)));
  num.onchange = () => {
    const v = parseFloat(num.value);
    if (Number.isFinite(v)) onCommit(meta?.kind === 'int' ? Math.round(v) : r3(v));
  };
  w.append(range, num);
  return w;
}

/**
 * Ops that set an animatable value at `path` to `value` at clip-local time `local`: with keyframes,
 * the key at that time is changed (or a new key added); otherwise the static value is replaced.
 */
function setAnimAt(path: Path, current: unknown, value: unknown, local: number, fps: number): Op {
  if (isKeyframed(current as any)) {
    const kf = (current as any).kf as Array<{ t: number }>;
    const i = kf.findIndex((k) => Math.abs(k.t - local) < 0.5 / fps);
    if (i >= 0) return { op: 'set', path: [...path, i, 'v'], value };
    let at = kf.findIndex((k) => k.t > local);
    if (at < 0) at = kf.length;
    return { op: 'insert', path, index: at, value: { t: r3(local), v: value } };
  }
  return { op: 'set', path, value };
}

function paramRows(host: FxHost, def: TransitionDef | EffectDef, entry: Record<string, unknown>, base: Path, local: number, label: string): HTMLElement[] {
  const p = host.project()!;
  const rows: HTMLElement[] = [];
  for (const [name, schema] of Object.entries(def.params)) {
    const meta = paramMeta(schema);
    const cur = entry[name];
    const keyed = isKeyframed(cur as any);
    const shown = keyed ? evalAnim(cur as any, local) : (cur ?? meta?.default);
    const row = el('div', 'field');
    row.dataset.param = name;
    const lbl = el('span', '', paramText(name));
    lbl.title = `${name}${meta?.description ? ` — ${meta.description}` : ''}`;
    const ctl = paramControl(meta, shown, (v) => void host.commit([setAnimAt([...base, name], cur, v, local, p.fps)], tx('h.propOf', { prop: paramText(name), id: label })));
    const side = el('span', 'unitkey');
    if (meta?.unit) side.append(el('span', 'num', meta.unit));
    if (meta?.animatable) {
      const btn = el('button', `btn tbtn key${keyed ? ' on' : ''}`, keyed ? '◆' : '◇');
      btn.title = keyed ? tx('lib.keyedTip', { n: (cur as any).kf.length }) : tx('ed.animateTip');
      btn.onclick = () => {
        const v = shown ?? meta.default;
        void host.commit([keyed ? setAnimAt([...base, name], cur, v, local, p.fps) : { op: 'set', path: [...base, name], value: [{ t: r3(Math.max(0, local)), v }] }], tx('h.keyOf', { prop: paramText(name), id: label }));
      };
      side.append(btn);
    }
    row.append(lbl, ctl, side);
    rows.push(row);
  }
  return rows;
}

// ------------------------------------------------------------------ inspector: an HTML clip's vars
/**
 * The variables an HTML clip's document declares, with the clip's values: text (written to the file
 * while typing, the picture follows), colors, images, numbers (slider + keyframes ◆/◇).
 */
export function htmlVarsSection(host: FxHost, c: RClip): HTMLElement {
  const p = host.project()!;
  const sec = el('section');
  const info = c.asset ? p.assets[c.asset]?.html : undefined;
  sec.append(el('div', 'label', 'HTML'));
  sec.append(el('div', 'note', `${c.props.src !== undefined ? String(c.props.src) : tx('lib.inlineHtml')} · ${tx('lib.driver', { d: String(c.props.driver ?? 'auto') })}${c.props.raster && c.props.raster !== 'auto' ? ` · ${c.props.raster}` : ''}`));
  if (!info?.vars.length) {
    sec.append(el('div', 'note', tx('lib.noVars')));
    return sec;
  }
  const local = Math.max(0, Math.min(c.duration, host.playT() - c.start));
  const vars = (c.props.vars ?? {}) as Record<string, unknown>;
  const base: Path = [...c.jsonPath, 'vars'];
  for (const d of info.vars) {
    const cur = vars[d.name];
    const keyed = isKeyframed(cur as any);
    const shown = keyed ? evalAnim(cur as any, local) : (cur ?? d.default);
    const set = (v: unknown): Op => (c.props.vars === undefined ? { op: 'set', path: base, value: { [d.name]: v } } : setAnimAt([...base, d.name], cur, v, local, p.fps));
    const label = varLabelText(d.label ?? d.name);
    const commit = (v: unknown) => void host.commit([set(v)], tx('h.propOf', { prop: label, id: c.id }));
    const row = el('div', 'field');
    row.dataset.var = d.name;
    const lbl = el('span', '', label);
    lbl.title = `${d.name} (${d.type})${d.description ? ` — ${d.description}` : ''} ${tx('lib.default', { v: JSON.stringify(d.default) })}`;
    let ctl: HTMLElement;
    if (d.type === 'text' && d.options) {
      // a choice (hyperframes "enum" variables)
      ctl = paramControl({ kind: 'enum', options: d.options, default: d.default } as any, shown, commit, varValueText);
      (ctl as HTMLElement).dataset.fkey = `var:${c.id}:${d.name}`;
    } else if (d.type === 'text') {
      const i = (d.multiline ? el('textarea') : el('input')) as HTMLInputElement;
      i.value = String(shown ?? '');
      i.dataset.fkey = `var:${c.id}:${d.name}`;
      // the picture follows the typing: written ~0.3 s after the last key
      let timer: ReturnType<typeof setTimeout> | undefined;
      i.oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(() => commit(i.value), 300);
      };
      i.onchange = () => {
        clearTimeout(timer);
        if (i.value !== String(shown ?? '')) commit(i.value);
      };
      ctl = i;
    } else if (d.type === 'image') {
      const i = el('input') as HTMLInputElement;
      i.value = String(shown ?? '');
      i.placeholder = tx('lib.pathPlaceholder');
      i.dataset.fkey = `var:${c.id}:${d.name}`;
      i.onchange = () => commit(i.value);
      ctl = i;
    } else {
      const meta: ParamMeta | undefined =
        d.type === 'number'
          ? ({ kind: 'number', min: d.min, max: d.max, step: d.step, default: d.default, animatable: d.animatable } as any)
          : d.type === 'color'
            ? ({ kind: 'color', default: d.default } as any)
            : ({ kind: 'bool', default: d.default } as any);
      ctl = paramControl(meta, shown, commit);
    }
    const side = el('span', 'unitkey');
    if (d.type === 'number' && d.animatable) {
      const btn = el('button', `btn tbtn key${keyed ? ' on' : ''}`, keyed ? '◆' : '◇');
      btn.title = keyed ? tx('lib.keyedTip', { n: (cur as any).kf.length }) : tx('ed.animateTip');
      btn.onclick = () =>
        void host.commit(
          [keyed ? setAnimAt([...base, d.name], cur, shown, local, p.fps) : c.props.vars === undefined ? { op: 'set', path: base, value: { [d.name]: [{ t: r3(local), v: shown }] } } : { op: 'set', path: [...base, d.name], value: [{ t: r3(local), v: shown }] }],
          tx('h.keyOf', { prop: d.label ?? d.name, id: c.id }),
        );
      side.append(btn);
    }
    if (cur !== undefined && !keyed) {
      const reset = el('button', 'btn tbtn', '↺');
      reset.title = tx('lib.resetTip', { v: JSON.stringify(d.default) });
      reset.onclick = () => void host.commit([{ op: 'delete', path: [...base, d.name] }], tx('h.reset', { prop: d.label ?? d.name, id: c.id }));
      side.append(reset);
    }
    row.append(lbl, ctl, side);
    sec.append(row);
  }
  return sec;
}

// ------------------------------------------------------------------ inspector: a clip's effects
export function effectsSection(host: FxHost, c: RClip): HTMLElement {
  const p = host.project()!;
  const sec = el('section');
  const head = el('div', 'label');
  head.append(el('span', '', tx('lib.effects')));
  const add = el('button', 'btn tbtn', tx('lib.addEffect'));
  add.title = tx('lib.addEffectTip');
  add.onclick = (e) => {
    const names = reg()
      .effects.list()
      .filter((d) => !d.custom && !d.legacy)
      .map((d) => d.name)
      .sort();
    const menu = el('div', 'menu fxmenu');
    for (const n of names) {
      const b = el('button', '', itemText('effect', n, '').name);
      b.title = n;
      b.onclick = () => {
        menu.remove();
        void applyEffect(host, c, n);
      };
      menu.append(b);
    }
    document.body.append(menu);
    menu.style.left = `${Math.min(e.clientX, innerWidth - 220)}px`;
    menu.style.top = `${Math.max(8, Math.min(e.clientY, innerHeight - 360))}px`;
    const close = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        removeEventListener('mousedown', close, true);
      }
    };
    setTimeout(() => addEventListener('mousedown', close, true));
  };
  head.append(add);
  sec.append(head);
  const fx = (c.props.filters ?? []) as Array<Record<string, unknown>>;
  if (!fx.length) sec.append(el('div', 'note', c.type === 'adjustment' ? tx('lib.noEffectsAdj') : tx('lib.noEffects')));
  const local = Math.max(0, Math.min(c.duration, host.playT() - c.start));
  fx.forEach((f, i) => {
    const def = reg().effects.get(String(f.type));
    const box = el('div', `fxentry${f.enabled === false ? ' off' : ''}`);
    const top = el('div', 'fxhead');
    const on = el('input') as HTMLInputElement;
    on.type = 'checkbox';
    on.checked = f.enabled !== false;
    on.title = tx('lib.onOffTip');
    on.onchange = () =>
      void host.commit([on.checked ? { op: 'delete', path: [...c.jsonPath, 'filters', i, 'enabled'] } : { op: 'set', path: [...c.jsonPath, 'filters', i, 'enabled'], value: false }], tx(on.checked ? 'h.enable' : 'h.disable', { type: String(f.type), id: c.id }));
    const name = el('span', 'fxtitle', itemText('effect', String(f.type), def?.description ?? '').name);
    name.title = `${String(f.type)}: ${itemText('effect', String(f.type), def?.description ?? '').desc}`;
    const up = el('button', 'btn tbtn', '↑');
    up.title = tx('lib.earlier');
    up.disabled = i === 0;
    const down = el('button', 'btn tbtn', '↓');
    down.title = tx('lib.later');
    down.disabled = i === fx.length - 1;
    const move = (to: number) =>
      void (async () => {
        const src = await host.sourceOf([...c.jsonPath, 'filters', i]);
        await host.commit(
          [
            { op: 'remove', path: [...c.jsonPath, 'filters'], index: i },
            { op: 'insert', path: [...c.jsonPath, 'filters'], index: to, value: src.value },
          ],
          tx('h.moveFx', { type: String(f.type), id: c.id }),
        );
      })();
    up.onclick = () => move(i - 1);
    down.onclick = () => move(i + 1);
    const del = el('button', 'btn tbtn', '✕');
    del.title = tx('lib.removeEffect');
    del.onclick = () => void host.commit([fx.length === 1 ? { op: 'delete', path: [...c.jsonPath, 'filters'] } : { op: 'remove', path: [...c.jsonPath, 'filters'], index: i }], tx('h.removeFx', { type: String(f.type), id: c.id }));
    top.append(on, name, el('span', 'grow'), up, down, del);
    box.append(top);
    if (def && f.enabled !== false) for (const row of paramRows(host, def, f, [...c.jsonPath, 'filters', i], local, `${itemText('effect', String(f.type), '').name} · ${c.id}`)) box.append(row);
    if (!def) box.append(el('div', 'note', tx('lib.unknownEffect')));
    sec.append(box);
  });
  void p;
  return sec;
}

// ------------------------------------------------------------------ inspector: a transition
export function transitionSection(host: FxHost, b: RClip): HTMLElement {
  const p = host.project()!;
  const tin = b.props.transitionIn as Record<string, unknown> | undefined;
  const sec = el('div');
  sec.dataset.insp = 'transition';
  const a = leftNeighbour(p, b);
  sec.append(el('h3', '', tx('lib.transition')), el('div', 'sub', `${a?.id ?? '?'} → ${b.id}`));
  if (!tin) {
    sec.append(el('div', 'note', tx('lib.noTransition')));
    return sec;
  }
  const def = reg().transitions.get(String(tin.type));
  const base: Path = [...b.jsonPath, 'transitionIn'];
  const s1 = el('section');
  const type = el('select') as HTMLSelectElement;
  for (const d of reg()
    .transitions.list()
    .filter((x) => !x.custom && (!x.legacy || x.name === tin.type))
    .sort((x, y) => x.name.localeCompare(y.name))) {
    const o = el('option', '', itemText('transition', d.name, d.description).name) as HTMLOptionElement;
    o.value = d.name;
    o.selected = d.name === tin.type;
    type.append(o);
  }
  type.onchange = () => void host.commit([{ op: 'set', path: base, value: { type: type.value, duration: tin.duration, ...(tin.align ? { align: tin.align } : {}), ...(tin.ease ? { ease: tin.ease } : {}) } }], tx('h.transitionInto', { type: type.value, id: b.id }));
  const row = (lbl: string, ctl: HTMLElement, unit = '') => {
    const r = el('div', 'field');
    r.append(el('span', '', lbl), ctl, el('span', 'num', unit));
    return r;
  };
  s1.append(row(tx('lib.type'), type));
  const dur = el('input') as HTMLInputElement;
  dur.type = 'number';
  dur.step = String(1 / p.fps);
  dur.value = String(tin.duration);
  dur.onchange = () => {
    const v = parseFloat(dur.value);
    if (v > 0) void host.commit([{ op: 'set', path: [...base, 'duration'], value: r3(v) }], tx('h.tinLength', { id: b.id }));
  };
  s1.append(row(tx('f.duration'), dur, 's'));
  const align = el('select') as HTMLSelectElement;
  for (const v of ['center', 'start', 'end']) {
    const o = el('option', '', valueText(v)) as HTMLOptionElement;
    o.value = v;
    o.selected = (tin.align ?? 'center') === v;
    align.append(o);
  }
  align.title = tx('lib.alignTip');
  align.onchange = () => void host.commit([align.value === 'center' ? { op: 'delete', path: [...base, 'align'] } : { op: 'set', path: [...base, 'align'], value: align.value }], tx('h.tinAlign', { id: b.id }));
  s1.append(row(tx('lib.align'), align));
  const ease = el('select') as HTMLSelectElement;
  for (const v of ['(default)', 'linear', 'easeIn', 'easeOut', 'easeInOut', 'easeInOutSine', 'easeInOutCubic', 'easeInOutQuart', 'easeOutExpo']) {
    const o = el('option', '', v === '(default)' ? tx('lib.defaultEase') : v) as HTMLOptionElement;
    o.value = v;
    o.selected = (tin.ease ?? '(default)') === v;
    ease.append(o);
  }
  ease.onchange = () => void host.commit([ease.value === '(default)' ? { op: 'delete', path: [...base, 'ease'] } : { op: 'set', path: [...base, 'ease'], value: ease.value }], tx('h.tinEase', { id: b.id }));
  s1.append(row(tx('lib.ease'), ease));
  sec.append(s1);
  if (def && Object.keys(def.params).length) {
    const s2 = el('section');
    s2.append(el('div', 'label', tx('lib.params')));
    const rt = b.transitionIn;
    const local = rt ? Math.max(0, Math.min(rt.durationFrames / p.fps, host.playT() - rt.startFrame / p.fps)) : 0;
    for (const r of paramRows(host, def, tin, base, local, tx('lib.transitionInto', { id: b.id }))) s2.append(r);
    if (def.gpu) s2.append(el('div', 'note', tx('lib.gpuKeyTimes')));
    sec.append(s2);
  }
  const del = el('button', 'btn danger', tx('lib.removeTransition'));
  del.onclick = () => {
    host.selectSeam(null);
    void host.commit([{ op: 'delete', path: base }], tx('h.removeTransition', { id: b.id }));
  };
  sec.append(el('section'), del);
  return sec;
}
