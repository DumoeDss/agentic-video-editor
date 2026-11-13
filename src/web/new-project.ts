// The editor's "New project" dialog: a template (or a blank project) and a name. The server writes the
// project next to the open one — <folder>/<name>/<name>.json with placeholder media — and starts an editor
// for it; this page then goes there.
import { lang, t } from '../i18n/index.ts';

interface Template {
  id: string;
  title: string;
  titleZh: string;
  description: string;
  descriptionZh: string;
  canvas: { width: number; height: number; fps: number };
  needs: string | null;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;

export function attachNewProject(): void {
  const btn = document.getElementById('bnew');
  const dlg = document.getElementById('newdlg');
  if (!btn || !dlg) return;
  const list = $('newlist');
  const name = $('newname') as HTMLInputElement;
  const where = $('newwhere');
  const note = $('newnote');
  const go = $('newgo') as HTMLButtonElement;
  let folder = '';
  let chosen = 'blank';
  let busy = false;

  const zh = () => lang() === 'zh-CN';
  const sep = () => (folder.includes('\\') ? '\\' : '/');
  const showWhere = () => {
    const n = name.value.trim();
    where.textContent = n ? t('new.where', { file: `${folder}${sep()}${n}${sep()}${n}.json` }) : '';
  };
  const pick = (id: string) => {
    chosen = id;
    for (const c of list.querySelectorAll<HTMLElement>('.tpl')) c.classList.toggle('on', c.dataset.id === id);
    if (!name.dataset.touched) name.value = `${id}-1`;
    showWhere();
  };
  const card = (id: string, title: string, desc: string, meta: string) => {
    const c = document.createElement('button');
    c.className = 'tpl';
    c.dataset.id = id;
    const h = document.createElement('div');
    h.className = 'tpltitle';
    h.textContent = title;
    const d = document.createElement('div');
    d.className = 'tpldesc';
    d.textContent = desc;
    const m = document.createElement('div');
    m.className = 'tplmeta';
    m.textContent = meta;
    c.append(h, d, m);
    c.onclick = () => pick(id);
    return c;
  };

  async function open() {
    dlg!.hidden = false;
    note.textContent = '';
    note.className = 'note';
    list.textContent = '';
    try {
      const r = await (await fetch('/api/templates')).json();
      folder = r.folder;
      list.append(card('blank', t('new.blank'), t('new.blankDesc'), '1920×1080'));
      for (const x of r.templates as Template[])
        list.append(
          card(x.id, zh() ? x.titleZh : x.title, zh() ? x.descriptionZh : x.description, `${x.canvas.width}×${x.canvas.height}${x.needs === 'lyric-engine' ? ` · ${t('new.needsEngine')}` : ''}`),
        );
      pick((r.templates as Template[])[0]?.id ?? 'blank');
      name.focus();
    } catch (e) {
      note.textContent = t('new.failed', { error: (e as Error).message });
    }
  }
  const close = () => {
    if (!busy) dlg!.hidden = true;
  };

  btn.onclick = () => void open();
  $('newcancel').onclick = close;
  dlg.onclick = (e) => {
    if (e.target === dlg) close();
  };
  name.oninput = () => {
    name.dataset.touched = '1';
    showWhere();
  };
  go.onclick = async () => {
    const n = name.value.trim();
    if (!/^[\p{L}\p{N}_-]{1,60}$/u.test(n)) {
      note.textContent = t('new.badName');
      note.className = 'note err';
      return;
    }
    busy = true;
    go.disabled = true;
    note.className = 'note';
    note.textContent = t('new.making');
    try {
      const r = await fetch('/api/new', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ template: chosen, name: n }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      note.textContent = t('new.opening', { url: j.url });
      location.href = j.url;
    } catch (e) {
      note.textContent = t('new.failed', { error: (e as Error).message });
      note.className = 'note err';
      busy = false;
      go.disabled = false;
    }
  };
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dlg.hidden) close();
  });
}
