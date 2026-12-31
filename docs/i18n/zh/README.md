<p align="center">
  <img src="../../images/ave-logo.svg" alt="Agentic Video Editor (ave)" width="136">
</p>

<h1 align="center">Agentic Video Editor (ave)</h1>

<h3 align="center">一份 JSON，就是整条时间线 —— 为 AI Agent 与人类剪辑师而生的确定性视频引擎</h3>

<p align="center">
  <img src="https://img.shields.io/badge/License-MIT-22A06B?style=flat-square" alt="MIT License">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522.18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.18">
  <img src="https://img.shields.io/badge/WebGL2-47%20%E8%BD%AC%E5%9C%BA%20%C2%B7%2049%20%E7%89%B9%E6%95%88-6E56CF?style=flat-square" alt="47 Transitions · 49 WebGL Effects">
  <img src="https://img.shields.io/badge/%E6%96%87%E5%AD%97%20PV-1%2C715%20%E9%83%A8%E4%BB%B6%20%C2%B7%2027%20%E9%A3%8E%E6%A0%BC-D97706?style=flat-square" alt="1715 Kinetic Typography Parts · 27 Styles">
  <img src="https://img.shields.io/badge/Export-WebCodecs%20MP4%20%2B%20FFmpeg-2D7FF9?style=flat-square" alt="WebCodecs + FFmpeg">
  <img src="https://img.shields.io/badge/Agent%20CLI-29%20%E6%9D%A1%20--json%20%E5%91%BD%E4%BB%A4-111827?style=flat-square" alt="29 JSON CLI Commands">
</p>

<p align="center">
  <a href="../../../README.md">English</a> · <b>简体中文</b> · <a href="../ja/README.md">日本語</a> · <a href="../ko/README.md">한국어</a>
</p>

**Agentic Video Editor（`ave`）** 是一款以 **单文件 `project.json`** 为唯一真值的开源视频剪辑引擎。渲染被严格定义为纯函数 `render(project.json, frame) → pixels`：AI Agent 写下工程文件后，可以通过命令行**一次校验所有错误与需求 Brief、自动抽取切点与转场审片图、数值化检测文字碰撞/可读性/音画缺陷（MAD QC + 频谱图）与许可证台账**；人类随时可以在内置浏览器剪辑台（时间线、混音器、特效库、ACEScct 调色页、批注画板）里打开同一份文件直接拖拽微调，并用 **WebCodecs 零 FFmpeg 硬件直出 MP4**。纯 MIT 开源、核心仅 3 个依赖、本地优先。

<p align="center">
  <a href="#showcase"><b>演示效果</b></a> ·
  <a href="#features"><b>核心能力</b></a> ·
  <a href="#architecture"><b>工作原理</b></a> ·
  <a href="#install"><b>安装与上手</b></a> ·
  <a href="#agent"><b>AI Agent 与插件</b></a> ·
  <a href="#commands"><b>命令速查</b></a> ·
  <a href="#docs"><b>文档</b></a>
</p>

<a id="showcase"></a>

<p align="center">
  <img src="../../images/hero-reel.webp" alt="由 ave 自身渲染的 1080p 演示成片：发光黑金 3D 时间线、多屏审片墙、JSON 改一行画面即变与 16.6 秒出片" width="100%">
</p>
<p align="center"><sub>▲ 上方演示短片由 <b>ave 本身通过纯 JSON 工程 + Three.js 模块镜头 + 自研 WebGL2 调色与转场</b> 直接渲染输出。</sub></p>

<p align="center">
  <a href="../../lyric-motion.md"><img src="../../images/demo-lyric.webp" alt="内置文字 PV 动效引擎：1,715 个动态排版部件与 27 套风格，离线沙箱逐帧确定性渲染" width="32%"></a>
  <a href="manual/editor.md"><img src="../../images/demo-editor.webp" alt="浏览器可视化剪辑台与 ACEScct 调色页：多轨时间线、色轮调色前后对比分屏与实时示波器" width="32%"></a>
  <a href="../../fx-library.md"><img src="../../images/demo-fx.webp" alt="47 种转场、49 种自研 WebGL2 GPU 特效、电影感调色与 Three.js 3D 镜头" width="32%"></a>
