# 一张画撑全曲：一步一步

一张分层的画撑一首歌：按段落换取景、随时间换光、字是画面的主角。这张画可以是程序画的（第 6 步的写法）、生成的、用户给的
（`04-pictures.md`），换来源只换第 6 步。多场景、以字为主的片子也从这里借步骤：工程、听歌、歌词、分镜、定风格、选部件、审片、
出片都一样。下面每一步的命令都实际跑过（一首 4 分 4 秒、约 135 BPM 的日语歌，整首）。路径都相对于工程文件夹；`ave` 没装成
全局命令就写 `node <ave 目录>/ave.mjs`，并设 `AVE_CMD="node <ave 目录>/ave.mjs"`（分镜脚本要调用 ave）。

## 0. 工具须知

- 工程文件（`film.json`、`vertical.json`）是 **JSONC**：第一行是 `//` 注释，可能有尾逗号——`JSON.parse` 会失败，也不要写补丁
  脚本改它（`storyboard.json`、`scene.json` 是普通 JSON）。读一个字段：`node <skill>/scripts/jsonc.mjs film.json markers.filmEnd`
  （点路径，数字是数组下标；不给路径 = 整份转成 JSON）；自己的脚本里 `import { readJsonc } from '<skill>/scripts/jsonc.mjs'`；
  看工程概况：`ave info film.json`。改工程：改 `storyboard.json` 再 `apply`；钉句子：`ave lyric pin`（第 13 步）。
- 长任务（`ave render` 整首 7–8 分钟、`storyboard.mjs check` 约 2 分钟）放到后台，输出写进日志；等的时候做别的，不要每隔几秒
  去读进度。进度行：`render 3360/7446 frames  18.6 fps  eta 220s`；结束那行：`… in 403.08s (1.62s per video second)`。

## 1. 检查机器

```sh
ave doctor --no-browser
```
看：`ok` 开头的行（Node、ffmpeg、Chrome），最后 `ready.`。`lyric motion engine: JIZURA … at …` 是 `ok` = 歌词用引擎
（默认）；不是 = 第 7 步 `draft` 加 `--text plain`。`optional:` 开头的是可选工具（Python、Blender、生图 CLI）：有没有都告诉
用户（`SKILL.md` 的盘点表），这条路缺了它们也走得完。
失败：`FAIL ffmpeg` → 装 ffmpeg 并放进 PATH；`FAIL` Chrome → 装 Chrome 或 Edge。

## 2. 建工程

```sh
ave init film.json --template still-mv
cp <用户的歌> media/song.mp3
cp <用户的歌词.lrc> lyrics/song.lrc
ave validate film.json
```
合格：`ok: …film.json — 1920x1080 @ 30 fps …`。歌不是 mp3 也行：复制成别的名字时，把 `music` 轨的 `src` 改成那个名字。
没有带时间的 LRC（只有文字，或只有歌）：先按 `10-music-and-lyrics.md` 第 8 节得到 LRC，**用户校对过**再放进 `lyrics/`。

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

写四行（写在工程旁的 `notes.md`）：
1. 这首歌在讲什么，一句话（例：“说出喜欢的东西有多可怕，又有多值得”）；
2. 画面的世界：地点 + 主角（例：“城市的屋顶，一个人靠着栏杆”）；
3. 时间怎么走（例：“夜 → 天快亮的蓝 → 黎明，最后一次副歌天亮”）；
4. 歌的气质，一个词组（例：“夜里的抒情，慢慢变亮”）——第 9 步按它定风格（`11-style.md` 第 4 节）。
规则和反例：`02-taste.md`。

## 6. 画插画（程序化插画；生成的图、用户的图见 `04-pictures.md`）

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
哪里是“忙的”（亮窗、电线、楼的边缘、星点、光源），写进 `scene.json` 的 `quiet`。它是**辅助信息**：分镜脚本用它挑字色
（浅字放暗处、深字放亮处）；某个镜头写了 `"place": "quiet"` 时，把那个镜头的字放进安静区；`check` 用它提示哪些帧的字
压在亮处。没有这一行（ave 或 ffmpeg 找不到）：设好 `AVE_CMD` 再跑一次 scenery。
- **题材**（默认规则见 `02-taste.md` 第 1 节）：`dusk-city`（屋顶、城市、电线、栏杆边的人）、`night-sea`（月夜的海、
  栈桥尽头坐着的人和提灯、灯塔）、`summer-field`（夏天的田野、积雨云、乡间路、戴草帽的人、公交站）。
