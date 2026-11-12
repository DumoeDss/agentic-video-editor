// Read-only preview UI. Paused frames are drawn by the same renderer with exact (ffmpeg-extracted)
// video frames, so they match `ave frame` pixel for pixel. While playing, <video> elements stand in
// for video clips (approximate frames) and the canvas is rendered at display resolution.
import '../core/registries.ts';
import { createFrameRenderer, ctx2d, renderFrame, type FrameRenderer } from '../render/renderer.ts';
import { outputSizeFor } from '../render/size.ts';
import { PageMedia } from './page-media.ts';
import { formatTime } from '../core/time.ts';
import { formatIssue, type Issue } from '../core/errors.ts';
import type { RClip, RProject } from '../core/types.ts';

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
function toast(msg: string) {
  const t = $('toast');
  t.textContent = msg;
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
  return `${formatTime(f / project!.fps)} (frame ${f})`;
}

async function copyTimecode() {
  if (!project) return;
  const text = timecode(frame);
  try {
    await navigator.clipboard.writeText(text);
    toast(`copied: ${text}`);
  } catch {
    toast(text);
  }
}

// ------------------------------------------------------------------ drawing
function updateTimeUi() {
  if (!project) return;
  $('time').textContent = `${formatTime(frame / project.fps)} / ${formatTime(project.duration)}`;
  $('frameinfo').textContent = `f${frame} / ${project.frameCount - 1}`;
  const track = document.querySelector('.lane .track') as HTMLElement | null;
  const width = track ? track.clientWidth : 0;
  $('playhead').style.left = `${(frame / project.frameCount) * width}px`;
}

