// Chrome's HTML-in-Canvas markup, chosen by what the browser has (never by its version number). The origin trial
// renamed the canvas attribute: a canvas whose children are drawn is now <canvas content="drawable"> and a child
// drawn on its own carries "drawable" (such a browser's HTMLCanvasElement has a "content" property — the detection
// Chrome's own notes give); before, it was <canvas layoutsubtree>. Measured: Chrome 157.0.8103.51 refuses
// layoutsubtree ("DrawElementImage requires the canvas to have the content=drawable attribute") and draws with the
// new markup; Chrome 156.0.8078.80 drew with layoutsubtree.
// Self-contained (no imports): `ave doctor` sends its source into a page to test the browser the same way.

/** Which markup a canvas got: the new one ("content") or the old one ("layoutsubtree"). */
export type HtmlInCanvasMarkup = 'content' | 'layoutsubtree';

/** Mark `canvas` for drawing `child` (a child of it) with drawElementImage. */
export function markForHtmlInCanvas(canvas: Element, child: Element): HtmlInCanvasMarkup {
  const win = (canvas.ownerDocument && canvas.ownerDocument.defaultView) || (globalThis as any);
  if ('content' in win.HTMLCanvasElement.prototype) {
    canvas.setAttribute('content', 'drawable');
    child.setAttribute('drawable', '');
    return 'content';
  }
  canvas.setAttribute('layoutsubtree', '');
  return 'layoutsubtree';
}

/** The markup a canvas carries, as HTML (for messages). */
export const markupLabel = (m: HtmlInCanvasMarkup) => (m === 'content' ? '<canvas content="drawable">' : '<canvas layoutsubtree>');