- **色板**：按第 5 步的时间顺序列 2–3 个（`--list` 列出每个题材有哪些）。同一个 `--seed` = 同一张画的不同时刻。
- **种子**：不满意构图就换 `--seed`（楼、云、人的位置都会变）。
- 每个色板都看一张预览。合格：一眼说得出时刻；主角清楚；光源柔和；天空有一大片安静的地方。

## 7. 分镜表（必做）：draft → 改段落 → fill → 手改

```sh
node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json
```
**对照歌词改 `part`**（`draft` 是按响度猜的，后半首常错），段落起点不在镜头边界上就改 `from` / `to`（拆一个镜头的写法：
`03-storyboard.md` 第 2 节），然后（其余字段按段落重填，长于 16 秒的镜头自动切开）：
```sh
node <skill>/scripts/storyboard.mjs fill storyboard.json
```
```
  #   from    to      part         framing  move   palette  lyrics  look     text   first line
  2   0:01.3  0:15.6  verse        subject  push   night    motion  gold     light  …
  5   0:40.4  0:54.7  chorus       wide     drift  blue     motion  gold     light  …
  21  3:36.4  3:48.9  last-chorus  light*   drift  dawn     motion  gold     dark   …
  (* = changed by hand: fill keeps it; fill --force sets it again)
longest shot 14.3 s
```
`look` 一列是那个镜头的歌词风格：全片一个（分镜表的 `lyricEngine.look`，第 9 步定），`fill` 不按段落换。之后想换哪个镜头的
取景、字色，**直接改那个字段**。哪些步骤能重跑：

| 命令 | 能不能重跑 | 会动什么 |
|---|---|---|
| `draft` | 只跑一次 | 重写整个 `storyboard.json`（你改的都没了） |
| `fill` | 随时 | 只重填它自己上次填的字段（记在每行的 `auto` 里）；你改过的字段、`lyricEngine`、镜头的 `engine` 不动，表里带 `*`。`fill --force` = 全部重填 |
| `apply` | 随时 | 按分镜表整份重写 film.json 的轨道；`ave lyric pin` 钉的句子先抄回分镜表（第 13 步） |
| `check` | 随时 | 只读 |

怎么认段落、弱起句、每个默认值的理由：`03-storyboard.md`。合格：每行的 part 对，`longest shot` ≤ 16 秒。

## 8. 生成工程

```sh
node <skill>/scripts/storyboard.mjs apply storyboard.json film.json
ave validate film.json
```
输出：
```
2 lyric clips end where their last line does (an instrumental part follows)
…\film.json: 23 shots, 3 palettes (night → blue → dawn), 3 open parts, 20 lyric clips, film end 4:08.2
ok: …\film.json — 1920x1080 @ 30 fps, 248.200s (7446 frames), 8 tracks, 71 clips in 12 group(s), 20 warning(s)
```
字体：风格要的字体本机没有时，`validate` 会说 `look "…" uses fonts that are not available here … it is fetched from Google
Fonts (open fonts only) when the film is rendered or previewed`。先取来：
```sh
ave fonts install --project film.json
```
```
font "Dela Gothic One" fetched from https://raw.githubusercontent.com/google/fonts/main/ofl/delagothicone/ (OFL, 1 file, 2.4 MB) into …\.cache\fonts\delagothicone
font "Dela Gothic One": installed for this user in C:\Users\…\AppData\Local\Microsoft\Windows\Fonts
```
`--no-install`：只存进工具目录的字体库（`.cache/fonts/`），**不**装进当前用户的系统字体（不写 C 盘的用户字体目录和注册表）。
渲染、试看照样从字体库的文件读，片子一样；只是别的软件看不到这些字体。换一台机器要再取一次（渲染时会自动取）。
之后 `validate` 不再报字体（`ave fonts --project film.json` 每个都是 `from the font store` 或 `installed`）。只取开源字体
（OFL / Apache），带许可文本；离线就加 `--no-font-download`，那样会用替代字体（docs/fonts.md）。
合格：`ok`；warning 只有“字体只在本机有 / 引擎的字体不在本机”这一类；`apply` 最后一行是 `random picks: every part the
storyboard names can be drawn`。`apply` 随时可以重跑；拿旧工程做新片：`apply … --no-import-pins`（不把旧 film.json 的钉子抄回来，
`03-storyboard.md` 第 4 节）。
每个有歌词的镜头一个歌词片段，引擎用整个画面，部件全量随机（七个部件包全开，1,715 个部件）——**这是起点**：`ave frame film.json --every 5 --width 320
--cols 6 -o out/baseline.png` 看一眼，会看到好看的大字，也会看到票据、搜索栏、整屏色块这些和这首歌无关的东西。下两步选。

