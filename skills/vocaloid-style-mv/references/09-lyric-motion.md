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

每个段落组一个片段，首尾相接，同一份歌词文件：
```jsonc
{ "id": "lyric-3", "type": "lyricMotion", "start": 39.967, "end": 67.843, "offset": 39.967, "range": "clip",
  "lyricsFile": "lyrics/mv.lrc", "look": "sunset", "seed": 9, "typeset": true, "unify": true, "beatSync": true,
  "deny": ["@opaque", "@slates", "@3d", "@ui", "@flashes", "effect:vhsRoll", …, "layout:bubble", …],
  "moods": ["emotional", "graphic", "pop", "editorial"], "schemes": "light-text",
  "fx": { "hud": "off", "flash": false, "density": 0.65, "decor": 0.6, "glitch": 0.3, "chroma": 0.4 },
  "filters": [{ "type": "dropShadow", "color": "#000000a0", "blur": 14, "offsetY": 2 }] }
```
| 字段 | 作用 | 为什么这样设 |
|---|---|---|
| `range: "clip"` + `offset` = `start` | 这个片段只放在它时间段里**开始**的句子，每句只属于一个片段 | 一首歌分段换风格（多风格分段），不截断、不重复 |
| `look` | 引擎的风格（字体、配色、倾向） | 安静段一种、副歌一种：换风格就是“副歌来了” |
| `centerFree` + `centerDir: "lr"`（安静段） | 字只在左右两条带里，中间留空 | 中间是主角 |
| `deny` | 随机挑部件时排除的东西（第 4 节） | 不盖画、不闪、不把字打碎；也不要漫画对话框（`bubble`：抒情歌里像在开玩笑） |
| `moods` | 只用带这些情绪标签的部件（第 6 节） | 安静段 calm / emotional / editorial |
| `schemes` | 只用深色字或浅色字的配色（第 5 节） | 跟色板的明暗走 |
| `beatSync` | 部件跟拍子 | 用工程的拍子图（每一拍的真实时间） |
| `fx.flash: false`、`glitch` / `chroma` 低 | 引擎自己的闪、故障、色散 | 闪烁归后期统一管；字要读得清 |
| `filters` 阴影 | 整层字下面一层柔和阴影 | 亮天空上也读得清 |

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

## 4. 黑名单：不让引擎挑某些部件

`deny` 里写：部件 id（`"slideL"`）、`"类别:模式"`（`"layout:kn*"`、`"effect:vhsRoll"`）、或命名列表：

| 列表 | 内容 |
|---|---|
| `@opaque` | 不透明卡片、底板、整屏色幕和整屏转场——会盖住下面的画（含 `curtain` 色幕、`crossBands` 警示胶带） |
| `@slates` | SCENE / CUT 字牌、REC、时间码、数据栏、新闻滚动条 `ticker` |
| `@3d` | 假 3D 立方体、圆柱、透视墙 |
| `@ui` | App / 网页界面：搜索栏、聊天、通知、进度条…… |
| `@flashes` | 整屏闪光特效、扫过画面的大色块（会让 `ave check` 的闪烁检查不过） |

```sh
ave list lyric-parts @flashes
```
```
@flashes — screen flashes and blocks of colour swept across the frame (…): 9 parts in this engine, for "deny": ["@flashes"]
  enter (1): diagWipe
  exit (1): diagWipeOut
  effect (6): flash bloomFlash mirrorFlash panelWipe tzRuleFlash tzGridFlash
  transition (1): diagonalWipe
```
找部件：`ave list lyric-parts effect`（全部特效，带情绪标签）、`ave list lyric-parts --search wipe`。
发现新的“盖画”的部件：把 `"类别:id"` 加进 `storyboard.mjs` 里的 `deny` 列表（或直接加进 film.json 那个片段），再 apply。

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
`*` = 钉住的。`validate` 会说钉的部件为什么没显示（这里：`unify` 把第 2、3 镜从前一镜变形过来，入场不显示——正常）。
撤销：`ave lyric unpin film.json --clip lyric-3 --line 17`。先冻结一个满意的结果再改一句：`ave lyric pin film.json --clip lyric-3 --all`。
钉的内容写在片段的 `"lines"` 里；**再跑 `storyboard.mjs apply` 会重写歌词片段**，所以钉部件放在最后一步做，或把
`"lines"` 抄回来。常用部件：版式 `center`（居中）、`vcols`（竖排）；入场 `fadeStagger`（逐字淡入）。

## 8. 多风格分段

分镜脚本已经做了：每个段落组一个片段，`"range": "clip"`，`offset` = 片段起点。手动加一段：在两个片段之间切开，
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
的带子）。输出：`the film's 8 lyric engine clips laid out for 9:16 (bands above and below the picture)`。检查：字不压在中间
的带子上；`ave layout vertical.json --every 2`。
