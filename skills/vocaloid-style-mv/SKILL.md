---
name: vocaloid-style-mv
description: >-
  用 ave（JSON 工程驱动的视频剪辑工具）给一首歌做 V 家 / J-pop 风格的歌词 MV：静止系（一张分层插画 + 歌词动效 +
  镜头缓推 / 视差 / 粒子 / 后期）、多场景手书风、带 3D 序列的完整版，交付 16:9 母版、分享码率、可选 9:16 竖版。
  输入只需要歌曲音频和 LRC 歌词；没有生图工具也能做（程序化矢量插画）。触发场景：用户给了一首歌（mp3/wav）和
  歌词，说“做个 MV / PV / 歌词视频 / 动态歌词 / 文字 PV / V家手书 / 给这首歌配个视频”，或日文“この曲のMVを作って /
  歌詞動画 / リリックビデオ / ボカロPV”，或英文 “make a lyric video / music video for this song”。
  不适用：剪辑已有实拍素材、合集混剪。
---

# V 家风格歌词 MV（用 ave 做）

你手里有：这个 skill 目录、`ave` 命令（`ave guide` 是它的总说明）、一首歌的音频、一份 LRC 歌词。目标：一支
**像样的** MV —— 每个剪辑点都落在真实的拍 / 小节上，歌词始终读得清，主歌克制、副歌有爆发，画面整体是一套
颜色。不是把所有效果都用一遍。

`<skill>` = 本文件所在目录。`ave` 没装成全局命令时写 `node <ave 目录>/ave.mjs …`。

## 版权（开工前对用户说清）

歌曲和歌词是用户提供的素材，成片能否公开发布由用户自己负责（取得授权、注明出处）。这个 skill 不替用户上传、
发布或分享任何文件，也不把歌曲、歌词发给任何外部服务。片中署名（歌名、作者）按用户给的写，不要自己编。

## 选体量（先定这个）

| 体量 | 什么时候选 | 主要做法 | 文档 |
|---|---|---|---|
| **静止系**（默认） | 没有现成素材 / 没有生图工具 / 时间有限 | 一张分层插画撑全曲：镜头推拉与视差、线条抖动、粒子、副歌拍点脉冲、歌词文字 | 本页 + `references/01-still-mv.md` |
| 多场景手书风 | 用户给了多张图，或同意用生图工具 | 每个镜头一个组，按小节切；转场、冻结、碎裂、漫画分格、巨字砸拍 | `references/05-multi-scene.md` |
| 带 3D 的完整版 | 多场景之上，本机有 Blender、间奏需要大场面 | Blender 渲序列帧 → 视频片段放进间奏 | `references/06-3d.md` |

拿不准就做静止系：它最稳，也最容易做得好看。下面的流程就是静止系的完整流程；另两种在它上面加东西。

## 静止系流程（每步：命令 → 看什么 → 合格标准）

细节、输出示例和失败处理在 `references/01-still-mv.md`，按步骤编号对应。

1. **检查机器**：`ave doctor --no-browser`。合格：最后一行 `ready.`。
2. **建工程**：在一个空文件夹里 `ave init film.json --template still-mv`，再把用户的歌复制成 `media/song.mp3`、
   LRC 复制成 `lyrics/song.lrc`（覆盖占位文件）。合格：`ave validate film.json` 是 `ok`。
3. **听歌**：`ave beats media/song.mp3 --map`，读 tempo（steady 还是 drifts）、sections、stops、impacts。
   然后 `ave beats media/song.mp3 --project film.json` 把真实拍子图和段落标记写进工程。合格：`ave info film.json`
   里出现 `beat map: … beats` 和 `@section2…`。怎么读段落：`references/03-music-and-lyrics.md`。
4. **读歌词**：`ave lrc check lyrics/song.lrc --project film.json`。看每行的时间、显示时长、落在哪一拍、有没有
   `← short`。用 `ave lrc clean lyrics/song.lrc -o lyrics/mv.lrc` 得到一份干净副本，在副本上加标记：副歌里 1–2 处
   `*强调*`，每个副歌最多一行结尾 `!`（決め行），太长的行用 `/` 断开。
5. **定概念与色彩**：写三行字——这首歌在讲什么（一句话）、画面的世界（地点 + 时刻 + 天气）、一个主色和一个强调色。
   规则见 `references/02-taste.md`。没有概念不要往下做。
