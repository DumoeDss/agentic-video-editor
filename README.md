<p align="center">
  <img src="docs/images/ave-logo.svg" alt="Agentic Video Editor (ave)" width="136">
</p>

<h1 align="center">Agentic Video Editor (ave)</h1>

<h3 align="center">One JSON file is the entire timeline — a deterministic video engine built for AI agents and human editors</h3>

<p align="center">
  <img src="https://img.shields.io/badge/License-MIT-22A06B?style=flat-square" alt="MIT License">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522.18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.18">
  <img src="https://img.shields.io/badge/WebGL2-47%20Transitions%20%C2%B7%2049%20FX-6E56CF?style=flat-square" alt="47 Transitions · 49 WebGL2 Effects">
  <img src="https://img.shields.io/badge/Kinetic%20Lyrics-1%2C715%20Parts%20%C2%B7%2027%20Styles-D97706?style=flat-square" alt="1,715 Kinetic Typography Parts · 27 Styles">
  <img src="https://img.shields.io/badge/Export-WebCodecs%20MP4%20%2B%20FFmpeg-2D7FF9?style=flat-square" alt="WebCodecs MP4 + FFmpeg">
  <img src="https://img.shields.io/badge/Agent%20CLI-29%20--json%20Commands-111827?style=flat-square" alt="29 --json CLI Commands">
</p>

<p align="center">
  <b>English</b> · <a href="docs/i18n/zh/README.md">简体中文</a> · <a href="docs/i18n/ja/README.md">日本語</a> · <a href="docs/i18n/ko/README.md">한국어</a>
</p>

**Agentic Video Editor (`ave`)** is an open-source video editing engine where a **single `project.json` file** is the sole source of truth. Rendering is a strict pure function `render(project.json, frame) → pixels`: AI agents write the project file, validate every error in one run, inspect auto-sampled cut/transition sheets, run numeric layout/QC/audio/spectrogram diagnostics, and render — while humans can open the exact same file in the built-in browser NLE (timeline, mixer, effects library, ACEScct color page, ink review overlay) and export **zero-FFmpeg GPU MP4 via WebCodecs** at any time. Pure MIT, 3 core runtime dependencies, local-first.

<p align="center">
  <a href="#showcase"><b>Showcase</b></a> ·
  <a href="#features"><b>Features</b></a> ·
  <a href="#architecture"><b>Architecture</b></a> ·
  <a href="#quickstart"><b>Quick Start</b></a> ·
  <a href="#commands"><b>Commands</b></a> ·
  <a href="#limits"><b>Limits</b></a> ·
  <a href="#docs"><b>Docs</b></a>
</p>

<a id="showcase"></a>

<p align="center">
  <img src="docs/images/hero-reel-en.webp" alt="1080p demo reel rendered directly by ave: glowing black-gold 3D timeline, multi-panel review wall, one-line JSON edit live change, and fast MP4 export" width="100%">
</p>
<p align="center"><sub>▲ Rendered directly by <b>ave itself from pure JSON + Three.js module shots + original WebGL2 grading and transitions</b>.</sub></p>

<p align="center">
  <a href="docs/lyric-motion.md"><img src="docs/images/demo-lyric-en.webp" alt="Bundled JIZURA kinetic lyric motion engine: 1,715 typography parts and 27 styles rendered deterministically in an offline sandbox" width="32%"></a>
  <a href="docs/cli.md#preview--the-editor-in-the-browser"><img src="docs/images/demo-editor-en.webp" alt="Built-in browser NLE and ACEScct color page: multi-track timeline, before/after grading split, and live video scopes" width="32%"></a>
  <a href="docs/fx-library.md"><img src="docs/images/demo-fx.webp" alt="47 transitions, 49 original WebGL2 GPU effects, cinematic color grading, and Three.js 3D module shots" width="32%"></a>
</p>

<p align="center">
  <sub><b>Left</b>: Kinetic Lyric PV &nbsp;·&nbsp; <b>Center</b>: Browser NLE &amp; ACEScct Grading &nbsp;·&nbsp; <b>Right</b>: WebGL2 FX &amp; 3D</sub>
</p>

<p align="center">🤖 Agent workflow &amp; 28 copy-paste recipes: <a href="docs/agent-guide.md"><b>Agent Guide</b></a> · 📖 Editor manual (中文): <a href="docs/i18n/zh/manual/README.md"><b>中文使用手册</b></a></p>