</p>

<p align="center">
  <sub><b>左</b>：文字 PV 动效 &nbsp;·&nbsp; <b>中</b>：剪辑台与 ACEScct 调色 &nbsp;·&nbsp; <b>右</b>：WebGL2 特效与 3D</sub>
</p>

<p align="center">📖 面向剪辑师的图文教程见：<a href="manual/README.md"><b>ave 中文使用手册</b></a> · 面向 AI 的完整配方见：<a href="../../agent-guide.md"><b>Agent 开发指南</b></a></p>

---

<a id="features"></a>

### ave 的主要功能

- 📄 **一份 JSON，就是整条时间线。** 轨道、嵌套场景组（`sequence`）、样式与常量、36 种缓动关键帧、节拍网格与真实拍子图（`"8b"` / `"@drop"` / `"~b"`）、节拍脉冲、遮罩、3D 倾角、嵌套工程（`comp`）、闭式粒子（`particles`）、`timeRemap` 与 `drawRate` 全部明文存在一个 `project.json` 中——Git 可 diff、Agent 可精准修改、人与 AI 实时共享同一份文件。
- 👁️ **让 AI 真正“看得见、量得出、查得清”。**
  - `ave validate --brief` 一次性报全结构、时间轴、字体、需求 Brief 合规性与问题归属来源（`owner`：`direct` / `style` / `constant` / `repeat` / `group`）。
  - `ave frame --sheet auto` 自动将封面首帧、每个切点、转场中点与尾帧拼成一张带标签的审片图。
  - `ave layout` 数值化检测文字越界、重叠、背景可读性对比度，以及阅读时长不足（`tooBrief`）、字号过小（`tooSmall`）与字幕换行异常（`wrapOutlier`）。
  - `ave qc` 基于自适应留一法 MAD 统计逐镜头捕捉画面缺陷（黑帧、异常定格、闪帧、频闪、糊帧）与音频缺陷（空音轨、静音、削波、真峰值超标、跳变），并零依赖生成 5 格异常审片拼图（`--sheet`）。
  - `ave audio --spectrogram` 输出 ITU-R BS.1770-4 LUFS / LRA / 真峰值与 20 Hz–20 kHz 对数 STFT 频谱图；`ave check` 校验跨浏览器确定性与光敏闪烁安全；5 指标跨 GPU 视觉容差 Diff（`largest_block`、`mean_block`、`mean_pixel`、`far_pixels`、`flicker`）守护着色器回归；`ave licenses` 汇总字体、JIZURA、HyperFrames、插件模型与素材许可台账（`LICENCES.json` / `LICENCES.md`）。
