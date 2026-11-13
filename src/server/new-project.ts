// The editor's "New project": the templates (GET /api/templates), and POST /api/new { template, name }
// which writes <folder of the open project>/<name>/<name>.json from the template (placeholder media
// included), starts another editor for it on a free port and answers its address — the page goes there.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type http from 'node:http';
import { createFromTemplate, listTemplates } from './templates.ts';
import { TOOL_ROOT, cacheSubdir } from './paths.ts';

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

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** A project name that is also a folder and file name: letters (any script), digits, - and _. */
export function projectName(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  return /^[\p{L}\p{N}_-]{1,60}$/u.test(s) ? s : null;
}

/** Start `ave preview <file>` on a free port, detached; resolve with its address once it listens. */
async function startEditor(file: string): Promise<string> {
  const port = await freePort();
  const log = path.join(cacheSubdir('editors'), `preview-${port}.log`);
  const fd = fs.openSync(log, 'w');
  const child = spawn(process.execPath, [path.join(TOOL_ROOT, 'ave.mjs'), 'preview', file, '--port', String(port)], {
    detached: true,
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  });
  child.unref();
  fs.closeSync(fd);
  for (let i = 0; i < 300; i++) {
    const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    const m = /preview: (http:\/\/\S+)/.exec(text);
    if (m) return m[1];
    if (child.exitCode !== null) throw new Error(`the editor for ${file} stopped: ${text.trim().slice(-400)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`the editor for ${file} did not start (log: ${log})`);
}

/** GET /api/templates, POST /api/new. False: not ours. */
export async function handleNewProject(req: http.IncomingMessage, res: http.ServerResponse, p: string, projectFile: string): Promise<boolean> {
  if (req.method === 'GET' && p === '/api/templates') {
    json(res, 200, {
      folder: path.dirname(projectFile),
      templates: listTemplates().map(({ id, title, titleZh, description, descriptionZh, canvas, needs }) => ({ id, title, titleZh, description, descriptionZh, canvas, needs: needs ?? null })),
    });
    return true;
  }
  if (req.method === 'POST' && p === '/api/new') {
    let body: any;
    try {
      body = await readBody(req);
    } catch {
      json(res, 400, { error: 'expected JSON' });
      return true;
    }
    const name = projectName(body.name);
    const template = String(body.template ?? '');
    if (!name) {
      json(res, 400, { error: 'name: letters, digits, - and _ only (1–60)' });
      return true;
    }
    if (template !== 'blank' && !listTemplates().some((t) => t.id === template)) {
      json(res, 400, { error: `no template "${template}"` });
      return true;
    }
    const file = path.join(path.dirname(projectFile), name, `${name}.json`);
    if (fs.existsSync(file)) {
      json(res, 409, { error: `${file} exists already`, file });
      return true;
    }
    try {
      await createFromTemplate(template, file);
      const url = await startEditor(file);
      json(res, 200, { file, url });
    } catch (e) {
      json(res, 500, { error: (e as Error).message, file });
    }
    return true;
  }
  return false;
}
