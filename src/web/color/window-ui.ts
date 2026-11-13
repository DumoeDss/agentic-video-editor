// Windows of the color page (docs/color.md, "Qualifiers and windows"): the list of the selected layer's
// windows (add ellipse / rect / polygon / gradient, switch on, invert, subtract, feather, keyframe,
// remove) and their handles on the picture. Windows live in the graded object's own box (project
// px), so the handles are drawn through the object's box → canvas mapping and follow it when it moves
// or scales. Handles: drag inside a shape to move it; the round handles change its size, the knob
// above it turns it, the diamond sets the feather; polygon points drag one by one (Alt+click on an
// edge adds a point, double-click a point removes it); a gradient has its two ends. Same handling
// rules as the other controls: 3 px threshold, Shift = fine, readout at the pointer, one file edit
// per drag; a keyframed window gets a key at the playhead.
import { add, clone, handlePoints, outline, radii, sub, type Mapping, type P2 } from './window-geom.ts';
export { dragWindow, hitWindow, insertPoint, newWindow, type Handle, type Mapping } from './window-geom.ts';
import { newWindow } from './window-geom.ts';
import { t, type MessageKey } from '../../i18n/index.ts';
import { el, scrubField } from './controls.ts';

type Win = Record<string, any>;

export interface WindowHost {
  /** the layer's windows, evaluated at the playhead (disabled ones too) */
  windows(): Win[];
  /** is this field of window j keyframed in the file */
  keyed(j: number): boolean;
  draft(ws: Win[]): void;
  commit(ws: Win[], what: string): void;
  /** keyframe the shape of window j at the playhead */
  key(j: number): void;
  /** the graded object's box (project px), for new windows */
  box(): { w: number; h: number } | null;
}

// i18n-keys: grade.win.ellipse, grade.win.rect, grade.win.path, grade.win.gradient
const NAMES: Record<string, MessageKey> = { ellipse: 'grade.win.ellipse', rect: 'grade.win.rect', path: 'grade.win.path', gradient: 'grade.win.gradient' };