---

<a id="features"></a>

### What makes `ave` different

- 📄 **One `project.json` is the entire timeline.** Tracks, nested scene groups (`sequence`), styles and constants, 36-easing keyframes, beat grids & real beat maps (`"8b"`, `"@drop"`, `"~b"`), beat pulses, masks, 3D tilt, nested `comp` projects, `particles`, `timeRemap`, and `drawRate` live as plain git-diffable JSON shared live between AI agents and humans.
- 👁️ **Visual & numeric QA so AI never edits blind.**
  - `ave validate --brief` catches every structural, timing, font, and brief-compliance issue in one run with registered reason `code` and provenance `owner` (`direct` / `style` / `constant` / `repeat` / `group`).
  - `ave frame --sheet auto` packs the cover frame, every cut, every transition midpoint, and the end frame onto one labeled contact sheet.
  - `ave layout` detects overlaps, off-canvas clips, visual readability contrast against the real rendered background, plus reading-time (`tooBrief`), minimum glyph size (`tooSmall`), and caption wrap consistency (`wrapOutlier`).
  - `ave qc` runs adaptive per-shot leave-one-out MAD checks for picture defects (`black_frame`, `repeated_frame`, `flash`, `flicker`, `soft_frame`) and audio defects (`sound_gap`, `sound_clipping`, `sound_true_peak`, `sound_jump`), with a zero-dependency 5-panel anomaly contact sheet (`--sheet`).
  - `ave audio --spectrogram` measures ITU-R BS.1770-4 LUFS / LRA / true peak and renders a 20 Hz–20 kHz STFT spectrogram + stereo pan strip; `ave check` enforces cross-browser determinism & WCAG/BT.1702 flash safety; 5-metric cross-GPU visual diff (`largest_block`, `mean_block`, `mean_pixel`, `far_pixels`, `flicker`) guards shader regressions; `ave licenses` audits fonts, JIZURA, HyperFrames, plugin models, and media into `LICENCES.json` / `LICENCES.md`.
- ✍️ **Bundled MIT JIZURA kinetic lyric engine (1,715 parts · 27 styles).** Offline-sandboxed for frame-accurate random-access determinism (`ave lyric show / pin / try / check / fonts`), plus a zero-Node standalone browser bundle `dist/lyric-engine.browser.mjs` any web editor can `import` directly.
- 🎨 **DaVinci-grade ACEScct color grading & scopes.** Clean-room color science with primary wheels, RGB & hue curves, `.cube` LUT import/bake (`ave lut`), qualifiers & windows, camera log input spaces (Sony S-Log3 / ARRI LogC / Apple Log → ACEScct), and live waveform/parade/vectorscope/histogram (`ave scope`, `ave color`).
- ✨ **47 transitions + 49 WebGL2 GPU effects.** 100% original GLSL shaders (zero third-party shader license risk), adjustment layers, motion blur, motion trail, `lineBoil`, OKLab `gradientMap`, `shatter`, and drop-in custom `.glsl` shaders.
- 🧩 **HTML / HyperFrames / Three.js 3D modules.** Frame-seeked HTML/CSS/SVG clips (CSS Animations, Web Animations, `ave.onSeek()`, HyperFrames registry via `ave import`), 20 built-in title components, and custom ES Module clips (2D Canvas or Three.js WebGL).
- 🚀 **Dual export: browser WebCodecs zero-FFmpeg MP4 + chunk-cached `ave render`.** Click export in the browser NLE to encode hardware MP4 via native `VideoEncoder` + `AudioEncoder` (including kinetic lyrics, WebGL FX, grading & mix); run `ave render --chunk-cache` on CLI for H.264 + AAC `-14 LUFS`, warm render daemon browsers, and cut-aligned fMP4 incremental chunk caching.
- 🎯 **Single-project `variants` matrix & timeline `moments` contracts.** Produce 16:9, 9:16, or localized deliverables from one file (`--variant`, `--all-variants`, `--set k=v`); declare `hard`/`soft` moments, `hold` cut-protection windows, and `notBefore` ordering enforced automatically by `ave validate` and `ave beats --conform`.
- 🖥️ **Browser NLE, `--tool-host` embedding & `<film>.notes.json` ink review sidecar.** `ave preview` opens a full bilingual (EN / 简体中文) editor with hot reload and `--tool-host` token handshake for desktop workspaces; `ave note` and the editor's Review overlay store timestamped comments, vector ink drawings, and before/after frames in a sibling `<film>.notes.json` without touching `project.json`.
- 🔌 **Runtime External Plugin System (`ave plugin`) — core stays at 3 deps.** Extend `ave` outside its lean MIT core (`zod`, `playwright-core`, `esbuild`) with manifest-validated plugins and opt-in SHA-256 verified model downloads. Ships with the MIT reference [`plugins/speech-interview/`](plugins/speech-interview/README.md) plugin (SRT/VTT/JSON import, pause/filler/retake analysis, ripple cuts, captions, J/L-cuts).
- 🎬 **Built-in PV-Style Lyric MV Skill.** Includes [`skills/pv-style-mv/SKILL.md`](skills/pv-style-mv/SKILL.md) covering beat maps, storyboards, procedural/3D visuals, and full kinetic lyric MV production.
- 🔓 **Pure MIT open source.** Proprietary GSAP has been completely removed; all shaders, color science, and title components are original; third-party notices live in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

