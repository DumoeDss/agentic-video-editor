// ave import hyperframes: a component of the public hyperframes registry (or from a local folder /
// .html file) becomes an HTML-clip preset of a project or of this machine's library. See
// docs/hyperframes.md. Nothing is fetched except from the registry (src/hyperframes/registry.ts).
import fs from 'node:fs';
import path from 'node:path';
import { EXIT, UsageError, err, out, parse, printJson } from '../util.ts';
import { HfError, fetchItem, localItem, registryBase, registryIndex, type HfSource } from '../../hyperframes/registry.ts';
import { analyzeItem, convertItem, remoteRefs } from '../../hyperframes/convert.ts';
import { libraryComponentsDir, licenseOf, projectComponentsDir, updateMeta, validId, writePreset, type ComponentMeta } from '../../hyperframes/preset.ts';
import { TMP_DIR } from '../../server/paths.ts';
import { scanHtmlDoc } from '../../core/html-doc.ts';

export const usage =
  'ave import hyperframes <name | file.html | folder> [--from <folder>] [--project <project.json> | --library] [--id <id>]\n' +
  '                         [--font "Family=file.ttf"]... [--allow-asset-hosts] [--force] [--no-verify] [--json]\n' +
  '       ave import hyperframes --list [text] [--json]';

/** Render one frame of the new preset in a throw-away project: errors refuse it, warnings are kept, the frame is its poster. */
async function verify(dir: string, meta: ComponentMeta): Promise<{ errors: string[]; warnings: string[]; poster?: Buffer }> {
  const { loadProject } = await import('../../server/project-loader.ts');
  const { runJob } = await import('../frame-job.ts');
  const tmp = path.join(TMP_DIR, `hf-verify-${meta.id}-${process.pid}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const [W, H] = meta.size ?? [1920, 1080];
    const file = path.join(tmp, 'verify.json');
    const src = path.relative(tmp, path.join(dir, meta.entry)).replace(/\\/g, '/');
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        canvas: { width: W, height: H, fps: 30, background: '#2b303b' },
        tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'component', type: 'html', src, start: 0, duration: meta.duration }] }],
      }),
    );
    const load = await loadProject(file);
    const errors = load.issues.filter((i) => i.severity === 'error').map((i) => i.message);
    const warnings = load.issues.filter((i) => i.severity === 'warning').map((i) => i.message);
    if (!load.ok || !load.project) return { errors: errors.length ? errors : ['the converted clip does not load'], warnings };
    const poster = path.join(tmp, 'poster.png');
    // an overlay transition covers the frame in its middle: its poster shows it on the way in
    const frame = Math.min(load.project.frameCount - 1, Math.round(meta.duration * (meta.category === 'transition' ? 0.3 : 0.6) * 30));
    try {
      const r = await runJob(load, { mode: 'frames', frames: [frame], files: [poster], scale: Math.min(1, 640 / W), format: 'png', hash: false });
      if (r.invalid) return { errors: r.invalid.filter((i) => i.severity === 'error').map((i) => i.message), warnings };
      warnings.push(...r.pageErrors);
    } catch (e) {
      return { errors: [String((e as Error).message ?? e).replace(/^(?:page|frame)\.evaluate: (?:Error: )?/, '').replace(/\[ave:\w+:(?:retry|fatal):[^\]]*\] ?/g, '').split('\n')[0]], warnings };
    }
    return { errors: [], warnings, poster: fs.existsSync(poster) ? fs.readFileSync(poster) : undefined };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export async function importCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      from: { type: 'string' },
      project: { type: 'string' },
      library: { type: 'boolean' },
      id: { type: 'string' },
      font: { type: 'string', multiple: true },
      'allow-asset-hosts': { type: 'boolean' },
      force: { type: 'boolean' },
      'no-verify': { type: 'boolean' },
      list: { type: 'boolean' },
      json: { type: 'boolean' },
    },
    usage,
  );
  const [what, arg, ...extra] = positionals;
  if (what !== 'hyperframes') throw new UsageError(`expected "ave import hyperframes …" (the only source so far)\nusage: ${usage}`);
  try {
    if (values.list) {
      const items = await registryIndex();
      const q = (arg ?? '').toLowerCase();
      const shown = items.filter((i) => !q || i.name.includes(q));
      if (values.json) printJson({ registry: registryBase(), items: shown });
      else {
        for (const i of shown) out(`${i.name.padEnd(36)} ${i.type.replace('hyperframes:', '')}`);
        out(`${shown.length} of ${items.length} items in ${registryBase()}${q ? ` matching "${q}"` : ''} (details: https://hyperframes.heygen.com)`);
      }
      return EXIT.OK;
    }
    if (!arg || extra.length) throw new UsageError(`expected one item name, .html file or folder\nusage: ${usage}`);
    if (values.project && values.library) throw new UsageError('give --project or --library, not both');
    if (values.project && !fs.existsSync(values.project)) throw new UsageError(`no such project file: ${values.project}`);
    // fonts mapped to local files
    const fonts: Record<string, string> = {};
    for (const f of values.font ?? []) {
      const m = /^\s*([^=]+?)\s*=\s*(.+?)\s*$/.exec(f);
      if (!m) throw new UsageError(`--font "${f}": expected "Family=path/to/file.ttf"`);
      const file = path.resolve(m[2]);
      if (!fs.existsSync(file)) throw new UsageError(`--font "${f}": no such file ${file}`);
      if (!/\.(ttf|otf|woff2?)$/i.test(file)) throw new UsageError(`--font "${f}": expected a .ttf, .otf, .woff or .woff2 file`);
      fonts[m[1]] = file;
    }
    // the item
    let src: HfSource;
    if (values.from) src = localItem(values.from, arg);
    else if (fs.existsSync(arg)) src = localItem(arg);
    else src = await fetchItem(arg, { allowHosts: values['allow-asset-hosts'] });
    const id = values.id ?? src.item.name;
    if (!validId(id)) throw new UsageError(`--id "${id}": use lower-case letters, digits and "-"`);
    const a = analyzeItem(src);
    const license = licenseOf(src);
    const c = a.supported ? convertItem(src, a, { fonts: Object.fromEntries(Object.entries(fonts).map(([k, f]) => [k, `fonts/${path.basename(f)}`])), origin: src.origin, license }) : null;
    const remote = c ? remoteRefs(c.html) : [];
    if (remote.length) a.reasons.push(`it refers to files on the internet (${remote.slice(0, 3).join('; ')}${remote.length > 3 ? '; …' : ''}): clips render offline`);
    if (!a.supported || remote.length) {
      if (values.json) printJson({ ok: false, item: src.item.name, unsupported: a.reasons, category: a.category });
      else {
        err(`"${src.item.name}" is not supported in ave, because:`);
        for (const r of a.reasons) err(`  - ${r}`);
      }
      return EXIT.INVALID;
    }
    const where = values.project ? 'project' : 'library';
    const root = values.project ? projectComponentsDir(values.project) : libraryComponentsDir();
    const { dir, meta } = writePreset(root, id, src, a, c!, fonts, { force: values.force });
    // GSAP callbacks (onUpdate renderers, call()) keep what they last wrote: in time order the frames
    // are right; clips of this component are made "sequential" (each render worker goes in time order)
    if (scanHtmlDoc(c!.html).warnings.some((w) => /GSAP callback/.test(w.message))) {
      meta.sequential = true;
      updateMeta(dir, (m) => {
        m.sequential = true;
        m.notes.push('its script uses GSAP callbacks: its clips get "sequential": true (rendered in time order, so what a callback wrote is always that of the previous frame)');
      });
    }
    let warnings: string[] = [];
    if (!values['no-verify']) {
      const v = await verify(dir, meta);
      if (v.errors.length) {
        fs.rmSync(dir, { recursive: true, force: true });
        if (values.json) printJson({ ok: false, item: src.item.name, errors: v.errors, warnings: v.warnings });
        else {
          err(`"${src.item.name}" was converted, but it does not work in ave (nothing was kept):`);
          for (const e of v.errors) err(`  - ${e}`);
        }
        return EXIT.INVALID;
      }
      // what the verification frame reported: kept with the preset
      warnings = [...new Set(v.warnings.map((w) => w.replace(/^HTML clip "component" \([^)]*\): /, '')))];
      const fallback = [...new Set(warnings.map((w) => /font "([^"]+)" is not available/.exec(w)?.[1]).filter((x): x is string => !!x))];
      updateMeta(dir, (m) => {
        m.fonts.fallback = fallback;
        m.notes.push(...warnings.filter((w) => !/font "[^"]+" is not available/.test(w)));
      });
      if (v.poster) fs.writeFileSync(path.join(dir, 'poster.png'), v.poster);
      meta.fonts.fallback = fallback;
    }
    const entry = path.join(dir, meta.entry);
    const clipSrc = values.project ? path.relative(path.dirname(path.resolve(values.project)), entry).replace(/\\/g, '/') : `components/${id}/${meta.entry}`;
    if (values.json) {
      printJson({ ok: true, id, where, dir, entry, src: clipSrc, meta: JSON.parse(fs.readFileSync(path.join(dir, 'component.json'), 'utf8')), warnings });
      return EXIT.OK;
    }
    out(`imported "${src.item.name}" (${meta.title}, ${meta.category}) -> ${entry}`);
    out(`  from ${src.origin}`);
    out(`  license: ${license} (LICENSE.md in the folder)`);
    out(`  ${meta.size ? `${meta.size[0]}x${meta.size[1]}` : 'fills the clip box'}, ${meta.duration} s; vars: ${meta.vars.map((v) => v.name).join(', ') || 'none'}`);
    const mapped = Object.keys(meta.fonts.mapped);
    if (mapped.length) out(`  fonts mapped to files: ${mapped.map((f) => `${f} -> ${meta.fonts.mapped[f]}`).join(', ')}`);
    if (meta.fonts.fallback.length)
      out(`  fonts NOT available (drawn with a fallback font): ${meta.fonts.fallback.join(', ')} — import again with --font "${meta.fonts.fallback[0]}=path/to/font.ttf" --force, or add them to the project's "fonts" / "fontMap"`);
    else if (values['no-verify'] && meta.fonts.requested.length) out(`  fonts it names (not checked: --no-verify): ${meta.fonts.requested.join(', ')}`);
    for (const n of [...a.notes, ...c!.notes, ...warnings.filter((w) => !/font "[^"]+" is not available/.test(w))]) out(`  note: ${n}`);
    if (where === 'library') out('  in the library: the editor lists it under Components; dropping it into a project copies it to the project\'s components/ folder');
    if (meta.sequential) out('  note: its script uses GSAP callbacks: give its clips "sequential": true (rendered in time order; the editor does this when it is dropped)');
    out(`  as a clip: { "type": "html", "src": "${clipSrc}", "start": 0, "duration": ${meta.duration}${meta.size ? `, "size": [${meta.size[0]}, ${meta.size[1]}]` : ''}${meta.sequential ? ', "sequential": true' : ''} }`);
    return EXIT.OK;
  } catch (e) {
    if (e instanceof HfError) {
      err(`error: ${e.message}`);
      return EXIT.RUNTIME;
    }
    throw e;
  }
}
