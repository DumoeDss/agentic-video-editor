---
name: vocaloid-style-mv
description: >-
  用 ave（JSON 工程驱动的视频剪辑工具）给一首歌做 V 家 / J-pop 风格的歌词 MV（文字 PV）：静止系（一张分层插画撑全曲：
  按段落换取景、随时间换光、字是画面的主角）、多场景手书风、带 3D 序列的完整版，交付 16:9 母版、分享码率、可选 9:16 竖版。
  输入只需要歌曲音频和 LRC 歌词；没有生图工具也能做（程序化矢量插画）。触发场景：用户给了一首歌（mp3/wav）和歌词，
  说“做个 MV / PV / 歌词视频 / 动态歌词 / 文字 PV / V家手书 / 给这首歌配个视频”，或日文“この曲のMVを作って /
  歌詞動画 / リリックビデオ / ボカロPV”，或英文 “make a lyric video / music video for this song”。
  不适用：剪辑已有实拍素材、合集混剪。
---

# V 家风格歌词 MV（用 ave 做）

你手里有：这个 skill 目录、`ave` 命令（`ave guide` 是它的总说明）、一首歌的音频、一份 LRC 歌词。目标：一支
**像样的文字 PV** —— 字是主角（大、是构图的一部分、主歌克制副歌放开），画面每一段都在变（取景、光、色），每个
剪辑点落在真实的拍 / 小节上，第一帧是设计过的封面，结尾有收束。

`<skill>` = 本文件所在目录。`ave` 没装成全局命令时写 `node <ave 目录>/ave.mjs …`，并设环境变量
`AVE_CMD="node <ave 目录>/ave.mjs"`（skill 的脚本靠它调用 ave）。

## 版权（开工前对用户说清）

歌曲和歌词是用户提供的素材，成片能否公开发布由用户自己负责（取得授权、注明出处）。这个 skill 不替用户上传、
发布或分享任何文件，也不把歌曲、歌词发给任何外部服务。片中署名（歌名、作者）按用户给的写，不要自己编。

## 选体量（先定这个；拿不准就选静止系）

| 体量 | 什么时候选 | 文档 |
|---|---|---|
| **静止系**（默认） | 没有现成素材 / 没有生图工具 / 时间有限。它最稳，也最容易做得好看 | 本页 + `references/01-still-mv.md` |
| 多场景手书风 | 用户给了多张图，或同意用生图工具 | `references/05-multi-scene.md` |
| 带 3D 的完整版 | 多场景之上，本机有 Blender，间奏需要大场面 | `references/06-3d.md` |

## 静止系流程（每步：命令 → 看什么 → 合格标准；细节在 `references/01-still-mv.md`，按步骤编号对应）

1. **检查机器**：`ave doctor --no-browser`。合格：最后一行 `ready.`。看 `lyric motion engine` 那行：`ok` = 歌词用
   歌词动效引擎（默认，效果好得多）；没有 = 歌词用文字片段（第 7 步加 `--text plain`）。
2. **建工程**：空文件夹里 `ave init film.json --template still-mv`；用户的歌复制成 `media/song.mp3`，LRC 复制成
   `lyrics/song.lrc`。合格：`ave validate film.json` 是 `ok`。
3. **听歌**：`ave beats media/song.mp3 --project film.json --write analysis/song.json`。合格：`ave info film.json`
   里有 `beat map: … beats` 和 `@section2…`。
4. **读歌词**：`ave lrc check lyrics/song.lrc --project film.json`，`ave lrc clean lyrics/song.lrc -o lyrics/mv.lrc`，
   在 `mv.lrc` 上加标记：每段副歌 1–2 处 `*强调*`、每段副歌最多一行结尾 `!`（決め行）。
5. **定概念**：三行字——歌在讲什么、画面的世界（地点 + 时刻）、**时间怎么走**（例：夜 → 黎明）。见 `references/02-taste.md`。
6. **画插画**：`node <skill>/scripts/scenery.mjs --list` 选题材；按第 5 步的时间顺序选 2–3 个色板：
   `node <skill>/scripts/scenery.mjs --theme <题材> --palettes <色板1>,<色板2>,<色板3> --seed <n> --out art`。
   看 `ave frame art/<色板>/preview.svg --time 0 -o out/art-<色板>.png`。合格：一眼说得出时刻和氛围；有主角（人物 /
   小物）；有光源；天空有一大片安静的地方。