/** Draw the windows of the layer over the picture (screen px); the selected one with its handles. */
export function drawWindows(g: CanvasRenderingContext2D, ws: Win[], sel: number, m: Mapping): void {
  ws.forEach((w, j) => {
    const on = w.enabled !== false;
    const active = j === sel;
    g.save();
    g.lineWidth = active ? 1.5 : 1;
    g.strokeStyle = !on ? 'rgba(255,255,255,0.35)' : w.subtract ? 'rgba(255,170,90,0.95)' : 'rgba(255,255,255,0.95)';
    g.shadowColor = 'rgba(0,0,0,0.8)';
    g.shadowBlur = 2;
    if (w.type === 'gradient') {
      const a = m.toScreen(w.from);
      const c = m.toScreen(w.to);
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(c[0], c[1]);
      g.stroke();
      g.setLineDash([]);
      // the two ends: lines across (fully selected / not selected)
      const e = sub(c, a);
      const n = Math.hypot(e[0], e[1]) || 1;
      const px: P2 = [(-e[1] / n) * 40, (e[0] / n) * 40];
      for (const [p, full] of [[a, true], [c, false]] as const) {
        g.globalAlpha = full ? 1 : 0.55;
        g.beginPath();
        g.moveTo(p[0] - px[0], p[1] - px[1]);
        g.lineTo(p[0] + px[0], p[1] + px[1]);
        g.stroke();
      }
      g.globalAlpha = 1;
    } else {
      const pts = outline(w).map((p) => m.toScreen(p));
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.stroke();
      // the soft edge: inner and outer limits (dashed)
      const f = w.feather ?? 0;
      if (active && f > 0 && w.type !== 'path') {
        g.setLineDash([3, 4]);
        g.globalAlpha = 0.6;
        for (const s of [-0.5, 0.5]) {
          const v = clone(w);
          if (v.type === 'ellipse') {
            const [rx, ry] = radii(w);
            v.radius = [Math.max(0, rx + s * f), Math.max(0, ry + s * f)];
          } else {
            const [x, y, rw, rh] = w.rect;
            v.rect = [x - s * f, y - s * f, rw + 2 * s * f, rh + 2 * s * f];
            v.radius = Math.max(0, (w.radius ?? 0) + s * f);
          }
          const q = outline(v).map((p) => m.toScreen(p));
          g.beginPath();
          q.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
          g.closePath();
          g.stroke();
        }
        g.setLineDash([]);
        g.globalAlpha = 1;
      }
    }
    if (active)
      for (const hp of handlePoints(w, m)) {
        g.fillStyle = hp.kind === 'feather' ? 'rgba(255,255,255,0.9)' : '#ffffff';
        g.strokeStyle = 'rgba(0,0,0,0.7)';
        g.lineWidth = 1;
        g.beginPath();
        if (hp.kind === 'feather') {
          g.moveTo(hp.at[0], hp.at[1] - 5);
          g.lineTo(hp.at[0] + 5, hp.at[1]);
          g.lineTo(hp.at[0], hp.at[1] + 5);
          g.lineTo(hp.at[0] - 5, hp.at[1]);
          g.closePath();
        } else g.arc(hp.at[0], hp.at[1], hp.kind === 'rot' ? 4.5 : 4, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    g.restore();
  });
}

// ------------------------------------------------------------------ the list
export function windowList(h: WindowHost, sel: { get(): number; set(j: number): void }): { root: HTMLElement; update(): void } {
  const root = el('div', 'cg-wins');
  const adds = el('div', 'cg-add');
  for (const type of ['ellipse', 'rect', 'path', 'gradient']) {
    const b = el('button', 'btn', `+ ${t(NAMES[type])}`);
    b.dataset.cmd = `win-add-${type}`;
    b.onclick = () => {
      const box = h.box() ?? { w: 1920, h: 1080 };
      const ws = [...h.windows(), newWindow(type, box.w, box.h)];
      sel.set(ws.length - 1);
      h.commit(ws, t('grade.undo.winAdd', { kind: t(NAMES[type]) }));
    };
    adds.append(b);
  }
  const list = el('div', 'cg-wlist');
  const note = el('div', 'cg-note', t('grade.win.hint'));
  root.append(adds, list, note);
  let built = '';
  let rows: Array<() => void> = [];
  const update = () => {
    const ws = h.windows();
    const shape = JSON.stringify(ws.map((w) => [w.type, w.enabled !== false, !!w.invert, !!w.subtract])) + sel.get();
    if (shape === built) {
      for (const u of rows) u();
      return;
    }
    built = shape;
    rows = [];
    list.innerHTML = '';
    if (!ws.length) list.append(el('div', 'cg-note', t('grade.win.none')));
    ws.forEach((w, j) => {
      const row = el('div', `cg-wrow${j === sel.get() ? ' sel' : ''}`);
      row.dataset.win = String(j);
      const on = el('input') as HTMLInputElement;
      on.type = 'checkbox';
      on.checked = w.enabled !== false;
      on.dataset.cmd = 'win-on';
      on.onclick = (e) => e.stopPropagation();
      on.onchange = () => {
        const v = clone(h.windows());
        if (on.checked) delete v[j].enabled;
        else v[j].enabled = false;
        h.commit(v, t(on.checked ? 'grade.undo.winOn' : 'grade.undo.winOff', { n: j + 1 }));
      };
      const name = el('span', 'cg-lname', `${t(NAMES[w.type])} ${j + 1}`);
      const chip = (label: MessageKey, tip: MessageKey, field: 'invert' | 'subtract', cmd: string) => {
        const b = el('button', `cg-chip${w[field] ? ' on' : ''}`, t(label));
        b.title = t(tip);
        b.dataset.cmd = cmd;
        b.onclick = (e) => {
          e.stopPropagation();
          const v = clone(h.windows());
          if (v[j][field]) delete v[j][field];
          else v[j][field] = true;
          h.commit(v, t('grade.undo.winParam', { what: t(label), n: j + 1 }));
        };
        return b;
      };
      const parts: HTMLElement[] = [on, name, chip('grade.win.invert', 'grade.win.invertTip', 'invert', 'win-invert'), chip('grade.win.subtract', 'grade.win.subtractTip', 'subtract', 'win-subtract')];
      if (w.type !== 'gradient') {
        const sf = scrubField({
          label: t('grade.win.feather'),
          title: t('grade.win.featherTip'),
          unit: 'px',
          min: 0,
          max: 4000,
          span: 200,
          neutral: 0,
          digits: 0,
          value: () => Number(h.windows()[j]?.feather ?? 0),
          keyed: () => h.keyed(j),
          draft: (v) => {
            const ws2 = clone(h.windows());
            ws2[j].feather = v;
            h.draft(ws2);
          },
          commit: (v) => {
            const ws2 = clone(h.windows());
            ws2[j].feather = Math.round(v);
            h.commit(ws2, t('grade.undo.winParam', { what: t('grade.win.feather'), n: j + 1 }));
          },
          key: () => h.key(j),
        });
        sf.root.dataset.param = 'feather';
        parts.push(sf.root);
        rows.push(sf.update);
      } else {
        const k = el('button', `cg-key${h.keyed(j) ? ' on' : ''}`, h.keyed(j) ? '◆' : '◇');
        k.title = t('grade.keyTip');
        k.onclick = (e) => {
          e.stopPropagation();
          h.key(j);
        };
        parts.push(k);
      }
      const del = el('button', 'cg-wdel', '✕');
      del.title = t('grade.win.removeTip');
      del.dataset.cmd = 'win-remove';
      del.onclick = (e) => {
        e.stopPropagation();
        const v = clone(h.windows());
        v.splice(j, 1);
        sel.set(Math.max(0, Math.min(sel.get(), v.length - 1)));
        h.commit(v, t('grade.undo.winRemove', { n: j + 1 }));
      };
      parts.push(del);
      row.append(...parts);
      row.onclick = () => {
        sel.set(j);
        built = '';
        update();
      };
      list.append(row);
    });
  };
  update();
  return { root, update };
}
