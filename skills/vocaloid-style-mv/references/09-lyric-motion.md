# 歌词动效引擎（lyricMotion）：静止系的默认歌词

歌词动效片段由用户本机的歌词动效引擎（JIZURA，不属于 ave）排版、做动效：横竖排、强调放大、决め行、装饰、镜头。
分镜脚本（`03-storyboard.md`）已经按段落设好了它；这一章讲**看清它在做什么、不满意时怎么改**。下面每条命令都在
一首 4 分钟的歌上跑过。

## 1. 有没有引擎

```sh
ave doctor --no-browser
```
`ok   lyric motion engine: JIZURA 0.13.0 at …` = 有。没有：分镜用 `--text plain`（文字片段），跳过本章。

## 2. 分镜脚本写出来的歌词片段（看懂它）

每个有歌词的镜头一个片段，首尾相接，同一份歌词文件：
```jsonc
{ "id": "lyric-9", "type": "lyricMotion", "start": 103.933, "end": 117.567, "offset": 103.933, "range": "clip",
  "size": [960, 411.429], "position": [480, 200],
  "lyricsFile": "lyrics/mv.lrc", "look": "sunset", "seed": 15, "typeset": true, "unify": false, "beatSync": true,
  "allow": ["@readable"],
  "deny": ["@opaque", "@slates", "@3d", "@ui", "@flashes", "@still-mv", "effect:vhsRoll", …, "layout:bubble", …],
  "moods": ["emotional", "graphic", "pop", "editorial"], "schemes": "light-text",
  "fx": { "hud": "off", "flash": false, "density": 0.6, "decor": 0.5, "glitch": 0, "chroma": 0 },
  "filters": [{ "type": "dropShadow", "color": "#000000a0", "blur": 14, "offsetY": 2 }] }
```
| 字段 | 作用 | 为什么这样设 |
|---|---|---|
| `range: "clip"` + `offset` = `start` | 这个片段只放在它时间段里**开始**的句子，每句只属于一个片段 | 每个镜头换框、换风格，不截断、不重复 |
| `size` + `position` | 引擎的画面就是这个框（引擎的版面比例之一，宽至少半屏） | 框 = 这个镜头安静区里最大的一块：字不压窗、不压电线、不压人物 |
| `look` | 引擎的风格（字体、配色、倾向） | 安静段一种、副歌一种：换风格就是“副歌来了” |
| `allow: ["@readable"]` | 随机**只**从这些部件里挑（第 4 节） | 每一帧都一眼读得出：静止系的起点。要更花就自己放开 |
| `deny` | 随机挑部件时排除的东西（第 4 节） | 不盖画、不闪、不廉价、不把字打碎；`@readable` 之外再保险一层 |
| `unify: false` | 引擎的“统一感”模式关掉 | 开着时它把一句的几个镜头互相变形，变形的几帧里两种排法叠在一起（一首歌里 195 个镜头有 67 处） |
| `moods` | 只用带这些情绪标签的部件（第 6 节） | 安静段 calm / emotional / editorial |
| `schemes` | 只用深色字或浅色字的配色（第 5 节） | 跟镜头的 `text` 走 |
| `beatSync` | 部件跟拍子 | 用工程的拍子图（每一拍的真实时间） |
| `fx.flash: false`、`glitch` / `chroma` 为 0 | 引擎自己的闪、故障、色散 | 闪烁归后期统一管；字要读得清 |
| `filters` 阴影 | 整层字下面一层柔和阴影 | 亮天空上也读得清 |

这些值来自分镜表的 `lyricEngine`（`allow` / `deny` / `denyMore` / `fx` / `unify` / `lines`）：要改就改那里再 `apply`，不要改
film.json（下次 apply 会覆盖）。

## 3. 镜头检查器：这一帧是什么

```sh
ave lyric show film.json --time 48
```
```
00:48.000 (frame 1440) · clip "lyric-3" at 00:08.033 · line #17 "…" · shot 2 of 3
    shot 2/3  00:07.904–00:08.586  layout knRhythmCuts · enter cut · hold breathe · exit cut · decor plusGrid · treatment none · background none · camera push · effect trackingNoise  → morph
```
联系表里某一帧难看（字碎了、盖住了画、一块色幕），先用它查是哪个部件，再决定：排除它（第 4 节），或给这一句钉别的部件
（第 7 节）。看一个片段的全部句子：`ave lyric show film.json --clip lyric-3`；一句：`--line 17`（`#17` 是整首歌的行号）。