- ✍️ **开箱即用的 MIT JIZURA 文字 PV 动效引擎。** 内置 1,715 个动态排版部件与 27 套风格，经离线沙箱封装彻底消除跨帧残影与全局污染（支持 `ave lyric show / pin / try / check / fonts`）；还提供零 Node 依赖的独立纯浏览器产物 `dist/lyric-engine.browser.mjs`，可被其他 Web 编辑器直接 `import`。
- 🎨 **达芬奇级 ACEScct 调色与实时示波器。** 自研色彩科学管线（无第三方 LUT/代码复制）：支持一级四色轮、RGB/色相曲线、`.cube` LUT 导入导出（`ave lut`）、限定器（Qualifier）与窗口遮罩、Sony S-Log3 / ARRI LogC / Apple Log 等摄影机 Log 转 ACEScct，并带波形图、分量图与肤色矢量示波器（`ave scope` / `ave color`）。
- ✨ **47 种转场 + 49 种 WebGL2 GPU 特效。** 全部 GLSL 着色器由本项目从零编写（零第三方版权风险），支持调整图层、运动模糊、残影拖尾、`lineBoil`、OKLab `gradientMap`、`shatter` 碎裂转场，以及挂载自定义 `.glsl` 着色器。
- 🧩 **HTML / HyperFrames / Three.js 3D 模块直出。** 任意 HTML/CSS/SVG 页面（支持 CSS Animations、Web Animations、`ave.onSeek()` 与 HyperFrames 公共库 `ave import`）、20 个内置标题组件或自定义 ES Module（2D Canvas / Three.js 3D 场景）均可按帧号精确驱动。
- 🚀 **双引擎导出：浏览器 WebCodecs 零 FFmpeg 直出 + 分块缓存 `ave render`。** 在浏览器剪辑台点「导出 MP4」即可通过原生 `VideoEncoder` + `AudioEncoder` GPU 硬编直出（含文字 PV、WebGL 特效、调色与混音）；CLI `ave render --chunk-cache` 支持切点对齐 fMP4 增量分块缓存（全命中时无需启动浏览器）、`-14 LUFS` 广播级响度规范与热渲染守护进程。
- 🎯 **单工程 `variants` 多版本矩阵与 `moments` 时间轴契约。** 一份工程通过 `--variant` / `--all-variants` / `--set k=v` 批量产出横屏/竖屏/多语版本；支持声明 `hard`/`soft` 关键时刻、`hold` 防切保护窗与 `notBefore` 顺序约束，并由 `ave validate` 与 `ave beats --conform` 自动校验执行。
- 🖥️ **可视化浏览器剪辑台、`--tool-host` 宿主嵌入 & `<film>.notes.json` 批注画板。** `ave preview` 即开即用（中英双语、拖拽素材库、画布手柄变换、撤销重做、磁盘热刷新，支持 `--tool-host` 令牌握手嵌入桌面工作区）；`ave note` 与剪辑台审片覆层把时间戳意见、矢量涂鸦笔迹与前后对比帧存入独立副文件 `<film>.notes.json`，不污染 `project.json`。
- 🔌 **运行时外部插件体系（`ave plugin`）——核心保持仅 3 个依赖。** 在保持 MIT 核心轻量的前提下扩展转录分析与领域工作流，支持 Manifest 校验与按需 SHA-256 校验模型下载；自带纯 MIT 参考插件 [`plugins/speech-interview/`](../../../plugins/speech-interview/README.md)（SRT/VTT/JSON 导入、静音/口头禅/重录分析、波纹剪辑、字幕生成、J/L-cut）。
- 🎬 **内置 PV 风格歌词 MV 技能。** 仓库附带 [skills/pv-style-mv/SKILL.md](../../../skills/pv-style-mv/SKILL.md)，涵盖拍点地图、分镜脚本、程序化/3D 场景与文字 PV 歌词动效的完整自动化流程。
- 🔓 **纯粹 MIT 开源，零商业许可地雷。** 已彻底移除非开源 `gsap` 依赖，所有着色器、色彩科学、标题组件均为原创，所有第三方开源声明均在 [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md) 清晰列出。

---

<a id="architecture"></a>

## 工作原理与 Agent 闭环

传统视频剪辑软件把状态锁在二进制工程和复杂 GUI 内存里，AI 只能盲目操作；而纯脚本拼接（如裸写 FFmpeg 滤镜）人类又无法可视化微调。`ave` 用**“单文件 JSON 真值 + 确定性渲染核 + 双入口编辑”**打通了这两端：

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/pipeline-dark.svg">
  <img src="../../images/pipeline-light.svg" alt="ave 架构图：AI Agent 与浏览器剪辑台/批注画板共同读写 project.json（Variants、硬软时刻契约、外部插件），驱动 WebGL2 特效、JIZURA 文字 PV 引擎与自适应 QC/频谱图/Brief 校验，输出到 WebCodecs MP4、分块缓存 ave render 或独立浏览器 ESM 子包" width="100%">
</picture>

<p align="center"><sub>AI Agent 通过 29 条 <code>--json</code> 命令完成「编写 → 校验 → 抽帧看片 → MAD QC 与声画分析 → 增量渲染」闭环；人类随时在同一份 <code>project.json</code> 上可视化微调、画笔批注或用 WebCodecs 一键出片。</sub></p>

运行一条 `ave frame project.json --sheet auto -o sheet.png`，AI Agent（或你）即可把整部影片的片头、每个切点、每个转场中点与片尾铺成一张带帧号与轨道标注的高清审片图，真正做到**“先看，再改”**：

