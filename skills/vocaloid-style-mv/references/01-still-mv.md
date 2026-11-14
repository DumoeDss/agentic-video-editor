# 静止系 MV：一步一步

一张分层插画撑一首歌。下面每一步的命令都在这个流程里实际跑过（一首 4 分钟、约 135 BPM 的日语歌，做了前 65 秒）。
路径都相对于工程文件夹；`ave` 没装成全局命令就写 `node <ave 目录>/ave.mjs`。

## 1. 检查机器

```sh
ave doctor --no-browser
```
看：`ok` 开头的行（Node、ffmpeg、Chrome），最后 `ready.`。`optional:` 开头的是 ave 之外的可选工具（Python、
Blender、生图 CLI），没有也能做完静止系。
失败：`FAIL ffmpeg` → 装 ffmpeg 并放进 PATH；`FAIL` Chrome → 装 Chrome 或 Edge。

## 2. 建工程

```sh
ave init film.json --template still-mv
cp <用户的歌> media/song.mp3
cp <用户的歌词.lrc> lyrics/song.lrc
ave validate film.json
```
模板带一套占位：分层插画 `art/*.svg`、占位音乐、示例歌词、已经搭好的轨道（镜头组、调色、歌词、片头、颗粒、
音乐）。`ave validate` 应该是 `ok: …film.json — 1920x1080 @ 30 fps …`。
歌不是 mp3 也行（wav、m4a）：复制成 `media/song.mp3` 之外的名字时，把 `music` 轨里 `src` 改成那个名字。

模板里每条轨道的作用（从下到上 = 从后到前）：

| 轨道 | 内容 | 你要改的 |
|---|---|---|
| `scene` | 组 `still`（镜头：整体缓推）→ 组 `kick`（副歌每个强拍轻推一下）→ 图层 sky / sun / far / birds / mid / dust / near | 图层图片、`sun` 的位置、推的幅度 |
| `grade` | 调整层：`gradientMap`（色板）、`bloom`、副歌的色散脉冲 —— 只作用于画面，不碰字 | 色标 |
| `lyrics` | 歌词文字片段（`ave lrc clips` 生成） | 用命令重写，不手改 |
| `titles` | 片头歌名 + 作者 | 文字 |
| `finish` | 调整层：颗粒、暗角 —— 盖在字上，统一质感 | 一般不动 |
| `music` | 歌 | `end` |

## 3. 听歌

```sh
ave beats media/song.mp3 --map
```
输出（节选）：
```
tempo    134.97 BPM, steady (134–136 over the song): the beats are the fixed grid, each moved onto its attack
beats    547 beats from the first downbeat at 1.302 s, 137 bars of 4 (pickup: 1 beat before it) · confidence 0.87
sections (bar lines where the music changes; the same letter = alike; energy against the loudest section)
  #0  bar 0    0:01.30–0:26.22   14 bars   -1.9 dB  A
  #1  bar 14   0:26.22–0:40.45    8 bars   -5.5 dB  B
  #2  bar 22   0:40.45–1:05.34   14 bars   -1.3 dB  C  (like #4)
  #3  bar 36   1:05.34–1:44.44   22 bars   -1.9 dB  D
  #4  bar 58   1:44.44–2:30.66   26 bars   -0.8 dB  C  (like #2)
stops (the music drops out ≥ 13 dB: hold, freeze, black, a held breath)
  2:10.40–2:10.70  0.30 s  49.9 dB down
impacts (where something big happens: cut, flash, slam here)
  0:40.45  drop        0.68  beat 88 (downbeat)
```
怎么读：
- `steady` = 速度稳；`drifts N %` = 速度在漂（现场录音、AI 生成的歌），**必须**用拍子图，不能只写一个 bpm。
- 段落：同一个字母 = 两段很像（通常是两次副歌）；能量最高、和别段同字母、前面有 `drop` 的那段多半是副歌。
  再对照歌词：副歌的歌词会重复出现。上例 #2（0:40.45 起）就是第一次副歌。
- `confidence` 低于 0.35：节拍不可信（自由节奏、说唱前奏）——拍点脉冲别开太多，剪辑点用歌词行时间。

写进工程：
```sh
ave beats media/song.mp3 --project film.json
ave info film.json
```
`ave info` 里应有 `beats    beat map: 547 beats …` 和 `marker @section2 = 26.217s` 等。工程里多了 `"beats"`（每一拍
的真实时间）和 markers：`section2…`（段落起点）、`drop1…`、`stop1…`、`lastHit`、`musicEnd`。此后工程里的
`"8b"`、`"2bar"`、`"@section3+2b"` 都按真实拍子算。

## 4. 读歌词

```sh
ave lrc check lyrics/song.lrc --project film.json
```
输出（节选；歌词文字换成了示例）：
```
lrc      …lyrics\song.lrc: 76 timed lines
left out, not lyrics: 3 JSON lines (lines 1–3); 8 bare time stamps (…)
  #    time      shown   need  beat (bar.beat, off)  line
  1    0:00.97    2.55s  0.72s    -1 (-1.4, +0.26)    いつもの窓を開けて
  15   0:40.17    2.85s  0.72s    87 (21.4, +0.41)    走り出した朝に
```
- `shown` < `need` 会标 `← short`：这一行在屏上的时间不够读。办法：和下一行合并成一个片段（在副本里把两行
  写成一行，用 `/` 分开），或让它停留更久（`--hold`）。
