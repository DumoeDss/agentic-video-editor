// The editing half of the preview page: zoomable timeline, audio clips with waveforms, volume
// envelopes and fade handles, track channel strips (fader, pan, mute, solo, meters), an inspector
// for EQ / compressor / ducking / crossfades, undo/redo. Every change is sent to the server as an
// edit of the project file (src/server/editor.ts); what you hear is the server's mix of the same
// project (plus the edit being dragged and monitor-only solo/mute), i.e. exactly what render writes.
import { evalAnim, isKeyframed } from '../core/anim.ts';
import { eqResponseDb, type EqBand } from '../core/dsp.ts';
import type { AnimV, Key, RClip, RProject, RTrack } from '../core/types.ts';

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

type Selection = { kind: 'clip'; clip: RClip } | { kind: 'track'; index: number } | null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const dbOf = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity);
const fmtDb = (g: number) => (g <= 0 ? '−∞' : `${dbOf(g) >= 0 ? '+' : ''}${dbOf(g).toFixed(1)}`);
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const EASES = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'easeInOutSine', 'hold'];

/** Gain ↔ vertical position: 0 dB at 25 % from the top, +6 dB at the top, silence at the bottom. */
function gainToFrac(g: number): number {
  const d = dbOf(g);
  if (!Number.isFinite(d) || d <= -60) return 1;
  if (d >= 0) return Math.max(0, 0.25 * (1 - Math.min(d, 6) / 6));
  return 0.25 + 0.75 * Math.pow(-d / 60, 0.6);
}
function fracToGain(f: number): number {
  if (f >= 0.999) return 0;
  if (f <= 0.25) return Math.pow(10, (6 * (1 - f / 0.25)) / 20);
  const d = -60 * Math.pow((f - 0.25) / 0.75, 1 / 0.6);
  return Math.pow(10, d / 20);
}

