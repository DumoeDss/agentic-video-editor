import { browserArgs, gpuMode, launchBrowser, webglRenderer } from '../../server/browser.ts';
import { EXIT, out, parse, printJson } from '../util.ts';

export const usage = 'ave gpu [--json]';

/** Which WebGL implementation headless Chrome uses for module clips (and with which flags). */
export async function gpuCmd(argv: string[]): Promise<number> {
  const { values } = parse(argv, { json: { type: 'boolean' } }, usage);
  const rows: Array<{ use: string; mode: string; renderer: string; hardware: boolean; flags: string[] }> = [];
  for (const [use, gpu] of [
    ['projects with module clips', true],
    ['all other projects', false],
  ] as const) {
    const b = await launchBrowser({ gpu });
    try {
      const page = await (await b.newContext()).newPage();
      const renderer = await webglRenderer(page);
      rows.push({ use, mode: gpu ? gpuMode() : 'off', renderer, hardware: !/swiftshader|llvmpipe|software|unavailable/i.test(renderer), flags: browserArgs(gpu) });
    } finally {
      await b.close();
    }
  }
  if (values.json) printJson({ env: process.env.AVE_GPU ?? null, rows });
  else {
    for (const r of rows) out(`${r.use.padEnd(28)} AVE_GPU=${r.mode.padEnd(9)} ${r.hardware ? 'HARDWARE' : 'software'}  ${r.renderer}`);
    out('switch with AVE_GPU=hardware (default) | software (SwiftShader, same pixels on every machine) | off');
  }
  return EXIT.OK;
}
