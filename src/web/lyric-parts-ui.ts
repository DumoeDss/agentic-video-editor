// The parts of lyric motion clips in the editor (docs/lyric-motion.md, "Parts of a line"):
//   - the inspector's "Parts per line": every line with what its shots show (● pinned); for the selected
//     line each category with its value, a picker to pin another part, ✕ to unpin; pin all as shown,
//     clear the line;
//   - the library's "Lyric parts" (src/web/fx-ui.ts) asks here for the catalog, the part pictures and
//     what a click does (pin the part on the selected line).
// Every change is a file edit of the clip's "lines" through the editor's commit() (minimal diff,
// undo/redo). Part pictures are drawn in the page by the clip's engine module (its partPreview() export:
// the engine's own preview plan of one part), on demand, and cached.
import { PART_CATEGORIES, catOf, linesOps, pinCurrent, prune, setPins, shownValue, unpin, type CatKey, type LineEntry, type LineParts, type PinValue } from '../core/lyric-parts.ts';
import type { RClip, RProject } from '../core/types.ts';
import type { Catalog, PartInfo } from '../server/lyric-catalog.ts';
import { lang, t as tx } from '../i18n/index.ts';

type Path = Array<string | number>;
type Op = Record<string, unknown> & { op: string; path: Path };

export interface PartsHost {
  project(): RProject | null;
  toast(msg: string, err?: boolean): void;
  commit(ops: Op[], label: string): Promise<void>;
  seek?(frame: number): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

let styled = false;
function css(): void {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
  .lyp-lines { display: flex; flex-direction: column; gap: 1px; max-height: 160px; overflow: auto; margin: 4px 0; }
  .lyp-line { display: grid; grid-template-columns: 26px 1fr auto; gap: 6px; padding: 2px 4px; border-radius: 4px; cursor: pointer; color: var(--text2); }
  .lyp-line:hover { background: var(--s3); color: var(--text); } .lyp-line .num { color: var(--text3); }
  .lyp-line.on { background: var(--accent-soft); color: var(--text); }
  .lyp-pin { color: var(--accent); font-size: 10px; }
  .lyp-box { border: 1px solid var(--line2); border-radius: 6px; padding: 6px; display: flex; flex-direction: column; gap: 3px; }
  .lyp-row { display: grid; grid-template-columns: 92px 1fr auto auto; gap: 4px; align-items: center; }
  .lyp-row .v { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 11.5px var(--mono); color: var(--text2); }
  .lyp-row .v.pinned { color: var(--text); } .lyp-row .v.pinned::before { content: '● '; color: var(--accent); }
  .lyp-acts { display: flex; gap: 6px; margin-top: 4px; flex-wrap: wrap; }
  .lyp-pop { position: fixed; z-index: 31; width: 340px; max-height: 60vh; display: flex; flex-direction: column; padding: 6px; border-radius: 10px; background: var(--s1); border: 1px solid var(--line2); box-shadow: 0 12px 40px rgba(0,0,0,.5); }
  .lyp-pop input { margin-bottom: 4px; }
  .lyp-pop .list { overflow: auto; display: flex; flex-direction: column; gap: 1px; }
  .lyp-pop button { text-align: left; background: transparent; border: 0; color: var(--text2); padding: 3px 6px; border-radius: 4px; font: inherit; cursor: pointer; }
  .lyp-pop button:hover, .lyp-pop button.on { background: var(--s3); color: var(--text); }
  .lyp-pop button small { color: var(--text3); margin-left: 6px; }`;
  document.head.append(s);
}

// ------------------------------------------------------------------ the catalog (from the server: ave list lyric-parts)
let catalogP: Promise<Catalog | { error: string }> | null = null;
export function loadCatalog(): Promise<Catalog | { error: string }> {
  catalogP ??= fetch('/api/lyric-parts')
    .then((r) => r.json())
    .catch((e) => ({ error: String((e as Error).message ?? e) }));
  return catalogP;
}
/** A part's name in the interface language (the engine's own Japanese name when there is no other) */
export const partName = (p: PartInfo): string => (lang() === 'zh-CN' ? (p.zh ?? p.name) : (p.en ?? p.name));
export const catLabel = (k: CatKey): string => (lang() === 'zh-CN' ? catOf(k)!.zh : catOf(k)!.en);
// i18n-keys: lyric.setBase
export const setLabel = (p: PartInfo): string => (p.switches.length ? p.switches.join('+') : tx('lyric.setBase'));

// ------------------------------------------------------------------ the selected line (inspector; the library pins on it)
export const selected = { clip: '', line: -1 };

const partsOf = (c: RClip): LineParts[] => (c.props.lyricInfo?.parts ?? []) as LineParts[];
const lineLabel = (p: LineParts) => `#${p.n}${p.count > 1 ? ` (${p.nth}/${p.count})` : ''}`;

function findClip(p: RProject, id: string): RClip | null {
  const walk = (cs: RClip[]): RClip | null => {
    for (const c of cs) {
      if (c.id === id) return c;
      const k = c.children && walk(c.children);
      if (k) return k;
    }
    return null;
  };
  for (const t of p.tracks) {
    const c = walk(t.clips);
    if (c) return c;
  }
  return null;
}

/** Write new pins for line `li` of clip `c` (values: per category; null = unpin it). */
async function commitPins(h: PartsHost, c: RClip, li: number, change: (entries: LineEntry[], parts: LineParts[]) => LineEntry[], label: string): Promise<void> {
  const before = (c.props.lines as LineEntry[] | undefined) ?? undefined;
  const parts = partsOf(c).map((x) => ({ ...x }));
  const after = prune(change(before ?? [], parts));
  const ops = linesOps(before, after, c.jsonPath) as Op[];
  if (!ops.length) return;
  await h.commit(ops, label);
}

/** The library's click: pin part `id` (category `k`) on the selected line of the selected lyric clip. */
export async function pinOnSelected(h: PartsHost, k: CatKey, id: string, add = false): Promise<void> {
  const p = h.project();
  const c = p && selected.clip ? findClip(p, selected.clip) : null;
  const lp = c ? partsOf(c)[selected.line] : undefined;
  if (!c || !lp || lp.interlude) return h.toast(tx('lyric.selectLine'));
  let v: PinValue = id;
  if (k === 'decor') {
    const cur = new Set<string>(add ? lp.shots[0]?.decor ?? [] : []);
    cur.add(id);
    v = [...cur].slice(-3);
  }
  await commitPins(h, c, lp.line, (e, parts) => setPins(e, parts, [lp.line], { [k]: v }), tx('lyric.hPin', { cat: catLabel(k), id, row: lp.n, clip: c.id }));
}

// ------------------------------------------------------------------ part pictures (the clip's engine module)
const pics = new Map<string, string>();
let picQueue: Promise<unknown> = Promise.resolve();
const mods = new Map<string, Promise<any>>();

/** The lyric clip whose engine and style draw the pictures: the selected one, else the first in the project. */
export function previewClip(p: RProject | null): RClip | null {
  if (!p) return null;
  const sel = selected.clip ? findClip(p, selected.clip) : null;
  if (sel?.asset && sel.props.params) return sel;
  const walk = (cs: RClip[]): RClip | null => {
    for (const c of cs) {
      if (c.type === 'lyricMotion' && c.asset && c.props.params) return c;
      const k = c.children && walk(c.children);
      if (k) return k;
    }
    return null;
  };
  for (const t of p.tracks) {
    const c = walk(t.clips);
    if (c) return c;
  }
  return null;
}

/** Pictures of part `id` of category `k` at lyric times `times` (data URLs), drawn one call at a time, cached. */
export function partPictures(p: RProject, c: RClip, k: CatKey, id: string, times: number[], w: number, hgt: number): Promise<string[]> {
  const a = c.asset ? p.assets[c.asset] : undefined;
  if (!a) return Promise.resolve([]);
  const look = String(c.props.look ?? 'noir');
  const keyOf = (t: number) => `${a.url}|${look}|${k}|${id}|${w}x${hgt}|${t.toFixed(3)}`;
  const want = times.filter((t) => !pics.has(keyOf(t)));
  const done = () => times.map((t) => pics.get(keyOf(t)) ?? '');
  if (!want.length) return Promise.resolve(done());
  if (!mods.has(a.url)) mods.set(a.url, import(/* @vite-ignore */ `${a.url}&i=lyric-part-preview`));
  const job = picQueue.then(async () => {
    const m = await mods.get(a.url)!;
    const urls: string[] = await m.partPreview({ params: c.props.params, group: catOf(k)!.group, key: id, times: want, width: w, height: hgt });
    want.forEach((t, i) => pics.set(keyOf(t), urls[i] ?? ''));
    // keep the cache bounded (a long browse through 1,715 parts)
    if (pics.size > 3000) for (const key of [...pics.keys()].slice(0, pics.size - 3000)) pics.delete(key);
    return done();
  });
  picQueue = job.catch(() => {});
  return job;
}

/** The time of a part's still picture (its preview plan lasts 2.4 s): when the category shows. */
export const stillTime = (k: CatKey): number => (k === 'enter' ? 0.35 : k === 'exit' ? 2.15 : k === 'transition' ? 1.32 : k === 'effect' ? 0.12 : 1.2);
/** The times of the hover animation */
export const animTimes = (): number[] => Array.from({ length: 12 }, (_, i) => 0.05 + i * 0.2);

// ------------------------------------------------------------------ the picker
function picker(anchor: HTMLElement, k: CatKey, current: string, onPick: (id: string | null, add: boolean) => void): void {
  css();
  void loadCatalog().then((cat) => {
    const pop = el('div', 'lyp-pop');
    const r = anchor.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.left - 200, innerWidth - 356))}px`;
    pop.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - 420))}px`;
    const q = el('input') as HTMLInputElement;
    q.type = 'search';
    q.placeholder = tx('lyric.pickSearch', { cat: catLabel(k) });
    const list = el('div', 'list');
    pop.append(q, list);
    const parts = 'error' in cat ? [] : cat.parts.filter((x) => x.category === k);
    const fill = () => {
      list.innerHTML = '';
      const s = q.value.trim().toLowerCase();
      const opt = (label: string, id: string | null, sub = '') => {
        const b = el('button', id === current ? 'on' : '', label);
        if (sub) b.append(el('small', '', sub));
        b.onclick = (e) => {
          close();
          onPick(id, e.shiftKey);
        };
        list.append(b);
      };
      if (!s) {
        opt(tx('lyric.random'), null);
        if (k === 'decor') opt(tx('lyric.noDecor'), '');
        if (k === 'effect' || k === 'transition') opt(tx('lyric.none'), 'none');
      }
      for (const x of parts) {
        if (s && !`${x.id} ${x.name} ${x.en ?? ''} ${x.zh ?? ''}`.toLowerCase().includes(s)) continue;
        opt(x.id, x.id, `${partName(x)} · ${setLabel(x)}`);
      }
    };
    const close = () => {
      pop.remove();
      removeEventListener('pointerdown', outside, true);
    };
    const outside = (e: Event) => {
      if (!pop.contains(e.target as Node)) close();
    };
    q.oninput = fill;
    q.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close();
    };
    fill();
    addEventListener('pointerdown', outside, true);
    document.body.append(pop);
    q.focus();
  });
}

