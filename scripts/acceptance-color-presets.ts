// Acceptance checks of stage D (docs/color.md, "Presets, copy and the clip strip"): the built-in presets
// on dark footage and saturated graphics, `ave color copy | preset | window`, the suggestion's notes, and
// the color page's copy / paste, presets, clip strip, the library's grade presets and the qualifier's
// keyframe buttons. Called at the end of scripts/acceptance-color.ts; artifacts in out/acceptance/color/.
import fs from 'node:fs';
import path from 'node:path';
import type { Step } from './acceptance-color.ts';

type Helpers = typeof import('./acceptance-color.ts').H;

/** lines of the changed region (between the common start and the common end) */
function changedLines(a: string, b: string): number {
  const x = a.split('\n');
  const y = b.split('\n');
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let s = 0;
  while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
  return Math.max(x.length, y.length) - p - s;
}

export async function colorPresetSteps(step: Step, h: Helpers): Promise<void> {
  const { root, dir, sh, ave, assert, A, write, withPreview, film } = h;

  await step('grade presets: 12 built-in starting points rendered on dark footage and on saturated graphics (contact sheet + numbers): none clips white beyond the picture, crushes the dark shot or blacks it out', async () => {
    // the display luma (%) a preset gives to pure black (the CPU reference): a lifted-toe look (film
    // print, faded matte) raises a dark shot by that much by design
    await import('../src/core/registries.ts');
    const { reg } = await import('../src/core/hub.ts');
    const { GRADE_PRESETS } = await import('../src/presets/grade-presets.ts');
    const { gradeCpu } = await import('../src/core/grade/reference.ts');
    const { resolveInputSpace } = await import('../src/core/grade/spaces.ts');
    const blackLevel = (id: string) => {
      const layers = GRADE_PRESETS.find((p) => p.id === id)!.grade.map((l) => reg().gradeLayers.require(l.type as string).schema().parse(l) as Record<string, any>);
      const q = gradeCpu(layers, resolveInputSpace('rec709'), [0, 0, 0])!.out;
      return Math.max(0, (0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]) * 100);
    };
    const plate = path.join(root, 'promo', 'assets', 'plate2.mp4');
    const out = path.join(dir, 'presets');
    const args = ['scripts/grade-presets-sheet.ts', '--out', out, ...(fs.existsSync(plate) ? ['--plate', plate, '--at', '6'] : [])];
    sh(process.execPath, args);
    const stats = JSON.parse(fs.readFileSync(path.join(out, 'stats.json'), 'utf8')) as Record<string, Record<string, { meanLuma: number; white: number; black: number; sat: number }>>;
    const o = stats.original;
    const lines: string[] = [`sheet ${path.join(out, 'presets-sheet.png')} (dark footage: ${fs.existsSync(plate) ? 'the 3D plate' : 'the generated low-key plate'})`];
    for (const [id, s] of Object.entries(stats)) {
      if (id === 'original') continue;
      const d = s['dark footage'];
      const g = s['saturated graphics'];
      // white: never more than the picture had; the dark shot keeps a recognizable level
      assert(g.white <= o['saturated graphics'].white + 0.2 && d.white <= o['dark footage'].white + 0.2, `${id}: clips white (${d.white} / ${g.white} %)`);
      // brighter by at most 40 % or 2 points, plus the preset's own black level (a lifted toe is a look,
      // an exposure push on a dark shot is not)
      const lift = blackLevel(id);
      const od = o['dark footage'].meanLuma;
      assert(d.meanLuma >= od * 0.4 && d.meanLuma <= Math.max(od * 1.4, od + 2) + lift, `${id}: dark shot mean luma ${d.meanLuma} % (original ${od} %, the preset's black ${lift.toFixed(1)} %)`);
      assert(g.black <= o['saturated graphics'].black + 1, `${id}: crushes the graphic (${g.black} %)`);
      lines.push(`${id.padEnd(15)} dark: luma ${d.meanLuma} % (was ${od}; black → ${lift.toFixed(1)} %) black ${d.black} % · graphics: luma ${g.meanLuma} % sat ${g.sat} (was ${o['saturated graphics'].sat}) white ${g.white} %`);
    }
    if (fs.existsSync(plate)) {
      // docs/color.md quotes these numbers of the 3D plate: they are the ones measured here
      const doc = fs.readFileSync(path.join(root, 'docs', 'color.md'), 'utf8').replace(/\s+/g, ' ');
      const para = /On the dark 3D plate .*?more white than the picture itself \([^)]*\)/.exec(doc)?.[0] ?? '';
      const dk = (id: string) => stats[id]['dark footage'];
      const hard = ['noir', 'bleach-bypass'];
      const others = Math.max(...Object.keys(stats).filter((id) => id !== 'original' && !hard.includes(id)).map((id) => dk(id).black));
      const says = [
        `mean luma ${Math.round(o['dark footage'].meanLuma)} %`,
        `Noir ${dk('noir').black} %, Bleach bypass ${dk('bleach-bypass').black} %`,
        `the others at most ${others} %`,
        `the shot itself: ${o['dark footage'].black} %`,
        `to a mean of ${Math.round(dk('day-for-night').meanLuma)} %${dk('day-for-night').black === 0 ? ' with no pixel crushed' : ''}`,
        `picture itself (${o['saturated graphics'].white} %; Noir ${stats.noir['saturated graphics'].white} %)`,
      ];
      for (const x of says) assert(para.includes(x), `docs/color.md (presets on the 3D plate) does not say "${x}":\n${para}`);
      lines.push(`docs/color.md quotes the plate's numbers: ${says.join(' · ')}`);
    }
    return lines.join('\n');
  });

  await step('the guide\'s grading-by-numbers example (ave guide loop): every number it quotes is what ave scope says on the 3D plate at that step (needs promo/assets/plate2.mp4)', () => {
    const plate = path.join(root, 'promo', 'assets', 'plate2.mp4');
    if (!fs.existsSync(plate)) return 'skipped (promo/assets/plate2.mp4 not present: the example was measured on it)';
    const loop = fs.readFileSync(path.join(root, 'docs', 'agent', 'loop.md'), 'utf8');
    const block = /A worked example on a dark 3D shot[\s\S]*?```text\n([\s\S]*?)```/.exec(loop)?.[1] ?? '';
    assert(block, 'the worked example block');
    const balance = { type: 'primary', name: 'balance', temperature: -12 };
    const balance2 = { ...balance, gamma: [0, 0, 0.03, 0] };
    const cool = { type: 'primary', name: 'cool contrast', temperature: -10, contrast: 1.25, blacks: -0.04, saturation: 0.9 };
    // the steps of the example: its grade, the line of the block, the numbers that line quotes
    const steps: Array<{ grade: unknown[]; line: string; says: string[] }> = [
      { grade: [], line: 'read', says: ['black 0.4%', 'median 21.6%', 'peak 94.5%', 'shadows yellow 1.8 %', 'midtones orange 4.7 %', 'highlights yellow 4.2 %'] },
      { grade: [balance], line: 'temperature -12', says: ['shadows neutral', 'highlights neutral', 'midtones yellow 3.1 %'] },
      { grade: [balance2], line: '+ gamma [0, 0, 0.03, 0]', says: ['midtones orange 1.9 %'] },
      { grade: [balance2, cool], line: '→ median 19.2%', says: ['median 19.2%', 'peak 96.9%', 'B 0.57', 'crushed black 3.9%', 'highlights sky blue 2.7 %'] },
      { grade: [balance2, { ...cool, highlights: -0.15 }], line: '+ highlights -0.15', says: ['peak 94.9%', 'B 0.27'] },
      { grade: [balance2, { type: 'primary', name: 'warm soft', temperature: 14, contrast: 0.92, lift: [0, 0, 0, 0.015], saturation: 0.75, highlights: -0.2 }], line: '→ black 2%', says: ['black 2%', 'median 23.1%', 'peak 90.2%', 'midtones orange 2.9 %'] },
    ];
    const lines: string[] = [];
    for (const s of steps) {
      const f = write('guide-example.json', { schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'shot', type: 'video', src: path.relative(dir, plate).replace(/\\/g, '/'), start: 0, in: 6, duration: 2, muted: true, grade: s.grade }] }] });
      const scope = ave('scope', f, '--time', '0.5').stdout;
      const line = block.split('\n').find((l) => l.includes(s.line)) ?? '';
      for (const x of s.says) {
        assert(line.includes(x), `the example's line "${s.line}" does not quote "${x}"`);
        assert(scope.includes(x), `ave scope at "${s.line}" does not say "${x}":\n${scope}`);
      }
      lines.push(`${s.line}: ${s.says.join(' · ')}`);
    }
    return lines.join('\n');
  });

  await step('ave color copy / preset / window: grades written into the file with minimal edits (keyframes kept), presets listed / applied / saved into grades/, a default window from the clip\'s box; the suggestion says when an area is nearly neutral', () => {
    const lines: string[] = [];
    const f = write('d-cli.json', film({ clipGrade: [{ type: 'primary', name: 'balance', temperature: -4 }, { type: 'primary', name: 'push', gain: [{ t: 0, v: [1, 1, 1, 0.95] }, { t: 2, v: [1, 1, 1, 1.05] }] }] }));
    // a second shot to copy onto
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    j.tracks[0].clips.push({ id: 'shot2', type: 'video', src: A('clip-720p30.mp4'), start: 3, duration: 2 });
    fs.writeFileSync(f, JSON.stringify(j, null, 1));
    fs.rmSync(path.join(dir, 'grades'), { recursive: true, force: true });
    const before = fs.readFileSync(f, 'utf8');
    const read = () => JSON.parse(fs.readFileSync(f, 'utf8'));
    ave('color', 'copy', f, '--from', 'shot', '--to', 'shot2');
    const s2 = read().tracks[0].clips.find((c: any) => c.id === 'shot2');
    assert(JSON.stringify(s2.grade) === JSON.stringify(read().tracks[0].clips[0].grade), `copy: ${JSON.stringify(s2.grade)}`);
    const changed = changedLines(before, fs.readFileSync(f, 'utf8'));
    lines.push(`copy shot → shot2: the 2 layers (keyframes included) written into shot2 (${changed} lines changed)`);
    const list = ave('color', 'preset', 'list', f).stdout;
    assert(/film-print\s+builtin/.test(list) && list.split('\n').filter((l) => /builtin/.test(l)).length >= 8, list.slice(0, 400));
    ave('color', 'preset', 'apply', f, '--preset', 'film-print', '--clip', 'shot2', '--append');
    assert(read().tracks[0].clips.find((c: any) => c.id === 'shot2').grade.length === 4, 'preset appended');
    ave('color', 'preset', 'apply', f, '--preset', 'noir', '--clip', 'shot2');
    assert(read().tracks[0].clips.find((c: any) => c.id === 'shot2').grade[0].name === 'noir', 'preset replaces');
    lines.push('preset film-print appended to shot2 (2 + 2 layers), then noir replacing its grade');
    const saved = ave('color', 'preset', 'save', f, '--clip', 'shot', '--name', 'our-look').stdout;
    const file = path.join(dir, 'grades', 'our-look.json');
    assert(fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).grade.length === 2, saved);
    assert(/our-look\s+project/.test(ave('color', 'preset', 'list', f).stdout), 'saved preset listed');
    lines.push(`preset save → grades/our-look.json (listed as a project preset)`);
    const w = JSON.parse(ave('color', 'window', f, '--clip', 'shot', '--layer', '1', '--add', 'ellipse', '--size', '0.5', '--json').stdout);
    assert(w.window.center[0] === 640 && w.window.center[1] === 360 && w.window.radius[0] === 320 && w.window.radius[1] === 180, JSON.stringify(w));
    assert(ave('validate', f).code === 0, 'still valid');
    lines.push(`window --add ellipse --size 0.5 → ${JSON.stringify(w.window)} (the clip's box ${w.box.join('×')})`);
    // a nearly neutral area: luma only, and said so
    const warm = write('d-neutral.json', { schemaVersion: 1, canvas: { width: 320, height: 180, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'card', type: 'color', color: '#e6e0d6', start: 0, duration: 1, grade: [{ type: 'primary', name: 'p' }] }] }] });
    const sj = JSON.parse(ave('color', 'sample', warm, '--clip', 'card', '--time', '0', '--at', '100,60,80,40', '--suggest-qualifier', '--json').stdout);
    assert(!sj.suggestedQualifier.hue && sj.suggestedQualifier.lum && sj.suggestedNotes.some((n: string) => /close to neutral/.test(n)), JSON.stringify(sj.suggestedNotes));
    lines.push(`a warm white area: ${JSON.stringify(sj.suggestedQualifier)} — "${sj.suggestedNotes[0]}"`);
    return lines.join('\n');
  });

  await step('color page: copy / paste a grade (and Shift = add), presets (apply, save into grades/), the clip strip (graded marks, click selects, Alt+click pastes), the library\'s grade presets, the qualifier\'s keyframe buttons — all file edits', async () => {
    const lines: string[] = [];
    const f = write('page-d.json', film({ clipGrade: [{ type: 'primary', name: 'base', saturation: 1.2, qualifier: { hue: { center: 103, width: 30, soft: 15 } } }] }));
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    j.tracks[0].clips.push({ id: 'shot2', type: 'video', src: A('clip-720p30.mp4'), start: 3, duration: 2 });
    fs.writeFileSync(f, JSON.stringify(j, null, 1));
    fs.rmSync(path.join(dir, 'grades', 'from-page.json'), { force: true });
    const { launchBrowser } = await import('../src/server/browser.ts');
    await withPreview(f, async (url) => {
      const browser = await launchBrowser({ gpu: true });
      try {
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1100 } })).newPage();
        await page.goto(`${url}/#f=45`);
        await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
        await page.click('[data-cmd="mode-color"]');
        await page.evaluate(() => (window as any).__aveColor.selectClip('shot', 0));
        const read = () => JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips;
        const settle = async () => {
          await page.waitForFunction(() => !(window as any).__aveEditor.busy);
          await new Promise((r) => setTimeout(r, 500));
        };
        // the strip: both shots, the graded one marked
        await page.waitForSelector('.cg-stripclip[data-clip="shot2"]');
        const strip = await page.evaluate(() => [...document.querySelectorAll('.cg-stripclip')].map((b) => `${(b as HTMLElement).dataset.clip}${(b as HTMLElement).dataset.graded ? '*' : ''}`));
        assert(strip.join() === 'shot*,shot2', `strip ${strip}`);
        // copy, then Alt+click shot2 in the strip: pasted
        await page.click('[data-cmd="grade-copy"]');
        await page.waitForFunction(() => !(document.querySelector('[data-cmd="grade-paste"]') as HTMLButtonElement).disabled);
        await page.click('.cg-stripclip[data-clip="shot2"]', { modifiers: ['Alt'] });
        await settle();
        assert(JSON.stringify(read()[1].grade) === JSON.stringify(read()[0].grade), `pasted: ${JSON.stringify(read()[1].grade)}`);
        lines.push(`strip ${strip.join(' ')} (* = graded); Copy grade, Alt+click shot2 in the strip → shot2 has the same grade (qualifier included)`);
        // click shot2: selected, the playhead moves into it
        await page.click('.cg-stripclip[data-clip="shot2"]');
        await settle();
        const sel = await page.evaluate(() => ({ clip: (window as any).__aveColor.clip, frame: (window as any).__avePreview.frame ?? null }));
        assert(sel.clip === 'shot2', `selected ${JSON.stringify(sel)}`);
        // Shift+Paste: added after its layer
        await page.click('[data-cmd="grade-paste"]', { modifiers: ['Shift'] });
        await settle();
        assert(read()[1].grade.length === 2, `Shift+Paste: ${read()[1].grade.length} layers`);
        lines.push('click shot2 in the strip → selected; Shift+Paste → its grade has 2 layers');
        // presets: apply golden-hour (replace), then save the grade as a preset
        await page.click('[data-cmd="grade-presets"]');
        await page.waitForSelector('.cg-presets [data-preset="golden-hour"]');
        await page.click('.cg-presets [data-preset="golden-hour"]');
        await settle();
        assert(read()[1].grade.length === 1 && read()[1].grade[0].name === 'golden hour', `preset: ${JSON.stringify(read()[1].grade)}`);
        await page.click('[data-cmd="grade-presets"]');
        await page.fill('[data-field="preset-name"]', 'from-page');
        await page.click('[data-cmd="preset-save"]');
        await new Promise((r) => setTimeout(r, 800));
        const pf = path.join(dir, 'grades', 'from-page.json');
        assert(fs.existsSync(pf) && JSON.parse(fs.readFileSync(pf, 'utf8')).grade[0].name === 'golden hour', 'saved preset');
        lines.push('Presets → Golden hour (the grade of shot2 now); Save "from-page" → grades/from-page.json');
        await page.keyboard.press('Control+z');
        await settle();
        assert(read()[1].grade.length === 2, 'undo of the preset');
        // the qualifier's keyframe button on shot, at 1.5 s; a drag at 2.5 s adds a key there
        await page.evaluate(() => (window as any).__aveColor.selectClip('shot', 0));
        await page.evaluate(() => (window as any).__avePreview.seekExact(45));
        await page.click('[data-cmd="tool-qualifier"]');
        await page.click('[data-param="hue"] [data-cmd="qual-key"]');
        await settle();
        const hue1 = read()[0].grade[0].qualifier.hue;
        assert(Array.isArray(hue1.center) && hue1.center[0].t === 1.5, `keyed: ${JSON.stringify(hue1)}`);
        await page.evaluate(() => (window as any).__avePreview.seekExact(75));
        await settle();
        const hb = (await (await page.$('[data-param="hue"] .cg-qbar'))!.boundingBox())!;
        const hx = hb.x + (hb.width * 103) / 360;
        await page.mouse.move(hx, hb.y + hb.height / 2);
        await page.mouse.down();
        for (let i = 1; i <= 6; i++) await page.mouse.move(hx + i * 3, hb.y + hb.height / 2);
        await page.mouse.up();
        await settle();
        const hue2 = read()[0].grade[0].qualifier.hue;
        assert(hue2.center.length === 2 && hue2.center[1].t === 2.5 && Math.abs(hue2.center[1].v - 121) < 1 && hue2.center[0].v === 103, `second key: ${JSON.stringify(hue2.center)}`);
        lines.push(`◇ of the hue range at 1.5 s → keys ${JSON.stringify(hue1.center)}; dragging the band at 2.5 s adds ${JSON.stringify(hue2.center[1])}`);
        // the library (Edit page): Grade presets, a click applies one to the selected clip
        await page.click('[data-cmd="mode-edit"]');
        await page.evaluate(() => (window as any).__aveEditor.selectClips(['shot2']));
        await page.evaluate(() => document.getElementById('tablib')?.click());
        await page.click('.libkinds .chip[data-kind="grade"]');
        await page.waitForSelector('.fxitem[data-kind="grade"][data-type="black-white"]');
        const n = await page.evaluate(() => document.querySelectorAll('.fxitem[data-kind="grade"]').length);
        await page.click('.fxitem[data-kind="grade"][data-type="black-white"]');
        await settle();
        assert(read()[1].grade[0].name === 'monochrome', `library: ${JSON.stringify(read()[1].grade)}`);
        lines.push(`the effect library's Grade presets (${n}, the project's included): a click on Black and white → the grade of shot2`);
      } finally {
        await browser.close();
      }
    });
    return lines.join('\n');
  });
}
