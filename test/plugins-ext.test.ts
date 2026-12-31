// Tests for the external runtime plugin system (src/core/ext-plugins.ts, src/server/plugin-host.ts,
// src/cli/commands/plugin.ts, src/server/config.ts) and the first-party optional reference plugin
// (plugins/speech-interview/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  checkAveVersionCompat,
  isSafePluginRelativePath,
  validatePluginManifest,
} from '../src/core/ext-plugins.ts';
import {
  discoverPlugins,
  downloadPluginModels,
  enablePlugin,
  getPluginInfo,
  installPlugin,
  listPluginModels,
  loadPlugin,
  pluginLicencesPath,
  removePlugin,
  runPluginCommand,
} from '../src/server/plugin-host.ts';
import { TMP_DIR } from '../src/server/paths.ts';
import { readToolConfig } from '../src/server/config.ts';
import { pluginCmd, PLUGIN_USAGE } from '../src/cli/commands/plugin.ts';
import { parseJsonc } from '../src/core/jsonc.ts';
import { check } from './helpers.ts';
import {
  parseSrt,
  parseTranscript,
  parseTranscriptJson,
  parseVtt,
} from '../plugins/speech-interview/transcript.ts';
import {
  applyCutsToTrackClips,
  buildCaptionClips,
  buildJLCuts,
  detectFillers,
  detectPauses,
  detectRetakes,
} from '../plugins/speech-interview/analyzers.ts';

function makeTempDir(prefix: string): string {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  return fs.mkdtempSync(path.join(TMP_DIR, prefix));
}

interface IsolatedEnv {
  root: string;
  configPath: string;
  userPluginsDir: string;
  modelsDir: string;
  restore: () => void;
}

