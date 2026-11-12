// Local HTTP server shared by the preview UI and headless rendering.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadProject, type LoadResult } from './project-loader.ts';
import { getBundle } from './bundle.ts';
import { ensureFrames, framePath, frameExt, getPtsIndex } from './vframes.ts';
import { mixToWavFile } from './audio.ts';
import { PREVIEW_HTML, RENDER_HTML } from './pages.ts';
import type { AssetInfo, RProject } from '../core/types.ts';

export type SinkHandler = (key: string, body: Buffer) => Promise<void> | void;

export interface ServerOptions {
  projectFile: string;
  port?: number;
  host?: string;
  watch?: boolean;
  /** already-loaded project (skips the first load) */
  initial?: LoadResult;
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
  reload(): Promise<void>;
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
};

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((res, rej) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks)));
    req.on('error', rej);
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
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
  }
  res.writeHead(200, { ...headers, 'content-length': String(st.size) });
  fs.createReadStream(file).pipe(res);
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

export async function startServer(opts: ServerOptions): Promise<AveServer> {
  const log = opts.log ?? (() => {});
  const projectFile = path.resolve(opts.projectFile);
  const state: AveServer['state'] = { rev: 1, load: opts.initial ?? (await loadProject(projectFile)) };
  state.good = state.load.project;
  const sinks = new Map<string, SinkHandler>();
  const sse = new Set<http.ServerResponse>();
  let reloading: Promise<void> | null = null;

  const assetById = (id: string): AssetInfo | undefined => state.good?.assets[id];

  async function reload(): Promise<void> {
    if (reloading) return reloading;
    reloading = (async () => {
      try {
        const load = await loadProject(projectFile);
        state.load = load;
        if (load.project) state.good = load.project;
        state.rev++;
        const errs = load.issues.filter((i) => i.severity === 'error').length;
        log(`project reloaded (rev ${state.rev}): ${errs ? `${errs} error(s)` : 'ok'}`);
        for (const r of sse) r.write(`event: project\ndata: ${JSON.stringify({ rev: state.rev })}\n\n`);
        refreshWatches();
      } finally {
        reloading = null;
      }
    })();
    return reloading;
  }

  // ---------------------------------------------------------------- watching
  const watchers = new Map<string, fs.FSWatcher>();
  let debounce: NodeJS.Timeout | null = null;
  const watchedFiles = () => {
    const files = new Set<string>([projectFile.toLowerCase()]);
    for (const a of Object.values(state.good?.assets ?? {})) files.add(a.path.toLowerCase());
    return files;
  };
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
          if (!watchedFiles().has(full)) return;
          if (debounce) clearTimeout(debounce);
          debounce = setTimeout(() => void reload(), 120);
        });
        watchers.set(d, w);
      } catch {
        /* ignore unwatchable dirs */
      }
    }
  }
  refreshWatches();

  // ---------------------------------------------------------------- routes
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname;
      if (req.method === 'GET' && (p === '/' || p === '/index.html')) return send(res, 200, PREVIEW_HTML, 'text/html; charset=utf-8');
      if (req.method === 'GET' && p === '/render.html') return send(res, 200, RENDER_HTML, 'text/html; charset=utf-8');
      if (req.method === 'GET' && p === '/bundle/render.js') return send(res, 200, await getBundle('render'), 'text/javascript; charset=utf-8');
      if (req.method === 'GET' && p === '/bundle/preview.js') return send(res, 200, await getBundle('preview'), 'text/javascript; charset=utf-8');
      if (req.method === 'GET' && p === '/api/project') {
        return send(
          res,
          200,
          JSON.stringify({ rev: state.rev, ok: state.load.ok, file: projectFile, issues: state.load.issues, project: state.good ?? null }),
          'application/json',
        );
      }
      if (req.method === 'GET' && p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`event: hello\ndata: ${JSON.stringify({ rev: state.rev })}\n\n`);
        sse.add(res);
        const ka = setInterval(() => res.write(': ka\n\n'), 15000);
        req.on('close', () => {
          clearInterval(ka);
          sse.delete(res);
        });
        return;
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
        const body = await readBody(req);
        await h(decodeURIComponent(m[2] ?? ''), body);
        return send(res, 200, 'ok');
      }
      send(res, 404, 'not found');
    } catch (e) {
      log(`server error: ${(e as Error).stack ?? e}`);
      if (!res.headersSent) send(res, 500, String((e as Error).message ?? e));
      else res.end();
    }
  });
  server.keepAliveTimeout = 60000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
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
    reload,
    close: async () => {
      for (const w of watchers.values()) w.close();
      for (const r of sse) r.end();
      const closed = new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections();
      await closed;
    },
  };
}
