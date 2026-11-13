// Styles of the color page; same tokens and rules as the editor (src/server/preview-html.ts):
// spacing 4/8/12/16, radius 6/8, UI 12 px, values mono 11 px, accent only for selection and focus.
export const COLOR_CSS = `
.cg-switch { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--s2); border: 1px solid var(--line); }
.cg-switch button { height: 24px; padding: 0 12px; border: 0; border-radius: 6px; background: transparent; color: var(--text2); cursor: pointer; font: inherit; }
.cg-switch button.on { background: var(--s3); color: var(--text); box-shadow: inset 0 0 0 1px var(--line2); }
body.cg-color #editor { display: none !important; }
#cgrow { flex: 1 1 0; min-height: 120px; display: none; }
body.cg-color #cgrow { display: flex; }
#cgrow > #viewer { flex: 1 1 0; min-width: 0; }
.cg-side { width: 300px; flex: none; background: var(--s1); border-right: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; }
.cg-side.right { width: 268px; border-right: 0; border-left: 1px solid var(--line); }
.cg-sidehead { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 32px; padding: 0 12px; border-bottom: 1px solid var(--line); flex: none; }
.cg-scope { flex: 1 1 0; min-height: 80px; display: flex; flex-direction: column; border-bottom: 1px solid var(--line); }
.cg-scope:last-child { border-bottom: 0; }
.cg-scope .cg-chips { display: flex; gap: 2px; padding: 6px 8px 0; }
.cg-scope canvas { flex: 1 1 0; min-height: 0; width: 100%; display: block; }
.cg-chip { height: 20px; padding: 0 7px; border-radius: 999px; border: 1px solid transparent; background: transparent; color: var(--text3); cursor: pointer; font-size: 10.5px; }
.cg-chip:hover { color: var(--text2); }
.cg-chip.on { border-color: var(--line2); color: var(--text); background: var(--s2); }
.cg-layers { flex: 1 1 auto; overflow-y: auto; padding: 8px; min-height: 0; }
.cg-clip { padding: 10px 12px; border-bottom: 1px solid var(--line); }
.cg-clip .cg-clipname { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cg-clip .cg-sub { color: var(--text3); font-size: 11px; margin-top: 2px; }
.cg-field { display: grid; grid-template-columns: 56px 1fr; gap: 8px; align-items: center; margin-top: 8px; color: var(--text2); }
.cg-field select { height: 24px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); color: var(--text); padding: 0 6px; font: 11px var(--mono); min-width: 0; }
.cg-layer { display: grid; grid-template-columns: 18px 1fr auto auto; gap: 6px; align-items: center; min-height: 34px; padding: 4px 6px 4px 8px; border-radius: 6px; border: 1px solid transparent; cursor: pointer; margin-bottom: 4px; background: var(--s2); }
.cg-layer:hover { border-color: var(--line2); }
.cg-layer.sel { border-color: var(--accent); background: var(--accent-soft); }
.cg-layer.off .cg-lname, .cg-layer.off .cg-ltype { opacity: .45; }
.cg-layer input[type=checkbox] { accent-color: var(--accent); margin: 0; }
.cg-lname { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cg-ltype { font: 9px var(--mono); color: var(--text3); border: 1px solid var(--line2); border-radius: 3px; padding: 0 3px; margin-left: 6px; }
.cg-lop { font: 11px var(--mono); color: var(--text2); cursor: ew-resize; padding: 2px 4px; border-radius: 4px; min-width: 34px; text-align: right; }
.cg-lop:hover { background: var(--s3); }
.cg-lbtns { display: flex; gap: 0; }
.cg-lbtns button { width: 20px; height: 22px; border: 0; background: transparent; color: var(--text3); cursor: pointer; border-radius: 4px; font-size: 11px; padding: 0; }
.cg-lbtns button:hover:not(:disabled) { background: var(--s3); color: var(--text); }
.cg-lbtns button:disabled { opacity: .3; cursor: default; }
.cg-add { display: flex; gap: 6px; margin-top: 8px; }
.cg-note { color: var(--text3); font-size: 11px; line-height: 1.5; padding: 4px 4px 8px; }
#cgpanel { display: none; flex-direction: column; height: 40vh; min-height: 230px; background: var(--s1); border-top: 1px solid var(--line); }
body.cg-color #cgpanel { display: flex; }
.cg-bar { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; border-bottom: 1px solid var(--line); flex: none; }
.cg-bar .grow { flex: 1; }
.cg-tab { height: 26px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--text3); cursor: pointer; padding: 0 8px; font: inherit; }
.cg-tab.on { color: var(--text); border-bottom-color: var(--accent); }
.cg-seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 7px; background: var(--bg); border: 1px solid var(--line); }
.cg-seg button { height: 22px; padding: 0 9px; border: 0; border-radius: 5px; background: transparent; color: var(--text2); cursor: pointer; font-size: 11px; }
.cg-seg button.on { background: var(--s3); color: var(--text); }
.cg-tool { flex: 1 1 auto; overflow: auto; padding: 14px 16px; display: flex; gap: 20px; align-items: flex-start; min-height: 0; }
.cg-wheels { display: flex; gap: 14px; flex: none; }
.cg-wheel { width: 140px; display: flex; flex-direction: column; align-items: center; user-select: none; }
.cg-whead { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 0 2px 4px; }
.cg-wname { font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--text2); cursor: default; }
.cg-wcv { cursor: crosshair; touch-action: none; }
.cg-wnums { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8px; margin-top: 4px; font: 11px var(--mono); color: var(--text2); font-variant-numeric: tabular-nums; }
.cg-wnum { cursor: text; padding: 1px 3px; border-radius: 3px; white-space: pre; }
.cg-wnum:hover { background: var(--s3); color: var(--text); }
.cg-key { width: 20px; height: 18px; padding: 0; border: 0; background: transparent; color: var(--text3); cursor: pointer; font-size: 11px; border-radius: 4px; }
.cg-key:hover { background: var(--s3); }
.cg-key.on { color: var(--amber); }
.cg-scrubs { display: grid; grid-template-columns: repeat(2, 196px); gap: 6px 16px; align-content: start; }
.cg-scrub { position: relative; display: grid; grid-template-columns: 1fr auto 20px; align-items: center; gap: 6px; height: 28px; padding: 0 4px 0 10px; border-radius: 6px; background: var(--s2); border: 1px solid var(--line); cursor: ew-resize; user-select: none; touch-action: none; overflow: hidden; }
.cg-scrub:hover { border-color: var(--line2); }
.cg-scrub.changed .cg-slabel { color: var(--text); }
.cg-slabel { color: var(--text2); white-space: nowrap; }
.cg-sval { font: 11px var(--mono); color: var(--text); font-variant-numeric: tabular-nums; cursor: text; padding: 1px 3px; border-radius: 3px; }
.cg-sval:hover { background: var(--s3); }
.cg-sbar { position: absolute; bottom: 0; height: 2px; background: var(--accent); opacity: .7; pointer-events: none; }
.cg-tip { position: fixed; z-index: 30; display: none; pointer-events: none; padding: 3px 8px; border-radius: 6px; background: rgba(13,15,19,.94); border: 1px solid var(--line2); font: 11px var(--mono); color: var(--text); white-space: nowrap; }
.cg-type { position: fixed; z-index: 31; height: 22px; border-radius: 6px; border: 1px solid var(--accent); background: var(--bg); color: var(--text); font: 11px var(--mono); padding: 0 6px; }
.cg-params { display: grid; grid-template-columns: repeat(2, 220px); gap: 6px 16px; align-content: start; }
.cg-params select { height: 28px; border-radius: 6px; border: 1px solid var(--line); background: var(--s2); color: var(--text); padding: 0 8px; font: inherit; }
.cg-hit { position: absolute; inset: 0; z-index: 4; display: none; cursor: default; }
body.cg-color .cg-hit { display: block; }
.cg-hit.zoomed { cursor: grab; }
.cg-over { position: absolute; z-index: 3; pointer-events: none; display: none; }
.cg-splitlabel { position: absolute; z-index: 5; top: 10px; display: none; font: 600 10.5px var(--mono); letter-spacing: .06em; color: #fff; background: rgba(0,0,0,.55); padding: 2px 6px; border-radius: 4px; pointer-events: none; }
.cg-zoom { font: 11px var(--mono); color: var(--text3); min-width: 44px; text-align: right; }
.cg-add { flex-wrap: wrap; }
.cg-curves { display: flex; gap: 24px; flex: none; align-items: flex-start; }
.cg-cbox { display: flex; flex-direction: column; gap: 6px; }
.cg-cbox .cg-chips { display: flex; gap: 2px; flex-wrap: wrap; }
.cg-chip.flat { opacity: .55; }
.cg-ctitle { font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--text2); }
.cg-curve { display: flex; flex-direction: column; gap: 4px; user-select: none; }
.cg-ccv { border: 1px solid var(--line); border-radius: 6px; touch-action: none; display: block; }
.cg-hbar { border-radius: 3px; cursor: crosshair; touch-action: none; display: block; }
.cg-lut { display: flex; flex-direction: column; gap: 2px; min-width: 420px; }
.cg-lut .cg-field { grid-template-columns: 84px auto 1fr auto; margin-top: 6px; }
.cg-lut .cg-field select { max-width: 220px; }
.cg-lutsrc { font: 11px var(--mono); color: var(--text); }
.cg-ltype.key { color: var(--text2); margin-left: 4px; }
.cg-ltype.key.off { opacity: .45; }
.cg-qual { display: flex; gap: 28px; align-items: flex-start; flex: none; }
.cg-qbars { display: flex; flex-direction: column; gap: 6px; }
.cg-qhead { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.cg-qhead .btn.on { border-color: var(--accent); color: var(--text); box-shadow: inset 0 0 0 1px var(--accent); }
.cg-qon { display: inline-flex; align-items: center; gap: 6px; color: var(--text); font-weight: 600; margin-right: 6px; }
.cg-qon input { accent-color: var(--accent); margin: 0; }
.cg-qrow { display: grid; grid-template-columns: 84px 360px minmax(170px, auto) 22px; gap: 10px; align-items: center; }
.cg-qrow .cg-chip { justify-self: start; }
.cg-qbar { border-radius: 4px; cursor: ew-resize; touch-action: none; display: block; }
.cg-qnum { font: 11px var(--mono); color: var(--text2); white-space: nowrap; min-width: 170px; font-variant-numeric: tabular-nums; }
.cg-qfin { display: flex; flex-direction: column; gap: 8px; padding-top: 2px; }
.cg-qfin .cg-scrubs { grid-template-columns: repeat(2, 176px); }
.cg-wins { display: flex; flex-direction: column; gap: 8px; min-width: 560px; flex: none; }
.cg-wins .cg-add { margin-top: 0; }
.cg-wlist { display: flex; flex-direction: column; gap: 4px; }
.cg-wrow { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 3px 6px 3px 8px; border-radius: 6px; border: 1px solid transparent; background: var(--s2); cursor: pointer; }
.cg-wrow:hover { border-color: var(--line2); }
.cg-wrow.sel { border-color: var(--accent); background: var(--accent-soft); }
.cg-wrow input[type=checkbox] { accent-color: var(--accent); margin: 0; }
.cg-wrow .cg-lname { width: 92px; }
.cg-wrow .cg-scrub { width: 196px; }
.cg-wdel { width: 22px; height: 22px; border: 0; border-radius: 4px; background: transparent; color: var(--text3); cursor: pointer; font-size: 11px; margin-left: auto; }
.cg-wdel:hover { background: var(--s3); color: var(--text); }
.cg-hov { position: absolute; inset: 0; z-index: 6; pointer-events: none; display: none; }
.cg-stackbtns { margin-top: 6px; }
.cg-strip { display: flex; gap: 4px; padding: 6px 12px; overflow-x: auto; border-bottom: 1px solid var(--line); flex: none; scrollbar-width: thin; }
.cg-strip:empty { display: none; }
.cg-stripclip { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 24px; max-width: 160px; padding: 0 8px 0 6px; border-radius: 6px; border: 1px solid var(--line); background: var(--s2); color: var(--text2); cursor: pointer; font-size: 11px; flex: none; }
.cg-stripclip:hover { border-color: var(--line2); color: var(--text); }
.cg-stripclip.sel { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }
.cg-stripclip.at::after { content: ''; position: absolute; left: 6px; right: 6px; bottom: -1px; height: 2px; border-radius: 1px; background: var(--text2); }
.cg-stripnum { font: 10px var(--mono); color: var(--text3); }
.cg-stripname { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cg-stripmark { width: 6px; height: 6px; border-radius: 50%; border: 1px solid var(--line2); flex: none; }
.cg-stripclip.graded .cg-stripmark { background: var(--accent); border-color: var(--accent); }
.cg-presets { max-height: 420px; overflow-y: auto; min-width: 240px; }
.cg-menuhead { font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; color: var(--text3); padding: 8px 10px 4px; }
.cg-presetsave { display: flex; gap: 6px; padding: 4px 8px 8px; }
.cg-presetname { flex: 1; min-width: 0; height: 24px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); color: var(--text); padding: 0 6px; font: 11px var(--mono); }
`;