## 9. 定风格（必做，在选部件之前）

细节在 `11-style.md`。一部片一个主风格、一套字体、一组颜色：
1. 按第 5 步写的歌的气质，从 `11-style.md` 第 4 节的起步配置挑一组（例：夜里的抒情 → `gold`、shippori / mincho /
   mincho_light、琥珀 accent + 青 / 朱叠影）。表只是起点，要在自己的画上比过才算数。
2. 在**自己的画**上比两三种风格（字体用各自风格的），再比两组字体：
   ```sh
   ave lyric try film.json --line 6 --parts layout:center --parts dropCap --parts huge --parts columnsBig --look gold --font-roles look -o out/style-gold.png
   ave lyric try film.json --line 6 --parts layout:center --parts dropCap --parts huge --parts columnsBig --look noir --font-roles look -o out/style-noir.png
   ave lyric try film.json --line 15 --parts layout:center --parts dropCap --parts huge --parts columnsBig --look gold --font-roles display=shippori,serif=mincho,body=mincho_light -o out/fonts-a.png
   ```
   主歌一句、副歌一句（暗画面和亮画面都看）。
3. 写进分镜表（全片一处）：
   ```jsonc
   "lyricEngine": { "look": "gold", "fontRoles": { "display": "shippori", "serif": "mincho", "body": "mincho_light" },
                    "colors": { "accent": "#FFA552", "ghostA": "#39C6E0", "ghostB": "#C8373A" }, "repeats": "same",
                    "deny": ["@flashes", "@own-fonts"], … }
   ```
   要第二风格：只给一两段，写 `"parts": { "pre": { "look": "noir", "styleWhy": "…" } }`（字体和颜色按键继承，不变）。
   **比较风格必须加 `--font-roles look`**：分镜钉了字体，不加它 `try` 用钉住的字体画，比的只是配色。重复的句子默认和第一次
   一样（`"repeats": "same"`，`11-style.md` 第 7 节）。
   `apply`；`notes.md` 里写一句为什么选它。合格：`ave lyric fonts film.json` 最后是 `≤ 3 families`、一个风格（第二风格只在
   写了 `styleWhy` 的段落）、`colours: … in every lyric clip`。

## 10. 选歌词的样子（必做）

细节在 `09-lyric-motion.md`。一首 4 分钟的歌的实际做法：

1. **气质**（写进 `notes.md`）：主歌——夜里一个人在讲，字安静、有排印感，不要背景图形；预副歌——加速；副歌——放开，
   大字、满版、图形、引擎的背景和大镜头都可以；桥段——换一口气，第一句做成整屏文字卡；最后的副歌——最大，决め行
   那一镜做成整屏文字卡。段落之间**不换字体和颜色**（第 9 步定好的），靠版式、字号、动作量拉开。
2. **试看**：主歌挑一句、副歌挑一句，各看 48 个随机版式，副歌再看一批大字类的入场 / 保持 / 退场：
   ```sh
   ave lyric try film.json --line 6 --parts layout --random 48 --seed 3 --measure -o out/try-verse-layout.png
   ave lyric try film.json --line 15 --parts layout --random 48 --seed 11 --measure -o out/try-chorus-layout.png
   ave lyric try film.json --line 15 --parts layout:huge --parts layout:columnsBig --parts layout:tyCropGiant --frames all -o out/try-chorus-big.png
   ```
   每张 48 个约 13 秒。打开看，记下适合的 id（例：主歌 `dropCap` `elastic` `xdSlowSpread` `tzHook` `xaBrace` `xbArcPoster`；
   副歌 `huge` `halftoneBig` `columnsBig` `tyCropGiant` `poster` `xdKaraoke` `panels` `tySquare` `tile` `xbDiagSplit`）。