<p align="center">
  <img src="../../images/agent-sheet.webp" alt="ave frame --sheet auto 生成的电影感 15 帧自动审片拼图：列出首帧、各 3D 镜头入点、字幕切点与尾帧" width="98%">
</p>

---

<a id="install"></a>

## 安装与 30 秒上手

需要 **Node.js ≥ 22.18**（原生运行 TypeScript，无需编译步骤）与本地已安装的 **Chrome 或 Edge**（用于无头帧渲染与审片）；如需使用 `ave render` 命令行成片或探测复杂视频封装，请确保 PATH 上有 **ffmpeg + ffprobe**。

```sh
git clone https://github.com/DumoeDss/agentic-video-editor.git
cd agentic-video-editor
npm install          # 仅 3 个运行依赖：zod、playwright-core、esbuild
npm link             # 将 ave 注册到全局 PATH（也可直接用 node ave.mjs）
ave doctor           # 一键体检 Node、ffmpeg、Chrome/Edge GPU 与内置文字 PV 引擎状态
```

### 方式一：打开浏览器剪辑台（适合人，支持 WebCodecs 零 FFmpeg 直出 MP4）

```sh
# 用内置模板创建工程（可选：promo / interview / vertical / data / lyric-mv / still-mv）
ave init my/film.json --template lyric-mv

# 启动可视化浏览器剪辑台（所有拖拽改动直接写回 film.json，顶栏可直接点「导出 MP4」）
ave preview my/film.json --open

# 或通过命令行启用切点分块缓存渲染 H.264 + AAC (-14 LUFS) 专业成片
ave render my/film.json -o out/film.mp4 --chunk-cache
```

<a id="agent"></a>

### 方式二：交给 AI Agent 全自动剪辑（Claude Code / Codex / Cursor / Elftia）

`ave` 专为 Agentic 工作流打造：每条命令都支持 `--json` 结构化输出和稳定的退出码（`0` 成功 · `1` 工程或素材无效 · `2` 参数错误 · `3` 运行时故障）。

```sh
ave guide                                                   # AI 入口总览：完整闭环与决策规则
ave guide --list                                            # 列出全部主题与 28 份可直接照抄的工程配方
ave validate film.json --brief brief.md --json              # 一次报全字段/时间轴/Brief 合规与 owner 归属
ave frame film.json --sheet auto -o check.png               # 抽取全片切点与转场拼图供多模态模型审看
ave layout film.json --every 1 --json                       # 数值化检测重叠、对比度、阅读时长与换行异常
ave qc film.json --sheet qc.png --json                      # 自适应 MAD 音画缺陷质检 + 5 格异常审片图
ave audio film.json --spectrogram spec.png --json           # 测量 LUFS / LRA / 真峰值并生成 STFT 频谱图
ave licenses film.json --out LICENCES.json --md LICENCES.md # 输出字体、引擎、插件与素材许可台账
ave render film.json --all-variants --chunk-cache           # 增量渲染工程中定义的全部多版本变体
```

- **开箱对接主流编码与桌面 Agent**：Claude Code、Codex、Cursor 可直接通过命令行闭环驱动；在 **Elftia** 等桌面工作区中支持通过 `ave preview film.json --tool-host` 直接嵌入右侧预览面板，实现 AI 改 JSON、人同步精剪与批注。
- **内置 PV 风格歌词 MV 技能**：仓库附带 [skills/pv-style-mv/SKILL.md](../../../skills/pv-style-mv/SKILL.md)，涵盖歌曲拍点分析、分镜脚本、Three.js/Blender 场景到文字 PV 歌词动效的完整自动化 MV 流程。

### 方式三：使用外部运行时插件（`ave plugin`）

```sh
ave plugin list
ave plugin info speech-interview
ave plugin run speech-interview import-transcript interview.srt --dry-run --json
ave plugin run speech-interview analyze transcript.json --lang auto --min-gap 0.6 --dry-run --json
ave plugin run speech-interview cut-pauses transcript.json --project film.json --track main --write
ave plugin run speech-interview captions transcript.json --project film.json --write
```

