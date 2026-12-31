// ave plugin: list, inspect, install, enable/disable, remove, manage verified models, and run
// commands from optional external plugins (kept outside ave's dependency-free MIT core).
import {
  discoverPlugins,
  downloadPluginModels,
  enablePlugin,
  getPluginInfo,
  installPlugin,
  listPluginModels,
  pluginLicencesPath,
  removePlugin,
  runPluginCommand,
} from '../../server/plugin-host.ts';
import { EXIT, ParsedOnly, UsageError, err, out, parse, parseOnly, printJson } from '../util.ts';

export const PLUGIN_USAGE =
  'ave plugin list [--json]\n' +
  '       ave plugin info <name> [--json]\n' +
  '       ave plugin install <dir> [--link] [--force] [--json]\n' +
  '       ave plugin enable <name> [--json]\n' +
  '       ave plugin disable <name> [--json]\n' +
  '       ave plugin remove <name> [--json]\n' +
  '       ave plugin models <name> [--download] [--model <id>...] [--dry-run] [--offline] [--json]\n' +
  '       ave plugin run <name> <action> [args...]';

export const usage = PLUGIN_USAGE;

function fmtBytes(n: number | undefined): string {
  if (n === undefined) return 'unknown';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export async function pluginCmd(argv: string[]): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === '--help' || sub === '-h') {
    if (parseOnly.on) throw new ParsedOnly({}, argv);
    if (!sub) throw new UsageError(`expected a subcommand (list, info, install, enable, disable, remove, models, run)\nusage: ${PLUGIN_USAGE}`);
    out(`usage: ${PLUGIN_USAGE}`);
    return EXIT.OK;
  }

  // `ave plugin run <name> <action> [args...]` forwards all remaining args untouched to the plugin.
  if (sub === 'run') {
    const rest = argv.slice(1);
    const pluginName = rest[0];
    const action = rest[1];
    if (!pluginName || pluginName.startsWith('-')) {
      throw new UsageError(`expected <name> and <action>\nusage: ave plugin run <name> <action> [args...]`);
    }
    if (!action || action.startsWith('-')) {
      throw new UsageError(`expected <action> for plugin "${pluginName}"\nusage: ave plugin run ${pluginName} <action> [args...]`);
    }
    if (parseOnly.on) throw new ParsedOnly({ sub: 'run' }, rest);
    const actionArgs = rest.slice(2);
    try {
      const res = await runPluginCommand(pluginName, action, actionArgs);
      return res.exitCode;
    } catch (e) {
      err(`error: ${(e as Error).message}`);
      return EXIT.INVALID;
    }
  }

  const { values, positionals } = parse(
    argv,
    {
      json: { type: 'boolean' },
      link: { type: 'boolean' },
      force: { type: 'boolean' },
      download: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      offline: { type: 'boolean' },
      model: { type: 'string', multiple: true },
    },
    PLUGIN_USAGE,
  );
  const [cmd, arg1] = positionals;
  const json = Boolean(values.json);

  // ---------------------------------------------------------------- list
  if (cmd === 'list') {
    if (positionals.length > 1) throw new UsageError(`unexpected argument "${positionals[1]}"\nusage: ave plugin list [--json]`);
    const plugins = discoverPlugins();
    if (json) {
      printJson({
        ok: true,
        count: plugins.length,
        plugins: plugins.map((p) => ({
          name: p.name,
          version: p.manifest?.version ?? null,
          license: p.manifest?.license ?? null,
          description: p.manifest?.description ?? null,
          source: p.source,
          enabled: p.enabled,
          valid: p.valid,
          compatible: p.compatible,
          capabilities: p.manifest?.capabilities ?? [],
          commands: p.manifest?.commands?.map((c) => c.name) ?? [],
          models: p.manifest?.models?.length ?? 0,
          dir: p.dir,
          errors: p.errors,
        })),
      });
      return EXIT.OK;
    }
    if (plugins.length === 0) {
      out('no external plugins discovered');
      return EXIT.OK;
    }
    for (const p of plugins) {
      const state = !p.valid ? 'invalid' : !p.enabled ? 'disabled' : 'enabled';
      const ver = p.manifest?.version ?? '?';
      const lic = p.manifest?.license ?? '?';
      const caps = p.manifest?.capabilities.join(',') ?? '';
      out(`  ${p.name.padEnd(22)} ${ver.padEnd(9)} [${p.source}/${state}]  ${lic.padEnd(8)} ${caps}`);
      if (p.manifest?.description) out(`      ${p.manifest.description}`);
      for (const e of p.errors) err(`      error: ${e}`);
    }
    return EXIT.OK;
  }

  // ---------------------------------------------------------------- info
  if (cmd === 'info') {
    if (!arg1) throw new UsageError('expected plugin <name>\nusage: ave plugin info <name> [--json]');
    const info = getPluginInfo(arg1);
    if (!info) {
      if (json) printJson({ ok: false, error: `plugin "${arg1}" not found` });
      else err(`plugin "${arg1}" not found`);
      return EXIT.INVALID;
    }
    const models = info.valid && info.manifest ? listPluginModels(info.name) : [];
    if (json) {
      printJson({ ok: info.valid, plugin: info, models });
      return info.valid ? EXIT.OK : EXIT.INVALID;
    }
    out(`plugin   ${info.name} (${info.source}, ${info.enabled ? 'enabled' : 'disabled'}${info.valid ? '' : ', INVALID'})`);
    out(`dir      ${info.dir}`);
    if (info.manifest) {
      out(`version  ${info.manifest.version}${info.manifest.aveVersion ? ` (ave ${info.manifest.aveVersion})` : ''}`);
      out(`license  ${info.manifest.license}`);
      out(`entry    ${info.manifest.entry}`);
      out(`caps     ${info.manifest.capabilities.join(', ')}`);
      out(`about    ${info.manifest.description}`);
      if (info.manifest.commands?.length) {
        out('commands:');
        for (const c of info.manifest.commands) {
          out(`  ${c.name.padEnd(20)} ${c.description}`);
          out(`      usage: ${c.usage}`);
        }
      }
      if (models.length) {
        out('models:');
        for (const m of models) {
          const st = m.downloaded ? (m.verified ? 'cached+verified' : 'cached-CORRUPT') : m.optional ? 'not downloaded (optional)' : 'not downloaded';
          out(`  ${m.id.padEnd(22)} [${m.license}] ${fmtBytes(m.actualSizeBytes ?? m.sizeBytes).padEnd(9)} ${st}`);
        }
      }
    }
    for (const e of info.errors) err(`error: ${e}`);
    return info.valid ? EXIT.OK : EXIT.INVALID;
  }

  // ---------------------------------------------------------------- install
  if (cmd === 'install') {
    if (!arg1) throw new UsageError('expected plugin <dir>\nusage: ave plugin install <dir> [--link] [--force] [--json]');
    try {
      const res = await installPlugin(arg1, { link: Boolean(values.link), force: Boolean(values.force) });
      if (json) printJson({ ok: true, ...res });
      else out(`installed plugin "${res.name}" v${res.version} (${res.linked ? 'linked' : 'copied'}) -> ${res.dir}`);
      return EXIT.OK;
    } catch (e) {
      if (json) printJson({ ok: false, error: (e as Error).message });
      else err(`error: ${(e as Error).message}`);
      return EXIT.INVALID;
    }
  }

  // ---------------------------------------------------------------- enable / disable
  if (cmd === 'enable' || cmd === 'disable') {
    if (!arg1) throw new UsageError(`expected plugin <name>\nusage: ave plugin ${cmd} <name> [--json]`);
    try {
      const res = enablePlugin(arg1, cmd === 'enable');
      if (json) printJson({ ok: true, ...res });
      else out(`plugin "${res.name}" ${res.enabled ? 'enabled' : 'disabled'} (${res.configFile})`);
      return EXIT.OK;
    } catch (e) {
      if (json) printJson({ ok: false, error: (e as Error).message });
      else err(`error: ${(e as Error).message}`);
      return EXIT.INVALID;
    }
  }

  // ---------------------------------------------------------------- remove
  if (cmd === 'remove') {
    if (!arg1) throw new UsageError('expected plugin <name>\nusage: ave plugin remove <name> [--json]');
    try {
      const res = removePlugin(arg1);
      if (json) printJson({ ok: true, ...res });
      else out(`removed plugin "${res.name}"${res.removedDir ? ` (deleted ${res.removedDir})` : ' (unlinked from config)'}`);
      return EXIT.OK;
    } catch (e) {
      if (json) printJson({ ok: false, error: (e as Error).message });
      else err(`error: ${(e as Error).message}`);
      return EXIT.INVALID;
    }
  }

  // ---------------------------------------------------------------- models
  if (cmd === 'models') {
    if (!arg1) throw new UsageError('expected plugin <name>\nusage: ave plugin models <name> [--download] [--model <id>...] [--dry-run] [--offline] [--json]');
    const modelIds = values.model as string[] | undefined;
    if (values.download || values['dry-run']) {
      try {
        const res = await downloadPluginModels(arg1, {
          modelIds,
          dryRun: Boolean(values['dry-run']),
          offline: values.offline ? true : undefined,
        });
        if (json) printJson(res);
        else {
          out(`plugin "${res.plugin}" models (${res.dryRun ? 'dry-run' : res.offline ? 'offline' : 'download'}):`);
          for (const r of res.results) {
            out(`  ${r.id.padEnd(22)} [${r.status}]  license=${r.license}  ${r.message ?? ''}`);
          }
          if (!res.dryRun) out(`licences report: ${res.licencesFile}`);
        }
        return res.ok ? EXIT.OK : EXIT.INVALID;
      } catch (e) {
        if (json) printJson({ ok: false, error: (e as Error).message });
        else err(`error: ${(e as Error).message}`);
        return EXIT.INVALID;
      }
    }
    try {
      const models = listPluginModels(arg1);
      const licencesFile = pluginLicencesPath(arg1);
      if (json) {
        printJson({ ok: true, plugin: arg1, licencesFile, models });
        return EXIT.OK;
      }
      if (!models.length) {
        out(`plugin "${arg1}" declares no external models`);
        return EXIT.OK;
      }
      out(`models for "${arg1}" (licences report: ${licencesFile}):`);
      for (const m of models) {
        const st = m.downloaded ? (m.verified ? 'cached+verified' : 'SHA256-MISMATCH') : 'not downloaded';
        out(`  ${m.id.padEnd(22)} [${m.license}] ${m.optional ? '(optional) ' : ''}${fmtBytes(m.actualSizeBytes ?? m.sizeBytes).padEnd(9)} ${st}`);
        out(`      ${m.description}`);
        out(`      sha256: ${m.sha256}`);
      }
      return EXIT.OK;
    } catch (e) {
      if (json) printJson({ ok: false, error: (e as Error).message });
      else err(`error: ${(e as Error).message}`);
      return EXIT.INVALID;
    }
  }

  throw new UsageError(`unknown plugin subcommand "${cmd}"\nusage: ${PLUGIN_USAGE}`);
}
