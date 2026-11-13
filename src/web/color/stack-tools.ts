// Whole grades on the color page (docs/color.md, "Copy, presets, the clip strip"): copy a clip's grade
// and paste it onto another clip (replace; Shift = append), apply a preset (built-in, the library, the
// project's grades/) or save the clip's grade as one, and the clip strip — the clips of the film in
// order, the graded ones marked; click one to grade it, Alt+click to paste the copied grade onto it.
// Every change is one file edit (undo / redo) through the editor's commit().
import { itemText, t } from '../../i18n/index.ts';
import type { RClip, RProject } from '../../core/types.ts';
import { el } from './controls.ts';

type Path = Array<string | number>;
type Op = Record<string, unknown> & { op: string; path: Path };

export interface StackHost {
  project(): RProject | null;
  clip(): RClip | null;
  /** the clips the strip offers, in film order */
  clips(): RClip[];
  select(id: string): void;
  frame(): number;
  seek(frame: number): void;
  commit(ops: Op[], label: string): Promise<void>;
  toast(msg: string, err?: boolean): void;
}

interface PresetItem {
  id: string;
  name: string;
  description: string;
  category: string;
  where: 'builtin' | 'library' | 'project';
  grade: unknown[];
  error?: string;
}

/** the copied grade (as written in the file: keyframes and all) */
let copied: { from: string; layers: unknown[] } | null = null;

async function rawGrade(c: RClip): Promise<unknown> {
  const r = await fetch('/api/source', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: [...c.jsonPath, 'grade'] }) });
  if (!r.ok) return undefined;
  return (await r.json()).value;
}

/** ops that make `layers` the grade of a clip, or add them after its layers */
export function gradeInto(c: RClip, layers: unknown[], append: boolean): Op[] {
  const path = [...c.jsonPath, 'grade'];
  const cur = c.props.grade;
  if (append && Array.isArray(cur) && cur.length) return layers.map((value, i) => ({ op: 'insert', path, index: cur.length + i, value }));
  return [{ op: 'set', path, value: layers }];
}

async function paste(h: StackHost, c: RClip, append: boolean) {
  if (!copied) return h.toast(t('grade.nothingCopied'));
  if (copied.from === c.id && !append) return;
  await h.commit(gradeInto(c, copied.layers, append), t(append ? 'grade.undo.pasteAppend' : 'grade.undo.paste', { from: copied.from, clip: c.id }));
}

/** Copy / paste / presets: the buttons under the layer stack. */
export function stackButtons(h: StackHost): HTMLElement {
  const row = el('div', 'cg-add cg-stackbtns');
  const bCopy = el('button', 'btn', t('grade.copy'));
  bCopy.dataset.cmd = 'grade-copy';
  bCopy.title = t('grade.copyTip');
  bCopy.onclick = async () => {
    const c = h.clip();
    if (!c) return;
    const raw = await rawGrade(c);
    const layers = Array.isArray(raw) ? raw : Array.isArray(c.props.grade) ? c.props.grade : null;
    if (!layers?.length) return h.toast(t('grade.nothingToCopy', { clip: c.id }));
    copied = { from: c.id, layers: JSON.parse(JSON.stringify(layers)) };
    h.toast(t('grade.copied', { n: layers.length, clip: c.id }));
    bPaste.disabled = false;
  };
  const bPaste = el('button', 'btn', t('grade.paste'));
  bPaste.dataset.cmd = 'grade-paste';
  bPaste.title = t('grade.pasteTip');
  bPaste.disabled = !copied;
  bPaste.onclick = (e) => {
    const c = h.clip();
    if (c) void paste(h, c, e.shiftKey);
  };
  const bPre = el('button', 'btn', `${t('grade.presets')} ▾`);
  bPre.dataset.cmd = 'grade-presets';
  bPre.title = t('grade.presetsTip');
  bPre.onclick = (e) => void presetMenu(h, e);
  row.append(bCopy, bPaste, bPre);
  return row;
}