function withIsolatedPluginEnv(): IsolatedEnv {
  const root = makeTempDir('ext-plugins-');
  const configPath = path.join(root, 'ave.config.json');
  const userPluginsDir = path.join(root, '.ave', 'plugins');
  const modelsDir = path.join(root, '.cache', 'models');
  const saved = {
    AVE_CONFIG: process.env.AVE_CONFIG,
    AVE_PLUGINS_DIR: process.env.AVE_PLUGINS_DIR,
    AVE_MODELS_DIR: process.env.AVE_MODELS_DIR,
    AVE_PLUGIN_MODEL_DOWNLOAD: process.env.AVE_PLUGIN_MODEL_DOWNLOAD,
  };
  process.env.AVE_CONFIG = configPath;
  process.env.AVE_PLUGINS_DIR = userPluginsDir;
  process.env.AVE_MODELS_DIR = modelsDir;
  delete process.env.AVE_PLUGIN_MODEL_DOWNLOAD;

  return {
    root,
    configPath,
    userPluginsDir,
    modelsDir,
    restore() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

// Capture stdout/stderr during CLI tests
async function runCliCaptured(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: any) => {
    stdout += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: any) => {
    stderr += String(chunk);
    return true;
  }) as typeof process.stderr.write;
  try {
    const code = await pluginCmd(argv);
    return { code, stdout, stderr };
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
}

// ------------------------------------------------------------------ 1. Manifest schema & version compat

test('ext-plugins: validates a well-formed ave-plugin.json manifest and rejects invalid fields', () => {
  const valid = validatePluginManifest({
    name: 'demo-plugin',
    version: '1.2.3',
    description: 'Demo plugin',
    license: 'MIT',
    aveVersion: '>=2.0.0',
    entry: 'index.ts',
    capabilities: ['commands', 'models'],
    commands: [{ name: 'hello', description: 'Say hi', usage: 'ave plugin run demo-plugin hello' }],
    models: [
      {
        id: 'tiny-v1',
        description: 'Demo model',
        url: 'https://example.com/tiny.onnx',
        sha256: 'a'.repeat(64),
        license: 'MIT',
        sizeBytes: 1024,
        optional: true,
      },
    ],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.manifest?.name, 'demo-plugin');

  // Path traversal in entry must be rejected
  assert.equal(isSafePluginRelativePath('../escape.ts'), false);
  assert.equal(isSafePluginRelativePath('/abs/path.ts'), false);
  assert.equal(isSafePluginRelativePath('C:\\win\\path.ts'), false);
  assert.equal(isSafePluginRelativePath('src/entry.ts'), true);

  const badEntry = validatePluginManifest({
    name: 'bad-entry',
    version: '1.0.0',
    description: 'Escaping entry',
    license: 'MIT',
    entry: '../outside.ts',
    capabilities: ['commands'],
  });
  assert.equal(badEntry.ok, false);
  assert.ok(badEntry.errors.some((e) => e.includes('entry')));

  const badSha = validatePluginManifest({
    name: 'bad-sha',
    version: '1.0.0',
    description: 'Bad hash',
    license: 'MIT',
    entry: 'index.ts',
    capabilities: ['models'],
    models: [
      {
        id: 'm1',
        description: 'Model',
        url: 'https://example.com/m.bin',
        sha256: 'not-a-sha256',
        license: 'MIT',
      },
    ],
  });
  assert.equal(badSha.ok, false);
  assert.ok(badSha.errors.some((e) => e.includes('sha256')));

  const badCap = validatePluginManifest({
    name: 'bad-cap',
    version: '1.0.0',
    description: 'Bad cap',
    license: 'MIT',
    entry: 'index.ts',
    capabilities: ['arbitrary-root'],
  });
  assert.equal(badCap.ok, false);

  assert.equal(checkAveVersionCompat('>=2.0.0', '2.1.0').compatible, true);
  assert.equal(checkAveVersionCompat('>=3.0.0', '2.1.0').compatible, false);
  assert.equal(checkAveVersionCompat('^2.0.0', '2.9.1').compatible, true);
  assert.equal(checkAveVersionCompat('^2.0.0', '3.0.0').compatible, false);
});

// ------------------------------------------------------------------ 2. Discovery, install, enable/disable, remove

test('plugin-host: discovers built-in speech-interview, installs/disables/enables/removes user plugin', async () => {
  const env = withIsolatedPluginEnv();
  try {
    const builtins = discoverPlugins();
    const speech = builtins.find((p) => p.name === 'speech-interview');
    assert.ok(speech, 'built-in speech-interview plugin should be discovered');
    assert.equal(speech.source, 'builtin');
    assert.equal(speech.valid, true);
    assert.equal(speech.enabled, true);
    assert.equal(speech.manifest?.license, 'MIT');

    // Create a clean custom user plugin in a temporary source directory
    const srcPluginDir = path.join(env.root, 'src-custom');
    fs.mkdirSync(srcPluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(srcPluginDir, 'ave-plugin.json'),
      JSON.stringify(
        {
          name: 'echo-custom',
          version: '0.1.0',
          description: 'Test custom plugin',
          license: 'MIT',
          entry: 'index.ts',
          capabilities: ['commands'],
          commands: [{ name: 'ping', description: 'Echo arguments', usage: 'ave plugin run echo-custom ping [msg]' }],
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(srcPluginDir, 'index.ts'),
      `export default {
  name: 'echo-custom',
  commands: {
    ping(args, ctx) {
      const payload = { pong: args.join(' '), plugin: ctx.pluginName };
      ctx.out(JSON.stringify(payload));
      return { exitCode: 0, data: payload };
    },
  },
};\n`,
      'utf8',
    );

    const installed = await installPlugin(srcPluginDir);
    assert.equal(installed.name, 'echo-custom');
    assert.equal(installed.linked, false);
    assert.ok(fs.existsSync(path.join(env.userPluginsDir, 'echo-custom', 'ave-plugin.json')));

    // Config parses cleanly with zero problems
    const cfg = readToolConfig();
    assert.deepEqual(cfg.problems, []);
    assert.equal(cfg.plugins?.entries?.['echo-custom']?.enabled, true);

    // Run custom plugin command
    const lines: string[] = [];
    const runRes = await runPluginCommand('echo-custom', 'ping', ['hello', 'ave'], { out: (l) => lines.push(l) });
    assert.equal(runRes.exitCode, 0);
    assert.deepEqual(runRes.data, { pong: 'hello ave', plugin: 'echo-custom' });

    // Disable plugin -> loadPlugin refuses
    enablePlugin('echo-custom', false);
    assert.equal(getPluginInfo('echo-custom')?.enabled, false);
    await assert.rejects(() => loadPlugin('echo-custom'), /disabled/);

    // Re-enable -> loads cleanly
    enablePlugin('echo-custom', true);
    const loaded = await loadPlugin('echo-custom');
    assert.equal(loaded.manifest.name, 'echo-custom');

    // Cannot remove built-in plugin
    assert.throws(() => removePlugin('speech-interview'), /cannot remove built-in plugin/);

    // Remove user plugin
    const removed = removePlugin('echo-custom');
    assert.equal(removed.unregistered, true);
    assert.ok(removed.removedDir);
    assert.equal(fs.existsSync(removed.removedDir!), false);
    assert.equal(getPluginInfo('echo-custom'), undefined);
  } finally {
    env.restore();
  }
});

// ------------------------------------------------------------------ 3. SHA-256 verified model downloads + offline/dry-run + LICENCES.json

test('plugin-host: model downloads verify SHA-256, reject corruption, support dry-run/offline, and write LICENCES.json', async () => {
  const env = withIsolatedPluginEnv();
  const payloadBytes = Buffer.from('deterministic-onnx-test-model-weights-v1', 'utf8');
  const goodHash = crypto.createHash('sha256').update(payloadBytes).digest('hex');

  const server = http.createServer((req, res) => {
    if (req.url === '/good.onnx') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(payloadBytes);
    } else if (req.url === '/corrupt.onnx') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(Buffer.from('corrupted-payload-bytes', 'utf8'));
    } else {
      res.writeHead(404);
      res.end('not found');
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const srcDir = path.join(env.root, 'model-plugin');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(
      path.join(srcDir, 'ave-plugin.json'),
      JSON.stringify(
        {
          name: 'model-test',
          version: '1.0.0',
          description: 'Model download verification test plugin',
          license: 'MIT',
          entry: 'index.ts',
          capabilities: ['models'],
          models: [
            {
              id: 'good-model',
              description: 'Valid model',
              url: `${baseUrl}/good.onnx`,
              sha256: goodHash,
              license: 'MIT',
              sizeBytes: payloadBytes.length,
              upstream: 'https://example.org/good-model (MIT)',
            },
            {
              id: 'bad-model',
              description: 'Corrupt model',
              url: `${baseUrl}/corrupt.onnx`,
              sha256: goodHash,
              license: 'Apache-2.0',
              optional: true,
            },
          ],
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    fs.writeFileSync(path.join(srcDir, 'index.ts'), 'export default { name: "model-test" };\n', 'utf8');
    await installPlugin(srcDir);

    // 1. Dry-run reports plan without touching disk
    const dry = await downloadPluginModels('model-test', { modelIds: ['good-model'], dryRun: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.results[0].status, 'dry-run');
    assert.equal(fs.existsSync(dry.results[0].filePath), false);

    // 2. Offline fails cleanly when uncached
    const offMiss = await downloadPluginModels('model-test', { modelIds: ['good-model'], offline: true });
    assert.equal(offMiss.ok, false);
    assert.equal(offMiss.results[0].status, 'offline-missing');

    // 3. Real SHA-256 verified download succeeds & writes LICENCES.json
    const dl = await downloadPluginModels('model-test', { modelIds: ['good-model'] });
    assert.equal(dl.ok, true);
    assert.equal(dl.results[0].status, 'downloaded');
    assert.equal(fs.existsSync(dl.results[0].filePath), true);

    const licencesPath = pluginLicencesPath('model-test');
    assert.equal(fs.existsSync(licencesPath), true);
    const licences = JSON.parse(fs.readFileSync(licencesPath, 'utf8'));
    assert.equal(licences.schemaVersion, 1);
    assert.equal(licences.models.length, 1);
    assert.equal(licences.models[0].modelId, 'good-model');
    assert.equal(licences.models[0].license, 'MIT');
    assert.equal(licences.models[0].sha256, goodHash);

    // 4. Subsequent offline call succeeds from verified cache
    const offHit = await downloadPluginModels('model-test', { modelIds: ['good-model'], offline: true });
    assert.equal(offHit.ok, true);
    assert.equal(offHit.results[0].status, 'cached');

    const status = listPluginModels('model-test');
    assert.equal(status.find((m) => m.id === 'good-model')?.verified, true);

    // 5. Corrupted payload fails SHA-256 check and does NOT leave file behind
    const corrupt = await downloadPluginModels('model-test', { modelIds: ['bad-model'] });
    assert.equal(corrupt.ok, false);
    assert.equal(corrupt.results[0].status, 'error');
    assert.match(corrupt.results[0].message ?? '', /SHA-256 mismatch/);
    assert.equal(fs.existsSync(corrupt.results[0].filePath), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    env.restore();
  }
});

// ------------------------------------------------------------------ 4. CLI `ave plugin` subcommands

test('cli pluginCmd: list, info, install, disable, enable, remove, models --dry-run, and run work end-to-end', async () => {
  assert.ok(PLUGIN_USAGE.includes('ave plugin list'));
  const env = withIsolatedPluginEnv();
  try {
    const listRes = await runCliCaptured(['list', '--json']);
    assert.equal(listRes.code, 0);
    const listJson = JSON.parse(listRes.stdout);
    assert.equal(listJson.ok, true);
    assert.ok(listJson.plugins.some((p: any) => p.name === 'speech-interview'));

    const infoRes = await runCliCaptured(['info', 'speech-interview', '--json']);
    assert.equal(infoRes.code, 0);
    const infoJson = JSON.parse(infoRes.stdout);
    assert.equal(infoJson.ok, true);
    assert.equal(infoJson.plugin.manifest.license, 'MIT');
    assert.equal(infoJson.models.length, 2);

    const modRes = await runCliCaptured(['models', 'speech-interview', '--dry-run', '--json']);
    assert.equal(modRes.code, 0);
    const modJson = JSON.parse(modRes.stdout);
    assert.equal(modJson.ok, true);
    assert.equal(modJson.dryRun, true);
    assert.ok(modJson.results.every((r: any) => r.status === 'dry-run'));

    // Install, disable, enable, run, remove a temp plugin via CLI
    const srcDir = path.join(env.root, 'cli-demo-plugin');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(
      path.join(srcDir, 'ave-plugin.json'),
      JSON.stringify({
        name: 'cli-demo',
        version: '1.0.0',
        description: 'CLI lifecycle test plugin',
        license: 'MIT',
        entry: 'index.ts',
        capabilities: ['commands'],
        commands: [{ name: 'greet', description: 'Greet', usage: 'ave plugin run cli-demo greet' }],
      }) + '\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(srcDir, 'index.ts'),
      'export default { commands: { greet(args, ctx) { ctx.out(JSON.stringify({ ok: true, args })); return 0; } } };\n',
      'utf8',
    );

    const instRes = await runCliCaptured(['install', srcDir, '--json']);
    assert.equal(instRes.code, 0);
    assert.equal(JSON.parse(instRes.stdout).name, 'cli-demo');

    const disRes = await runCliCaptured(['disable', 'cli-demo', '--json']);
    assert.equal(disRes.code, 0);
    assert.equal(JSON.parse(disRes.stdout).enabled, false);

    const runDisabled = await runCliCaptured(['run', 'cli-demo', 'greet']);
    assert.equal(runDisabled.code, 1);

    const enRes = await runCliCaptured(['enable', 'cli-demo', '--json']);
    assert.equal(enRes.code, 0);
    assert.equal(JSON.parse(enRes.stdout).enabled, true);

    const runEnabled = await runCliCaptured(['run', 'cli-demo', 'greet', '--flag', 'val']);
    assert.equal(runEnabled.code, 0);
    assert.deepEqual(JSON.parse(runEnabled.stdout), { ok: true, args: ['--flag', 'val'] });

    const remRes = await runCliCaptured(['remove', 'cli-demo', '--json']);
    assert.equal(remRes.code, 0);
    assert.equal(JSON.parse(remRes.stdout).unregistered, true);
  } finally {
    env.restore();
  }
});

// ------------------------------------------------------------------ 5. speech-interview transcript parser (SRT, VTT, JSON)

test('speech-interview/transcript: parses SRT, VTT (with voice & inline timestamps), and word JSON', () => {
  const srt = `1
00:00:00,200 --> 00:00:01,800
Host: Hello <i>world</i> today.

2
00:00:03,000 --> 00:00:04,500
Guest: 嗯，就是说我们开始吧。
`;
  const parsedSrt = parseSrt(srt);
  assert.equal(parsedSrt.format, 'srt');
  assert.equal(parsedSrt.segments.length, 2);
  assert.equal(parsedSrt.segments[0].speaker, 'Host');
  assert.equal(parsedSrt.segments[0].text, 'Hello world today.');
  assert.equal(parsedSrt.segments[1].speaker, 'Guest');
  assert.ok(parsedSrt.words.some((w) => w.text === 'Hello'));
  assert.ok(parsedSrt.words.some((w) => w.text === '嗯，' || w.text === '嗯'));

  const vtt = `WEBVTT

NOTE Interview intro

00:01.000 --> 00:03.000 align:center
<v Alice>Welcome <00:01.500>to <00:02.000>ave</v>
`;
  const parsedVtt = parseVtt(vtt);
  assert.equal(parsedVtt.format, 'vtt');
  assert.equal(parsedVtt.segments.length, 1);
  assert.equal(parsedVtt.segments[0].speaker, 'Alice');
  assert.equal(parsedVtt.words.length, 3);
  assert.equal(parsedVtt.words[1].start, 1.5);
  assert.equal(parsedVtt.words[2].start, 2.0);

  const jsonTx = parseTranscriptJson({
    language: 'en',
    words: [
      { text: 'Hello', start: 0.1, end: 0.4, speaker: 'A', confidence: 0.99 },
      { text: 'world', start: 0.5, end: 0.9, speaker: 'A', confidence: 0.98 },
    ],
  });
  assert.equal(jsonTx.format, 'json');
  assert.equal(jsonTx.words.length, 2);
  assert.equal(jsonTx.words[0].confidence, 0.99);

  // Auto-detect format
  assert.equal(parseTranscript(vtt, 'auto').format, 'vtt');
  assert.equal(parseTranscript(srt, 'auto').format, 'srt');
  assert.equal(parseTranscript('{"words":[{"text":"hi","start":0,"end":0.3}]}', 'auto').format, 'json');
});

// ------------------------------------------------------------------ 6. speech-interview analyzers (pauses, fillers, retakes, captions, J/L-cut)

test('speech-interview/analyzers: detectPauses, detectFillers (EN+ZH), detectRetakes', () => {
  const words = [
    { text: 'Today', start: 0.1, end: 0.4, speaker: 'Host' },
    { text: 'we', start: 0.45, end: 0.6, speaker: 'Host' },
    { text: 'build', start: 0.65, end: 0.9, speaker: 'Host' },
    // 1.5s dead air + false-start restart!
    { text: 'Today', start: 2.4, end: 2.7, speaker: 'Host' },
    { text: 'we', start: 2.75, end: 2.9, speaker: 'Host' },
    { text: 'build', start: 2.95, end: 3.2, speaker: 'Host' },
    { text: 'um', start: 3.25, end: 3.5, speaker: 'Host' },
    { text: 'you', start: 3.55, end: 3.7, speaker: 'Host' },
    { text: 'know', start: 3.72, end: 3.95, speaker: 'Host' },
    { text: 'videos.', start: 4.0, end: 4.5, speaker: 'Host' },
    // ZH fillers including multi-char split tokens
    { text: '嗯', start: 4.6, end: 4.85, speaker: 'Guest' },
    { text: '就', start: 4.9, end: 5.05, speaker: 'Guest' },
    { text: '是', start: 5.05, end: 5.2, speaker: 'Guest' },
    { text: '说', start: 5.2, end: 5.35, speaker: 'Guest' },
    { text: '然', start: 5.4, end: 5.5, speaker: 'Guest' },
    { text: '后', start: 5.5, end: 5.6, speaker: 'Guest' },
    { text: '呢', start: 5.6, end: 5.75, speaker: 'Guest' },
    { text: '那个', start: 5.8, end: 6.05, speaker: 'Guest' },
    { text: '很好', start: 6.1, end: 6.5, speaker: 'Guest' },
  ];

  // Pauses
  const pauses = detectPauses(words, { minGapSec: 0.6, keepPadSec: 0.2 });
  assert.equal(pauses.stats.pauseCount, 1);
  assert.equal(pauses.cuts[0].start, 1.0);
  assert.equal(pauses.cuts[0].end, 2.3);
  assert.equal(pauses.stats.totalRemovedSec, 1.3);

  // Fillers (EN + ZH)
  const fillers = detectFillers(words, { lang: 'auto' });
  const phrases = fillers.matches.map((m) => m.phrase);
  assert.ok(phrases.includes('um'));
  assert.ok(phrases.includes('you know'));
  assert.ok(phrases.includes('嗯'));
  assert.ok(phrases.includes('就是说'));
  assert.ok(phrases.includes('然后呢'));
  assert.ok(phrases.includes('那个'));
  assert.equal(fillers.stats.fillerCount, 6);

  // Retakes
  const retakes = detectRetakes(words);
  assert.equal(retakes.stats.retakeCount, 1);
  assert.equal(retakes.retakes[0].matchedPrefix, 'Today we build');
  assert.equal(retakes.retakes[0].discardStart, 0.1);
  assert.equal(retakes.retakes[0].discardEnd, 2.4);
});

test('speech-interview/analyzers: buildCaptionClips and buildJLCuts produce valid ave project clips', () => {
  const words = [
    { text: 'Welcome', start: 0.2, end: 0.6 },
    { text: 'to', start: 0.62, end: 0.75 },
    { text: 'agentic', start: 0.78, end: 1.2 },
    { text: 'video', start: 1.22, end: 1.55 },
    { text: 'editing.', start: 1.58, end: 2.0 },
    { text: 'Every', start: 2.9, end: 3.2 },
    { text: 'edit', start: 3.22, end: 3.5 },
    { text: 'is', start: 3.52, end: 3.65 },
    { text: 'deterministic.', start: 3.68, end: 4.3 },
  ];

  const captions = buildCaptionClips(words, { maxCharsPerLine: 20, maxLines: 2, track: 'captions', style: 'caption' });
  assert.equal(captions.clips.length, 2);
  for (const c of captions.clips) {
    assert.equal(c.type, 'text');
    for (const line of c.text.split('\n')) {
      assert.ok(line.length <= 20, `caption line exceeded maxCharsPerLine: "${line}"`);
    }
    assert.ok(c.text.split('\n').length <= 2);
  }

  // J/L-cut plan across 3 adjacent video clips (with non-zero `in` so J-cut can lead cleanly)
  const videoClips = [
    { id: 'v1', src: 'interview.mp4', start: 0, end: 3, in: 1 },
    { id: 'v2', src: 'interview.mp4', start: 3, end: 6, in: 4 },
    { id: 'v3', src: 'interview.mp4', start: 6, end: 9, in: 7 },
  ];
  const jl = buildJLCuts(videoClips, { leadSec: 0.4, lagSec: 0.35, mode: 'auto', crossfadeSec: 0.08 });
  assert.equal(jl.stats.cutCount, 2);
  assert.equal(jl.stats.jCuts, 1);
  assert.equal(jl.stats.lCuts, 1);
  assert.equal(jl.audioClips.length, 3);
  assert.equal(jl.audioClips[1].start, 2.6); // J-cut leads by 0.4s before cut at 3.0s
  assert.equal(jl.audioClips[1].in, 3.6);
  assert.equal(jl.audioClips[1].end, 6.35); // L-cut lags by 0.35s past cut at 6.0s

  // Validate full ave project combining visual, caption, and J/L-cut audio tracks!
  const project = {
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080, fps: 30 },
    styles: { [captions.style]: captions.styleDef },
    tracks: [
      { id: 'main', type: 'visual', clips: jl.videoClips.map((c) => ({ ...c, type: 'video' })) },
      { id: captions.track, type: 'visual', clips: captions.clips },
      { id: 'dialogue-audio', type: 'audio', clips: jl.audioClips },
    ],
  };
  const checked = check(project);
  assert.deepEqual(checked.errors, [], `generated ave project should have zero validation errors: ${JSON.stringify(checked.errors)}`);
});

// ------------------------------------------------------------------ 7. End-to-end speech-interview actions (--dry-run --json and --write)

test('speech-interview plugin actions: all 6 commands work in --dry-run --json and --write onto project.json', async () => {
  const env = withIsolatedPluginEnv();
  try {
    const workDir = path.join(env.root, 'work');
    fs.mkdirSync(workDir, { recursive: true });

    const txPath = path.join(workDir, 'interview.json');
    fs.writeFileSync(
      txPath,
      JSON.stringify(
        {
          words: [
            { text: 'Hello', start: 0.2, end: 0.5, speaker: 'Host' },
            { text: 'everyone', start: 0.55, end: 1.0, speaker: 'Host' },
            { text: 'um', start: 2.5, end: 2.8, speaker: 'Host' },
            { text: 'welcome', start: 2.85, end: 3.3, speaker: 'Host' },
            { text: 'back.', start: 3.35, end: 3.8, speaker: 'Host' },
          ],
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );

    const projectPath = path.join(workDir, 'film.json');
    const baseProject = {
      schemaVersion: 1,
      canvas: { width: 1920, height: 1080, fps: 30 },
      tracks: [
        {
          id: 'main',
          type: 'visual',
          clips: [
            { id: 'shot1', type: 'video', src: 'interview.mp4', start: 0, end: 4, in: 1 },
            { id: 'shot2', type: 'video', src: 'interview.mp4', start: 4, end: 8, in: 5 },
          ],
        },
      ],
    };
    fs.writeFileSync(projectPath, JSON.stringify(baseProject, null, 2) + '\n', 'utf8');

    const run = async (action: string, args: string[]) => {
      const outLines: string[] = [];
      const res = await runPluginCommand('speech-interview', action, args, {
        cwd: workDir,
        out: (l) => outLines.push(l),
        err: () => {},
      });
      assert.equal(res.exitCode, 0, `${action} failed`);
      return { res, parsed: JSON.parse(outLines.join('\n')) };
    };

    // 1. import-transcript --dry-run --json
    const imp = await run('import-transcript', [txPath, '--dry-run', '--json']);
    assert.equal(imp.parsed.ok, true);
    assert.equal(imp.parsed.stats.wordCount, 5);

    // 2. analyze --dry-run --json
    const an = await run('analyze', [txPath, '--dry-run', '--json']);
    assert.equal(an.parsed.summary.pauses, 1);
    assert.equal(an.parsed.summary.fillers, 1);

    // 3. captions --write --project film.json
    const cap = await run('captions', [txPath, '--project', projectPath, '--write', '--json']);
    assert.equal(cap.parsed.written, true);
    assert.ok(cap.parsed.plan.clips.length >= 1);

    // 4. jl-cut --write --project film.json
    const jl = await run('jl-cut', ['--project', projectPath, '--track', 'main', '--lead', '0.3', '--mode', 'j', '--write', '--json']);
    assert.equal(jl.parsed.written, true);
    assert.equal(jl.parsed.plan.stats.jCuts, 1);

    // Verify film.json validates with ave's real validator after captions + jl-cut writes!
    const afterJl = parseJsonc(fs.readFileSync(projectPath, 'utf8'));
    const checkedJl = check(afterJl);
    assert.deepEqual(checkedJl.errors, [], `project after captions + jl-cut should validate cleanly: ${JSON.stringify(checkedJl.errors)}`);

    // 5. cut-pauses --write on a fresh project copy
    const cutProjectPath = path.join(workDir, 'film-cut.json');
    fs.writeFileSync(cutProjectPath, JSON.stringify(baseProject, null, 2) + '\n', 'utf8');
    const cp = await run('cut-pauses', [txPath, '--min-gap', '0.6', '--keep-pad', '0.2', '--project', cutProjectPath, '--track', 'main', '--write', '--json']);
    assert.equal(cp.parsed.written, true);
    assert.equal(cp.parsed.edit.newClips, 3); // shot1 split into 2 pieces + shot2 rippled earlier

    const afterCut = parseJsonc(fs.readFileSync(cutProjectPath, 'utf8'));
    const checkedCut = check(afterCut);
    assert.deepEqual(checkedCut.errors, [], `project after cut-pauses should validate cleanly: ${JSON.stringify(checkedCut.errors)}`);

    // 6. cut-fillers --dry-run --json
    const cf = await run('cut-fillers', [txPath, '--project', cutProjectPath, '--dry-run', '--json']);
    assert.equal(cf.parsed.written, false);
    assert.equal(cf.parsed.plan.stats.fillerCount, 1);

    // Verify applyCutsToTrackClips ripple math directly
    const rip = applyCutsToTrackClips(
      [{ id: 'a', type: 'video', src: 'x.mp4', start: 0, end: 5, in: 0 }],
      [{ start: 1, end: 2, duration: 1, reason: 'gap' }],
    );
    assert.equal(rip.clips.length, 2);
    assert.equal(rip.clips[0].start, 0);
    assert.equal(rip.clips[0].end, 1);
    assert.equal(rip.clips[0].in, 0);
    assert.equal(rip.clips[1].start, 1);
    assert.equal(rip.clips[1].end, 4);
    assert.equal(rip.clips[1].in, 2);
  } finally {
    env.restore();
  }
});
