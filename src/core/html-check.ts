// Semantic checks of an HTML clip (pure; called by resolve): the document's own problems with
// file:line, remote resources, remote font stylesheets, the animation driver (and whether its
// library is available), and the clip's "vars" against the document's declarations.
import { reg } from './hub.ts';
import { didYouMean } from './strings.ts';
import { isKeyframed } from './anim.ts';
import type { AssetInfo, RClip } from './types.ts';
import type { JsonPath } from './errors.ts';

export interface HtmlCheckEnv {
  err(path: JsonPath, msg: string): void;
  warn(path: JsonPath, msg: string): void;
  /** font families the project provides (fonts + fontMap) */
  families: Set<string>;
  /** is this family installed on this machine (server: src/server/system-fonts.ts)? Left out: not checked */
  installed?(family: string): boolean;
  /** why a vendor library (e.g. "gsap") cannot be used, or undefined when it can */
  vendorStatus?(lib: string): string | undefined;
  /** the version of a vendor library the tool serves */
  vendorVersion?(lib: string): string | undefined;
  isColor(v: string): boolean;
  /** an image file for an "image" var (relative to the project file), or undefined (error reported) */
  image(src: string, path: JsonPath): AssetInfo | undefined;
}

const host = (u: string) => (/^(?:https?:)?\/\/([^/?#]+)/i.exec(u)?.[1] ?? u);

export function checkHtmlClip(clip: RClip, asset: AssetInfo, env: HtmlCheckEnv): void {
  const info = asset.html;
  if (!info) return;
  const p = clip.props;
  const at: JsonPath = [...clip.jsonPath, p.src !== undefined ? 'src' : 'html'];
  const label = p.src !== undefined ? String(p.src) : `"html" of clip "${clip.id}"`;
  const where = (line: number) => `${label}:${line}`;

  for (const pb of info.problems) env.err(at, `${where(pb.line)}: ${pb.message}`);
  for (const w of info.warnings) env.warn(at, `${where(w.line)}: ${w.message}`);

  // remote resources: clips render offline unless the clip allows them
  const remote = info.refs.filter((r) => r.remote);
  for (const r of remote.slice(0, 8)) {
    const msg = `${where(r.line)}: ${r.what} ${r.url} is a remote resource (${host(r.url)})`;
    if (p.allowRemote) env.warn(at, `${msg}; loaded because "allowRemote": true — the render depends on the network and that server`);
    else env.err(at, `${msg}; HTML clips render offline: save the file next to the HTML file and refer to it relatively, or set "allowRemote": true on the clip`);
  }
  if (remote.length > 8) (p.allowRemote ? env.warn : env.err)(at, `${label}: ${remote.length - 8} more remote resource(s)`);
  for (const fl of info.fontLinks) {
    const missing = fl.families.filter((f) => !env.families.has(f.toLowerCase()));
    if (!missing.length) continue; // every family is provided locally: the stylesheet is dropped
    const msg = `${where(fl.line)}: loads the font(s) ${missing.map((f) => `"${f}"`).join(', ')} from ${host(fl.url)}`;
    if (p.allowRemote) env.warn(at, `${msg} (allowed by "allowRemote")`);
    else
      env.err(
        at,
        `${msg}; clips render offline: add the font files to the project's "fonts", or map the name to a local file with "fontMap": {${JSON.stringify(missing[0])}: "fonts/…ttf"}`,
      );
  }

  // font stacks that nothing provides here (the project's fonts / fontMap, the document's @font-face,
  // the installed fonts): the text falls back to the stack's generic family or the browser's default
  if (env.installed) {
    const linked = new Set(info.fontLinks.flatMap((l) => l.families.map((f) => f.toLowerCase())));
    const own = new Set(info.ownFamilies.map((f) => f.toLowerCase()));
    const available = (f: string) => env.families.has(f.toLowerCase()) || own.has(f.toLowerCase()) || env.installed!(f);
    const missing = new Map<string, number>();
    for (const s of info.fontStacks)
      if (!s.families.some((f) => linked.has(f.toLowerCase())) && !s.families.some(available) && !missing.has(s.families[0])) missing.set(s.families[0], s.line);
    if (missing.size) {
      const list = [...missing].slice(0, 6).map(([f, line]) => `"${f}" (line ${line})`);
      env.warn(
        at,
        `${label}: font${missing.size > 1 ? 's' : ''} ${list.join(', ')}${missing.size > 6 ? ` and ${missing.size - 6} more` : ''} not installed on this machine and not in the project: drawn with a fallback font; add the font files to "fonts", or map the name to a local file with "fontMap": {${JSON.stringify([...missing.keys()][0])}: "fonts/…ttf"}`,
      );
    }
  }

  // driver
  const drivers = reg().htmlDrivers;
  const asked = typeof p.driver === 'string' ? p.driver : 'auto';
  let driver: string | undefined;
  if (asked === 'auto') {
    if (info.usesGsap && !drivers.has('gsap')) {
      env.err([...clip.jsonPath, 'driver'], `${label} uses GSAP, but no GSAP driver is registered in this build (src/plugins/html-drivers/index.ts); remove GSAP from the document or add the driver back`);
      return;
    }
    // a driver that brings a library (GSAP …) when the document uses it; CSS pinning and seek hooks run anyway
    driver =
      drivers.list().find((d) => d.vendor && d.detect?.(info))?.name ??
      (info.hasSeekHook && drivers.has('custom') ? 'custom' : drivers.has('css') ? 'css' : drivers.names()[0]);
  } else if (!drivers.has(asked)) {
    env.err([...clip.jsonPath, 'driver'], `unknown HTML driver "${asked}"${didYouMean(asked, drivers.names())}; registered: auto, ${drivers.names().join(', ')}`);
    return;
  } else driver = asked;
  const def = driver ? drivers.get(driver) : undefined;
  if (def?.vendor) {
    const why = env.vendorStatus?.(def.vendor.lib);
    if (why) {
      env.err(
        [...clip.jsonPath, asked === 'auto' ? (p.src !== undefined ? 'src' : 'html') : 'driver'],
        `${label} needs the "${driver}" driver${asked === 'auto' ? ` (it uses ${def.vendor.lib})` : ''}, but ${why}`,
      );
      return;
    }
    const have = env.vendorVersion?.(def.vendor.lib);
    for (const pr of info.provided)
      if (pr.version && have && !have.startsWith(pr.version) && !/^\d+$/.test(pr.version))
        env.warn(at, `${where(pr.line)}: asks for ${pr.lib} ${pr.version} from a CDN; the tool's own ${pr.lib} ${have} is used instead (nothing is downloaded)`);
  } else if (info.usesGsap && driver !== 'gsap')
    env.warn([...clip.jsonPath, 'driver'], `${label} uses GSAP but the driver is "${driver}": GSAP is not loaded, its animations will not run`);
  p.driver = driver;

  // vars
  const decls = new Map(info.vars.map((v) => [v.name, v]));
  const vars = (p.vars ?? {}) as Record<string, unknown>;
  const varAssets: Record<string, string> = {};
  for (const [k, v] of Object.entries(vars)) {
    const vp: JsonPath = [...clip.jsonPath, 'vars', k];
    const d = decls.get(k);
    if (!d) {
      env.err(vp, `${label} declares no var "${k}"${didYouMean(k, [...decls.keys()])}; its vars: ${[...decls.keys()].join(', ') || 'none (declare them in a <script type="application/json" data-ave-vars> block)'}`);
      continue;
    }
    const keyed = isKeyframed(v as any);
    if (keyed && !d.animatable) {
      env.err(vp, `var "${k}" is ${d.type === 'number' ? 'a number declared with "animatable": false' : `a ${d.type}`} and cannot be animated (only number vars take keyframes)`);
      continue;
    }
    const values = keyed ? (v as any).kf.map((x: any) => x.v) : [v];
    for (const x of values) {
      let msg = '';
      if (d.type === 'number') {
        if (typeof x !== 'number' || !Number.isFinite(x)) msg = `must be a number, got ${JSON.stringify(x)}`;
        else if (d.min !== undefined && x < d.min) msg = `${x} is below its minimum ${d.min}`;
        else if (d.max !== undefined && x > d.max) msg = `${x} is above its maximum ${d.max}`;
      } else if (d.type === 'bool') {
        if (typeof x !== 'boolean') msg = `must be true or false, got ${JSON.stringify(x)}`;
      } else if (typeof x !== 'string') msg = `must be ${d.type === 'text' ? 'text' : `a ${d.type === 'color' ? 'color' : 'file path'} string`}, got ${JSON.stringify(x)}`;
      else if (d.options && !d.options.includes(x)) msg = `must be one of ${d.options.map((o) => JSON.stringify(o)).join(', ')}, got ${JSON.stringify(x)}`;
      else if (d.type === 'color' && !env.isColor(x)) msg = `invalid color ${JSON.stringify(x)} (e.g. "#ff7ab6", "rgb(255,122,182)")`;
      if (msg) {
        env.err(vp, `var "${k}" (${d.type}, ${where(d.line)}): ${msg}`);
        break;
      }
    }
    if (d.type === 'image' && typeof v === 'string') {
      const a = env.image(v, vp);
      if (a) varAssets[k] = a.id;
    }
  }
  if (Object.keys(varAssets).length) p.varAssets = varAssets;
}
