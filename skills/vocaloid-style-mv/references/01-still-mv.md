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
`left out` 是播放器塞进去的作者信息、空时间戳、结尾的 `-`：自动跳过。在 `lyrics/mv.lrc` 上加标记：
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
framings: full, wide, sky, light, subject, close, town
```
- **题材**（默认规则见 `02-taste.md` 第 1 节）：`dusk-city`（屋顶、城市、电线、栏杆边的人）、`night-sea`（月夜的海、
  栈桥尽头坐着的人和提灯、灯塔）、`summer-field`（夏天的田野、积雨云、乡间路、戴草帽的人、公交站）。
- **色板**：按第 5 步的时间顺序列 2–3 个（`--list` 列出每个题材有哪些）。同一个 `--seed` = 同一张画的不同时刻。
- **种子**：不满意构图就换 `--seed`（楼、云、人的位置都会变）。
- 每个色板都看一张预览。合格：一眼说得出时刻；主角清楚；光源柔和；天空有一大片安静的地方。

## 7. 分镜表（必做）

```sh
node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json
```
**对照歌词改 `part`**（`draft` 是按响度猜的，后半首常错），然后：
```sh
node <skill>/scripts/storyboard.mjs fill storyboard.json
```
怎么认段落、每个默认值的理由：`03-storyboard.md`。合格：每行的 part 对，`longest shot` ≤ 16 秒。

## 8. 生成工程

```sh
node <skill>/scripts/storyboard.mjs apply storyboard.json film.json
ave validate film.json
```
输出：
```
2 lyric clips end where their last line does (an instrumental part follows)
…\film.json: 23 shots, 3 palettes (night → blue → dawn), 3 open parts, 8 lyric clips, film end 4:08.2
ok: …\film.json — 1920x1080 @ 30 fps, 248.200s (7446 frames), 8 tracks, 59 clips in 12 group(s), 8 warning(s)
```
那 8 个 warning 都是 `look "…" uses fonts that are not available here`（引擎风格的字体本机没装，用 Noto 代替）：可以接受。

## 9. 审片（必做，至少两轮）

```sh
node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json
ave layout film.json --every 2 > out/layout.txt
ave frame film.json --at <每个镜头的中点> --cols 6 --width 320 -o out/shots.png
ave check film.json --no-flashes
ave audio film.json
```
逐条过 `08-review.md` 的清单，每条写结论。改：改 `storyboard.json`（或色板、种子）→ `apply` → 再审。

## 10. 出片

```sh
ave render film.json -o out/film.mp4
ave frame out/film.mp4 --every 5 --width 320 --cols 7 -o out/review.png
ave check out/film.mp4
ave audio out/film.mp4
```
4 分钟的 1080p，带歌词引擎，本机约 8 分半（`… 1920x1080 30fps 04:08.200 (7446 frames)  192.51 MB  in 498.85s`）。
`ave check out/film.mp4` 必须是 `flashes: ok`——不是就用 `ave lyric show film.json --time <时间>` 查是哪个部件，加进
`deny`（`09-lyric-motion.md` 第 4 节）再出片。分享码率、720p、竖版：`07-delivery.md`。

## 常见失败

| 现象 | 原因 | 办法 |
|---|---|---|
| `draft` 把桥段 / 最后的副歌标错 | 后半首一样响 | 按歌词改 `part`（`03-storyboard.md` 第 2 节），`fill` |
| `apply` 说 `could not ask ave where the lyric shots end` | 脚本找不到 `ave` 命令 | 设 `AVE_CMD="node <ave 目录>/ave.mjs"` 再 apply |
| `check` 说某段太久不变 | 镜头太长或取景重复 | 切开那一行、换 `framing` |
| `ave check out/film.mp4` 报 `saturated red flash` | 歌词引擎的大色块扫过画面 | 查部件、加进 `deny`（`@flashes` 已含常见的） |
| 字在亮天空上看不清 | 色板说浅色字，但那一块很亮 | 那个色板的 `text` 改 `dark`（scene.json 的 `palettes`，或主题文件），重新 `fill` + `apply` |
| 歌词片段之间漏了一句 / 一句被截断 | 段落边界放在一句中间 | `validate` 会指出；把 `from` 放到那句开始前的小节线 |