- `left out` 里是播放器塞进去的作者信息、空时间戳，不是歌词，自动跳过。
- `beat` 列告诉你每行落在第几小节第几拍：副歌的第一行常常在强拍**之前**一点点开始（弱起）——字跟着声音走，
  画面的大动作（推镜、闪光）放在后面的强拍上。

做一份干净的副本再加标记：
```sh
ave lrc clean lyrics/song.lrc -o lyrics/mv.lrc
```
然后编辑 `lyrics/mv.lrc`：
- `*词*` 强调（换强调色）：每段副歌 1–2 处，挑歌的关键词（歌名里的字、反复出现的意象）。
- 行尾 `!` 决め行（更大、弹出）：每段副歌最多一行，通常是副歌最后一句。
- `/` 断行：一行超过约 16 个汉字 / 假名时，在意群处断开。

## 5. 定概念与色彩

写三行（不交给用户也要写在工程旁边，比如 `notes.md`）：
1. 这首歌在讲什么，一句话（例：“说出喜欢的东西有多可怕，又有多值得”）；
2. 画面的世界：地点 + 时刻 + 天气（例：“清晨的城市屋顶，天刚亮，深蓝转白”）；
3. 一个主色调 + 一个强调色（例：深蓝 + 晨光的暖杏色）。
具体方法和反例：`02-taste.md`。

## 6. 画插画

```sh
node <skill>/scripts/scenery.mjs --list
```
三种题材：`dusk-city`（屋顶看黄昏 / 清晨的城市，电线杆和电线）、`night-sea`（月夜的海、远处灯塔、栈桥）、
`summer-field`（晴天、积雨云、乡间小路，高调）。选一个最接近“画面的世界”的，写色板（色板的键见 `--list`），
例如一份“清晨蓝”色板 `art/palette.json`：
```json
{ "sky": ["#0b1a4a", "#14307a", "#1f4fa3", "#3a78c4", "#7fb0dc", "#c9dcef", "#ffe2c4"],
  "sun": "#fff6e6", "glow": "#ffd2a8", "cloud": "#23468f", "cloudLit": "#f2b8a4", "cloudRim": "#ffe0c8",
  "far": "#5a7fb8", "mid": "#1c2f66", "near": "#0a1230", "window": "#ffe6a8", "ink": "#070d24", "star": "#e6efff" }
```
```sh
node <skill>/scripts/scenery.mjs --theme dusk-city --seed 7 --palette art/palette.json --out art
ave frame art/preview.svg --time 0 -o out/art.png
```
输出最后一行写了光源位置和适合放字的区域：
`light at [0.67, 0.59] of the picture; lyrics read best: upper left … or the dark band at the bottom`。
看 `out/art.png`：一眼能说出时刻和氛围吗？光源明确吗？放字的地方安静吗？不满意就换 `--seed`（布局变）或改色板。
天空的色标从上到下排、亮度递增；`sky` 最后一个颜色是地平线的光。

## 7. 把歌接进工程

编辑 `film.json`（下面是实际改过的几处）：

```jsonc
"markers": { …, "chorus": "@section3", "chorusEnd": "@section4", "filmEnd": "@section4" },
```
- `chorus` / `chorusEnd`：第一次副歌的起止（第 3 步判断出的段落）；副歌里的拍点脉冲、闪光只在这一段。
- `filmEnd`：片子在哪里结束——整首歌用 `"@musicEnd"`；只做一段就落在段落线上（音乐 `fadeOut` 给 2–3 秒）。
- `sun` 片段的 `position`：图层是 2400×1350 居中放在 1920×1080 上，所以
  画布 x = `light.x × 2400 − 240`，y = `light.y × 1350 − 135`（上例：`[1368, 662]`）。
- `look` 调整层里 `gradientMap` 的 `stops`：换成你的色板从暗到亮 4–6 个色，`amount` 0.15–0.3。
- `titles` 里的歌名、作者。
- 歌词字体：`ave fonts 字` 列出本机能显示这些字的字体；在 `styles.lyric` 里加 `"fontFamily"`（日文明朝如
  `"源ノ明朝 JP"`，中文宋体、黑体……）。`ave validate` 的 `note` 会提醒你这字体只在本机有——要在别的机器上一样，
  把字体文件放进工程并写进 `"fonts"`（只用允许分发的开源字体）。
- 副歌的样式：在 `styles` 里加一个 `lyricChorus`（继承 `lyric`，更大、字距更宽、换入场）：
  ```jsonc
  "lyricChorus": { "style": "lyric", "fontSize": 72, "letterSpacing": 6,
                   "animIn": { "type": "custom", "duration": 0.5, "order": "forward", "from": { "opacity": 0, "dy": 18, "blur": 6 } } },
  ```
