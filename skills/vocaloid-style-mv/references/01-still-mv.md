# 静止系 MV：一步一步

一张分层插画撑一首歌：按段落换取景、随时间换光、字是画面的主角。下面每一步的命令都在这个流程里实际跑过（一首
4 分 4 秒、约 135 BPM 的日语歌，整首）。路径都相对于工程文件夹；`ave` 没装成全局命令就写 `node <ave 目录>/ave.mjs`，
并设 `AVE_CMD="node <ave 目录>/ave.mjs"`（分镜脚本要调用 ave）。

## 1. 检查机器

```sh
ave doctor --no-browser
```
看：`ok` 开头的行（Node、ffmpeg、Chrome），最后 `ready.`。`lyric motion engine: JIZURA … at …` 是 `ok` = 歌词用引擎
（默认）；不是 = 第 7 步 `draft` 加 `--text plain`。`optional:` 开头的是可选工具（Python、Blender、生图 CLI），静止系都不需要。
失败：`FAIL ffmpeg` → 装 ffmpeg 并放进 PATH；`FAIL` Chrome → 装 Chrome 或 Edge。

## 2. 建工程

```sh
ave init film.json --template still-mv
cp <用户的歌> media/song.mp3
cp <用户的歌词.lrc> lyrics/song.lrc
ave validate film.json
```
合格：`ok: …film.json — 1920x1080 @ 30 fps …`。歌不是 mp3 也行：复制成别的名字时，把 `music` 轨的 `src` 改成那个名字。

## 3. 听歌

```sh
ave beats media/song.mp3 --project film.json --write analysis/song.json
ave info film.json
```
输出（节选）：
```
wrote    …\analysis\song.json
project  …\film.json: "beats" (547), "beatsPerBar", "bpm", "beatOffset", "markers" (section2, …, lastHit, musicEnd)
beats    beat map: 547 beats (beat 0 at 1.302s, last at 244.022s), 4 beats per bar; tempo 133.9 → 135.1 bpm
marker   @section2 = 26.217s (frame 787)
```
`analysis/song.json` 是分镜脚本要读的（段落、每一拍、响度包络）。想先听懂歌的结构：`ave beats media/song.mp3 --map`
（读法：`10-music-and-lyrics.md`）。

## 4. 读歌词

```sh
ave lrc check lyrics/song.lrc --project film.json
ave lrc clean lyrics/song.lrc -o lyrics/mv.lrc
```
输出（节选；歌词文字换成了示例）：
```
lrc      …lyrics\song.lrc: 75 timed lines
left out, not lyrics: 3 JSON lines (lines 1–3); 8 bare time stamps (lines 15, 20, …); 1 end mark ("-", "♪" …) (line 87)
  #    time      shown   need  beat (bar.beat, off)  line
  1    0:00.97    2.55s  0.72s    -1 (-1.4, +0.26)    いつもの窓を開けて
```
`left out` 是播放器塞进去的作者信息、空时间戳、结尾的 `-`：自动跳过。`shown` = 这句在屏幕上留多久（到下一句开始；
最后一句按它自己的长度，绝不会是负数）。`warning: … time [00:30.00] is earlier than line 2` = 时间戳倒序，`clean` 会排好，
但要先确认是不是抄错了。`note: the project ends at 24s, before 3 line(s)` = 工程还没有歌的长度（第 3 步的 `ave beats
--project` 会写 `musicEnd`）。在 `lyrics/mv.lrc` 上加标记：
- `*词*` 强调：每段副歌 1–2 处，挑歌的关键词（歌名里的字、反复出现的意象）。
- 行尾 `!` 决め行：每段副歌最多一行，通常是副歌最后一句。

## 5. 定概念

写三行（写在工程旁的 `notes.md`）：
1. 这首歌在讲什么，一句话（例：“说出喜欢的东西有多可怕，又有多值得”）；
2. 画面的世界：地点 + 主角（例：“城市的屋顶，一个人靠着栏杆”）；
3. 时间怎么走（例：“夜 → 天快亮的蓝 → 黎明，最后一次副歌天亮”）。
规则和反例：`02-taste.md`。

## 6. 画插画

