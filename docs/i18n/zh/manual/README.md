# ave 中文手册

[中文首页](../README.md) · [English README](../../../../README.md)

ave 是一个以工程文件为中心的视频剪辑工具：一部片子就是一个 JSON 工程文件，编辑器里的每一次操作都直接写进这个文件，命令行用同一个文件出图、量响度、做自适应质检（`ave qc`）、导出成片。同一个文件，任何时候渲染出的每一帧都一样。

这套手册面向人：怎么装、怎么用编辑器、常见的事怎么做、遇到问题怎么办。字段和命令的完整说明以英文参考文档为准，手册里的链接会指过去。

| 篇章 | 内容 |
|---|---|
| [快速上手](quick-start.md) | 十分钟做出第一条片子：安装、用模板新建、换素材和文字、导出 |
| [编辑器](editor.md) | 顶栏、画面与播放、时间线、属性面板、混音、效果库、调色页、歌词动效 |
| [常见任务](tasks.md) | 换素材、改字幕、加转场、卡点、压低配乐、调色、标题组件、竖屏、导出 |
| [常见问题](faq.md) | 文字看不清、声音太小、画面定格、字体不对、预览和成片不一样…… |

![编辑器全貌](img/editor-overview.jpg)

## 两种用法

- **在编辑器里剪**：`ave preview 工程.json` 打开编辑器（浏览器页面），拖动、改数值、加效果，所有改动立刻写回工程文件；批注意见与画笔标注保存在同级 `.notes.json` 副文件中（`ave note`），不改动工程本身。
- **让 AI 来剪**：ave 本来就是为 AI agent 设计的。把 `ave guide` 交给 agent，它会按指南的流程写工程、看画面、量响度、跑 `ave qc` 与 `ave licenses`、导出。你随时可以在编辑器里打开同一个文件接着改——编辑器和 agent 可以同时改同一个文件；需要访谈转录或口播剪辑等扩展能力时可通过 `ave plugin` 加载外部插件。

## 术语

手册和界面用同一套叫法，例如：工程、轨道（画面轨道 / 音频轨道）、片段、组（场景）、播放头、剪切点、转场、特效、调整图层、关键帧、缓动、遮罩、调色、一级校色、示波器、标题组件、文字动画、总输出、响度、闪避（自动压低）。完整的中英对照见 [界面语言说明的术语表](../../../i18n.md#glossary-术语表)。

## 英文参考文档

| 文档 | 内容 |
|---|---|
| [schema.md](../../../schema.md) | 工程文件的每一个字段（含多版本 `variants` 与 `moments` 契约） |
| [cli.md](../../../cli.md) | 全部 29 条命令和参数（含 `qc`、`note`、`licenses`、`plugin`） |
| [templates.md](../../../templates.md) | 工程模板 |
| [titles.md](../../../titles.md) | 标题组件和文字动画预设 |
| [fx-library.md](../../../fx-library.md) | 47 种转场与 49 种 WebGL 特效库 |
| [color.md](../../../color.md) | 调色 |
| [html-clips.md](../../../html-clips.md) · [modules.md](../../../modules.md) | HTML 片段、模块片段 |
| [lyric-motion.md](../../../lyric-motion.md) | 歌词动效 |
| [extending.md](../../../extending.md) | 核心注册表扩展与外部运行时插件（`ave plugin`） |
| [pv-mv-parity.md](../../../pv-mv-parity.md) | PV 风格歌词 MV 能力对照表 |
| [agent-guide.md](../../../agent-guide.md) | 给 AI agent 的指南 |

截图由 `scripts/manual-shots.ts` 从运行中的中文界面自动截取，界面改了就重新生成（见[常见问题](faq.md#截图和界面不一样)）。
