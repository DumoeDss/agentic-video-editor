// CLI entry. Exit codes: 0 ok, 1 invalid project/media, 2 usage error, 3 runtime failure.
import '../core/registries.ts';
import { redirectTempDir } from '../server/paths.ts';
import { EXIT, UsageError, err, out } from './util.ts';
import { versionInfo, versionLine } from './version.ts';

// `ave list | head` closes stdout early: that is not an error
process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EPIPE') process.exit(process.exitCode ?? 0);
  throw e;
});

// never write to the system temp folder (it may be on a full system drive): see src/server/paths.ts
redirectTempDir();

// commands are loaded lazily so that e.g. `validate` does not pay for loading Playwright
const lazy = (file: string, fn: string) => async (argv: string[]) => (await import(`./commands/${file}.ts`))[fn](argv) as Promise<number>;

const USAGE = {
  validate: 'ave validate <project.json> [--no-audio-check] [--brief <brief.md|brief.json>] [--variant <name>] [--set k=v] [--json]',
  info: 'ave info <project.json> [--variant <name>] [--set k=v] [--json]',
  probe: 'ave probe <media...> [--json]',
  frame:
    'ave frame <project.json | media> --time <t> [--time <t> ...] -o <out.png> [--scale s] [--boxes] [--grid [--grid-step px]] [--hash] [--json]\n' +
    '       ave frame <project.json | media> --sheet <N|auto> | --every <sec> | --at <t,t,…>  -o <sheet.png>\n' +
    '                 [--from t] [--to t] [--cols c] [--width px (of each thumbnail)] [--boxes] [--waveform] [--json]\n' +
    '   media = a video, a song or a rendered mp4, shown as it is (no project needed)\n' +
    '   time formats: 2.5 | 2.5s | 75f | 0:02.5',
  layout: 'ave layout <project.json> --time <t> [--time <t> ...] | --every <sec>  [--all] [--no-contrast] [--no-lyric-contrast] [--brief <brief.md|brief.json>] [--json]',
  audio: 'ave audio <project.json | media> [--from t] [--to t] [--wav out.wav] [--waveform out.png] [--spectrogram out.png] [--width px] [--json]',
  qc: 'ave qc <project.json | media> [--sheet out.png] [--from t] [--to t] [--width px] [--no-picture] [--no-sound] [--json] [--no-daemon]',
  render: 'ave render <project.json> -o <out.mp4> [--preview] [--scale s] [--from t] [--to t] [--crf n] [--preset p] [--no-audio] [--parallel n] [--no-daemon] [--chunk-cache | --no-chunk-cache] [--chunk-sec s] [--variant <name>] [--all-variants] [--set k=v] [--json]',
  preview: 'ave preview <project.json> [--port 4870] [--host 127.0.0.1] [--open]',
  list: 'ave list [transitions|effects|text-animations|text-presets|easings|clip-types|html-drivers|components|grade|lyric-looks|lyric-parts|templates] [<name> …] [--names] [--project p.json] [--json]',
  import:
    'ave import hyperframes <name | file.html | folder> [--from <folder>] [--project <project.json> | --library] [--id <id>]\n' +
    '                         [--font "Family=file.ttf"]... [--allow-asset-hosts] [--force] [--no-verify] [--json]\n' +
    '       ave import hyperframes --list [text] [--json]',
  init: 'ave init <new-project.json> [--template <id>] [--width 1920] [--height 1080] [--fps 30] [--force]',
  daemon: 'ave daemon [status|stop] [--json]',
  cache: 'ave cache [status | clear [vframes|vindex|probe|audio|bundle|chunks|tmp|all] | prune | limit [size]] [--json]',
  gpu: 'ave gpu [--json]',
  check: 'ave check <project.json> [--frames N] [--scale s] [--json]',
  scope: 'ave scope <project.json | media> --time <t> [-o scopes.png] [--kind waveform,parade,vector,histogram] [--region x,y,w,h | --clip id] [--grade off] [--json]',
  color: 'ave color sample <project.json> --clip <id> --time <t> --at x,y[,w,h] [--suggest-qualifier [--layer n]] [--json]\n       ave color copy <project.json> --from <clip> --to <clip>[,…] [--layers a-b] [--append]\n       ave color preset list [<project.json>] | apply <project.json> --preset <id> --clip <clip>[,…] [--append] | save <project.json> --clip <clip> --name <id> [--library]\n       ave color window <project.json> --clip <clip> --layer <n> --add ellipse|rect|gradient [--size 0.6] [--feather px]',
  guide: 'ave guide [<topic> [<section>]] [--list] [--path] [--json]',
  lyric:
    'ave lyric show <project.json> [--clip <id>] [--line <n|text>]… [--time <t>]… [--json]\n' +
    '       ave lyric pin <project.json> [--clip <id>] (--line <n|text>… | --all) [<category>=<id> …] [--shot <k>] [--only <category,…>]\n' +
    '       ave lyric unpin <project.json> [--clip <id>] (--line <n|text>… | --all) [--only <category,…>]\n' +
    '       ave lyric try <project.json> (--line <n|text> | --time <t>) --parts <category | category:pattern | id | @list>… [--random N] [--frames hold|all] [--rest film|plain|random] [--measure] -o <sheet.png>',
  beats:
    'ave beats <audio or video file> [--accents <n>] [--json]\n' +
    '       ave beats <audio or video file> --map [--json] [--write <analysis.json>] [--project <project.json> [--offset s]] [--click <out.wav>]\n' +
    '       ave beats <audio or video file> --conform <project.json> [--write <out.json>] [--min-shot <sec>] [--json]',
  fonts: 'ave fonts [<text>] [--json] | ave fonts --project <project.json> [--json] | ave fonts install [<family> …] [--project <p.json>] [--engine] [--no-install] | ave fonts store',
  matte: 'ave matte <picture> -o <out.png> [--key auto|#rrggbb] [--tolerance 0.16] [--softness 0.14] [--connected] [--trim px] [--preview sheet.png] [--json]',
  lrc:
    'ave lrc check <lyrics.lrc> [--project <project.json>] [--offset s] [--json]\n' +
    '       ave lrc clean <lyrics.lrc> -o <clean.lrc> [--shift s]\n' +
    '       ave lrc markers <lyrics.lrc> --project <project.json> [--prefix l] [--offset s]\n' +
    '       ave lrc clips <lyrics.lrc> --project <project.json> [--track lyrics] [--layout bottom|center|left|right|top|vertical] [--style lyric] [--lead 0.15] [--hold 6] [--from t] [--to t] [--offset s]',
  licenses: 'ave licenses <project.json> [--json] [--out <LICENCES.json>] [--md <LICENCES.md>] [--strict]',
  note:
    'ave note list <project.json> [--status open|answered|resolved|all] [--json]\n' +
    '       ave note add <project.json> --time <t> [--until <t>] [--clip <id>] --text "..." [--ink \'<json>\'] [--before <imgPath>] [--author human|agent] [--json]\n' +
    '       ave note answer <project.json> <noteId> --text "..." [--after <imgPath>] [--json]\n' +
    '       ave note resolve <project.json> <noteId> [--json]\n' +
    '       ave note bump <project.json> [--json]',
  plugin:
    'ave plugin list [--json]\n' +
    '       ave plugin info <name> [--json]\n' +
    '       ave plugin install <dir> [--link] [--force] [--json]\n' +
    '       ave plugin enable <name> [--json]\n' +
    '       ave plugin disable <name> [--json]\n' +
    '       ave plugin remove <name> [--json]\n' +
    '       ave plugin models <name> [--download] [--model <id>...] [--dry-run] [--offline] [--json]\n' +
    '       ave plugin run <name> <action> [args...]',
  doctor: 'ave doctor [--json] [--no-browser]',
  version: 'ave --version [--json]',
  lut:
    'ave lut info <file.cube> [--json]\n' +
    '       ave lut export <project.json> --clip <id> -o <out.cube> [--layers a-b] [--time t] [--size 33] [--input <space>] [--skip-spatial] [--json]',
};

