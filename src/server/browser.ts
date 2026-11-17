// Headless Chromium via playwright-core, reusing an installed Chrome or Edge (no browser download).
import fs from 'node:fs';
import os from 'node:os';
import { chromium, type Browser, type BrowserServer, type Page } from 'playwright-core';
import { redirectTempDir } from './paths.ts';

const ARGS = [
  '--no-proxy-server',
  '--proxy-bypass-list=*',
  '--force-color-profile=srgb',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion,Translate',
  '--disable-extensions',
  '--mute-audio',
  // pages call gc() to release uploaded frames: a Blob's bytes stay in the browser's blob storage
  // (capped at 2 GB in a throw-away profile) until its wrapper is garbage-collected, and nothing else
  // in a render page makes V8 collect them
  '--js-flags=--expose-gc',
  '--disable-gpu',
];

export class BrowserError extends Error {}

export type GpuMode = 'hardware' | 'software' | 'off';

/**
 * WebGL backend for projects with module clips: AVE_GPU=hardware (default: the machine's GPU through
 * ANGLE), software (SwiftShader, slower, identical on every machine) or off (no GPU process; WebGL
 * then falls back to SwiftShader too). Projects without module clips always use the original
 * "--disable-gpu" setup, so their pixels never depend on the GPU.
 */
export function gpuMode(): GpuMode {
  const m = (process.env.AVE_GPU ?? 'hardware').toLowerCase();
  return m === 'software' || m === 'off' ? m : 'hardware';
}