export function createEditorUI(host: EditorHost) {
  // ------------------------------------------------------------------ state
  let p: RProject | null = null;
  let pps = 0; // pixels per second (0 = fit the film on first build)
  let fitPps = 50;
  let scrollX = 0; // seconds at the left edge of the lanes
  let sel: Selection = null;
  const solo = new Set<string>();
  const monMute = new Set<string>();
  const tall = new Set<string>();
  let mix: MixInfo | null = null;
  let mixSeq = 0;
  const peaks = new Map<string, { rate: number; min: number[]; max: number[] } | 'loading'>();
  /** props shown while a drag is in progress (clip id or "track:<i>" -> overrides) */
  const draftView = new Map<string, Record<string, any>>();
  let draftOps: Op[] = [];
  const rows: Array<{ track: RTrack; row: HTMLElement; lane: HTMLElement; cv: HTMLCanvasElement; meter?: HTMLElement; fader?: HTMLInputElement; db?: HTMLElement; pan?: HTMLInputElement }> = [];
  const rowsBox = $('rows');
  const ruler = $<HTMLCanvasElement>('rulercv');
  const hscroll = $('hscroll');
  const playhead = $('playhead');
  const insp = $('insp');

  // ------------------------------------------------------------------ server
  async function post(url: string, body: unknown): Promise<any> {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { status: r.status, issues: j.issues });
    return j;
  }

  /** Commit edit ops to the file. */
  async function commit(ops: Op[], label: string): Promise<void> {
    draftOps = [];
    try {
      const j = await post('/api/edit', { ops, label });
      setHistory(j.history);
      for (const n of j.notes ?? []) host.toast(n);
      if (j.project) await host.applyProject(j.project, j.rev);
      else draftView.clear(), redrawAll();
    } catch (e: any) {
      draftView.clear();
      host.toast(e.status === 409 ? `${e.message} — reloaded` : `not saved: ${e.message}`, true);
      if (e.status === 409) await host.reloadProject();
      else redrawAll(), void refreshMix();
    }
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
    u.title = h.undo ? `undo “${h.undo}” (Ctrl+Z)` : 'nothing to undo';
    r.title = h.redo ? `redo “${h.redo}” (Ctrl+Shift+Z)` : 'nothing to redo';
  }

  async function history(dir: 'undo' | 'redo') {
    try {
      const j = await post(`/api/${dir}`, {});
      setHistory(j.history);
      host.toast(`${dir === 'undo' ? 'undone' : 'redone'}: ${j.label}`);
      if (j.project) await host.applyProject(j.project, j.rev);
    } catch (e: any) {
      host.toast(e.message, true);
    }
  }

  let mixTimer: ReturnType<typeof setTimeout> | undefined;
  /** Ask the server for the mix of what the editor shows (debounced while dragging). */
  function refreshMix(delay = 0): Promise<void> {
    clearTimeout(mixTimer);
    return new Promise((resolve) => {
      mixTimer = setTimeout(async () => {
        const seq = ++mixSeq;
        try {
          const j: MixInfo = await post('/api/mix', { draft: draftOps, monitor: { solo: [...solo], mute: [...monMute] } });
          if (seq !== mixSeq) return resolve();
          mix = j;
          if (j.wav) {
            const buf = await (await fetch(j.wav)).arrayBuffer();
            const audio = await host.audioContext().decodeAudioData(buf);
            if (seq === mixSeq) host.setMix(audio);
          } else host.setMix(null);
          updateMeters();
          if (sel) renderInspector();
        } catch (e) {
          console.warn('mix failed', e);
        }
        resolve();
      }, delay);
    });
  }

  // ------------------------------------------------------------------ geometry
  const laneWidth = () => rows[0]?.lane.clientWidth ?? Math.max(100, rowsBox.clientWidth - 224);
  const xOf = (t: number) => (t - scrollX) * pps;
  const tOf = (x: number) => scrollX + x / pps;
  const snap = (t: number) => (p ? Math.round(t * p.fps) / p.fps : t);

  function setZoom(next: number, anchorX = laneWidth() / 2) {
    if (!p) return;
    const t = tOf(anchorX);
    pps = Math.max(fitPps, Math.min(800, next));
    scrollX = Math.max(0, Math.min(p.duration - laneWidth() / pps, t - anchorX / pps));
    if (scrollX < 0 || pps === fitPps) scrollX = 0;
    $<HTMLInputElement>('zoom').value = String(Math.round((Math.log(pps / fitPps) / Math.log(800 / fitPps)) * 1000) || 0);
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
    setZoom(fitPps * Math.pow(800 / fitPps, v));
  });
  $('bfit').onclick = () => setZoom(fitPps);
  $('tl').addEventListener(
    'wheel',
    (e) => {
      if (!p) return;
      const r = rows[0]?.lane.getBoundingClientRect();
      if (e.ctrlKey) {
        e.preventDefault();
        setZoom(pps * Math.pow(1.0015, -e.deltaY), r ? e.clientX - r.left : undefined);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        hscroll.scrollLeft += e.deltaX || e.deltaY;
      }
    },
    { passive: false },
  );

  // ------------------------------------------------------------------ build
  function trackOrder(pr: RProject): RTrack[] {
    const vis = pr.tracks.filter((t) => t.type === 'visual').reverse();
    return [...vis, ...pr.tracks.filter((t) => t.type === 'audio')];
  }
  const hasAudio = (t: RTrack) => t.type === 'audio' || t.clips.some((c) => (c.type === 'video' && p!.assets[c.asset!]?.hasAudio) || c.children?.some((k) => k.type === 'audio'));

  function rebuild() {
    p = host.project();
    rowsBox.innerHTML = '';
    rows.length = 0;
    if (!p) return;
    const w = Math.max(100, rowsBox.clientWidth - 224);
    fitPps = w / Math.max(0.5, p.duration);
    if (pps < fitPps) pps = fitPps;
    if (sel?.kind === 'clip') {
      const id = sel.clip.id;
      const found = allTrackClips().find((c) => c.id === id);
      sel = found ? { kind: 'clip', clip: found } : null;
    } else if (sel?.kind === 'track' && !p.tracks[sel.index]) sel = null;
    for (const t of trackOrder(p)) buildRow(t);
    syncScrollbar();
    redrawAll();
    renderInspector();
    void loadPeaks();
  }

  function allTrackClips(): RClip[] {
    const out: RClip[] = [];
    for (const t of p?.tracks ?? []) for (const c of t.clips) out.push(c, ...(c.children ?? []));
    return out;
  }

  function buildRow(t: RTrack) {
    const audioRow = t.type === 'audio';
    const row = el('div', `row ${audioRow ? 'audio' : 'visual'}${tall.has(t.id) ? ' tall' : ''}`);
    const head = el('div', 'head');
    const name = el('div', 'tname');
    name.append(el('i', '', audioRow ? '♪' : '▭'), el('span', '', t.id));
    name.title = `track ${t.index} "${t.id}" (${t.type})`;
    const btns = el('div', 'tbtns');
    const entry: (typeof rows)[number] = { track: t, row, lane: el('div', 'lane'), cv: el('canvas') };
    if (hasAudio(t)) {
      const m = el('button', `btn tbtn mute${t.muted ? ' on' : ''}`, 'M');
      m.title = t.muted ? 'muted in the project file — the render is silent; click to unmute (written to the file)' : 'mute in the project file (the render will be silent; written to the file)';
      m.onclick = (e) => {
        e.stopPropagation();
        void commit([t.muted ? { op: 'delete', path: ['tracks', t.index, 'muted'] } : { op: 'set', path: ['tracks', t.index, 'muted'], value: true }], `${t.muted ? 'unmute' : 'mute'} ${t.id}`);
      };
      const s = el('button', `btn tbtn solo${solo.has(t.id) ? ' on' : ''}`, 'S');
      s.title = 'solo — monitoring only: not saved, the render is unaffected';
      s.onclick = (e) => {
        e.stopPropagation();
        solo.has(t.id) ? solo.delete(t.id) : solo.add(t.id);
        s.classList.toggle('on', solo.has(t.id));
        monitorChanged();
      };
      const mm = el('button', `btn tbtn mon${monMute.has(t.id) ? ' on' : ''}`, '◌');
      mm.title = 'silence while listening — monitoring only: not saved, the render is unaffected';
      mm.onclick = (e) => {
        e.stopPropagation();
        monMute.has(t.id) ? monMute.delete(t.id) : monMute.add(t.id);
        mm.classList.toggle('on', monMute.has(t.id));
        monitorChanged();
      };
      const fx = el('button', `btn tbtn fx${t.mix?.eq?.length || t.mix?.compressor || t.mix?.duck ? ' on' : ''}`, 'fx');
      fx.title = 'EQ, compressor, ducking of this track';
      fx.onclick = (e) => {
        e.stopPropagation();
        select({ kind: 'track', index: t.index });
      };
      const au = el('button', `btn tbtn${tall.has(t.id) ? ' on' : ''}`, '∿');
      au.title = 'show the track volume curve (automation, project time)';
      au.onclick = (e) => {
        e.stopPropagation();
        tall.has(t.id) ? tall.delete(t.id) : tall.add(t.id);
        rebuild();
      };
      btns.append(m, s, mm, fx, ...(audioRow ? [au] : []));
      if (audioRow) {
        const strip = el('div', 'strip');
        const fader = el('input', 'slider') as HTMLInputElement;
        fader.type = 'range';
        fader.min = '0';
        fader.max = '1000';
        const automated = isKeyframed(t.volume);
        fader.disabled = automated;
        fader.title = automated ? 'the track volume is automated: edit its curve (∿)' : 'track volume (written to the file)';
        const v0 = automated ? 1 : (t.volume as number);
        fader.value = String(Math.round((1 - gainToFrac(v0)) * 1000));
        const db = el('span', 'db', automated ? 'auto' : fmtDb(v0));
        fader.oninput = () => {
          const g = r3(fracToGain(1 - parseInt(fader.value, 10) / 1000));
          db.textContent = fmtDb(g);
          draftOps = [{ op: 'set', path: ['tracks', t.index, 'volume'], value: g }];
          void refreshMix(150);
        };
        fader.onchange = () => void commit([{ op: 'set', path: ['tracks', t.index, 'volume'], value: r3(fracToGain(1 - parseInt(fader.value, 10) / 1000)) }], `volume of ${t.id}`);
        fader.ondblclick = () => void commit([{ op: 'set', path: ['tracks', t.index, 'volume'], value: 1 }], `reset volume of ${t.id}`);
        const pan = el('input', 'slider pan') as HTMLInputElement;
        pan.type = 'range';
        pan.min = '-100';
        pan.max = '100';
        const panAuto = t.mix?.pan !== undefined && isKeyframed(t.mix.pan);
        pan.disabled = panAuto;
        pan.value = String(Math.round(((t.mix?.pan !== undefined && !panAuto ? (t.mix.pan as number) : 0) as number) * 100));
        pan.title = `pan ${pan.value} (double-click: center)`;
        pan.onchange = () => void commit([{ op: 'set', path: ['tracks', t.index, 'pan'], value: parseInt(pan.value, 10) / 100 }], `pan of ${t.id}`);
        pan.ondblclick = () => void commit([{ op: 'delete', path: ['tracks', t.index, 'pan'] }], `center ${t.id}`);
        const meter = el('div', 'meter');
        meter.append(el('i'));
        strip.append(fader, pan, meter);
        Object.assign(entry, { fader, db, pan, meter });
        const dbRow = el('div', '');
        head.append(name, btns, strip);
        void dbRow;
        name.append(db);
        db.style.marginLeft = 'auto';
      } else head.append(name, btns);
    } else head.append(name, btns);
    head.onclick = () => select({ kind: 'track', index: t.index });
    entry.lane.append(entry.cv);
    row.append(head, entry.lane);
    rowsBox.append(row);
    rows.push(entry);
    attachLane(entry);
  }

  function monitorChanged() {
    const active = solo.size + monMute.size > 0;
    const chip = $('monchip');
    chip.classList.toggle('show', active);
    chip.textContent = active ? `Monitoring: ${[...solo].map((s) => `solo ${s}`).concat([...monMute].map((m) => `silence ${m}`)).join(', ')} — not saved, render unaffected` : '';
    void refreshMix();
  }

  async function loadPeaks() {
    if (!p) return;
    const ids = new Set<string>();
    for (const c of allTrackClips()) if (c.asset && p.assets[c.asset]?.hasAudio && (c.type === 'audio' || c.type === 'video')) ids.add(c.asset);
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
    for (const r of rows) drawLane(r);
    updatePlayhead();
  }

  function drawRuler() {
    const g = sizeCanvas(ruler);
    const w = ruler.clientWidth;
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60];
    const step = steps.find((s) => s * pps >= 64) ?? 60;
    g.font = '10px "Cascadia Mono", Consolas, monospace';
    g.fillStyle = '#6b7383';
    g.strokeStyle = '#313744';
    for (let t = Math.floor(scrollX / step) * step; t <= tOf(w); t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      g.beginPath();
      g.moveTo(x, 12);
      g.lineTo(x, 22);
      g.stroke();
      const m = Math.floor(t / 60);
      const s = t - m * 60;
      g.fillText(step < 1 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`, x + 3, 10);
    }
    // markers / beats
    for (const [name, at] of Object.entries((p as any).timing?.markers ?? {})) {
      const x = xOf(at as number);
      if (x < 0 || x > w) continue;
      g.fillStyle = '#e3a23b';
      g.fillRect(x, 14, 1, 8);
      g.fillText(`@${name}`, x + 3, 21);
    }
  }

  const COLORS: Record<string, string> = { video: '#3c6fb4', image: '#4f8a46', text: '#a7843a', color: '#6c5aa6', gradient: '#6c5aa6', shape: '#a2507a', group: '#56637a', module: '#2f7f86', comp: '#56637a', path: '#8a6a3a' };

  function volumeOf(c: RClip): AnimV<number> {
    return (draftView.get(c.id)?.volume ?? c.props.volume ?? 1) as AnimV<number>;
  }
  function fadesOf(c: RClip): { fadeIn: number; fadeOut: number } {
    const d = draftView.get(c.id) ?? {};
    return { fadeIn: d.fadeIn ?? c.props.fadeIn ?? 0, fadeOut: d.fadeOut ?? c.props.fadeOut ?? 0 };
  }

  function drawLane(r: (typeof rows)[number]) {
    const g = sizeCanvas(r.cv);
    const W = r.cv.clientWidth;
    const H = r.cv.clientHeight;
    const t = r.track;
    const env = t.type === 'audio';
    const clipH = tall.has(t.id) ? H - 36 : H;
    for (const c of t.clips) {
      const x0 = xOf(c.start);
      const x1 = xOf(c.end);
      if (x1 < -2 || x0 > W + 2) continue;
      const isSel = sel?.kind === 'clip' && sel.clip.id === c.id;
      const top = 3;
      const h = clipH - 6;
      g.save();
      g.beginPath();
      g.roundRect(x0 + 0.5, top + 0.5, Math.max(1, x1 - x0 - 1), h, 4);
      if (env) {
        g.fillStyle = t.muted ? 'rgba(59,179,163,.06)' : 'rgba(59,179,163,.14)';
        g.fill();
        g.clip();
        drawWave(g, c, x0, x1, top, h);
        drawFades(g, c, x0, x1, top, h);
        drawEnvelope(g, volumeOf(c), (lt) => xOf(c.start + lt), c.duration, top, h, '#e6e8ec', isSel || hover?.clip === c);
        g.restore();
        g.strokeStyle = isSel ? '#6aa8ff' : 'rgba(59,179,163,.6)';
        g.lineWidth = isSel ? 1.5 : 1;
        g.beginPath();
        g.roundRect(x0 + 0.5, top + 0.5, Math.max(1, x1 - x0 - 1), h, 4);
        g.stroke();
        if (c.props.crossfade) {
          const cx = xOf(c.start);
          const half = (c.props.crossfade / 2) * pps;
          g.fillStyle = 'rgba(106,168,255,.18)';
          g.fillRect(cx - half, top, half * 2, h);
        }
      } else {
        g.fillStyle = COLORS[c.type] ?? '#56637a';
        g.globalAlpha = (t as any).hidden ? 0.35 : 0.85;
        g.fill();
        g.globalAlpha = 1;
        if (isSel) {
          g.strokeStyle = '#6aa8ff';
          g.lineWidth = 1.5;
          g.stroke();
        }
        if (c.type === 'video' && p!.assets[c.asset!]?.hasAudio && x1 - x0 > 40) drawWave(g, c, x0, x1, top + h * 0.45, h * 0.55, 'rgba(255,255,255,.35)');
        g.restore();
      }
      if (x1 - x0 > 30) {
        g.save();
        g.beginPath();
        g.rect(x0, 0, x1 - x0 - 4, H);
        g.clip();
        g.font = '11px "Segoe UI", system-ui, sans-serif';
        g.fillStyle = env ? '#cfeee9' : '#f1f3f6';
        g.fillText(c.label ?? c.id, Math.max(x0, 0) + 6, top + 13);
        g.restore();
      }
    }
    if (tall.has(t.id)) {
      // the track's own volume curve (project time)
      g.fillStyle = '#101317';
      g.fillRect(0, H - 34, W, 34);
      g.fillStyle = '#6b7383';
      g.font = '10px "Segoe UI", system-ui, sans-serif';
      g.fillText('track volume', 6, H - 24);
      const tv = (draftView.get(`track:${t.index}`)?.volume ?? t.volume) as AnimV<number>;
      drawEnvelope(g, tv, (pt) => xOf(pt), p!.duration, H - 33, 31, '#e3a23b', true);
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
    const xs = Math.max(0, Math.floor(x0));
    const xe = Math.min(g.canvas.width, Math.ceil(x1));
    for (let x = xs; x < xe; x++) {
      const lt0 = tOf(x) - c.start;
      const lt1 = tOf(x + 1) - c.start;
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
      const fx = xOf(c.start + fadeIn);
      g.beginPath();
      g.moveTo(x0, top);
      g.lineTo(fx, top);
      g.lineTo(x0, top + h);
      g.closePath();
      g.fill();
    }
    if (fadeOut > 0) {
      const fx = xOf(c.end - fadeOut);
      g.beginPath();
      g.moveTo(x1, top);
      g.lineTo(fx, top);
      g.lineTo(x1, top + h);
      g.closePath();
      g.fill();
    }
    // corner handles
    g.fillStyle = '#e6e8ec';
    for (const hx of [xOf(c.start + fadeIn), xOf(c.end - fadeOut)]) g.fillRect(hx - 3, top, 6, 6);
  }

  function drawEnvelope(g: CanvasRenderingContext2D, v: AnimV<number>, xAt: (t: number) => number, dur: number, top: number, h: number, color: string, points: boolean) {
    g.beginPath();
    const xa = Math.max(xAt(0), 0);
    const xb = Math.min(xAt(dur), g.canvas.width);
    for (let x = xa; x <= xb; x += 2) {
      const lt = ((x - xAt(0)) / (xAt(dur) - xAt(0) || 1)) * dur;
      const y = top + gainToFrac(evalAnim(v, lt) as number) * h;
      x === xa ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    // a dark halo keeps the line readable over the waveform
    g.strokeStyle = 'rgba(8,10,13,.55)';
    g.lineWidth = 3.5;
    g.stroke();
    g.strokeStyle = color;
    g.lineWidth = 1.5;
    g.stroke();
    if (points && isKeyframed(v)) {
      for (const k of v.kf) {
        const x = xAt(k.t);
        const y = top + gainToFrac(k.v) * h;
        g.fillStyle = '#0d0f13';
        g.beginPath();
        g.arc(x, y, 3.5, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = color;
        g.stroke();
      }
    }
  }

  function updatePlayhead() {
    if (!p) return;
    const t = host.frame() / p.fps;
    const x = xOf(t);
    const W = laneWidth();
    playhead.style.display = x < 0 || x > W ? 'none' : 'block';
    playhead.style.left = `${224 + x}px`;
    playhead.style.top = '22px';
    playhead.style.bottom = '12px';
  }

  // ------------------------------------------------------------------ meters
  function updateMeters() {
    if (!p || !mix || mix.silent) return;
    const t = host.frame() / p.fps;
    const w = Math.min(mix.master.peak.length - 1, Math.max(0, Math.floor(t * mix.meterRate)));
    const frac = (db: number) => Math.max(0, Math.min(1, (db + 60) / 60));
    for (const r of rows) {
      const m = mix.tracks[r.track.id];
      if (!r.meter) continue;
      const bar = r.meter.firstElementChild as HTMLElement;
      const v = m ? m.peak[w] : -120;
      bar.style.height = `${frac(v) * 100}%`;
      bar.style.setProperty('--h', `${r.meter.clientHeight}px`);
    }
    const mm = $('mmeter').firstElementChild as HTMLElement;
    mm.style.width = `${frac(mix.master.peak[w]) * 100}%`;
    const st = mix.master.shortTerm[w];
    $('mshort').textContent = `S ${st > -70 ? st.toFixed(1) : '—'}`;
    $('mint').textContent = `I ${mix.integrated !== null ? mix.integrated.toFixed(1) : '—'} LUFS`;
    const lim = mix.master.limiterDb[w] ?? 0;
    $('mlim').classList.toggle('on', lim > 0.1);
    $('mlim').title = lim > 0.1 ? `the master limiter reduces peaks by ${lim.toFixed(1)} dB here` : 'the master limiter is not working here';
  }

  // ------------------------------------------------------------------ interaction
  let hover: { clip?: RClip } | null = null;
  type Drag =
    | { kind: 'point'; target: EnvTarget; index: number; keys: Key<number>[]; src: unknown[] | null; loc: { kind: string; note?: string } | null }
    | { kind: 'fade'; clip: RClip; which: 'fadeIn' | 'fadeOut' }
    | { kind: 'seek' };
  interface EnvTarget {
    /** expanded path of the volume field */
    path: Path;
    /** id in draftView */
    key: string;
    /** time of local 0 on the timeline, length */
    t0: number;
    dur: number;
    top: number;
    h: number;
    value: AnimV<number>;
    label: string;
  }
  let drag: Drag | null = null;

  function envTargets(r: (typeof rows)[number]): EnvTarget[] {
    const t = r.track;
    if (t.type !== 'audio') return [];
    const H = r.cv.clientHeight;
    const clipH = tall.has(t.id) ? H - 36 : H;
    const out: EnvTarget[] = t.clips.map((c) => ({ path: [...c.jsonPath, 'volume'], key: c.id, t0: c.start, dur: c.duration, top: 3, h: clipH - 6, value: volumeOf(c), label: `volume of ${c.id}` }));
    if (tall.has(t.id)) out.push({ path: ['tracks', t.index, 'volume'], key: `track:${t.index}`, t0: 0, dur: p!.duration, top: H - 33, h: 31, value: (draftView.get(`track:${t.index}`)?.volume ?? t.volume) as AnimV<number>, label: `track volume of ${t.id}` });
    return out;
  }

  function hitPoint(r: (typeof rows)[number], x: number, y: number): { target: EnvTarget; index: number } | null {
    for (const tg of envTargets(r)) {
      if (!isKeyframed(tg.value)) continue;
      const i = tg.value.kf.findIndex((k) => Math.hypot(xOf(tg.t0 + k.t) - x, tg.top + gainToFrac(k.v) * tg.h - y) <= 6);
      if (i >= 0) return { target: tg, index: i };
    }
    return null;
  }
  function hitLine(r: (typeof rows)[number], x: number, y: number): { target: EnvTarget; t: number } | null {
    for (const tg of envTargets(r)) {
      const lt = tOf(x) - tg.t0;
      if (lt < 0 || lt > tg.dur) continue;
      const ly = tg.top + gainToFrac(evalAnim(tg.value, lt) as number) * tg.h;
      if (Math.abs(ly - y) <= 5) return { target: tg, t: lt };
    }
    return null;
  }
  function clipAt(r: (typeof rows)[number], x: number): RClip | undefined {
    const t = tOf(x);
    return [...r.track.clips].reverse().find((c) => t >= c.start && t < c.end);
  }

  /** Keyframes of a volume as plain objects for writing (from the source text, keeping "end-0.5" forms). */
  function writtenKeys(keys: Key<number>[], src: unknown[] | null, dur: number): unknown[] {
    return keys.map((k, i) => {
      const s = src?.[i] as any;
      const t = typeof s?.t === 'string' && /^end/.test(s.t) ? (r3(dur - k.t) > 0 ? `end-${r3(dur - k.t)}` : 'end') : r3(k.t);
      return { t, v: r3(k.v), ...(k.ease && k.ease !== 'linear' ? { ease: k.ease } : s?.ease ? { ease: s.ease } : {}) };
    });
  }

  async function beginPointDrag(target: EnvTarget, index: number, keys: Key<number>[]) {
    drag = { kind: 'point', target, index, keys, src: null, loc: null };
    const d = drag;
    try {
      const s = await sourceOf(target.path);
      d.src = Array.isArray(s.value) ? (s.value as unknown[]) : null;
      d.loc = s.location;
    } catch {
      /* keep numbers */
    }
  }

  function pointOps(d: Extract<Drag, { kind: 'point' }>): Op[] {
    const value = writtenKeys(d.keys, d.src, d.target.dur);
    // a curve from a style/constant becomes the clip's own (the shared value stays as it is)
    const mode = d.loc && d.loc.kind !== 'direct' && d.loc.kind !== 'repeat' ? 'override' : undefined;
    return [{ op: 'set', path: d.target.path, value, ...(mode ? { mode } : {}) }];
  }

  function attachLane(r: (typeof rows)[number]) {
    const cv = r.cv;
    const local = (e: PointerEvent | MouseEvent) => {
      const b = cv.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    cv.addEventListener('pointermove', (e) => {
      const { x, y } = local(e);
      if (drag) return onDragMove(r, x, y, e);
      const c = clipAt(r, x);
      if (hover?.clip !== c) {
        hover = { clip: c };
        drawLane(r);
      }
      const onPoint = hitPoint(r, x, y);
      const onLine = !onPoint && hitLine(r, x, y);
      const onFade = c && r.track.type === 'audio' && y < 12 && fadeHandleAt(c, x);
      cv.style.cursor = onPoint ? 'grab' : onFade ? 'ew-resize' : onLine ? 'copy' : c ? 'pointer' : 'default';
      cv.title = onPoint ? 'drag to move · right-click: delete / curve' : onLine ? 'click to add a volume point' : onFade ? 'drag to change the fade' : '';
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
        void beginPointDrag(pt.target, pt.index, pt.target.value.kf.map((k) => ({ ...k })));
        return;
      }
      const c = clipAt(r, x);
      if (c && r.track.type === 'audio' && y < 12) {
        const which = fadeHandleAt(c, x);
        if (which) {
          drag = { kind: 'fade', clip: c, which };
          select({ kind: 'clip', clip: c });
          return;
        }
      }
      const ln = hitLine(r, x, y);
      if (ln) {
        // add a point on the line and drag it
        const tg = ln.target;
        const cur = evalAnim(tg.value, ln.t) as number;
        let keys: Key<number>[];
        let idx: number;
        const t = snap(ln.t);
        if (isKeyframed(tg.value)) {
          keys = tg.value.kf.map((k) => ({ ...k }));
          idx = keys.findIndex((k) => k.t > t);
          if (idx < 0) idx = keys.length;
          keys.splice(idx, 0, { t, v: cur, ease: 'linear' });
        } else {
          const v0 = tg.value as number;
          keys = [{ t: 0, v: v0, ease: 'linear' }, { t, v: cur, ease: 'linear' }, { t: tg.dur, v: v0, ease: 'linear' }];
          idx = 1;
        }
        void beginPointDrag(tg, idx, keys).then(() => {
          // a new curve: the last point is written as "end" so it follows the clip's length
          if (drag?.kind === 'point' && !isKeyframed(tg.value)) drag.src = [{ t: 0 }, { t: 0 }, { t: 'end' }];
          else if (drag?.kind === 'point' && drag.src) drag.src.splice(idx, 0, { t: 0 });
        });
        draftView.set(tg.key, { ...(draftView.get(tg.key) ?? {}), volume: { kf: keys } });
        drawLane(r);
        return;
      }
      if (c) select({ kind: 'clip', clip: c });
      drag = { kind: 'seek' };
      host.seek(Math.round(tOf(x) * p.fps));
    });
    cv.addEventListener('pointerup', () => void onDragEnd(r));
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
    });
  }

  function fadeHandleAt(c: RClip, x: number): 'fadeIn' | 'fadeOut' | null {
    const { fadeIn, fadeOut } = fadesOf(c);
    if (Math.abs(x - xOf(c.start + fadeIn)) <= 6) return 'fadeIn';
    if (Math.abs(x - xOf(c.end - fadeOut)) <= 6) return 'fadeOut';
    return null;
  }

  function onDragMove(r: (typeof rows)[number], x: number, y: number, e: PointerEvent) {
    if (!drag || !p) return;
    if (drag.kind === 'seek') {
      host.seek(Math.round(Math.max(0, tOf(x)) * p.fps));
      return;
    }
    if (drag.kind === 'fade') {
      const c = drag.clip;
      const other = fadesOf(c)[drag.which === 'fadeIn' ? 'fadeOut' : 'fadeIn'];
      const v = drag.which === 'fadeIn' ? tOf(x) - c.start : c.end - tOf(x);
      const f = Math.max(0, Math.min(c.duration - other, r3(snap(v))));
      draftView.set(c.id, { ...(draftView.get(c.id) ?? {}), [drag.which]: f });
      draftOps = [{ op: 'set', path: [...c.jsonPath, drag.which], value: f }];
      drawLane(r);
      void refreshMix(150);
      return;
    }
    const d = drag;
    const keys = d.keys;
    const i = d.index;
    const lo = i > 0 ? keys[i - 1].t : 0;
    const hi = i < keys.length - 1 ? keys[i + 1].t : d.target.dur;
    let t = snap(tOf(x) - d.target.t0);
    t = Math.max(lo, Math.min(hi, t));
    if (i === 0 && keys[i].t === 0) t = 0;
    let v = fracToGain(Math.max(0, Math.min(1, (y - d.target.top) / d.target.h)));
    if (e.shiftKey) t = keys[i].t; // Shift: only the level
    if (Math.abs(dbOf(v)) < 0.4) v = 1; // detent at 0 dB
    keys[i] = { ...keys[i], t, v: r3(v) };
    draftView.set(d.target.key, { ...(draftView.get(d.target.key) ?? {}), volume: { kf: keys } });
    draftOps = pointOps(d);
    drawLane(r);
    cvTip(r, `${d.target.label}: ${fmtDb(v)} dB at ${r3(d.target.t0 + t)} s`);
    void refreshMix(150);
  }

  function cvTip(r: (typeof rows)[number], text: string) {
    r.cv.title = text;
    $('frameinfo').textContent = text;
  }

  async function onDragEnd(r: (typeof rows)[number]) {
    const d = drag;
    drag = null;
    if (!d || d.kind === 'seek') return;
    if (d.kind === 'fade') {
      const v = draftView.get(d.clip.id)?.[d.which];
      if (v === undefined) return;
      await commit([v > 0 ? { op: 'set', path: [...d.clip.jsonPath, d.which], value: v } : { op: 'delete', path: [...d.clip.jsonPath, d.which] }], `${d.which === 'fadeIn' ? 'fade in' : 'fade out'} of ${d.clip.id}`);
      return;
    }
    if (!draftView.has(d.target.key)) return;
    await commit(pointOps(d), d.target.label);
    void r;
  }

  function pointMenu(e: MouseEvent, target: EnvTarget, index: number, segment = false) {
    if (!isKeyframed(target.value)) return;
    const keys = target.value.kf.map((k) => ({ ...k }));
    const items: Array<[string, () => void, boolean?]> = [];
    if (!segment) {
      items.push([
        'Delete point',
        () => {
          keys.splice(index, 1);
          void (async () => {
            const s = await sourceOf(target.path).catch(() => null);
            const src = Array.isArray(s?.value) ? (s!.value as unknown[]) : null;
            src?.splice(index, 1);
            const value = keys.length <= 1 ? r3(keys[0]?.v ?? 1) : writtenKeys(keys, src, target.dur);
            await commit([{ op: 'set', path: target.path, value }], `delete a point of ${target.label}`);
          })();
        },
      ]);
      items.push(['—', () => {}]);
    }
    for (const ez of EASES)
      items.push([
        `Curve: ${ez}`,
        () => {
          void commit([ez === 'linear' ? { op: 'delete', path: [...target.path, index, 'ease'] } : { op: 'set', path: [...target.path, index, 'ease'], value: ez }], `curve of ${target.label}`);
        },
        (keys[index].ease ?? 'linear') === ez,
      ]);
    showMenu(e.clientX, e.clientY, items);
  }

  function showMenu(x: number, y: number, items: Array<[string, () => void, boolean?]>) {
    document.querySelector('.menu')?.remove();
    const m = el('div', 'menu');
    for (const [label, fn, cur] of items) {
      if (label === '—') {
        m.append(el('div', 'sep'));
        continue;
      }
      const b = el('button', cur ? 'cur' : '', label);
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

  // ------------------------------------------------------------------ inspector
  function select(s: Selection) {
    sel = s;
    redrawAll();
    renderInspector();
  }

  function field(label: string, input: HTMLElement, unit = ''): HTMLElement {
    const f = el('div', 'field');
    f.append(el('span', '', label), input, el('span', 'num', unit));
    return f;
  }
  function numInput(value: number | undefined, step: number, onCommit: (v: number | undefined) => void, placeholder = ''): HTMLInputElement {
    const i = el('input') as HTMLInputElement;
    i.type = 'number';
    i.step = String(step);
    i.placeholder = placeholder;
    if (value !== undefined) i.value = String(value);
    i.onchange = () => onCommit(i.value === '' ? undefined : parseFloat(i.value));
    return i;
  }
  function setOrDelete(path: Path, v: unknown): Op {
    return v === undefined || v === null || (Array.isArray(v) && !v.length) ? { op: 'delete', path } : { op: 'set', path, value: v };
  }

  function renderInspector() {
    insp.innerHTML = '';
    if (!p || !sel) {
      insp.append(el('h3', '', 'Mixer'), el('div', 'sub', 'Select an audio clip or a track to edit its sound. Drag the line on an audio clip to shape its volume; click the line to add a point; right-click a point to delete it or change its curve; drag the top corners for fades.'));
      return;
    }
    if (sel.kind === 'clip') return clipInspector(sel.clip);
    return trackInspector(p.tracks[sel.index]);
  }

  function noteFor(path: Path, box: HTMLElement) {
    void sourceOf(path)
      .then((s) => {
        if (s.location.kind !== 'direct') box.append(el('div', 'note src', `${path[path.length - 1]} ${s.location.note}`));
      })
      .catch(() => {});
  }

  function clipInspector(c: RClip) {
    const audible = c.type === 'audio' || (c.type === 'video' && p!.assets[c.asset!]?.hasAudio);
    insp.append(el('h3', '', c.id), el('div', 'sub', `${c.type} · ${c.start.toFixed(2)}–${c.end.toFixed(2)} s`));
    if (!audible) {
      insp.append(el('div', 'note', 'This clip has no sound. Picture properties come with the next editor update; edit them in the file for now.'));
      return;
    }
    const base = c.jsonPath;
    const s1 = el('section');
    s1.append(el('div', 'label', 'Level'));
    const vol = c.props.volume ?? 1;
    if (isKeyframed(vol)) s1.append(field('Volume', el('span', 'num', `curve, ${vol.kf.length} points`)), el('div', 'note', 'Shape it on the clip: drag points, click the line to add one, right-click to delete or change the curve.'));
    else s1.append(field('Volume', numInput(r3(dbOf(vol as number)), 0.5, (v) => void commit([{ op: 'set', path: [...base, 'volume'], value: r3(Math.pow(10, (v ?? 0) / 20)) }], `volume of ${c.id}`)), 'dB'));
    const pan = c.props.pan;
    s1.append(field('Pan', numInput(pan === undefined || isKeyframed(pan) ? undefined : pan, 0.05, (v) => void commit([setOrDelete([...base, 'pan'], v === 0 ? undefined : v)], `pan of ${c.id}`), '0 = center'), '−1…1'));
    s1.append(field('Fade in', numInput(c.props.fadeIn, 0.05, (v) => void commit([setOrDelete([...base, 'fadeIn'], v || undefined)], `fade in of ${c.id}`), '0'), 's'));
    s1.append(field('Fade out', numInput(c.props.fadeOut, 0.05, (v) => void commit([setOrDelete([...base, 'fadeOut'], v || undefined)], `fade out of ${c.id}`), '0'), 's'));
    if (c.type === 'audio')
      s1.append(field('Crossfade', numInput(c.props.crossfade, 0.05, (v) => void commit([setOrDelete([...base, 'crossfade'], v || undefined)], `crossfade into ${c.id}`), 'none'), 's'), el('div', 'note', 'Equal-power crossfade from the clip that ends where this one starts, centered on the cut.'));
    noteFor([...base, 'volume'], s1);
    insp.append(s1, eqSection((c.props.eq ?? []) as EqBand[], [...base, 'eq'], `EQ of ${c.id}`));
  }

  function trackInspector(t: RTrack) {
    insp.append(el('h3', '', t.id), el('div', 'sub', `${t.type} track · channel: EQ → compressor → volume / pan → ducking`));
    const base: Path = ['tracks', t.index];
    insp.append(eqSection((t.mix?.eq ?? []) as EqBand[], [...base, 'eq'], `EQ of ${t.id}`));
    // compressor
    const comp = t.mix?.compressor;
    const sc = el('section');
    const head = el('div', 'label');
    const on = el('label', 'toggle');
    const cb = el('input') as HTMLInputElement;
    cb.type = 'checkbox';
    cb.checked = !!comp && !comp.bypass;
    cb.onchange = () => void commit([cb.checked ? { op: 'set', path: [...base, 'compressor'], value: { ...(comp ?? { threshold: -18, ratio: 3 }), bypass: undefined } } : comp ? { op: 'set', path: [...base, 'compressor', 'bypass'], value: true } : { op: 'delete', path: [...base, 'compressor'] }], `compressor of ${t.id}`);
    on.append(cb, document.createTextNode('on'));
    head.append(el('span', '', 'Compressor'), on);
    sc.append(head);
    const cset = (k: string, v: number | undefined) => void commit([setOrDelete([...base, 'compressor', k], v)], `compressor ${k} of ${t.id}`);
    const cv = { threshold: -18, ratio: 3, attack: 10, release: 150, knee: 6, makeup: 0, ...(comp ?? {}) };
    if (comp) {
      sc.append(field('Threshold', numInput(cv.threshold, 1, (v) => cset('threshold', v)), 'dB'), field('Ratio', numInput(cv.ratio, 0.5, (v) => cset('ratio', v)), ': 1'), field('Attack', numInput(cv.attack, 1, (v) => cset('attack', v)), 'ms'), field('Release', numInput(cv.release, 10, (v) => cset('release', v)), 'ms'), field('Knee', numInput(cv.knee, 1, (v) => cset('knee', v)), 'dB'), field('Makeup', numInput(cv.makeup, 0.5, (v) => cset('makeup', v)), 'dB'));
      const info = mix?.trackInfo[t.id];
      if (info) sc.append(el('div', 'note', `works up to −${info.compressorMaxDb.toFixed(1)} dB in this mix`));
    }
    insp.append(sc);
    // ducking
    const duck = t.mix?.duck;
    const sd = el('section');
    const dh = el('div', 'label');
    const don = el('label', 'toggle');
    const dcb = el('input') as HTMLInputElement;
    dcb.type = 'checkbox';
    dcb.checked = !!duck && !duck.bypass;
    // audio tracks first (a voice-over track is the usual key), then picture tracks with sound
    const others = p!.tracks.filter((o) => o.id !== t.id && hasAudio(o)).sort((x, y) => (x.type === 'audio' ? 0 : 1) - (y.type === 'audio' ? 0 : 1));
    dcb.disabled = !others.length;
    dcb.onchange = () =>
      void commit([dcb.checked ? { op: 'set', path: [...base, 'duck'], value: { ...(duck ?? { under: others[0]?.id, amount: -12 }), bypass: undefined } } : duck ? { op: 'set', path: [...base, 'duck', 'bypass'], value: true } : { op: 'delete', path: [...base, 'duck'] }], `ducking of ${t.id}`);
    don.append(dcb, document.createTextNode('on'));
    dh.append(el('span', '', 'Ducking'), don);
    sd.append(dh);
    if (duck) {
      const sel2 = el('select') as HTMLSelectElement;
      for (const o of others) {
        const opt = el('option', '', o.id) as HTMLOptionElement;
        opt.value = o.id;
        opt.selected = (Array.isArray(duck.under) ? duck.under : [duck.under]).includes(o.id);
        sel2.append(opt);
      }
      sel2.onchange = () => void commit([{ op: 'set', path: [...base, 'duck', 'under'], value: sel2.value }], `ducking key of ${t.id}`);
      const dset = (k: string, v: number | undefined) => void commit([setOrDelete([...base, 'duck', k], v)], `ducking ${k} of ${t.id}`);
      const dv = { amount: -12, threshold: -40, attack: 0.08, release: 0.5, ...duck };
      sd.append(field('Under', sel2), field('Amount', numInput(dv.amount, 1, (v) => dset('amount', v)), 'dB'), field('Threshold', numInput(dv.threshold, 1, (v) => dset('threshold', v)), 'dBFS'), field('Attack', numInput(dv.attack, 0.01, (v) => dset('attack', v)), 's'), field('Release', numInput(dv.release, 0.05, (v) => dset('release', v)), 's'));
      const info = mix?.trackInfo[t.id];
      if (info) sd.append(el('div', 'note', `pushed down by up to ${info.duckMaxDb.toFixed(1)} dB in this mix`));
    } else sd.append(el('div', 'note', 'Pushes this track down while another track has sound (e.g. music under a voice-over).'));
    insp.append(sd);
  }

  function eqSection(bands: EqBand[], path: Path, label: string): HTMLElement {
    const s = el('section');
    const head = el('div', 'label');
    const add = el('button', 'btn', '+ Band');
    add.onclick = () => void commit([{ op: 'set', path, value: [...bands, { type: 'peak', freq: 1000, gain: 0, q: 1 }] }], label);
    head.append(el('span', '', 'EQ'), add);
    s.append(head);
    const cv = el('canvas', 'eqcv') as HTMLCanvasElement;
    s.append(cv);
    requestAnimationFrame(() => drawEq(cv, bands));
    bands.forEach((b, i) => {
      const row = el('div', `band${b.bypass ? ' bypass' : ''}`);
      const type = el('select') as HTMLSelectElement;
      for (const t of ['highpass', 'lowpass', 'lowshelf', 'highshelf', 'peak']) {
        const o = el('option', '', t) as HTMLOptionElement;
        o.value = t;
        o.selected = t === b.type;
        type.append(o);
      }
      const upd = (patch: Partial<EqBand>) => {
        const next = bands.map((x, j) => (j === i ? { ...x, ...patch } : x)).map((x) => (x.type === 'highpass' || x.type === 'lowpass' ? { type: x.type, freq: x.freq, ...(x.q ? { q: x.q } : {}), ...(x.bypass ? { bypass: true } : {}) } : x));
        void commit([{ op: 'set', path, value: next }], label);
      };
      type.onchange = () => upd({ type: type.value as EqBand['type'], ...(type.value === 'highpass' || type.value === 'lowpass' ? {} : { gain: b.gain ?? 0 }) });
      const f = numInput(b.freq, 10, (v) => v && upd({ freq: v }));
      f.title = 'frequency (Hz)';
      const g = numInput(b.gain, 0.5, (v) => upd({ gain: v ?? 0 }), b.type === 'highpass' || b.type === 'lowpass' ? '—' : '0');
      g.title = 'gain (dB)';
      g.disabled = b.type === 'highpass' || b.type === 'lowpass';
      const q = numInput(b.q, 0.1, (v) => upd({ q: v }), 'Q');
      q.title = 'Q';
      const x = el('button', 'btn tbtn', '×');
      x.title = 'remove (Alt+click: bypass)';
      x.onclick = (e) => void commit([{ op: 'set', path, value: e.altKey ? bands.map((y, j) => (j === i ? { ...y, bypass: !y.bypass || undefined } : y)) : bands.filter((_, j) => j !== i) }], label);
      row.append(type, f, g, q, x);
      s.append(row);
    });
    if (!bands.length) s.append(el('div', 'note', 'No EQ. Add a band: high-pass to clean up rumble, a peak to shape the tone.'));
    return s;
  }

  function drawEq(cv: HTMLCanvasElement, bands: EqBand[]) {
    const g = sizeCanvas(cv);
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    const fx = (f: number) => (Math.log10(f / 20) / Math.log10(20000 / 20)) * W;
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
      const f = 20 * Math.pow(1000, x / W);
      const y = dy(Math.max(-24, Math.min(24, eqResponseDb(bands, f))));
      x === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
  }

  // ------------------------------------------------------------------ keys, undo/redo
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
    }
  });
  new ResizeObserver(() => {
    if (!p) return;
    const w = Math.max(100, rowsBox.clientWidth - 224);
    const wasFit = Math.abs(pps - fitPps) < 1e-6;
    fitPps = w / Math.max(0.5, p.duration);
    if (wasFit || pps < fitPps) pps = fitPps;
    syncScrollbar();
    redrawAll();
  }).observe(rowsBox);
  void fetch('/api/history')
    .then((r) => r.json())
    .then(setHistory)
    .catch(() => {});

  return {
    /** the project changed (loaded, edited, reloaded) */
    rebuild() {
      draftView.clear();
      draftOps = [];
      rebuild();
      void refreshMix();
    },
    /** playhead moved (playing or seeking) */
    tick() {
      updatePlayhead();
      updateMeters();
      // keep the playhead in view while playing
      if (p && host.isPlaying()) {
        const x = xOf(host.frame() / p.fps);
        if (x > laneWidth() - 40) {
          hscroll.scrollLeft = Math.max(0, (host.frame() / p.fps) * pps - 40);
        }
      }
    },
    /** for tests: the current monitoring info */
    get mix() {
      return mix;
    },
    get monitor() {
      return { solo: [...solo], mute: [...monMute] };
    },
    toggleSolo(id: string) {
      solo.has(id) ? solo.delete(id) : solo.add(id);
      rebuild();
      monitorChanged();
    },
    select,
    commit,
    refreshMix,
  };
}
