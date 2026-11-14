// Editor parts for lyric motion clips (src/plugins/clip-types/lyric-motion.ts): the inspector section
// (lyrics text, style picker with thumbnails, seed, mode, language, offset, the main amounts), the line
// markers drawn inside the clip on the timeline, and dragging a marker to change that line's time.
// Every change is a file edit through the editor's commit() (minimal diff, undo/redo, external edits).
// The thumbnails are drawn in the page by the same engine module the clip uses (its preview() export).
import { checkLyrics, setLineTime } from '../core/lyrics.ts';
import type { RClip, RProject } from '../core/types.ts';
import { t as tx, type MessageKey } from '../i18n/index.ts';
import { partsSection } from './lyric-parts-ui.ts';

type Path = Array<string | number>;
type Op = Record<string, unknown> & { op: string; path: Path };

export interface LyricHost {
  project(): RProject | null;
  /** project time of the playhead (s) */
  playT(): number;
  seek(frame: number): void;
  toast(msg: string, err?: boolean): void;
  commit(ops: Op[], label: string): Promise<void>;
  /** redraw the timeline */
  redraw(): void;
  /** build the inspector again (the selected line of "Parts per line" changed) */
  rerender?(): void;
}

interface LineInfo {
  row: number;
  text: string;
  /** clip time (s) the line is shown from / until (the engine's timing) */
  start: number;
  end: number;
  /** the time stamp written in the lyrics (lyric time, s), or null when the engine estimated it */
  stamp: number | null;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const fmt = (t: number) => {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
};

export const isLyric = (c: RClip | null | undefined): boolean => !!c && c.type === 'lyricMotion';
const linesOf = (c: RClip): LineInfo[] => (c.props.lyricInfo?.lines ?? []) as LineInfo[];
const offsetOf = (c: RClip): number => c.props.offset ?? 0;

let styled = false;
function css(): void {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
  .lyr-look { width: 100%; min-width: 0; justify-content: space-between; border-color: var(--line2); background: var(--s2); color: var(--text); height: 26px; }
  .lyr-look span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .lyr-pop { position: fixed; z-index: 30; width: 560px; max-height: 70vh; overflow: auto; padding: 8px; border-radius: 10px; background: var(--s1); border: 1px solid var(--line2); box-shadow: 0 12px 40px rgba(0,0,0,.5); display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .lyr-card { display: flex; flex-direction: column; gap: 3px; padding: 4px; border-radius: 8px; border: 1px solid transparent; cursor: pointer; background: transparent; color: var(--text2); text-align: left; font: inherit; }
  .lyr-card:hover { background: var(--s3); color: var(--text); }
  .lyr-card.on { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }
  .lyr-card .th { width: 100%; aspect-ratio: var(--ar, 16 / 9); border-radius: 5px; background: #20232b linear-gradient(135deg, #1d2440, #3a2348); background-size: cover; background-position: center; }
  .lyr-card .th.wait { background-image: none; animation: lyrpulse 1.2s ease-in-out infinite; }
  @keyframes lyrpulse { 50% { opacity: .55; } }
  .lyr-card b { font-weight: 600; color: var(--text); font-size: 11.5px; } .lyr-card span { font-size: 10.5px; color: var(--text3); }
  .lyr-text { width: 100%; min-height: 120px; resize: vertical; font: 12px/1.45 var(--mono); background: var(--bg); color: var(--text); border: 1px solid var(--line2); border-radius: 6px; padding: 6px; box-sizing: border-box; }
  .lyr-lines { display: flex; flex-direction: column; gap: 1px; max-height: 180px; overflow: auto; margin-top: 4px; }
  .lyr-line { display: grid; grid-template-columns: 52px 1fr; gap: 6px; padding: 2px 4px; border-radius: 4px; cursor: pointer; color: var(--text2); }
  .lyr-line:hover { background: var(--s3); color: var(--text); } .lyr-line .num { color: var(--text3); }
  .lyr-line.now { background: var(--accent-soft); color: var(--text); }
  .lyr-issue { color: var(--warn); font: 11px var(--mono); }
  .lyr-opts { display: flex; flex-wrap: wrap; gap: 2px 10px; } .lyr-opts label { white-space: nowrap; }`;
  document.head.append(s);
}

// ------------------------------------------------------------------ style thumbnails
const thumbs = new Map<string, string>();
let previewMod: Promise<any> | null = null;
let previewUrl = '';
let queue: Promise<void> = Promise.resolve();

function moduleFor(p: RProject, c: RClip): Promise<any> | null {
  const a = c.asset ? p.assets[c.asset] : undefined;
  if (!a) return null;
  if (previewUrl !== a.url) {
    previewUrl = a.url;
    previewMod = import(/* @vite-ignore */ `${a.url}&i=lyric-style-preview`);
  }
  return previewMod;
}

/** A representative lyric time for the thumbnails: the line under the playhead, else the middle of the first line. */
function thumbTime(h: LyricHost, c: RClip): number {
  const lines = linesOf(c);
  const local = h.playT() - c.start;
  const cur = lines.find((l) => local >= l.start && local < l.end) ?? lines[0];
  const t = cur ? (local >= cur.start && local < cur.end ? local : cur.start + Math.min(1.2, (cur.end - cur.start) * 0.45)) : local;
  return t + offsetOf(c);
}

function stylePicker(h: LyricHost, c: RClip): HTMLElement {
  const p = h.project()!;
  const styles = p.lyricEngine?.styles ?? [];
  const cur = c.props.look ?? 'noir';
  const curInfo = styles.find((s) => s.key === cur);
  const btn = el('button', 'btn lyr-look');
  btn.append(el('span', '', `${cur}${curInfo ? ` · ${curInfo.name}` : ''}`), el('span', 'num', '▾'));
  btn.title = tx('lyric.styleTip');
  btn.onclick = () => {
    const pop = el('div', 'lyr-pop');
    const b = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(b.left, innerWidth - 576))}px`;
    pop.style.top = `${Math.max(8, Math.min(b.bottom + 4, innerHeight - 420))}px`;
    const [bw, bh] = c.size ?? [p.width, p.height];
    const portrait = bh > bw;
    pop.style.setProperty('--ar', `${bw} / ${bh}`);
    if (portrait) pop.style.gridTemplateColumns = 'repeat(5, 1fr)';
    const t = thumbTime(h, c);
    // a text layer is shown over a mid-grey checkerboard (dark and light text both read); a full picture covers it
    const bg = (u: string) => `url(${u}) center / cover no-repeat, repeating-conic-gradient(#5a5f69 0 25%, #737883 0 50%) 0 0 / 14px 14px`;
    const key = (s: string) => `${c.asset}|${JSON.stringify(c.props.params?.project ?? {})}|${c.props.params?.lyrics ?? ''}|${c.props.mode}|${t.toFixed(2)}|${s}|${portrait}`;
    const cards = new Map<string, HTMLElement>();
    const want: string[] = [];
    for (const s of styles) {
      const card = el('button', `lyr-card${s.key === cur ? ' on' : ''}`);
      const th = el('div', 'th');
      const have = thumbs.get(key(s.key));
      if (have) th.style.background = bg(have);
      else {
        th.classList.add('wait');
        want.push(s.key);
      }
      card.append(th, el('b', '', s.key), el('span', '', s.name));
      card.title = s.desc;
      card.onclick = () => {
        close();
        if (s.key !== cur) void h.commit([{ op: 'set', path: [...c.jsonPath, 'look'], value: s.key }], tx('lyric.hStyle', { id: c.id, look: s.key }));
      };
      cards.set(s.key, th);
      pop.append(card);
    }
    const close = () => {
      pop.remove();
      removeEventListener('pointerdown', outside, true);
      removeEventListener('keydown', esc, true);
    };
    const outside = (e: Event) => {
      if (!pop.contains(e.target as Node) && e.target !== btn) close();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    addEventListener('pointerdown', outside, true);
    addEventListener('keydown', esc, true);
    document.body.append(pop);
    // thumbnails: drawn one after the other by the clip's engine module (own instance), current style first
    const mod = moduleFor(p, c);
    if (!mod || !want.length || !c.props.params) return;
    want.sort((a, b2) => (a === cur ? -1 : b2 === cur ? 1 : 0));
    const tw = portrait ? 108 : 192;
    const th = Math.round((tw * bh) / bw);
    queue = queue.then(async () => {
      if (!pop.isConnected) return;
      const m = await mod;
      await m.preview({
        params: c.props.params,
        styles: want,
        t,
        width: tw * 2,
        height: th * 2,
        onThumb: (s: string, url: string) => {
          thumbs.set(key(s), url);
          const e = cards.get(s);
          if (e) {
            e.classList.remove('wait');
            e.style.background = bg(url);
          }
        },
      });
    }).catch((e) => h.toast(tx('lyric.thumbsFailed', { msg: (e as Error).message }), true));
  };
  return btn;
}

// ------------------------------------------------------------------ inspector section
export function lyricSection(h: LyricHost, c: RClip, field: (lbl: string, input: HTMLElement, unit?: string) => HTMLElement): HTMLElement {
  css();
  const p = h.project()!;
  const base = c.jsonPath;
  const sec = el('section');
  const eng = p.lyricEngine;
  sec.append(el('div', 'label', tx('lyric.section')));
  sec.append(el('div', 'note', eng ? tx('lyric.engineNote', { version: eng.version }) : tx('lyric.noEngine')));
  const set = (k: string, v: unknown, label: MessageKey) => void h.commit([v === undefined ? { op: 'delete', path: [...base, k] } : { op: 'set', path: [...base, k], value: v }], tx('h.propOf', { prop: tx(label), id: c.id }));
  // style
  if (eng) sec.append(field(tx('lyric.style'), stylePicker(h, c)));
  // seed (+ a new one)
  const seedWrap = el('span', 'pair');
  const seed = el('input') as HTMLInputElement;
  seed.type = 'number';
  seed.step = '1';
  seed.value = String(c.props.seed ?? 1);
  seed.onchange = () => set('seed', Math.max(0, Math.round(+seed.value || 0)), 'lyric.seed');
  const roll = el('button', 'btn tbtn', '↻');
  roll.title = tx('lyric.seedTip');
  roll.onclick = () => set('seed', ((c.props.seed ?? 1) * 1103515245 + 12345) % 100000, 'lyric.seed');
  seedWrap.append(seed, roll);
  sec.append(field(tx('lyric.seed'), seedWrap));
  // mode, language
  const sel = (k: string, label: MessageKey, opts: Array<[string, string]>, cur: string) => {
    const s = el('select') as HTMLSelectElement;
    for (const [v, lbl] of opts) {
      const o = el('option', '', lbl) as HTMLOptionElement;
      o.value = v;
      o.selected = v === cur;
      s.append(o);
    }
    s.onchange = () => set(k, s.value, label);
    return s;
  };
  sec.append(field(tx('lyric.mode'), sel('mode', 'lyric.mode', [['layer', tx('lyric.modeLayer')], ['full', tx('lyric.modeFull')]], c.props.mode ?? 'layer')));
  sec.append(field(tx('lyric.language'), sel('lang', 'lyric.language', [['auto', tx('lyric.langAuto')], ['ja', '日本語'], ['zh-Hans', '简体中文'], ['zh-Hant', '繁體中文'], ['ko', '한국어'], ['en', 'English']], c.props.lang ?? 'auto')));
  const off = el('input') as HTMLInputElement;
  off.type = 'number';
  off.step = '0.05';
  off.value = String(c.props.offset ?? 0);
  off.title = tx('lyric.offsetTip');
  off.onchange = () => set('offset', +off.value ? r2(+off.value) : undefined, 'lyric.offset');
  sec.append(field(tx('lyric.offset'), off, 's'));
  const chk = (k: string, lbl: MessageKey, tip: MessageKey) => {
    const w = el('label', 'num');
    const i = el('input') as HTMLInputElement;
    i.type = 'checkbox';
    i.checked = !!c.props[k];
    i.onchange = () => set(k, i.checked || undefined, lbl);
    w.title = tx(tip);
    w.append(i, document.createTextNode(` ${tx(lbl)}`));
    return w;
  };
  const toggles = el('span', 'lyr-opts');
  toggles.append(chk('typeset', 'lyric.typeset', 'lyric.typesetTip'), chk('unify', 'lyric.unify', 'lyric.unifyTip'));
  sec.append(field(tx('lyric.options'), toggles));
  // amounts (0..1)
  const fx = (c.props.fx ?? {}) as Record<string, number>;
  const DEF: Record<string, number> = { motion: 0.7, glitch: 0.55, chroma: 0.7, decor: 0.5, density: 0.55, texture: 0.6 };
  // i18n-keys: lyric.fx.motion, lyric.fx.glitch, lyric.fx.chroma, lyric.fx.decor, lyric.fx.density, lyric.fx.texture
  const fxLabel = (k: string) => tx(`lyric.fx.${k}` as MessageKey);
  for (const [k, def] of Object.entries(DEF)) {
    const r = el('input') as HTMLInputElement;
    r.type = 'range';
    r.className = 'slider';
    r.min = '0';
    r.max = '1';
    r.step = '0.05';
    r.value = String(fx[k] ?? def);
    const v = el('span', 'num', (fx[k] ?? def).toFixed(2));
    r.oninput = () => (v.textContent = (+r.value).toFixed(2));
    r.onchange = () => void h.commit([{ op: 'set', path: [...base, 'fx', k], value: r2(+r.value) }], tx('h.propOf', { prop: fxLabel(k), id: c.id }));
    const w = el('span', 'pair');
    w.append(r, v);
    sec.append(field(fxLabel(k), w));
  }
  // lyrics: inline text (edited here) or a file (edited elsewhere; the clip reloads when it is saved)
  const lsec = el('section');
  lsec.append(el('div', 'label', tx('lyric.lyrics')));
  if (typeof c.props.lyrics === 'string') {
    const ta = el('textarea', 'lyr-text') as HTMLTextAreaElement;
    ta.value = c.props.lyrics;
    ta.spellcheck = false;
    const issues = el('div', 'lyr-issue');
    const check = () => {
      const r = checkLyrics(ta.value);
      issues.textContent = r.issues.map((i) => (i.row ? tx('lyric.issueLine', { row: i.row, msg: i.message }) : i.message)).join('\n');
      issues.style.whiteSpace = 'pre-wrap';
    };
    ta.oninput = check;
    ta.onchange = () => void h.commit([{ op: 'set', path: [...base, 'lyrics'], value: ta.value }], tx('h.propOf', { prop: tx('lyric.lyrics'), id: c.id }));
    ta.onkeydown = (e) => e.stopPropagation();
    check();
    lsec.append(ta, issues, el('div', 'note', tx('lyric.syntax')));
  } else if (c.props.lyricsFile) {
    lsec.append(el('div', 'note', tx('lyric.fromFile', { file: String(c.props.lyricsFile) })));
  }
  // the lines, with their times; click = go there
  const lines = linesOf(c);
  if (lines.length) {
    const list = el('div', 'lyr-lines');
    const local = h.playT() - c.start;
    for (const l of lines) {
      const row = el('div', `lyr-line${local >= l.start && local < l.end ? ' now' : ''}`);
      row.append(el('span', 'num', `${l.stamp === null ? '~' : ''}${fmt(l.start)}`), el('span', '', l.text || tx('lyric.interlude')));
      row.title = tx(l.stamp === null ? 'lyric.lineTipEst' : 'lyric.lineTip', { row: l.row, from: fmt(l.start), to: fmt(l.end) });
      row.onclick = () => h.seek(Math.round((c.start + Math.max(0, l.start) + 0.04) * p.fps));
      list.append(row);
    }
    lsec.append(list);
  }
  const wrap = el('div');
  wrap.append(sec, lsec);
  // the parts of each line, pinned or not (src/web/lyric-parts-ui.ts)
  if (eng) wrap.append(partsSection(h, c, () => h.rerender?.()));
  return wrap;
}

// ------------------------------------------------------------------ timeline: line markers
/** a line being dragged: clip id → { index in the line list, its new clip time } */
const draft = new Map<string, { i: number; t: number }>();

/** Line markers inside a lyric clip's bar on the timeline. */
export function drawLyricMarks(g: CanvasRenderingContext2D, c: RClip, x0: number, x1: number, top: number, lh: number, xOf: (t: number) => number): void {
  const lines = linesOf(c);
  if (!lines.length || lh < 12) return;
  const d = draft.get(c.id);
  g.save();
  g.beginPath();
  g.rect(x0, top, x1 - x0, lh);
  g.clip();
  // cuts: faint ticks along the top edge
  g.strokeStyle = 'rgba(255,255,255,.18)';
  for (const [s] of (c.props.lyricInfo?.cuts ?? []) as Array<[number, number]>) {
    const x = Math.round(xOf(c.start + s)) + 0.5;
    g.beginPath();
    g.moveTo(x, top + 1);
    g.lineTo(x, top + 5);
    g.stroke();
  }
  const y0 = top + Math.max(14, lh * 0.45);
  g.font = '10px "Segoe UI", system-ui, sans-serif';
  lines.forEach((l, i) => {
    const s = d?.i === i ? d.t : l.stamp !== null ? l.stamp - offsetOf(c) : l.start;
    const e = i + 1 < lines.length ? (lines[i + 1].stamp !== null ? lines[i + 1].stamp! - offsetOf(c) : lines[i + 1].start) : l.end;
    const xa = xOf(c.start + s);
    const xb = Math.max(xa + 2, xOf(c.start + Math.max(s + 0.05, d?.i === i + 1 ? d.t : e)));
    // the line's span, then its start marker (a filled flag when it has a time stamp, hollow when estimated)
    g.fillStyle = i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.12)';
    g.fillRect(xa, y0, xb - xa, top + lh - 2 - y0);
    g.strokeStyle = d?.i === i ? '#ffd166' : l.stamp !== null ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.45)';
    g.lineWidth = d?.i === i ? 2 : 1;
    g.beginPath();
    g.moveTo(Math.round(xa) + 0.5, y0 - 3);
    g.lineTo(Math.round(xa) + 0.5, top + lh - 2);
    g.stroke();
    if (l.stamp !== null) {
      g.fillStyle = g.strokeStyle;
      g.beginPath();
      g.moveTo(xa, y0 - 3);
      g.lineTo(xa + 5, y0);
      g.lineTo(xa, y0 + 3);
      g.fill();
    }
    if (xb - xa > 26 && lh >= 26) {
      g.fillStyle = 'rgba(241,243,246,.8)';
      g.fillText(l.text || '♪', xa + 7, top + lh - 5, xb - xa - 10);
    }
  });
  g.restore();
}

/** The line marker under x (timeline px) in a lyric clip, if any. */
export function lyricMarkAt(c: RClip, x: number, xOf: (t: number) => number): number {
  const lines = linesOf(c);
  let best = -1;
  let bd = 5;
  lines.forEach((l, i) => {
    const s = l.stamp !== null ? l.stamp - offsetOf(c) : l.start;
    const d = Math.abs(xOf(c.start + s) - x);
    if (d <= bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

export function lyricMarkTip(c: RClip, i: number): string {
  const l = linesOf(c)[i];
  if (!l) return '';
  return typeof c.props.lyrics === 'string' ? tx('lyric.markTip', { row: l.row, text: l.text }) : tx('lyric.markTipFile', { row: l.row, file: String(c.props.lyricsFile), text: l.text });
}

/**
 * Start dragging line marker `i` of a lyric clip. The new time is written into the line's time stamp
 * (only for lyrics written in the project file); lines keep their order.
 */
export function startLyricDrag(h: LyricHost, c: RClip, i: number, x0: number, tOf: (x: number) => number, fps: number, tip: (x: number, y: number, s: string) => void) {
  const lines = linesOf(c);
  const l = lines[i];
  const inline = typeof c.props.lyrics === 'string';
  const off = offsetOf(c);
  const startT = l.stamp !== null ? l.stamp - off : l.start;
  const prevT = i > 0 ? (lines[i - 1].stamp !== null ? lines[i - 1].stamp! - off : lines[i - 1].start) : -Infinity;
  const nextT = i + 1 < lines.length ? (lines[i + 1].stamp !== null ? lines[i + 1].stamp! - off : lines[i + 1].start) : Infinity;
  let t = startT;
  let moved = false;
  return {
    move(x: number, _y: number, e: PointerEvent) {
      if (!inline) return tip(e.clientX, e.clientY, tx('lyric.dragFile', { file: String(c.props.lyricsFile) }));
      if (!moved && Math.abs(x - x0) < 3) return;
      moved = true;
      const raw = startT + (tOf(x) - tOf(x0));
      // whole frames, between the neighbouring lines, not before the lyric time 0
      t = Math.round(Math.max(prevT + 0.05, -off, Math.min(nextT - 0.05, raw)) * fps) / fps;
      draft.set(c.id, { i, t });
      h.redraw();
      tip(e.clientX, e.clientY, tx('lyric.dragTip', { row: l.row, stamp: fmt(t + off), clip: fmt(t), film: r2(c.start + t) }));
    },
    async end() {
      draft.delete(c.id);
      if (!inline || !moved || Math.abs(t - startT) < 1e-6) return h.redraw();
      // the k-th time stamp of the row (a row with several stamps is sung several times)
      const rowText = String(c.props.lyrics).replace(/\r/g, '').split('\n')[l.row - 1] ?? '';
      const stamps = [...rowText.trim().matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)].map((m) => +m[1] * 60 + parseFloat(m[2].replace(':', '.')));
      const k = l.stamp === null ? 0 : Math.max(0, stamps.findIndex((s) => Math.abs(s - l.stamp!) < 1e-6));
      const text = setLineTime(String(c.props.lyrics), l.row, t + off, k);
      await h.commit([{ op: 'set', path: [...c.jsonPath, 'lyrics'], value: text }], tx('lyric.hLineTime', { row: l.row, id: c.id }));
    },
  };
}
