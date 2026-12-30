// Preview + editor page. Paused frames are drawn by the same renderer with exact (ffmpeg-extracted)
// video frames, so they match `ave frame` pixel for pixel. While playing, <video> elements stand in
// for video clips (approximate frames) and the canvas is rendered at display resolution. The
// timeline/mixer (./editor-ui.ts) writes every edit to the project file through the server.
import '../core/registries.ts';
import { createFrameRenderer, ctx2d, renderFrame, type FrameRenderer } from '../render/renderer.ts';
import { outputSizeFor } from '../render/size.ts';
import { PageMedia } from './page-media.ts';
import { hasDrawElement } from './html-clip.ts';
import { formatTime } from '../core/time.ts';
import { formatIssue, type Issue } from '../core/errors.ts';
import type { RClip, RProject } from '../core/types.ts';
import { allClips } from '../core/resolve.ts';
import { CLIENT_ID, createEditorUI } from './editor-ui.ts';
import { collectLayout } from '../render/layout.ts';
import { LANGS, applyI18n, initLang, lang, storeLang, storedLang, t } from '../i18n/index.ts';
import { createColorPage } from './color/page.ts';
import { attachNewProject } from './new-project.ts';

// the interface language first: every text below comes from the catalogs (src/i18n/, docs/i18n.md)
initLang();
applyI18n(document);
attachNewProject();
{
  const sel = document.getElementById('lang') as HTMLSelectElement | null;
  if (sel) {
    const stored = storedLang();
    for (const [id, label] of [['auto', t('app.langAuto')], ...LANGS.map((l) => [l.id, l.label])] as Array<[string, string]>) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = label;
      o.selected = id === stored;
      sel.append(o);
    }
    sel.onchange = () => {
      storeLang(sel.value as any);
      location.reload();
    };
    sel.dataset.current = lang();
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('canvas');
const ctx = ctx2d(canvas);
const viewer = $('viewer');

let project: RProject | null = null;
let media: PageMedia | null = null;
let rev = 0;
let frame = 0;
let playing = false;
let exactSeq = 0;
const renderers = new Map<number, FrameRenderer>();

// ------------------------------------------------------------------ helpers
/** Why the server reloaded ("project file saved; media file changed: a.mp4", English as in its log) in the page's language. */
function reasonText(reason: string): string {
  return reason
    .split('; ')
    .map((r) => {
      if (r === 'project file saved') return t('reason.project');
      const m = /^(shader|module source|media file) changed: (.*)$/.exec(r);
      if (!m) return r;
      return t(m[1] === 'shader' ? 'reason.shader' : m[1] === 'media file' ? 'reason.media' : 'reason.module', { file: m[2] });
    })
    .join(t('reason.sep'));
}

function toast(msg: string, kind = '') {
  const t = $('toast');
  t.textContent = msg;
  // what the message is about, whatever the interface language (scripts and tests read it)
  t.dataset.kind = kind;
  t.classList.add('show');
  clearTimeout((toast as any).timer);
  (toast as any).timer = setTimeout(() => t.classList.remove('show'), 1600);
}

function setStatus(text: string, cls = '') {
  const s = $('status');
  s.textContent = text;
  s.className = `pill ${cls}`;
}

function rendererFor(scale: number): FrameRenderer {
  let r = renderers.get(scale);
  if (!r) {
    r = createFrameRenderer(project!, media!, scale);
    renderers.set(scale, r);
  }
  return r;
}

function fitCanvas() {
  if (!project) return;
  const vw = viewer.clientWidth - 16;
  const vh = viewer.clientHeight - 16;
  const s = Math.min(vw / project.width, vh / project.height);
  canvas.style.width = `${Math.max(1, Math.floor(project.width * s))}px`;
  canvas.style.height = `${Math.max(1, Math.floor(project.height * s))}px`;
}

function displayScale(): number {
  if (!project) return 1;
  const w = parseFloat(canvas.style.width) || project.width;
  return Math.min(1, Math.max(0.1, Math.round(((w * devicePixelRatio) / project.width) * 20) / 20));
}

function timecode(f: number) {
  return t('time.frame', { time: formatTime(f / project!.fps), frame: f });
}

async function copyTimecode() {
  if (!project) return;
  const text = timecode(frame);
  try {
    await navigator.clipboard.writeText(text);
    toast(t('toast.copied', { text }), 'copied');
  } catch {
    toast(text);
  }
}

// ------------------------------------------------------------------ drawing
function updateTimeUi() {
  if (!project) return;
  $('time').textContent = `${formatTime(frame / project.fps)} / ${formatTime(project.duration)}`;
  $('frameinfo').textContent = `f${frame} / ${project.frameCount - 1}`;
  editor.tick();
}

function sizeCanvas(scale: number) {
  const { width, height } = outputSizeFor(project!, scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

// ------------------------------------------------------------------ loading veil
let veilTimer: ReturnType<typeof setTimeout> | undefined;

/** Cover the (stale) picture while the exact frame is being extracted; shown after 80 ms to avoid flicker. */
function showLoading(f: number | null) {
  const el = $('loading');
  clearTimeout(veilTimer);
  if (f === null) {
    el.classList.remove('show');
    return;
  }
  veilTimer = setTimeout(() => {
    const r = canvas.getBoundingClientRect();
    const v = viewer.getBoundingClientRect();
    Object.assign(el.style, { left: `${r.left - v.left}px`, top: `${r.top - v.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    $('loadingtext').textContent = t('status.extracting', { frame: f });
    el.classList.add('show');
  }, 80);
}

/** Draw the current frame exactly (full resolution, exact video frames). */
async function drawExact() {
  if (!project || !media) return;
  const seq = ++exactSeq;
  const f = frame;
  media.renderScale = 1;
  media.approximate = false;
  const ready = media.isReady(f);
  if (!ready) {
    setStatus(t('status.loadingF', { frame: f }), 'warn');
    showLoading(f);
  }
  if (needsServerFrames()) {
    // this browser lacks HTML-in-Canvas, which the project's HTML clips use: the paused frame comes
    // from the headless renderer (= the export); playing shows a foreignObject approximation
    try {
      const r = await fetch(`/api/exactframe/${f}?scale=1`);
      if (!r.ok) throw new Error(await r.text());
      const bmp = await createImageBitmap(await r.blob());
      if (seq !== exactSeq || playing) return;
      sizeCanvas(1);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(bmp, 0, 0);
      ctx.restore();
      bmp.close();
      showLoading(null);
      setStatus(t('status.exactServer'), 'ok');
      (window as any).__avePreview.lastExact = f;
      return;
    } catch (e) {
      console.error(e);
      setStatus(t('status.serverFrameFailed'), 'warn');
    }
  }
  try {
    await media.prepare(f);
  } catch (e) {
    if (seq === exactSeq) {
      showLoading(null);
      setStatus(t('status.mediaError'), 'err');
    }
    console.error(e);
    return;
  }
  if (seq !== exactSeq || playing) return;
  sizeCanvas(1);
  renderFrame(rendererFor(1), ctx, f);
  showLoading(null);
  setStatus(t('status.exact'), 'ok');
  (window as any).__avePreview.lastExact = f;
  schedulePrefetch(f);
  colorPage.afterDraw();
}

/** The project's HTML clips draw with HTML-in-Canvas, which this browser does not have. */
function needsServerFrames(): boolean {
  if (!project?.html || !project.browserFeatures?.includes('html-in-canvas') || hasDrawElement()) return false;
  const any = (list: RClip[]): boolean => list.some((c) => (c.type === 'html' && c.props.raster !== 'foreignObject') || (!!c.children && any(c.children)));
  return project.tracks.some((t) => any(t.clips));
}

// ------------------------------------------------------------------ prefetch around the playhead (paused)
let prefetchTimer: ReturnType<typeof setTimeout> | undefined;
function schedulePrefetch(f: number) {
  clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => {
    if (!project || !media || playing || f !== frame) return;
    const m = media;
    const near: number[] = [];
    for (let d = -15; d <= 45; d++) if (f + d >= 0 && f + d < project.frameCount) near.push(f + d);
    // server side: extract a window of exact frames in one batch; client side: decode the next few
    void m.warm(near).catch(() => {});
    for (const g of [f + 1, f + 2, f - 1, f + 3, f + 4, f + 5]) if (g >= 0 && g < project.frameCount) void m.prepare(g, { modules: false }).catch(() => {});
  }, 150);
}

// ------------------------------------------------------------------ position in the URL (#f=185 / #t=6.5)
function frameFromHash(): number | null {
  if (!project) return null;
  const h = decodeURIComponent(location.hash.replace(/^#/, ''));
  const params = new URLSearchParams(h.includes('=') ? h : '');
  let m: RegExpExecArray | null;
  if (params.has('f') && /^\d+$/.test(params.get('f')!)) return parseInt(params.get('f')!, 10);
  if (params.has('t')) {
    const t = params.get('t')!;
    if ((m = /^(?:(\d+):)?(\d+(?:\.\d+)?)s?$/.exec(t))) return Math.floor(((m[1] ? parseInt(m[1], 10) * 60 : 0) + parseFloat(m[2])) * project.fps + 1e-6);
  }
  if ((m = /^(\d+)f$/.exec(h))) return parseInt(m[1], 10);
  return null;
}

let hashTimer: ReturnType<typeof setTimeout> | undefined;
let lastHash = '';
function writeHash(immediate = false) {
  if (!project) return;
  const run = () => {
    const h = `#f=${frame}&t=${(frame / project!.fps).toFixed(3)}`;
    if (h === lastHash) return;
    lastHash = h;
    history.replaceState(null, '', h);
  };
  clearTimeout(hashTimer);
  if (immediate) run();
  else hashTimer = setTimeout(run, playing ? 400 : 60);
}

window.addEventListener('hashchange', () => {
  const f = frameFromHash();
  if (f !== null && f !== frame && location.hash !== lastHash) seek(f);
});

function seek(f: number) {
  if (!project) return;
  frame = Math.max(0, Math.min(project.frameCount - 1, Math.round(f)));
  updateTimeUi();
  writeHash();
  if (playing) startPlayback();
  else void drawExact();
}

// ------------------------------------------------------------------ playback
let audioCtx: AudioContext | null = null;
let audioBuf: AudioBuffer | null = null;
let audioSrc: AudioBufferSourceNode | null = null;
let clockStart = 0;
let clockT0 = 0;
let raf = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let tickToken = 0;
let lastPause = '';
const videos = new Map<string, HTMLVideoElement>();

/** A new monitoring mix from the editor (after an edit, while dragging, solo…): keep playing on it. */
function setMix(buf: AudioBuffer | null) {
  audioBuf = buf;
  if (playing && audioCtx && audioSrc) {
    const t = now();
    try {
      audioSrc.stop();
    } catch {
      /* stopped */
    }
    audioSrc.disconnect();
    audioSrc = null;
    clockT0 = t;
    if (buf) {
      audioSrc = audioCtx.createBufferSource();
      audioSrc.buffer = buf;
      audioSrc.connect(audioCtx.destination);
      clockStart = audioCtx.currentTime + 0.02;
      audioSrc.start(clockStart, Math.min(t, buf.duration));
    } else clockStart = performance.now();
  }
}

function now(): number {
  if (audioCtx && audioSrc) return clockT0 + (audioCtx.currentTime - clockStart);
  return clockT0 + (performance.now() - clockStart) / 1000;
}

function videoFor(clip: RClip, asset: string): HTMLVideoElement {
  let v = videos.get(clip.id);
  if (!v) {
    v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.playsInline = true;
    v.src = project!.assets[asset].url;
    videos.set(clip.id, v);
  }
  return v;
}

function stopVideos() {
  for (const v of videos.values()) v.pause();
}

function startPlayback() {
  if (!project) return;
  stopPlaybackClock();
  if (frame >= project.frameCount - 1) frame = 0;
  clockT0 = frame / project.fps;
  // the audio clock drives playback when audio is available and allowed to run; otherwise wall clock
  if (audioBuf && audioCtx && audioCtx.state === 'running') {
    audioSrc = audioCtx.createBufferSource();
    audioSrc.buffer = audioBuf;
    audioSrc.connect(audioCtx.destination);
    clockStart = audioCtx.currentTime + 0.05;
    audioSrc.start(clockStart, clockT0);
  } else {
    audioSrc = null;
    clockStart = performance.now();
  }
  playing = true;
  showLoading(null);
  $('bplay').textContent = '❚❚';
  setStatus(t('status.playing'), 'warn');
  media!.videoOverride = (clip, asset, time) => {
    const v = videoFor(clip, asset);
    const speed = clip.props.speed ?? 1;
    if (Math.abs(v.playbackRate - speed) > 1e-3) v.playbackRate = speed;
    if (v.paused) {
      v.currentTime = time;
      void v.play().catch(() => {});
    } else if (Math.abs(v.currentTime - time) > 0.25) v.currentTime = time;
    return v.readyState >= 2 ? v : null;
  };
  const tick = () => {
    if (!playing || !project) return;
    const t = now();
    const f = Math.floor(t * project.fps + 1e-6);
    if (f >= project.frameCount) {
      frame = project.frameCount - 1;
      pause('end');
      return;
    }
    if (f !== frame || !(tick as any).drawn) {
      frame = Math.max(0, f);
      const scale = displayScale();
      sizeCanvas(scale);
      media!.renderScale = scale;
      media!.approximate = true;
      // still images only: while playing, video clips come from <video> elements (no per-frame extraction requests)
      media!.prepareImages(frame).catch(() => {});
      renderFrame(rendererFor(scale), ctx, frame);
      (tick as any).drawn = true;
      updateTimeUi();
      writeHash();
      // pause <video> elements whose clips are no longer on screen
      for (const [id, v] of videos) {
        const c = findClip(id);
        if (!v.paused && (!c || frame < c.startFrame - 2 || frame > c.endFrame + 2)) v.pause();
      }
    }
    schedule();
  };
  // rAF for smoothness, plus a timer so playback also advances where rAF is throttled
  // (hidden or embedded views); whichever fires first runs the tick
  const schedule = () => {
    const token = ++tickToken;
    raf = requestAnimationFrame(() => token === tickToken && tick());
    timer = setTimeout(() => token === tickToken && tick(), 1000 / Math.max(10, project!.fps));
  };
  (tick as any).drawn = false;
  schedule();
}

function findClip(id: string): RClip | undefined {
  if (!project) return undefined;
  for (const { clip } of allClips(project)) if (clip.id === id) return clip;
  return undefined;
}

function stopPlaybackClock() {
  tickToken++;
  cancelAnimationFrame(raf);
  clearTimeout(timer);
  if (audioSrc) {
    try {
      audioSrc.stop();
    } catch {
      /* already stopped */
    }
    audioSrc.disconnect();
    audioSrc = null;
  }
}

function pause(reason = 'user') {
  lastPause = reason;
  stopPlaybackClock();
  stopVideos();
  playing = false;
  if (media) media.videoOverride = null;
  $('bplay').textContent = '▶';
  updateTimeUi();
  writeHash(true);
  void drawExact();
}

async function togglePlay() {
  if (!project) return;
  if (playing) pause();
  else {
    audioCtx ??= new AudioContext();
    // resume() needs a user gesture; do not wait forever if the browser refuses
    await Promise.race([audioCtx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 250))]);
    if (!audioBuf) await editor.refreshMix().catch(() => {});
    startPlayback();
  }
}

// ------------------------------------------------------------------ editor (timeline, mixer)
const editor = createEditorUI({
  project: () => project,
  frame: () => frame,
  seek: (f) => {
    if (playing) pause('timeline');
    seek(f);
  },
  isPlaying: () => playing,
  toast: (msg, err) => {
    toast(msg);
    $('toast').classList.toggle('err', !!err);
  },
  audioContext: () => (audioCtx ??= new AudioContext()),
  setMix,
  applyProject,
  reloadProject: () => loadProject(),
  layout: (f) => (project && media ? collectLayout(rendererFor(1), f) : []),
  async renderExactFrame(f: number): Promise<HTMLCanvasElement> {
    if (!project || !media) throw new Error('No project loaded');
    if (playing) pause('export');
    media.renderScale = 1;
    media.approximate = false;
    await media.prepare(f);
    sizeCanvas(1);
    renderFrame(rendererFor(1), ctx, f);
    return canvas;
  },
  audioBuffer: () => audioBuf,
  canvas,
});
// for tests: the editor (mix info, monitor state, select/commit)
(window as any).__aveEditor = editor;

// the color page (src/web/color/page.ts): grading tools around the same picture and edit pipeline
const colorPage = createColorPage({
  project: () => project,
  frame: () => frame,
  seek: (f) => {
    if (playing) pause('color');
    seek(f);
  },
  isPlaying: () => playing,
  canvas,
  viewer,
  rendererFor,
  redraw: () => drawExact(),
  editor,
  toast: (msg, err) => {
    toast(msg);
    $('toast').classList.toggle('err', !!err);
  },
  layout: (f) => (project && media ? collectLayout(rendererFor(1), f) : []),
});
(window as any).__aveColor = colorPage;

/** An edit was written: show the new version in place (media caches kept, no reload flash). */
async function applyProject(p: RProject, newRev?: number) {
  if (newRev !== undefined) rev = Math.max(rev, newRev);
  const wasPlaying = playing;
  project = p;
  frame = Math.min(frame, p.frameCount - 1);
  if (media) media.setProject(p);
  else media = new PageMedia(p);
  renderers.clear();
  editor.rebuild();
  fitCanvas();
  if (!wasPlaying) await drawExact();
}

// ------------------------------------------------------------------ project loading
function showIssues(issues: Issue[]) {
  const box = $('issues');
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const h = $('health');
  if (errors.length) {
    h.textContent = t('health.errors', { n: errors.length });
    h.className = 'pill err';
  } else if (warnings.length) {
    h.textContent = t('health.warnings', { n: warnings.length });
    h.className = 'pill warn';
  } else {
    h.textContent = t('health.valid');
    h.className = 'pill ok';
  }
  box.innerHTML = '';
  if (errors.length) {
    const head = document.createElement('div');
    head.textContent = t('issues.head');
    box.appendChild(head);
  }
  for (const i of [...errors, ...warnings]) {
    const d = document.createElement('div');
    d.className = i.severity === 'error' ? 'e' : 'w';
    d.textContent = formatIssue(i);
    box.appendChild(d);
  }
  box.classList.toggle('show', errors.length + warnings.length > 0);
}

let firstLoad = true;

async function loadProject() {
  const r = await fetch('/api/project');
  const j = await r.json();
  // another server process than the one this page started with (restarted while the page loaded or
  // was disconnected): its state is new — load the page again
  if (j.instance) {
    if (serverInstance && j.instance !== serverInstance) {
      location.reload();
      return;
    }
    serverInstance ||= j.instance;
  }
  rev = j.rev;
  showIssues(j.issues ?? []);
  $('pfile').textContent = j.file;
  if (!j.project) {
    setStatus(t('status.invalid'), 'err');
    return;
  }
  const wasPlaying = playing;
  if (playing) pause('reload');
  project = j.project as RProject;
  if (firstLoad) {
    // open at the position in the URL (#f=185 / #t=6.5); hot reloads keep the current position
    firstLoad = false;
    const hf = frameFromHash();
    if (hf !== null) frame = Math.max(0, Math.min(project.frameCount - 1, hf));
  }
  $('pname').textContent = project.name ?? t('app.title');
  media?.dispose();
  for (const v of videos.values()) v.removeAttribute('src');
  videos.clear();
  media = new PageMedia(project);
  renderers.clear();
  const fontErrors = await media.loadFonts();
  for (const e of fontErrors) console.warn(e);
  frame = Math.min(frame, project.frameCount - 1);
  editor.rebuild();
  fitCanvas();
  writeHash(true);
  await drawExact();
  if (wasPlaying) void togglePlay();
}

/**
 * Server events. On a lost connection the stream is closed and reopened with backoff (1 s … 30 s)
 * instead of the browser's fixed 3 s retry, playback stops (no more media requests to a dead
 * server), and the project is reloaded when the server is back.
 */
/** The build this page runs (its script URL is /bundle/preview.<hash>.js) and the server process it talks to. */
const MY_BUILD = /preview\.([0-9a-f]{12})\.js/.exec(import.meta.url)?.[1] ?? '';
let serverInstance = '';

function connectEvents() {
  let delay = 1000;
  let down = false;
  const open = () => {
    const es = new EventSource('/api/events');
    es.addEventListener('hello', (e) => {
      // a new build of the tool, or another server process (restarted: its undo history and state
      // are new): this page's script and state are stale — load the page again
      let hello: { build?: string; instance?: string } = {};
      try {
        hello = JSON.parse((e as MessageEvent).data);
      } catch {
        /* older server */
      }
      if ((hello.build && MY_BUILD && hello.build !== MY_BUILD) || (hello.instance && serverInstance && hello.instance !== serverInstance)) {
        es.close();
        setStatus(t('status.serverRestarted'), 'warn');
        location.reload();
        return;
      }
      serverInstance = hello.instance ?? serverInstance;
      delay = 1000;
      if (down) {
        down = false;
        void loadProject().then(() => toast(t('toast.reconnected'), 'reconnected'));
      }
    });
    // another tab (or this one) wrote an edit: catch up quietly when it is not ours
    es.addEventListener('edited', (e) => {
      let r = 0;
      let client = '';
      try {
        const d = JSON.parse((e as MessageEvent).data);
        r = d.rev ?? 0;
        client = d.client ?? '';
      } catch {
        /* ignore */
      }
      // our own write: its HTTP response brings the project (the event may arrive first; reloading
      // here as well would apply the same project twice, the second time in the middle of a drag)
      if (client === CLIENT_ID) return;
      if (r > rev) void loadProject();
    });
    es.addEventListener('project', (e) => {
      let reason = '';
      try {
        reason = JSON.parse((e as MessageEvent).data).reason ?? '';
      } catch {
        /* older server */
      }
      void loadProject().then(() => toast(reason ? t('toast.reloadedBecause', { reason: reasonText(reason) }) : t('toast.reloaded'), 'reloaded'));
    });
    es.onerror = () => {
      es.close();
      if (!down && playing) pause('server disconnected');
      down = true;
      setStatus(t('status.disconnected', { s: Math.round(delay / 1000) }), 'err');
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 8000);
    };
  };
  open();
}

// ------------------------------------------------------------------ wiring
$('bplay').onclick = () => void togglePlay();
$('bprev').onclick = () => seek(frame - 1);
$('bnext').onclick = () => seek(frame + 1);
$('bstart').onclick = () => seek(0);
$('time').onclick = () => void copyTimecode();
// refit whenever the viewer box changes (window resize, timeline/issue panel height changes)
new ResizeObserver(() => {
  fitCanvas();
  updateTimeUi();
}).observe(viewer);
window.addEventListener('keydown', (e) => {
  if (!project) return;
  // keys typed into a field (inspector, inline text editing) are text, not playback commands
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  const sec = Math.round(project.fps);
  if (e.code === 'Space') {
    e.preventDefault();
    void togglePlay();
  } else if (e.key === 'ArrowLeft') seek(frame - (e.shiftKey ? sec : 1));
  else if (e.key === 'ArrowRight') seek(frame + (e.shiftKey ? sec : 1));
  else if (e.key === 'Home') seek(0);
  else if (e.key === 'End') seek(project.frameCount - 1);
  else if (e.key === 'c' || e.key === 'C') void copyTimecode();
});

// debugging / verification hooks (used to check preview == `ave frame`)
(window as any).__avePreview = {
  get frame() {
    return frame;
  },
  /** the revision of the project shown (scripts wait for an edit to arrive) */
  get rev() {
    return rev;
  },
  get playing() {
    return playing;
  },
  lastExact: -1,
  get lastPause() {
    return lastPause;
  },
  async seekExact(f: number) {
    if (playing) pause('seekExact');
    frame = f;
    updateTimeUi();
    writeHash(true);
    await drawExact();
    return frame;
  },
  get loadingShown() {
    return $('loading').classList.contains('show');
  },
  async hash(): Promise<string> {
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const d = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  },
  togglePlay,
};

void loadProject().then(connectEvents);
