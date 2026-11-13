// Acceptance checks of qualifiers, windows and the key view (docs/color.md, "Qualifiers and windows").
// Called at the end of scripts/acceptance-color.ts (colorSteps); artifacts in out/acceptance/color/.
import fs from 'node:fs';
import path from 'node:path';
import type { Step } from './acceptance-color.ts';

/** the helpers of scripts/acceptance-color.ts (passed in: importing it from here would be circular) */
type Helpers = typeof import('./acceptance-color.ts').H;
let rawRgb: Helpers['rawRgb'];

/** centroid (x, y) and count of the pixels brighter than half in a matte */
function centroid(png: string, w: number, h: number): { x: number; y: number; n: number } {
  const b = rawRgb(png);
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (b[(y * w + x) * 3] > 128) {
        sx += x + 0.5;
        sy += y + 0.5;
        n++;
      }
  return { x: sx / Math.max(1, n), y: sy / Math.max(1, n), n };
}

export async function colorKeySteps(step: Step, h: Helpers): Promise<void> {
  const { root, dir, sh, ave, assert, A, write, withPreview, film, sameGraded } = h;
  rawRgb = h.rawRgb;
  await step('qualifiers and windows: GPU key == CPU reference (every window type, rotated / scaled box), soft edges without steps (an 8-bit key would show them), the order of keyed layers, key radii in project px, denoise, keyed effect layers', () => {
    const r = sh(process.execPath, ['scripts/color-key-check.ts', '--out', path.join(dir, 'color-key-check.json')], { allowFail: true });
    assert(r.code === 0, r.stdout + r.stderr);
    return r.stdout.trim();
  });

  await step('keys on dark footage: speckles and flicker of qualifiers, raw and with the matte finesse the eyedropper adds to dark picks (a static noisy dark shot, the generated low-key plate with moving light; the dark 3D plate when promo/ is there)', () => {
    const plate = path.join(root, 'promo', 'assets', 'plate2.mp4');
    const r = sh(process.execPath, ['scripts/key-stability.ts', '--out', path.join(dir, 'key-stability')], { allowFail: true });
    assert(r.code === 0, r.stdout + r.stderr);
    return r.stdout.trim() + (fs.existsSync(plate) ? '' : '\n(promo/assets/plate2.mp4 not here: the synthetic shot only)');
  });

  await step('windows follow their clip (position / scale keyframes and rotation of the clip, keyframes of the window); qualifier × window; the key of an adjustment layer reads what is below it; ave frame --matte', () => {
    const lines: string[] = [];
    // a video clip that moves, scales and turns; its window moves inside it (keyframes of its own)
    const moving = write('keys-follow.json', {
      schemaVersion: 1,
      canvas: { width: 1280, height: 720, fps: 30 },
      tracks: [
        {
          id: 'v',
          type: 'visual',
          clips: [
            {
              id: 'shot',
              type: 'video',
              src: A('clip-720p30.mp4'),
              start: 0,
              duration: 3,
              position: [{ t: 0, v: [400, 300] }, { t: 3, v: [860, 420] }],
              scale: [{ t: 0, v: 0.5 }, { t: 3, v: 0.8 }],
              rotation: 15,
              grade: [{ type: 'primary', offset: [0, 0, 0, 2], windows: [{ type: 'ellipse', center: [{ t: 0, v: [320, 200] }, { t: 3, v: [960, 520] }], radius: 90 }] }],
            },
          ],
        },
      ],
    });
    const lay = JSON.parse(ave('layout', moving, '--time', '0', '--time', '1.5', '--time', '2.9', '--json').stdout);
    for (const [i, t] of [0, 1.5, 2.9].entries()) {
      const out = path.join(dir, `keys-follow-${i}.png`);
      ave('frame', moving, '--time', String(t), '--matte', 'shot:0', '-o', out);
      const it = lay.frames[i].items.find((x: any) => x.id === 'shot');
      // the window's center in the box at that time → the canvas through the clip's corners
      const u = t / 3;
      const c = [320 + (960 - 320) * u, 200 + (520 - 200) * u];
      const [c0, c1, , c3] = it.corners;
      const want = [c0[0] + ((c1[0] - c0[0]) * c[0]) / it.size.w + ((c3[0] - c0[0]) * c[1]) / it.size.h, c0[1] + ((c1[1] - c0[1]) * c[0]) / it.size.w + ((c3[1] - c0[1]) * c[1]) / it.size.h];
      const got = centroid(out, 1280, 720);
      const scale = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) / it.size.w;
      const area = Math.PI * (90 * scale) ** 2;
      assert(Math.hypot(got.x - want[0], got.y - want[1]) < 2 && Math.abs(got.n / area - 1) < 0.05, `t ${t}: key centroid ${got.x.toFixed(1)},${got.y.toFixed(1)} (${got.n} px), expected ${want.map((v: number) => v.toFixed(1))} (${Math.round(area)} px)`);
      lines.push(`t ${t} s: the window (keyframed in the clip) is at ${got.x.toFixed(1)}, ${got.y.toFixed(1)} on the canvas, expected ${want.map((v: number) => v.toFixed(1)).join(', ')} through the clip's position / scale ${scale.toFixed(3)} / rotation 15° (area ${got.n} px, expected ${Math.round(area)})`);
    }
    // a cropped clip (a source rectangle, cover): windows stay in the box, whatever part of the source it shows
    const cropped = write('keys-crop.json', film({ clipGrade: [{ type: 'primary', offset: [0, 0, 0, 2], windows: [{ type: 'ellipse', center: [960, 200], radius: 80 }] }] }));
    const cj = JSON.parse(fs.readFileSync(cropped, 'utf8'));
    cj.tracks[0].clips[0].crop = { rect: [200, 100, 480, 270] };
    fs.writeFileSync(cropped, JSON.stringify(cj, null, 1));
    ave('frame', cropped, '--time', '1', '--matte', 'shot:0', '-o', path.join(dir, 'keys-crop.png'));
    const cc = centroid(path.join(dir, 'keys-crop.png'), 1280, 720);
    assert(Math.hypot(cc.x - 960, cc.y - 200) < 1.5 && Math.abs(cc.n / (Math.PI * 80 * 80) - 1) < 0.05, `cropped clip: key at ${cc.x.toFixed(1)},${cc.y.toFixed(1)} (${cc.n} px), expected 960,200`);
    lines.push(`a clip cropped to a source rectangle: its window stays where the box says (${cc.x.toFixed(1)}, ${cc.y.toFixed(1)}, expected 960, 200)`);
    // the shortest forms: a window without its shape is centred in the box, 60 % of it — on a clip that
    // is scaled and moved (its box), and on an adjustment layer (the frame)
    const short = write('keys-short.json', film({ clipGrade: [{ type: 'primary', offset: [0, 0, 0, 2], windows: [{ type: 'ellipse' }] }], adj: { grade: [{ type: 'primary', saturation: 0, windows: [{ type: 'gradient' }] }] } }));
    const sj = JSON.parse(fs.readFileSync(short, 'utf8'));
    Object.assign(sj.tracks[0].clips[0], { scale: 0.5, position: [400, 260] });
    fs.writeFileSync(short, JSON.stringify(sj, null, 1));
    ave('frame', short, '--time', '1', '--matte', 'shot:0', '-o', path.join(dir, 'keys-short.png'));
    const sc = centroid(path.join(dir, 'keys-short.png'), 1280, 720);
    const sArea = Math.PI * (0.3 * 1280 * 0.5) * (0.3 * 720 * 0.5);
    assert(Math.hypot(sc.x - 400, sc.y - 260) < 1.5 && Math.abs(sc.n / sArea - 1) < 0.05, `{"type": "ellipse"} on a scaled clip: ${sc.x.toFixed(1)},${sc.y.toFixed(1)} (${sc.n} px), expected 400,260 (${Math.round(sArea)} px)`);
    ave('frame', short, '--time', '1', '--matte', 'film:0', '-o', path.join(dir, 'keys-short-adj.png'));
    const ga = rawRgb(path.join(dir, 'keys-short-adj.png'));
    const rowMean = (y: number) => {
      let s = 0;
      for (let x = 0; x < 1280; x++) s += ga[(y * 1280 + x) * 3];
      return s / 1280 / 255;
    };
    const [r0, r30, r60] = [rowMean(2), rowMean(Math.round(720 * 0.3)), rowMean(Math.round(720 * 0.6) + 2)];
    assert(r0 > 0.97 && Math.abs(r30 - 0.5) < 0.03 && r60 < 0.02, `{"type": "gradient"} on an adjustment layer: rows 0 / 30 % / 60 %: ${r0.toFixed(3)} ${r30.toFixed(3)} ${r60.toFixed(3)}`);
    lines.push(`shortest forms: {"type": "ellipse"} on a clip scaled 0.5 at 400,260 → key at ${sc.x.toFixed(1)}, ${sc.y.toFixed(1)}, ${sc.n} px (expected ${Math.round(sArea)}); {"type": "gradient"} on an adjustment layer → key ${r0.toFixed(2)} at the top, ${r30.toFixed(2)} at 30 %, ${r60.toFixed(2)} at 60 % of the frame`);
    // qualifier × window: reds, only in the top half (the test clip's red bar is at the left)
    const qw = write('keys-qw.json', film({ clipGrade: [{ type: 'primary', saturation: 0, qualifier: { hue: { center: 103, width: 30, soft: 10 } }, windows: [{ type: 'rect', rect: [0, 0, 1280, 360] }] }] }));
    ave('frame', qw, '--time', '1', '--matte', 'shot:0', '-o', path.join(dir, 'keys-qw.png'));
    ave('frame', qw, '--time', '1', '--grade', 'off', '-o', path.join(dir, 'keys-qw-src.png'));
    const m = rawRgb(path.join(dir, 'keys-qw.png'));
    const src = rawRgb(path.join(dir, 'keys-qw-src.png'));
    let redTop = 0;
    let redTopKeyed = 0;
    let redBottomKeyed = 0;
    let otherTopKeyed = 0;
    for (let y = 40; y < 680; y++)
      for (let x = 0; x < 1280; x++) {
        if (Math.abs(y - 360) < 4) continue;
        const i = (y * 1280 + x) * 3;
        const red = src[i] > 180 && src[i + 1] < 60 && src[i + 2] < 60;
        const keyed = m[i] > 128;
        if (red && y < 360) (redTop++, keyed && redTopKeyed++);
        if (red && y > 360 && keyed) redBottomKeyed++;
        if (!red && y < 360 && keyed && src[i] + src[i + 1] + src[i + 2] > 60) otherTopKeyed++;
      }
    assert(redTop > 1000 && redTopKeyed / redTop > 0.99 && redBottomKeyed === 0 && otherTopKeyed < 1280 * 320 * 0.0025, `qualifier × window: red top ${redTopKeyed}/${redTop}, red bottom keyed ${redBottomKeyed}, other colors in the top keyed ${otherTopKeyed}`);
    lines.push(`qualifier (reds) × window (top half): ${redTopKeyed} of ${redTop} red pixels in the top keyed, 0 red pixels below, ${otherTopKeyed} other pixels in the top (edges of the red bar)`);
    // an adjustment layer: its key reads the picture below it (the red bar of the video)
    const adj = write('keys-adj.json', film({ adj: { grade: [{ type: 'primary', saturation: 0, qualifier: { hue: { center: 103, width: 30, soft: 10 } } }] } }));
    ave('frame', adj, '--time', '1', '--matte', 'film:0', '-o', path.join(dir, 'keys-adj.png'));
    const ma = rawRgb(path.join(dir, 'keys-adj.png'));
    let agree = 0;
    let n = 0;
    for (let y = 40; y < 680; y += 2)
      for (let x = 0; x < 1280; x += 2) {
        const i = (y * 1280 + x) * 3;
        const red = src[i] > 180 && src[i + 1] < 60 && src[i + 2] < 60;
        const strong = red || src[i] + src[i + 1] + src[i + 2] < 400;
        if (!strong) continue;
        n++;
        if (red === ma[i] > 128) agree++;
      }
    assert(agree / n > 0.98, `adjustment layer key vs the reds below it: ${agree}/${n}`);
    lines.push(`the key of an adjustment layer (qualifier on reds) matches the reds of the video below it on ${((100 * agree) / n).toFixed(1)} % of the pixels (the rest: edges)`);
    return lines.join('\n');
  });

  await step('color page: qualifier (eyedropper on the picture, hue band dragged), windows (added, dragged on the picture, Delete, undo), key view (B/W and highlight) == ave frame --matte — all file edits', async () => {
    const lines: string[] = [];
    const f = write('page-c.json', film({ clipGrade: [{ type: 'primary', name: 'p', saturation: 0.3 }] }));
    const { launchBrowser } = await import('../src/server/browser.ts');
    await withPreview(f, async (url) => {
      const browser = await launchBrowser({ gpu: true });
      try {
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1100 } })).newPage();
        await page.goto(`${url}/#f=45`);
        await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
        await page.click('[data-cmd="mode-color"]');
        await page.evaluate(() => (window as any).__aveColor.selectClip('shot', 0));
        const read = () => JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips[0].grade[0];
        const settle = async () => {
          await page.waitForFunction(() => !(window as any).__aveEditor.busy);
          await new Promise((r) => setTimeout(r, 500));
        };
        const canvasBox = async () => (await (await page.$('#canvas'))!.boundingBox())!;
        // canvas px (project) → page px
        const at = async (x: number, y: number) => {
          const b = await canvasBox();
          return [b.x + (x / 1280) * b.width, b.y + (y / 720) * b.height] as const;
        };
        // the eyedropper: arm it, drag over the red bar
        await page.click('[data-cmd="tool-qualifier"]');
        await page.click('[data-cmd="qual-pick"]');
        const [ax, ay] = await at(40, 300);
        const [bx, by] = await at(140, 420);
        await page.mouse.move(ax, ay);
        await page.mouse.down();
        for (let i = 1; i <= 6; i++) await page.mouse.move(ax + ((bx - ax) * i) / 6, ay + ((by - ay) * i) / 6);
        await page.mouse.up();
        await settle();
        const q = read().qualifier;
        assert(q?.hue && Math.abs(q.hue.center - 103) < 6, `qualifier from the eyedropper: ${JSON.stringify(q)}`);
        lines.push(`eyedropper over the red bar → "qualifier": ${JSON.stringify(q)}`);
        // the hue bar: drag the band 30 px to the right → its center moves, nothing else
        const hb = (await (await page.$('[data-param="hue"] .cg-qbar'))!.boundingBox())!;
        const hx = hb.x + (hb.width * q.hue.center) / 360;
        await page.mouse.move(hx, hb.y + hb.height / 2);
        await page.mouse.down();
        for (let i = 1; i <= 6; i++) await page.mouse.move(hx + i * 5, hb.y + hb.height / 2);
        await page.mouse.up();
        await settle();
        const q2 = read().qualifier;
        assert(Math.abs(q2.hue.center - (q.hue.center + 30)) < 1 && q2.hue.width === q.hue.width && JSON.stringify(q2.sat) === JSON.stringify(q.sat), `hue band dragged: ${JSON.stringify(q2)}`);
        lines.push(`drag the hue band 30 px → center ${q.hue.center} → ${q2.hue.center}° (width, soft, saturation, luma unchanged)`);
        await page.keyboard.press('Control+z');
        await settle();
        assert(read().qualifier.hue.center === q.hue.center, 'undo of the hue band');
        // windows: add an ellipse (middle of the box), drag it on the picture, Delete, undo
        await page.click('[data-cmd="tool-windows"]');
        await page.click('[data-cmd="win-add-ellipse"]');
        await settle();
        const w0 = read().windows?.[0];
        assert(w0 && w0.type === 'ellipse' && w0.center[0] === 640 && w0.center[1] === 360, `added window: ${JSON.stringify(w0)}`);
        const before = fs.readFileSync(f, 'utf8');
        const [cx, cy] = await at(640, 360);
        const [dx] = await at(740, 360);
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        for (let i = 1; i <= 8; i++) await page.mouse.move(cx + ((dx - cx) * i) / 8, cy);
        await page.mouse.up();
        await settle();
        const w1 = read().windows[0];
        assert(Math.abs(w1.center[0] - 740) < 2 && w1.center[1] === 360 && JSON.stringify(w1.radius) === JSON.stringify(w0.radius), `dragged window: ${JSON.stringify(w1)}`);
        const changed = fs.readFileSync(f, 'utf8').split('\n').filter((l, i) => l !== before.split('\n')[i]);
        assert(changed.length === 1, `one changed line expected: ${changed.join(' | ')}`);
        lines.push(`+ Ellipse → ${JSON.stringify(w0)}; dragged 100 px on the picture → center ${JSON.stringify(w1.center)} (one line of the file changed)`);
        await page.keyboard.press('Delete');
        await settle();
        assert(!read().windows && JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips.length === 1, `Delete: ${JSON.stringify(read().windows)}`);
        await page.keyboard.press('Control+z');
        await settle();
        assert(read().windows?.length === 1, 'undo of Delete');
        lines.push('Delete removes the selected window (the clip stays), Ctrl+Z brings it back');
        // the key view == ave frame --matte (B/W and highlight)
        for (const mode of ['bw', 'highlight'] as const) {
          await page.click(`[data-cmd="key-${mode}"]`);
          await page.waitForFunction(() => !(window as any).__aveEditor.busy);
          await new Promise((r) => setTimeout(r, 1200));
          const url64: string = await page.evaluate(() => (document.getElementById('canvas') as HTMLCanvasElement).toDataURL('image/png'));
          const shown = path.join(dir, `page-c-key-${mode}.png`);
          fs.writeFileSync(shown, Buffer.from(url64.split(',')[1], 'base64'));
          const exp = path.join(dir, `page-c-matte-${mode}.png`);
          ave('frame', f, '--time', '45f', '--matte', 'shot:0', ...(mode === 'highlight' ? ['--highlight'] : []), '-o', exp);
          lines.push(`key view ${mode === 'bw' ? 'B/W' : 'highlight'} vs ave frame --matte${mode === 'highlight' ? ' --highlight' : ''}: ${sameGraded(`key view ${mode}`, rawRgb(shown), rawRgb(exp), 1280 * 720)}`);
        }
        await page.click('[data-cmd="key-off"]');
      } finally {
        await browser.close();
      }
    });
    return lines.join('\n');
  });
}
