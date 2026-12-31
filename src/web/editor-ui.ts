// The editing half of the preview page: zoomable timeline (move / trim / select clips with snapping),
// audio clips with waveforms, volume envelopes, fade and crossfade handles, track channel strips,
// the inspector (properties of any clip, mixing of tracks, the master output), add / delete clips
// and tracks, media from disk. Every change is sent to the server as an edit of the project file
// (src/server/editor.ts); what you hear is the server's mix of the same project (plus the edit being
// dragged and monitor-only solo/mute) — exactly what `render` writes.
import { evalAnim, isKeyframed } from '../core/anim.ts';
import { eqResponseDb, type EqBand } from '../core/dsp.ts';
import type { LayoutItem } from '../core/layout-check.ts';
import type { AnimV, Key, RClip, RProject, RTrack } from '../core/types.ts';
import { attachCanvasEditing, setAnimOp } from './editor-canvas.ts';
import { reg } from '../core/hub.ts';
import { t as tx, typeText } from '../i18n/index.ts';
import { addAdjustment, addComponent, applyEffect, applyTextAnim, applyTransition, createLibrary, DRAG_TYPE, effectsSection, htmlVarsSection, leftNeighbour, transitionSection, type FxHost } from './fx-ui.ts';
import { drawLyricMarks, isLyric, lyricMarkAt, lyricMarkTip, lyricSection, startLyricDrag, type LyricHost } from './lyric-ui.ts';
import { attachNotesUI } from './notes-ui.ts';
import { downloadMp4Blob, exportProjectWebCodecs, HTML_CLIP_EXPORT_NOTICE, projectHasHtmlClips } from './webcodecs-export.ts';

type Path = Array<string | number>;
type Op = Record<string, unknown> & { op: string; path: Path };

export interface EditorHost {
  project(): RProject | null;
  frame(): number;
  seek(frame: number): void;
  isPlaying(): boolean;
  toast(msg: string, err?: boolean): void;
  audioContext(): AudioContext;
  /** the monitoring mix changed: play this from now on */
  setMix(buf: AudioBuffer | null): void;
  /** an edit was written: show this project (no full reload) */
  applyProject(p: RProject, rev?: number): Promise<void>;
  reloadProject(): Promise<void>;
  /** boxes of the visible clips at a frame (for editing on the picture) */
  layout(frame: number): LayoutItem[];
  /** render an exact full-resolution frame onto the canvas (used by WebCodecs MP4 export) */
  renderExactFrame?(frameIndex: number): Promise<HTMLCanvasElement>;
  /** current decoded project audio mix buffer, if available */
  audioBuffer?(): AudioBuffer | null;
  canvas: HTMLCanvasElement;
}

interface MixInfo {
  wav?: string;
  silent?: boolean;
  meterRate: number;
  tracks: Record<string, { peak: number[]; rms: number[] }>;
  master: { peak: number[]; rms: number[]; shortTerm: number[]; momentary: number[]; limiterDb: number[] };
  integrated: number | null;
  truePeakDb: number | null;
  trackInfo: Record<string, { compressorMaxDb: number; duckMaxDb: number }>;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const dbOf = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity);
const fmtDb = (g: number) => (g <= 0 || !Number.isFinite(dbOf(g)) || dbOf(g) < -90 ? '−∞' : `${dbOf(g) >= 0 ? '+' : ''}${dbOf(g).toFixed(1)}`);
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const EASES = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'easeInOutSine', 'hold'];
const HEAD = 224;

/** This page's id: sent with every write, echoed in the server's 'edited' event (own writes are not reloaded). */
/** the media fit values and their labels */
// clip and track type names: typeText() (src/i18n/index.ts) — i18n-prefix: type.
const EQ_KEYS = { highpass: 'eq.highpass', lowpass: 'eq.lowpass', lowshelf: 'eq.lowshelf', highshelf: 'eq.highshelf', peak: 'eq.peak' } as const;
const FIT_KEYS = { cover: 'fit.cover', contain: 'fit.contain', fill: 'fit.fill', none: 'fit.none' } as const;

export const CLIENT_ID = Math.random().toString(36).slice(2, 12);

/**
 * Gain ↔ vertical position: +6 … −24 dB use 85 % of the height (linear in dB, 0 dB at 17 %),
 * −24 … −60 dB the next 12 %, silence at the bottom.
 */
export function gainToFrac(g: number): number {
  const d = dbOf(g);
  if (!Number.isFinite(d) || d <= -60) return 1;
  if (d >= -24) return ((6 - Math.min(d, 6)) / 30) * 0.85;
  return 0.85 + ((-24 - d) / 36) * 0.12;
}
export function fracToGain(f: number): number {
  if (f >= 0.985) return 0;
  const d = f <= 0.85 ? 6 - (f / 0.85) * 30 : -24 - ((Math.min(f, 0.97) - 0.85) / 0.12) * 36;
  return Math.pow(10, d / 20);
}

interface Row {
  track: RTrack;
  row: HTMLElement;
  lane: HTMLElement;
  cv: HTMLCanvasElement;
  meter?: HTMLElement;
  fader?: HTMLInputElement;
  db?: HTMLElement;
  pan?: HTMLInputElement;
  sig: string;
}
interface EnvTarget {
  path: Path;
  key: string;
  clip?: RClip;
  t0: number;
  dur: number;
  top: number;
  h: number;
  value: AnimV<number>;
  label: string;
}