```sh
node <skill>/scripts/scenery.mjs --list
node <skill>/scripts/scenery.mjs --theme dusk-city --palettes night,blue,dawn --seed 7 --out art
ave frame art/night/preview.svg --time 0 -o out/art-night.png
```
输出：
```
…\art: night/ blue/ dawn/sky.svg, far.svg, mid.svg, near.svg, subject.svg, preview.svg, scene.json (2400×1350, theme dusk-city, seed 7)
light at [0.696, 0.579]; subject at [0.586, 0.75]; lyrics: sky-left [0.05, 0.08, 0.42, 0.34], sky-top [0.08, 0.04, 0.62, 0.16]
framings: full, wide, sky, light, subject, close, town; quiet areas measured
```
`quiet areas measured`：脚本把每个色板的预览渲成小图，按 96×54 的格子标出哪里是“安静的”（大片平整的暗处 / 亮处）、
哪里是“忙的”（亮窗、电线、楼的边缘、星点、光源），写进 `scene.json` 的 `quiet`。分镜脚本靠它把字放进安静的地方、选
字色（第 7 步）。没有这一行（ave 或 ffmpeg 找不到）：设好 `AVE_CMD` 再跑一次 scenery——否则字的位置只能靠题材给的
`lyrics` 区域，容易压到窗上。
- **题材**（默认规则见 `02-taste.md` 第 1 节）：`dusk-city`（屋顶、城市、电线、栏杆边的人）、`night-sea`（月夜的海、
  栈桥尽头坐着的人和提灯、灯塔）、`summer-field`（夏天的田野、积雨云、乡间路、戴草帽的人、公交站）。
- **色板**：按第 5 步的时间顺序列 2–3 个（`--list` 列出每个题材有哪些）。同一个 `--seed` = 同一张画的不同时刻。
- **种子**：不满意构图就换 `--seed`（楼、云、人的位置都会变）。
- 每个色板都看一张预览。合格：一眼说得出时刻；主角清楚；光源柔和；天空有一大片安静的地方。

## 7. 分镜表（必做）：draft → 改段落 → fill → 手改

```sh
node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json
```
**对照歌词改 `part`**（`draft` 是按响度猜的，后半首常错），段落起点不在镜头边界上就改 `from` / `to`，然后：
```sh
node <skill>/scripts/storyboard.mjs fill storyboard.json
```
```
  #   from    to      part         framing  move   palette  lyrics  look     text   first line
  2   0:01.3  0:15.6  verse        sky      push   night    motion  ocean    light  …
  19  3:18.7  3:27.6  last-chorus  light    drift  dawn     motion  sumi     dark   …
  21  3:36.4  3:48.9  last-chorus  wide*    drift  dawn     motion  sumi     dark   …
  (* = changed by hand: fill keeps it; fill --force sets it again)
longest shot 14.3 s
```
之后想换哪个镜头的取景、风格、字色，**直接改那个字段**。哪些步骤能重跑：

| 命令 | 能不能重跑 | 会动什么 |
|---|---|---|
| `draft` | 只跑一次 | 重写整个 `storyboard.json`（你改的都没了） |
| `fill` | 随时 | 只重填它自己上次填的字段（记在每行的 `auto` 里）；你改过的字段不动，表里带 `*`。`fill --force` = 全部重填 |
| `apply` | 随时 | 按分镜表整份重写 film.json 的轨道；`ave lyric pin` 钉的句子先抄回分镜表（第 11 步） |
| `check` | 随时 | 只读 |

`fill` 给每个有歌词的镜头选取景时，先看字能不能落进那个取景的安静区：段落自己的取景放得下（安静区占字框
85 % 以上）就用它，放不下就试段落的下一个取景，再试 `sky` / `wide` / `light` / `full`，但**不用前一个镜头的取景**
（画面要一直变）；字色（`text`）在浅、深之间选安静区更大的那个。所以主歌不一定是 `subject`——城市的夜景里主角
身后全是亮窗，字放不下。怎么认段落、弱起句、每个默认值的理由：`03-storyboard.md`。合格：每行的 part 对，
`longest shot` ≤ 16 秒。

## 8. 生成工程

```sh
node <skill>/scripts/storyboard.mjs apply storyboard.json film.json
ave validate film.json
```
输出：
```
2 lyric clips end where their last line does (an instrumental part follows)
…\film.json: 23 shots, 3 palettes (night → blue → dawn), 3 open parts, 20 lyric clips, film end 4:08.2
ok: …\film.json — 1920x1080 @ 30 fps, 248.200s (7446 frames), 9 tracks, 76 clips in 12 group(s), 20 warning(s)
```
那 20 个 warning 都是 `look "…" uses fonts that are not available here`（引擎风格的字体本机没装，用 Noto 代替）：可以接受。
每个有歌词的镜头一个歌词片段，框在那个镜头的安静区里；安静区不够大的镜头，字下面垫一层柔和的暗（或亮）晕
（`scrims` 轨道）。

## 9. 审片（必做，至少两轮）

```sh
node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json
ave layout film.json --every 2 > out/layout.txt
ave frame film.json --at <每个镜头的中点> --cols 6 --width 320 -o out/shots.png
ave check film.json --no-flashes
```
`check` 约 1.5 分钟（放后台）。逐条过 `08-review.md` 的清单，每条写结论。改：改 `storyboard.json`（或色板、种子）→
`apply` → 再审。

## 10. 出片（后台跑）

