// ave matte: a picture on a flat background (green / magenta screen, a white sheet) → a transparent PNG,
// with the edges un-mixed and de-spilled, optionally trimmed; --preview shows it over black, white, orange.
import fs from 'node:fs';
import path from 'node:path';
import { crop, keyPixels, previewSheet, readRgba, writePng } from '../../server/matte.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';

export const usage =
  'ave matte <picture> -o <out.png> [--key auto|#rrggbb] [--tolerance 0.16] [--softness 0.14] [--connected] [--trim px] [--preview sheet.png] [--json]';

export async function matteCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      o: { type: 'string', short: 'o' },
      key: { type: 'string' },
      tolerance: { type: 'string' },
      softness: { type: 'string' },
      connected: { type: 'boolean' },
      trim: { type: 'string' },
      preview: { type: 'string' },
      json: { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one picture\nusage: ${usage}`);
  if (!values.o) throw new UsageError(`-o <out.png> is required\nusage: ${usage}`);
  if (!/\.png$/i.test(values.o)) throw new UsageError('-o: the result is a PNG (transparency): name it .png');
  const num = (v: string | undefined, name: string, lo: number, hi: number) => {
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!(n >= lo && n <= hi)) throw new UsageError(`--${name} expects a number from ${lo} to ${hi}, got "${v}"`);
    return n;
  };
  const file = path.resolve(positionals[0]);
  if (!fs.existsSync(file)) throw new UsageError(`${file}: no such file`);
  const { w, h, px } = await readRgba(file);
  const rep = keyPixels(w, h, px, {
    key: values.key ?? 'auto',
    tolerance: num(values.tolerance, 'tolerance', 0, 1),
    softness: num(values.softness, 'softness', 0.001, 1),
    connected: !!values.connected,
    trim: num(values.trim, 'trim', 0, 10000),
  });
  const b = rep.out;
  const res = b.width === w && b.height === h ? px : crop(w, px, b);
  fs.mkdirSync(path.dirname(path.resolve(values.o)), { recursive: true });
  await writePng(values.o, b.width, b.height, res);
  if (values.preview) {
    const s = previewSheet(b.width, b.height, res);
    await writePng(values.preview, s.w, s.h, s.px);
  }
  const pct = (v: number) => `${(v * 100).toFixed(1)} %`;
  if (values.json) {
    printJson({ ok: true, file, ...rep, output: path.resolve(values.o), preview: values.preview ? path.resolve(values.preview) : null });
    return EXIT.OK;
  }
  out(`${path.resolve(values.o)}: ${b.width}×${b.height} (from ${w}×${h}), background ${rep.key}: ${pct(rep.transparent)} transparent, ${pct(rep.opaque)} opaque, ${pct(rep.soft)} soft edge`);
  if (rep.touches.length) out(`note: the subject touches the ${rep.touches.join(', ')} edge of the picture — cut off by the frame? (a straight edge shows when it is placed inside the film)`);
  if (rep.keyLike > 0.002) out(`note: ${pct(rep.keyLike)} of the kept pixels look like the background color — a patch left inside the subject, or a design color too close to the key (try --key with another color, or a smaller --tolerance)`);
  if (values.preview) out(`preview: ${path.resolve(values.preview)} (over black, white, orange: fringes show on one of them)`);
  return EXIT.OK;
}