3. **写进分镜表**：`lyricEngine.parts.verse` / `.chorus` / … 的 `allow`（候选池）、`moods`、`fx`（动作量）、`backgrounds`；整屏
   文字卡的镜头写 `"engine": { "mode": "full" }`（一首歌至少一处）；全片 `deny` 放会闪的（`@flashes` 等，见第 12 步）和第 9 步
   的 `@own-fonts`；这首歌不要的部件包写 `"sets": { "horror": false }`（09 第 3 节）。读不出的部件有实测名单：`@scramble`
   `@slow-reveal` `@count-in` `@occlude` `@smear` `@faint-copies`（09 第 7 节，每个说了多短的句子别用）——句子短、唱得快的段落
   把相应的名单加进那一段的 `deny`。分镜三层的 `allow` 按类别合并（09 第 6 节）。一句几个镜头：默认一句一镜（`"split": "line"`），
   长句或要打节奏的那句在歌词里写 `/`，副歌要逐词快切给那一段 `"split": "engine"` + `fx.density`（09 第 8 节）。
4. `fill`、`apply`、`ave frame film.json --every 5 …` 看联系表。乱的地方 `ave lyric show film.json --time <t>` 查部件：
   自测里 0:05、1:20、2:40 三处两句叠在一起，都是同一个版式 `knReflow`（竖横切换时上一句还在）——从主歌的候选池里拿掉
   这**一个**；4:00 一帧整屏洋红是 `panels` 版式的入场，保留（它是这一句的设计，闪烁检查也过了）。
   反模式：遇到乱的就整类禁掉、用一个“安全”白名单锁住全片。乱的那一句用 `ave lyric pin` 换掉，或把那**一个**部件加进那一段
   的 `deny`。

## 11. 审片（必做，至少两轮）

```sh
node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json > out/check.txt 2>&1
ave frame film.json --at <每个镜头的中点> --cols 6 --width 320 -o out/shots.png
ave check film.json --no-flashes
```
`check` 约 2 分钟（放后台；其中 `one film` 一条让引擎把每个歌词镜头画两次，看实际用了哪些字体）。逐条过 `08-review.md`
的清单，每条写结论：`check` 的画面多久变一次、首尾帧、副歌与主歌的差别、句子有没有被片段边界截断、`one film`、`time moves on`
（每次换色板 ΔE ≥ 20）、`the last line is on screen until it is sung`；`ave fonts --project film.json`（没有 MISSING）、
`ave lyric fonts film.json`（实际画了哪些字体、各占几镜）、`ave lyric check film.json --sheet out/lines.png`（每句能不能读；
`lines.png` 整张看一遍：字体、颜色、装饰像不像同一部片）、每个镜头一张联系表逐张看、`ave check`（闪烁）。改：改
`storyboard.json` → `apply` → 再审。

## 12. 出片（后台跑）

```sh
ave render film.json -o out/film.mp4 > out/render.log 2>&1
```
4 分 8 秒的 1080p，带歌词引擎，本机 380–495 秒（引擎的背景、镜头、效果用得多时在上限；`… 04:08.200 (7446 frames)  161.51 MB  in 403.08s (1.62s per video
second)`，约 18–20 帧 / 秒）。一般按“片长 × 1.5–2”估。**不要在前台等**：放到后台，日志里每几秒一行
`render 5025/7446 frames  18.5 fps  eta 131s`；等的时候做别的（自查表、竖版工程、`ave frame film.json` 看工程帧），结束后
再看日志最后两行（`EXIT 0` 或报错）。只想先看整体：`--preview`（一半大小，快几倍）；只重渲一段：`--from 1:50 --to 2:20`。

```sh
ave check out/film.mp4
ave audio out/film.mp4
```
`ave check out/film.mp4` 必须是 `flashes: ok`——不是就用 `ave lyric show film.json --time <报的时间>` 查是哪个部件，把它加进
分镜表 `lyricEngine.deny`（或那一段的 `deny`），`apply` 后再出片。响度看 `07-delivery.md` 第 1 节。

## 13. 看成片、处理真正读不出的句子、重渲（必做）