const commands: Record<string, { run: (argv: string[]) => Promise<number>; usage: string; about: string }> = {
  guide: { run: lazy('guide', 'guideCmd'), usage: USAGE.guide, about: 'the guide for AI agents: the work loop, building blocks, recipes, checklist (start here)' },
  doctor: { run: lazy('doctor', 'doctorCmd'), usage: USAGE.doctor, about: 'is this machine ready? Node, ffmpeg, Chrome/Edge and its GPU, free disk space, optional parts — and which features work here' },
  validate: { run: lazy('validate', 'validateCmd'), usage: USAGE.validate, about: 'check a project file; errors name the JSON path, the value found and what is expected' },
  info: { run: lazy('info', 'infoCmd'), usage: USAGE.info, about: 'timeline summary: every clip with start/end, type and source' },
  probe: { run: lazy('probe', 'probeCmd'), usage: USAGE.probe, about: 'media facts: duration, size, fps, audio' },
  frame: { run: lazy('frame', 'frameCmd'), usage: USAGE.frame, about: 'export still frames, or a contact sheet (even / auto / chosen times, optional audio strip, debug boxes)' },
  layout: { run: lazy('layout', 'layoutCmd'), usage: USAGE.layout, about: 'boxes of every visible clip at a time (text measured), with off-canvas / overlap warnings and texts hard to read on the picture behind them' },
  audio: { run: lazy('audio', 'audioCmd'), usage: USAGE.audio, about: 'loudness (LUFS), true peak, clipping, per-track/clip levels; export the mix (wav), waveform and spectrogram' },
  qc: { run: lazy('qc', 'qcCmd'), usage: USAGE.qc, about: 'adaptive per-shot video & audio defect QC with optional anomaly contact sheet' },
  render: { run: lazy('render', 'renderCmd'), usage: USAGE.render, about: 'export an mp4 (use --preview for a fast low-res draft, --chunk-cache for cut-aligned incremental caching)' },
  preview: { run: lazy('preview', 'previewCmd'), usage: USAGE.preview, about: 'open the editor in the browser: timeline, mixer, inspector, effects library, color page (edits are written to the file)' },
  list: { run: lazy('list', 'listCmd'), usage: USAGE.list, about: 'list registered transitions, effects, text animations, easings, clip types' },
  init: { run: lazy('init', 'initCmd'), usage: USAGE.init, about: 'write a starter project: minimal, or from a template (promo, interview, lyric-mv, still-mv, data, vertical) with placeholder media' },
  import: { run: lazy('import', 'importCmd'), usage: USAGE.import, about: "turn a hyperframes registry component (or a local one) into an HTML-clip preset of a project or of this machine's library" },
  daemon: { run: lazy('daemon', 'daemonCmd'), usage: USAGE.daemon, about: 'status / stop of the warm render daemon that `frame` keeps for 10 idle minutes' },
  cache: { run: lazy('cache', 'cacheCmd'), usage: USAGE.cache, about: 'cache size per kind, clear it, or set the size limit of extracted video frames (LRU eviction)' },
  check: { run: lazy('check', 'checkCmd'), usage: USAGE.check, about: 'determinism self-check: sample frames in two separate browsers (in order / shuffled); names the module/HTML clip that differs' },
  gpu: { run: lazy('gpu', 'gpuCmd'), usage: USAGE.gpu, about: 'which WebGL implementation (GPU or software) headless Chrome uses for module clips; AVE_GPU switches it' },
  beats: { run: lazy('beats', 'beatsCmd'), usage: USAGE.beats, about: 'tempo, first downbeat, bars, sections, hits and the ending of a piece of music; --map: every real beat (tempo drift), stops, impacts, sections that repeat; --project writes the beat map and markers into a project; --conform remaps cuts to beats under timeline contracts' },
  lrc: { run: lazy('lrc', 'lrcCmd'), usage: USAGE.lrc, about: 'LRC lyrics: check (times, reading time, the beat of each line), clean (credit lines out, sorted), line times as markers, or a track of text clips (/ breaks, *emphasis*, ! hit lines)' },
  matte: { run: lazy('matte', 'matteCmd'), usage: USAGE.matte, about: 'a picture on a flat background (green / magenta screen, white sheet) -> a transparent PNG: edges un-mixed, no color fringe, trimmed; --preview over black / white / orange' },
  fonts: { run: lazy('fonts', 'fontsCmd'), usage: USAGE.fonts, about: 'font families installed on this machine with their files; the fonts of a project and where each comes from; fetch missing open fonts (Google Fonts, OFL / Apache) and install them for the user' },
  scope: { run: lazy('scope', 'scopeCmd'), usage: USAGE.scope, about: 'video scopes of frames (waveform, RGB parade, vectorscope, histogram) as an image and as numbers (levels, clipping, casts, skin tones)' },
  color: { run: lazy('color', 'colorCmd'), usage: USAGE.color, about: 'color grading helpers: trace a color through a clip\'s grade, copy grades, presets, default windows' },
  lyric: { run: lazy('lyric', 'lyricCmd'), usage: USAGE.lyric, about: 'lyric motion clips line by line: the parts the engine picked for each line and shot (or at a time), pin parts on lines, unpin them, try a batch of parts on a line over its picture (a labelled contact sheet)' },
  lut: { run: lazy('lut', 'lutCmd'), usage: USAGE.lut, about: '.cube LUTs: what a file holds; bake a clip\'s grade into a .cube' },
  licenses: { run: lazy('licenses', 'licensesCmd'), usage: USAGE.licenses, about: 'scan fonts, imported components, JIZURA notice, plugin models, and media asset licenses (LICENCES.json / LICENCES.md)' },
  note: { run: lazy('note', 'noteCmd'), usage: USAGE.note, about: 'review annotations in a sibling .notes.json sidecar (keeps project.json untouched, auto-relocates clip-bound notes)' },
  plugin: { run: lazy('plugin', 'pluginCmd'), usage: USAGE.plugin, about: 'list, inspect, install, enable/disable, remove, download verified models, and run commands from optional external plugins' },
};

