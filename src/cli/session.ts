// A render session: local server + headless browser + N initialized render pages.
import type { Browser, Page } from 'playwright-core';
import { startServer, type AveServer } from '../server/server.ts';
import { browserNeeds, connectBrowser, killBrowsers, launchBrowser, openRenderPage } from '../server/browser.ts';
import { daemonBrowsers, prewarmBrowsers, releaseBrowsers } from './daemon-client.ts';
import { ensureFrames, getPtsIndex } from '../server/vframes.ts';
import { frameIndexAt, frameNeeds } from '../core/timeline.ts';
import type { LoadResult } from '../server/project-loader.ts';
import type { RProject } from '../core/types.ts';

export interface Session {
  server: AveServer;
  browsers: Browser[];
  pages: Page[];
  pageErrors: string[];
  /** Replace worker `i`'s page (after a crash): a new page in its browser, or a new browser if that one is gone. */
  reopenPage(i: number): Promise<Page>;
  /** graceful shutdown (Chrome can take ~2 s to exit on Windows) */
  close(): Promise<void>;
  /**
   * For CLI commands that exit right after: end every browser at the same time (process trees killed
   * in parallel, see killBrowsers), then stop the server. Playwright's exit handler only removes the
   * temp profiles then.
   */
  closeFast(): Promise<void>;
  /** how many of the browsers are warm ones of the daemon (pool: true) */
  warm: number;
}

/**
 * One headless browser per page: each Chromium instance has a single network process, which caps
 * how fast frames can be uploaded, so parallel workers get separate browsers.
 */
export async function openSession(load: LoadResult, pageCount = 1, opts: { pool?: boolean } = {}): Promise<Session> {
  const pageErrors: string[] = [];
  const serverP = startServer({ projectFile: load.file, initial: load });
  const need = browserNeeds(load.project);
  const launch = () => launchBrowser({ gpu: need.gpu, ...need.options });
  // pool: warm browsers of the daemon (connected to, given back at the end, kept warm for the next
  // render); without a daemon our own, and the daemon is started at the end for the next render
  const lease = opts.pool ? await daemonBrowsers(need, pageCount) : null;
  const warmP = (lease?.endpoints ?? []).map((ws) => connectBrowser(ws));
  const browsersP = Promise.allSettled([...warmP, ...Array.from({ length: pageCount - warmP.length }, launch)]);
  const [server, all] = await Promise.all([serverP, browsersP]);
  // a warm browser that cannot be reached is replaced by a new one
  const settled = await Promise.all(all.map(async (r, i) => (r.status === 'rejected' && i < warmP.length ? (await Promise.allSettled([launch()]))[0] : r)));
  const browsers = settled.filter((r): r is PromiseFulfilledResult<Browser> => r.status === 'fulfilled').map((r) => r.value);
  /** connected to (daemon), not started here: closing only disconnects */
  const remote = new Set(browsers.filter((_, i) => i < warmP.length && all[i].status === 'fulfilled'));
  const local = () => browsers.filter((b) => !remote.has(b));
  let released = false;
  const giveBack = async () => {
    if (released) return;
    released = true;
    await Promise.all([...remote].map((b) => b.close().catch(() => {})));
    if (lease) await releaseBrowsers(lease);
    else if (opts.pool) await prewarmBrowsers(need, pageCount);
  };
  const closeAll = async () => {
    await Promise.all(local().map((b) => b.close().catch(() => {})));
    await giveBack();
    await server.close().catch(() => {});
  };
  const failed = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
  if (failed) {
    await closeAll();
    throw failed.reason;
  }
  let pages: Page[] = [];
  try {
    pages = await Promise.all(browsers.map((b) => openRenderPage(b, server.url, (m) => pageErrors.push(m))));
  } catch (e) {
    await closeAll();
    throw e;
  }
  const reopenPage = async (i: number): Promise<Page> => {
    await pages[i]?.context().close().catch(() => {});
    if (!browsers[i]?.isConnected()) {
      await browsers[i]?.close().catch(() => {});
      browsers[i] = await launch();
    }
    pages[i] = await openRenderPage(browsers[i], server.url, (m) => pageErrors.push(m));
    return pages[i];
  };
  const closeFast = async () => {
    await Promise.all([killBrowsers(local()), giveBack()]);
    await server.close().catch(() => {});
  };
  return { server, browsers, pages, pageErrors, reopenPage, close: closeAll, closeFast, warm: remote.size };
}

/** Pre-extract (in the background, batched) every exact video frame the given timeline frames need. */
export async function prefetchVideoFrames(p: RProject, frames: Iterable<number>): Promise<void> {
  const byAsset = new Map<string, number[]>();
  const times = new Map<string, number[]>();
  for (const f of frames) {
    for (const n of frameNeeds(p, f)) {
      if (n.kind !== 'video') continue;
      let t = times.get(n.asset);
      if (!t) times.set(n.asset, (t = []));
      t.push(n.time);
    }
  }
  await Promise.all(
    [...times].map(async ([asset, ts]) => {
      const a = p.assets[asset];
      const idx = await getPtsIndex(a);
      const ks = ts.map((t) => frameIndexAt(idx.pts, t));
      byAsset.set(asset, ks);
      await ensureFrames(a, ks);
    }),
  );
}