// ------------------------------------------------------------------ the inspector section
export function partsSection(h: PartsHost, c: RClip, rerender: () => void): HTMLElement {
  css();
  const sec = el('section');
  sec.dataset.lyricParts = '1';
  sec.append(el('div', 'label', tx('lyric.parts')));
  const parts = partsOf(c);
  if (!parts.length) {
    sec.append(el('div', 'note', tx('lyric.partsNone')));
    return sec;
  }
  sec.append(el('div', 'note', tx('lyric.partsNote')));
  if (selected.clip !== c.id) {
    selected.clip = c.id;
    selected.line = parts.find((x) => !x.interlude)?.line ?? -1;
  }
  const list = el('div', 'lyp-lines');
  for (const lp of parts) {
    if (lp.interlude) continue;
    const row = el('div', `lyp-line${lp.line === selected.line ? ' on' : ''}`);
    row.dataset.line = String(lp.n);
    const pinned = new Set(lp.shots.flatMap((s) => s.pinned));
    row.append(el('span', 'num', lineLabel(lp)), el('span', '', lp.text), el('span', 'lyp-pin', pinned.size ? `● ${pinned.size}` : ''));
    row.title = tx('lyric.partsLineTip', { n: lp.shots.length });
    row.onclick = () => {
      selected.line = lp.line;
      h.seek?.(Math.round((c.start + Math.max(0, lp.start) + 0.04) * (h.project()?.fps ?? 30)));
      rerender();
    };
    list.append(row);
  }
  sec.append(list);
  const lp = parts.find((p) => p.line === selected.line);
  if (!lp || lp.interlude) return sec;
  const box = el('div', 'lyp-box');
  box.append(el('div', 'note', tx('lyric.partsOf', { row: lineLabel(lp), text: lp.text, n: lp.shots.length })));
  for (const cat of PART_CATEGORIES) {
    const k = cat.key;
    const vals = [...new Set(lp.shots.map((s) => shownValue(s, k) || (k === 'decor' ? '–' : '')))];
    const isPinned = lp.shots.some((s) => s.pinned.includes(k));
    const row = el('div', 'lyp-row');
    row.dataset.cat = k;
    const v = el('span', `v${isPinned ? ' pinned' : ''}`, vals.join(' / ') || '–');
    v.title = vals.join(' / ');
    const pick = el('button', 'btn tbtn', '▾');
    pick.title = tx('lyric.pickTip', { cat: catLabel(k) });
    pick.onclick = () =>
      picker(pick, k, vals.length === 1 ? vals[0] : '', (id, add) => {
        if (id === null) return void commitPins(h, c, lp.line, (e, ps) => setPins(e, ps, [lp.line], { [k]: null }), tx('lyric.hUnpin', { cat: catLabel(k), row: lp.n, clip: c.id }));
        let value: PinValue = id;
        if (k === 'decor') value = id === '' ? [] : add ? [...new Set([...(lp.shots[0]?.decor ?? []), id])].slice(-3) : [id];
        void commitPins(h, c, lp.line, (e, ps) => setPins(e, ps, [lp.line], { [k]: value }), tx('lyric.hPin', { cat: catLabel(k), id: id || '[]', row: lp.n, clip: c.id }));
      });
    const clear = el('button', 'btn tbtn', '✕');
    clear.title = tx('lyric.unpinTip');
    clear.disabled = !isPinned;
    clear.onclick = () => void commitPins(h, c, lp.line, (e, ps) => setPins(e, ps, [lp.line], { [k]: null }), tx('lyric.hUnpin', { cat: catLabel(k), row: lp.n, clip: c.id }));
    row.append(el('span', '', catLabel(k)), v, pick, clear);
    box.append(row);
  }
  const acts = el('div', 'lyp-acts');
  const all = el('button', 'btn', tx('lyric.pinAll'));
  all.title = tx('lyric.pinAllTip');
  all.onclick = () => void commitPins(h, c, lp.line, (e, ps) => pinCurrent(e, ps, [lp.line]), tx('lyric.hPinAll', { row: lp.n, clip: c.id }));
  const none = el('button', 'btn', tx('lyric.unpinLine'));
  none.disabled = lp.entry === null;
  none.onclick = () => void commitPins(h, c, lp.line, (e, ps) => unpin(e, ps, [lp.line]), tx('lyric.hUnpinLine', { row: lp.n, clip: c.id }));
  acts.append(all, none);
  box.append(acts);
  sec.append(box);
  return sec;
}
