// Direct manipulation on the picture: click to select the element under the cursor, drag to move it,
// corner handles to scale, the top handle to rotate, double-click a text to edit it in place.
// Every change is one file edit (position / scale / rotation / text), sent through `commit`.
import { evalAnim, isKeyframed } from '../core/anim.ts';
import { t as tx } from '../i18n/index.ts';
import type { LayoutItem } from '../core/layout-check.ts';
import type { RClip, RProject } from '../core/types.ts';

type Path = Array<string | number>;
type Op = Record<string, unknown> & { op: string; path: Path };

export interface CanvasHost {
  project(): RProject | null;
  frame(): number;
  /** boxes of the visible clips at a frame (canvas pixels of the project) */
  layout(frame: number): LayoutItem[];
  clipById(id: string): RClip | undefined;
  selected(): string[];
  select(ids: string[]): void;
  commit(ops: Op[], label: string): Promise<void>;
  toast(msg: string, err?: boolean): void;
  /** while dragging: show this edit (not saved yet) */
  preview(ops: Op[]): void;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** An op that sets an animatable field at the playhead: a key when it is keyframed, else the value. */
export function setAnimOp(c: RClip, field: string, value: unknown, frame: number, fps: number): Op {
  const v = c.props[field];
  if (isKeyframed(v)) {
    const local = Math.round((frame / fps - c.start) * 1000) / 1000;
    const keys = v.kf.map((k: any) => ({ t: k.t, v: k.v, ...(k.ease && k.ease !== 'linear' ? { ease: k.ease } : {}) }));
    const i = keys.findIndex((k: any) => Math.abs(k.t - local) < 0.5 / fps);
    if (i >= 0) return { op: 'set', path: [...c.jsonPath, field, i, 'v'], value };
    const at = keys.findIndex((k: any) => k.t > local);
    return { op: 'insert', path: [...c.jsonPath, field], index: at < 0 ? keys.length : at, value: { t: local, v: value } };
  }
  return { op: 'set', path: [...c.jsonPath, field], value };
}

export function attachCanvasEditing(canvas: HTMLCanvasElement, host: CanvasHost) {
  const box = document.createElement('div');
  box.className = 'selbox';
  box.innerHTML = '<i class="h nw"></i><i class="h ne"></i><i class="h se"></i><i class="h sw"></i><i class="rot"></i>';
  canvas.parentElement!.append(box);
  let items: LayoutItem[] = [];
  let drag: null | { kind: 'move' | 'scale' | 'rotate'; id: string; x0: number; y0: number; start: any; anchor: [number, number]; d0: number; a0: number; moved: boolean } = null;

  const scale = () => canvas.getBoundingClientRect().width / (host.project()?.width ?? 1);
  const toProject = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.getBoundingClientRect();
    const s = r.width / (host.project()?.width ?? 1);
    return [(e.clientX - r.left) / s, (e.clientY - r.top) / s];
  };
  const inside = (pt: [number, number], c: [number, number][]) => {
    let ok = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const [xi, yi] = c[i];
      const [xj, yj] = c[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) ok = !ok;
    }
    return ok;
  };

  function refresh() {
    const p = host.project();
    const sel = host.selected();
    if (!p || sel.length !== 1) return void (box.style.display = 'none');
    items = host.layout(host.frame());
    const it = items.find((i) => i.id === sel[0]);
    if (!it || it.size.w >= p.width * 0.98) return void (box.style.display = 'none');
    const s = scale();
    const r = canvas.getBoundingClientRect();
    const pr = canvas.parentElement!.getBoundingClientRect();
    const xs = it.corners.map((c) => c[0] * s);
    const ys = it.corners.map((c) => c[1] * s);
    const [cx0, cy0] = it.corners[0];
    const [cx1, cy1] = it.corners[1];
    const ang = Math.atan2(cy1 - cy0, cx1 - cx0);
    const w = Math.hypot(cx1 - cx0, cy1 - cy0) * s;
    const h = Math.hypot(it.corners[3][0] - cx0, it.corners[3][1] - cy0) * s;
    Object.assign(box.style, {
      display: 'block',
      left: `${r.left - pr.left + xs[0]}px`,
      top: `${r.top - pr.top + ys[0]}px`,
      width: `${w}px`,
      height: `${h}px`,
      transform: `rotate(${ang}rad)`,
    });
  }

  function hit(e: MouseEvent): LayoutItem | undefined {
    const p = host.project();
    if (!p) return;
    const pt = toProject(e);
    items = host.layout(host.frame());
    // topmost first; full-canvas backgrounds last
    // items are in draw order: the last hit is on top; full-canvas backgrounds only when nothing else is there
    const hits = items.filter((i) => inside(pt, i.corners as [number, number][]) && i.opacity > 0.05);
    const fg = hits.filter((i) => i.size.w * i.size.h < p.width * p.height * 0.9);
    return (fg.length ? fg : hits).at(-1);
  }

  function startDrag(kind: 'move' | 'scale' | 'rotate', e: PointerEvent) {
    const id = host.selected()[0];
    const c = host.clipById(id);
    const p = host.project();
    if (!c || !p) return;
    const local = host.frame() / p.fps - c.start;
    const pos = (c.props.position === undefined ? [p.width / 2, p.height / 2] : evalAnim(c.props.position, local)) as [number, number];
    const sc = c.props.scale === undefined ? 1 : evalAnim(c.props.scale, local);
    const rot = c.props.rotation === undefined ? 0 : (evalAnim(c.props.rotation, local) as number);
    const [x0, y0] = toProject(e);
    drag = {
      kind,
      id,
      x0,
      y0,
      start: kind === 'move' ? pos : kind === 'scale' ? sc : rot,
      anchor: pos,
      d0: Math.hypot(x0 - pos[0], y0 - pos[1]) || 1,
      a0: Math.atan2(y0 - pos[1], x0 - pos[0]),
      moved: false,
    };
    canvas.setPointerCapture(e.pointerId);
  }

  function dragOps(e: PointerEvent): Op[] {
    const d = drag!;
    const c = host.clipById(d.id)!;
    const p = host.project()!;
    const [x, y] = toProject(e);
    if (d.kind === 'move') {
      let nx = d.start[0] + (x - d.x0);
      let ny = d.start[1] + (y - d.y0);
      if (e.shiftKey) Math.abs(x - d.x0) > Math.abs(y - d.y0) ? (ny = d.start[1]) : (nx = d.start[0]); // Shift: one axis
      // snap to the canvas center lines
      if (Math.abs(nx - p.width / 2) < 6 / scale()) nx = p.width / 2;
      if (Math.abs(ny - p.height / 2) < 6 / scale()) ny = p.height / 2;
      return [setAnimOp(c, 'position', [Math.round(nx), Math.round(ny)], host.frame(), p.fps)];
    }
    if (d.kind === 'scale') {
      const k = Math.hypot(x - d.anchor[0], y - d.anchor[1]) / d.d0;
      const s0 = d.start;
      const v = Array.isArray(s0) ? [r2(s0[0] * k), r2(s0[1] * k)] : r2(s0 * k);
      return [setAnimOp(c, 'scale', v, host.frame(), p.fps)];
    }
    let a = d.start + ((Math.atan2(y - d.anchor[1], x - d.anchor[0]) - d.a0) * 180) / Math.PI;
    if (e.shiftKey) a = Math.round(a / 15) * 15; // Shift: 15° steps
    return [setAnimOp(c, 'rotation', Math.round(a * 10) / 10, host.frame(), p.fps)];
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    void t;
    const it = hit(e);
    if (!it) {
      host.select([]);
      refresh();
      return;
    }
    if (!host.selected().includes(it.id)) host.select([it.id]);
    refresh();
    startDrag('move', e);
  });
  for (const h of box.querySelectorAll('i')) {
    h.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      startDrag(h.classList.contains('rot') ? 'rotate' : 'scale', e as PointerEvent);
    });
  }
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const [x, y] = toProject(e);
    if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) * scale() < 3) return; // a click is not a drag
    drag.moved = true;
    host.preview(dragOps(e));
  };
  const onUp = (e: PointerEvent) => {
    if (!drag) return;
    const d = drag;
    if (d.moved) void host.commit(dragOps(e), d.kind === 'move' ? tx('h.move', { what: d.id }) : tx('h.propOf', { prop: tx(d.kind === 'scale' ? 'f.scale' : 'f.rotation'), id: d.id }));
    drag = null;
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  window.addEventListener('pointermove', (e) => drag && drag.kind !== 'move' && onMove(e));
  window.addEventListener('pointerup', (e) => drag && drag.kind !== 'move' && onUp(e));

  // double-click a text: edit it in place
  canvas.addEventListener('dblclick', (e) => {
    const it = hit(e);
    if (!it || it.type !== 'text') return;
    const c = host.clipById(it.id);
    if (!c) return;
    if (typeof c.props.text !== 'string') return host.toast(tx('ed.richTextCanvas'), true);
    const s = scale();
    const r = canvas.getBoundingClientRect();
    const pr = canvas.parentElement!.getBoundingClientRect();
    const xs = it.corners.map((q) => q[0]);
    const ys = it.corners.map((q) => q[1]);
    const ta = document.createElement('textarea');
    ta.className = 'inline-text';
    ta.value = c.props.text;
    Object.assign(ta.style, {
      left: `${r.left - pr.left + Math.min(...xs) * s}px`,
      top: `${r.top - pr.top + Math.min(...ys) * s}px`,
      width: `${Math.max(120, (Math.max(...xs) - Math.min(...xs)) * s)}px`,
      height: `${Math.max(40, (Math.max(...ys) - Math.min(...ys)) * s)}px`,
      fontSize: `${Math.max(12, (c.props.fontSize ?? 64) * s * 0.8)}px`,
    });
    canvas.parentElement!.append(ta);
    ta.focus();
    ta.select();
    const done = (save: boolean) => {
      if (!ta.isConnected) return;
      const v = ta.value;
      ta.remove();
      if (save && v !== c.props.text) void host.commit([{ op: 'set', path: [...c.jsonPath, 'text'], value: v }], tx('h.propOf', { prop: tx('f.text'), id: c.id }));
    };
    ta.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') done(false);
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) done(true);
    });
    ta.addEventListener('blur', () => done(true));
  });

  return { refresh };
}