### 方式四：单独引用纯浏览器文字 PV 确定性引擎（零 Node.js 依赖）

如果你的 Web/桌面视频编辑器已经自带时间线（例如基于 WebCodecs 的浏览器剪辑器），无需引入整套 `ave` CLI，可直接构建并引入零依赖的单文件浏览器模块：

```sh
npm run build:lyric-engine   # 输出 dist/lyric-engine.browser.mjs（含完整 MIT 许可声明）
```

```js
import { createLyricRenderer, listLyricStyles } from 'agentic-video-editor/lyric-engine';

const renderer = createLyricRenderer({
  lyrics: '[00:01.00]把画面写成时间线\n[00:04.20]让每一帧都看得见!',
  project: { style: 'kinetic', seed: 42 },
  transparent: true,
  width: 1920,
  height: 1080,
});

// 像素级确定性渲染：任意跳帧、WebCodecs 导出均不串帧
renderer.renderFrame(ctx2d, 2.5);
```

---

<a id="commands"></a>

## 命令速查（全部 29 条 CLI 命令）

| 分类 | 命令 | 作用 |
| --- | --- | --- |
| **体检与引导** | `ave doctor` · `ave guide` | 检查本机环境与内置引擎；读取 AI 工作闭环与 28 份工程配方 |
| **工程与查询** | `ave init` · `ave validate` · `ave info` · `ave probe` · `ave list` | 6 套模板建工程；全量校验（含 `--brief`/`--variant`/`moments`）；时间线摘要；媒体探测；列出内置效果/部件/模板 |
| **视觉与质检** | `ave frame` · `ave layout` · `ave qc` · `ave scope` · `ave check` | 抽帧与 `--sheet auto`；碰撞/对比度/阅读时长检测；MAD 自适应音画缺陷质检 + 5 格拼图；示波器；确定性与光敏闪烁检查 |
| **音频与节拍** | `ave audio` · `ave beats` | 测 LUFS / LRA / 真峰值、波形图与 `--spectrogram` 频谱图；拍点地图（`--map`）与时刻契约对齐（`--conform`） |
| **歌词与抠像** | `ave lrc` · `ave lyric` · `ave matte` | 检查/清洗 LRC 并生成标记或字幕轨；查看/钉选/试渲/可读性检测 1,715 个文字 PV 部件；纯色背景透明抠像 |
| **调色与素材** | `ave color` · `ave lut` · `ave import` · `ave fonts` | 色彩采样/复制调色/预设/窗口；检查与烘焙 `.cube` LUT；导入 HyperFrames 组件；核查与安装开源字体 |
| **审片与治理** | `ave note` · `ave licenses` · `ave plugin` | 独立 `<film>.notes.json` 批注画板副文件；项目许可证台账（`LICENCES.json`/`md`）；管理外部插件与校验模型下载 |
| **剪辑与出片** | `ave preview [--tool-host]` · `ave render` | 浏览器剪辑台（WebCodecs 直出 MP4、批注画板与宿主嵌入）；CLI 成片（支持 `--chunk-cache` 与 `--all-variants`） |
| **运行与缓存** | `ave daemon` · `ave cache` · `ave gpu` | 查看/停止热渲染守护进程；管理抽帧/分块缓存 LRU；检测无头 Chrome GPU 与 SwiftShader 状态 |

完整参数与返回 JSON 结构见 [docs/cli.md](../../cli.md)。

---

## 能力边界与说明

我们把边界写在前面，避免踩坑：