function help(): void {
  out(`ave — agent-first video editor (JSON project -> frames / mp4) · ${versionLine()}\n`);
  for (const [name, c] of Object.entries(commands)) out(`  ${name.padEnd(9)} ${c.about}\n            ${c.usage.split('\n').join('\n            ')}\n`);
  out('exit codes: 0 ok · 1 invalid project or media · 2 bad command-line usage · 3 runtime failure (ffmpeg/browser)');
  out('docs: ave guide (for agents: start here), docs/schema.md (project format), docs/cli.md, docs/extending.md');
}

async function main(): Promise<number> {
  // --no-font-download (any command): never fetch missing fonts in this run (docs/fonts.md)
  const noFetch = process.argv.indexOf('--no-font-download');
  if (noFetch > 1) (process.argv.splice(noFetch, 1), (process.env.AVE_FONT_DOWNLOAD = '0'));
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    help();
    return cmd ? EXIT.OK : EXIT.USAGE;
  }
  if (cmd === '__daemon') return (await import('./daemon.ts')).daemonMain();
  if (cmd === '--version' || cmd === '-V' || cmd === 'version') {
    if (rest.includes('--json')) out(JSON.stringify(versionInfo(), null, 2));
    else out(versionLine());
    return EXIT.OK;
  }
  const c = commands[cmd];
  if (!c) {
    err(`unknown command "${cmd}". Commands: ${Object.keys(commands).join(', ')} (ave help)`);
    return EXIT.USAGE;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    out(`usage: ${c.usage}`);
    return EXIT.OK;
  }
  try {
    // (tests: AVE_TEST_HANG=1 waits for something that never comes, as a lost browser or child process would)
    if (process.env.AVE_TEST_HANG === '1') await new Promise(() => {});
    return await c.run(rest);
  } catch (e) {
    if (e instanceof UsageError) {
      err(`error: ${e.message}`);
      return EXIT.USAGE;
    }
    // errors thrown inside the page arrive as "page.evaluate: Error: …" (Playwright's wrapper)
    // (Playwright also re-appends the stack frames the message already contains: print each once)
    const seen = new Set<string>();
    const msg = String((e as Error).message ?? e)
      .replace(/^(?:page|frame)\.evaluate: (?:Error: )?/, '')
      .replace(/\[ave:\w+:(?:retry|fatal):[^\]]*\] ?/g, '') // classification tags of render pages
      .split('\n')
      .filter((l) => !/^\s+at .*(\/bundle\/(render|preview)(\.[0-9a-f]+)?\.js|<anonymous>)/.test(l)) // the tool's own page code
      .filter((l) => !/^\s+at /.test(l) || (!seen.has(l) && !!seen.add(l)))
      .join('\n');
    err(`error: ${msg}`);
    // a command's npm package is missing (npm install --omit=…, an interrupted install)
    if ((e as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND' && /Cannot find package/.test(msg)) err('run "npm install" in the ave folder, then "ave doctor"');
    if (process.env.AVE_DEBUG) err((e as Error).stack ?? '');
    return EXIT.RUNTIME;
  }
}