6. **画插画**：`node <skill>/scripts/scenery.mjs --list` 看题材；选一个最贴歌词的，写一份色板 JSON，生成：
   `node <skill>/scripts/scenery.mjs --theme <题材> --seed <n> --palette art/palette.json --out art`，
   再 `ave frame art/preview.svg --time 0 -o out/art.png` 看图。合格：一眼能说出时刻和氛围、有明确光源、
   歌词区域（`scene.json` 里的 lyricZone）干净。题材与色板：`references/04-pictures.md`。
7. **把歌接进工程**：改 `film.json` 的 markers —— `chorus` / `chorusEnd` 指向真实副歌（如 `"@section3"`），
   `filmEnd` 指向片尾（整首就用 `"@musicEnd"`）；`sun` 的位置按 `art/scene.json` 的 `light` 换算；`gradientMap`
   的色标换成你的色板；片头标题换成真歌名。然后写歌词轨：
   `ave lrc clips lyrics/mv.lrc --project film.json --to <副歌开始前的秒数>`（主歌），
   `ave lrc clips lyrics/mv.lrc --project film.json --from <同一秒数> --to <filmEnd 秒数> --track chorusLyrics --style lyricChorus`
   （副歌另一套样式）。合格：`ave validate` 为 `ok`，没有 warning。
8. **审片**：`ave frame film.json --sheet auto -o out/sheet.png`（再用 `--at` 挑副歌落点前后），
   `ave layout film.json --every 2`（不能有 `hard to read`），`ave check film.json`（`flashes: ok` 且确定性 `ok`），
   `ave audio film.json`（约 −14 LUFS）。逐张看图，按 `references/08-review.md` 的清单挑毛病，改，再看。
9. **出片**：`ave render film.json -o out/film.mp4`，然后 `ave frame out/film.mp4 --every 2.5 --width 320 --cols 6 -o out/review.png`
   把成片本身再看一遍，`ave check out/film.mp4` 再查一遍闪烁。分享码率与 720p 预览的 ffmpeg 命令见
   `references/07-delivery.md`。
10. **竖版（可选）**：`node <skill>/scripts/vertical.mjs film.json -o vertical.json --title "<歌名>" --sub "<作者>"`，
    然后 `ave lrc clips lyrics/mv.lrc --project vertical.json --layout vertical --to <filmEnd 秒数>`，审片同第 8 步。

## 审美门槛（短版；正反例见 references/02-taste.md）

- **字是一半的片子**：歌词一种字体家族、最多两种字重；字号 1080p 下 56–76 px；主歌小、副歌大；不要描边 + 阴影 +
  发光叠在一起。每行在屏上的时间 ≥ max(0.7 s, 每字 0.09 s)。
- **留白**：画面里要有一块安静的地方放字；字不压脸、不压光源。
- **颜色克制**：一个主色调 + 一个强调色；`gradientMap` 把全片拉进同一套色；强调色只给 `*强调*` 的字和一两个光点。
- **疏密**：不是每一拍都动。主歌只用镜头缓推和粒子；副歌才用拍点脉冲、闪光、更大的字。全片至少三处“静”。
- **廉价感的来源**：效果全开、每拍都闪、彩虹色、字体混搭、默认白字黑描边、画面和歌词无关、结尾随手淡出。
- **安全**：每秒全屏闪烁 ≤ 3 次（`ave check` 会拦），不做红色频闪。

## 参考文档

| 文件 | 何时读 |
|---|---|
| `references/01-still-mv.md` | 做静止系：每一步的命令、输出、合格标准、常见失败 |
| `references/02-taste.md` | 定概念、配色、排版、节奏；判断“好不好看” |
| `references/03-music-and-lyrics.md` | 读 `ave beats --map`、段落命名、拍子图与吸附、节拍脉冲；LRC 标记、没有时间戳怎么办 |
| `references/04-pictures.md` | 程序化插画（题材、色板、种子）、用户自己的图、抠像、生图工具（须用户同意） |
| `references/05-multi-scene.md` | 多场景手书风：镜头组、按小节切、转场、冻结、碎裂、分格、巨字、字从身后穿过 |
| `references/06-3d.md` | 用 Blender 渲一段跟拍子的 3D 序列（可选） |
| `references/07-delivery.md` | 渲染、分享码率、720p、竖版重排 |
| `references/08-review.md` | 审片清单、常见毛病与修法 |
| `references/09-lyric-motion.md` | 用歌词动效引擎（lyricMotion / JIZURA）代替文字片段；预留的歌词层新能力 |