## 4. 白名单和黑名单：引擎能挑哪些部件

**白名单 `allow`**：随机只从这些部件里挑（只限它点到的类别，没点到的类别照旧）。静止系默认 `["@readable"]`：

```sh
ave list lyric-parts @readable
```
```
@readable — words readable at once in every frame: … (a still MV's default) (…): 34 parts in this engine, for "allow": ["@readable"]
  layout (2): center quote
  enter (9): fadeStagger blur blurStagger riseMask trackIn wipe slideL type tyLineWipe
  hold (6): still breathe drift float zoomSlow trackBreathe
  exit (5): blur riseOut sinkMask wipe trackOutWide
  decor (2): cropMarks rulerEdge
  …
```
它只留横排的 `center`（居中）和 `quote`（一对角括号里的一句）；整字淡入、模糊、擦除、平移的入场退场；安静的保持；
慢镜头；几种细线装饰；没有画面特效、背景、镜头间转场。故意不收的：竖排 `vcols`（把一句在几列里淡淡地重复）、
`tyBaseline` / `justified`（字小、或底下一层重复的字纹）、`tyFullTrack`（长句被拉成一整行细字，打字入场和擦除退场时
每个字各带一个色块 / 竖条）、装饰 `tyTextRule`（一条由这句的小字排成的线）。这些都是在整首歌的联系表里看出来、再逐个
钉在一句上确认过的。

想多一点变化，**明确地**放开：分镜表 `lyricEngine.allow` 改成 `["@readable", "layout:vcols"]`（加一个）或 `[]`（全部），
`apply`，然后**必须**重看联系表。只想某一句特别：钉住那一句（第 7 节），不用放开整首。

**黑名单 `deny`**：部件 id（`"slideL"`）、`"类别:模式"`（`"layout:kn*"`、`"effect:vhsRoll"`）、或命名列表：

| 列表 | 内容 |
|---|---|
| `@opaque` | 不透明卡片、底板、整屏色幕和整屏转场——会盖住下面的画（含 `curtain` 色幕、`crossBands` 警示胶带） |
| `@slates` | SCENE / CUT 字牌、REC、时间码、数据栏、新闻滚动条 `ticker` |
| `@3d` | 假 3D 立方体、圆柱、透视墙 |
| `@ui` | App / 网页界面：搜索栏、聊天、通知、进度条…… |
| `@flashes` | 整屏闪光特效、扫过画面的大色块（会让 `ave check` 的闪烁检查不过） |
| `@still-mv` | 静止系专用：在插画上显得廉价或把字打碎的部件——底板、胶带、标签、胶囊；被切开、拆开、叠放、重复、旋转、沿路径飞的字；盖住主角的巨字；计数器、日期、二维码、下三分之一字幕条；闪、烧、色调分离、变色的特效；碎裂、旋转、坠落、由碎片拼成的入场退场，拖影（`zoomFar`、`drift` 退场）。57 个，来自一次整首实做里逐个确认过的 38 项，再加上自测里看到的同类 |

```sh
ave list lyric-parts @still-mv
```
`@still-mv` 只给静止系用，其他列表的含义没变。白名单和黑名单同时写时，黑名单在白名单之上再排除。列表名只能用在
它那一边：`"allow": ["@still-mv"]` 会报错（`@still-mv` 是黑名单），反之亦然。

找部件：`ave list lyric-parts effect`（全部特效，带情绪标签）、`ave list lyric-parts --search wipe`。
自己发现新的“盖画 / 难看”的部件：把 `"类别:id"` 加进分镜表的 `lyricEngine.denyMore`，再 apply。

## 5. 深浅配色子集

每个风格有 2–4 套配色（字色 + 底色），引擎逐句切换。`"schemes": "light-text"` 只用浅色字的，`"dark-text"` 只用深色字的
（亮的画面：黎明、白天）。色板的 `text` 字段决定用哪个（`scene.json` 的 `palettes`），分镜脚本自动设。