自动检查抓不全“这一帧读不出”。出片后：
```sh
ave frame out/film.mp4 --every 5 --width 320 --cols 6 -o out/review.png
```
**打开图看**。字大、字满、字压在画上、整屏文字卡都是选择；要处理的是**真正读不出**的：两句叠在一起、碎得认不出、
小到看不见、淹在亮窗里；还有不像这部片的几镜（突然冒出另一种字体、进度条之类的界面装饰、一闪而过的万花筒效果）。每一句：
```sh
ave lyric show film.json --time 3:40
```
```
03:40.000 (frame 6600) · clip "lyric-19" at 00:04.100 · line #69 "…" · shot 2 of 4
    shot 2/4  00:03.525–00:04.186  layout tile · enter stamp · hold jelly · exit tyBracketClose · decor brushStroke · …  → none
```
记下片段（`lyric-19`）和行号（`#69`；整首歌的行号），先看几个替代，再钉：
```sh
ave lyric try film.json --line 69 --parts layout:columnsBig --parts layout:huge --parts layout:tySquare --frames all -o out/t69.png
ave lyric pin film.json --clip lyric-19 --line 69 layout=columnsBig background=none
```
全部钉完 `apply` 一次（输出 `N pinned lines found in film.json kept in storyboard.json ("lyricEngine.lines")`：钉的句子抄进
分镜表，以后再 apply 也在；同一句唱几遍时带 `"nth"`），`ave frame film.json --time <t>` 确认，再按第 12 步出片、再看一遍
联系表。交付的自查表里写上钉了哪几句、为什么。钉一句只改这一句（和它再唱的那几次），别的句子不动；`pin` 和 `apply` 会说钉的
部件哪里没显示、为什么。下一句的进场被衔接盖住，要钉的是**上一句**的 `transition=none`（`09-lyric-motion.md` 第 10 节）。
分享码率、720p、竖版：`07-delivery.md`。

## 常见失败

