// Local HTTP server shared by the preview UI and headless rendering.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadProject, type LoadResult } from './project-loader.ts';
import { getBundleInfo } from './bundle.ts';
import { ensureFrames, framePath, frameExt, getPtsIndex } from './vframes.ts';
import { mixToWavFile } from './audio.ts';
import { maintainCache } from './cache.ts';
import { probe } from './probe.ts';
import { bundleModule, mapStack, type ModuleBundle } from './modules.ts';
import { isLyricEntry, lyricBundle } from './lyric-engine.ts';
import { createEditor } from './editor.ts';
import { handleNotesApi } from './notes-api.ts';
import { PREVIEW_HTML, RENDER_HTML } from './pages.ts';
import { buildClipDocument } from './html-page.ts';
import { vendorFile, vendorVersion } from './vendor.ts';
import { cacheSubdir } from './paths.ts';
import { sha1 } from './probe.ts';
import type { AssetInfo, RProject } from '../core/types.ts';

export type SinkHandler = (key: string, body: Buffer) => Promise<void> | void;

export interface ServerOptions {
  projectFile: string;
  port?: number;
  host?: string;
  watch?: boolean;
  /** already-loaded project (skips the first load) */
  initial?: LoadResult;
  /** optional bearer/path token for --tool-host embedded mode */
  token?: string;
  /** embedded tool-host mode (loopback iframe embedding + /health + token routing) */
  toolHost?: boolean;
  log?: (msg: string) => void;
}

export interface AveServer {
  url: string;
  port: number;
  state: { rev: number; load: LoadResult; good?: RProject };
  /** replace the served project with an already-loaded one (bumps the revision) */
  setLoad(load: LoadResult): void;
  addSink(id: string, h: SinkHandler): void;
  removeSink(id: string): void;
  /** problems the server saw with uploads to a sink (connection cut, handler error), newest last */
  sinkEvents: Array<{ sink: string; key: string; time: number; message: string }>;
  reload(reason?: string): Promise<void>;
  close(): Promise<void>;
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  // files that modules and HTML clips load (scripts, styles, data): browsers check these types strictly
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml',
  '.glsl': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
};

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((res, rej) => {
    const chunks: Buffer[] = [];
    let got = 0;
    let done = false;
    req.on('data', (c: Buffer) => {
      chunks.push(c);
      got += c.length;
    });
    req.on('end', () => {
      done = true;
      res(Buffer.concat(chunks));
    });
    const cut = (why: string) => {
      if (done) return;
      done = true;
      rej(new Error(`${why} after ${got} of ${req.headers['content-length'] ?? '?'} bytes`));
    };
    req.on('error', (e) => cut(`the connection failed while receiving (${e.message})`));
    req.on('close', () => cut('the browser closed the connection while sending'));
  });
}

function send(res: http.ServerResponse, code: number, body: string | Buffer, type = 'text/plain; charset=utf-8', extra: Record<string, string> = {}) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(body);
}

function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: string, type: string, immutable: boolean) {
  const st = fs.statSync(file);
  const headers: Record<string, string> = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (!m[1] && m[2]) {
        start = Math.max(0, st.size - parseInt(m[2], 10));
        end = st.size - 1;
      }
      if (start >= st.size) {
        res.writeHead(416, { 'content-range': `bytes */${st.size}` });
        res.end();
        return;
      }
      end = Math.min(end, st.size - 1);
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': String(end - start + 1) });
      pipeFile(fs.createReadStream(file, { start, end }), res);
      return;
    }
  }
  res.writeHead(200, { ...headers, 'content-length': String(st.size) });
  pipeFile(fs.createReadStream(file), res);
}

/**
 * A file can change or vanish while it is streamed (a render rewriting a media file the preview is
 * playing): end the response instead of letting the stream error take down the server process.
 */
function pipeFile(stream: fs.ReadStream, res: http.ServerResponse) {
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

/** SVGs without explicit width/height get them from the viewBox, scaled up so they rasterize crisply. */
function svgForCanvas(file: string, asset: AssetInfo): string {
  const text = fs.readFileSync(file, 'utf8');
  const w = asset.width ?? 300;
  const h = asset.height ?? 150;
  const k = Math.max(1, Math.ceil(2048 / Math.max(w, h)));
  return text.replace(/<svg\b([^>]*)>/i, (_m, attrs: string) => {
    const cleaned = attrs.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, '');
    const vb = /viewBox\s*=/i.test(cleaned) ? '' : ` viewBox="0 0 ${w} ${h}"`;
    return `<svg${cleaned}${vb} width="${w * k}" height="${h * k}" preserveAspectRatio="none">`;
  });
}