- 副歌开始时“换一个镜头”：同一张图，副歌强拍上推近并换个取景——在 `still` 组上：
  ```jsonc
  "scale": [{ "t": 0, "v": 1 }, { "t": 40.25, "v": 1.05, "ease": "easeInOutSine" }, { "t": 40.45, "v": 1.17, "ease": "easeOutExpo" }, { "t": "end", "v": 1.24, "ease": "easeInOutSine" }],
  "position": [{ "t": 0, "v": [960, 540] }, { "t": 40.25, "v": [960, 540] }, { "t": 40.45, "v": [880, 500], "ease": "easeOutExpo" }, { "t": "end", "v": [860, 495] }],
  ```
  （关键帧的 `t` 是组内秒数；40.45 = 副歌第一个强拍，从 `ave info` 的 `@section3` 读。）再在最上面加一条
  `flash` 轨，副歌第一拍一次白闪：
  `{ "id": "chorus-flash", "type": "color", "color": "#ffffff", "start": "@chorus", "duration": 0.6, "opacity": [{ "t": 0, "v": 0.55 }, { "t": "end", "v": 0, "ease": "easeOutCubic" }] }`。

写歌词轨（主歌、副歌分开，副歌用 `lyricChorus`；分界取副歌第一句**之前**一点，别把弱起的那句切掉）：
```sh
ave lrc clips lyrics/mv.lrc --project film.json --to 40.0
ave lrc clips lyrics/mv.lrc --project film.json --from 40.0 --to 65.3 --track chorusLyrics --style lyricChorus
ave validate film.json
```
`ave lrc clips` 每次整轨重写；`styles` 里已有的样式（你的修改）不会被覆盖。`validate` 的
`style "lyricKime" is never used` = 你的歌词里没有 `!` 行——不算错，但副歌最好有一行。

## 8. 审片

```sh
ave frame film.json --sheet auto -o out/sheet.png
ave frame film.json --at 0.3,2,20,40.5,41,45,55,63.5 --cols 4 --width 480 -o out/pass1.png
ave layout film.json --every 2
ave check film.json
ave audio film.json
```
- 联系表：逐张看。第一张是封面（`fadeIn` 时是黑的——另用 `ave frame film.json --time 3 -o out/cover.png` 出封面）。
  副歌前后两张要明显不同（推近、更大的字、闪）。
- `ave layout --every 2`：只要出现 `hard to read`，就给那段字加阴影、换位置、或压暗那块画面；`overlap` 涉及装饰
  （光晕、鸟、粒子）的，给装饰加 `"decorative": true`。
- `ave check`：两行都要 `ok`——`flashes: ok — at most N a second …`（N ≤ 3）和确定性 `ok`。
- `ave audio`：约 `-14.1 LUFS integrated`。
清单与常见毛病：`08-review.md`。改完再跑这一组。

## 9. 出片

```sh
ave render film.json -o out/film.mp4
ave frame out/film.mp4 --every 2.5 --width 320 --cols 6 -o out/review.png
ave check out/film.mp4
ave audio out/film.mp4
```
65 秒的 1080p 在本机约 2 分钟（`… in 112.32s`）。先要快速看整体节奏可以 `ave render film.json -o out/draft.mp4 --preview`。
看 `out/review.png`：这是成片文件本身，确认没有空白、错位、字被截。分享码率、720p：`07-delivery.md`。

## 10. 竖版（可选）

```sh
node <skill>/scripts/vertical.mjs film.json -o vertical.json --title "<歌名>" --sub "<作者>"
ave lrc clips lyrics/mv.lrc --project vertical.json --layout vertical --to 65.3
ave validate vertical.json
ave frame vertical.json --at 3,20,45,63.5 --cols 4 --width 300 -o out/vertical.png
```
竖版不是把横版裁窄：横版画面（去掉字幕轨）放在中间的带子里，背后是同一世界的模糊底色，歌词按竖屏重新排在
带子下方。细节与检查：`07-delivery.md`。

## 常见失败

| 现象 | 原因 | 办法 |
|---|---|---|
| `ave beats` 说 drifts，但听感是稳的 | 前奏 / 结尾节奏自由，拉低了置信度 | 仍用拍子图（它跟着真实拍子），只是剪辑点优先放在段落线 |
| 副歌第一句被切成两半 | `--to` / `--from` 的分界放在了句子中间 | 分界放在那句开始之前（看 `ave lrc check` 的 time 列） |
| 字在亮处看不清 | 白字压在太阳 / 天空亮处 | 移到暗带（插画的 lyricZone），或加阴影，或压暗那块 |
| 整片很“平” | 只有一个取景，主副歌没有区别 | 副歌换取景（第 7 步）、副歌字更大、副歌加粒子 / 闪光；每 8–16 小节给一点变化 |
| `ave check` 报 FLASHES | 每拍都闪 / 脉冲太强 | 闪光只放在段落的第一拍；脉冲改 `"on": "downbeats"` 或 `"every": 2` |
| 片子比预想长 | 有片段的 `end` 超过 `filmEnd` | 所有片段都用 `"end": "@filmEnd"`；歌词用 `--to` |