<a id="architecture"></a>

## Architecture & Agentic Loop

Traditional NLEs trap edit state in binary files and GUI memory, while raw FFmpeg filtergraphs cannot be refined visually. `ave` connects both worlds through a **single JSON truth + deterministic render core + dual entry**:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/pipeline-en-dark.svg">
  <img src="docs/images/pipeline-en-light.svg" alt="ave architecture: AI Agents CLI and Browser NLE with Ink Review Sidecar read and write project.json (Variants, Hard/Soft Moments, Plugins), driving WebGL2 47+49 & ACEScct, JIZURA 1,715 parts, and Adaptive QC + Spectrogram + Brief into WebCodecs MP4, Chunk-Cached ave render, and Standalone Browser ESM" width="100%">
</picture>

<p align="center"><sub>AI agents run 29 <code>--json</code> CLI commands to author, validate, inspect, QC, and render; humans open the same <code>project.json</code> in the browser NLE to refine visually, sketch review ink notes, or export directly via WebCodecs.</sub></p>

One command — `ave frame project.json --sheet auto -o sheet.png` — lays out the cover, every cut, every transition midpoint, and the closing frame with frame numbers and labels so multimodal models and humans **see before editing**:

<p align="center">
  <img src="docs/images/agent-sheet-en.webp" alt="Cinematic 15-frame contact sheet generated by ave frame --sheet auto showing cover frame, 3D shot starts, caption cuts, and end frame" width="98%">
</p>

---

<a id="quickstart"></a>

## 30-Second Quick Start

Requires **Node.js ≥ 22.18** (native TypeScript execution, zero build step) and an installed **Chrome or Edge** (used headless for rendering/review). For CLI `ave render` MP4 encoding or media probing, ensure **ffmpeg + ffprobe** are on your `PATH`.

```sh
git clone https://github.com/DumoeDss/agentic-video-editor.git
cd agentic-video-editor
npm install          # only 3 runtime deps: zod, playwright-core, esbuild
npm link             # registers `ave` globally (or run `node ave.mjs ...`)
ave doctor           # checks Node, ffmpeg, Chrome/Edge GPU, disk space & JIZURA engine
```

### 1. Browser NLE (for humans, with zero-FFmpeg WebCodecs MP4 export)

```sh
# Create a commented starter project (promo | interview | vertical | data | lyric-mv | still-mv)
ave init my/film.json --template lyric-mv

# Launch the browser editor (every edit writes back to film.json; click Export MP4 for WebCodecs)
ave preview my/film.json --open

# Or render H.264 + AAC (-14 LUFS) via CLI with cut-aligned incremental chunk caching
ave render my/film.json -o out/film.mp4 --chunk-cache
```

### 2. AI Agent CLI (Claude Code / Codex / Cursor / Elftia)

Every command supports `--json` and stable exit codes (`0` ok · `1` invalid project/media · `2` usage error · `3` runtime failure):