// A command must never end silently. Node exits when nothing is left to wait for, even while a command
// still awaits work that can no longer finish (a browser or ffmpeg that went away without a word, a
// daemon connection dropped): say so instead of exiting with code 0 and no output.
let settled = false;
let saidSomething = false;
const stderrWrite = process.stderr.write.bind(process.stderr);
process.stderr.write = ((chunk: any, ...rest: any[]) => {
  if (chunk && String(chunk).trim()) saidSomething = true;
  return stderrWrite(chunk, ...rest);
}) as typeof process.stderr.write;
const what = `ave ${process.argv.slice(2).filter((a) => !a.includes(' ')).slice(0, 3).join(' ')}`.trim();
process.on('beforeExit', () => {
  if (settled) return;
  settled = true;
  err(
    `error: ${what} stopped before it finished: it was waiting for work that can no longer complete (nothing else was running — a headless browser, ffmpeg or the render daemon ended without an answer). ` +
      'Run it again; if it happens again, AVE_DEBUG=1 and the render daemon log (.cache/daemon/daemon.log) tell more',
  );
  process.exit(EXIT.RUNTIME);
});
process.on('exit', (code) => {
  if (code !== 0 && !saidSomething) stderrWrite(`${what}: exited with code ${code} without a message\n`);
});

main().then(async (code) => {
  settled = true;
  // Flush stdout/stderr, then exit right away: headless browsers are killed (and their temp
  // profiles removed) by Playwright's exit handler, which is much faster than a graceful close.
  await new Promise<void>((r) => process.stdout.write('', () => r()));
  await new Promise<void>((r) => process.stderr.write('', () => r()));
  if (process.env.AVE_PROFILE) {
    const t = Date.now();
    process.on('exit', () => process.stderr.write(`[profile] exit handlers took ${Date.now() - t}ms
`));
  }
  process.exit(code);
});