| 现象 | 原因 | 办法 |
|---|---|---|
| `draft` 把桥段 / 最后的副歌标错 | 后半首一样响 | 按歌词改 `part`（`03-storyboard.md` 第 2 节），`fill` |
| `apply` 说 `could not ask ave where the lyric shots end` | 脚本找不到 `ave` 命令 | 设 `AVE_CMD="node <ave 目录>/ave.mjs"` 再 apply |
| 读 film.json 报 `Unexpected token '/'` | film.json 是 JSONC（第一行是注释） | `node <skill>/scripts/jsonc.mjs film.json <字段路径>`；不要写脚本改 film.json |
| `ave lrc check --project` 说 `(the project is 24 s long so far …)` | 还没跑 `ave beats --project`，工程还是模板的长度 | 不是错；跑完第 3 步就没了 |
| 全片看起来像一堆无关的东西（票据、搜索栏、色块） | 还没选：引擎全量随机 | 第 10 步：每段一个候选池 |
| 成片像几部片剪在一起：字体变来变去 | 段落换风格，每种风格又有 2–3 个候选字体、每镜随机抽 | 第 9 步：一个 `look`、`fontRoles` 各钉一个、一组 `colors`、`deny` 加 `@own-fonts`；`check` 的 `one film` 列出多出来的字体在哪几镜 |
| 渲染停在某一帧不动 | 某个渲染页没反应了（崩溃后没回来、内存不够） | 不会再一直挂着：半个停顿时限后那一批在新浏览器里重渲；整片 `--stall` 秒（默认 180）没有新帧就报 `render stopped: no frame reached the encoder … waiting for frame N` 并退出（非零）。再渲一次；同一帧又停，就 `--from` / `--to` 单渲那一段看报错 |
| `ave lyric fonts` 偶尔报 `(intermediate value).fonts is not a function` | 旧版本的 ave（更新前开着的编辑器 `ave preview`）还在用同一个缓存，改写了歌词引擎的入口 | 已修（入口按内容命名，各版本各用各的）；还见到就关掉旧的 `ave preview` 再跑 |
| 同一句副歌第二次出来换了个样子 | 引擎每次重新抽 | 分镜默认 `"repeats": "same"`（`11-style.md` 第 7 节）；旧分镜重新 `apply` 就有 |
| 全片都是一种字幕、主歌副歌分不出 | 选得太窄（一个“安全”白名单给了全片） | 每段一个池；副歌用大字 / 整屏类 |
| `check` 说某段太久不变 | 镜头太长或取景重复 | 切开那一行、换 `framing` |
| `check` 的 `hint` 列出字压在亮处的帧 | 字叠在亮窗 / 电线上 | 看那几帧：大字、文字卡是选择，留着；小字淹在窗里的，钉那一句，或那个镜头 `"engine": { "place": "quiet" }` |
| 一帧里两句叠在一起 | 某个版式自己的过渡，或开了 `unify` 的变形（`→ morph`） | `ave lyric show --time` 查；版式问题从那一段的池里拿掉那一个；变形见 `09-lyric-motion.md` 第 9 节 |
| `ave check out/film.mp4` 报闪烁 | 闪光效果、扫过画面的大色块 | 查部件、加进 `deny`（`@flashes` 含常见的） |
| 歌词片段之间漏了一句 / 一句被截断 | 段落边界放在一句中间 | `check` 和 `validate` 会指出；把 `from` 放到那句开始前的小节线（弱起见 `03-storyboard.md`） |
| 片子没做完就停了 / 一直在等 | 前台跑长任务 | 渲染和 check 放后台，写日志，做别的事，结束再看 |
| `check` 打出 `note: … exited with 0xC0000409 …; retried once` | 子进程（Node / Chrome）在 Windows 上退出时中止（libuv 的 `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`，退出码 0xC0000409），活通常已经做完 | 脚本自动重跑一次，不用管；连着两次才报错（`= 0xC0000409, twice`），再跑一遍那条命令 |
| `validate` 说 `uses fonts that are not available here` | 风格要的字体本机没有 | `ave fonts install --project film.json`（只取 Google Fonts 的开源字体，docs/fonts.md）：存进工具目录的字体库并**给当前用户装上**；只想存进字体库、不装进系统：加 `--no-install`（渲染照样从字体库的文件读，别的软件看不到这些字体）；离线时会用替代字体 |
| 联系表里某一句读不出，但不知道是哪一镜、哪个部件 | 每 5 秒一帧的联系表抽不到每句 | `ave lyric check film.json --sheet out/lines.png`：每句唱到一半和离场前各查一次，读不出的列出时间和部件；`lines.png` 每镜一帧（`09-lyric-motion.md` 第 10 节） |
| 一个段落的 `allow` 让全片限定的入场 / 退场不见了 | （旧版的合并：段落的 `allow` 整个盖掉全片的） | 现在按类别合并：段落只写版式就只换版式。要整个替换：那一段加 `"allowReplace": true`（09 第 6 节） |
| 黎明的画面上星光闪闪 | 粒子、插画、引擎装饰三处都可能出星星 | 已按色板处理（白天色板没有）：用新的 `scenery.mjs` 重画 `art`，再 `apply`（09 第 12 节） |
| 一句歌词在几种样子之间快速换、有半秒的镜头 | 那一段交给了引擎的切法（`"split": "engine"`）或歌词里 `/` 太多 | 回到默认 `"split": "line"`；或那一句写 `single`（`09-lyric-motion.md` 第 8 节） |
| `apply` 最后有 `random picks — … (1 error …)`，`apply` 返回 1 | 某一段的 `allow` 被 `sets` / `deny` / `moods` 滤空：引擎会每个镜头都退回 `center` | 照那条消息做：打开那个部件包、从 `deny` / `moods` 里放出来，或换池子（`09-lyric-motion.md` 第 6 节）；warning 逐条看是不是有意的 |
| 池子里写的版式在片子里一次都没出现 | 被情绪（`moods`）、部件包开关或 `deny` 滤掉了 | `apply` 的 `random picks` 一段会点名；`ave list lyric-parts layout --project film.json --clip <片段>` 看每个版式在那个片段里抽不抽得到 |
| 最后一句歌词还在唱，字已经没了 | 引擎按字数给最后一句的长度（10 个字 2.5 秒）；旧分镜的 `end` 是最后一个响的音，不是声音停下处 | 重新 `apply`（最后一句留到唱完）；`end` 改成 `ave beats` 的 `silent from`；`check` 的 `the last line …` 量它 |
| 拷来的旧工程 `apply` 后多出一堆钉子 | `apply` 把 film.json 里的钉子抄回分镜表（为了不丢 `ave lyric pin` 的结果） | `apply … --no-import-pins`，或先 `ave lyric unpin film.json --all`，再清掉分镜表里的旧 `lyricEngine.lines` / `applied` |
| 换了色板却几乎看不出（`time moves on` FAIL） | 两个色板太近（只是亮一点） | 换更远的色板（`04-pictures.md` 的 ΔE 表），或自己调色板拉开 |