export function createEditorUI(host: EditorHost) {
  // ------------------------------------------------------------------ state
  let p: RProject | null = null;
  let pps = 0;
  let fitPps = 50;
  let scrollX = 0;
  const sel = new Set<string>(); // selected clip ids
  let selTrack: number | null = null;
  let selMaster = false;
  let selPoint: { key: string; index: number } | null = null;
  /** the selected transition: the id of the clip it leads into */
  let selSeam: string | null = null;
  const solo = new Set<string>();
  const monMute = new Set<string>();
  const showAuto = new Set<string>();
  const heights = new Map<string, number>(loadHeights());
  let mix: MixInfo | null = null;
  let mixSeq = 0;
  const peaks = new Map<string, { rate: number; min: number[]; max: number[] } | 'loading'>();
  const draftView = new Map<string, Record<string, any>>();
  let draftOps: Op[] = [];
  let busy = 0;
  let commitChain: Promise<void> = Promise.resolve();
  let pendingProject: { np: RProject; rev?: number } | null = null;
  const rows: Row[] = [];
  const rowsBox = $('rows');
  const ruler = $<HTMLCanvasElement>('rulercv');
  const hscroll = $('hscroll');
  const playhead = $('playhead');
  const insp = $('insp');
  const tip = el('div', 'dragtip');
  const snapLine = el('div', 'snapline');
  const marquee = el('div', 'marquee');
  $('tl').append(tip, snapLine, marquee);

  function loadHeights(): Array<[string, number]> {
    try {
      return JSON.parse(localStorage.getItem('ave.trackHeights') ?? '[]');
    } catch {
      return [];
    }
  }
  function saveHeights() {
    try {
      localStorage.setItem('ave.trackHeights', JSON.stringify([...heights]));
    } catch {
      /* private mode */
    }
  }

  // ------------------------------------------------------------------ server
  async function post(url: string, body: unknown, signal?: AbortSignal): Promise<any> {
    // the client id lets the page recognize the server's 'edited' event for its own write
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ave-client': CLIENT_ID }, body: JSON.stringify(body), signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { status: r.status, issues: j.issues });
    return j;
  }
  function setBusy(d: number) {
    busy += d;
    $('busychip').classList.toggle('show', busy > 0);
  }
  /** An edit that looks something up before it commits: the page shows "Saving…" from the start. */
  async function saving<T>(fn: () => Promise<T>): Promise<T> {
    setBusy(1);
    try {
      return await fn();
    } finally {
      setBusy(-1);
    }
  }

  /** Commit edit ops to the file (one after another: a drag that ends while a save runs waits for it). */
  function commit(ops: Op[], label: string): Promise<void> {
    draftOps = [];
    const run = async () => {
      setBusy(1);
      try {
        const j = await post('/api/edit', { ops, label });
        setHistory(j.history);
        for (const n of j.notes ?? []) host.toast(n);
        if (j.project) await adopt(j.project, j.rev);
        else draftView.clear(), redrawAll();
      } catch (e: any) {
        draftView.clear();
        host.toast(e.status === 409 ? tx('ed.reloadedAfter', { msg: e.message }) : tx('ed.notSaved', { msg: e.message }), true);
        if (e.status === 409) await host.reloadProject();
        else redrawAll(), void refreshMix();
      } finally {
        setBusy(-1);
      }
    };
    commitChain = commitChain.then(run, run);
    return commitChain;
  }
  /** A new project from the server: shown at once, or after the drag in progress (keeps the drag reliable). */
  async function adopt(np: RProject, rev?: number) {
    if (drag) {
      pendingProject = { np, rev };
      return;
    }
    pendingProject = null; // this one is newer than anything held back during a drag
    await host.applyProject(np, rev);
  }

  async function sourceOf(path: Path): Promise<{ value: unknown; location: { path: Path; kind: string; note?: string } }> {
    return post('/api/source', { path });
  }

  function setHistory(h: { undo: string | null; redo: string | null } | undefined) {
    if (!h) return;
    const u = $<HTMLButtonElement>('bundo');
    const r = $<HTMLButtonElement>('bredo');
    u.disabled = !h.undo;
    r.disabled = !h.redo;
    u.title = h.undo ? tx('ed.undoWhat', { what: h.undo }) : tx('ed.nothingToUndo');
    r.title = h.redo ? tx('ed.redoWhat', { what: h.redo }) : tx('ed.nothingToRedo');
  }
  /** Undo / redo, queued behind edits still being saved (Ctrl+Z right after a drag undoes that drag). */
  function history(dir: 'undo' | 'redo'): Promise<void> {
    const run = async () => {
      setBusy(1);
      try {
        const j = await post(`/api/${dir}`, {});
        setHistory(j.history);
        host.toast(tx(dir === 'undo' ? 'ed.undone' : 'ed.redone', { what: j.label }));
        if (j.project) await adopt(j.project, j.rev);
      } catch (e: any) {
        host.toast(e.message, true);
        setHistory({ undo: null, redo: null });
        void fetch('/api/history')
          .then((r) => r.json())
          .then(setHistory)
          .catch(() => {});
      } finally {
        setBusy(-1);
      }
    };
    commitChain = commitChain.then(run, run);
    return commitChain;
  }

  let mixTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Ask the server for the mix of what the editor shows (debounced while dragging). A newer request
   * cancels the older one (its promise resolves; its HTTP request is aborted, so stale mixes never
   * hold the browser's few connections to the server while an edit waits to be sent).
   */
  let mixAbort: AbortController | null = null;
  let mixResolve: (() => void) | null = null;
  function refreshMix(delay = 0): Promise<void> {
    clearTimeout(mixTimer);
    mixResolve?.();
    return new Promise((resolve) => {
      mixResolve = resolve;
      mixTimer = setTimeout(async () => {
        mixResolve = null;
        const seq = ++mixSeq;
        mixAbort?.abort();
        const ac = (mixAbort = new AbortController());
        try {
          const j: MixInfo = await post('/api/mix', { draft: draftOps, monitor: { solo: [...solo], mute: [...monMute] } }, ac.signal);
          if (seq !== mixSeq) return resolve();
          mix = j;
          if (j.wav) {
            const buf = await (await fetch(j.wav, { signal: ac.signal })).arrayBuffer();
            const audio = await host.audioContext().decodeAudioData(buf);
            if (seq === mixSeq) host.setMix(audio);
          } else host.setMix(null);
          updateMeters();
          if (selTrack !== null || selMaster) renderInspector();
        } catch (e) {
          if ((e as Error).name !== 'AbortError') console.warn('mix failed', e);
        }
        resolve();
      }, delay);
    });
  }

  // ------------------------------------------------------------------ geometry
  const laneWidth = () => rows[0]?.lane.clientWidth ?? Math.max(100, rowsBox.clientWidth - HEAD);
  const xOf = (t: number) => (t - scrollX) * pps;
  const tOf = (x: number) => scrollX + x / pps;
  const snapFrame = (t: number) => (p ? Math.round(t * p.fps) / p.fps : t);

  function setZoom(next: number, anchorX = laneWidth() / 2) {
    if (!p) return;
    const t = tOf(anchorX);
    pps = Math.max(fitPps, Math.min(1200, next));
    scrollX = pps === fitPps ? 0 : Math.max(0, Math.min(p.duration - laneWidth() / pps, t - anchorX / pps));
    $<HTMLInputElement>('zoom').value = String(Math.round((Math.log(pps / fitPps) / Math.log(1200 / fitPps)) * 1000) || 0);
    syncScrollbar();
    redrawAll();
  }
  function syncScrollbar() {
    if (!p) return;
    (hscroll.firstElementChild as HTMLElement).style.width = `${Math.ceil(p.duration * pps)}px`;
    hscroll.scrollLeft = scrollX * pps;
  }
  hscroll.addEventListener('scroll', () => {
    scrollX = hscroll.scrollLeft / pps;
    redrawAll();
  });
  $<HTMLInputElement>('zoom').addEventListener('input', (e) => {
    const v = parseInt((e.target as HTMLInputElement).value, 10) / 1000;
    setZoom(fitPps * Math.pow(1200 / fitPps, v));
  });
  $('bfit').onclick = () => setZoom(fitPps);
  $('tl').addEventListener(
    'wheel',
    (e) => {
      if (!p) return;
      const r = rows[0]?.lane.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setZoom(pps * Math.pow(1.0018, -e.deltaY), r ? e.clientX - r.left : undefined);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const d = e.deltaX || e.deltaY;
        // wheel notches glide; trackpad pixels follow the fingers
        hscroll.scrollBy({ left: d * (e.deltaMode === 1 ? 40 : 1), behavior: e.deltaMode === 0 && Math.abs(d) < 60 ? 'auto' : 'smooth' });
      }
    },
    { passive: false },
  );

  // ------------------------------------------------------------------ project model helpers
  const trackOrder = (pr: RProject): RTrack[] => [...pr.tracks.filter((t) => t.type === 'visual').reverse(), ...pr.tracks.filter((t) => t.type === 'audio')];
  function allClipsDeep(): RClip[] {
    const out: RClip[] = [];
    const walk = (cs: RClip[]) => {
      for (const c of cs) {
        out.push(c);
        if (c.children) walk(c.children);
      }
    };
    for (const t of p?.tracks ?? []) walk(t.clips);
    return out;
  }
  const clipById = (id: string) => allClipsDeep().find((c) => c.id === id);
  /** audio clips shown in a row: an audio track's clips, or the audio clips inside a visual track's groups */
  function audioIn(t: RTrack): RClip[] {
    if (t.type === 'audio') return t.clips;
    const out: RClip[] = [];
    const walk = (cs: RClip[]) => {
      for (const c of cs) {
        if (c.type === 'audio') out.push(c);
        if (c.children) walk(c.children);
      }
    };
    for (const c of t.clips) if (c.children) walk(c.children);
    return out;
  }
  const hasAudio = (t: RTrack) => audioIn(t).length > 0 || t.clips.some((c) => c.type === 'video' && p!.assets[c.asset!]?.hasAudio);
  const audible = (c: RClip) => c.type === 'audio' || (c.type === 'video' && !!p!.assets[c.asset!]?.hasAudio);

  // ------------------------------------------------------------------ build
  function rebuild() {
    p = host.project();
    if (!p) {
      rowsBox.innerHTML = '';
      rows.length = 0;
      return;
    }
    const w = Math.max(100, rowsBox.clientWidth - HEAD);
    fitPps = w / Math.max(0.5, p.duration);
    if (pps < fitPps) pps = fitPps;
    for (const id of [...sel]) if (!clipById(id)) sel.delete(id);
    if (selTrack !== null && !p.tracks[selTrack]) selTrack = null;
    // the same tracks: keep the rows (and any pointer capture of a drag); otherwise rebuild them
    const order = trackOrder(p);
    const sigOf = (t: RTrack) => `${t.id}|${t.type}|${hasAudio(t)}|${showAuto.has(t.id)}|${t.muted}|${JSON.stringify(t.type === 'audio' || hasAudio(t) ? [t.volume, t.mix?.pan, !!(t.mix?.eq?.length || t.mix?.compressor || t.mix?.duck)] : 0)}`;
    const same = rows.length === order.length && order.every((t, i) => rows[i].sig === sigOf(t));
    if (same) order.forEach((t, i) => (rows[i].track = t));
    else {
      rowsBox.innerHTML = '';
      rows.length = 0;
      for (const t of order) buildRow(t, sigOf(t));
    }
    syncScrollbar();
    redrawAll();
    renderInspector();
    canvasEdit.refresh();
    void loadPeaks();
  }

  function buildRow(t: RTrack, sig: string) {
    const audioRow = t.type === 'audio';
    const row = el('div', `row ${audioRow ? 'audio' : 'visual'}`);
    const defH = audioRow ? 96 : audioIn(t).length ? 72 : Math.min(84, 22 + 16 * Math.max(1, ...subLanes(t).values()));
    row.style.height = `${(heights.get(t.id) ?? defH) + (showAuto.has(t.id) ? 40 : 0)}px`;
    const head = el('div', 'head');
    const name = el('div', 'tname');
    name.append(el('i', '', audioRow ? '♪' : '▭'), el('span', '', t.id));
    name.title = tx('ed.trackTip', { index: t.index, id: t.id, type: typeText(t.type) });
    const btns = el('div', 'tbtns');
    const entry: Row = { track: t, row, lane: el('div', 'lane'), cv: el('canvas'), sig };
    if (hasAudio(t)) {
      const m = el('button', `btn tbtn mute${t.muted ? ' on' : ''}`, 'M');
      m.title = t.muted ? tx('ed.mutedTip') : tx('ed.muteTip');
      m.onclick = (e) => {
        e.stopPropagation();
        const tr = entry.track;
        void commit([tr.muted ? { op: 'delete', path: ['tracks', tr.index, 'muted'] } : { op: 'set', path: ['tracks', tr.index, 'muted'], value: true }], tx(tr.muted ? 'h.unmute' : 'h.mute', { id: tr.id }));
      };
      const s = el('button', `btn tbtn solo${solo.has(t.id) ? ' on' : ''}`, 'S');
      s.title = tx('ed.soloTip');
      s.onclick = (e) => {
        e.stopPropagation();
        solo.has(t.id) ? solo.delete(t.id) : solo.add(t.id);
        s.classList.toggle('on', solo.has(t.id));
        monitorChanged();
      };
      const mm = el('button', `btn tbtn mon${monMute.has(t.id) ? ' on' : ''}`, '◌');
      mm.title = tx('ed.monMuteTip');
      mm.onclick = (e) => {
        e.stopPropagation();
        monMute.has(t.id) ? monMute.delete(t.id) : monMute.add(t.id);
        mm.classList.toggle('on', monMute.has(t.id));
        monitorChanged();
      };
      const fx = el('button', `btn tbtn fx${t.mix?.eq?.length || t.mix?.compressor || t.mix?.duck ? ' on' : ''}`, 'fx');
      fx.title = tx('ed.trackFxTip');
      fx.onclick = (e) => {
        e.stopPropagation();
        selectTrack(entry.track.index);
      };
      const au = el('button', `btn tbtn${showAuto.has(t.id) ? ' on' : ''}`, '∿');
      au.title = tx('ed.autoTip');
      au.onclick = (e) => {
        e.stopPropagation();
        showAuto.has(t.id) ? showAuto.delete(t.id) : showAuto.add(t.id);
        rows.length = 0;
        rebuild();
      };
      btns.append(m, s, mm, fx, au);
      const strip = el('div', 'strip');
      const fader = el('input', 'slider') as HTMLInputElement;
      fader.type = 'range';
      fader.min = '0';
      fader.max = '1000';
      const automated = isKeyframed(t.volume);
      fader.disabled = automated;
      fader.title = automated ? tx('ed.faderAutoTip') : tx('ed.faderTip');
      const v0 = automated ? 1 : (t.volume as number);
      fader.value = String(Math.round((1 - gainToFrac(v0)) * 1000));
      const db = el('span', 'db', automated ? 'auto' : fmtDb(v0));
      db.title = tx('ed.dbTip');
      const gainFromFader = () => r3(fracToGain(1 - parseInt(fader.value, 10) / 1000));
      fader.oninput = () => {
        const g = gainFromFader();
        db.textContent = fmtDb(g);
        draftOps = [{ op: 'set', path: ['tracks', entry.track.index, 'volume'], value: g }];
        void refreshMix(150);
      };
      fader.onchange = () => void commit([{ op: 'set', path: ['tracks', entry.track.index, 'volume'], value: gainFromFader() }], tx('h.volume', { id: entry.track.id }));
      fader.ondblclick = () => void commit([{ op: 'set', path: ['tracks', entry.track.index, 'volume'], value: 1 }], tx('h.resetVolume', { id: entry.track.id }));
      db.ondblclick = (e) => {
        e.stopPropagation();
        if (automated) return;
        inlineNumber(db, dbOf(entry.track.volume as number), 'dB', (v) => commit([{ op: 'set', path: ['tracks', entry.track.index, 'volume'], value: r3(Math.pow(10, v / 20)) }], tx('h.volume', { id: entry.track.id })));
      };
      const pan = el('input', 'slider pan') as HTMLInputElement;
      pan.type = 'range';
      pan.min = '-100';
      pan.max = '100';
      const panAuto = t.mix?.pan !== undefined && isKeyframed(t.mix.pan);
      pan.disabled = panAuto;
      pan.value = String(Math.round(((t.mix?.pan !== undefined && !panAuto ? (t.mix.pan as number) : 0) as number) * 100));
      pan.title = tx('ed.panTip', { v: pan.value });
      pan.onchange = () => void commit([{ op: 'set', path: ['tracks', entry.track.index, 'pan'], value: parseInt(pan.value, 10) / 100 }], tx('h.pan', { id: entry.track.id }));
      pan.ondblclick = () => void commit([{ op: 'delete', path: ['tracks', entry.track.index, 'pan'] }], tx('h.center', { id: entry.track.id }));
      const meter = el('div', 'meter');
      meter.append(el('i'));
      strip.append(fader, pan, meter);
      Object.assign(entry, { fader, db, pan, meter });
      name.append(db);
      head.append(name, btns, strip);
    } else head.append(name, btns);
    head.onclick = () => selectTrack(entry.track.index);
    head.oncontextmenu = (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        [entry.track.clips.length ? tx('ed.deleteTrackClips', { id: entry.track.id, n: entry.track.clips.length }) : tx('ed.deleteTrack', { id: entry.track.id }), () => void commit([{ op: 'remove', path: ['tracks'], index: entry.track.index }], tx('h.deleteTrack', { id: entry.track.id }))],
      ]);
    };
    // drag the bottom edge to change the height
    const grip = el('div', 'rowgrip');
    grip.title = tx('ed.gripTip');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const y0 = e.clientY;
      const h0 = row.getBoundingClientRect().height - (showAuto.has(t.id) ? 40 : 0);
      const move = (ev: PointerEvent) => {
        const h = Math.max(28, Math.min(400, h0 + ev.clientY - y0));
        heights.set(entry.track.id, h);
        row.style.height = `${h + (showAuto.has(t.id) ? 40 : 0)}px`;
        drawLane(entry);
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        saveHeights();
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up, { once: true });
    });
    entry.lane.append(entry.cv);
    row.append(head, entry.lane, grip);
    rowsBox.append(row);
    rows.push(entry);
    attachLane(entry);
  }

  /** Replace an element's text with a small number input; Enter commits, Esc cancels. */
  function inlineNumber(anchor: HTMLElement, value: number, unit: string, done: (v: number) => unknown) {
    const i = el('input', 'inline-num') as HTMLInputElement;
    i.type = 'number';
    i.step = '0.1';
    i.value = Number.isFinite(value) ? String(Math.round(value * 10) / 10) : '';
    i.title = unit;
    const r = anchor.getBoundingClientRect();
    Object.assign(i.style, { left: `${r.left}px`, top: `${r.top - 2}px` });
    document.body.append(i);
    i.focus();
    i.select();
    const finish = (save: boolean) => {
      if (!i.isConnected) return;
      const v = parseFloat(i.value);
      i.remove();
      if (save && Number.isFinite(v)) void done(v);
    };
    i.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    i.addEventListener('blur', () => finish(true));
  }

  function monitorChanged() {
    const active = solo.size + monMute.size > 0;
    const chip = $('monchip');
    chip.classList.toggle('show', active);
    chip.textContent = active ? tx('ed.monitoring', { list: [...solo].map((s) => tx('ed.soloOf', { id: s })).concat([...monMute].map((m) => tx('ed.silenceOf', { id: m }))).join(tx('ed.listSep')) }) : '';
    void refreshMix();
  }

  async function loadPeaks() {
    if (!p) return;
    const ids = new Set<string>();
    for (const c of allClipsDeep()) if (c.asset && p.assets[c.asset]?.hasAudio && audible(c)) ids.add(c.asset);
    await Promise.all(
      [...ids].map(async (id) => {
        if (peaks.has(id)) return;
        peaks.set(id, 'loading');
        try {
          const r = await fetch(`/api/peaks/${id}`);
          if (r.ok) peaks.set(id, await r.json());
          else peaks.delete(id);
        } catch {
          peaks.delete(id);
        }
        redrawAll();
      }),
    );
  }

  // ------------------------------------------------------------------ drawing
  function sizeCanvas(cv: HTMLCanvasElement): CanvasRenderingContext2D {
    const r = cv.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    return g;
  }

  function redrawAll() {
    if (!p) return;
    drawRuler();
    drawSections();
    for (const r of rows) drawLane(r);
    updatePlayhead();
  }

  const sectionDialog = $<HTMLDialogElement>('sectiondialog');
  const sectionForm = sectionDialog.querySelector('form')!;
  const sectionInput = (name: string) => sectionForm.elements.namedItem(name) as HTMLInputElement;
  let editedSection: NonNullable<RProject['sections']>[number] | undefined;
  function editSection(section?: typeof editedSection) {
    if (!p) return;
    editedSection = section;
    const start = section?.startFrame ?? host.frame();
    const next = p.sections?.filter(s => s.startFrame > start).sort((a, b) => a.startFrame - b.startFrame)[0];
    sectionInput('label').value = section?.label ?? '';
    sectionInput('start').value = String(start);
    sectionInput('start').max = String(p.frameCount - 1);
    sectionInput('end').value = String(section?.endFrame ?? next?.startFrame ?? p.frameCount);
    sectionInput('end').max = String(p.frameCount);
    sectionInput('end').min = String(start + 1);
    sectionInput('end').setCustomValidity('');
    sectionInput('remove').hidden = !section;
    sectionDialog.showModal();
    sectionInput('label').focus();
  }
  $('sectionadd').onclick = () => editSection();
  sectionDialog.onkeydown = e => e.stopPropagation();
  sectionForm.oninput = () => sectionInput('end').setCustomValidity('');
  sectionInput('start').oninput = () => { sectionInput('end').min = String(sectionInput('start').valueAsNumber + 1); };
  sectionInput('cancel').onclick = () => sectionDialog.close();
  sectionInput('remove').onclick = () => saveSection(true);
  sectionForm.onsubmit = e => { e.preventDefault(); saveSection(false); };
  function saveSection(remove: boolean) {
    if (!p) return;
    const sections = p.sections ?? [];
    const index = editedSection ? sections.findIndex(s => s.id === editedSection!.id) : sections.length;
    if (index < 0) { sectionDialog.close(); return; }
    const value = { id: editedSection?.id ?? crypto.randomUUID(), label: sectionInput('label').value.trim(),
      startFrame: sectionInput('start').valueAsNumber, endFrame: sectionInput('end').valueAsNumber };
    if (!remove && !value.label) { sectionInput('label').focus(); return; }
    if (!remove && sections.some(s => s.id !== value.id && value.startFrame < s.endFrame && s.startFrame < value.endFrame)) {
      sectionInput('end').setCustomValidity(tx('section.overlap'));
      sectionInput('end').reportValidity();
      return;
    }
    const path = ['sections'];
    const op: Op = remove ? { op: 'remove', path, index, expect: editedSection } :
      editedSection ? { op: 'set', path: [...path, index], value, expect: editedSection } :
      p.sections ? { op: 'insert', path, index, value } : { op: 'set', path, value: [value] };
    sectionDialog.close();
    void commit([op], tx(remove ? 'section.remove' : 'section.save'));
  }
  function drawSections() {
    if (!p) return;
    const lane = $('sectionlane');
    const fragment = document.createDocumentFragment();
    for (const section of p.sections ?? []) {
      const start = Math.max(0, xOf(section.startFrame / p.fps));
      const end = Math.min(lane.clientWidth, xOf(section.endFrame / p.fps));
      if (end <= start) continue;
      const button = document.createElement('button');
      button.textContent = section.label;
      button.title = section.label + ' [' + section.startFrame + ', ' + section.endFrame + ')';
      button.style.left = start + 'px';
      button.style.width = (end - start) + 'px';
      button.onclick = () => { host.seek(section.startFrame); editSection(section); };
      fragment.append(button);
    }
    lane.replaceChildren(fragment);
  }

  function drawRuler() {
    const g = sizeCanvas(ruler);
    const w = ruler.clientWidth;
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 64) ?? 60;
    g.font = '10px "Cascadia Mono", Consolas, monospace';
    g.strokeStyle = '#313744';
    for (let t = Math.floor(scrollX / step) * step; t <= tOf(w); t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      g.beginPath();
      g.moveTo(x, 12);
      g.lineTo(x, 22);
      g.stroke();
      const m = Math.floor(t / 60);
      const s = t - m * 60;
      g.fillStyle = '#6b7383';
      g.fillText(step < 1 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`, x + 3, 10);
    }
    for (const [name, at] of Object.entries((p as any).timing?.markers ?? {})) {
      const x = xOf(at as number);
      if (x < 0 || x > w) continue;
      g.fillStyle = '#e3a23b';
      g.fillRect(x, 14, 1, 8);
      g.fillText(`@${name}`, x + 3, 21);
    }
  }

  const COLORS: Record<string, string> = { video: '#3c6fb4', image: '#4f8a46', text: '#a7843a', color: '#6c5aa6', gradient: '#6c5aa6', shape: '#a2507a', group: '#56637a', module: '#2f7f86', html: '#b5643c', comp: '#56637a', path: '#8a6a3a', adjustment: '#3a4a5c', lyricMotion: '#7a4f9a' };
  const volumeOf = (c: RClip): AnimV<number> => (draftView.get(c.id)?.volume ?? c.props.volume ?? 1) as AnimV<number>;
  const fadesOf = (c: RClip) => {
    const d = draftView.get(c.id) ?? {};
    return { fadeIn: (d.fadeIn ?? c.props.fadeIn ?? 0) as number, fadeOut: (d.fadeOut ?? c.props.fadeOut ?? 0) as number };
  };
  const startOf = (c: RClip) => c.start + (draftView.get(c.id)?.dt ?? 0);
  const endOf = (c: RClip) => c.end + (draftView.get(c.id)?.dt ?? 0) + (draftView.get(c.id)?.dEnd ?? 0);
  const startTrimmed = (c: RClip) => startOf(c) + (draftView.get(c.id)?.dStart ?? 0);
  /** a clip drawn this narrow is still at least 4 px wide (and 8 px to hit) */
  const MIN_W = 4;

  /** sub-lane (1 = bottom) of each visual clip: overlapping clips get their own lane, at most 4 */
  function subLanes(t: RTrack): Map<string, number> {
    const out = new Map<string, number>();
    const ends: number[] = [];
    for (const c of t.clips) {
      let k = ends.findIndex((e) => e <= c.start + 1e-9);
      if (k < 0) k = ends.length < 4 ? ends.length : ends.length - 1;
      ends[k] = c.end;
      out.set(c.id, k + 1);
    }
    return out;
  }

  /** where in a row things are drawn */
  function bands(r: Row): { clipTop: number; clipH: number; audTop: number; audH: number; autoTop: number } {
    const H = r.cv.clientHeight;
    const auto = showAuto.has(r.track.id) ? 40 : 0;
    const body = H - auto;
    if (r.track.type === 'audio') return { clipTop: 3, clipH: body - 6, audTop: 3, audH: body - 6, autoTop: body + 3 };
    const kids = audioIn(r.track).length > 0;
    return kids
      ? { clipTop: 3, clipH: Math.round(body * 0.42) - 4, audTop: Math.round(body * 0.42) + 2, audH: body - Math.round(body * 0.42) - 5, autoTop: body + 3 }
      : { clipTop: 3, clipH: body - 6, audTop: 0, audH: 0, autoTop: body + 3 };
  }

  function drawLane(r: Row) {
    if (!p) return;
    const g = sizeCanvas(r.cv);
    const W = r.cv.clientWidth;
    const t = r.track;
    const b = bands(r);
    if (t.type === 'visual') {
      const lanes = subLanes(t);
      const n = Math.max(1, ...lanes.values()) ;
      for (const c of t.clips) {
        const x0 = xOf(startTrimmed(c));
        const x1 = Math.max(x0 + MIN_W, xOf(endOf(c)));
        if (x1 < -2 || x0 > W + 2) continue;
        // overlapping clips of one track are stacked in sub-lanes (later clips = higher layers on top)
        const k = lanes.get(c.id) ?? 1;
        const lh = b.clipH / n;
        const top = b.clipTop + (n - k) * lh;
        g.save();
        g.beginPath();
        g.roundRect(x0 + 0.5, top + 0.5, Math.max(1, x1 - x0 - 1), Math.max(4, lh - 2), 4);
        g.fillStyle = COLORS[c.type] ?? '#56637a';
        g.globalAlpha = (t as any).hidden ? 0.35 : 0.85;
        g.fill();
        g.globalAlpha = 1;
        if (sel.has(c.id)) {
          g.strokeStyle = '#6aa8ff';
          g.lineWidth = 2;
          g.stroke();
        }
        if (c.type === 'video' && p.assets[c.asset!]?.hasAudio && x1 - x0 > 40) {
          g.clip();
          drawWave(g, c, x0, x1, top + lh * 0.45, lh * 0.5, 'rgba(255,255,255,.3)');
        }
        if (c.type === 'adjustment') {
          // an adjustment layer: diagonal hatching (it has no picture of its own)
          g.clip();
          g.strokeStyle = 'rgba(255,255,255,.12)';
          g.lineWidth = 1;
          for (let hx = x0 - lh; hx < x1; hx += 8) {
            g.beginPath();
            g.moveTo(hx, top + lh);
            g.lineTo(hx + lh, top);
            g.stroke();
          }
        }
        g.restore();
        if (isLyric(c)) drawLyricMarks(g, c, x0, x1, top, lh, xOf);
        if (lh >= 14) label(g, c, x0, x1, top - (lh < 20 ? 3 : 0), '#f1f3f6');
        // effects on the clip: a small "fx" badge (dim when all are switched off)
        const fx = (c.props.filters ?? []) as Array<{ enabled?: boolean }>;
        if (fx.length && x1 - x0 > 26 && lh >= 12) {
          const active = fx.filter((f) => f.enabled !== false).length;
          g.save();
          g.font = '600 9px "Segoe UI", system-ui, sans-serif';
          const txt = fx.length > 1 ? `fx ${active}/${fx.length}` : 'fx';
          const tw = g.measureText(txt).width + 6;
          g.fillStyle = active ? 'rgba(106,168,255,.9)' : 'rgba(107,115,131,.8)';
          g.beginPath();
          g.roundRect(Math.min(x1, W) - tw - 4, top + 3, tw, 12, 3);
          g.fill();
          g.fillStyle = '#0d0f13';
          g.fillText(txt, Math.min(x1, W) - tw - 1, top + 12);
          g.restore();
        }
      }
      const lh0 = b.clipH / n;
      drawTransitions(g, r, b.clipTop + (n - 1) * lh0, lh0);
    }
    for (const c of audioIn(t)) drawAudioClip(g, r, c, b.audTop, b.audH, W);
    if (t.type === 'audio') drawCrossfadeHandles(g, t, b.audTop, b.audH);
    if (showAuto.has(t.id)) {
      g.fillStyle = '#101317';
      g.fillRect(0, b.autoTop - 3, W, 40);
      g.fillStyle = '#6b7383';
      g.font = '10px "Segoe UI", system-ui, sans-serif';
      g.fillText(tx('ed.trackVolume'), 6, b.autoTop + 9);
      const tv = (draftView.get(`track:${t.index}`)?.volume ?? t.volume) as AnimV<number>;
      drawEnvelope(g, tv, (pt) => xOf(pt), p.duration, b.autoTop, 34, '#e3a23b', true, `track:${t.index}`);
    }
  }

  function label(g: CanvasRenderingContext2D, c: RClip, x0: number, x1: number, top: number, color: string) {
    if (x1 - x0 < 30) return;
    g.save();
    g.beginPath();
    g.rect(x0, 0, x1 - x0 - 4, 1000);
    g.clip();
    g.font = '11px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = color;
    g.fillText(c.label ?? c.id, Math.max(x0, 0) + 6, top + 13);
    g.restore();
  }

  function drawAudioClip(g: CanvasRenderingContext2D, r: Row, c: RClip, top: number, h: number, W: number) {
    if (h <= 4) return;
    const x0 = xOf(startTrimmed(c));
    const x1 = Math.max(x0 + MIN_W, xOf(endOf(c)));
    if (x1 < -2 || x0 > W + 2) return;
    const isSel = sel.has(c.id);
    g.save();
    g.beginPath();
    g.roundRect(x0 + 0.5, top + 0.5, Math.max(1, x1 - x0 - 1), h, 4);
    g.fillStyle = r.track.muted ? 'rgba(59,179,163,.06)' : 'rgba(59,179,163,.14)';
    g.fill();
    g.clip();
    drawWave(g, c, x0, x1, top, h);
    drawFades(g, c, x0, x1, top, h);
    drawEnvelope(g, volumeOf(c), (lt) => xOf(startOf(c) + lt), c.duration, top, h, '#e6e8ec', true, c.id);
    g.restore();
    g.strokeStyle = isSel ? '#6aa8ff' : 'rgba(59,179,163,.6)';
    g.lineWidth = isSel ? 2 : 1;
    g.beginPath();
    g.roundRect(x0 + 0.5, top + 0.5, Math.max(1, x1 - x0 - 1), h, 4);
    g.stroke();
    label(g, c, x0, x1, top, '#cfeee9');
  }

  /** the "◆" between two touching clips of an audio track: drag it to set the crossfade */
  function crossfadePairs(t: RTrack): Array<{ a: RClip; b: RClip; len: number }> {
    const cs = [...t.clips].sort((x, y) => x.startFrame - y.startFrame);
    const out: Array<{ a: RClip; b: RClip; len: number }> = [];
    for (let i = 1; i < cs.length; i++)
      if (cs[i - 1].endFrame === cs[i].startFrame && cs[i].type === 'audio') out.push({ a: cs[i - 1], b: cs[i], len: (draftView.get(cs[i].id)?.crossfade ?? cs[i].props.crossfade ?? 0) as number });
    return out;
  }
  function drawCrossfadeHandles(g: CanvasRenderingContext2D, t: RTrack, top: number, h: number) {
    for (const { b, len } of crossfadePairs(t)) {
      const cx = xOf(b.start);
      const half = (len / 2) * pps;
      if (len > 0) {
        g.strokeStyle = 'rgba(106,168,255,.9)';
        g.lineWidth = 1.25;
        g.beginPath();
        g.moveTo(cx - half, top + 2);
        g.lineTo(cx + half, top + h - 2);
        g.moveTo(cx - half, top + h - 2);
        g.lineTo(cx + half, top + 2);
        g.stroke();
        g.fillStyle = 'rgba(106,168,255,.12)';
        g.fillRect(cx - half, top, half * 2, h);
      }
      g.fillStyle = len > 0 ? '#6aa8ff' : '#a2a9b6';
      g.beginPath();
      g.moveTo(cx, top + h / 2 - 7);
      g.lineTo(cx + 7, top + h / 2);
      g.lineTo(cx, top + h / 2 + 7);
      g.lineTo(cx - 7, top + h / 2);
      g.closePath();
      g.fill();
    }
  }

  function drawWave(g: CanvasRenderingContext2D, c: RClip, x0: number, x1: number, top: number, h: number, color = 'rgba(160,230,220,.55)') {
    const pk = peaks.get(c.asset ?? '');
    if (!pk || pk === 'loading') return;
    const a = p!.assets[c.asset!];
    const speed = c.props.speed ?? 1;
    const inPt = (c.props.in ?? 0) + (c.type === 'video' ? (a.videoStart ?? 0) - (a.formatStart ?? 0) : 0);
    const mid = top + h / 2;
    g.fillStyle = color;
    const s0 = startOf(c);
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(g.canvas.width, Math.ceil(x1)); x++) {
      const lt0 = tOf(x) - s0;
      const lt1 = tOf(x + 1) - s0;
      const i0 = Math.max(0, Math.floor((inPt + lt0 * speed) * pk.rate));
      const i1 = Math.max(i0 + 1, Math.floor((inPt + lt1 * speed) * pk.rate));
      let lo = 0;
      let hi = 0;
      for (let i = i0; i < i1 && i < pk.max.length; i++) {
        if (pk.min[i] < lo) lo = pk.min[i];
        if (pk.max[i] > hi) hi = pk.max[i];
      }
      if (hi - lo < 0.002) continue;
      g.fillRect(x, mid - (hi * h) / 2, 1, ((hi - lo) * h) / 2);
    }
  }

  function drawFades(g: CanvasRenderingContext2D, c: RClip, x0: number, x1: number, top: number, h: number) {
    const { fadeIn, fadeOut } = fadesOf(c);
    g.fillStyle = 'rgba(13,15,19,.55)';
    if (fadeIn > 0) {
      g.beginPath();
      g.moveTo(x0, top);
      g.lineTo(xOf(startOf(c) + fadeIn), top);
      g.lineTo(x0, top + h);
      g.fill();
    }
    if (fadeOut > 0) {
      g.beginPath();
      g.moveTo(x1, top);
      g.lineTo(xOf(endOf(c) - fadeOut), top);
      g.lineTo(x1, top + h);
      g.fill();
    }
    g.fillStyle = '#e6e8ec';
    for (const hx of [xOf(startOf(c) + fadeIn), xOf(endOf(c) - fadeOut)]) g.fillRect(hx - 4, top, 8, 7);
  }

  function drawEnvelope(g: CanvasRenderingContext2D, v: AnimV<number>, xAt: (t: number) => number, dur: number, top: number, h: number, color: string, points: boolean, key: string) {
    g.beginPath();
    const xa = Math.max(xAt(0), 0);
    const xb = Math.min(xAt(dur), g.canvas.width);
    for (let x = xa; x <= xb; x += 2) {
      const lt = ((x - xAt(0)) / (xAt(dur) - xAt(0) || 1)) * dur;
      const y = top + gainToFrac(evalAnim(v, lt) as number) * h;
      x === xa ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.strokeStyle = 'rgba(8,10,13,.55)';
    g.lineWidth = 3.5;
    g.stroke();
    g.strokeStyle = color;
    g.lineWidth = 1.5;
    g.stroke();
    if (points && isKeyframed(v)) {
      v.kf.forEach((k, i) => {
        const x = xAt(k.t);
        const y = top + gainToFrac(k.v) * h;
        const hot = hover?.key === key && hover.index === i;
        const chosen = selPoint?.key === key && selPoint.index === i;
        g.beginPath();
        g.arc(x, y, hot || chosen ? 6 : 4.5, 0, Math.PI * 2);
        g.fillStyle = chosen ? '#6aa8ff' : hot ? '#e6e8ec' : '#0d0f13';
        g.fill();
        g.lineWidth = 1.5;
        g.strokeStyle = chosen ? '#6aa8ff' : color;
        g.stroke();
      });
    }
  }

  function updatePlayhead() {
    if (!p) return;
    const x = xOf(host.frame() / p.fps);
    playhead.style.display = x < 0 || x > laneWidth() ? 'none' : 'block';
    playhead.style.left = `${HEAD + x}px`;
  }

  // ------------------------------------------------------------------ meters
  function updateMeters() {
    if (!p || !mix || mix.silent) return;
    const w = Math.min(mix.master.peak.length - 1, Math.max(0, Math.floor((host.frame() / p.fps) * mix.meterRate)));
    const frac = (db: number) => Math.max(0, Math.min(1, (db + 60) / 60));
    for (const r of rows) {
      if (!r.meter) continue;
      const m = mix.tracks[r.track.id];
      const bar = r.meter.firstElementChild as HTMLElement;
      bar.style.height = `${frac(m ? m.peak[w] : -120) * 100}%`;
      bar.style.setProperty('--h', `${r.meter.clientHeight}px`);
    }
    ($('mmeter').firstElementChild as HTMLElement).style.width = `${frac(mix.master.peak[w]) * 100}%`;
    const st = mix.master.shortTerm[w];
    $('mshort').textContent = `S ${st > -70 ? st.toFixed(1) : '—'}`;
    $('mint').textContent = `I ${mix.integrated !== null ? mix.integrated.toFixed(1) : '—'} LUFS`;
    const lim = mix.master.limiterDb[w] ?? 0;
    $('mlim').classList.toggle('on', lim > 0.1);
    $('mlim').title = lim > 0.1 ? tx('ed.limReduces', { db: lim.toFixed(1) }) : tx('ed.limIdle');
  }

  // ------------------------------------------------------------------ hit testing
  let hover: { key: string; index: number } | null = null;
  function envTargets(r: Row): EnvTarget[] {
    const b = bands(r);
    const out: EnvTarget[] = audioIn(r.track).map((c) => ({ path: [...c.jsonPath, 'volume'], key: c.id, clip: c, t0: startOf(c), dur: c.duration, top: b.audTop, h: b.audH, value: volumeOf(c), label: tx('h.volume', { id: c.id }) }));
    if (showAuto.has(r.track.id))
      out.push({ path: ['tracks', r.track.index, 'volume'], key: `track:${r.track.index}`, t0: 0, dur: p!.duration, top: b.autoTop, h: 34, value: (draftView.get(`track:${r.track.index}`)?.volume ?? r.track.volume) as AnimV<number>, label: tx('h.trackVolume', { id: r.track.id }) });
    return out;
  }
  function hitPoint(r: Row, x: number, y: number): { target: EnvTarget; index: number } | null {
    let best: { target: EnvTarget; index: number; d: number } | null = null;
    for (const tg of envTargets(r)) {
      if (!isKeyframed(tg.value)) continue;
      tg.value.kf.forEach((k, i) => {
        const d = Math.hypot(xOf(tg.t0 + k.t) - x, tg.top + gainToFrac(k.v) * tg.h - y);
        if (d <= 9 && (!best || d < best.d)) best = { target: tg, index: i, d };
      });
    }
    return best;
  }
  function hitLine(r: Row, x: number, y: number): { target: EnvTarget; t: number } | null {
    for (const tg of envTargets(r)) {
      const lt = tOf(x) - tg.t0;
      if (lt < 0 || lt > tg.dur) continue;
      if (Math.abs(tg.top + gainToFrac(evalAnim(tg.value, lt) as number) * tg.h - y) <= 6) return { target: tg, t: lt };
    }
    return null;
  }
  /** clip under x (narrow clips get at least 8 px to hit) in a band of the row */
  function clipAt(r: Row, x: number, y: number): RClip | undefined {
    const b = bands(r);
    const inAudio = r.track.type === 'audio' || (b.audH > 0 && y >= b.audTop);
    let list = inAudio ? audioIn(r.track) : r.track.clips;
    if (!inAudio && r.track.type === 'visual') {
      const lanes = subLanes(r.track);
      const n = Math.max(1, ...lanes.values());
      const k = n - Math.min(n - 1, Math.max(0, Math.floor(((y - b.clipTop) / b.clipH) * n)));
      list = list.filter((c) => (lanes.get(c.id) ?? 1) === k);
    }
    const t = tOf(x);
    const slack = 4 / pps;
    const hits = list.filter((c) => t >= startTrimmed(c) - slack && t < Math.max(endOf(c), startTrimmed(c) + 8 / pps) + slack);
    // the narrowest wins (a short sound effect over a long one), then the last drawn
    return hits.sort((a, b2) => a.end - a.start - (b2.end - b2.start)).at(0);
  }

  // ------------------------------------------------------------------ dragging
  type Drag =
    | { kind: 'point'; r: Row; target: EnvTarget; index: number; keys: Key<number>[]; src: unknown[] | null; loc: { kind: string } | null; x0: number; y0: number; f0: number; t0: number; timeFree: boolean; moved: boolean }
    | { kind: 'fade'; r: Row; clip: RClip; which: 'fadeIn' | 'fadeOut' }
    | { kind: 'xfade'; r: Row; clip: RClip; max: number }
    | { kind: 'move'; r: Row; clips: RClip[]; x0: number; moved: boolean; delta: number }
    | { kind: 'trim'; r: Row; clip: RClip; edge: 'start' | 'end'; x0: number; src: { end?: unknown; duration?: unknown; in?: unknown }; delta: number }
    | { kind: 'marquee'; x0: number; y0: number; moved: boolean; additive: boolean }
    | { kind: 'tdur'; r: Row; b: RClip; edge: 'left' | 'right'; x0: number; dur0: number; align: string; dur: number }
    | { kind: 'talign'; r: Row; b: RClip; x0: number; align0: string; align: string; moved: boolean }
    | { kind: 'seek' }
    /** a drag handled by an editor part (lyric line markers) */
    | { kind: 'custom'; move(x: number, y: number, e: PointerEvent): void; end(e: PointerEvent): Promise<void> | void };
  let drag: Drag | null = null;

  // ------------------------------------------------------------------ transitions on the timeline
  /** the transition window of clip b (with a duration/alignment being dragged), in seconds */
  function tinWindow(b: RClip): { s: number; e: number; align: string; dur: number } | null {
    const tin = b.props.transitionIn as Record<string, any> | undefined;
    if (!tin || !p) return null;
    const dv = draftView.get(`tin:${b.id}`);
    const dur: number = dv?.duration ?? tin.duration;
    const align: string = dv?.align ?? tin.align ?? 'center';
    const dF = Math.max(1, Math.round(dur * p.fps));
    const off = align === 'start' ? 0 : align === 'end' ? dF : Math.floor(dF / 2);
    const s = (b.startFrame - off) / p.fps;
    return { s, e: s + dF / p.fps, align, dur };
  }
  function transitionAt(r: Row, x: number, y: number): { b: RClip; x0: number; x1: number } | null {
    if (r.track.type !== 'visual' || !p) return null;
    const bd = bands(r);
    if (y < bd.clipTop || y > bd.clipTop + bd.clipH) return null;
    for (const b of r.track.clips) {
      const w = tinWindow(b);
      if (!w) continue;
      const x0 = xOf(w.s);
      const x1 = Math.max(x0 + 8, xOf(w.e));
      if (x >= x0 - 4 && x <= x1 + 4) return { b, x0, x1 };
    }
    return null;
  }
  function drawTransitions(g: CanvasRenderingContext2D, r: Row, top: number, h: number) {
    for (const b of r.track.clips) {
      const w = tinWindow(b);
      if (!w) continue;
      const x0 = xOf(w.s);
      const x1 = Math.max(x0 + 8, xOf(w.e));
      const xc = xOf(b.start);
      const on = selSeam === b.id;
      g.save();
      g.fillStyle = on ? 'rgba(106,168,255,.30)' : 'rgba(10,12,16,.45)';
      g.strokeStyle = on ? '#6aa8ff' : 'rgba(230,232,236,.65)';
      g.lineWidth = 1;
      g.beginPath();
      // a bow tie: A fades out to the cut, B fades in from it
      g.moveTo(x0, top + 2);
      g.lineTo(x1, top + h - 2);
      g.lineTo(x1, top + 2);
      g.lineTo(x0, top + h - 2);
      g.closePath();
      g.fill();
      g.stroke();
      g.strokeRect(x0 + 0.5, top + 1.5, x1 - x0 - 1, h - 3);
      g.fillStyle = on ? '#6aa8ff' : '#e6e8ec';
      g.fillRect(xc - 0.5, top, 1, h);
      const name = String((b.props.transitionIn as any).type);
      if (x1 - x0 > 54) {
        g.font = '10px "Segoe UI", system-ui, sans-serif';
        const tw = g.measureText(name).width;
        g.fillStyle = 'rgba(13,15,19,.85)';
        g.fillRect((x0 + x1) / 2 - tw / 2 - 4, top + h / 2 - 7, tw + 8, 14);
        g.fillStyle = '#e6e8ec';
        g.fillText(name, (x0 + x1) / 2 - tw / 2, top + h / 2 + 4);
      }
      g.restore();
    }
  }
  type DropTarget = { kind: 'seam'; b: RClip; x: number } | { kind: 'clip'; c: RClip } | { kind: 'adjust'; t: number; x: number };
  /** where a dragged library item would go at (x, y) of a lane */
  function dropTarget(r: Row, x: number, y: number, kind: 'transition' | 'effect'): DropTarget | null {
    if (!p || r.track.type !== 'visual') return null;
    if (kind === 'transition') {
      let best: DropTarget | null = null;
      let bd = 26;
      for (const b of r.track.clips) {
        if (!leftNeighbour(p, b)) continue;
        const sx = xOf(b.start);
        if (Math.abs(sx - x) < bd) {
          bd = Math.abs(sx - x);
          best = { kind: 'seam', b, x: sx };
        }
      }
      return best;
    }
    const c = clipAt(r, x, y);
    if (c && reg().clipTypes.get(c.type)?.track === 'visual') return { kind: 'clip', c };
    return { kind: 'adjust', t: Math.max(0, tOf(x)), x };
  }
  /** highlight of the drop target: the cut, the clip, or where an adjustment layer would start */
  function dropHint(r: Row, t: DropTarget | null) {
    if (!t) {
      showSnap(null);
      marquee.style.display = 'none';
      return;
    }
    const tl = $('tl').getBoundingClientRect();
    const lb = r.cv.getBoundingClientRect();
    if (t.kind === 'seam' || t.kind === 'adjust') {
      marquee.style.display = 'none';
      showSnap(tOf(t.x));
      return;
    }
    showSnap(null);
    const x0 = Math.max(0, xOf(startTrimmed(t.c)));
    const x1 = Math.min(lb.width, xOf(endOf(t.c)));
    Object.assign(marquee.style, { display: 'block', left: `${lb.left - tl.left + x0}px`, top: `${lb.top - tl.top}px`, width: `${Math.max(4, x1 - x0)}px`, height: `${lb.height}px` });
  }

  function selectSeam(b: RClip | null) {
    selSeam = b ? b.id : null;
    if (b) {
      sel.clear();
      selTrack = null;
      selMaster = false;
    }
    redrawAll();
    renderInspector();
    canvasEdit.refresh();
  }

  function showTip(x: number, y: number, text: string) {
    const tl = $('tl').getBoundingClientRect();
    tip.textContent = text;
    tip.style.display = 'block';
    tip.style.left = `${Math.min(x - tl.left + 14, tl.width - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(0, y - tl.top - 30)}px`;
  }
  const hideTip = () => (tip.style.display = 'none');

  /** keyframes as written, keeping "end"/"end-0.5" times from the file */
  function writtenKeys(keys: Key<number>[], src: unknown[] | null, dur: number): unknown[] {
    return keys.map((k, i) => {
      const s = src?.[i] as any;
      const t = typeof s?.t === 'string' && /^end/.test(s.t) ? (r3(dur - k.t) > 0 ? `end-${r3(dur - k.t)}` : 'end') : r3(k.t);
      return { t, v: r3(k.v), ...(k.ease && k.ease !== 'linear' ? { ease: k.ease } : {}) };
    });
  }
  function pointOps(d: Extract<Drag, { kind: 'point' }>): Op[] {
    const value = writtenKeys(d.keys, d.src, d.target.dur);
    const mode = d.loc && d.loc.kind !== 'direct' && d.loc.kind !== 'repeat' ? 'override' : undefined;
    return [{ op: 'set', path: d.target.path, value, ...(mode ? { mode } : {}) }];
  }
  async function pointSource(target: EnvTarget): Promise<{ src: unknown[] | null; loc: { kind: string } | null }> {
    try {
      const s = await sourceOf(target.path);
      return { src: Array.isArray(s.value) ? (s.value as unknown[]) : null, loc: s.location };
    } catch {
      return { src: null, loc: null };
    }
  }

  /** snap a time to clip edges, the playhead, markers and beats within 8 px */
  function snapTime(t: number, exclude: Set<string>, alt: boolean): { t: number; at: number | null } {
    if (!p || alt) return { t: snapFrame(t), at: null };
    const cands: number[] = [0, host.frame() / p.fps];
    for (const c of allClipsDeep()) if (!exclude.has(c.id)) cands.push(c.start, c.end);
    for (const at of Object.values((p as any).timing?.markers ?? {})) cands.push(at as number);
    const bpm = (p as any).timing?.bpm;
    if (bpm) {
      const spb = 60 / bpm;
      const off = (p as any).timing?.beatOffset ?? 0;
      cands.push(off + Math.round((t - off) / spb) * spb);
    }
    let best: number | null = null;
    for (const c of cands) if (Math.abs(c - t) * pps <= 8 && (best === null || Math.abs(c - t) < Math.abs(best - t))) best = c;
    return best === null ? { t: snapFrame(t), at: null } : { t: snapFrame(best), at: best };
  }
  function showSnap(at: number | null) {
    if (at === null || !p) return void (snapLine.style.display = 'none');
    snapLine.style.display = 'block';
    snapLine.style.left = `${HEAD + xOf(at)}px`;
  }

  function attachLane(r: Row) {
    const cv = r.cv;
    const local = (e: MouseEvent) => {
      const b = cv.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    cv.addEventListener('pointermove', (e) => {
      if (!p) return;
      const { x, y } = local(e);
      if (drag) return onDragMove(x, y, e);
      const pt = hitPoint(r, x, y);
      const nh = pt ? { key: pt.target.key, index: pt.index } : null;
      if (JSON.stringify(nh) !== JSON.stringify(hover)) {
        hover = nh;
        drawLane(r);
      }
      const c = clipAt(r, x, y);
      const b = bands(r);
      const inAud = r.track.type === 'audio' || (b.audH > 0 && y >= b.audTop);
      const fade = c && inAud && y < b.audTop + 10 && fadeHandleAt(c, x);
      const xf = r.track.type === 'audio' && xfadeAt(r, x, y);
      const edge = c && !fade && edgeAt(c, x);
      const lm = c && !edge && isLyric(c) ? lyricMarkAt(c, x, xOf) : -1;
      if (lm >= 0) {
        cv.style.cursor = 'ew-resize';
        cv.title = lyricMarkTip(c as RClip, lm);
        return;
      }
      const tr = !pt && transitionAt(r, x, y);
      if (tr) {
        const atEdge = Math.abs(x - tr.x0) <= 5 || Math.abs(x - tr.x1) <= 5;
        cv.style.cursor = atEdge ? 'ew-resize' : 'grab';
        cv.title = tx('ed.tinTip', { type: (tr.b.props.transitionIn as any).type });
        return;
      }
      cv.style.cursor = pt ? 'grab' : fade || xf ? 'ew-resize' : edge ? 'col-resize' : hitLine(r, x, y) ? 'cell' : c ? 'pointer' : 'default';
      cv.title = pt
        ? tx('ed.pointTip')
        : hitLine(r, x, y)
          ? tx('ed.lineTip')
          : fade
            ? tx('ed.fadeTip')
            : xf
              ? tx('ed.xfadeTip')
              : edge
                ? tx('ed.trimTip')
                : c
                  ? tx('ed.clipTip')
                  : '';
    });
    cv.addEventListener('pointerleave', () => {
      if (!drag && hover) {
        hover = null;
        drawLane(r);
      }
    });
    cv.addEventListener('pointerdown', (e) => {
      if (!p || e.button !== 0) return;
      const { x, y } = local(e);
      cv.setPointerCapture(e.pointerId);
      const pt = hitPoint(r, x, y);
      if (pt && isKeyframed(pt.target.value)) {
        selPoint = { key: pt.target.key, index: pt.index };
        const keys = pt.target.value.kf.map((k) => ({ ...k }));
        const d: Drag = { kind: 'point', r, target: pt.target, index: pt.index, keys, src: null, loc: null, x0: x, y0: y, f0: gainToFrac(keys[pt.index].v), t0: keys[pt.index].t, timeFree: false, moved: false };
        drag = d;
        void pointSource(pt.target).then((s) => Object.assign(d, s));
        drawLane(r);
        return;
      }
      selPoint = null;
      // a transition marker: select it; its edges change the length, its body the alignment
      const tr = transitionAt(r, x, y);
      if (tr) {
        const w = tinWindow(tr.b)!;
        selectSeam(tr.b);
        const edge = Math.abs(x - tr.x0) <= 5 ? 'left' : Math.abs(x - tr.x1) <= 5 ? 'right' : null;
        drag = edge ? { kind: 'tdur', r, b: tr.b, edge, x0: x, dur0: w.dur, align: w.align, dur: w.dur } : { kind: 'talign', r, b: tr.b, x0: x, align0: w.align, align: w.align, moved: false };
        return;
      }
      if (selSeam) {
        selSeam = null;
        renderInspector();
      }
      const c = clipAt(r, x, y);
      const b = bands(r);
      const inAud = r.track.type === 'audio' || (b.audH > 0 && y >= b.audTop);
      if (c && inAud && y < b.audTop + 10) {
        const which = fadeHandleAt(c, x);
        if (which) {
          drag = { kind: 'fade', r, clip: c, which };
          selectClips([c.id]);
          return;
        }
      }
      const xf = r.track.type === 'audio' ? xfadeAt(r, x, y) : null;
      if (xf) {
        drag = { kind: 'xfade', r, clip: xf.b, max: Math.min(xf.a.duration, xf.b.duration) };
        return;
      }
      if (hitLine(r, x, y) && (e.ctrlKey || e.metaKey)) return void addPointAt(r, x, y);
      if (c) {
        const edge = edgeAt(c, x);
        if (edge) {
          const d: Drag = { kind: 'trim', r, clip: c, edge, x0: x, src: {}, delta: 0 };
          drag = d;
          void Promise.all(['end', 'duration', 'in'].map((k) => sourceOf([...c.jsonPath, k]).catch(() => ({ value: undefined }))))
            .then(([en, du, inn]) => (d.src = { end: en.value, duration: du.value, in: inn.value }));
          selectClips([c.id]);
          return;
        }
        const lm = isLyric(c) ? lyricMarkAt(c, x, xOf) : -1;
        if (lm >= 0) {
          if (!sel.has(c.id)) selectClips([c.id]);
          drag = { kind: 'custom', ...startLyricDrag(lyricHost, c, lm, x, tOf, p.fps, showTip) };
          return;
        }
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          sel.has(c.id) ? sel.delete(c.id) : sel.add(c.id);
          selectClips([...sel]);
          return;
        }
        if (!sel.has(c.id)) selectClips([c.id]);
        drag = { kind: 'move', r, clips: [...sel].map(clipById).filter((x): x is RClip => !!x), x0: x, moved: false, delta: 0 };
        return;
      }
      drag = { kind: 'marquee', x0: e.clientX, y0: e.clientY, moved: false, additive: e.shiftKey || e.ctrlKey };
    });
    cv.addEventListener('dblclick', (e) => {
      const { x, y } = local(e);
      const pt = hitPoint(r, x, y);
      if (pt) return void editPointValue(pt.target, pt.index, e.clientX, e.clientY);
      if (hitLine(r, x, y)) void addPointAt(r, x, y);
    });
    cv.addEventListener('pointerup', (e) => void onDragEnd(e));
    // library items dropped on the timeline: a transition on a cut, an effect on a clip / group / empty space
    // a component (imported HTML-clip preset): a new clip at the drop time on a picture track
    const componentAt = (x: number): DropTarget | null => (p && r.track.type === 'visual' ? { kind: 'adjust', t: Math.max(0, tOf(x)), x } : null);
    // a text animation: onto a text clip
    const textAt = (x: number, y: number): DropTarget | null => {
      const c = p ? clipAt(r, x, y) : null;
      return c && c.type === 'text' ? { kind: 'clip', c } : null;
    };
    cv.addEventListener('dragover', (e) => {
      const types = e.dataTransfer?.types ?? [];
      const kind = types.includes(DRAG_TYPE.transition) ? 'transition' : types.includes(DRAG_TYPE.effect) ? 'effect' : types.includes(DRAG_TYPE.component) ? 'component' : types.includes(DRAG_TYPE.textAnim) ? 'textAnim' : null;
      if (!kind || !p) return;
      const { x, y } = local(e);
      const t = kind === 'component' ? componentAt(x) : kind === 'textAnim' ? textAt(x, y) : dropTarget(r, x, y, kind);
      dropHint(r, t);
      if (!t) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    });
    cv.addEventListener('dragleave', () => dropHint(r, null));
    cv.addEventListener('drop', (e) => {
      if (e.dataTransfer?.types.includes(DRAG_TYPE.textAnim)) {
        const { x, y } = local(e);
        const t = textAt(x, y);
        dropHint(r, null);
        const id = e.dataTransfer.getData(DRAG_TYPE.textAnim);
        if (!t || t.kind !== 'clip' || !id) return;
        e.preventDefault();
        selectClips([t.c.id]);
        void applyTextAnim(fxHost, t.c, id);
        return;
      }
      if (e.dataTransfer?.types.includes(DRAG_TYPE.component)) {
        const t = componentAt(local(e).x);
        dropHint(r, null);
        let ref: { id: string; where: string } | null = null;
        try {
          ref = JSON.parse(e.dataTransfer.getData(DRAG_TYPE.component));
        } catch {
          /* not ours */
        }
        if (!t || t.kind !== 'adjust' || !ref) return;
        e.preventDefault();
        void addComponent(fxHost, r.track, t.t, ref);
        return;
      }
      const kind = e.dataTransfer?.types.includes(DRAG_TYPE.transition) ? 'transition' : 'effect';
      const type = e.dataTransfer?.getData(DRAG_TYPE[kind]) ?? '';
      const { x, y } = local(e);
      const t = dropTarget(r, x, y, kind);
      dropHint(r, null);
      if (!t || !type) return;
      e.preventDefault();
      if (t.kind === 'seam') void applyTransition(fxHost, t.b, type);
      else if (t.kind === 'clip') {
        selectClips([t.c.id]);
        void applyEffect(fxHost, t.c, type);
      } else void addAdjustment(fxHost, r.track, t.t, type);
    });
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const { x, y } = local(e);
      const pt = hitPoint(r, x, y);
      if (pt && isKeyframed(pt.target.value)) return pointMenu(e, pt.target, pt.index);
      const ln = hitLine(r, x, y);
      if (ln && isKeyframed(ln.target.value)) {
        const i = ln.target.value.kf.findIndex((k) => k.t > ln.t);
        if (i > 0) return pointMenu(e, ln.target, i, true);
      }
      const c = clipAt(r, x, y);
      if (c) {
        if (!sel.has(c.id)) selectClips([c.id]);
        showMenu(e.clientX, e.clientY, [[sel.size > 1 ? tx('ed.deleteN', { n: sel.size }) : tx('ed.deleteOne', { id: c.id }), () => void deleteSelected()]]);
      }
    });
  }

  function fadeHandleAt(c: RClip, x: number): 'fadeIn' | 'fadeOut' | null {
    const { fadeIn, fadeOut } = fadesOf(c);
    if (Math.abs(x - xOf(startOf(c) + fadeIn)) <= 7) return 'fadeIn';
    if (Math.abs(x - xOf(endOf(c) - fadeOut)) <= 7) return 'fadeOut';
    return null;
  }
  function edgeAt(c: RClip, x: number): 'start' | 'end' | null {
    if (xOf(endOf(c)) - xOf(startTrimmed(c)) < 18) return null; // narrow: the whole clip is for selecting / moving
    if (Math.abs(x - xOf(startTrimmed(c))) <= 5) return 'start';
    if (Math.abs(x - xOf(endOf(c))) <= 5) return 'end';
    return null;
  }
  function xfadeAt(r: Row, x: number, y: number): { a: RClip; b: RClip } | null {
    const b = bands(r);
    for (const pr of crossfadePairs(r.track)) if (Math.abs(x - xOf(pr.b.start)) <= 8 && Math.abs(y - (b.audTop + b.audH / 2)) <= 9) return pr;
    return null;
  }

  async function addPointAt(r: Row, x: number, y: number) {
    const ln = hitLine(r, x, y);
    if (!ln) return;
    setBusy(1); // from now on: the page is saving (the source lookup comes first)
    try {
      await addPoint(ln);
    } finally {
      setBusy(-1);
    }
  }
  async function addPoint(ln: { target: EnvTarget; t: number }) {
    const tg = ln.target;
    const cur = evalAnim(tg.value, ln.t) as number;
    const t = r3(snapFrame(ln.t));
    const s = await pointSource(tg);
    let keys: Key<number>[];
    let src: unknown[] | null = s.src;
    if (isKeyframed(tg.value)) {
      keys = tg.value.kf.map((k) => ({ ...k }));
      let idx = keys.findIndex((k) => k.t > t);
      if (idx < 0) idx = keys.length;
      keys.splice(idx, 0, { t, v: r3(cur), ease: 'linear' });
      src?.splice(idx, 0, { t });
      selPoint = { key: tg.key, index: idx };
    } else {
      const v0 = tg.value as number;
      keys = [{ t: 0, v: v0, ease: 'linear' }, { t, v: r3(cur), ease: 'linear' }, { t: tg.dur, v: v0, ease: 'linear' }];
      src = [{ t: 0 }, { t: 0 }, { t: 'end' }];
      selPoint = { key: tg.key, index: 1 };
    }
    const d = { kind: 'point', target: tg, keys, src, loc: s.loc } as any;
    await commit(pointOps(d), tx('h.addPoint', { what: tg.label }));
  }

  async function editPointValue(target: EnvTarget, index: number, cx: number, cy: number) {
    if (!isKeyframed(target.value)) return;
    const keys = target.value.kf.map((k) => ({ ...k }));
    const pop = el('div', 'menu pointpop');
    const db = el('input') as HTMLInputElement;
    db.type = 'number';
    db.step = '0.1';
    db.value = Number.isFinite(dbOf(keys[index].v)) ? String(Math.round(dbOf(keys[index].v) * 10) / 10) : '-90';
    const tt = el('input') as HTMLInputElement;
    tt.type = 'number';
    tt.step = String(1 / (p?.fps ?? 30));
    tt.value = String(r3(keys[index].t));
    const row1 = el('label', 'popfield');
    row1.append(el('span', '', tx('ed.level')), db, el('span', 'num', 'dB'));
    const row2 = el('label', 'popfield');
    row2.append(el('span', '', tx('ed.time')), tt, el('span', 'num', tx('ed.sInClip')));
    pop.append(row1, row2);
    document.body.append(pop);
    pop.style.left = `${Math.min(cx, innerWidth - 240)}px`;
    pop.style.top = `${Math.min(cy + 8, innerHeight - 100)}px`;
    db.focus();
    db.select();
    const save = () =>
      saving(async () => {
        pop.remove();
        const lo = index > 0 ? keys[index - 1].t : 0;
        const hi = index < keys.length - 1 ? keys[index + 1].t : target.dur;
        keys[index] = { ...keys[index], v: r3(Math.pow(10, parseFloat(db.value) / 20)), t: Math.max(lo, Math.min(hi, r3(parseFloat(tt.value)))) };
        const s = await pointSource(target);
        await commit(pointOps({ kind: 'point', target, keys, src: s.src, loc: s.loc } as any), tx('h.setPoint', { what: target.label }));
      });
    for (const i of [db, tt])
      i.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') void save();
        if (e.key === 'Escape') pop.remove();
      });
  }

  function onDragMove(x: number, y: number, e: PointerEvent) {
    if (!drag || !p) return;
    const d = drag;
    if (d.kind === 'seek') return host.seek(Math.round(Math.max(0, tOf(x)) * p.fps));
    if (d.kind === 'custom') return d.move(x, y, e);
    if (d.kind === 'tdur') {
      // the window grows/shrinks symmetrically for "center", from its free side otherwise
      const dt = (x - d.x0) / pps;
      const sign = d.edge === 'right' ? 1 : -1;
      const factor = d.align === 'center' ? 2 : 1;
      d.dur = Math.max(1 / p.fps, Math.round((d.dur0 + sign * dt * factor) * p.fps) / p.fps);
      draftView.set(`tin:${d.b.id}`, { duration: d.dur, align: d.align });
      showTip(e.clientX, e.clientY, `${r3(d.dur)} s · ${d.align === 'end' ? tx('ed.alignEnd') : d.align === 'start' ? tx('ed.alignStart') : tx('ed.alignCenter')}`);
      return drawLane(d.r);
    }
    if (d.kind === 'talign') {
      // where the window sits relative to the cut: before it (end), on it (center), after it (start)
      const dt = (x - d.x0) / pps;
      if (Math.abs(x - d.x0) > 4) d.moved = true;
      const w = tinWindow(d.b)!;
      const shift = d.align0 === 'end' ? -0.5 : d.align0 === 'start' ? 0.5 : 0;
      const pos = shift + dt / Math.max(w.dur, 1 / p.fps);
      d.align = pos < -0.25 ? 'end' : pos > 0.25 ? 'start' : 'center';
      draftView.set(`tin:${d.b.id}`, { duration: w.dur, align: d.align });
      showTip(e.clientX, e.clientY, d.align === 'end' ? tx('ed.alignEnd') : d.align === 'start' ? tx('ed.alignStart') : tx('ed.alignCenter'));
      return drawLane(d.r);
    }
    if (d.kind === 'marquee') {
      if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return;
      d.moved = true;
      const tl = $('tl').getBoundingClientRect();
      Object.assign(marquee.style, {
        display: 'block',
        left: `${Math.min(d.x0, e.clientX) - tl.left}px`,
        top: `${Math.min(d.y0, e.clientY) - tl.top}px`,
        width: `${Math.abs(e.clientX - d.x0)}px`,
        height: `${Math.abs(e.clientY - d.y0)}px`,
      });
      return;
    }
    if (d.kind === 'fade') {
      const c = d.clip;
      const other = fadesOf(c)[d.which === 'fadeIn' ? 'fadeOut' : 'fadeIn'];
      const v = d.which === 'fadeIn' ? tOf(x) - c.start : c.end - tOf(x);
      const f = Math.max(0, Math.min(c.duration - other, r3(snapFrame(v))));
      draftView.set(c.id, { ...(draftView.get(c.id) ?? {}), [d.which]: f });
      draftOps = [{ op: 'set', path: [...c.jsonPath, d.which], value: f }];
      drawLane(d.r);
      showTip(e.clientX, e.clientY, `${tx(d.which === 'fadeIn' ? 'f.fadeIn' : 'f.fadeOut')} ${f.toFixed(3)} s`);
      void refreshMix(150);
      return;
    }
    if (d.kind === 'xfade') {
      const len = Math.max(0, Math.min(d.max, r3(snapFrame((Math.abs(tOf(x) - d.clip.start) * 2)))));
      draftView.set(d.clip.id, { ...(draftView.get(d.clip.id) ?? {}), crossfade: len });
      draftOps = len > 0 ? [{ op: 'set', path: [...d.clip.jsonPath, 'crossfade'], value: len }] : [{ op: 'delete', path: [...d.clip.jsonPath, 'crossfade'] }];
      drawLane(d.r);
      showTip(e.clientX, e.clientY, len > 0 ? tx('ed.xfadeLen', { s: len.toFixed(3) }) : tx('ed.noXfade'));
      void refreshMix(150);
      return;
    }
    if (d.kind === 'move') {
      if (!d.moved && Math.abs(x - d.x0) < 4) return; // a click is not a move
      d.moved = true;
      const ids = new Set(d.clips.map((c) => c.id));
      const lead = d.clips.reduce((a, b) => (b.start < a.start ? b : a));
      const raw = lead.start + (x - d.x0) / pps;
      // snap the moved clip's start, else its end
      let s = snapTime(raw, ids, e.altKey);
      if (s.at === null) {
        const se = snapTime(raw + lead.duration, ids, e.altKey);
        if (se.at !== null) s = { t: se.t - lead.duration, at: se.at };
      }
      const delta = Math.max(-Math.min(...d.clips.map((c) => c.start)), r3(s.t - lead.start));
      d.delta = delta;
      for (const c of d.clips) draftView.set(c.id, { ...(draftView.get(c.id) ?? {}), dt: delta });
      showSnap(s.at);
      redrawAll();
      showTip(e.clientX, e.clientY, tx(s.at !== null ? 'ed.moveTipSnapped' : 'ed.moveTip', { what: d.clips.length > 1 ? tx('ed.nClips', { n: d.clips.length }) : lead.id, s: r3(lead.start + delta), d: `${delta >= 0 ? '+' : ''}${delta.toFixed(3)}` }));
      return;
    }
    if (d.kind === 'trim') {
      const c = d.clip;
      const s = snapTime(tOf(x), new Set([c.id]), e.altKey);
      if (d.edge === 'end') {
        const delta = Math.max(1 / p.fps - c.duration, r3(s.t - c.end));
        d.delta = delta;
        draftView.set(c.id, { ...(draftView.get(c.id) ?? {}), dEnd: delta });
        showTip(e.clientX, e.clientY, tx('ed.trimEnd', { id: c.id, end: r3(c.end + delta), len: r3(c.duration + delta) }));
      } else {
        const delta = Math.min(c.duration - 1 / p.fps, Math.max(-c.start, r3(s.t - c.start)));
        d.delta = delta;
        draftView.set(c.id, { ...(draftView.get(c.id) ?? {}), dStart: delta });
        showTip(e.clientX, e.clientY, tx('ed.trimStart', { id: c.id, start: r3(c.start + delta), len: r3(c.duration - delta) }));
      }
      showSnap(s.at);
      redrawAll();
      return;
    }
    // a volume point: relative to where it was grabbed (no jump), dB-scaled
    const keys = d.keys;
    const i = d.index;
    const fine = e.shiftKey ? 0.2 : 1;
    let t = keys[i].t;
    if (!e.altKey && (d.timeFree || Math.abs(x - d.x0) > 6)) {
      d.timeFree = true;
      const lo = i > 0 ? keys[i - 1].t : 0;
      const hi = i < keys.length - 1 ? keys[i + 1].t : d.target.dur;
      t = Math.max(lo, Math.min(hi, snapFrame(d.t0 + ((x - d.x0) * fine) / pps)));
      if (i === 0 && d.t0 === 0) t = 0;
    }
    let v = keys[i].v;
    if (!(e.ctrlKey || e.metaKey)) {
      const f = Math.max(0, Math.min(1, d.f0 + ((y - d.y0) * fine) / d.target.h));
      v = fracToGain(f);
      if (!e.shiftKey && Math.abs(dbOf(v)) < 0.35) v = 1; // detent at 0 dB
    }
    if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 3) return;
    d.moved = true;
    keys[i] = { ...keys[i], t, v: r3(v) };
    draftView.set(d.target.key, { ...(draftView.get(d.target.key) ?? {}), volume: { kf: keys } });
    draftOps = pointOps(d);
    drawLane(d.r);
    const film = d.target.clip ? tx('ed.inFilm', { s: r3(d.target.t0 + t) }) : '';
    showTip(e.clientX, e.clientY, `${fmtDb(v)} dB · ${tx(d.target.clip ? 'ed.tipInClip' : 'ed.tipAt', { s: r3(t) })}${film}${e.shiftKey ? tx('ed.tipFine') : ''}${e.altKey ? tx('ed.tipTimeKept') : ''}${e.ctrlKey ? tx('ed.tipLevelKept') : ''}`);
    void refreshMix(150);
  }

  async function onDragEnd(e: PointerEvent) {
    const d = drag;
    drag = null;
    hideTip();
    showSnap(null);
    marquee.style.display = 'none';
    try {
      if (!d || !p) return;
      if (d.kind === 'custom') return await d.end(e);
      if (d.kind === 'tdur' || d.kind === 'talign') {
        const base = [...d.b.jsonPath, 'transitionIn'];
        if (d.kind === 'tdur') {
          if (Math.abs(d.dur - d.dur0) < 1e-6) return void draftView.delete(`tin:${d.b.id}`);
          return await commit([{ op: 'set', path: [...base, 'duration'], value: r3(d.dur) }], tx('h.tinLength', { id: d.b.id }));
        }
        if (!d.moved || d.align === d.align0) return void draftView.delete(`tin:${d.b.id}`);
        return await commit([d.align === 'center' ? { op: 'delete', path: [...base, 'align'] } : { op: 'set', path: [...base, 'align'], value: d.align }], tx('h.tinAlign', { id: d.b.id }));
      }
      if (d.kind === 'marquee') {
        if (!d.moved) {
          selectClips([]);
          return host.seek(Math.round(Math.max(0, tOf(e.clientX - (rows[0]?.lane.getBoundingClientRect().left ?? 0))) * p.fps));
        }
        const xa = Math.min(d.x0, e.clientX);
        const xb = Math.max(d.x0, e.clientX);
        const ya = Math.min(d.y0, e.clientY);
        const yb = Math.max(d.y0, e.clientY);
        const ids = new Set(d.additive ? sel : []);
        for (const r of rows) {
          const rb = r.cv.getBoundingClientRect();
          if (rb.bottom < ya || rb.top > yb) continue;
          const ta = tOf(xa - rb.left);
          const tb = tOf(xb - rb.left);
          for (const c of [...r.track.clips, ...audioIn(r.track)]) if (c.end > ta && c.start < tb) ids.add(c.id);
        }
        selectClips([...ids]);
        return;
      }
      if (d.kind === 'point') {
        if (!d.moved) return drawLane(d.r);
        return await saving(async () => {
          if (!d.src && !d.loc) Object.assign(d, await pointSource(d.target));
          await commit(pointOps(d), d.target.label);
        });
      }
      if (d.kind === 'fade') {
        const v = draftView.get(d.clip.id)?.[d.which];
        if (v === undefined) return;
        return await commit([v > 0 ? { op: 'set', path: [...d.clip.jsonPath, d.which], value: v } : { op: 'delete', path: [...d.clip.jsonPath, d.which] }], tx('h.propOf', { prop: tx(d.which === 'fadeIn' ? 'f.fadeIn' : 'f.fadeOut'), id: d.clip.id }));
      }
      if (d.kind === 'xfade') {
        const len = draftView.get(d.clip.id)?.crossfade;
        if (len === undefined) return;
        return await commit([len > 0 ? { op: 'set', path: [...d.clip.jsonPath, 'crossfade'], value: len } : { op: 'delete', path: [...d.clip.jsonPath, 'crossfade'] }], tx('h.xfade', { id: d.clip.id }));
      }
      if (d.kind === 'move') {
        if (!d.moved || !d.delta) {
          for (const c of d.clips) draftView.delete(c.id);
          return redrawAll();
        }
        return await commit(
          d.clips.map((c) => ({ op: 'shiftTime', path: [...c.jsonPath, 'start'], delta: d.delta })),
          tx('h.move', { what: d.clips.length > 1 ? tx('ed.nClips', { n: d.clips.length }) : d.clips[0].id }),
        );
      }
      if (d.kind === 'trim') {
        if (!d.delta) return redrawAll();
        const c = d.clip;
        const ops: Op[] = [];
        const lenPath = d.src.end !== undefined ? 'end' : 'duration';
        if (d.edge === 'end') {
          if (d.src[lenPath] !== undefined) ops.push({ op: 'shiftTime', path: [...c.jsonPath, lenPath], delta: d.delta });
          else ops.push({ op: 'set', path: [...c.jsonPath, 'duration'], value: r3(c.duration + d.delta) });
        } else {
          ops.push({ op: 'shiftTime', path: [...c.jsonPath, 'start'], delta: d.delta });
          if (lenPath === 'duration') ops.push(d.src.duration !== undefined ? { op: 'shiftTime', path: [...c.jsonPath, 'duration'], delta: -d.delta } : { op: 'set', path: [...c.jsonPath, 'duration'], value: r3(c.duration - d.delta) });
          if (c.type === 'video' || c.type === 'audio' || c.type === 'comp') ops.push({ op: 'set', path: [...c.jsonPath, 'in'], value: r3(Math.max(0, ((d.src.in as number) ?? 0) + d.delta * (c.props.speed ?? 1))) });
        }
        return await commit(ops, tx('h.trim', { id: c.id }));
      }
    } finally {
      // a project held back during the drag, unless the commit above already brought a newer one
      if (pendingProject && !drag) {
        const { np, rev } = pendingProject;
        pendingProject = null;
        await host.applyProject(np, rev);
      }
    }
  }

  function pointMenu(e: MouseEvent, target: EnvTarget, index: number, segment = false) {
    if (!isKeyframed(target.value)) return;
    const keys = target.value.kf.map((k) => ({ ...k }));
    const items: Array<[string, () => void, boolean?]> = [];
    if (!segment) {
      items.push([tx('ed.setPoint'), () => void editPointValue(target, index, e.clientX, e.clientY)]);
      items.push([
        tx('ed.deletePoint'),
        () =>
          void saving(async () => {
            const s = await pointSource(target);
            keys.splice(index, 1);
            s.src?.splice(index, 1);
            const value = keys.length <= 1 ? r3(keys[0]?.v ?? 1) : writtenKeys(keys, s.src, target.dur);
            selPoint = null;
            await commit([{ op: 'set', path: target.path, value, ...(s.loc && s.loc.kind !== 'direct' && s.loc.kind !== 'repeat' ? { mode: 'override' } : {}) }], tx('h.deletePoint', { what: target.label }));
          }),
      ]);
      items.push(['—', () => {}]);
    }
    for (const ez of EASES)
      items.push([tx('ed.curve', { ease: ez }), () => void commit([ez === 'linear' ? { op: 'delete', path: [...target.path, index, 'ease'] } : { op: 'set', path: [...target.path, index, 'ease'], value: ez }], tx('h.curve', { what: target.label })), (keys[index].ease ?? 'linear') === ez]);
    showMenu(e.clientX, e.clientY, items);
  }

  // items: [label, action, current?, command name (data-cmd: for scripts and tests, any language)]
  function showMenu(x: number, y: number, items: Array<[string, () => void, boolean?, string?]>) {
    document.querySelector('.menu')?.remove();
    const m = el('div', 'menu');
    for (const [lbl, fn, cur, cmd] of items) {
      if (lbl === '—') {
        m.append(el('div', 'sep'));
        continue;
      }
      const b = el('button', cur ? 'cur' : '', lbl);
      if (cmd) b.dataset.cmd = cmd;
      b.onclick = () => {
        m.remove();
        fn();
      };
      m.append(b);
    }
    document.body.append(m);
    m.style.left = `${Math.min(x, innerWidth - m.offsetWidth - 8)}px`;
    m.style.top = `${Math.min(y, innerHeight - m.offsetHeight - 8)}px`;
    setTimeout(() => window.addEventListener('pointerdown', (ev) => !m.contains(ev.target as Node) && m.remove(), { once: true }));
  }

  ruler.addEventListener('pointerdown', (e) => {
    if (!p) return;
    const b = ruler.getBoundingClientRect();
    host.seek(Math.round(Math.max(0, tOf(e.clientX - b.left)) * p.fps));
  });

  // ------------------------------------------------------------------ selection, add / delete
  function selectClips(ids: string[]) {
    sel.clear();
    for (const id of ids) sel.add(id);
    selTrack = null;
    selMaster = false;
    redrawAll();
    renderInspector();
    canvasEdit.refresh();
  }
  function selectTrack(i: number) {
    sel.clear();
    selTrack = i;
    selMaster = false;
    redrawAll();
    renderInspector();
    canvasEdit.refresh();
  }
  function selectMaster() {
    sel.clear();
    selTrack = null;
    selMaster = true;
    renderInspector();
  }

  async function deleteSelected() {
    if (selPoint) {
      const r = rows.find((x) => envTargets(x).some((t) => t.key === selPoint!.key));
      const tg = r && envTargets(r).find((t) => t.key === selPoint!.key);
      if (tg && isKeyframed(tg.value)) {
        const keys = tg.value.kf.map((k) => ({ ...k }));
        const index = selPoint.index;
        selPoint = null;
        return saving(async () => {
          const s = await pointSource(tg);
          keys.splice(index, 1);
          s.src?.splice(index, 1);
          const mode = s.loc && s.loc.kind !== 'direct' && s.loc.kind !== 'repeat' ? { mode: 'override' as const } : {};
          await commit([{ op: 'set', path: tg.path, value: keys.length <= 1 ? r3(keys[0]?.v ?? 1) : writtenKeys(keys, s.src, tg.dur), ...mode }], tx('h.deletePoint', { what: tg.label }));
        });
      }
    }
    const cs = [...sel].map(clipById).filter((c): c is RClip => !!c);
    if (!cs.length) return;
    // highest index first within each list, so earlier removals do not shift later ones
    cs.sort((a, b) => (JSON.stringify(a.jsonPath.slice(0, -1)) === JSON.stringify(b.jsonPath.slice(0, -1)) ? (b.jsonPath.at(-1) as number) - (a.jsonPath.at(-1) as number) : 0));
    sel.clear();
    await commit(
      cs.map((c) => ({ op: 'remove', path: c.jsonPath.slice(0, -1), index: c.jsonPath.at(-1) as number })),
      tx('h.delete', { what: cs.length > 1 ? tx('ed.nClips', { n: cs.length }) : cs[0].id }),
    );
  }

  function uniqueId(base: string): string {
    const used = new Set([...allClipsDeep().map((c) => c.id), ...(p?.tracks ?? []).map((t) => t.id)]);
    for (let i = 1; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
  }
  const playT = () => r3((host.frame() / (p?.fps ?? 30)) as number);
  function targetTrack(type: 'visual' | 'audio'): RTrack | undefined {
    if (selTrack !== null && p!.tracks[selTrack]?.type === type) return p!.tracks[selTrack];
    const c = [...sel].map(clipById).find(Boolean);
    if (c && p!.tracks[c.trackIndex]?.type === type && !c.parent) return p!.tracks[c.trackIndex];
    return type === 'visual' ? [...p!.tracks].reverse().find((t) => t.type === 'visual') : p!.tracks.find((t) => t.type === 'audio');
  }
  async function addClip(kind: 'text' | 'color' | 'shape') {
    if (!p) return;
    const t = targetTrack('visual');
    if (!t) return host.toast(tx('ed.needPictureTrack'), true);
    const id = uniqueId(kind);
    const base = { id, type: kind, start: playT(), duration: 3 };
    const value =
      kind === 'text' ? { ...base, text: tx('ed.newText'), fontSize: 72, fontWeight: 700 } : kind === 'color' ? { ...base, color: '#1e293b' } : { ...base, size: [480, 270], fill: '#3bb3a3', radius: 16 };
    await commit([{ op: 'insert', path: ['tracks', t.index, 'clips'], index: t.clips.length, value }], tx('h.add', { what: id }));
    selectClips([id]);
  }
  async function addTrack(type: 'visual' | 'audio') {
    if (!p) return;
    const id = uniqueId(type === 'visual' ? 'picture' : 'audio');
    await commit([{ op: 'insert', path: ['tracks'], index: p.tracks.length, value: { id, type, clips: [] } }], tx('h.addTrack', { id }));
  }
  async function addLyricTrack() {
    if (!p) return;
    const id = uniqueId('lyric');
    const startFrame = host.frame();
    const clip = { id, type: 'lyricMotion', mode: 'layer', lyrics: '[00:00.00]' + tx('ed.lyricText'),
      start: startFrame / p.fps, duration: (p.frameCount - startFrame) / p.fps };
    await commit([{ op: 'insert', path: ['tracks'], index: p.tracks.length,
      value: { id: uniqueId('lyrics'), type: 'visual', label: tx('ed.lyricTrack'), clips: [clip] } }], tx('ed.lyricTrack'));
    selectClips([id]);
  }
  async function addMedia(file: File) {
    if (!p) return;
    try {
      setBusy(1);
      const r = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      const kind: 'video' | 'image' | 'audio' = j.kind;
      const t = targetTrack(kind === 'audio' ? 'audio' : 'visual');
      if (!t) {
        await addTrack(kind === 'audio' ? 'audio' : 'visual');
        return host.toast(tx('ed.savedAddAgain', { src: j.src }));
      }
      const id = uniqueId(kind === 'audio' ? 'sound' : kind);
      await commit([{ op: 'insert', path: ['tracks', t.index, 'clips'], index: t.clips.length, value: { id, type: kind, src: j.src, start: playT(), ...(kind === 'image' ? { duration: 3 } : {}) } }], tx('h.add', { what: j.src }));
      selectClips([id]);
    } catch (e) {
      host.toast(tx('ed.couldNotAdd', { name: file.name, msg: (e as Error).message }), true);
    } finally {
      setBusy(-1);
    }
  }
  $('baddclip').onclick = (e) => {
    const b = (e.target as HTMLElement).getBoundingClientRect();
    showMenu(b.left, b.bottom + 4, [
      [tx('f.text'), () => void addClip('text'), false, 'add-text'],
      [tx('ed.colorClip'), () => void addClip('color'), false, 'add-color'],
      [tx('f.shape'), () => void addClip('shape'), false, 'add-shape'],
      ['—', () => {}],
      [tx('ed.mediaFromDisk'), () => $<HTMLInputElement>('mediafile').click(), false, 'add-media'],
    ]);
  };
  $('baddtrack').onclick = (e) => {
    const b = (e.target as HTMLElement).getBoundingClientRect();
    showMenu(b.left, b.bottom + 4, [
      [tx('ed.pictureTrack'), () => void addTrack('visual'), false, 'add-visual-track'],
      [tx('ed.lyricTrack'), () => void addLyricTrack(), false, 'add-lyric-track'],
      [tx('ed.audioTrack'), () => void addTrack('audio'), false, 'add-audio-track'],
    ]);
  };
  $<HTMLInputElement>('mediafile').onchange = (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void addMedia(f);
    (e.target as HTMLInputElement).value = '';
  };
  $('bmaster').onclick = () => selectMaster();
  $('viewer').addEventListener('dragover', (e) => e.preventDefault());
  $('viewer').addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) void addMedia(f);
  });

  // ------------------------------------------------------------------ inspector
  /** An inspector row; name: the property it edits (data-field, for scripts and tests in any language). */
  function field(lbl: string, input: HTMLElement, unit = '', extra?: HTMLElement, name?: string): HTMLElement {
    const f = el('div', 'field');
    if (name) f.dataset.field = name;
    f.append(el('span', '', lbl), input, extra ?? el('span', 'num', unit));
    return f;
  }
  function numInput(value: number | undefined, step: number, onCommit: (v: number | undefined) => void, placeholder = ''): HTMLInputElement {
    const i = el('input') as HTMLInputElement;
    i.type = 'number';
    i.step = String(step);
    i.placeholder = placeholder;
    if (value !== undefined && Number.isFinite(value)) i.value = String(Math.round(value * 1000) / 1000);
    i.onchange = () => onCommit(i.value === '' ? undefined : parseFloat(i.value));
    return i;
  }
  function textInput(value: string, onCommit: (v: string) => void, multi = false): HTMLInputElement | HTMLTextAreaElement {
    const i = (multi ? el('textarea') : el('input')) as HTMLInputElement;
    i.value = value;
    i.onchange = () => onCommit(i.value);
    return i;
  }
  const setOrDelete = (path: Path, v: unknown): Op => (v === undefined || v === null || (Array.isArray(v) && !v.length) ? { op: 'delete', path } : { op: 'set', path, value: v });

  // ------------------------------------------------------------------ effect library (src/web/fx-ui.ts)
  const fxHost: FxHost = {
    project: () => p,
    playT: () => playT(),
    canvas: host.canvas,
    toast: (m, err) => host.toast(m, err),
    commit,
    sourceOf,
    selectedClip: () => (sel.size === 1 ? (clipById([...sel][0]) ?? null) : null),
    selectedSeam: () => (selSeam ? (clipById(selSeam) ?? null) : null),
    selectSeam: (b) => selectSeam(b),
    uniqueId: (b) => uniqueId(b),
    topVisualTrack: () => p?.tracks.filter((t) => t.type === 'visual').at(-1),
    setLibraryWide: (on) => setLibraryWide(on),
  };
  let library: ReturnType<typeof createLibrary> | null = null;
  // lyric motion clips (src/web/lyric-ui.ts)
  const lyricHost: LyricHost = { project: () => p, playT: () => playT(), seek: (f) => host.seek(f), toast: (m, err) => host.toast(m, err), commit, redraw: () => redrawAll(), rerender: () => renderInspector() };
  // the side panel: Inspector | Library
  for (const [tab, panel] of [
    ['tabinsp', 'insp'],
    ['tablib', 'lib'],
  ] as const) {
    const b = document.getElementById(tab);
    if (!b) continue;
    b.onclick = () => {
      for (const [t2, p2] of [
        ['tabinsp', 'insp'],
        ['tablib', 'lib'],
      ] as const) {
        document.getElementById(t2)?.classList.toggle('on', t2 === tab);
        const el2 = document.getElementById(p2);
        if (el2) el2.hidden = p2 !== panel;
      }
      if (panel === 'lib' && !library) library = createLibrary(fxHost, $('lib'));
      else library?.refresh();
      if (panel !== 'lib') setLibraryWide(false);
    };
  }

  // ------------------------------------------------------------------ layout: editor height, side panel width (remembered)
  interface Layout {
    editorH?: number;
    sideW?: number;
  }
  const loadLayout = (): Layout => {
    try {
      return JSON.parse(localStorage.getItem('ave.layout') ?? '{}');
    } catch {
      return {};
    }
  };
  const saveLayout = (l: Layout) => {
    try {
      localStorage.setItem('ave.layout', JSON.stringify(l));
    } catch {
      /* private window */
    }
  };
  const layout = loadLayout();
  const editorBox = document.getElementById('editor');
  const sideBox = document.getElementById('side');
  const applyLayout = () => {
    if (editorBox && layout.editorH) editorBox.style.height = `${Math.max(220, Math.min(window.innerHeight - 160, layout.editorH))}px`;
    if (sideBox && layout.sideW) sideBox.style.width = `${Math.max(240, Math.min(window.innerWidth - 320, layout.sideW))}px`;
  };
  applyLayout();
  const dragSize = (grip: HTMLElement | null, onMove: (dx: number, dy: number, start: DOMRect) => void, target: HTMLElement | null) => {
    if (!grip || !target) return;
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const x0 = e.clientX;
      const y0 = e.clientY;
      const start = target.getBoundingClientRect();
      grip.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => onMove(ev.clientX - x0, ev.clientY - y0, start);
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        saveLayout(layout);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
    });
  };
  dragSize(
    document.getElementById('edgrip'),
    (_dx, dy, s) => {
      layout.editorH = Math.round(s.height - dy);
      applyLayout();
    },
    editorBox,
  );
  dragSize(
    document.getElementById('sidegrip'),
    (dx, _dy, s) => {
      sideBox?.classList.remove('wide');
      layout.sideW = Math.round(s.width - dx);
      applyLayout();
    },
    sideBox,
  );
  /** The library as a large panel: most of the editor's width, and a taller editor. */
  let wideRestoreH: string | null = null;
  function setLibraryWide(on: boolean): boolean {
    if (!sideBox || !editorBox) return false;
    const was = sideBox.classList.contains('wide');
    if (on === was) return on;
    sideBox.classList.toggle('wide', on);
    if (on) {
      wideRestoreH = editorBox.style.height;
      const h = Math.max(editorBox.getBoundingClientRect().height, Math.round(window.innerHeight * 0.62));
      editorBox.style.height = `${Math.min(window.innerHeight - 160, h)}px`;
    } else if (wideRestoreH !== null) {
      editorBox.style.height = wideRestoreH;
      wideRestoreH = null;
    }
    const b = document.querySelector('.libhead .btn');
    if (b) {
      b.classList.toggle('on', on);
      b.textContent = on ? '⤡' : '⤢';
    }
    return on;
  }

  function renderInspector() {
    // a field being typed in (an HTML clip's text var writes the file while typing) keeps the focus
    // and the caret across the rebuild
    const focused = document.activeElement as HTMLInputElement | null;
    const fkey = focused && insp.contains(focused) ? focused.dataset.fkey : undefined;
    const caret = fkey ? [focused!.selectionStart, focused!.selectionEnd] : null;
    // what was typed while a write was on its way (the file does not have it yet)
    const typed = fkey ? focused!.value : undefined;
    renderInspectorNow();
    if (fkey) {
      const again = insp.querySelector(`[data-fkey="${CSS.escape(fkey)}"]`) as HTMLInputElement | null;
      if (again) {
        if (typed !== undefined && again.value !== typed) {
          again.value = typed;
          again.dispatchEvent(new Event('input')); // written in turn by the field's own (debounced) write
        }
        again.focus();
        if (caret && caret[0] !== null) again.setSelectionRange(caret[0], caret[1] ?? caret[0]);
      }
    }
  }

  function renderInspectorNow() {
    insp.innerHTML = '';
    if (!p) return;
    if (selSeam) {
      const b = clipById(selSeam);
      if (b && b.props.transitionIn) return void insp.append(transitionSection(fxHost, b));
      selSeam = null;
    }
    if (selMaster) return masterInspector();
    if (sel.size > 1) return multiInspector();
    if (sel.size === 1) {
      const c = clipById([...sel][0]);
      if (c) return clipInspector(c);
    }
    if (selTrack !== null && p.tracks[selTrack]) return trackInspector(p.tracks[selTrack]);
    insp.append(
      el('h3', '', tx('side.inspector')),
      el(
        'div',
        'sub',
        tx('ed.inspectorHelp'),
      ),
    );
  }

  function noteFor(path: Path, box: HTMLElement) {
    void sourceOf(path)
      .then((s) => {
        if (s.location.kind !== 'direct') box.append(el('div', 'note src', `${path[path.length - 1]} ${s.location.note}`));
      })
      .catch(() => {});
  }

  /** A field that may be animated: the value at the playhead, plus ◆ (key at playhead) / ◇ (animate). */
  function animField(c: RClip, name: string, lbl: string, unit: string, step: number, def: number, toView = (v: number) => v, fromView = (v: number) => v) {
    const local = playT() - c.start;
    const v = c.props[name];
    const keyed = isKeyframed(v);
    const cur = v === undefined ? def : (evalAnim(v, Math.max(0, Math.min(c.duration, local))) as number);
    const input = numInput(toView(cur), step, (nv) => nv !== undefined && void commit([setAnimOp(c, name, r3(fromView(nv)), host.frame(), p!.fps)], tx('h.propOf', { prop: lbl, id: c.id })));
    const btn = el('button', `btn tbtn key${keyed ? ' on' : ''}`, keyed ? '◆' : '◇');
    btn.title = keyed ? tx('ed.keyedTip', { n: v.kf.length }) : tx('ed.animateTip');
    btn.onclick = () => {
      if (keyed) void commit([setAnimOp(c, name, r3(cur), host.frame(), p!.fps)], tx('h.keyOf', { prop: lbl, id: c.id }));
      else void commit([{ op: 'set', path: [...c.jsonPath, name], value: [{ t: r3(Math.max(0, local)), v: r3(cur) }] }], tx('h.animateOf', { prop: lbl, id: c.id }));
    };
    btn.oncontextmenu = (e) => {
      e.preventDefault();
      if (!keyed) return;
      const i = v.kf.findIndex((k: Key) => Math.abs(k.t - local) < 0.5 / p!.fps);
      if (i < 0) return host.toast(tx('ed.noKeyHere'));
      void commit([v.kf.length <= 1 ? { op: 'set', path: [...c.jsonPath, name], value: r3(cur) } : { op: 'remove', path: [...c.jsonPath, name], index: i }], tx('h.removeKey', { prop: lbl }));
    };
    return field(lbl, input, '', (() => {
      const w = el('span', 'unitkey');
      w.append(el('span', 'num', unit), btn);
      return w;
    })());
  }

  function clipInspector(c: RClip) {
    const base = c.jsonPath;
    insp.append(el('h3', '', c.id), el('div', 'sub', `${typeText(c.type)} · ${c.start.toFixed(2)}–${c.end.toFixed(2)} s${c.parent ? tx('ed.inGroup', { id: c.parent }) : ''}`));
    // timing
    const st = el('section');
    st.append(el('div', 'label', tx('f.timing')));
    st.append(field(tx('f.start'), numInput(c.start, 1 / p!.fps, (v) => v !== undefined && void commit([{ op: 'shiftTime', path: [...base, 'start'], delta: r3(v - c.start) }], tx('h.move', { what: c.id }))), 's'));
    st.append(
      field(
        tx('f.duration'),
        numInput(c.duration, 1 / p!.fps, (v) => {
          if (v === undefined) return;
          void saving(async () => {
            const s = await sourceOf([...base, 'end']).catch(() => ({ value: undefined }));
            await commit([s.value !== undefined ? { op: 'shiftTime', path: [...base, 'end'], delta: r3(v - c.duration) } : { op: 'set', path: [...base, 'duration'], value: r3(v) }], tx('h.length', { id: c.id }));
          });
        }),
        's',
      ),
    );
    insp.append(st);
    if (c.props.transitionIn) {
      const tin = c.props.transitionIn as Record<string, unknown>;
      const b2 = el('button', 'btn', tx('ed.tinButton', { type: String(tin.type), s: String(tin.duration) }));
      b2.onclick = () => selectSeam(c);
      insp.append(b2);
    }
    if (c.type === 'adjustment') {
      const ad = el('section');
      ad.append(el('div', 'label', tx('f.adjustment')), el('div', 'note', tx('ed.adjustmentHelp')));
      ad.append(animField(c, 'opacity', tx('f.opacity'), '%', 1, 1, (v) => v * 100, (v) => Math.max(0, Math.min(1, v / 100))));
      insp.append(ad);
    }
    if (c.type !== 'audio' && c.type !== 'adjustment') {
      const tr = el('section');
      tr.append(el('div', 'label', tx('f.transform')));
      const pos = (c.props.position === undefined ? [p!.width / 2, p!.height / 2] : evalAnim(c.props.position, Math.max(0, playT() - c.start))) as number[];
      const posSet = (i: number) => (v: number | undefined) => {
        if (v === undefined) return;
        const nv = [...pos];
        nv[i] = Math.round(v);
        void commit([setAnimOp(c, 'position', nv, host.frame(), p!.fps)], tx('h.propOf', { prop: tx('f.position'), id: c.id }));
      };
      const xy = el('span', 'pair');
      xy.append(numInput(pos[0], 1, posSet(0)), numInput(pos[1], 1, posSet(1)));
      tr.append(field(tx('f.position'), xy, 'px'));
      if (typeof (c.props.scale ?? 1) === 'number' || isKeyframed(c.props.scale)) tr.append(animField(c, 'scale', tx('f.scale'), '×', 0.01, 1));
      tr.append(animField(c, 'rotation', tx('f.rotation'), '°', 1, 0));
      tr.append(animField(c, 'opacity', tx('f.opacity'), '%', 1, 1, (v) => v * 100, (v) => Math.max(0, Math.min(1, v / 100))));
      insp.append(tr);
    }
    const ty = el('section');
    if (c.type === 'text') {
      ty.append(el('div', 'label', tx('f.text')));
      if (typeof c.props.text === 'string') ty.append(field(tx('f.text'), textInput(c.props.text, (v) => void commit([{ op: 'set', path: [...base, 'text'], value: v }], tx('h.propOf', { prop: tx('f.text'), id: c.id })), true) as HTMLElement));
      else ty.append(el('div', 'note', tx('ed.richText')));
      ty.append(field(tx('f.fontSize'), numInput(c.props.fontSize ?? 64, 1, (v) => v && void commit([{ op: 'set', path: [...base, 'fontSize'], value: v }], tx('h.propOf', { prop: tx('f.fontSize'), id: c.id }))), 'px'));
      ty.append(field(tx('f.weight'), numInput(typeof c.props.fontWeight === 'number' ? c.props.fontWeight : 600, 100, (v) => v && void commit([{ op: 'set', path: [...base, 'fontWeight'], value: v }], tx('h.propOf', { prop: tx('f.weight'), id: c.id }))), ''));
      if (typeof c.props.color === 'string' || c.props.color === undefined) ty.append(field(tx('f.color'), colorInput(c.props.color ?? '#ffffff', (v) => void commit([{ op: 'set', path: [...base, 'color'], value: v }], tx('h.propOf', { prop: tx('f.color'), id: c.id }))), ''));
    } else if (c.type === 'color' && typeof c.props.color === 'string') {
      ty.append(el('div', 'label', tx('f.color')), field(tx('f.color'), colorInput(c.props.color, (v) => void commit([{ op: 'set', path: [...base, 'color'], value: v }], tx('h.propOf', { prop: tx('f.color'), id: c.id }))), ''));
    } else if (c.type === 'shape') {
      ty.append(el('div', 'label', tx('f.shape')));
      if (typeof c.props.fill === 'string') ty.append(field(tx('f.fill'), colorInput(c.props.fill, (v) => void commit([{ op: 'set', path: [...base, 'fill'], value: v }], tx('h.propOf', { prop: tx('f.fill'), id: c.id }))), ''));
      const sz = el('span', 'pair');
      const size = c.size ?? [100, 100];
      sz.append(
        numInput(size[0], 1, (v) => v && void commit([{ op: 'set', path: [...base, 'size'], value: [v, size[1]] }], tx('h.propOf', { prop: tx('f.size'), id: c.id }))),
        numInput(size[1], 1, (v) => v && void commit([{ op: 'set', path: [...base, 'size'], value: [size[0], v] }], tx('h.propOf', { prop: tx('f.size'), id: c.id }))),
      );
      ty.append(field(tx('f.size'), sz, 'px'));
    } else if (c.type === 'video' || c.type === 'image' || c.type === 'comp') {
      ty.append(el('div', 'label', tx('f.media')), el('div', 'note', String(c.props.src ?? '')));
      const fit = el('select') as HTMLSelectElement;
      for (const f of ['cover', 'contain', 'fill', 'none'] as const) {
        const o = el('option', '', tx(FIT_KEYS[f])) as HTMLOptionElement;
        o.value = f;
        o.selected = (c.props.fit ?? 'cover') === f;
        fit.append(o);
      }
      fit.onchange = () => void commit([{ op: 'set', path: [...base, 'fit'], value: fit.value }], tx('h.propOf', { prop: tx('f.fit'), id: c.id }));
      ty.append(field(tx('f.fit'), fit, ''));
    } else if (isLyric(c)) {
      ty.append(lyricSection(lyricHost, c, field));
    } else if (c.type === 'module') {
      ty.append(el('div', 'label', tx('f.moduleParams')));
      for (const [k, v] of Object.entries((c.props.params ?? {}) as Record<string, unknown>)) {
        if (typeof v === 'number') ty.append(field(k, numInput(v, 0.1, (nv) => nv !== undefined && void commit([{ op: 'set', path: [...base, 'params', k], value: nv }], tx('h.propOf', { prop: k, id: c.id }))), ''));
        else if (typeof v === 'string') ty.append(field(k, (/^#[0-9a-f]{3,8}$/i.test(v) ? colorInput(v, (nv) => void commit([{ op: 'set', path: [...base, 'params', k], value: nv }], tx('h.propOf', { prop: k, id: c.id }))) : textInput(v, (nv) => void commit([{ op: 'set', path: [...base, 'params', k], value: nv }], tx('h.propOf', { prop: k, id: c.id })))) as HTMLElement, ''));
        else ty.append(field(k, el('span', 'num', isKeyframed(v as any) ? tx('ed.animated') : JSON.stringify(v).slice(0, 24)), ''));
      }
    }
    if (ty.childNodes.length) insp.append(ty);
    if (c.type === 'html') insp.append(htmlVarsSection(fxHost, c));
    if (reg().clipTypes.get(c.type)?.track === 'visual') insp.append(effectsSection(fxHost, c));
    if (audible(c)) audioSections(c);
    const del = el('button', 'btn danger', tx('ed.deleteClip'));
    del.onclick = () => void deleteSelected();
    insp.append(el('section'), del);
  }

  function colorInput(value: string, onCommit: (v: string) => void): HTMLElement {
    const w = el('span', 'pair');
    const pick = el('input') as HTMLInputElement;
    pick.type = 'color';
    pick.value = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff';
    const txt = el('input') as HTMLInputElement;
    txt.value = value;
    pick.onchange = () => onCommit(pick.value);
    txt.onchange = () => onCommit(txt.value);
    w.append(pick, txt);
    return w;
  }

  function audioSections(c: RClip) {
    const base = c.jsonPath;
    const s1 = el('section');
    s1.append(el('div', 'label', tx('f.sound')));
    const vol = c.props.volume ?? 1;
    if (isKeyframed(vol)) s1.append(field(tx('f.volume'), el('span', 'num', tx('ed.curvePoints', { n: vol.kf.length })), '', undefined, 'volume'), el('div', 'note', tx('ed.shapeOnClip')));
    else s1.append(field(tx('f.volume'), numInput(r3(dbOf(vol as number)), 0.5, (v) => void commit([{ op: 'set', path: [...base, 'volume'], value: r3(Math.pow(10, (v ?? 0) / 20)) }], tx('h.volume', { id: c.id }))), 'dB', undefined, 'volume'));
    const pan = c.props.pan;
    s1.append(field(tx('f.pan'), numInput(pan === undefined || isKeyframed(pan) ? undefined : pan, 0.05, (v) => void commit([setOrDelete([...base, 'pan'], v === 0 ? undefined : v)], tx('h.pan', { id: c.id })), tx('ed.panCenter')), '−1…1'));
    s1.append(field(tx('f.fadeIn'), numInput(c.props.fadeIn, 0.05, (v) => void commit([setOrDelete([...base, 'fadeIn'], v || undefined)], tx('h.propOf', { prop: tx('f.fadeIn'), id: c.id })), '0'), 's'));
    s1.append(field(tx('f.fadeOut'), numInput(c.props.fadeOut, 0.05, (v) => void commit([setOrDelete([...base, 'fadeOut'], v || undefined)], tx('h.propOf', { prop: tx('f.fadeOut'), id: c.id })), '0'), 's'));
    if (c.type === 'audio') s1.append(field(tx('f.crossfade'), numInput(c.props.crossfade, 0.05, (v) => void commit([setOrDelete([...base, 'crossfade'], v || undefined)], tx('h.xfade', { id: c.id })), tx('ed.none')), 's'));
    noteFor([...base, 'volume'], s1);
    insp.append(s1, eqSection((c.props.eq ?? []) as EqBand[], [...base, 'eq'], tx('h.eq', { id: c.id })));
  }

  function multiInspector() {
    const cs = [...sel].map(clipById).filter((c): c is RClip => !!c);
    insp.append(el('h3', '', tx('ed.nClips', { n: cs.length })), el('div', 'sub', cs.slice(0, 8).map((c) => c.id).join(', ') + (cs.length > 8 ? ', …' : '')));
    const s = el('section');
    s.append(el('div', 'label', tx('f.together')));
    const sounds = cs.filter(audible);
    if (sounds.length) {
      const g = numInput(undefined, 0.5, (v) => {
        if (!v) return;
        const k = Math.pow(10, v / 20);
        void commit(
          sounds.map((c) => {
            const vol = c.props.volume ?? 1;
            const value = isKeyframed(vol) ? null : r3((vol as number) * k);
            return value !== null ? { op: 'set', path: [...c.jsonPath, 'volume'], value } : { op: 'set', path: [...c.jsonPath, 'volume'], value: vol.kf.map((q: Key<number>) => ({ t: r3(q.t), v: r3(q.v * k), ...(q.ease !== 'linear' ? { ease: q.ease } : {}) })) };
          }),
          tx('h.gainOn', { db: `${v > 0 ? '+' : ''}${v}`, n: sounds.length }),
        );
      }, '+/− dB');
      s.append(field(tx('f.gain'), g, 'dB'), el('div', 'note', tx('ed.gainHelp', { n: sounds.length })));
    }
    s.append(field(tx('f.moveBy'), numInput(undefined, 1 / p!.fps, (v) => v && void commit(cs.map((c) => ({ op: 'shiftTime', path: [...c.jsonPath, 'start'], delta: v })), tx('h.move', { what: tx('ed.nClips', { n: cs.length }) })), '± s'), 's'));
    const del = el('button', 'btn danger', tx('ed.deleteN', { n: cs.length }));
    del.onclick = () => void deleteSelected();
    insp.append(s, del);
  }

  function masterInspector() {
    insp.append(el('h3', '', tx('f.masterOutput')), el('div', 'sub', tx('ed.masterHelp')));
    const m = (p as any).master ?? {};
    const s = el('section');
    const sel2 = el('select') as HTMLSelectElement;
    const opts: Array<[string, number | null]> = [[tx('ed.loudOff'), null], [tx('ed.loud14'), -14], [tx('ed.loud16'), -16], [tx('ed.loud23'), -23]];
    for (const [lbl, v] of opts) {
      const o = el('option', '', lbl) as HTMLOptionElement;
      o.value = String(v);
      o.selected = (m.loudness ?? null) === v;
      sel2.append(o);
    }
    if (m.loudness !== undefined && !opts.some((o) => o[1] === m.loudness)) {
      const o = el('option', '', `${m.loudness} LUFS`) as HTMLOptionElement;
      o.value = String(m.loudness);
      o.selected = true;
      sel2.append(o);
    }
    sel2.onchange = () => void commit([sel2.value === 'null' ? { op: 'delete', path: ['audio', 'loudness'] } : { op: 'set', path: ['audio', 'loudness'], value: parseFloat(sel2.value) }], tx('h.masterLoudness'));
    s.append(el('div', 'label', tx('f.loudness')), field(tx('f.target'), sel2, ''));
    s.append(field(tx('f.custom'), numInput(m.loudness, 0.5, (v) => void commit([setOrDelete(['audio', 'loudness'], v)], tx('h.masterLoudness')), 'LUFS'), 'LUFS'));
    s.append(field(tx('f.truePeak'), numInput(m.truePeakMode ? m.ceilingDb : undefined, 0.5, (v) => void commit([setOrDelete(['audio', 'truePeak'], v)], tx('h.truePeak')), m.loudness !== undefined ? tx('ed.tpDefault') : tx('ed.off')), 'dBTP'));
    const lim = el('input') as HTMLInputElement;
    lim.type = 'checkbox';
    lim.checked = m.limiter !== false;
    lim.onchange = () => void commit([lim.checked ? { op: 'delete', path: ['audio', 'limiter'] } : { op: 'set', path: ['audio', 'limiter'], value: false }], tx(lim.checked ? 'h.limiterOn' : 'h.limiterOff'));
    const lw = el('label', 'toggle');
    lw.append(lim, document.createTextNode(tx('ed.limiterToggle')));
    s.append(lw);
    if (mix) s.append(el('div', 'note', tx('ed.loudNow', { i: String(mix.integrated ?? '—'), tp: String(mix.truePeakDb ?? '—') })));
    insp.append(s);
  }

  function trackInspector(t: RTrack) {
    insp.append(el('h3', '', t.id), el('div', 'sub', tx(t.type === 'audio' ? 'ed.audioTrackChain' : 'ed.visualTrackChain')));
    const base: Path = ['tracks', t.index];
    if (hasAudio(t)) {
      insp.append(eqSection((t.mix?.eq ?? []) as EqBand[], [...base, 'eq'], tx('h.eq', { id: t.id })));
      const comp = t.mix?.compressor;
      const sc = el('section');
      const head = el('div', 'label');
      const on = el('label', 'toggle');
      const cb = el('input') as HTMLInputElement;
      cb.type = 'checkbox';
      cb.checked = !!comp && !comp.bypass;
      cb.onchange = () => void commit([cb.checked ? { op: 'set', path: [...base, 'compressor'], value: { ...(comp ?? { threshold: -18, ratio: 3 }), bypass: undefined } } : comp ? { op: 'set', path: [...base, 'compressor', 'bypass'], value: true } : { op: 'delete', path: [...base, 'compressor'] }], tx('h.propOf', { prop: tx('f.compressor'), id: t.id }));
      on.append(cb, document.createTextNode(tx('ed.on')));
      head.append(el('span', '', tx('f.compressor')), on);
      sc.append(head);
      const cset = (k: string, v: number | undefined) => void commit([setOrDelete([...base, 'compressor', k], v)], tx('h.propOf', { prop: `${tx('f.compressor')} ${k}`, id: t.id }));
      const cv = { threshold: -18, ratio: 3, attack: 10, release: 150, knee: 6, makeup: 0, ...(comp ?? {}) };
      if (comp) {
        sc.append(field(tx('f.threshold'), numInput(cv.threshold, 1, (v) => cset('threshold', v)), 'dB'), field(tx('f.ratio'), numInput(cv.ratio, 0.5, (v) => cset('ratio', v)), ': 1'), field(tx('f.attack'), numInput(cv.attack, 1, (v) => cset('attack', v)), 'ms'), field(tx('f.release'), numInput(cv.release, 10, (v) => cset('release', v)), 'ms'), field(tx('f.knee'), numInput(cv.knee, 1, (v) => cset('knee', v)), 'dB'), field(tx('f.makeup'), numInput(cv.makeup, 0.5, (v) => cset('makeup', v)), 'dB'));
        const info = mix?.trackInfo[t.id];
        if (info) sc.append(el('div', 'note', tx('ed.compWorks', { db: info.compressorMaxDb.toFixed(1) })));
      }
      insp.append(sc);
      const duck = t.mix?.duck;
      const sd = el('section');
      const dh = el('div', 'label');
      const don = el('label', 'toggle');
      const dcb = el('input') as HTMLInputElement;
      dcb.type = 'checkbox';
      dcb.checked = !!duck && !duck.bypass;
      const others = p!.tracks.filter((o) => o.id !== t.id && hasAudio(o)).sort((x, y) => (x.type === 'audio' ? 0 : 1) - (y.type === 'audio' ? 0 : 1));
      dcb.disabled = !others.length;
      dcb.onchange = () => void commit([dcb.checked ? { op: 'set', path: [...base, 'duck'], value: { ...(duck ?? { under: others[0]?.id, amount: -12 }), bypass: undefined } } : duck ? { op: 'set', path: [...base, 'duck', 'bypass'], value: true } : { op: 'delete', path: [...base, 'duck'] }], tx('h.propOf', { prop: tx('f.ducking'), id: t.id }));
      don.append(dcb, document.createTextNode(tx('ed.on')));
      dh.append(el('span', '', tx('f.ducking')), don);
      sd.append(dh);
      if (duck) {
        const s2 = el('select') as HTMLSelectElement;
        for (const o of others) {
          const opt = el('option', '', o.id) as HTMLOptionElement;
          opt.value = o.id;
          opt.selected = (Array.isArray(duck.under) ? duck.under : [duck.under]).includes(o.id);
          s2.append(opt);
        }
        s2.onchange = () => void commit([{ op: 'set', path: [...base, 'duck', 'under'], value: s2.value }], tx('h.propOf', { prop: tx('f.under'), id: t.id }));
        const dset = (k: string, v: number | undefined) => void commit([setOrDelete([...base, 'duck', k], v)], tx('h.propOf', { prop: `${tx('f.ducking')} ${k}`, id: t.id }));
        const dv = { amount: -12, threshold: -40, attack: 0.08, release: 0.5, ...duck };
        sd.append(field(tx('f.under'), s2), field(tx('f.amount'), numInput(dv.amount, 1, (v) => dset('amount', v)), 'dB'), field(tx('f.threshold'), numInput(dv.threshold, 1, (v) => dset('threshold', v)), 'dBFS'), field(tx('f.attack'), numInput(dv.attack, 0.01, (v) => dset('attack', v)), 's'), field(tx('f.release'), numInput(dv.release, 0.05, (v) => dset('release', v)), 's'));
        const info = mix?.trackInfo[t.id];
        if (info) sd.append(el('div', 'note', tx('ed.duckWorks', { db: info.duckMaxDb.toFixed(1) })));
      } else sd.append(el('div', 'note', tx('ed.duckHelp')));
      insp.append(sd);
    }
    const del = el('button', 'btn danger', t.clips.length ? tx('ed.deleteTrackBtnClips', { n: t.clips.length }) : tx('ed.deleteTrackBtn'));
    del.onclick = () => void commit([{ op: 'remove', path: ['tracks'], index: t.index }], tx('h.deleteTrack', { id: t.id }));
    insp.append(el('section'), del);
  }

  function eqSection(bands: EqBand[], path: Path, lbl: string): HTMLElement {
    const s = el('section');
    const head = el('div', 'label');
    const add = el('button', 'btn', tx('ed.addBand'));
    add.onclick = () => void commit([{ op: 'set', path, value: [...bands, { type: 'peak', freq: 1000, gain: 0, q: 1 }] }], lbl);
    head.append(el('span', '', tx('f.eq')), add);
    s.append(head);
    const cv = el('canvas', 'eqcv') as HTMLCanvasElement;
    s.append(cv);
    requestAnimationFrame(() => drawEq(cv, bands));
    bands.forEach((b, i) => {
      const row = el('div', `band${b.bypass ? ' bypass' : ''}`);
      const type = el('select') as HTMLSelectElement;
      for (const tp of ['highpass', 'lowpass', 'lowshelf', 'highshelf', 'peak'] as const) {
        const o = el('option', '', tx(EQ_KEYS[tp])) as HTMLOptionElement;
        o.value = tp;
        o.selected = tp === b.type;
        type.append(o);
      }
      const upd = (patch: Partial<EqBand>) => {
        const next = bands.map((x, j) => (j === i ? { ...x, ...patch } : x)).map((x) => (x.type === 'highpass' || x.type === 'lowpass' ? { type: x.type, freq: x.freq, ...(x.q ? { q: x.q } : {}), ...(x.bypass ? { bypass: true } : {}) } : x));
        void commit([{ op: 'set', path, value: next }], lbl);
      };
      type.onchange = () => upd({ type: type.value as EqBand['type'], ...(type.value === 'highpass' || type.value === 'lowpass' ? {} : { gain: b.gain ?? 0 }) });
      const f = numInput(b.freq, 10, (v) => v && upd({ freq: v }));
      f.title = tx('ed.freqTip');
      const g = numInput(b.gain, 0.5, (v) => upd({ gain: v ?? 0 }), b.type === 'highpass' || b.type === 'lowpass' ? '—' : '0');
      g.title = tx('ed.gainTip');
      g.disabled = b.type === 'highpass' || b.type === 'lowpass';
      const q = numInput(b.q, 0.1, (v) => upd({ q: v }), 'Q');
      q.title = 'Q';
      const x = el('button', 'btn tbtn', '×');
      x.title = tx('ed.bandRemoveTip');
      x.onclick = (e) => void commit([{ op: 'set', path, value: e.altKey ? bands.map((y, j) => (j === i ? { ...y, bypass: !y.bypass || undefined } : y)) : bands.filter((_, j) => j !== i) }], lbl);
      row.append(type, f, g, q, x);
      s.append(row);
    });
    if (!bands.length) s.append(el('div', 'note', tx('ed.noEq')));
    return s;
  }

  function drawEq(cv: HTMLCanvasElement, bands: EqBand[]) {
    const g = sizeCanvas(cv);
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    const fx = (f: number) => (Math.log10(f / 20) / Math.log10(1000)) * W;
    const dy = (d: number) => H / 2 - (d / 24) * (H / 2);
    g.strokeStyle = '#252a33';
    for (const f of [100, 1000, 10000]) {
      g.beginPath();
      g.moveTo(fx(f), 0);
      g.lineTo(fx(f), H);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(0, dy(0));
    g.lineTo(W, dy(0));
    g.stroke();
    g.fillStyle = '#6b7383';
    g.font = '9px "Cascadia Mono", Consolas, monospace';
    g.fillText('100', fx(100) + 2, H - 3);
    g.fillText('1k', fx(1000) + 2, H - 3);
    g.fillText('10k', fx(10000) + 2, H - 3);
    g.strokeStyle = '#3bb3a3';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const y = dy(Math.max(-24, Math.min(24, eqResponseDb(bands, 20 * Math.pow(1000, x / W)))));
      x === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
  }

  // ------------------------------------------------------------------ the picture
  const canvasEdit = attachCanvasEditing(host.canvas, {
    project: () => p,
    frame: () => host.frame(),
    layout: (f) => host.layout(f),
    clipById,
    selected: () => [...sel],
    select: (ids) => selectClips(ids),
    commit,
    toast: host.toast,
    preview: (ops) => {
      const o = ops[0] as any;
      const v = o?.value;
      const shown = Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v ? JSON.stringify(v.v ?? v) : String(v);
      $('frameinfo').textContent = `${String(o?.path?.at(-1) === 'v' ? o.path.at(-3) : o?.path?.at(-1))}: ${shown}`;
    },
  });

  const notesUI = attachNotesUI({
    project: () => p,
    frame: () => host.frame(),
    seek: (f) => host.seek(f),
    toast: (msg, err) => host.toast(msg, err),
    layout: (f) => host.layout(f),
    selectClips,
    canvas: host.canvas,
  });

  // ------------------------------------------------------------------ keys
  $('bundo').onclick = () => void history('undo');
  $('bredo').onclick = () => void history('redo');
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      void history(e.shiftKey ? 'redo' : 'undo');
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      void history('redo');
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (sel.size || selPoint) {
        e.preventDefault();
        void deleteSelected();
      }
    } else if (e.key === 'Escape') {
      selPoint = null;
      selectClips([]);
    }
  });
  new ResizeObserver(() => {
    if (!p) return;
    const w = Math.max(100, rowsBox.clientWidth - HEAD);
    const wasFit = Math.abs(pps - fitPps) < 1e-6;
    fitPps = w / Math.max(0.5, p.duration);
    if (wasFit || pps < fitPps) pps = fitPps;
    syncScrollbar();
    redrawAll();
    canvasEdit.refresh();
  }).observe(rowsBox);
  void fetch('/api/history')
    .then((r) => r.json())
    .then(setHistory)
    .catch(() => {});

  // ------------------------------------------------------------------ WebCodecs MP4 export button
  const exportBtn = document.getElementById('bexport') as HTMLButtonElement | null;
  let exportAbort: AbortController | null = null;
  if (exportBtn) {
    exportBtn.onclick = async () => {
      if (exportAbort) {
        exportAbort.abort();
        return;
      }
      const proj = host.project();
      if (!proj) {
        host.toast(tx('export.noProject'), true);
        return;
      }
      if (projectHasHtmlClips(proj)) {
        host.toast(HTML_CLIP_EXPORT_NOTICE, true);
        return;
      }
      if (!host.renderExactFrame) {
        host.toast(tx('export.noRenderer'), true);
        return;
      }
      const savedFrame = host.frame();
      exportAbort = new AbortController();
      const origText = exportBtn.textContent || tx('export.mp4');
      exportBtn.textContent = tx('export.progressStart');
      try {
        const blob = await exportProjectWebCodecs({
          project: proj,
          renderFrame: host.renderExactFrame,
          audioBuffer: host.audioBuffer?.() ?? null,
          signal: exportAbort.signal,
          onProgress: (pg) => {
            const pct = Math.min(99, Math.round(pg.fraction * 100));
            exportBtn.textContent = tx('export.progressCancel', { pct });
          },
        });
        const baseName = ($('pfile').textContent || 'export').replace(/^.*[/\\]/, '').replace(/\.json$/i, '') || 'export';
        downloadMp4Blob(blob, `${baseName}.mp4`);
        host.toast(tx('export.done', { file: `${baseName}.mp4`, mb: (blob.size / (1024 * 1024)).toFixed(2) }));
      } catch (e: any) {
        if (e?.name === 'AbortError') {
          host.toast(tx('export.cancelled'));
        } else {
          host.toast(String(e?.message ?? e), true);
        }
      } finally {
        exportAbort = null;
        exportBtn.textContent = origText;
        host.seek(savedFrame);
      }
    };
  }

  return {
    rebuild() {
      draftView.clear();
      draftOps = [];
      rebuild();
      notesUI.rebuild();
      void refreshMix();
    },
    tick() {
      updatePlayhead();
      updateMeters();
      notesUI.tick();
      if (p && host.isPlaying()) {
        const x = xOf(host.frame() / p.fps);
        if (x > laneWidth() - 40) hscroll.scrollLeft = Math.max(0, (host.frame() / p.fps) * pps - 40);
      } else canvasEdit.refresh();
    },
    notes: notesUI,
    get mix() {
      return mix;
    },
    get monitor() {
      return { solo: [...solo], mute: [...monMute] };
    },
    get busy() {
      return busy > 0;
    },
    get selection() {
      return [...sel];
    },
    toggleSolo(id: string) {
      solo.has(id) ? solo.delete(id) : solo.add(id);
      rows.length = 0;
      rebuild();
      monitorChanged();
    },
    selectClips,
    selectTrack,
    selectMaster,
    commit,
    refreshMix,
    /** for tests: canvas-local position of a clip's volume point (lane-relative pixels) */
    pointPos(clipId: string, index: number) {
      for (const r of rows)
        for (const tg of envTargets(r))
          if (tg.key === clipId && isKeyframed(tg.value)) {
            const k = tg.value.kf[index];
            const b = r.cv.getBoundingClientRect();
            return { x: b.left + xOf(tg.t0 + k.t), y: b.top + tg.top + gainToFrac(k.v) * tg.h };
          }
      return null;
    },
    /** for tests: page position of a clip's volume line at clip-local time t */
    linePos(clipId: string, t: number) {
      for (const r of rows)
        for (const tg of envTargets(r))
          if (tg.key === clipId) {
            const b = r.cv.getBoundingClientRect();
            return { x: b.left + xOf(tg.t0 + t), y: b.top + tg.top + gainToFrac(evalAnim(tg.value, t) as number) * tg.h };
          }
      return null;
    },
    /** for tests: page rect of a clip in the timeline */
    clipRect(clipId: string) {
      for (const r of rows) {
        const c = [...r.track.clips, ...audioIn(r.track)].find((x) => x.id === clipId);
        if (!c) continue;
        const b = r.cv.getBoundingClientRect();
        const bd = bands(r);
        const audioBand = r.track.type === 'audio' || (c.type === 'audio' && bd.audH > 0);
        const top = audioBand ? bd.audTop : bd.clipTop;
        const h = audioBand ? bd.audH : bd.clipH;
        return { left: b.left + xOf(c.start), right: b.left + xOf(c.end), top: b.top + top, bottom: b.top + top + h };
      }
      return null;
    },
  };
}
