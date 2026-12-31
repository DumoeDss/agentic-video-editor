// ave licenses: scan a project for font licenses, imported HyperFrames LICENSE.md notices,
// vendored JIZURA notice (when lyricMotion clips are present), and media assets vs declared
// `assets` / `meta.licenses` manifests.
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { installedFamilies } from '../../server/system-fonts.ts';
import { storeFamily } from '../../server/font-store.ts';
import { TOOL_ROOT } from '../../server/paths.ts';
import { discoverPlugins, listPluginModels } from '../../server/plugin-host.ts';
import { formatLicensesMarkdown, scanProjectLicenses, type PluginModelLicenseInput } from '../../core/licenses.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson, splitIssues } from '../util.ts';

export const LICENSES_USAGE =
  'ave licenses <project.json> [--json] [--out <LICENCES.json>] [--md <LICENCES.md>] [--strict]\n' +
  '  scans fonts, imported HyperFrames LICENSE.md files, vendored JIZURA notice, and media asset licenses\n' +
  '  missing media/font licenses are reported as warnings (--strict exits 1 when warnings exist)';

export const usage = LICENSES_USAGE;

export async function licensesCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      json: { type: 'boolean' },
      out: { type: 'string' },
      md: { type: 'string' },
      strict: { type: 'boolean' },
    },
    LICENSES_USAGE,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${LICENSES_USAGE}`);

  const load = await loadProject(positionals[0]);
  if (!load.ok || !load.project) {
    if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
    else {
      printIssues(load.issues);
      err('project is invalid; fix the errors above (see: ave validate)');
    }
    return EXIT.INVALID;
  }

  const pluginModels: PluginModelLicenseInput[] = [];
  try {
    for (const p of discoverPlugins()) {
      if (!p.enabled || !p.valid || !p.manifest?.models?.length) continue;
      for (const m of listPluginModels(p.name)) {
        pluginModels.push({
          plugin: p.name,
          pluginVersion: p.manifest.version,
          pluginLicense: p.manifest.license,
          modelId: m.id,
          description: m.description,
          license: m.license,
          upstream: m.upstream,
          url: m.url,
          filePath: m.downloaded ? m.filePath : undefined,
          downloaded: m.downloaded,
          verified: m.verified,
          optional: m.optional,
        });
      }
    }
  } catch {
    /* keep license scan resilient if plugin discovery fails */
  }

  const ledger = scanProjectLicenses(load.project, {
    fontStoreLookup: (family) => {
      const f = storeFamily(family);
      return f ? { family: f.family, license: f.license, licenseFile: f.licenseFile, source: f.source } : undefined;
    },
    installedFamilies: installedFamilies(),
    toolRoot: TOOL_ROOT,
    pluginModels,
  });

  if (values.out) {
    const outPath = path.resolve(values.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  }

  if (values.md) {
    const mdPath = path.resolve(values.md);
    fs.mkdirSync(path.dirname(mdPath), { recursive: true });
    fs.writeFileSync(mdPath, formatLicensesMarkdown(ledger) + '\n', 'utf8');
  }

  if (values.json) {
    printJson(ledger);
    return values.strict && !ledger.ok ? EXIT.INVALID : EXIT.OK;
  }

  out(`licenses for ${ledger.project}`);
  if (!ledger.entries.length) {
    out('  (no fonts, components, engines, or media assets found)');
  } else {
    for (const e of ledger.entries) {
      const badge = e.status === 'ok' ? '[ok]' : e.status === 'warning' ? '[warn]' : '[MISSING]';
      out(`  ${badge.padEnd(10)} ${e.category.padEnd(10)} ${e.name} — ${e.license}${e.author ? ` (${e.author})` : ''}`);
    }
  }
  if (ledger.warnings.length) {
    out('');
    for (const w of ledger.warnings) err(`warning [${w.code}]: ${w.message}`);
  }
  out(
    `summary: ${ledger.summary.total} item(s) — ${ledger.summary.ok} ok, ${ledger.summary.warnings} warning(s), ${ledger.summary.missing} missing`,
  );
  if (values.out) out(`wrote JSON ledger: ${path.resolve(values.out)}`);
  if (values.md) out(`wrote Markdown report: ${path.resolve(values.md)}`);

  return values.strict && !ledger.ok ? EXIT.INVALID : EXIT.OK;
}