- **跨机器像素一致性**：同一台机器、相同字体与浏览器版本下渲染结果逐像素完全一致；不同 GPU 上 WebGL 特效末位可能存在极微小浮点差异（设置 `AVE_GPU=software` 可获得跨机严格一致的输出，亦可借助内置 5 指标跨 GPU 视觉容差 Diff）。
- **WebCodecs 导出边界**：浏览器端「导出 MP4」覆盖全部视频、图片、文字、WebGL 特效/转场、调色与 **文字 PV 动效**；若工程包含跨域/独立 `html` iframe 片段，请使用 `ave render` 完成成片。
- **3D 能力**：时间线原生 3D 为图层空间倾角；真实 3D 场景请使用 `module` 片段（支持直接引入 Three.js / WebGL，如页首演示片）。
- **排版支持**：内置拉丁文与中日韩（CJK）避头尾断行与富文本片段，暂不支持从右到左（RTL）排版与竖排纯文本（日文竖排动效请使用内置 `lyricMotion`）。
- **音频与跟踪**：内置音频处理覆盖包络、淡化、声像、EQ、压缩器、闪避与 BS.1770 总线限幅（不含 VST）；调色窗口遮罩通过关键帧驱动，暂不含运动跟踪。
- **验证平台**：当前主要在 Windows 11 上完成完整自动化验收测试（macOS / Linux 欢迎社区 PR 验证）。

---

<a id="docs"></a>

## 文档

| 文档 | 内容 |
| --- | --- |
| [中文使用手册](manual/README.md) | 面向剪辑师的快速上手、编辑器界面、常见任务与 FAQ |
| [AI Agent 指南](../../agent-guide.md) | Agent 剪辑闭环、模块选型、28 份工程配方与交付前自检清单 |
| [工程 Schema 规范](../../schema.md) | `project.json` 全部轨道、片段、Variants、Moments、拍点与音频字段定义 |
| [命令行完整参考](../../cli.md) | 29 条 CLI 命令的全部参数、示例与 `--json` 输出结构 |
| [文字 PV 动效](../../lyric-motion.md) | `lyricMotion` 片段参数、1,715 部件、27 套风格、部件锁定与行级 Patch |
| [转场与 WebGL 特效库](../../fx-library.md) · [着色器](../../shaders.md) | 47 转场、49 特效一览与自定义 `.glsl` 开发说明 |
| [电影级调色系统](../../color.md) | ACEScct、一级色轮、曲线、`.cube` LUT、限定器、窗口遮罩与示波器 |
| [HTML 片段](../../html-clips.md) · [HyperFrames](../../hyperframes.md) · [自定义模块](../../modules.md) | 接入 HTML/CSS/SVG、HyperFrames 组件与 Three.js 3D 模块 |
| [模板](../../templates.md) · [标题组件](../../titles.md) · [字体](../../fonts.md) | 6 套开箱即用工程模板、20 个内置标题组件与开源字体库机制 |
| [扩展开发与外部插件](../../extending.md) · [speech-interview 插件](../../../plugins/speech-interview/README.md) | 单文件核心注册表扩展 + 外部运行时插件（`ave plugin`） |
| [PV 风格歌词 MV 技能](../../../skills/pv-style-mv/SKILL.md) · [PV MV 对照表](../../pv-mv-parity.md) | 自动化 PV 风格歌词 MV 制作流程与能力对照表 |
| [界面国际化](../../i18n.md) · [更新日志](../../../CHANGELOG.md) | 编辑器术语表与版本变更记录 |
| **多语言文档** | [English README](../../../README.md) · [日本語ドキュメント](../ja/docs/README.md) · [한국어 문서](../ko/docs/README.md) |

---

<a id="license"></a>

## 许可证与致谢

本项目采用 [MIT License](../../../LICENSE) 开源。详细第三方声明见 [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md)。

- **文字 PV 动效引擎 — [JIZURA](https://github.com/852wa/JIZURA)**（MIT License，Copyright © 2026 hakoniwa）：本项目在 `vendor/jizura/` 中原样内置其纯渲染引擎源码（`v0.13.0`）并完整保留其版权与许可声明；离线沙箱封装、逐帧确定性渲染适配层与 Agent 集成由 `agentic-video-editor` 独立维护，不代表 JIZURA 原作者官方立场或背书。
- **所有 GPU 着色器、ACEScct/OKLab 色彩科学模块与标题组件**均由本项目独立编写；非开源 `gsap` 已从本仓库彻底移除。

---

## Star History

<a href="https://www.star-history.com/#DumoeDss/agentic-video-editor&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" />
 </picture>
</a>
