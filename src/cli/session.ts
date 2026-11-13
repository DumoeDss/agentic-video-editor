// A render session: local server + headless browser + N initialized render pages.
import type { Browser, Page } from 'playwright-core';
import { startServer, type AveServer } from '../server/server.ts';
import { browserNeeds, killBrowsers, launchBrowser, openRenderPage } from '../server/browser.ts';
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
}

/**
 * One headless browser per page: each Chromium instance has a single network process, which caps
 * how fast frames can be uploaded, so parallel workers get separate browsers.
 */
export async function openSession(load: LoadResult, pageCount = 1): Promise<Session> {
  const pageErrors: string[] = [];
  const serverP = startServer({ projectFile: load.file, initial: load });
  const need = browserNeeds(load.project);
  const launch = () => launchBrowser({ gpu: need.gpu, ...need.options });
  const browsersP = Promise.allSettled(Array.from({ length: pageCount }, launch));
  const [server, settled] = await Promise.all([serverP, browsersP]);
  const browsers = settled.filter((r): r is PromiseFulfilledResult<Browser> => r.status === 'fulfilled').map((r) => r.value);
  const closeAll = async () => {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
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
    await killBrowsers(browsers);
    await server.close().catch(() => {});
  };
  return { server, browsers, pages, pageErrors, reopenPage, close: closeAll, closeFast };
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