没有某种配色的风格，`validate` 会说：
```
warning: tracks[4].clips[0].schemes: the style "crimson" has no colour scheme with dark text (0: text #FFFFFF on #C8103F (light text), …): the engine's own choice is kept — pick another "look", or give the text colour with "colors": { "fg": … }
```
→ 换一个 `look`。实测好用的组合：浅色字 `ocean`（安静）/ `sunset`（副歌）；深色字 `paper`（安静）/ `sumi`（副歌）。
`rouge`（红色胶囊底板）、`sakura`（整屏粉色幕）在插画上太抢，不用。

## 6. 情绪过滤

部件带情绪标签（`calm` `editorial` `emotional` `glitch` `graphic` `horror` `pop`，`ave list lyric-parts hold` 每行末尾）。
`"moods": ["calm", "emotional", "editorial"]` = 只从带其中之一的部件里挑。安静段用这三个；副歌加 `graphic` `pop`；
**不要**加 `glitch` / `horror`（除非歌就是那种气氛）。

## 7. 逐句钉部件

某一句难看或想特别处理：
```sh
ave lyric pin film.json --clip lyric-3 --line 17 layout=center enter=fadeStagger
ave lyric show film.json --clip lyric-3 --line 17
ave validate film.json
```
```
film.json: pinned layout=center enter=fadeStagger — line #17 of "lyric-3" (2 lines of the file changed)
#17  00:06.463–00:09.913  …  [lines[0]]
    shot 1/3  …  layout center* · enter fadeStagger* · hold noiseDrift · …
warning: tracks[4].clips[2].lines[0].enter: line #17 at 00:46.43 shot 2: the entrance "fadeStagger" is not shown: "unify" morphs the shot out of the one before
```
`*` = 钉住的。`validate` 会说钉的部件为什么没显示（例：开了 `unify` 时第 2、3 镜从前一镜变形过来，入场不显示）。
撤销：`ave lyric unpin film.json --clip lyric-3 --line 17`。先冻结一个满意的结果再改一句：`ave lyric pin film.json --clip lyric-3 --all`。

钉的内容写在片段的 `"lines"` 里。**之后再跑 `storyboard.mjs apply` 不会丢**：apply 先把 film.json 里所有片段的
`"lines"` 抄进分镜表的 `lyricEngine.lines`（输出 `2 pinned lines found in film.json kept in storyboard.json
("lyricEngine.lines")`），再按每句在哪个片段把它们写回去（同一句唱了几遍时，`"nth"` 指第几遍）。也可以直接在分镜表里
写：`"lyricEngine": { "lines": [{ "text": "<那一句>", "layout": "center", "enter": "fadeStagger" }] }`。不需要、也不要写补丁脚本。
最朴素、最稳的钉法：`layout=center enter=fadeStagger exit=blur decor=`。

## 8. 多风格分段

分镜脚本已经做了：每个有歌词的镜头一个片段，`"range": "clip"`，`offset` = 片段起点。手动加一段：在两个片段之间切开，
后一个片段的 `start` 放在**一句歌词开始前**（`ave lyric show` 列出每句的时间），`validate` 会说有没有句子被截断：
`line #3 "…" starts in this clip … but ends 1.50 s after it: lengthen the clip by that, or let the next clip start where the line starts`。
长间奏前的片段，脚本会把它截在最后一句结束处（否则引擎会在空档里放一张“间奏”字卡）。

## 9. 竖屏

```sh
node <skill>/scripts/vertical.mjs film.json -o vertical.json --title "<歌名>" --sub "<作者>"
ave validate vertical.json
ave frame vertical.json --at 3,50,120,200 --cols 4 --width 270 -o out/vertical.png
```
脚本把横版的歌词片段复制过来，改成 9:16 设计、`centerFree` + `"centerDir": "tb"`（字在上下两条带里，中间是横版画面
的带子；横版的框 `size` / `position` 去掉）。输出：`the film's 20 lyric engine clips laid out for 9:16 (bands above and below the picture)`。检查：字不压在中间
的带子上；`ave layout vertical.json --every 2`。
