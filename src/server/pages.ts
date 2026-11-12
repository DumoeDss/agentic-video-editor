// HTML shells for the two pages served by the local server.

export const RENDER_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>ave render</title><link rel="icon" href="data:,">
<style>html,body{margin:0;background:#000}</style></head>
<body><script type="module" src="/bundle/render.js"></script></body></html>`;

export { PREVIEW_HTML } from './preview-html.ts';