```sh
ave render film.json -o out/film.mp4 > out/render.log 2>&1
```
4 分 8 秒的 1080p，带歌词引擎，本机 403 秒（`… 04:08.200 (7446 frames)  161.51 MB  in 403.08s (1.62s per video
second)`，约 18 帧 / 秒）。一般按“片长 × 1.5–2”估。**不要在前台等**：放到后台，日志里每几秒一行
`render 5025/7446 frames  18.5 fps  eta 131s`；等的时候做别的（第 9 步的自查表、竖版工程、`ave frame film.json`
看工程帧），结束后再看日志最后两行（`EXIT 0` 或报错）。只想先看整体：`--preview`（一半大小，快几倍）；只重渲一段：
`--from 1:50 --to 2:20`。

```sh
ave check out/film.mp4
ave audio out/film.mp4
```
`ave check out/film.mp4` 必须是 `flashes: ok`——不是就用 `ave lyric show film.json --time <时间>` 查是哪个部件，加进
分镜表的 `lyricEngine.denyMore`（`09-lyric-motion.md` 第 4 节），`apply` 后再出片。响度看 `07-delivery.md` 第 1 节。

## 11. 看成片、钉最乱的句子、重渲（必做）

自动检查抓不全“这一帧难看”。出片后：
```sh
ave frame out/film.mp4 --every 5 --width 320 --cols 6 -o out/review.png
```
**打开图看**，挑出最难读的 3–5 句：两句叠在一起、字碎成块或竖条、字太小、压在亮处 / 电线上。每一句：
```sh
ave lyric show film.json --time 3:50
```
```
03:50.000 (frame 6900) · clip "lyric-19" at 00:14.100 · line #71 "…" · shot 3 of 3
    shot 3/3  00:12.620–00:14.370  layout center · enter wipe · hold zoomSlow · exit trackOutWide · decor rulerEdge · …  → none
```
记下片段（`lyric-19`）和行号（`#71`；整首歌的行号），钉成最朴素的样子（`decor=` 后面不写 = 不要装饰；几句可以一起钉：
`--line 69 --line 71`）：
```sh
ave lyric pin film.json --clip lyric-19 --line 71 layout=center enter=fadeStagger exit=blur decor=
ave frame film.json --time 3:50 -o out/t.png
```
看 `out/t.png` 确认读得清。全部钉完 `apply` 一次（输出 `4 pinned lines found in film.json kept in storyboard.json
("lyricEngine.lines")`：钉的句子抄进分镜表，以后再 apply 也在；同一句唱几遍时带 `"nth"`），再按第 10 步出片、再看一遍
联系表。交付的自查表里写上钉了哪几句、为什么。自测里钉的 4 句：两句 `quote` 的退场 `sinkMask` 把字缩成一小条、一句
`trackOutWide` 退场把字拉散在亮天空上、一句打字入场的光标块落在云上。

## 常见失败

| 现象 | 原因 | 办法 |
|---|---|---|
| `draft` 把桥段 / 最后的副歌标错 | 后半首一样响 | 按歌词改 `part`（`03-storyboard.md` 第 2 节），`fill` |
| `apply` 说 `could not ask ave where the lyric shots end` | 脚本找不到 `ave` 命令 | 设 `AVE_CMD="node <ave 目录>/ave.mjs"` 再 apply |
| 读 film.json 报 `Unexpected token '/'` | film.json 是 JSONC（第一行是注释） | `node <skill>/scripts/jsonc.mjs film.json <字段路径>`；不要写脚本改 film.json |
| `check` 说某段太久不变 | 镜头太长或取景重复 | 切开那一行、换 `framing` |
| `check` 说字压在忙的地方 | 那个镜头没有够大的安静区 | 按它给的时间看图；换那个镜头的 `framing`（`sky` / `light`）或 `text`，`apply`；scenery 没量安静区就重跑 scenery |
| 一帧里两句叠在一起 | 引擎在一句的几个镜头之间做变形（`unify`） | 分镜默认已关；手动开过就把 `lyricEngine.unify` 改回 `false` |
| 字碎成方块 / 竖条 | 随机到了 `@readable` 之外的部件（手动放开过） | `ave lyric show --time` 查部件，从 `allow` 去掉或钉住那句（第 11 步） |
| `ave check out/film.mp4` 报 `saturated red flash` | 歌词引擎的大色块扫过画面 | 查部件、加进 `denyMore`（`@flashes` 已含常见的） |
| 歌词片段之间漏了一句 / 一句被截断 | 段落边界放在一句中间 | `check` 和 `validate` 会指出；把 `from` 放到那句开始前的小节线（弱起见 `03-storyboard.md`） |
| 片子没做完就停了 / 一直在等 | 前台跑长任务 | 渲染和 check 放后台，写日志，做别的事，结束再看 |