```sh
ave guide                                                   # agent loop & decision rules
ave guide --list                                            # topics & 28 copy-paste recipes
ave validate film.json --brief brief.md --json              # all errors + brief check + provenance owner
ave frame film.json --sheet auto -o check.png               # cover, cuts, transition midpoints & end frame
ave layout film.json --every 1 --json                       # overlaps, contrast, reading time & wrap checks
ave qc film.json --sheet qc.png --json                      # adaptive MAD video/audio defect QC + 5-panel sheet
ave audio film.json --spectrogram spec.png --json           # LUFS / LRA / true peak + STFT spectrogram
ave licenses film.json --out LICENCES.json --md LICENCES.md # full font, engine, plugin & media license ledger
ave render film.json --all-variants --chunk-cache           # render all project variants incrementally
```

- Embed directly into desktop workspaces via `ave preview film.json --tool-host` (token-authenticated side panel).
- Use [`skills/pv-style-mv/SKILL.md`](skills/pv-style-mv/SKILL.md) for end-to-end PV-style kinetic lyric music videos.

### 3. External Runtime Plugins (`ave plugin`)

```sh
ave plugin list
ave plugin info speech-interview
ave plugin run speech-interview import-transcript interview.srt --dry-run --json
ave plugin run speech-interview analyze transcript.json --lang auto --min-gap 0.6 --dry-run --json
ave plugin run speech-interview cut-pauses transcript.json --project film.json --track main --write
ave plugin run speech-interview captions transcript.json --project film.json --write
```

### 4. Standalone Browser JIZURA ESM (zero Node.js dependencies)

Already have a browser or WebCodecs timeline? Build and import the sandboxed kinetic lyric renderer standalone:

```sh
npm run build:lyric-engine   # outputs dist/lyric-engine.browser.mjs (with MIT license header)
```

```js
import { createLyricRenderer, listLyricStyles } from 'agentic-video-editor/lyric-engine';

const renderer = createLyricRenderer({
  lyrics: '[00:01.00]Write the timeline in JSON\n[00:04.20]See every frame clearly!',
  project: { style: 'kinetic', seed: 42 },
  transparent: true,
  width: 1920,
  height: 1080,
});

// Deterministic pixel-accurate rendering across random seeks & WebCodecs export
renderer.renderFrame(ctx2d, 2.5);
```

---

<a id="commands"></a>

## Command Reference (All 29 CLI Commands)

| Category | Commands | What they do |
| --- | --- | --- |
| **Setup & Guide** | `ave doctor` · `ave guide` | Machine readiness check (Node, ffmpeg, Chrome/Edge GPU, JIZURA, fonts); agent loop & 28 recipes |
| **Project & Inspect** | `ave init` · `ave validate` · `ave info` · `ave probe` · `ave list` | Scaffold from 6 templates; one-shot schema/brief/variant/moment validation; timeline summary; media probe; list registered FX/parts/templates |
| **Visual & QC** | `ave frame` · `ave layout` · `ave qc` · `ave scope` · `ave check` | Stills & `--sheet auto`; layout/contrast/reading-time checks; adaptive MAD video & audio defect QC + 5-panel sheet; video scopes; determinism & flash safety |
| **Audio & Beats** | `ave audio` · `ave beats` | BS.1770 LUFS/LRA/true peak, waveform & `--spectrogram`; BPM/downbeats/sections/stops (`--map`) & contract-safe `--conform` |
| **Lyrics & Matte** | `ave lrc` · `ave lyric` · `ave matte` | Check/clean LRC & emit markers/clips; inspect/pin/unpin/try/check/fonts for 1,715 JIZURA parts; chroma/flat-bg alpha matte |
| **Color & Assets** | `ave color` · `ave lut` · `ave import` · `ave fonts` | Sample/copy grades, presets & windows; inspect/bake `.cube` LUTs; import HyperFrames components; audit & install open fonts |
| **Review & Governance** | `ave note` · `ave licenses` · `ave plugin` | Sibling `<film>.notes.json` ink review sidecar; project attribution ledger (`LICENCES.json`/`md`); external plugins & verified model downloads |
| **Editor & Export** | `ave preview [--tool-host]` · `ave render` | Browser NLE (WebCodecs zero-FFmpeg MP4 + Review overlay + host embed); CLI H.264/AAC export with `--chunk-cache` & `--all-variants` |
| **Runtime & Cache** | `ave daemon` · `ave cache` · `ave gpu` | Inspect/stop warm render daemon; manage vframes/chunks/bundle LRU cache; inspect headless WebGL GPU vs SwiftShader |

Full flags, examples, and `--json` schemas: [docs/cli.md](docs/cli.md).

---

<a id="limits"></a>