7. **分镜表（必做）**：
   `node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json`
   打印的表里 `part`（主歌 / 副歌……）是按响度**猜**的：对照歌词改 `storyboard.json` 里每行的 `part` 和起止时间，
   然后 `node <skill>/scripts/storyboard.mjs fill storyboard.json`（其余字段按段落重填，长于 16 秒的镜头自动切开）。
   怎么认段落、每个默认值的理由：`references/03-storyboard.md`。合格：表里每段名字对、最长镜头 ≤ 16 秒。
8. **生成工程**：`node <skill>/scripts/storyboard.mjs apply storyboard.json film.json`，再 `ave validate film.json`。
   合格：`ok`；warning 只允许“字体只在本机有 / 引擎的字体不在本机”这一类。
9. **审片（必做，至少两轮）**：跑 `references/08-review.md` 的整套检查：`storyboard.mjs check`（画面多久变一次、首尾帧、
   副歌与主歌的差别）、`ave layout --every 2`（字读不读得清）、`ave frame` 每个镜头一张联系表**逐张看**、`ave check`
   （闪烁）、`ave audio`（响度）。清单里每一条都要有结论（通过 / 不通过 + 改了什么）。
10. **出片**：`ave render film.json -o out/film.mp4`；成片再出一张联系表看一遍、`ave check out/film.mp4`。
    分享码率、720p、竖版：`references/07-delivery.md`。

## 审美门槛（短版；正反例见 references/02-taste.md）

- **字是主角**：歌词不是底部字幕。字放在画面留出的空处，主歌在主角两侧（中间留给人物），副歌占满天空；強調词变大
  换色，决め行整屏级别。底部一行小字幕只作为“附加的对照字幕”。
- **画面一直在变**：每 8 小节（≤ 16 秒）换一次取景；任意 20 秒内画面必须有看得见的构图或颜色变化（`check` 会量）。
- **时间在走**：同一张画按段落换色板（夜 → 蓝调 → 黎明），在副歌入口换。
- **副歌要“打开”**：副歌第一拍：镜头从近处拉开到全景 + 一次白闪 + 换字体风格 + 粒子变多；主歌只缓推。
- **首尾**：第一帧是封面（插画 + 大标题），不是黑屏；最后一句之后留白、署名卡、淡出。
- **安全**：每秒全屏闪烁 ≤ 3 次（`ave check` 会拦）。

## 参考文档

| 文件 | 何时读 |
|---|---|
| `references/01-still-mv.md` | 静止系每一步：命令、输出示例、合格标准、常见失败 |
| `references/02-taste.md` | 概念、配色、字、节奏：判断“好不好看”，每条有正反例 |
| `references/03-storyboard.md` | 分镜表：怎么认段落、取景 / 运镜 / 色板 / 歌词风格的默认值和理由、怎么改 |
| `references/04-pictures.md` | 程序化插画（题材、色板、主角、取景）、用户自己的图、抠像、生图工具（须用户同意） |
| `references/05-multi-scene.md` | 多场景手书风：镜头组、按小节切、转场、冻结、碎裂、分格、巨字 |
| `references/06-3d.md` | 用 Blender 渲一段跟拍子的 3D 序列（可选） |
| `references/07-delivery.md` | 渲染、分享码率、720p、竖版重排 |
| `references/08-review.md` | **审片清单（硬性）**：每条可判定、带命令；常见毛病与修法 |
| `references/09-lyric-motion.md` | 歌词动效引擎：风格、黑名单、深浅配色子集、情绪、镜头检查器、逐句钉部件、多风格分段、竖屏 |
| `references/10-music-and-lyrics.md` | `ave beats --map` 的读法、拍子图与吸附、节拍脉冲、LRC 标记、没有时间戳怎么办 |
