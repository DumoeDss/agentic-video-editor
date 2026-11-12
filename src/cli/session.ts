// A render session: local server + headless browser + N initialized render pages.
import type { Browser, Page } from 'playwright-core';
import { startServer, type AveServer } from '../server/server.ts';
import { launchBrowser, openRenderPage } from '../server/browser.ts';
import { ensureFrames, getPtsIndex } from '../server/vframes.ts';
import { frameIndexAt, frameNeeds } from '../core/timeline.ts';
import type { LoadResult } from '../server/project-loader.ts';
import type { RProject } from '../core/types.ts';

export interface Session {
  server: AveServer;
  browser: Browser;
  pages: Page[];
  pageErrors: string[];
  close(): Promise<void>;
}

export async function openSession(load: LoadResult, pageCount = 1): Promise<Session> {
  const pageErrors: string[] = [];
  const [server, browser] = await Promise.all([startServer({ projectFile: load.file, initial: load }), launchBrowser()]);
  let pages: Page[] = [];
  try {
    pages = await Promise.all(Array.from({ length: pageCount }, () => openRenderPage(browser, server.url, (m) => pageErrors.push(m))));
  } catch (e) {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    throw e;
  }
  return {
    server,
    browser,
    pages,
    pageErrors,
    close: async () => {
      await browser.close().catch(() => {});
      await server.close().catch(() => {});
    },
  };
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