/** the preset menu: apply (Shift: append), and save the clip's grade as a preset */
async function presetMenu(h: StackHost, e: MouseEvent) {
  const c = h.clip();
  if (!c) return;
  // where to open it: under the button (read before awaiting: the event is gone by then)
  const at = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect() ?? null;
  let items: PresetItem[] = [];
  let library: string | null = null;
  try {
    const r = await fetch('/api/grade-presets');
    const j = await r.json();
    items = j.items;
    library = j.library;
  } catch (err) {
    return h.toast(String(err), true);
  }
  const menu = el('div', 'menu cg-presets');
  const close = () => {
    menu.remove();
    removeEventListener('mousedown', outside, true);
  };
  const outside = (ev: MouseEvent) => {
    if (!menu.contains(ev.target as Node)) close();
  };
  // i18n-keys: grade.presetWhere.builtin, grade.presetWhere.library, grade.presetWhere.project
  for (const where of ['project', 'library', 'builtin'] as const) {
    const list = items.filter((p) => p.where === where);
    if (!list.length) continue;
    menu.append(el('div', 'cg-menuhead', t(`grade.presetWhere.${where}`)));
    for (const p of list) {
      const shown = where === 'builtin' ? itemText('gradePreset', p.id, p.description) : { name: p.name, desc: p.description };
      const b = el('button', '', shown.name);
      b.dataset.preset = p.id;
      b.title = `${shown.desc}\n${t('grade.presetApplyTip')}${p.error ? `\n${p.error}` : ''}`;
      b.disabled = !!p.error;
      b.onclick = (ev) => {
        close();
        void h.commit(gradeInto(c, p.grade, ev.shiftKey), t(ev.shiftKey ? 'grade.undo.presetAppend' : 'grade.undo.preset', { name: shown.name, clip: c.id }));
      };
      menu.append(b);
    }
  }
  // save the clip's grade as a preset (the project's grades/, or the library)
  const save = el('div', 'cg-presetsave');
  const name = el('input', 'cg-presetname') as HTMLInputElement;
  name.placeholder = t('grade.presetName');
  name.dataset.field = 'preset-name';
  const doSave = async (where: 'project' | 'library') => {
    const id = name.value.trim();
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)) return h.toast(t('grade.presetBadName'), true);
    const raw = await rawGrade(c);
    const grade = Array.isArray(raw) ? raw : c.props.grade;
    if (!Array.isArray(grade) || !grade.length) return h.toast(t('grade.nothingToCopy', { clip: c.id }), true);
    const r = await fetch('/api/grade-presets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, name: id, description: t('grade.presetFrom', { clip: c.id }), grade, where }) });
    const j = await r.json();
    if (!r.ok) return h.toast(j.error, true);
    close();
    h.toast(t('grade.presetSaved', { file: j.file }));
  };
  const bp = el('button', 'btn', t('grade.presetSave'));
  bp.dataset.cmd = 'preset-save';
  bp.title = t('grade.presetSaveTip');
  bp.onclick = () => void doSave('project');
  save.append(name, bp);
  if (library) {
    const bl = el('button', 'btn', t('grade.presetSaveLib'));
    bl.dataset.cmd = 'preset-save-library';
    bl.title = t('grade.presetSaveLibTip', { dir: library });
    bl.onclick = () => void doSave('library');
    save.append(bl);
  }
  name.onkeydown = (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter') void doSave('project');
    if (ev.key === 'Escape') close();
  };
  menu.append(el('div', 'cg-menuhead', t('grade.presetSaveHead')), save);
  document.body.append(menu);
  menu.style.left = `${Math.max(8, Math.min((at?.left ?? e.clientX) - 40, innerWidth - 300))}px`;
  menu.style.top = `${Math.max(8, Math.min((at?.bottom ?? e.clientY) + 4, innerHeight - 420))}px`;
  setTimeout(() => addEventListener('mousedown', outside, true));
}

/** The clip strip: the gradable clips of the film in order; graded ones carry a mark. */
export function clipStrip(h: StackHost): { root: HTMLElement; update(): void } {
  const root = el('div', 'cg-strip');
  let built = '';
  const update = () => {
    const p = h.project();
    const cur = h.clip();
    const clips = p ? h.clips() : [];
    const key = JSON.stringify(clips.map((c) => [c.id, c.startFrame, c.endFrame, Array.isArray(c.props.grade) ? c.props.grade.length : c.props.grade ? 1 : 0])) + (cur?.id ?? '');
    if (key === built) {
      for (const ch of root.children) ch.classList.toggle('at', (ch as HTMLElement).dataset.start !== undefined && h.frame() >= Number((ch as HTMLElement).dataset.start) && h.frame() < Number((ch as HTMLElement).dataset.end));
      return;
    }
    built = key;
    root.innerHTML = '';
    if (!p) return;
    clips.forEach((c, i) => {
      const n = Array.isArray(c.props.grade) ? c.props.grade.length : c.props.grade ? 1 : 0;
      const b = el('button', `cg-stripclip${c.id === cur?.id ? ' sel' : ''}${n ? ' graded' : ''}`);
      b.dataset.clip = c.id;
      b.dataset.start = String(c.startFrame);
      b.dataset.end = String(c.endFrame);
      if (n) b.dataset.graded = String(n);
      b.append(el('span', 'cg-stripnum', String(i + 1)), el('span', 'cg-stripname', c.id), el('i', 'cg-stripmark'));
      const what = n ? t('grade.stripGraded', { n }) : t('grade.stripUngraded');
      const head = t('grade.stripTitle', { clip: c.id, from: (c.startFrame / p.fps).toFixed(2), to: (c.endFrame / p.fps).toFixed(2), what });
      b.title = [head, t('grade.stripTip')].join('\n');
      b.onclick = (e) => {
        if (e.altKey) return void paste(h, c, e.shiftKey);
        h.select(c.id);
        // the playhead into the clip when it is elsewhere
        const f = h.frame();
        if (f < c.startFrame || f >= c.endFrame) h.seek(Math.min(c.endFrame - 1, c.startFrame + Math.round((c.endFrame - c.startFrame) / 2)));
      };
      root.append(b);
    });
  };
  update();
  return { root, update };
}
