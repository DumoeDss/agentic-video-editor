import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../../server/server.ts';
import { cacheSubdir } from '../../server/paths.ts';
import { formatIssue } from '../../core/errors.ts';
import { EXIT, UsageError, err, out, parse, summary } from '../util.ts';
import { browserNeeds, defaultRenderWorkers } from '../../server/browser.ts';
import { prewarmBrowsers } from '../daemon-client.ts';
import { builtinPresets } from '../../hyperframes/preset.ts';
import { prerenderBuiltinPreviews } from '../../hyperframes/preview.ts';

export const usage =
  'ave preview [project.json] [--port 4870] [--host 127.0.0.1] [--open] [--tool-host] [--token <secret>] [--registry <indexPath>] [--secret <secretPath>]';

function ensureBlankProject(): string {
  const dir = cacheSubdir('tool-host');
  const file = path.join(dir, 'blank-project.json');
  if (!fs.existsSync(file)) {
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          schemaVersion: 1,
          canvas: { width: 1920, height: 1080, fps: 30, background: '#0e1116' },
          duration: 10,
          tracks: [
            {
              id: 'main',
              type: 'visual',
              clips: [
                {
                  id: 'title',
                  type: 'text',
                  text: 'Agent Video Editor',
                  start: 0,
                  duration: 5,
                  fontSize: 72,
                  color: '#ffffff',
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );
  }
  return file;
}

function writeAtomic(filePath: string, content: string, mode?: number): void {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, mode ? { encoding: 'utf8', mode } : 'utf8');
  fs.renameSync(tmp, abs);
}

export async function previewCmd(argv: string[]): Promise<number> {
  // a command that draws fetches the open fonts a project asks for and this machine lacks (docs/fonts.md)
  (await import('../../server/font-store.ts')).allowFontFetch();
  const { values, positionals } = parse(
    argv,
    {
      port: { type: 'string' },
      host: { type: 'string' },
      open: { type: 'boolean' },
      'tool-host': { type: 'boolean' },
      token: { type: 'string' },
      registry: { type: 'string' },
      secret: { type: 'string' },
    },
    usage,
  );
  const toolHost = Boolean(values['tool-host']);
  if (!toolHost && positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (toolHost && positionals.length > 1) throw new UsageError(`expected at most one project file\nusage: ${usage}`);

  const projectFile = positionals[0] ?? ensureBlankProject();
  const port = values.port !== undefined ? parseInt(values.port, 10) : toolHost ? 0 : 4870;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`invalid --port ${values.port}`);
  const host = values.host ?? '127.0.0.1';
  const token = values.token ?? (toolHost ? crypto.randomBytes(24).toString('hex') : undefined);

  let server;
  try {
    server = await startServer({
      projectFile,
      port,
      host,
      watch: true,
      token,
      toolHost,
      log: (m) => err(`[preview] ${m}`),
    });
  } catch (e: any) {
    if (e?.code === 'EADDRINUSE') throw new UsageError(`port ${port} is in use; pass --port <n> (or stop the other preview)`);
    throw e;
  }

  const entryUrl = token ? `${server.url}/${encodeURIComponent(token)}/` : `${server.url}/`;
  const healthUrl = `${server.url}/health`;

  const createdFiles: string[] = [];
  const cleanupRendezvous = () => {
    for (const f of createdFiles) {
      try {
        fs.rmSync(f, { force: true });
      } catch {
        /* best effort */
      }
    }
    createdFiles.length = 0;
  };

  if (values.secret && token) {
    const abs = path.resolve(values.secret);
    writeAtomic(abs, token, 0o600);
    createdFiles.push(abs);
  }
  if (values.registry) {
    const abs = path.resolve(values.registry);
    writeAtomic(
      abs,
      JSON.stringify(
        {
          tool: 'ave',
          pid: process.pid,
          host,
          port: server.port,
          url: server.url,
          entryUrl,
          healthUrl,
          ...(token ? { token } : {}),
          startedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    createdFiles.push(abs);
  }

  const load = server.state.load;
  for (const i of load.issues) err(formatIssue(i));
  if (toolHost) {
    out(
      JSON.stringify({
        ok: true,
        tool: 'ave',
        port: server.port,
        url: server.url,
        entryUrl,
        healthUrl,
        ...(token ? { token } : {}),
      }),
    );
  } else {
    out(`preview: ${entryUrl}`);
    out(load.project ? `project: ${load.file} — ${summary(load.project)}` : `project: ${load.file} — INVALID (the page shows the errors; fix the file and it reloads)`);
    out('watching the project file and its media for changes; Ctrl+C to stop');
  }

  // an editing session ends in a render: have its browsers started in the render daemon now
  if (load.project && !process.env.AVE_NO_DAEMON && !toolHost) {
    // as many as the render will use
    void prewarmBrowsers(browserNeeds(load.project), defaultRenderWorkers(load.project));
  }
  // the library's title component previews: rendered in the background now, not when first hovered
  if (!toolHost) {
    const n = prerenderBuiltinPreviews(builtinPresets());
    if (n) out(`rendering ${n} title component preview(s) in the background (AVE_PRERENDER=off skips it)`);
  }
  if (values.open && !toolHost) {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', entryUrl], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [entryUrl], { detached: true, stdio: 'ignore' }).unref();
  }
  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  cleanupRendezvous();
  await server.close();
  return EXIT.OK;
}