function sizeCanvas(scale: number) {
  const { width, height } = outputSizeFor(project!, scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

/** Draw the current frame exactly (full resolution, exact video frames). */
async function drawExact() {
  if (!project || !media) return;
  const seq = ++exactSeq;
  const f = frame;
  if (!media.isReady(f)) setStatus('loading frame…');
  try {
    await media.prepare(f);
  } catch (e) {
    setStatus('media error', 'err');
    console.error(e);
    return;
  }
  if (seq !== exactSeq || playing) return;
  sizeCanvas(1);
  renderFrame(rendererFor(1), ctx, f);
  setStatus('exact frame', 'ok');
  (window as any).__avePreview.lastExact = f;
}

function seek(f: number) {
  if (!project) return;
  frame = Math.max(0, Math.min(project.frameCount - 1, Math.round(f)));
  updateTimeUi();
  if (playing) startPlayback();
  else void drawExact();
}

// ------------------------------------------------------------------ playback
let audioCtx: AudioContext | null = null;
let audioBuf: AudioBuffer | null = null;
let audioRev = -1;
let audioSrc: AudioBufferSourceNode | null = null;
let clockStart = 0;
let clockT0 = 0;
let raf = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let tickToken = 0;
let lastPause = '';
const videos = new Map<string, HTMLVideoElement>();

async function loadAudio() {
  if (!project || (audioRev === rev && audioBuf)) return;
  audioRev = rev;
  audioBuf = null;
  try {
    const r = await fetch(`/api/audio.wav?rev=${rev}`);
    if (r.status === 204 || !r.ok) return;
    audioCtx ??= new AudioContext();
    audioBuf = await audioCtx.decodeAudioData(await r.arrayBuffer());
  } catch (e) {
    console.warn('audio unavailable', e);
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
  $('bplay').textContent = '❚❚';
  setStatus('playing (approx. video frames)', 'warn');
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
      media!.prepare(frame).catch(() => {}); // images; exact video frames are not awaited while playing
      renderFrame(rendererFor(scale), ctx, frame);
      (tick as any).drawn = true;
      updateTimeUi();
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
  for (const t of project?.tracks ?? []) for (const c of t.clips) if (c.id === id) return c;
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
  void drawExact();
}

async function togglePlay() {
  if (!project) return;
  if (playing) pause();
  else {
    audioCtx ??= new AudioContext();
    // resume() needs a user gesture; do not wait forever if the browser refuses
    await Promise.race([audioCtx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 250))]);
    if (!audioBuf) await loadAudio().catch(() => {});
    startPlayback();
  }
}

// ------------------------------------------------------------------ timeline
function buildTimeline() {
  if (!project) return;
  const p = project;
  const ruler = $('ruler');
  ruler.innerHTML = '';
  const step = p.duration > 120 ? 10 : p.duration > 40 ? 5 : p.duration > 12 ? 1 : 0.5;
  for (let t = 0; t < p.duration + 1e-9; t += step) {
    const d = document.createElement('div');
    d.className = 'tick';
    d.style.left = `${(t / p.duration) * 100}%`;
    d.textContent = step < 1 ? t.toFixed(1) : String(Math.round(t));
    ruler.appendChild(d);
  }
  const lanes = $('lanes');
  lanes.innerHTML = '';
  // top-most track first (like an NLE); tracks later in the file draw on top
  for (const t of [...p.tracks].reverse()) {
    const lane = document.createElement('div');
    lane.className = 'lane' + ((t.type === 'visual' && t.hidden) || (t.type === 'audio' && t.muted) ? ' hidden' : '');
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = `${t.type === 'audio' ? '♪ ' : ''}${t.id}`;
    label.title = `track ${t.index} "${t.id}" (${t.type})`;
    const track = document.createElement('div');
    track.className = 'track';
    for (const c of t.clips) {
      const el = document.createElement('div');
      const known = ['video', 'image', 'text', 'color', 'gradient', 'shape', 'audio'];
      el.className = `clip ${known.includes(c.type) ? c.type : 'other'}`;
      el.style.left = `${(c.startFrame / p.frameCount) * 100}%`;
      el.style.width = `${((c.endFrame - c.startFrame) / p.frameCount) * 100}%`;
      const text = c.type === 'text' ? `“${String(c.props.text).replace(/\n/g, ' ')}”` : c.label ?? c.id;
      el.textContent = c.label ?? (c.type === 'text' ? text : c.id);
      el.title = `${c.id} (${c.type}) ${formatTime(c.start)} – ${formatTime(c.end)}  [f${c.startFrame}–${c.endFrame}]${c.type === 'text' ? '\n' + text : ''}`;
      track.appendChild(el);
      if (c.transitionIn) {
        const tr = document.createElement('div');
        tr.className = 'trans';
        tr.style.left = `${(c.transitionIn.startFrame / p.frameCount) * 100}%`;
        tr.style.width = `${(c.transitionIn.durationFrames / p.frameCount) * 100}%`;
        tr.title = `${c.transitionIn.type}`;
        track.appendChild(tr);
      }
    }
    lane.append(label, track);
    lanes.appendChild(lane);
  }
  updateTimeUi();
}

function frameFromEvent(e: PointerEvent): number {
  const track = document.querySelector('.lane .track') as HTMLElement | null;
  const ref = track ?? $('ruler');
  const r = ref.getBoundingClientRect();
  const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
  return Math.floor((x / r.width) * project!.frameCount);
}

let dragging = false;
$('timeline').addEventListener('pointerdown', (e) => {
  if (!project) return;
  const target = e.target as HTMLElement;
  if (target.classList.contains('label')) return;
  dragging = true;
  $('timeline').setPointerCapture(e.pointerId);
  if (playing) pause('timeline');
  seek(frameFromEvent(e));
});
$('timeline').addEventListener('pointermove', (e) => {
  if (dragging) seek(frameFromEvent(e));
});
$('timeline').addEventListener('pointerup', () => (dragging = false));

// ------------------------------------------------------------------ project loading
function showIssues(issues: Issue[]) {
  const box = $('issues');
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const h = $('health');
  if (errors.length) {
    h.textContent = `${errors.length} error(s)`;
    h.className = 'pill err';
  } else if (warnings.length) {
    h.textContent = `${warnings.length} warning(s)`;
    h.className = 'pill warn';
  } else {
    h.textContent = 'valid';
    h.className = 'pill ok';
  }
  box.innerHTML = '';
  if (errors.length) {
    const head = document.createElement('div');
    head.textContent = 'Project file has errors — showing the last valid version:';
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

async function loadProject() {
  const r = await fetch('/api/project');
  const j = await r.json();
  rev = j.rev;
  showIssues(j.issues ?? []);
  $('pfile').textContent = j.file;
  if (!j.project) {
    setStatus('invalid project', 'err');
    return;
  }
  const wasPlaying = playing;
  if (playing) pause('reload');
  project = j.project as RProject;
  $('pname').textContent = project.name ?? 'ave preview';
  media?.dispose();
  for (const v of videos.values()) v.removeAttribute('src');
  videos.clear();
  media = new PageMedia(project);
  renderers.clear();
  const fontErrors = await media.loadFonts();
  for (const e of fontErrors) console.warn(e);
  frame = Math.min(frame, project.frameCount - 1);
  buildTimeline();
  fitCanvas();
  await drawExact();
  void loadAudio();
  if (wasPlaying) void togglePlay();
}

function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('project', () => {
    void loadProject().then(() => toast('project reloaded'));
  });
  es.onerror = () => setStatus('server disconnected', 'err');
}

// ------------------------------------------------------------------ wiring
$('bplay').onclick = () => void togglePlay();
$('bprev').onclick = () => seek(frame - 1);
$('bnext').onclick = () => seek(frame + 1);
$('bstart').onclick = () => seek(0);
$('time').onclick = () => void copyTimecode();
canvas.onclick = () => void copyTimecode();
// refit whenever the viewer box changes (window resize, timeline/issue panel height changes)
new ResizeObserver(() => {
  fitCanvas();
  updateTimeUi();
}).observe(viewer);
window.addEventListener('keydown', (e) => {
  if (!project) return;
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
    await drawExact();
    return frame;
  },
  async hash(): Promise<string> {
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const d = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  },
  togglePlay,
};

void loadProject().then(connectEvents);
