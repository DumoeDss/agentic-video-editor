// The editor's component presets (docs/hyperframes.md): the list for the library panel (the
// project's components/ folder and this machine's library), their posters, and "use": a library
// preset is copied into the project before a clip refers to it.
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { listPresets, usePreset } from '../hyperframes/preset.ts';

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

/** /api/components (GET list), /api/components/poster?where=&id= (GET png), /api/components/use (POST). False: not ours. */
export async function handleComponents(req: http.IncomingMessage, res: http.ServerResponse, p: string, projectFile: string): Promise<boolean> {
  if (req.method === 'GET' && p === '/api/components') {
    const items = listPresets(projectFile).map((x) => ({
      id: x.id,
      where: x.where,
      title: x.meta.title,
      description: x.meta.description,
      category: x.meta.category,
      size: x.meta.size,
      duration: x.meta.duration,
      vars: x.meta.vars.map((v) => v.name),
      license: x.meta.license,
      poster: fs.existsSync(path.join(x.dir, 'poster.png')),
    }));
    json(res, 200, { items });
    return true;
  }
  if (req.method === 'GET' && p === '/api/components/poster') {
    const u = new URL(req.url ?? '/', 'http://x');
    const x = listPresets(projectFile).find((c) => c.id === u.searchParams.get('id') && c.where === u.searchParams.get('where'));
    const f = x && path.join(x.dir, 'poster.png');
    if (!f || !fs.existsSync(f)) {
      json(res, 404, { error: 'no poster' });
      return true;
    }
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
    return true;
  }
  if (req.method === 'POST' && p === '/api/components/use') {
    const body = await readBody(req);
    try {
      const r = usePreset(projectFile, String(body.id ?? ''), body.where === 'project' ? 'project' : 'library');
      json(res, 200, { src: r.src, copied: r.copied, size: r.meta.size, duration: r.meta.duration, title: r.meta.title, category: r.meta.category, sequential: !!r.meta.sequential });
    } catch (e) {
      json(res, 404, { error: (e as Error).message });
    }
    return true;
  }
  return false;
}