## Honest Limitations

We put boundaries upfront so you know what to expect:

- **Per-machine bit determinism**: Identical fonts, OS, and Chrome build produce bit-identical pixels. Across different GPUs, WebGL shaders can vary in the lowest bits (use `AVE_GPU=software` for strict cross-machine bit equality, or the built-in 5-metric visual diff tolerance).
- **WebCodecs export scope**: Browser-side MP4 export supports video, images, text, WebGL2 effects/transitions, ACEScct grading, audio mix, and kinetic `lyricMotion`. Projects using isolated cross-origin `html` iframe clips should render via `ave render`.
- **3D layers vs. full 3D**: Native timeline 3D is 2.5D layer tilt (`rotateX`/`rotateY`); full 3D scenes use `module` clips (Three.js / WebGL, as in the hero reel).
- **Typography**: Custom Latin + CJK layout with kinsoku line breaking and rich runs; no RTL scripts or plain vertical text clips (use `lyricMotion` for vertical Japanese kinetic typography).
- **Audio & tracking**: Built-in audio DSP covers volume envelopes, fades, pan, EQ, compressor, ducking, and BS.1770 mastering/limiting (no VST plugins); color windows are keyframed rather than auto-tracked.
- **Verified platform**: Primary automated acceptance suite runs on Windows 11 (macOS / Linux community PRs and verification reports welcome).

---

<a id="docs"></a>

## Documentation Index

| Document | Contents |
| --- | --- |
| [Agent Guide](docs/agent-guide.md) | Complete AI editing loop, building blocks, 28 recipes, and delivery checklist |
| [Project Schema](docs/schema.md) | Full `project.json` spec: tracks, groups, variants, moments, beats, pulses, and audio |
| [CLI Reference](docs/cli.md) | All 29 commands, flags, exit codes, environment variables, and `--json` outputs |
| [Kinetic Lyric Motion](docs/lyric-motion.md) | `lyricMotion` clips, 1,715 parts, 27 styles, pinning, and `ave lyric try/check` |
| [FX Library](docs/fx-library.md) · [Shaders](docs/shaders.md) | 47 transitions, 49 effects, and writing custom `.glsl` shaders |
| [Color Grading](docs/color.md) | ACEScct pipeline, primary wheels, curves, `.cube` LUTs, qualifiers, windows & scopes |
| [HTML Clips](docs/html-clips.md) · [HyperFrames](docs/hyperframes.md) · [Modules](docs/modules.md) | HTML/CSS/SVG clips, HyperFrames registry imports, and Three.js / Canvas ES modules |
| [Templates](docs/templates.md) · [Titles](docs/titles.md) · [Fonts](docs/fonts.md) | 6 starter templates, 20 built-in title components, and open font store rules |
| [Extending & Plugins](docs/extending.md) · [speech-interview](plugins/speech-interview/README.md) | Single-file core registries + external runtime plugins (`ave plugin`) |
| [PV-Style MV Skill](skills/pv-style-mv/SKILL.md) · [PV MV Parity](docs/pv-mv-parity.md) | End-to-end PV-style kinetic lyric MV workflow and feature parity map |
| [i18n](docs/i18n.md) · [Changelog](CHANGELOG.md) | Editor localization glossary and release history |
| **Localized Docs** | [简体中文 README](docs/i18n/zh/README.md) · [中文使用手册](docs/i18n/zh/manual/README.md) · [日本語ドキュメント](docs/i18n/ja/docs/README.md) · [한국어 문서](docs/i18n/ko/docs/README.md) |

---

<a id="license"></a>

## License & Attribution

Released under the [MIT License](LICENSE). Complete third-party notices are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- **Kinetic Lyric Engine — [JIZURA](https://github.com/852wa/JIZURA)** (MIT License, Copyright © 2026 hakoniwa): Pure rendering engine sources (`v0.13.0`, excluding its editor UI) are bundled unmodified under `vendor/jizura/` with full copyright and license notices preserved. The offline deterministic sandbox, browser ESM wrapper, and agent tooling are maintained independently by `agentic-video-editor` and are not endorsed by JIZURA's author.
- **All GPU shaders, ACEScct/OKLab color science, and title components** are original to this project; proprietary GSAP has been removed.

---

## Star History

<a href="https://www.star-history.com/#DumoeDss/agentic-video-editor&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" />
 </picture>
</a>