/** Identifies this server process (the editor's undo history and other state live in it). */
const SERVER_INSTANCE = `${process.pid}-${Date.now().toString(36)}`;

export async function startServer(opts: ServerOptions): Promise<AveServer> {
  const log = opts.log ?? (() => {});
  const projectFile = path.resolve(opts.projectFile);
  const state: AveServer['state'] = { rev: 1, load: opts.initial ?? (await loadProject(projectFile)) };
  state.good = state.load.project;
  const sinks = new Map<string, SinkHandler>();
  const sinkEvents: AveServer['sinkEvents'] = [];
  const testDropped = new Map<string, number>();
  const sse = new Set<http.ServerResponse>();
  let reloading: Promise<void> | null = null;

  const assetById = (id: string): AssetInfo | undefined => state.good?.assets[id];
  const modBundles = new Map<string, ModuleBundle>();

  async function reload(reason = ''): Promise<void> {
    if (reloading) return reloading;
    reloading = (async () => {
      try {
        const load = await loadProject(projectFile);
        state.load = load;
        if (load.project) state.good = load.project;
        state.rev++;
        const errs = load.issues.filter((i) => i.severity === 'error').length;
        log(`project reloaded (rev ${state.rev})${reason ? ` — ${reason}` : ''}: ${errs ? `${errs} error(s)` : 'ok'}`);
        for (const r of sse) r.write(`event: project\ndata: ${JSON.stringify({ rev: state.rev, reason })}\n\n`);
        refreshWatches();
        snapshot();
      } finally {
        reloading = null;
      }
    })();
    return reloading;
  }

  // ---------------------------------------------------------------- watching
  // The project file and the media it references are watched. Events are verified against the
  // file's size+mtime (Windows also reports reads / attribute changes, and every other file written
  // into the same folder), and a changed MEDIA file is only picked up once it has stopped changing
  // (a render or download still writing it would otherwise be probed half-written).
  const watchers = new Map<string, fs.FSWatcher>();
  const projectKey = projectFile.toLowerCase();
  const known = new Map<string, string>();
  const reasons = new Set<string>();
  let checkTimer: NodeJS.Timeout | null = null;
  const sig = (f: string) => {
    try {
      const st = fs.statSync(f);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return 'missing';
    }
  };
  const watchedFiles = () => {
    const files = new Set<string>([projectKey]);
    for (const a of Object.values(state.good?.assets ?? {})) {
      files.add(a.path.toLowerCase());
      for (const d of a.deps ?? []) files.add(d.toLowerCase()); // a module's own source files
    }
    return files;
  };
  function snapshot() {
    known.clear();
    for (const f of watchedFiles()) known.set(f, sig(f));
  }
  function schedule(ms: number) {
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = setTimeout(() => void check(), ms);
  }
  async function check() {
    const changed = [...watchedFiles()].filter((f) => sig(f) !== known.get(f));
    if (!changed.length) {
      reasons.clear();
      return;
    }
    const media = changed.filter((f) => f !== projectKey);
    if (media.length) {
      const a = media.map(sig);
      await new Promise((r) => setTimeout(r, 500));
      const b = media.map(sig);
      if (a.some((s, i) => s !== b[i])) {
        schedule(500); // still being written
        return;
      }
      // a writer may pause (e.g. a render waiting for its browser): wait until the file is readable
      // media again, for up to a minute, before showing an error
      const unreadable: string[] = [];
      const mediaFiles = new Set(
        Object.values(state.good?.assets ?? {})
          .filter((x) => x.kind === 'video' || x.kind === 'audio' || x.kind === 'image')
          .map((x) => x.path.toLowerCase()),
      );
      for (const f of media) {
        if (!fs.existsSync(f) || !mediaFiles.has(f)) continue;
        try {
          await probe(f);
        } catch {
          unreadable.push(f);
        }
      }
      if (unreadable.length && waitedForMedia < 60) {
        waitedForMedia++;
        schedule(1000);
        return;
      }
    }
    waitedForMedia = 0;
    const reason = [...reasons].join('; ');
    reasons.clear();
    await reload(reason);
  }
  let waitedForMedia = 0;
  function refreshWatches() {
    if (!opts.watch) return;
    const dirs = new Set([...watchedFiles()].map((f) => path.dirname(f)));
    for (const [d, w] of watchers) if (!dirs.has(d)) (w.close(), watchers.delete(d));
    for (const d of dirs) {
      if (watchers.has(d) || !fs.existsSync(d)) continue;
      try {
        const w = fs.watch(d, (_ev, name) => {
          if (!name) return;
          const full = path.join(d, name.toString()).toLowerCase();
          if (!watchedFiles().has(full)) return; // another file in the same folder
          if (sig(full) === known.get(full)) return; // touched/read, not changed
          const rel = path.relative(path.dirname(projectFile), full).replace(/\\/g, '/');
          reasons.add(
            full === projectKey
              ? 'project file saved'
              : /\.(glsl|vert|frag|fs)$/.test(full) && Object.values(state.good?.assets ?? {}).some((a) => a.kind === 'shader' && a.path.toLowerCase() === full)
                ? `shader changed: ${rel}`
                : /\.(m?[jt]sx?|glsl|vert|frag)$/.test(full)
                  ? `module source changed: ${rel}`
                  : `media file changed: ${rel}`,
          );
          schedule(full === projectKey ? 120 : 400);
        });
        watchers.set(d, w);
      } catch {
        /* ignore unwatchable dirs */
      }
    }
  }
  refreshWatches();
  snapshot();

  // ---------------------------------------------------------------- editing (preview page)
  // A validated edit is adopted in place: the file signature is updated so the watcher does not
  // reload it again, and pages get an 'edited' event instead of a full 'project' reload.
  const editor = createEditor({
    projectFile,
    log,
    adopt: (load, label, client) => {
      state.load = load;
      if (load.project) state.good = load.project;
      state.rev++;
      snapshot();
      refreshWatches();
      log(`edited (rev ${state.rev}): ${label}`);
      for (const r of sse) r.write(`event: edited\ndata: ${JSON.stringify({ rev: state.rev, label, ...(client ? { client } : {}) })}\n\n`);
      return state.rev;
    },
  });

  // ---------------------------------------------------------------- routes
  const authToken = opts.token ? String(opts.token) : '';
  const parseCookieToken = (cookieHeader: string | undefined): string => {
    if (!cookieHeader) return '';
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      if (part.slice(0, idx).trim() === 'ave_token') return decodeURIComponent(part.slice(idx + 1).trim());
    }
    return '';
  };

  let boundPort = opts.port ?? 0;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      let p = url.pathname;
      let prefixTokenUsed = false;

      if (opts.toolHost && req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'access-control-allow-headers': 'Authorization, Content-Type',
          'cache-control': 'no-store',
        });
        res.end();
        return;
      }

      if (authToken) {
        const prefix = `/${authToken}`;
        if (p === prefix || p.startsWith(`${prefix}/`)) {
          p = p.slice(prefix.length) || '/';
          prefixTokenUsed = true;
        } else {
          const authHeader = String(req.headers.authorization ?? '');
          const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
          const queryTok = url.searchParams.get('token') ?? '';
          const cookieTok = parseCookieToken(req.headers.cookie);
          if (bearer !== authToken && queryTok !== authToken && cookieTok !== authToken) {
            return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }), 'application/json');
          }
        }
      }

      if (req.method === 'GET' && p === '/health') {
        const actualPort = (server.address() as AddressInfo | null)?.port ?? boundPort;
        return send(res, 200, JSON.stringify({ ok: true, tool: 'ave', port: actualPort }), 'application/json', opts.toolHost ? { 'access-control-allow-origin': '*' } : {});
      }

      // pages are never cached and load their script by content hash: a new build is a new URL, so a
      // browser can never combine a new page with an old script (or keep running an old one: see /api/events)
      if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
        const b = await getBundleInfo('preview');
        const extraHeaders: Record<string, string> = {};
        let html = PREVIEW_HTML.replace('/bundle/preview.js', `/bundle/preview.${b.hash}.js`);
        if (authToken && prefixTokenUsed) {
          extraHeaders['set-cookie'] = `ave_token=${encodeURIComponent(authToken)}; Path=/; SameSite=Lax`;
          html = html.replace(`/bundle/preview.${b.hash}.js`, `/${encodeURIComponent(authToken)}/bundle/preview.${b.hash}.js`);
        }
        return send(res, 200, html, 'text/html; charset=utf-8', extraHeaders);
      }
      if (req.method === 'GET' && p === '/render.html') {
        const b = await getBundleInfo('render');
        return send(res, 200, RENDER_HTML.replace('/bundle/render.js', `/bundle/render.${b.hash}.js`), 'text/html; charset=utf-8');
      }
      const bm = /^\/bundle\/(render|preview)(?:\.([0-9a-f]{12}))?\.js$/.exec(p);
      if (req.method === 'GET' && bm) {
        const b = await getBundleInfo(bm[1] as 'render' | 'preview');
        const immutable = bm[2] === b.hash;
        return send(res, 200, b.code, 'text/javascript; charset=utf-8', { 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-store' });
      }
      if (req.method === 'GET' && p === '/api/project') {
        return send(
          res,
          200,
          JSON.stringify({ rev: state.rev, ok: state.load.ok, file: projectFile, issues: state.load.issues, project: state.good ?? null, instance: SERVER_INSTANCE }),
          'application/json',
        );
      }
      if (req.method === 'GET' && p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        // build: the preview script this server serves now; instance: this server process. A page
        // that was loaded from another build or another server process reloads itself.
        const build = await getBundleInfo('preview').then((b) => b.hash).catch(() => '');
        res.write(`event: hello\ndata: ${JSON.stringify({ rev: state.rev, build, instance: SERVER_INSTANCE })}\n\n`);
        sse.add(res);
        const ka = setInterval(() => res.write(': ka\n\n'), 15000);
        req.on('close', () => {
          clearInterval(ka);
          sse.delete(res);
        });
        return;
      }
      // ---- module clips: bundle, source map, files next to the module, stack mapping
      let mm = /^\/mod\/([0-9a-f]+)\/(module\.js|module\.js\.map|file)$/.exec(p);
      if (req.method === 'GET' && mm) {
        const a = assetById(mm[1]);
        if (!a || a.kind !== 'module') return send(res, 404, `unknown module ${mm[1]}`);
        if (mm[2] === 'file') {
          // a file the module loads (texture, font, model…), relative to the module; must stay in the project folder or the module's folder
          const rel = url.searchParams.get('p') ?? '';
          const f = path.resolve(path.dirname(a.path), rel);
          const inside = (root: string) => !path.relative(root, f).startsWith('..') && !path.isAbsolute(path.relative(root, f));
          if (!inside(path.dirname(projectFile)) && !inside(path.dirname(a.path))) return send(res, 403, `outside the project folder: ${rel}`);
          if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, `module file not found: ${f}`);
          return sendFile(req, res, f, MIME[path.extname(f).toLowerCase()] ?? 'application/octet-stream', false);
        }
        const b = isLyricEntry(a.path) ? await lyricBundle(a.path) : await bundleModule(a.path);
        modBundles.set(b.id, b);
        if (mm[2] === 'module.js') return send(res, 200, b.code, 'text/javascript; charset=utf-8');
        return send(res, 200, b.map, 'application/json');
      }
      // ---- HTML clips: the clip document, files next to the HTML file, vendor libraries (GSAP)
      mm = /^\/html\/([0-9a-z]+)\/(?:index\.html|f\/(.+))$/.exec(p);
      if (req.method === 'GET' && mm) {
        const a = assetById(mm[1]);
        if (!a || a.kind !== 'html' || !a.html) return send(res, 404, `unknown HTML clip document ${mm[1]}`);
        if (!mm[2]) {
          const fams = url.searchParams.has('remote') ? new Set((state.good?.fonts ?? []).map((x) => x.family.toLowerCase())) : null;
          return send(res, 200, buildClipDocument(a, state.good, url.searchParams.get('driver') ?? 'css', fams), 'text/html; charset=utf-8');
        }
        let rel = mm[2];
        try {
          rel = decodeURIComponent(rel);
        } catch {
          /* as is */
        }
        const f = path.resolve(path.dirname(a.path), rel);
        const inside = (root: string) => !path.relative(root, f).startsWith('..') && !path.isAbsolute(path.relative(root, f));
        if (!inside(path.dirname(projectFile)) && !inside(path.dirname(a.path))) return send(res, 403, `outside the project folder: ${rel}`);
        if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, `file not found: ${f}`);
        return sendFile(req, res, f, MIME[path.extname(f).toLowerCase()] ?? 'application/octet-stream', false);
      }
      mm = /^\/vendor\/([\w-]+)\/(?:([\w.-]+)\/)?([\w.-]+\.js)$/.exec(p);
      if (req.method === 'GET' && mm) {
        const f = vendorFile(mm[1], mm[3]);
        if (!f) return send(res, 404, `${mm[1]}/${mm[3]} is not available (switched off, not installed or unknown)`);
        // versioned URL (/vendor/gsap/3.15.0/…): cached by the page for every further clip
        return sendFile(req, res, f, 'text/javascript; charset=utf-8', !!mm[2] && mm[2] === vendorVersion(mm[1]));
      }
      // ---- an exact frame rendered by the headless renderer (warm daemon): for previews in a browser
      // that lacks a capability the project needs (HTML-in-Canvas), so paused frames still equal the export
      mm = /^\/api\/exactframe\/(\d+)$/.exec(p);
      if (req.method === 'GET' && mm) {
        const f = parseInt(mm[1], 10);
        const scale = Math.min(4, Math.max(0.1, Number(url.searchParams.get('scale') ?? '1') || 1));
        const out = path.join(cacheSubdir('exact'), `${sha1(`${projectFile}|${state.rev}|${f}|${scale}`).slice(0, 20)}.png`);
        if (!fs.existsSync(out)) {
          const { daemonFrameJob } = await import('../cli/daemon-client.ts');
          const r = await daemonFrameJob(projectFile, { mode: 'frames', frames: [f], files: [out], scale, format: 'png', hash: false });
          if (!r?.result) return send(res, 503, r?.error ?? (r?.invalid ? 'the project file on disk is invalid' : 'the render daemon is not available'));
          // keep the newest 300 (a preview session scrubbing a long film)
          try {
            const dir = path.dirname(out);
            const files = fs.readdirSync(dir).map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }));
            if (files.length > 300) for (const x of files.sort((a, b) => b.t - a.t).slice(300)) fs.rmSync(path.join(dir, x.n), { force: true });
          } catch {
            /* best effort */
          }
        }
        return sendFile(req, res, out, 'image/png', false);
      }
      if (req.method === 'POST' && p === '/api/mapstack') {
        const { stack } = JSON.parse((await readBody(req)).toString('utf8'));
        return send(res, 200, mapStack(String(stack ?? ''), (id) => modBundles.get(id)));
      }
      let m = /^\/media\/([0-9a-f]+)$/.exec(p);
      if (req.method === 'GET' && m) {
        const a = assetById(m[1]);
        if (!a || !fs.existsSync(a.path)) return send(res, 404, `unknown asset ${m[1]}`);
        if (a.isSvg) return send(res, 200, svgForCanvas(a.path, a), 'image/svg+xml', { 'cache-control': 'no-cache' });
        return sendFile(req, res, a.path, MIME[path.extname(a.path).toLowerCase()] ?? 'application/octet-stream', url.searchParams.has('v'));
      }
      m = /^\/api\/vindex\/([0-9a-f]+)$/.exec(p);
      if (req.method === 'GET' && m) {
        const a = assetById(m[1]);
        if (!a || a.kind !== 'video') return send(res, 404, `unknown video asset ${m[1]}`);
        const idx = await getPtsIndex(a);
        return send(res, 200, JSON.stringify({ pts: idx.pts }), 'application/json', { 'cache-control': 'public, max-age=31536000, immutable' });
      }
      m = /^\/api\/vframe\/([0-9a-f]+)\/(\d+)$/.exec(p);
      if (req.method === 'GET' && m) {
        const a = assetById(m[1]);
        if (!a || a.kind !== 'video') return send(res, 404, `unknown video asset ${m[1]}`);
        const k = parseInt(m[2], 10);
        // test hook (acceptance): slow frame extraction down so the preview's loading veil is certain to show
        if (process.env.AVE_TEST_VFRAME_DELAY_MS) await new Promise((r) => setTimeout(r, Number(process.env.AVE_TEST_VFRAME_DELAY_MS)));
        await ensureFrames(a, [k]);
        const f = framePath(a, k);
        if (!fs.existsSync(f)) return send(res, 500, `frame ${k} of ${a.path} could not be extracted`);
        return sendFile(req, res, f, frameExt(a) === 'png' ? 'image/png' : 'image/jpeg', true);
      }
      if (req.method === 'POST' && p === '/api/vframes/warm') {
        const want = JSON.parse((await readBody(req)).toString('utf8')) as Record<string, number[]>;
        await Promise.all(Object.entries(want).map(([id, ks]) => (assetById(id) ? ensureFrames(assetById(id)!, ks) : undefined)));
        return send(res, 200, 'ok');
      }
      if (req.method === 'GET' && p === '/api/audio.wav') {
        if (!state.good) return send(res, 404, 'no project');
        const { file } = await mixToWavFile(state.good);
        if (!file) return send(res, 204, '');
        return sendFile(req, res, file, 'audio/wav', false);
      }
      m = /^\/api\/sink\/([\w-]+)(?:\/(.*))?$/.exec(p);
      if (req.method === 'POST' && m) {
        const h = sinks.get(m[1]);
        if (!h) return send(res, 404, `no sink ${m[1]}`);
        const key = decodeURIComponent(m[2] ?? '');
        const note = (message: string) => {
          sinkEvents.push({ sink: m![1], key, time: Date.now(), message });
          if (sinkEvents.length > 200) sinkEvents.shift();
        };
        // test hook (acceptance): cut the connection of one upload n times, e.g. AVE_TEST_SINK_DROP=video/640*5
        const drop = /^([\w-]+)\/([^*]+)(?:\*(\d+))?$/.exec(process.env.AVE_TEST_SINK_DROP ?? '');
        if (drop && drop[1] === m[1] && drop[2] === key && (testDropped.get(key) ?? 0) < parseInt(drop[3] ?? '1', 10)) {
          testDropped.set(key, (testDropped.get(key) ?? 0) + 1);
          note('the server cut the connection on purpose (AVE_TEST_SINK_DROP)');
          // receive the frame, answer garbage and close: Chrome does not silently re-send a request whose
          // answer had begun, so every cut reaches the page as exactly one failed fetch
          await readBody(req).catch(() => {});
          req.socket.end('XXXX not http\r\n\r\n');
          return;
        }
        let body: Buffer;
        try {
          body = await readBody(req);
        } catch (e) {
          note((e as Error).message);
          return;
        }
        try {
          await h(key, body);
        } catch (e) {
          note(`the sink refused it: ${(e as Error).message}`);
          throw e;
        }
        return send(res, 200, 'ok');
      }
      if (
        (p === '/api/notes' || p.startsWith('/api/notes/')) &&
        (await handleNotesApi(req, res, p, {
          projectFile,
          project: state.good,
          broadcast: (event, data) => {
            for (const r of sse) r.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
          },
        }))
      )
        return;
      if (await editor.handle(req, res, p, state.good)) return;
      send(res, 404, 'not found');
    } catch (e) {
      log(`server error: ${(e as Error).stack ?? e}`);
      if (!res.headersSent) send(res, 500, String((e as Error).message ?? e));
      else res.end();
    }
  });
  server.keepAliveTimeout = 60000;
  // a long-running preview extracts frames as you scrub: keep the frame cache under its limit
  const maint = opts.watch ? setInterval(() => void maintainCache().catch(() => {}), 5 * 60_000) : null;
  maint?.unref();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  boundPort = port;
  const host = opts.host && opts.host !== '0.0.0.0' ? opts.host : '127.0.0.1';
  return {
    url: `http://${host}:${port}`,
    port,
    state,
    setLoad: (load) => {
      state.load = load;
      if (load.project) state.good = load.project;
      state.rev++;
    },
    addSink: (id, h) => sinks.set(id, h),
    removeSink: (id) => sinks.delete(id),
    sinkEvents,
    reload,
    close: async () => {
      if (maint) clearInterval(maint);
      if (checkTimer) clearTimeout(checkTimer);
      for (const w of watchers.values()) w.close();
      for (const r of sse) r.end();
      const closed = new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections();
      await closed;
    },
  };
}
