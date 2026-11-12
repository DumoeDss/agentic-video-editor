// The read-only preview page shell. Behavior lives in src/web/preview-entry.ts.
export const PREVIEW_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ave preview</title>
<link rel="icon" href="data:,">
<style>
  :root {
    --bg: #0f1115; --panel: #171a21; --panel2: #1e222b; --line: #2a2f3a; --text: #e6e8ee; --muted: #8b93a5;
    --accent: #4f9cff; --ok: #3ecf8e; --warn: #f5a524; --err: #ff5d5d;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font: 13px/1.4 "Segoe UI", system-ui, sans-serif; }
  body { display: flex; flex-direction: column; overflow: hidden; }
  header { display: flex; align-items: center; gap: 12px; padding: 8px 14px; background: var(--panel); border-bottom: 1px solid var(--line); }
  header .name { font-weight: 600; }
  header .file { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .pill { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; letter-spacing: .03em; background: var(--panel2); color: var(--muted); white-space: nowrap; }
  .pill.ok { color: #08130d; background: var(--ok); }
  .pill.warn { color: #1b1200; background: var(--warn); }
  .pill.err { color: #fff; background: var(--err); }
  #issues { display: none; max-height: 30vh; overflow: auto; background: #2a1215; border-bottom: 1px solid #5c2329; padding: 8px 14px; font: 12px/1.5 Consolas, "Cascadia Mono", monospace; }
  #issues.show { display: block; }
  #issues .e { color: #ffb4b4; } #issues .w { color: #ffd591; }
  #viewer { flex: 1 1 0; min-height: 120px; display: flex; align-items: center; justify-content: center; position: relative; background: #08090c; overflow: hidden; }
  #canvas { display: block; max-width: 100%; max-height: 100%; background: #000; box-shadow: 0 0 0 1px var(--line); cursor: copy; image-rendering: auto; }
  #toast { position: absolute; left: 50%; top: 16px; transform: translateX(-50%); background: rgba(20,24,32,.92); border: 1px solid var(--line); padding: 6px 12px; border-radius: 6px; opacity: 0; transition: opacity .2s; pointer-events: none; }
  #toast.show { opacity: 1; }
  #controls { display: flex; align-items: center; gap: 10px; padding: 8px 14px; background: var(--panel); border-top: 1px solid var(--line); }
  button { background: var(--panel2); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px; font: inherit; cursor: pointer; min-width: 34px; }
  button:hover { border-color: var(--accent); }
  #time { font: 600 15px Consolas, "Cascadia Mono", monospace; cursor: copy; padding: 2px 6px; border-radius: 4px; }
  #time:hover { background: var(--panel2); }
  #frameinfo { color: var(--muted); font-family: Consolas, monospace; }
  .spacer { flex: 1; }
  .hint { color: var(--muted); font-size: 11px; }
  #timeline { position: relative; background: var(--panel); border-top: 1px solid var(--line); user-select: none; overflow-y: auto; max-height: 38vh; }
  #ruler { position: relative; height: 22px; margin-left: 110px; border-bottom: 1px solid var(--line); cursor: pointer; }
  .tick { position: absolute; top: 0; height: 100%; border-left: 1px solid var(--line); color: var(--muted); font-size: 10px; padding-left: 3px; }
  .lane { display: flex; height: 26px; border-bottom: 1px solid #20242d; }
  .lane .label { width: 110px; flex: none; padding: 5px 8px; color: var(--muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-right: 1px solid var(--line); }
  .lane .track { position: relative; flex: 1; cursor: pointer; }
  .clip { position: absolute; top: 3px; bottom: 3px; border-radius: 4px; padding: 2px 5px; font-size: 11px; color: #0b0d12; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border: 1px solid rgba(0,0,0,.35); }
  .clip.video { background: #6aa9ff; } .clip.image { background: #8bd17c; } .clip.text { background: #f2c76b; }
  .clip.color, .clip.gradient { background: #b59cff; } .clip.shape { background: #ff9fc6; } .clip.audio { background: #5fd4c4; }
  .clip.other { background: #c7ccd6; }
  .trans { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(135deg, rgba(255,255,255,.55) 0 4px, rgba(255,255,255,.15) 4px 8px); border-radius: 3px; pointer-events: none; }
  .lane.hidden .track { opacity: .35; }
  #playhead { position: absolute; top: 0; bottom: 0; width: 2px; background: #ff4d4d; pointer-events: none; margin-left: 110px; }
</style>
</head>
<body>
  <header>
    <span class="name" id="pname">ave preview</span>
    <span class="file" id="pfile"></span>
    <span class="pill" id="status">loading</span>
    <span class="pill" id="health">…</span>
  </header>
  <div id="issues"></div>
  <div id="viewer"><canvas id="canvas" width="1920" height="1080" title="click to copy the time code"></canvas><div id="toast"></div></div>
  <div id="controls">
    <button id="bstart" title="Home">⏮</button>
    <button id="bprev" title="previous frame (←)">◀︎|</button>
    <button id="bplay" title="play / pause (Space)">▶</button>
    <button id="bnext" title="next frame (→)">|▶︎</button>
    <span id="time" title="click to copy">00:00.000</span>
    <span id="frameinfo">f0</span>
    <span class="spacer"></span>
    <span class="hint">Space play/pause · ←/→ frame · Shift+←/→ 1 s · C or click picture: copy time code · read-only (edit the JSON)</span>
  </div>
  <div id="timeline"><div id="ruler"></div><div id="lanes"></div><div id="playhead"></div></div>
  <script type="module" src="/bundle/preview.js"></script>
</body>
</html>`;
