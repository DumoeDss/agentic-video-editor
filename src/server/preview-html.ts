// The editor page shell (preview + mixer). Behavior lives in src/web/preview-entry.ts and src/web/editor-ui.ts.
//
// Design rules (dark, restrained):
//   spacing 4 / 8 / 12 / 16 / 24 px · radius 6 (controls) / 8 (panels)
//   type: UI 12 px (13 px for values), section labels 10.5 px caps + 0.08em, numbers tabular mono 11 px
//   surfaces: bg #0d0f13 → s1 #13161b → s2 #191d24 → s3 #20252e (hover) · lines #252a33 / #313744
//   text #e6e8ec / #a2a9b6 / #6b7383 · accent #6aa8ff (selection, focus) · audio teal #3bb3a3
//   amber #e3a23b = written to the file (mute, automation) · dashed accent = monitor-only (not saved)
//   controls 24 px high; ghost by default, filled only when on; focus ring 2 px accent
export const PREVIEW_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title data-i18n="app.title">ave editor</title>
<link rel="icon" href="data:,">
<style>
  :root {
    --bg: #0d0f13; --s1: #13161b; --s2: #191d24; --s3: #20252e; --line: #252a33; --line2: #313744;
    --text: #e6e8ec; --text2: #a2a9b6; --text3: #6b7383;
    --accent: #6aa8ff; --accent-soft: rgba(106,168,255,.14); --teal: #3bb3a3; --amber: #e3a23b; --amber-soft: rgba(227,162,59,.16);
    --ok: #3ecf8e; --warn: #e3a23b; --err: #ef5f5f;
    --mono: "Cascadia Mono", Consolas, ui-monospace, monospace;
    --head: 224px;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font: 12px/16px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  body { display: flex; flex-direction: column; overflow: hidden; }
  button, input, select { font: inherit; color: inherit; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  header { display: flex; align-items: center; gap: 12px; height: 40px; padding: 0 16px; background: var(--s1); border-bottom: 1px solid var(--line); }
  header .name { font-weight: 600; letter-spacing: .01em; }
  header .file { color: var(--text3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .newbtn { height: 22px; padding: 0 10px; font-size: 11px; margin-left: auto; }
  .dlg { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; background: rgba(4, 6, 10, 0.62); }
  .dlg[hidden] { display: none; }
  .dlgbox { width: min(760px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow: auto; padding: 18px 20px; border-radius: 12px; background: var(--s1); border: 1px solid var(--line2); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5); }
  .dlgbox h3 { margin: 0 0 12px; font-size: 15px; }
  .tpls { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; margin-bottom: 14px; }
  .tpl { text-align: left; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--line2); background: var(--s2); color: var(--text); cursor: pointer; font: inherit; }
  .tpl:hover { border-color: var(--text2); } .tpl.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
  .tpltitle { font-weight: 700; font-size: 13px; margin-bottom: 4px; } .tpldesc { font-size: 11.5px; color: var(--text2); line-height: 1.4; } .tplmeta { margin-top: 6px; font-size: 10.5px; color: var(--text2); opacity: 0.8; }
  .dlgrow { display: flex; align-items: center; gap: 10px; font-size: 12px; } .dlgrow input { flex: 1; height: 26px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--line2); background: var(--s2); color: var(--text); font: inherit; }
  .dlgwhere { margin: 6px 0 4px; font-size: 11px; color: var(--text2); word-break: break-all; }
  .dlgbox .note.err { color: var(--err); }
  .dlgbtns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; } .btn.primary { background: var(--accent); color: #06121f; border-color: var(--accent); font-weight: 700; }
  .langsel { height: 22px; padding: 0 4px; border-radius: 6px; border: 1px solid var(--line2); background: var(--s2); color: var(--text2); font-size: 11px; }
  .pill { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; letter-spacing: .02em; background: var(--s2); color: var(--text2); white-space: nowrap; }
  .pill.ok { color: #06140d; background: var(--ok); } .pill.warn { color: #1b1200; background: var(--warn); } .pill.err { color: #fff; background: var(--err); }
  #issues { display: none; max-height: 30vh; overflow: auto; background: #241215; border-bottom: 1px solid #4d2228; padding: 8px 16px; font: 12px/1.5 var(--mono); }
  #issues.show { display: block; } #issues .e { color: #ffb4b4; } #issues .w { color: #ffd591; }
  #viewer { flex: 1 1 0; min-height: 120px; display: flex; align-items: center; justify-content: center; position: relative; background: #07080a; overflow: hidden; }
  #canvas { display: block; max-width: 100%; max-height: 100%; background: #000; box-shadow: 0 0 0 1px var(--line); cursor: default; }
  #toast { position: absolute; left: 50%; top: 16px; transform: translateX(-50%); background: rgba(19,22,27,.94); border: 1px solid var(--line2); padding: 6px 12px; border-radius: 8px; opacity: 0; transition: opacity .2s; pointer-events: none; max-width: 90%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #toast.show { opacity: 1; } #toast.err { border-color: var(--err); }
  #loading { position: absolute; display: none; align-items: center; justify-content: center; pointer-events: none; background: rgba(8,9,12,.55); backdrop-filter: grayscale(1) blur(1.5px); color: #fff; font: 600 12px var(--mono); }
  #loading.show { display: flex; }
  #loading span { background: rgba(0,0,0,.75); padding: 6px 12px; border-radius: 6px; border: 1px solid var(--warn); }
  #loading span::before { content: ""; display: inline-block; width: 10px; height: 10px; margin-right: 8px; border-radius: 50%; border: 2px solid var(--warn); border-top-color: transparent; animation: spin .8s linear infinite; vertical-align: -1px; }
  @keyframes spin { to { transform: rotate(360deg); } }
  #controls { display: flex; flex-wrap: nowrap; align-items: center; gap: 8px; height: 40px; padding: 0 12px; background: var(--s1); border-top: 1px solid var(--line); min-width: 0; overflow: hidden; }
  #controls > * { flex: none; white-space: nowrap; }
  .btn { height: 24px; min-width: 28px; padding: 0 8px; border-radius: 6px; border: 1px solid transparent; background: transparent; color: var(--text2); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px; line-height: 1; }
  .btn:hover { background: var(--s3); color: var(--text); }
  .btn:disabled { opacity: .35; cursor: default; background: transparent; }
  .btn.on { background: var(--s3); color: var(--text); border-color: var(--line2); }
  #controls button { height: 26px; }
  #time { font: 600 13px var(--mono); cursor: copy; padding: 2px 6px; border-radius: 4px; font-variant-numeric: tabular-nums; }
  #time:hover { background: var(--s2); }
  #frameinfo { color: var(--text3); font: 11px var(--mono); }
  #controls > .hint { color: var(--text3); font-size: 11px; flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; text-align: right; }
  @media (max-width: 980px) { #controls > .hint { display: none; } }
  @media (max-width: 520px) { #frameinfo { display: none; } #controls { gap: 6px; padding: 0 8px; } }

  /* ---------------- editor: toolbar, timeline, mixer, inspector */
  #editor { display: flex; flex-direction: column; height: 46vh; min-height: 220px; background: var(--s1); border-top: 1px solid var(--line); }
  #edbar { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; border-bottom: 1px solid var(--line); flex: none; }
  #edbar .sep { width: 1px; height: 18px; background: var(--line); margin: 0 4px; }
  #edbar .grow { flex: 1; }
  .label { font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--text3); }
  .num { font: 11px var(--mono); font-variant-numeric: tabular-nums; color: var(--text2); }
  #zoom { width: 96px; accent-color: var(--accent); }
  .monitor-chip { display: none; align-items: center; gap: 6px; height: 22px; padding: 0 8px; border-radius: 6px; border: 1px dashed var(--accent); color: var(--accent); background: var(--accent-soft); font-size: 11px; }
  .monitor-chip.show { display: inline-flex; }
  .master { display: flex; align-items: center; gap: 10px; }
  .master .meter-h { width: 120px; height: 8px; }
  .lim { font: 600 10px var(--mono); padding: 2px 5px; border-radius: 4px; color: var(--text3); border: 1px solid var(--line2); }
  .lim.on { color: #1b0606; background: var(--err); border-color: var(--err); }
  #edmain { display: flex; flex: 1; min-height: 0; }
  #tl { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; }
  #ruler { flex: none; height: 22px; display: flex; border-bottom: 1px solid var(--line); }
  #ruler .corner { width: var(--head); flex: none; border-right: 1px solid var(--line); padding: 4px 12px; }
  #rulercv { flex: 1; min-width: 0; height: 22px; display: block; cursor: pointer; }
  #sectionrow { display:flex; align-items:stretch; flex:none; height:26px; border-bottom:1px solid var(--line); }
  #sectionadd { width:var(--head); flex:none; text-align:left; padding-inline:12px; }
  #sectionlane { position:relative; flex:1; min-width:0; overflow:hidden; }
  #sectionlane button { position:absolute; top:2px; bottom:2px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; text-align:left; background:#34545b; }
  #sectiondialog { background:var(--s2); color:inherit; border:1px solid var(--line); }
  #sectiondialog form,#sectiondialog label { display:grid; gap:5px; }
  #sectiondialog form { gap:10px; }
  #rows { flex: 1; overflow-y: auto; overflow-x: hidden; position: relative; }
  .row { display: flex; border-bottom: 1px solid var(--line); position: relative; }
  .rowgrip { position: absolute; left: 0; right: 0; bottom: -3px; height: 6px; cursor: ns-resize; z-index: 2; }
  .rowgrip:hover { background: linear-gradient(transparent 2px, var(--accent) 2px, var(--accent) 3px, transparent 3px); }
  .head { width: var(--head); flex: none; display: grid; grid-template-columns: 1fr auto; grid-template-rows: 22px 1fr; gap: 0 6px; padding: 5px 8px 5px 12px; border-right: 1px solid var(--line); background: var(--s1); position: relative; }
  .row.visual .head { grid-template-rows: 1fr; }
  .head .tname { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .head .tname span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .head .tname i { font-style: normal; color: var(--text3); font-size: 11px; }
  .head .tbtns { display: flex; gap: 2px; align-items: center; }
  .tbtn { width: 22px; height: 20px; min-width: 0; padding: 0; font: 600 10.5px var(--mono); }
  .tbtn.mute.on { background: var(--amber-soft); color: var(--amber); border-color: var(--amber); }
  .tbtn.solo.on, .tbtn.mon.on { background: var(--accent-soft); color: var(--accent); border: 1px dashed var(--accent); }
  .tbtn.fx.on { color: var(--teal); }
  .head .strip { grid-column: 1 / 3; display: grid; grid-template-columns: 1fr 52px 8px; gap: 6px; align-items: center; }
  .slider { -webkit-appearance: none; appearance: none; width: 100%; height: 16px; background: transparent; cursor: pointer; }
  .slider::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: var(--line2); }
  .slider::-webkit-slider-thumb { -webkit-appearance: none; width: 10px; height: 14px; margin-top: -5px; border-radius: 3px; background: var(--text); border: 1px solid #000; }
  .slider:disabled::-webkit-slider-thumb { background: var(--amber); }
  .slider.pan { width: 52px; }
  .db { font: 11px var(--mono); color: var(--text2); text-align: right; font-variant-numeric: tabular-nums; }
  .meter { width: 8px; height: 100%; border-radius: 2px; background: #0a0c0f; position: relative; overflow: hidden; }
  .meter i { position: absolute; left: 0; right: 0; bottom: 0; background: linear-gradient(to top, var(--ok) 0%, var(--ok) 70%, #e8c547 85%, var(--err) 100%); background-size: 100% var(--h, 60px); background-position: bottom; }
  .meter-h { position: relative; height: 8px; border-radius: 2px; background: #0a0c0f; overflow: hidden; }
  .meter-h i { position: absolute; top: 0; bottom: 0; left: 0; background: linear-gradient(to right, var(--ok) 0 70%, #e8c547 85%, var(--err) 100%); background-size: 120px 100%; }
  .lane { flex: 1; min-width: 0; position: relative; }
  .lane canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  #playhead { position: absolute; top: 0; bottom: 0; width: 1px; background: #ff5c5c; pointer-events: none; box-shadow: 0 0 0 .5px rgba(255,92,92,.4); }
  #hscroll { flex: none; height: 12px; margin-left: var(--head); overflow-x: auto; overflow-y: hidden; }
  #hscroll div { height: 1px; }
  .dragtip { position: absolute; z-index: 5; display: none; pointer-events: none; padding: 3px 8px; border-radius: 6px; background: rgba(13,15,19,.94); border: 1px solid var(--line2); font: 11px var(--mono); color: var(--text); white-space: nowrap; }
  .snapline { position: absolute; top: 22px; bottom: 12px; width: 1px; background: var(--amber); display: none; pointer-events: none; z-index: 4; }
  .marquee { position: absolute; display: none; border: 1px solid var(--accent); background: var(--accent-soft); pointer-events: none; z-index: 4; }
  .inline-num { position: fixed; z-index: 20; width: 72px; height: 22px; border-radius: 6px; border: 1px solid var(--accent); background: var(--bg); color: var(--text); font: 11px var(--mono); padding: 0 6px; }
  .pointpop { padding: 8px; min-width: 220px; }
  .popfield { display: grid; grid-template-columns: 44px 1fr 64px; gap: 6px; align-items: center; margin: 2px 0; color: var(--text2); }
  .popfield input { height: 24px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); padding: 0 6px; font: 11px var(--mono); }
  .unitkey { display: inline-flex; align-items: center; gap: 4px; justify-content: flex-end; }
  .tbtn.key { width: 20px; color: var(--text3); } .tbtn.key.on { color: var(--amber); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
  .pair input[type=color] { width: 100%; height: 24px; padding: 0; border: 1px solid var(--line2); border-radius: 6px; background: var(--bg); }
  .field textarea { min-height: 52px; resize: vertical; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); padding: 4px 6px; font: 12px/1.4 inherit; }
  .field input:not([type]), .pair input:not([type]) { height: 24px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); padding: 0 6px; font: 11px var(--mono); min-width: 0; }
  .btn.danger { color: #ffb4b4; border-color: #4d2228; margin-top: 4px; } .btn.danger:hover { background: #2a1215; }
  .busy-chip { display: none; align-items: center; gap: 6px; font-size: 11px; color: var(--text2); }
  .busy-chip.show { display: inline-flex; }
  .busy-chip::before { content: ""; width: 9px; height: 9px; border-radius: 50%; border: 2px solid var(--accent); border-top-color: transparent; animation: spin .8s linear infinite; }
  .selbox { position: absolute; display: none; border: 1px solid var(--accent); box-shadow: 0 0 0 1px rgba(0,0,0,.5); pointer-events: none; transform-origin: 0 0; z-index: 3; }
  .selbox .h { position: absolute; width: 10px; height: 10px; background: #fff; border: 1px solid var(--accent); border-radius: 2px; pointer-events: auto; }
  .selbox .nw { left: -6px; top: -6px; cursor: nwse-resize; } .selbox .ne { right: -6px; top: -6px; cursor: nesw-resize; }
  .selbox .se { right: -6px; bottom: -6px; cursor: nwse-resize; } .selbox .sw { left: -6px; bottom: -6px; cursor: nesw-resize; }
  .selbox .rot { position: absolute; left: calc(50% - 6px); top: -28px; width: 12px; height: 12px; border-radius: 50%; background: var(--accent); pointer-events: auto; cursor: grab; }
  .inline-text { position: absolute; z-index: 6; background: rgba(13,15,19,.85); color: #fff; border: 1px solid var(--accent); border-radius: 4px; padding: 4px 6px; font-family: "Segoe UI", system-ui, sans-serif; resize: both; }
  #side { position: relative; width: 300px; flex: none; display: flex; flex-direction: column; border-left: 1px solid var(--line); background: var(--s1); min-height: 0; }
  #side.wide { width: max(300px, min(78%, calc(100% - 260px))) !important; }
  #sidegrip { position: absolute; left: -4px; top: 0; bottom: 0; width: 7px; cursor: ew-resize; z-index: 3; }
  #sidegrip:hover, #edgrip:hover { background: linear-gradient(90deg, transparent 3px, var(--accent) 3px, var(--accent) 4px, transparent 4px); }
  #edgrip { flex: none; height: 7px; margin: -4px 0 -3px; cursor: ns-resize; position: relative; z-index: 3; }
  #edgrip:hover { background: linear-gradient(transparent 3px, var(--accent) 3px, var(--accent) 4px, transparent 4px); }
  .libhead { position: sticky; top: -10px; margin: -10px -12px 0; padding: 10px 12px 4px; background: var(--s1); z-index: 2; }
  .librow { display: flex; gap: 6px; align-items: center; }
  .librow .libsearch { flex: 1; margin-bottom: 0; }
  .libhead .libkinds { margin-top: 8px; }
  #sidetabs { display: flex; gap: 4px; padding: 6px 12px 0; border-bottom: 1px solid var(--line); }
  #sidetabs button { height: 26px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--text3); cursor: pointer; padding: 0 8px; }
  #sidetabs button.on { color: var(--text); border-bottom-color: var(--accent); }
  #insp { flex: 1 1 auto; overflow-y: auto; padding: 12px 16px 24px; min-height: 0; }
  #lib { flex: 1 1 auto; overflow-y: auto; padding: 10px 12px 24px; min-height: 0; }
  #lib[hidden], #insp[hidden] { display: none; }
  .libsearch { width: 100%; height: 28px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); padding: 0 8px; margin-bottom: 8px; }
  .libsearch:focus { border-color: var(--accent); outline: none; }
  .libkinds, .libcats { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
  .chip { height: 22px; padding: 0 8px; border-radius: 999px; border: 1px solid var(--line2); background: transparent; color: var(--text2); cursor: pointer; font-size: 11px; }
  .chip.small { height: 20px; font-size: 10.5px; padding: 0 7px; }
  .chip.on { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
  .liblist { display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); gap: 8px; margin-top: 4px; }
  .libsec { grid-column: 1 / -1; color: var(--text3); font-size: 10.5px; text-transform: uppercase; letter-spacing: .08em; margin-top: 6px; }
  .fxitem { cursor: grab; border-radius: 6px; padding: 4px; border: 1px solid transparent; }
  .fxitem:hover { background: var(--s2); border-color: var(--line2); }
  .fxitem .thumb { width: 100%; aspect-ratio: 16 / 9; display: block; border-radius: 4px; background: #000; }
  .fxitem img.thumb { object-fit: contain; }
  .fxitem .thumbbox { position: relative; }
  .fxitem .thumbbox .preview { position: absolute; inset: 0; object-fit: contain; }
  .fxtag.gsap { color: var(--amber); border-color: rgba(227,162,59,.5); }
  .fxname { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin-top: 3px; font-size: 11px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .fxtag { font: 9px var(--mono); color: var(--text3); border: 1px solid var(--line2); border-radius: 3px; padding: 0 3px; }
  .fxtag.gpu { color: var(--teal); border-color: rgba(59,179,163,.5); }
  .fxentry { border: 1px solid var(--line); border-radius: 6px; padding: 6px 8px; margin-bottom: 6px; background: var(--s2); }
  .fxentry.off { opacity: .55; }
  .fxhead { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
  .fxhead .fxtitle { font-weight: 600; }
  .fxhead .grow { flex: 1; }
  .fxhead input { accent-color: var(--accent); }
  .slidenum { display: grid; grid-template-columns: 1fr 62px; gap: 4px; align-items: center; }
  .slidenum .slider { width: 100%; }
  .field input[type=color] { width: 100%; height: 24px; padding: 0 2px; border: 1px solid var(--line2); border-radius: 6px; background: var(--bg); }
  .fxmenu { max-height: 340px; overflow-y: auto; }
  #insp h3 { margin: 0 0 2px; font-size: 13px; font-weight: 600; }
  #insp .sub { color: var(--text3); margin-bottom: 12px; }
  #insp section { padding: 12px 0; border-top: 1px solid var(--line); }
  #insp section > .label { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  .field { display: grid; grid-template-columns: 76px 1fr 56px; gap: 8px; align-items: center; min-height: 26px; }
  .field > span:first-child { color: var(--text2); }
  .field input[type=number], .field select, .band select, .band input { height: 24px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); padding: 0 6px; width: 100%; min-width: 0; font: 11px var(--mono); }
  .field input[type=number]:focus, .band input:focus { border-color: var(--accent); outline: none; }
  .band { display: grid; grid-template-columns: 82px 1fr 1fr 1fr 22px; gap: 4px; margin-bottom: 4px; align-items: center; }
  .band.bypass { opacity: .45; }
  .eqcv { width: 100%; height: 96px; display: block; border-radius: 6px; background: var(--bg); border: 1px solid var(--line); margin-bottom: 8px; }
  .note { color: var(--text3); font-size: 11px; margin-top: 6px; }
  .note.src { color: var(--amber); }
  .toggle { display: inline-flex; align-items: center; gap: 6px; color: var(--text2); cursor: pointer; }
  .toggle input { accent-color: var(--accent); }
  .menu { position: fixed; z-index: 10; min-width: 140px; padding: 4px; border-radius: 8px; background: var(--s2); border: 1px solid var(--line2); box-shadow: 0 8px 24px rgba(0,0,0,.45); }
  .menu button { display: flex; width: 100%; justify-content: flex-start; height: 26px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: var(--text); cursor: pointer; }
  .menu button:hover { background: var(--s3); }
  .menu button.cur::after { content: "•"; margin-left: auto; color: var(--accent); }
  .menu .sep { height: 1px; background: var(--line); margin: 4px 2px; }
  @media (max-width: 1100px) { #side { width: 260px; } }
</style>
</head>
<body>
  <header>
    <span class="name" id="pname" data-i18n="app.title">ave editor</span>
    <span class="file" id="pfile"></span>
    <span class="pill" id="status" data-i18n="status.loading">loading</span>
    <span class="pill" id="health">…</span>
    <button class="btn primary" id="bexport" data-i18n="export.mp4" data-i18n-title="export.mp4Tip">Export MP4</button>
    <button class="btn newbtn" id="bnew" data-i18n="app.new" data-i18n-title="app.newTip">New…</button>
    <select id="lang" class="langsel" data-i18n-title="app.lang" data-i18n-aria="app.lang"></select>
  </header>
  <div id="newdlg" class="dlg" hidden>
    <div class="dlgbox">
      <h3 data-i18n="new.title">New project</h3>
      <div id="newlist" class="tpls"></div>
      <label class="dlgrow"><span data-i18n="new.name">Name</span><input id="newname" spellcheck="false"></label>
      <div id="newwhere" class="dlgwhere"></div>
      <div id="newnote" class="note"></div>
      <div class="dlgbtns"><button class="btn" id="newcancel" data-i18n="new.cancel">Cancel</button><button class="btn primary" id="newgo" data-i18n="new.create">Create</button></div>
    </div>
  </div>
  <div id="issues"></div>
  <div id="viewer"><canvas id="canvas" width="1920" height="1080" data-i18n-title="viewer.canvasTip"></canvas><div id="loading"><span id="loadingtext" data-i18n="status.loadingFrame">loading frame…</span></div><div id="toast"></div></div>
  <div id="controls">
    <button class="btn" id="bstart" data-i18n-title="ctl.home">⏮</button>
    <button class="btn" id="bprev" data-i18n-title="ctl.prev">◀︎|</button>
    <button class="btn" id="bplay" data-i18n-title="ctl.play">▶</button>
    <button class="btn" id="bnext" data-i18n-title="ctl.next">|▶︎</button>
    <span id="time" data-i18n-title="ctl.copyTime">00:00.000</span>
    <span id="frameinfo">f0</span>
    <span class="hint" data-i18n="ctl.hint"></span>
  </div>
  <div id="edgrip" data-i18n-title="ctl.edgrip"></div>
  <div id="editor">
    <div id="edbar">
      <button class="btn" id="bundo" data-i18n="bar.undo" data-i18n-title="bar.undoTip" disabled></button>
      <button class="btn" id="bredo" data-i18n="bar.redo" data-i18n-title="bar.redoTip" disabled></button>
      <span class="sep"></span>
      <span class="label" data-i18n="bar.zoom"></span><input id="zoom" class="slider" type="range" min="0" max="1000" value="0" data-i18n-title="bar.zoomTip">
      <button class="btn" id="bfit" data-i18n="bar.fit" data-i18n-title="bar.fitTip"></button>
      <span class="sep"></span>
      <button class="btn" id="baddclip" data-i18n="bar.addClip" data-i18n-title="bar.addClipTip"></button>
      <button class="btn" id="baddtrack" data-i18n="bar.addTrack" data-i18n-title="bar.addTrackTip"></button>
      <input type="file" id="mediafile" accept="video/*,audio/*,image/*" hidden>
      <span class="sep"></span>
      <span class="busy-chip" id="busychip" data-i18n="bar.saving"></span>
      <span class="monitor-chip" id="monchip" data-i18n="bar.monitorOnly" data-i18n-title="bar.monitorOnlyTip"></span>
      <span class="grow"></span>
      <div class="master" data-i18n-title="bar.masterTip">
        <button class="btn" id="bmaster" data-i18n="bar.master" data-i18n-title="bar.masterBtnTip"></button>
        <div class="meter-h" id="mmeter"><i></i></div>
        <span class="num" id="mshort" data-i18n-title="bar.shortTip">S —</span>
        <span class="num" id="mint" data-i18n-title="bar.intTip">I —</span>
        <span class="lim" id="mlim" data-i18n-title="bar.limTip">LIM</span>
      </div>
    </div>
    <div id="edmain">
      <div id="tl" tabindex="0">
        <div id="ruler"><div class="corner label" data-i18n="tl.tracks"></div><canvas id="rulercv"></canvas></div>
        <div id="sectionrow"><button id="sectionadd" data-i18n="tl.sections" data-i18n-title="section.add"></button><div id="sectionlane"></div></div>
        <dialog id="sectiondialog"><form>
          <label><span data-i18n="section.label"></span><input name="label" required></label>
          <label><span data-i18n="section.start"></span><input name="start" type="number" min="0" step="1" required></label>
          <label><span data-i18n="section.end"></span><input name="end" type="number" min="1" step="1" required></label>
          <div><button type="submit" data-i18n="section.save"></button> <button type="button" name="remove" data-i18n="section.remove"></button> <button type="button" name="cancel" data-i18n="new.cancel"></button></div>
        </form></dialog>
        <div id="rows"></div>
        <div id="hscroll"><div></div></div>
        <div id="playhead"></div>
      </div>
      <div id="side"><div id="sidegrip" data-i18n-title="side.gripTip"></div><div id="sidetabs"><button id="tabinsp" class="on" data-i18n="side.inspector"></button><button id="tablib" data-i18n="side.library" data-i18n-title="side.libraryTip"></button></div>
      <aside id="insp"><h3 data-i18n="insp.mixer"></h3><div class="sub" data-i18n="insp.mixerHelp"></div></aside>
      <div id="lib" hidden></div></div>
    </div>
  </div>
  <script type="module" src="/bundle/preview.js"></script>
</body>
</html>`;
