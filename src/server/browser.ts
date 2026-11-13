// Headless Chromium via playwright-core, reusing an installed Chrome or Edge (no browser download).
import fs from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright-core';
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

export function browserArgs(gpu: boolean): string[] {
  const mode = gpu ? gpuMode() : 'off';
  if (mode === 'off') return ARGS;
  const base = ARGS.filter((a) => a !== '--disable-gpu');
  if (mode === 'software') return [...ARGS, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  return [...base, '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])];
}

export async function launchBrowser(opts: { gpu?: boolean } = {}): Promise<Browser> {
  // Playwright creates the throw-away Chrome profile in os.tmpdir(): keep it in the tool's temp dir
  redirectTempDir();
  const tried: string[] = [];
  const exe = process.env.AVE_BROWSER;
  const args = browserArgs(!!opts.gpu);
  if (exe) {
    if (!fs.existsSync(exe)) throw new BrowserError(`AVE_BROWSER points to a missing file: ${exe}`);
    return chromium.launch({ executablePath: exe, headless: true, args });
  }
  for (const channel of ['chrome', 'msedge', 'chromium']) {
    try {
      return await chromium.launch({ channel, headless: true, args });
    } catch (e) {
      tried.push(`${channel}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  throw new BrowserError(
    `could not start a headless Chrome/Edge. Install Google Chrome or Microsoft Edge, or set AVE_BROWSER to a chrome.exe/msedge.exe path.\n  ${tried.join('\n  ')}`,
  );
}

/** True when the project (or a composition it uses) has module clips or GPU transitions/effects (WebGL). */
export function needsGpu(p: { assets: Record<string, { kind: string }>; gpu?: boolean } | undefined): boolean {
  return !!p && (!!p.gpu || Object.values(p.assets).some((a) => a.kind === 'module'));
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

/** Open the render page and initialize it. Page console errors are forwarded to `onError`. */
export async function openRenderPage(browser: Browser, baseUrl: string, onError: (msg: string) => void): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => onError(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') onError(`page console: ${m.text()}`);
  });
  await page.goto(`${baseUrl}/render.html`);
  await page.waitForFunction(() => (window as any).__aveReady === true, null, { timeout: 30000 });
  const init = await page.evaluate(() => (window as any).__ave.init());
  for (const e of init.fontErrors ?? []) onError(e);
  return page;
}
