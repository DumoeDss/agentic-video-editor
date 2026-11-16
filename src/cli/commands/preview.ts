import { spawn } from 'node:child_process';
import { startServer } from '../../server/server.ts';
import { formatIssue } from '../../core/errors.ts';
import { EXIT, UsageError, err, out, parse, summary } from '../util.ts';
import { browserNeeds, defaultRenderWorkers } from '../../server/browser.ts';
import { prewarmBrowsers } from '../daemon-client.ts';
import { builtinPresets } from '../../hyperframes/preset.ts';
import { prerenderBuiltinPreviews } from '../../hyperframes/preview.ts';

export const usage = 'ave preview <project.json> [--port 4870] [--host 127.0.0.1] [--open]';

export async function previewCmd(argv: string[]): Promise<number> {
  // a command that draws fetches the open fonts a project asks for and this machine lacks (docs/fonts.md)
  (await import('../../server/font-store.ts')).allowFontFetch();
  const { values, positionals } = parse(
    argv,
    { port: { type: 'string' }, host: { type: 'string' }, open: { type: 'boolean' } },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  const port = values.port ? parseInt(values.port, 10) : 4870;
  let server;
  try {
    server = await startServer({
      projectFile: positionals[0],
      port,
      host: values.host ?? '127.0.0.1',
      watch: true,
      log: (m) => err(`[preview] ${m}`),
    });
  } catch (e: any) {
    if (e?.code === 'EADDRINUSE') throw new UsageError(`port ${port} is in use; pass --port <n> (or stop the other preview)`);
    throw e;
  }
  const load = server.state.load;
  for (const i of load.issues) err(formatIssue(i));
  out(`preview: ${server.url}/`);
  out(load.project ? `project: ${load.file} — ${summary(load.project)}` : `project: ${load.file} — INVALID (the page shows the errors; fix the file and it reloads)`);
  out('watching the project file and its media for changes; Ctrl+C to stop');
  // an editing session ends in a render: have its browsers started in the render daemon now
  if (load.project && !process.env.AVE_NO_DAEMON) {
    // as many as the render will use
    void prewarmBrowsers(browserNeeds(load.project), defaultRenderWorkers(load.project));
  }
  // the library's title component previews: rendered in the background now, not when first hovered
  const n = prerenderBuiltinPreviews(builtinPresets());
  if (n) out(`rendering ${n} title component preview(s) in the background (AVE_PRERENDER=off skips it)`);
  if (values.open) {
    const url = `${server.url}/`;
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  await server.close();
  return EXIT.OK;
}
