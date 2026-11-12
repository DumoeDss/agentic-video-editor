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
  '--disable-gpu',
];

export class BrowserError extends Error {}

export async function launchBrowser(): Promise<Browser> {
  // Playwright creates the throw-away Chrome profile in os.tmpdir(): keep it in the tool's temp dir
  redirectTempDir();
  const tried: string[] = [];
  const exe = process.env.AVE_BROWSER;
  if (exe) {
    if (!fs.existsSync(exe)) throw new BrowserError(`AVE_BROWSER points to a missing file: ${exe}`);
    return chromium.launch({ executablePath: exe, headless: true, args: ARGS });
  }
  for (const channel of ['chrome', 'msedge', 'chromium']) {
    try {
      return await chromium.launch({ channel, headless: true, args: ARGS });
    } catch (e) {
      tried.push(`${channel}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  throw new BrowserError(
    `could not start a headless Chrome/Edge. Install Google Chrome or Microsoft Edge, or set AVE_BROWSER to a chrome.exe/msedge.exe path.\n  ${tried.join('\n  ')}`,
  );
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
