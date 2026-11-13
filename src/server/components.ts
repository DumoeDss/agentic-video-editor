// The editor's component presets (docs/hyperframes.md, docs/titles.md): the list for the library panel
// (the project's components/ folder, this machine's library, the built-in title components), their
// posters and looping previews (rendered on first request when missing), and "use": a library or
// built-in preset is copied into the project before a clip refers to it.
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { listPresets, usePreset, type PresetRef } from '../hyperframes/preset.ts';
import { ensurePreview, previewPaths } from '../hyperframes/preview.ts';
import { scanHtmlDoc } from '../core/html-doc.ts';
import { vendorStatus } from './vendor.ts';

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

/** Does the preset's document need GSAP (its driver, or what its document uses)? */
function needsGsap(p: PresetRef): boolean {
  if (p.meta.driver) return p.meta.driver === 'gsap' || p.meta.driver === 'hyperframes';
  try {
    const info = scanHtmlDoc(fs.readFileSync(path.join(p.dir, p.meta.entry), 'utf8'));
    return info.usesGsap || info.runtime === 'hyperframes';
  } catch {
    return false;
  }
}

/** /api/components (GET list), /api/components/poster|preview?where=&id= (GET png / mp4), /api/components/use (POST). False: not ours. */
export async function handleComponents(req: http.IncomingMessage, res: http.ServerResponse, p: string, projectFile: string): Promise<boolean> {
  if (req.method === 'GET' && p === '/api/components') {
    // presets that need GSAP are left out when it is turned off (AVE_GSAP=off …): they could not be used
    const gsapOff = vendorStatus('gsap');
    const items = listPresets(projectFile)
      .map((x) => ({ x, gsap: needsGsap(x) }))
      .filter(({ gsap }) => !(gsap && gsapOff))
      .map(({ x, gsap }) => {
        const pv = previewPaths(x);
        return {
          id: x.id,
          where: x.where,
          title: x.meta.title,
          description: x.meta.description,
          category: x.meta.category,
          size: x.meta.size,
          duration: x.meta.duration,
          vars: x.meta.vars.map((v) => v.name),
          license: x.meta.license,
          gsap,
          // built-in posters are made on first request
          poster: x.where === 'builtin' || fs.existsSync(pv.poster),
          preview: x.where === 'builtin' || fs.existsSync(pv.preview),
        };
      });
    json(res, 200, { items });
    return true;
  }
  const m = /^\/api\/components\/(poster|preview)$/.exec(p);
  if (req.method === 'GET' && m) {
    const u = new URL(req.url ?? '/', 'http://x');
    const x = listPresets(projectFile).find((c) => c.id === u.searchParams.get('id') && c.where === u.searchParams.get('where'));
    if (!x) {
      json(res, 404, { error: 'no such component' });
      return true;
    }
    let f = previewPaths(x)[m[1] as 'poster' | 'preview'];
    if (!fs.existsSync(f) && x.where === 'builtin') {
      const r = await ensurePreview(x).catch((e) => ({ errors: [String(e?.message ?? e)], warnings: [] }) as any);
      if (r.errors?.length) {
        json(res, 500, { error: r.errors[0] });
        return true;
      }
      f = previewPaths(x)[m[1] as 'poster' | 'preview'];
    }
    if (!fs.existsSync(f)) {
      json(res, 404, { error: `no ${m[1]}` });
      return true;
    }
    res.writeHead(200, { 'content-type': m[1] === 'poster' ? 'image/png' : 'video/mp4', 'cache-control': 'no-cache', 'content-length': fs.statSync(f).size });
    fs.createReadStream(f).pipe(res);
    return true;
  }
  if (req.method === 'POST' && p === '/api/components/use') {
    const body = await readBody(req);
    try {
      const where = body.where === 'project' || body.where === 'builtin' ? body.where : 'library';
      const r = usePreset(projectFile, String(body.id ?? ''), where);
      json(res, 200, { src: r.src, copied: r.copied, size: r.meta.size, duration: r.meta.duration, title: r.meta.title, category: r.meta.category, sequential: !!r.meta.sequential });
    } catch (e) {
      json(res, 404, { error: (e as Error).message });
    }
    return true;
  }
  return false;
}
