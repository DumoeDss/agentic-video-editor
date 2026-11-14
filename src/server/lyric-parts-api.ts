// GET /api/lyric-parts: the parts of the local lyric-motion engine for the editor (the library's "Lyric
// parts" and the pickers of the inspector) — the same catalog as `ave list lyric-parts`.
import type http from 'node:http';
import { locateEngine } from './lyric-engine.ts';
import { partsCatalog } from './lyric-catalog.ts';

/** False: not ours. */
export function handleLyricParts(req: http.IncomingMessage, res: http.ServerResponse, p: string): boolean {
  if (p !== '/api/lyric-parts' || req.method !== 'GET') return false;
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    const { engine, error } = locateEngine();
    if (!engine) send(200, { error });
    else send(200, partsCatalog(engine));
  } catch (e) {
    send(200, { error: (e as Error).message });
  }
  return true;
}
