import { alive, post, readState, logFile } from '../daemon-client.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';

export const usage = 'ave daemon [status|stop] [--json]';

/** Inspect or stop the warm render daemon that `ave frame` starts in the background. */
export async function daemonCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' } }, usage);
  const action = positionals[0] ?? 'status';
  if (!['status', 'stop'].includes(action)) throw new UsageError(`unknown action "${action}"; use status or stop`);
  const st = readState();
  const running = !!st && alive(st.pid);
  if (action === 'stop') {
    if (running) await post(st!.port, '/shutdown', {}, 3000).catch(() => {});
    if (values.json) printJson({ stopped: running });
    else out(running ? `stopped render daemon (pid ${st!.pid})` : 'no render daemon running');
    return EXIT.OK;
  }
  if (values.json) printJson({ running, pid: running ? st!.pid : null, port: running ? st!.port : null, log: logFile() });
  else out(running ? `render daemon running: pid ${st!.pid}, port ${st!.port}, log ${logFile()}` : 'no render daemon running');
  return EXIT.OK;
}
