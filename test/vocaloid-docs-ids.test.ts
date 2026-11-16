// Every lyric part id the still MV skill's docs name (examples of pools, recommendations) is a part of the local
// engine that random picks can use with ave's defaults (every part set on) — an example an agent copies into
// "allow" must not be filtered out quietly. "category:pattern" entries must match parts, named lists must exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { locateEngine, engineMeta } from '../src/server/lyric-engine.ts';
import { partsCatalog } from '../src/server/lyric-catalog.ts';
import { engineProject } from '../src/server/lyric-clips.ts';
import { allowTargets, denyTargets } from '../src/server/lyric-select.ts';
import { ALLOW_LISTS } from '../src/core/lyric-deny-lists.ts';
import { CAT_KEYS, catOf, type CatKey } from '../src/core/lyric-parts.ts';

const { engine } = locateEngine();
const skip = !engine && 'no local JIZURA engine found';
const DOCS = [...fs.readdirSync('skills/vocaloid-style-mv/references').map((f) => path.join('skills/vocaloid-style-mv/references', f)), 'skills/vocaloid-style-mv/SKILL.md'];

test('the skill docs: every part id they name exists and can be drawn at random with ave\'s defaults; every "category:pattern" and @list resolves', { skip }, () => {
  const J = engineMeta(engine!).J;
  const cat = partsCatalog(engine!);
  const project = { ...J.defaultProject(), ...engineProject({}, 30, '16:9') };
  const byId = new Map<string, Array<{ category: CatKey }>>();
  for (const p of cat.parts) byId.set(p.id, [...(byId.get(p.id) ?? []), p]);
  const problems: string[] = [];
  let named = 0;
  for (const f of DOCS)
    for (const line of fs.readFileSync(f, 'utf8').split('\n'))
      // ids written in code spans or JSON strings: "layout:poster", `xdSlowSpread`, "@readable" — a list only where the
      // line speaks of allow / deny / lyric-parts (elsewhere "@chorus" is a marker of the film)
      for (const m of line.matchAll(/`([^`]+)`|"([^"]+)"/g))
        for (const tok of (m[1] ?? m[2]).split(/[\s,，、()（）[\]{}=]+/)) {
          const t = tok.replace(/^["']|["':;.]$/g, '');
          const pat = /^([a-z]+):([\w*]+)$/.exec(t);
          if (/^@[\w-]+$/.test(t)) {
            if (!/allow|deny|lyric-parts|名单/.test(line)) continue;
            const r = ALLOW_LISTS[t.slice(1)] ? allowTargets(J, t) : denyTargets(J, t);
            if (r.error) problems.push(`${f}: ${t}: ${r.error}`);
          } else if (pat && (CAT_KEYS as string[]).includes(pat[1])) {
            named++;
            const r = denyTargets(J, t);
            if (!r.parts.length) problems.push(`${f}: "${t}" matches no part`);
            for (const p of r.parts) {
              const [k, id] = p.split(':') as [CatKey, string];
              if (!J.randomOk(project, catOf(k)!.group, id)) problems.push(`${f}: "${t}" (${p}) is never drawn at random with ave's defaults`);
            }
          } else if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(t) && byId.has(t)) {
            named++;
            for (const p of byId.get(t)!) if (!J.randomOk(project, catOf(p.category)!.group, t)) problems.push(`${f}: ${p.category}:${t} is never drawn at random with ave's defaults`);
          }
        }
  assert.ok(named > 40, `the docs name parts (${named})`);
  assert.deepEqual(problems, []);
});