export function browserArgs(gpu: boolean, opts: BrowserOptions = {}): string[] {
  const mode = gpu ? gpuMode() : 'off';
  let args: string[];
  if (mode === 'off') args = ARGS;
  else if (mode === 'software') args = [...ARGS, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  else args = [...ARGS.filter((a) => a !== '--disable-gpu'), '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])];
  const extra: string[] = [];
  for (const f of opts.features ?? []) extra.push(...(FEATURE_ARGS[f] ?? []));
  // a project rendering offline: no host name except the local server's resolves
  if (opts.offline) extra.push('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1');
  extra.push(...envChromeArgs());
  return mergeFeatureFlags([...args, ...extra]);
}

/** Experimental capabilities a project can ask for ("browser": {"features": [...]}) and the Chrome flags they need. */
export const FEATURE_ARGS: Record<string, string[]> = {
  // HTML-in-Canvas: drawElementImage(), <canvas layoutsubtree>, the "paint" event
  'html-in-canvas': ['--enable-blink-features=CanvasDrawElement'],
};

/** AVE_CHROME_ARGS: extra Chrome flags for every headless browser of the tool (space-separated; "…" for spaces). */
export function envChromeArgs(): string[] {
  const s = process.env.AVE_CHROME_ARGS ?? '';
  return [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]).filter(Boolean);
}

/**
 * Chrome honors only the LAST --enable-features / --disable-features / --enable-blink-features /
 * --disable-blink-features: every occurrence is merged into one flag (values joined), in place of the first.
 */
export function mergeFeatureFlags(args: string[]): string[] {
  const lists = ['--enable-features', '--disable-features', '--enable-blink-features', '--disable-blink-features'];
  const values = new Map<string, string[]>();
  const out: string[] = [];
  for (const a of args) {
    const k = lists.find((l) => a.startsWith(l + '='));
    if (!k) {
      if (!out.includes(a)) out.push(a);
      continue;
    }
    const v = a.slice(k.length + 1).split(',').filter(Boolean);
    if (!values.has(k)) {
      values.set(k, []);
      out.push(k);
    }
    for (const x of v) if (!values.get(k)!.includes(x)) values.get(k)!.push(x);
  }
  return out.map((a) => (values.has(a) ? `${a}=${values.get(a)!.join(',')}` : a));
}

export interface BrowserOptions {
  /** experimental Chrome capabilities ("html-in-canvas") */
  features?: string[];
  /** block every host but the local server (project "network": "offline") */
  offline?: boolean;
}

/** What a project needs from its browser: GPU, features, network policy (and a key for reusing browsers). */
export function browserNeeds(p: { assets: Record<string, { kind: string }>; gpu?: boolean; browserFeatures?: string[]; network?: string } | undefined): {
  gpu: boolean;
  options: BrowserOptions;
  key: string;
} {
  const gpu = needsGpu(p);
  const options: BrowserOptions = { features: [...(p?.browserFeatures ?? [])].sort(), offline: p?.network === 'offline' };
  return { gpu, options, key: `${gpu}|${options.features!.join(',')}|${options.offline ? 'offline' : ''}|${process.env.AVE_CHROME_ARGS ?? ''}` };
}

export async function launchBrowser(opts: { gpu?: boolean } & BrowserOptions = {}): Promise<Browser> {
  return startChrome((o) => chromium.launch(o), opts);
}

/**
 * A headless Chrome that other processes connect to (connectBrowser): the warm daemon keeps such
 * browsers for renders (src/cli/daemon.ts), same flags as launchBrowser.
 */
export async function launchBrowserServer(opts: { gpu?: boolean } & BrowserOptions = {}): Promise<BrowserServer> {
  return startChrome((o) => chromium.launchServer(o), opts);
}

/** Connect to a browser of launchBrowserServer; close() then only closes this client's pages and disconnects. */
export async function connectBrowser(wsEndpoint: string): Promise<Browser> {
  return chromium.connect(wsEndpoint, { timeout: 15000 });
}

async function startChrome<T>(start: (o: { executablePath?: string; channel?: string; headless: true; args: string[] }) => Promise<T>, opts: { gpu?: boolean } & BrowserOptions): Promise<T> {
  // Playwright creates the throw-away Chrome profile in os.tmpdir(): keep it in the tool's temp dir
  redirectTempDir();
  const tried: string[] = [];
  const exe = process.env.AVE_BROWSER;
  const args = browserArgs(!!opts.gpu, opts);
  if (exe) {
    if (!fs.existsSync(exe)) throw new BrowserError(`AVE_BROWSER points to a missing file: ${exe}`);
    return start({ executablePath: exe, headless: true, args });
  }
  for (const channel of ['chrome', 'msedge', 'chromium']) {
    try {
      return await start({ channel, headless: true, args });
    } catch (e) {
      tried.push(`${channel}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  throw new BrowserError(
    `could not start a headless Chrome/Edge. Install Google Chrome or Microsoft Edge, or set AVE_BROWSER to a chrome.exe/msedge.exe path.\n  ${tried.join('\n  ')}`,
  );
}

type AssetKinds = { assets: Record<string, { kind: string; cpu?: boolean }> };

/** Module clips that may draw with WebGL (all but CPU-only ones: AssetInfo.cpu, e.g. lyric motion clips). */
export function hasGpuModules(p: AssetKinds): boolean {
  return Object.values(p.assets).some((a) => a.kind === 'module' && !a.cpu);
}

/** True when the project (or a composition it uses) has module clips or GPU transitions/effects (WebGL). */
export function needsGpu(p: (AssetKinds & { gpu?: boolean }) | undefined): boolean {
  return !!p && (!!p.gpu || hasGpuModules(p));
}

/**
 * The default number of render workers (one Chrome each) for a project — `ave render` uses it, and
 * `ave preview` has as many browsers started in the render daemon. Every worker initializes its own
 * copy of each module clip (a heavy three.js scene: ~1 GB of GPU memory each) and they all share one
 * GPU: with WebGL module clips 2 workers are as fast as 4 (film3: 52 s vs 56 s) at half the GPU
 * memory. GPU transitions/effects alone need only a few textures per worker, and CPU-only modules
 * none: those projects get as many workers as the others (4), at most one per 4 CPU cores.
 */
export function defaultRenderWorkers(p: AssetKinds): number {
  return Math.max(1, Math.min(hasGpuModules(p) ? 2 : 4, Math.floor(os.cpus().length / 4)));
}

/**
 * End headless browsers right away, all at the same time: for commands that EXIT afterwards, and for a
 * browser whose page stopped responding. On Windows Playwright's exit handler kills them one after another
 * with `taskkill /T` (~2.4 s each: 4 workers = ~10 s after the last frame). Here every process of every
 * browser (the browser, its renderers, GPU and utility processes, as Chrome lists them) is terminated at
 * once — the browser process alone is not enough: a renderer whose page runs a script that never returns
 * does not notice its browser is gone and keeps a CPU core busy for ever (measured: 7 such renderers left by
 * the render-fault tests, hours later). When all browsers are confirmed gone, Playwright's exit handler is not
 * needed any more and is removed (the browsers' throw-away profiles are left in the tool's temp folder, which
 * the next command cleans up: see redirectTempDir). Other platforms: Playwright's own handler is fast.
 */
export async function killBrowsers(browsers: Browser[]): Promise<void> {
  if (process.platform !== 'win32') return;
  const killed = await Promise.race([
    Promise.all(
      browsers.map(async (b): Promise<boolean> => {
        if (!b.isConnected()) return true;
        try {
          const gone = new Promise<void>((r) => b.once('disconnected', () => r()));
          const s = await b.newBrowserCDPSession();
          const info = (await s.send('SystemInfo.getProcessInfo')) as { processInfo: Array<{ type: string; id: number }> };
          const pid = info.processInfo.find((p) => p.type === 'browser')?.id;
          if (!pid) return false;
          // every process at once (instant; a tree kill with taskkill /T takes seconds per browser): the others
          // first, so none outlives the browser that would have told it to exit
          for (const p of info.processInfo)
            if (p.id !== pid)
              try {
                process.kill(p.id);
              } catch {
                /* already gone */
              }
          process.kill(pid);
          await gone;
          return true;
        } catch {
          return !b.isConnected();
        }
      }),
    ),
    new Promise<boolean[]>((r) => setTimeout(() => r([false]), 6000)),
  ]);
  if (killed.every(Boolean)) for (const l of process.listeners('exit')) if (l.name === 'exitHandler' && /killSet/.test(String(l))) process.removeListener('exit', l);
}

/** The WebGL renderer string of a page ("ANGLE (NVIDIA, … Direct3D11 …)" or "… SwiftShader …"). */
export async function webglRenderer(page: Page): Promise<string> {
  return page.evaluate(() => {
    const c = document.createElement('canvas');
    const gl: any = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return 'WebGL unavailable';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  });
}

/** Requests to anything but the local server (and data:/blob:) are reported by the page's owner. */
export function isLocalUrl(u: string): boolean {
  return /^(data|blob|about|chrome|devtools):/i.test(u) || /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//i.test(u);
}

/**
 * Open the render page and initialize it. Page console errors, clip warnings (ctx.warn, HTML clip
 * determinism checks: "[ave:warn] …") and requests to other hosts are forwarded to `onError` (the
 * CLI prints them as warnings).
 */
export async function openRenderPage(browser: Browser, baseUrl: string, onError: (msg: string) => void): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => onError(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') onError(`page console: ${m.text()}`);
    else if (m.type() === 'warning' && m.text().startsWith('[ave:warn] ')) onError(m.text().slice(11));
  });
  const seen = new Set<string>();
  page.on('request', (r) => {
    const u = r.url();
    if (isLocalUrl(u)) return;
    const host = /^[a-z]+:\/\/([^/?#]+)/i.exec(u)?.[1] ?? u;
    if (seen.has(host)) return;
    seen.add(host);
    onError(`network: a page requested ${u.length > 120 ? u.slice(0, 117) + '…' : u} (host ${host}); renders should not depend on the network — set "network": "offline" to block such requests`);
  });
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (!isLocalUrl(u)) onError(`network: blocked/failed: ${u.length > 120 ? u.slice(0, 117) + '…' : u} (${r.failure()?.errorText ?? 'failed'})`);
  });
  // a loaded machine (several renders, other work) can take more than Playwright's default 30 s
  await page.goto(`${baseUrl}/render.html`, { timeout: 90_000 });
  await page.waitForFunction(() => (window as any).__aveReady === true, null, { timeout: 30000 });
  const init = await page.evaluate(() => (window as any).__ave.init());
  for (const e of init.fontErrors ?? []) onError(e);
  return page;
}
