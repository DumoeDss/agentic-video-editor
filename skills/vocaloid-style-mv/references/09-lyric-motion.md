# 歌词动效引擎（lyricMotion）：选片

歌词动效片段由用户本机的歌词动效引擎（JIZURA，不属于 ave）排版、做动效。它有 1,715 个部件：版式 364、入场 251、
保持 102、退场 221、装饰 260、文字加工 122、背景 130、镜头 71、画面效果 138、镜头间衔接 56，分在几个**部件包**里（第 3 节）。
引擎自己的编辑器默认只开其中一部分（随机只抽得到 457 个）；**ave 的歌词片段默认全部打开：1,715 个都可能被抽到**。
这个体裁本来就是字做主角：整屏大字、文字卡、满版排印、引擎自带的背景 / 镜头 / 效果 / 衔接都是这个体裁的语言。**分镜脚本
默认把整个引擎交给你**，不替你禁任何东西；好看来自**挑**——在你自己的画、你自己的歌词上看过之后，给每一段一个候选池——
不是来自**禁**。

下面每条命令都在一首 4 分钟的歌上跑过。

## 1. 有没有引擎

```sh
ave doctor --no-browser
```
`ok   lyric motion engine: JIZURA 0.13.0 at …` = 有。没有：分镜用 `--text plain`（文字片段），跳过本章。

## 2. 流程（`01-still-mv.md` 第 9–13 步里的选片）

0. **风格先定**（01 第 9 步，`11-style.md`）：全片一个 `look`、`fontRoles` 各钉一个、一组 `colors`。下面选部件时**不再换字体**。
1. **定每段的气质**：主歌讲故事（安静、留白、字不大也行），预副歌在爬坡（加速、收紧），副歌放开（大、满、冲击），
   桥段换一口气（最空或最怪），最后的副歌最大，决め行一句占满整屏。写在 `notes.md` 里，一段一句话。
2. **用试看工具在自己的画上挑候选池**（第 4 节）：每段挑一句有代表性的歌词，把一批部件（一个类别、一个部件包、
   一个搜索词、随机 40 个）套上去看联系表，记下好看的 id。主要挑版式；副歌再挑入场 / 背景 / 镜头。
3. **写进分镜表**（第 6 节）：`lyricEngine.parts.<段落>` = 这一段的候选池、情绪、配色、种子；想要整屏文字卡的镜头
   写 `"engine": { "mode": "full" }`。`fill`、`apply`。
4. **渲、看联系表**：`ave frame film.json --every 5 --width 320 --cols 6 -o out/pass1.png`（工程直接出帧，几秒），
   满意了再整片渲染。
5. **对个别句子 pin 或 deny**：联系表里某一帧乱了，`ave lyric show film.json --time <t>` 查出是哪个部件：这一句换掉
   就 `ave lyric pin`；这个部件在这首歌里哪里都不想要，就把这**一个** id 加进那一段的 `deny`。

**反模式**（第三轮的教训，不要再做）：
- 遇到乱的就整类禁掉（“退场都换成淡出”“只留两种版式”）——全片会变成一种字幕，主歌副歌分不出来。
- 用白名单把全片锁成一个“安全”的小池子——安全了，也死了。`@readable` 只该是某一段的选择，不是全片的默认。
- 不看图，只按名字或标签挑。名字写着 Poster 的不一定适合你的画；`ave lyric try` 看过再写进分镜表。

## 3. 引擎里有什么（选的时候往哪里找）

**版式按家族**（id 前缀；`ave list lyric-parts layout --search <前缀>` 列出一家）：

| 家族 | 数量 | 是什么 | 常见用处 |
|---|---|---|---|
| 无前缀 | 153 | 基本的排法：居中、竖排、滚动、平铺、散开、环形、大字 `huge`、分栏大字 `columnsBig`、网点大字 `halftoneBig`、海报 `poster`、压扁 `condensed`、漫画分格 `panels` …… | 什么都有：主歌挑安静的，副歌挑大的 |
| `ty` | 20 | 排印：字样本、出框大字 `tyCropGiant`、大字挟み `tyKeySplit`、方形组 `tySquare`、断ち割り `tySplitType` | 有设计感的主歌、副歌的重音句 |
| `tz` | 15 | 排印的细节：钩组 `tzHook`、裁切 `tzZoomBox`、斜线分割、对齐样本 | 主歌、桥段 |
| `kn` | 14 | 动态排印：叠落 `knSlamStack`、跷跷板 `knSeesaw`、换位 `knSwapCenter`、扎进字里 | 预副歌、副歌（动作大） |
| `xa` | 30 | 纸和印刷物：票据、航空信、目录卡、索引 `xaThumbIndex`、制表 `xaTabStops`、引文 | 有物件感的段落 |
| `xb` | 30 | 几何图形：斜切二色 `xbDiagSplit`、图形透镜 `xbShapeLens`、箭头链、分割构成 `xbCompGrid`、渐变条 | 副歌（图形冲击） |
| `xc` | 30 | 器物和界面：播放器、自贩机、地图钉、文件夹、浏览器 | 题材合适才用（会把画变成另一个场景） |
| `xd` | 30 | 回声和重复：涨潮 `xdTide`、卡拉 OK 填色 `xdKaraoke`、循环错位、慢慢展开 | 主歌的余韵、副歌的反复 |
| `wz` | 15 | 和风器物：屏风、风铃、短册、提灯 | 和风题材 |
| `hr` / `hz` | 27 | 恐怖：手电、门缝、监视器、钥匙孔、雾窗 | 只给那种歌 |

其他类别：入场 / 退场里有整字淡入、模糊、擦除、平移，也有碎裂、旋转、坠落、拼合（带 `pieces` / `shatter` 标记）；
背景 130 个（满屏图形，`subtle` 的较安静）；镜头 71 个（`strong` 的是大动作：甩、震、冲进）；画面效果 138 个（`glitchy` 的
是故障类）；衔接 56 个（镜头之间：翻、推、擦、拼贴）。

**引擎自己的标记**（不是 ave 加的；`ave list lyric-parts --flag <标记>` 筛）：`busy`（本身就铺满画面的版式，引擎不在它
后面再放背景）、`subtle`（安静的背景 / 装饰）、`back`（画在字后面的装饰）、`strong`（大动作镜头）、`glitchy`（故障效果）、
`pieces` / `shatter`（拼合入场 / 碎裂退场）、`cursor`、`bar`、`safe`。**部件包**（`--pack`）：`layoutsA`–`D`、`typo`、`kinetic`、
`horror`、`x2layA`… 每个部件来自哪一包。**情绪**（`--mood`）：`calm` `editorial` `emotional`（安静一侧）、`pop` `graphic`
`glitch` `horror`（张扬一侧）。**占画面多少**（`--covers ">=30"`）：试看时加 `--measure` 量出来的（第 4 节），没量过的部件
没有这个数，不猜。

**部件包**（引擎的 sets；`ave list lyric-parts` 每行的 `[…]` 是它要的开关）：

| 包 | 开关 | 部件 | 是什么（版式的前缀） | ave 默认 | 引擎编辑器默认 |
|---|---|---|---|---|---|
| 基础 | —— | 356 | 第一版就有的（无前缀） | 开 | 开 |
| 追加分 | `extra` | 351 | 之后加的（无前缀） | 开 | 关 |
| 追加分2 | `extra2` | 642 | v0.12 加的：`xa` `xb` `xc` `xd`，以及 `tz` `kz` `hz` `wz`（这四家同时属于下面的包，两个开关都要开） | 开 | 关 |
| 文字PV系 | `typo` | 121 | 排印：`ty` `tz` | 开 | 开 |
| キネティック | `kinetic` | 122 | 动态排印：`kn` `kz` | 开 | 开 |
| ホラー | `horror` | 123 | 恐怖：`hr` `hz` | 开 | 关 |
| 和風 | `wa` | 102 | 和风器物、纹样（跨包的标记：`wz` 和一些无前缀的） | 开 | 开 |

引擎把追加分 / 追加分2 / ホラー默认关着，是它编辑器的取舍（第一次打开时和旧版一样；ホラー是题材），没有技术上的原因
（不分语言、不更慢）；ave 全开，由你按歌收窄。想关：分镜表 `lyricEngine` / 某一段 / 某个镜头写 `"sets": { "horror": false }`
（不是恐怖题材的歌，关掉 ホラー 是常见的选择——这是你的选择，不是默认）。钉的部件不管开关都会用。

**读序提醒**：`tySquare`（方形组）每次随机定横组还是竖组，三次里约有一次是竖组——字排成方块、从右往左一列一列读
（「夜の街を歩いてゆく」排成三列：右列 夜の街、中列 を歩い、左列 てゆく）。这是正确的日文竖排，但观众一眼按行读，会读成
「てを夜 / ゆ歩の / くい街」。`tySplitType`（断ち割り）是横排、把字横着劈开错位，读序不会乱。唱得快、要一眼读懂的句子
别用 `tySquare`（从那一段的池里去掉，或钉横排版式）；慢句、短语（3–6 字）用它没问题。
部件包全开以后，入场 / 退场里也多了一些“字本身在变”的：退场 `xhShuffle` 在最后约 0.7 秒把字序打乱（那几帧读起来像
乱码），入场 `tzCountSet` 先跳一串数字再落成字（一句只有 1 秒时，大半时间看到的是数字）。过渡里的几帧不算读不出；
短句上整句都在过渡里就算——那一段 `deny` 掉，或把那一句钉成别的入场 / 退场。挑的时候用 `ave lyric try … --frames all`
看入场、保持、退场三帧。

## 4. 试看工具：`ave lyric try`

一条命令：把一批部件套在**这首歌的插画和一句真实歌词**上，每个部件出一帧（或入场 / 保持 / 退场三帧），拼成带名字的
联系表。片子要先 `apply` 过（它用 film.json 里那一句所在的歌词片段：风格、配色、框）。

```sh
ave lyric try film.json --line 15 --parts layout --random 48 --seed 11 --measure -o out/try-chorus.png
```
```
…\out\try-chorus.png  (48 parts on line #15, 48 frames)
    1. layout:justified            版面 / Justified  covers 23 %
    3. layout:poster               ポスター / Poster  covers 35 %
   …
pin one: ave lyric pin film.json --clip lyric-4 --line 15 <category>=<id>   · or give a part pool to a section ("allow" / "deny")
done in 13.12s
```
48 个部件 13 秒。每张缩略图下面：序号、`类别:id`、量出的占画面比例、引擎的名字（日文 / 英文）。

| 选项 | 作用 |
|---|---|
| `--line 15` / `--line "那一句"` / `--time 0:40` | 哪一句（`ave lyric show` 的编号；或那一刻屏幕上的那句） |
| `--parts layout` | 一个类别的全部；`layout:ty*`（通配）、`huge`（一个 id）、`@opaque`（一个名单），可以写多次 |
| `--search` `--pack` `--set` `--mood` `--flag` `--covers` | 在选中的里面再筛（对 `--parts` 选中的**全部**生效） |
| `--random 48 --seed 3` | 从选中的里面随机抽 48 个（换 seed 换一批） |
| `--frames hold`（默认）/ `enter,hold,exit` / `all` | 每个部件一帧，或入场 / 保持 / 退场各一帧（挑入场、退场时用） |
| `--rest film`（默认）/ `plain` / `random` | 其他类别：照片子里这一句现在的样子 / 最朴素的 / 引擎随机 |
| `--look sunset` `--mode full` | 换一个风格试；`full` = 整屏文字卡的样子 |
| `--font-roles look` / `--font-roles display=shippori,serif=mincho,body=mincho_light` | 字体用风格自己的（比较风格时），或这三个（比较字体时）；默认用片段的 `fontRoles`（`11-style.md` 第 5 节） |
| `--measure` | 记下每个部件占画面多少（存进缓存，`ave list lyric-parts --covers` 用） |
| （默认）/ `--all-parts` | 默认只试这个片段的随机**抽得到**的部件：它的 `deny`、`sets`、`moods` 滤掉的不上表（输出一行 `left out N parts … (n in "deny"; n part set … off; …)`）；`allow` 不算——试的就是要不要放进池子。`--all-parts`：全都上表，抽不到的格子上写 `✕ not drawn at random here: <原因>` |

一张表最多 400 帧。看表时问三件事：**这个字在我的画上读得出吗；它像不像这首歌；它适合哪一段**。把适合的 id 记到那一段
的候选池里。例：主歌一句 `--parts layout --random 48` 里挑出的安静版式 `dropCap` `elastic` `xdSlowSpread` `tzHook` `xaBrace`
`xbArcPoster` `orbit` `xdCyclic` `tySplitType`；副歌一句里挑出的大字 `huge` `halftoneBig` `columnsBig` `tyCropGiant` `condensed`
`xdTide` `xbShapeLens` `poster` `xaTabStops` `xdKaraoke` `panels` `tySquare` `splitHalves` `tile` `xaThumbIndex` `xbDiagSplit`。
（其中 `orbit` `tySplitType` 在 `@own-fonts` 里——它们有时用风格的等宽字写歌词，钉了 `fontRoles` 的片子 deny 了这个名单就抽不到；
`xdCyclic` `tile` 在 `@faint-copies` 里。`apply` 的 `random picks` 会点名，从池里拿掉就好。）

## 5. 目录：`ave list lyric-parts`

```sh
ave list lyric-parts layout --pack typo            # 一个部件包
ave list lyric-parts layout --mood pop --flag busy  # 张扬、铺满画面的版式
ave list lyric-parts layout --covers ">=30"        # 量过的、占画面三成以上的
ave list lyric-parts huge                          # 一个部件：名字、包、标记、情绪、占画面多少
ave list lyric-parts layout --project film.json --clip lyric-3   # 这个片段里每个版式抽不抽得到，抽不到的说为什么
```
每行：id、引擎的名字（日 / 英 / 中）、`[部件包]`、情绪标签、（引擎的包文件、标记、占画面多少）。加 `--project`：每行再标
`random: yes` 或 `random: no — <原因>`（部件包关着 / 在 `deny` 里 / 不在 `allow` 里 / 不带 `moods` 的情绪）；不加 `--clip`
时给出“几个片段里抽得到”。

## 6. 写进分镜表：每一段的方向

```jsonc
"lyricEngine": {
  "deny": ["@flashes", "effect:strobe", "decor:lightLeak"],          // 全片：会闪的不要（ave check 的闪烁检查）
  "parts": {
    "verse":  { "allow": ["layout:dropCap", "layout:elastic", "layout:xdSlowSpread", "layout:tzHook", "layout:xaBrace"],
                "moods": ["calm", "editorial", "emotional"], "backgrounds": false },
    "chorus": { "allow": ["layout:huge", "layout:halftoneBig", "layout:columnsBig", "layout:tyCropGiant", "layout:poster", "layout:panels"],
                "moods": ["pop", "graphic", "emotional"] },
    "bridge": { "allow": ["layout:xbArcPoster", "layout:orbit"], "seed": 42 }
  },
  "lines": []
},
"shots": [ …, { "from": 150.662, "to": 159.5, "part": "bridge", …, "engine": { "mode": "full" } }, … ]
```
三层的顺序：全片的 `lyricEngine` → `lyricEngine.parts.<段落>` → 镜头自己的 `engine`。每个字段**怎么合并**不一样：

| 字段 | 作用 | 三层怎么合并 |
|---|---|---|
| `allow` | 随机只从这些部件里挑（只限点到的类别：只写了版式，入场等照旧全量） | **按类别**：后一层写到哪一类，就只替换那一类，其余类别继承前一层（全片限定了入场 / 退场 / 保持，副歌只写版式 → 副歌的版式换成自己的，入场 / 退场 / 保持仍是全片的）。前一层一条跨几类的（`@readable`、裸 id）只保留没被替换的那几类（`apply` 写成 `enter:@readable` …）。要整个替换：那一层加 `"allowReplace": true` |
| `deny` | 不要这些 | **加起来**（全片的 + 段落的 + 镜头的） |
| `moods` | 只用带这些情绪标签的部件——**也作用在 `allow` 上**：池里写了、不带这些情绪的抽不到（`apply` 会点名） | 后一层整个替换 |
| `sets` | 部件包开关，默认全开：`{ "extra2": false }` 关掉一个包（第 3 节） | 按键合并 |
| `schemes` | `"light-text"` / `"dark-text"` / `[索引]`；默认跟镜头的 `text`（亮画面深色字） | 后一层替换 |
| `fx` | 引擎的量（`motion` `glitch` `chroma` `decor` `density` `hud` `hideNo` …）；默认引擎的，只有它自己的全屏闪关着（`flash: false`） | 按键合并 |
| `look` | 歌词风格：全片一个（`11-style.md`）；段落 / 镜头自己的是例外，同时写 `styleWhy` | 后一层替换 |
| `fontRoles` `colors` | 字体角色（display / serif / body 各钉一个引擎字体）；强调色和叠影色（`accent` `ghostA` `ghostB`） | **按键合并**：段落只写 `{ "accent": … }`，字体和其余颜色沿用全片 |
| `repeats` | `"same"`（默认）：重复的句子和第一次一样（第 9 节）；`"engine"`：每次重新抽 | 后一层替换 |
| `styleWhy` | 这一段 / 这一镜为什么换风格（只给 `check` 的 `one film` 看，不进片段） | 段落或镜头上写 |
| `seed` `unify` `mode` `place` `split` `lineLook` `backgrounds` `cameras` `stars` | 换一组随机结果 / 统一感（第 9 节，默认关）/ `"layer"` 或 `"full"`（**整屏文字卡**）/ `"frame"` 或 `"quiet"`（字放进安静区）/ 切法（第 8 节）/ `false` = 不要引擎的背景图形、镜头只用慢推 / `true` = 白天色板上也要引擎的星星（默认关，第 12 节） | 后一层替换 |
| `centerFree` `centerDir` `lang` | 原样给片段（见 docs/lyric-motion.md） | 后一层替换 |

`fill` 不碰这些字段，`apply` 原样带进每个歌词片段，重跑不丢。

**名字**：分镜表里 `parts` 指**歌的段落**（`lyricEngine.parts.chorus`、镜头的 `part`）；部件包开关叫 `sets`。旧写法把部件包
开关也叫 `parts`（`"parts": { "extra2": true }`），在段落或镜头的方向里照样读作 `sets`，`lyricEngine.parts` 里的
`"extra2": true` 也读作全片的 `sets`（`apply` 会提示改写）。

**抽不到的会被点名**：`allow` 里写了、引擎却永远抽不到的部件——它的包被 `sets` 关了、它在 `deny` 里、它不带 `moods` 的
情绪——`ave validate`、`apply`、`ave lyric show`、`ave lyric try` 都逐个说出来（以 `random picks:` 开头：哪个 id、被什么滤掉、
怎么打开）。同一个 id、同一个原因出现在好几个片段（一个段落就是好几个片段）只说一次，后面跟 `[in 7 lyric clips: …]`；
`apply` 的汇总再按段落数（`7 clips (verse ×4, bridge ×3: …)`）。某一类被滤空（引擎每个镜头都退回 `center` / `cut` / `still` / `push`）是 **error**，片子不能渲染；只是某些镜头
因为那句太长、池里没有放得下的版式而退回 `center`，是 warning，并列出是哪几句。`apply` 把这些放在输出最后一段：
```
random picks — what the storyboard names that the lyric engine never draws (1 error, 2 warnings):
  ERROR lyric-4 (pre, 0:26.0) allow: random picks: no layout is left …
```

**整屏文字卡**：哪个镜头写 `"engine": { "mode": "full" }`，那个镜头的歌词由引擎接管整个画面（插画被盖住），下一个镜头
插画回来。只想让一句做卡：把那一行复制成两行、在那句前后的小节线上切开（`03-storyboard.md` 第 2 节），只给中间那行写 `mode`。
用在决め行、桥段开头、最后一次副歌的第一句——一首歌一两处，多了就不是卡了。

## 7. 名单（可选，按需用，不是默认）

| 名单 | 用在 | 是什么 | 什么时候可能想用 |
|---|---|---|---|
| `@readable` | `allow` | 横排 `center` / `quote`、整字的淡入模糊擦除平移、安静的保持、慢镜头、几种细线装饰；没有效果、背景、衔接（34 个） | 某一段要极安静、字很长、画很满时；不要给全片 |
| `@still-mv` | `deny` | 一次整首实做里在插画上显得廉价或把字打碎的 57 个：底板、胶带、标签；被切开、叠放、旋转、沿路径飞的字；盖住主角的巨字；计数器、二维码；烧、色调分离的效果；碎裂坠落的入场退场 | 某一段要克制、又不想一个个挑时的粗筛；它也删掉了一些在副歌里好看的（`huge` 就在里面） |
| `@opaque` | `deny` | 会盖住下面画面的卡片、底板、整屏转场（量出来的） | 某一段一定要看见画（主角的特写） |
| `@slates` | `deny` | SCENE / CUT 字牌、REC、时间码、数据栏、滚动条 | 不想要“拍摄现场”味道 |
| `@3d` | `deny` | 假 3D 立方体、圆柱、透视墙 | 平面插画风 |
| `@ui` | `deny` | 搜索栏、聊天、通知、进度条…… | 不是网络 / 手机题材的歌 |
| `@flashes` | `deny` | 整屏闪、扫过画面的大色块；含实测会出红闪的衔接 `knCornerSwing`、效果 `posterize` | `ave check out/film.mp4` 报闪烁时（建议全片都加：这是安全，不是口味） |
| `@stars` | `deny` | 夜空的星星和闪光：星星 / 闪烁装饰、星空背景、星芒效果 | 分镜在**白天色板**（黎明、白天）的镜头上**自动**加（第 12 节）；夜里不加 |
| `@own-fonts` | `deny` | **渲染实测**：钉了 `fontRoles` 之后仍用自己的字体写字的 56 个部件——歌词本身用毛笔（和风的板子 `wz*` `kakejiku` `tanzaku`）、手写（便签、信纸、明信片 `hz*` `hr*`）、像素（LED、掌机）、等宽（终端 `type`、小票、打孔卡、`knTypeSlam`、`orbit` 的外圈）、字样本 `typeSpecimen`、拼贴信 `ransom`；或者标签、数字用粗黑体（站牌、价签、票、警告牌） | 全片一个字体声音时（`11-style.md`，一般都加）；和风片子 display 钉成 `brush` 时，`wz*` 的毛笔正好是它，不用 deny 那几个 |

**会让字读不出的部件**——下面六个名单是**渲染实测**出来的，不是按名字猜：`scripts/lyric-readability.ts` 把每个入场 / 退场 /
保持 / 装饰 / 效果 / 衔接 / 版式钉在一句 10 个字、4 秒的歌词上（其余都是最朴素的），在它起作用的时刻让引擎画出来，用引擎自己
的字形记录（每个字画在哪、多大、多不透明）加画面比对（去掉字之后字框里的像素变不变）判断：字全不全、透明不透明、被不被盖、
顺序对不对。**不默认 deny**（全量原则不变）；某一段的句子短、或这一句必须一眼读懂时，把对应的名单加进那一段的 `deny`：

| 名单 | 实测是什么（数量） | 多短的句子别用 |
|---|---|---|
| `@scramble` | 字序打乱：离场前 0.1–0.55 秒把字打乱 / 聚拢 / 旋转 / 散落的退场（`xhShuffle` `xhGather` `collapse` …19 个）、乱序落入的入场（2）、把字摆乱的版式（`scatter` `noren` `xdAxisAlt` …6）（28） | 显示不到约 2 秒的句子；版式那 6 个：要按顺序读的句子 |
| `@slow-reveal` | 10 个字要 1.3 秒以上才出全的入场（逐字打出、迟到的上升、一个字一个字：`tyRetype` `tzCaretSet` `hzLateSnap` …）（14） | 显示时间短于“出全时间 + 1 秒”的（多为 2.3–3 秒以下）；字越多越慢 |
| `@count-in` | 先显示别的再落成字：数字跳动、乱码、翻牌（`odometer` `tzCountSet` `scramble` `splitFlap` `matrixRain`）（5） | 显示不到约 1.5 秒的句子 |
| `@occlude` | 镜头开头 0.05–0.35 秒把字所在的画面盖住 / 替换 / 挪开的画面效果（42）和衔接（10） | 显示不到约 1 秒的句子；一下就要打中的决め行 |
| `@smear` | 离场前 0.3–0.55 秒就把字打碎、模糊、烧掉、坠落、擦掉的退场（62）；一直让部分字淡 / 被盖住的保持和版式（11） | 显示不到约 2 秒的句子 |
| `@faint-copies` | 把同一句以差不多的大小再画几行、越来越淡的保持（`echoTrail` `xkDoubleVision` …4）和版式（`xdCyclic` `zoomRepeat` `tile` …20）：叠在画上那几行读不出 | 每个字都要读的地方；约 6 字以内的短语当纹理可以 |

```sh
ave list lyric-parts @still-mv
ave list lyric-parts @smear          # 实测名单：每个 id
```

## 8. 一句歌词几个镜头

引擎把每句歌词切成几个**镜头**（每个镜头一套版式、入场、退场……）。它的规则（`src/08_planner.js`）：先把一句分成词组
（歌词里写了 `/` 就按 `/`，否则按它自己的分词），镜头数 = 这句显示的时长 ÷ 每镜 1.3 秒（`fx.density` 0）到 0.5 秒
（density 1；引擎默认 0.55 约 0.86 秒），最多一个词组一个镜头；时长还有余时再加一个**整句重放镜头**（recap）。一首歌用
引擎默认切，平均一句三个镜头，有的只有半秒，而且每个镜头各自随机抽样子——一句话还没唱完就换了两三套不相干的样子。

**分镜脚本的默认**：每句一个镜头、一个样子，从出现保持到唱完（歌词片段 `"split": "line"`）；一句真被切开时（`/`、或你
打开了引擎的切法），这几段保持同一个版式和背景（`"lineLook": "line"`）。三个控制手段：

| 手段 | 写在哪 | 作用 |
|---|---|---|
| `/` | 歌词文件（`lyrics/mv.lrc`）：`風が少しだけ/冷たい夜に` | 这句在 `/` 处切成两镜（默认下唯一会切的情况）。长句、或想按词打节奏的那一句用它 |
| `single` / `cuts` / `starts` | 分镜表 `lyricEngine.lines`，或 `ave lyric pin film.json --clip <片段> --line <n> cuts=3 starts=0.8,1.9` | 某一句：一个镜头 / 正好 n 个（没有重放镜头）/ 第 2、3 镜从这句开始后第几秒起 |
| `split` + `fx.density` | 分镜表某一段：`"parts": { "chorus": { "split": "engine", "fx": { "density": 0.7 } } }` | 那一段交回引擎的切法：按时长切、逐词打点、会有重放镜头。副歌想要快节奏时用 |

- 重放镜头**在引擎里没有单独的开关**：`cuts`（任何数）、`single`、`"split": "line"` 都不会有它。
- 行尾 `!`：只有开着 `unify` 时才让这句成为一个大镜头（キメ）；默认 `"split": "line"` 下它本来就是一个镜头，`!` 只让它
  更强调。
- `"lineLook": "line"`：一句的几个镜头沿用第一镜的版式和背景（入场、退场、镜头运动仍各不相同），钉的部件优先。想让
  一句的几个镜头各自不同：那一段写 `"lineLook": "shot"`。也可以开 `unify`（引擎自己的连贯手法），但它会在镜头之间做
  变形，变形那几帧两套排法叠在一起（第 9 节），哪一处不好看就把那一处钉成 `transition=none`。
- 什么时候该切：一句很长（超过约 4 秒、或一行放不下）；副歌想按词打节奏；决め行想先一个词再整句。不该切：主歌讲述的
  句子、短句、唱得快的句子（一镜不到 0.8 秒就读不完）。

**怎么看**：`ave lyric show film.json` 列出每句的镜头（`shot 1/3 …`，重放镜头标着 `(recap: the whole line again)`）；
`storyboard.mjs check` 打出统计（`note  lyric shots: 75 lines in 79 shots (71 lines in one shot); the shortest 0.95 s`）和两条提示：
短于 0.8 秒的镜头、一句换了几种版式的句子。

## 9. 统一感（`unify`）和“变形时两句叠在一起”

上一轮一首歌里 195 个镜头有 67 处“变形”（`→ morph`），变形的那几帧两种排法叠在一起。查清楚了：**这是引擎的本意，
不是 ave 的驱动造成的**。引擎的统一感模式（`unify`，引擎默认关）在**同一句的几个镜头之间**以 40 % 的概率（反复出现的
句子 85 %）做一次 0.28–0.6 秒的变形：两个镜头共有的字从旧位置滑到新位置，旧镜头其余的字“融化”（下坠、膨胀、模糊着
消失），新镜头的字从模糊里凝出来（引擎源码 `src/08_planner.js` 的モーフ、`src/09_render.js` 的 `drawMorph`）。ave 没有改动
这段画法。在引擎自己的底色上它读作一个过渡；叠在插画上、字又大时，它看起来像两句压在一起。

所以：分镜脚本默认不开（和引擎一样）。想要统一感（决め行、段落调色板、粗细变化）就开 `"unify": true`，然后在
联系表里看变形那几帧：某一处变形不好看，`ave lyric show` 里那一镜的末尾写着 `→ morph`，把它钉成普通的切：
`ave lyric pin film.json --clip <片段> --line <n> --shot <那一镜> transition=none`。

**“重复的句子每次一样”和变形分开了**：引擎把它们绑在 `unify` 一个开关里（还有段落调色板、キメ、粗细渐变——粗细渐变用
Noto Sans / Serif JP 的可变字重画，不跟 `fontRoles`），分不开（引擎只读，不改）。ave 这一层另做了一个开关：歌词片段的
`"repeats": "same"`——同一句歌词再唱时，用引擎自己的“锁定一句”（`overrides[行].lock` + 第一次的镜头快照）把第一次的
样子锁上：镜头数、部件、参数、配色、点缀都一样；第一次在前面别的片段里也一样（片段按时间顺序，前面片段里第一次的样子
带到后面）；钉在第一次上的部件也算在后面那几次上。不开 `unify`，没有变形。**分镜脚本默认 `"repeats": "same"`**；某一段
要每次重新抽：那一段写 `"repeats": "engine"`。

## 10. 镜头检查器、逐句钉

```sh
ave lyric show film.json --time 3:40
```
```
03:40.000 (frame 6600) · clip "lyric-19" at 00:04.100 · line #69 "…" · shot 2 of 4
    shot 2/4  00:03.525–00:04.186  layout tile · enter stamp · hold jelly · exit tyLineFeed · decor brushStroke · treatment none · background noiseField · camera handheld · effect strobe  → none
```
联系表里某一帧难看，先查是哪个部件，再决定：这一句换掉（钉），或这个部件这一段都不要（加进那一段的 `deny`）。
看一个片段的全部句子：`ave lyric show film.json --clip lyric-3`；一句：`--line 17`（`#17` 是整首歌的行号）。

```sh
ave lyric pin film.json --clip lyric-19 --line 69 layout=columnsBig enter=stamp effect=none
ave lyric try film.json --line 69 --parts layout:columnsBig --frames all -o out/t.png    # 钉之前先看
```
**逐句检查能不能读**（每次出片前跑一次）：
```sh
ave lyric check film.json --sheet out/lines.png
```
每句（被 `/` 切开的就每一镜）在**唱到一半**和**离场开始前的最后一刻**各看一次——引擎自己的字形记录加画面比对：字有没有
全画出来（还没出全 / 已经走了）、透明不透明、有没有被不透明的东西盖住或碎到别处、出没出画、顺序对不对、是不是另一串字
（数字）、小不小。读不出的逐句列出时间和那一镜的部件：
```
#10  "…"  (clip lyric-2)  [layout tzHook · enter tzCountSet · hold wzFurin · exit cut]
    00:25.225 middle: 1 of 5 characters not drawn (yet / any more)
    00:25.620 before it leaves: reads
75 lines (77 shots) checked in 20 lyric clips: 71 shots read at both moments, 6 do not (above); 44 draw faint copies of their words around them (a note: the words themselves read)
```
在同一句周围画了几行更淡的副本（`@faint-copies` 那类）、或一份很小的说明小字（`1 smaller (captions)`）只记一笔 note，不算读不出。
它还量两种“字在但读不出”：**压扁**（字被压到不到自己宽度的一半高，或拉到 3.5 倍以上：`squashed`；分栏压窄的 `condensed` 只有
2–3 倍，不算）和**重影**（同样大、同样实的一份叠在字上、错开 12–60 % 个字：`doubled`）。它**看不见**的：入场 / 效果在像素上
把字切成条、撕开、模糊（字形记录里字是完整的）——这种只能看 `lines.png`（08 第 2 节 8b）。`--sheet` 每镜取中点一帧拼成联系表
（标着 `#行号 歌词`），比每 5 秒一帧的联系表更适合逐句看。读不出的那一句：钉别的部件，或把那个部件从那一段拿掉。

`*` = 钉住的；`validate` 会说钉的部件为什么没显示（例：`the layout "columnsBig" is not meant for 12 characters` = 那一句太长，
引擎照画，可能放不下——看帧决定）。钉的内容写在片段的 `"lines"` 里，**之后再跑 `apply` 不会丢**：apply 把 film.json 里
钉的、改钉的、`ave lyric unpin` 撤掉的都同步进分镜表的 `lyricEngine.lines`（输出 `… found in film.json kept in
storyboard.json` / `… unpinned in film.json … taken out of storyboard.json too`），再写回对应的片段（同一句唱几遍时 `"nth"`
指第几遍）。也可以直接在分镜表里加、改、删。分镜表里的 `lyricEngine.applied` 记着上一次 apply 写进去的样子（不要改），
apply 靠它分清是哪边改的。不需要、也不要写补丁脚本。`decor=`（空）= 不要装饰；写在分镜表 `lyricEngine.lines` 里是
`"decor": ""` 或 `"decor": []`，两种都行。

**钉一句只改这一句**（开着 `"repeats": "same"` 时连同它再唱的那几次）：别的句子抽到的部件不动——钉部件、给这一句自己的
`seed`、改它的镜头数（`cuts` / `single` / `starts`）都一样（后面的句子 ave 锁成不钉时的样子）。`ave lyric pin` 写完会打出这次
钉子带来的警告（`not as pinned (n):`），`apply` 也会（`pinned lines — not shown as pinned`）：钉的部件没显示出来，原因写在那里。
整片冻结——改一段的 `seed` / `deny` / `moods` / `look`、换引擎版本之前想留住现在每一句的样子：`ave lyric pin film.json --all`
（不写 `--clip`），再 `apply` 一次（钉子抄进分镜表）。只钉一句时用不着它。

**下一句的进场被衔接盖住**：`ave lyric show` 里一镜末尾的 `→ xqHalftone` 这类是**这一镜交给下一镜的衔接**
（`transitionOut`），它替换这一镜的退场和下一镜的进场，那 0.12–0.6 秒两镜叠在一起。所以下一句一出来就被盖住、钉它的
`enter` 也不显示时，要钉的是**上一句**：`ave lyric pin film.json --clip <片段> --line <上一句> transition=none`（`validate` 的
警告会写是哪一句）。**同一句里两镜之间**的衔接属于前一镜：行级的 `transitionOut`（`--line n transition=none`，不带 `--shot`）
只管这一句交给下一句的那一下，管不到句内两镜之间——这是写法上的规定，不是 bug（`validate` 会提醒：`between its own shots
the engine still joins …`）。句内要写 `--shot <前一镜> transition=none`，分镜表里是 `"shots": [{ "transitionOut": "none" }]`。
`exit=cut` 和 `transition=none` 钉在同一镜上两个都生效（以前 `exit=cut` 会被换回引擎抽的退场，`validate` 说
`the engine shows … instead of the exit "cut"`，已修）。

`apply --no-import-pins`（从旧工程起步时）不把 film.json 的钉子抄进分镜表——这时你刚用 `ave lyric pin` 钉的句子**也会被丢掉**，
`apply` 会打出 `WARNING: … dropped now`，后面附上可以直接粘进 `lyricEngine.lines` 的 JSON。先把它们收进分镜表再 apply：
`node <skill>/scripts/storyboard.mjs pins film.json --merge storyboard.json`（不加 `--merge` 只打印）。

## 11. 深浅配色、情绪

每个风格有 2–4 套配色（字色 + 底色），引擎逐句切换。字叠在画上时（`mode` 不是 `full`），分镜按镜头的 `text` 给
`"schemes": "light-text"`（暗画面）或 `"dark-text"`（亮画面）——这是读得出的前提，不是口味；整屏文字卡用引擎自己的配色。
没有某种配色的风格 `validate` 会说，换一个 `look`。

部件的情绪标签：`calm` `editorial` `emotional`（安静）、`pop` `graphic`（张扬）、`glitch` `horror`（特殊）。`"moods"` = 只从
带其中之一的部件里挑——给一段定气质最快的办法，比一个个挑粗，但不会把全片锁死。
`moods` 也作用在 `allow` 上：池里写了、却不带这些情绪的部件抽不到（实测：主歌池里的 `elastic`、`tySplitType` 是 pop /
graphic，主歌的情绪是 calm / editorial / emotional，两个都没出现过）——`apply` 的 `random picks` 会点名，二选一：从池里拿掉，
或给情绪加上。

## 12. 引擎自带的小字、HUD 和装饰：各自怎么关

不默认关（它们是这种片子的语言）；不想要哪一种，就在分镜表 `lyricEngine`（或某一段 / 某个镜头）的 `fx` 里写：

| 你看到的 | 是什么 | 怎么关 |
|---|---|---|
| 画面四角的标题、`REC`、计数器、取景框 | 引擎的 HUD 框（每个风格自己定开不开） | `"fx": { "hud": "off" }`（`"on"` 强制开；默认 `"auto"` 跟风格） |
| 版式和装饰附带的编号：`No.01`、`#03`、`LIVE 16`（`poster` 的抬头：一个词 + 这句的行号）、`128` | 装饰性的数字（字母很少、带数字的小字） | `"fx": { "hideNo": true }`（歌词里本来就有的数字照样显示） |
| `00:12.34`、`REC 1:05`、`DATE` 后面的时间 | 装饰性的时刻 | `"fx": { "hideTime": true }`（`DATE` 这几个字母本身不是数字，留下） |
| 字周围的小图形：括号、角标、星、线、胶带、印章…… | 装饰（decor 类部件，每个镜头 0–3 个） | 少一点：`"fx": { "decor": 0.2 }`（0 = 不加；它也决定文字加工和背景图形出现得多不多）；不要某一种：`deny` 那个 `decor:<id>` |
| 字后面满屏的图形（网点、条纹、格子） | 背景（background 类部件） | `"backgrounds": false`（分镜表）；或 `deny` 那一个 |
| `poster` 的黄色大圆盘、抬头那一行和细线；其他版式自带的框、格子、标签 | **版式自己的一部分**（不是装饰，开关管不到） | 那一句换版式（`ave lyric pin … layout=…`），或那一段 `deny` 这个版式 |
| 字数小字：`10 字`、`No.3 ／ 01:23.45 ／ 10字`、`10 GLYPHS`、`10 p. ; 21 cm.`、`10 / 24` | 版式自己画的“这句几个字”（查了引擎源码：`xaBrace`、`magazine`、`headlineDeck`、`dictionary`、`xaReceipt`、`xaCatalogCard`、`xaFormCombs`） | `hideNo` / `hideTime` **管不到**（它们只藏字母不超过 5 个、不含汉字假名的数字串；`10 字` 含汉字、`10 GLYPHS` 字母太多）。不要：那一段 `deny` 这几个版式，或钉别的版式 |
| 黎明 / 白天画面上的星星和闪光 | 三个来源：插画的星星（`scenery.mjs` 的色板）、分镜的粒子（`particles` 轨道）、引擎的星星装饰 / 星空背景 / 星芒效果 | 都已按色板处理：白天色板（`dawn`、`day`、`evening`）的插画没有星星；粒子用色板自己的（几粒暖色的尘，安静段落没有）；分镜给那几个镜头的歌词片段自动 `deny: ["@stars"]`。某一镜确实要星星：它的 `engine` 写 `"stars": true` |

查一帧里的东西是哪个部件：`ave lyric show film.json --time <t>`（第 10 节）——列出的 decor / background / layout 就是它。

## 13. 分段、竖屏、字体

字体：每个风格指定了自己的字体（Dela Gothic One、Zen Old Mincho、IBM Plex Mono……），每个角色 2–3 个候选、每镜随机抽；
钉 `fontRoles` 就只用你钉的（`11-style.md`）。成片**实际**画了哪些字体、各占几个镜头：`ave lyric fonts film.json`
（`ave fonts --project` 说的是风格**声明**要哪些、从哪来）。本机没有的会在渲染、试看时自动从
Google Fonts 取（只取开源字体），存进工具目录的字体库、给当前用户装上；先做一次：`ave fonts install --engine`（引擎
所有风格的字体），或 `ave fonts install --project film.json`（这部片用到的）；加 `--no-install` 只存进字体库、不装进系统
（渲染照样用，别的软件看不到）。`ave fonts --project film.json` 看每个字体
从哪来；`validate` 的 `uses fonts that are not available here` 说明还有缺的。离线：`--no-font-download`
（docs/fonts.md）。

### 分段、竖屏

分镜脚本已经做了：每个有歌词的镜头一个片段，`"range": "clip"`，`offset` = 片段起点；每句只属于一个片段。手动加一段：在
两个片段之间切开，后一个片段的 `start` 放在**一句歌词开始前**。长间奏前的片段，脚本会把它截在最后一句结束处。

```sh
node <skill>/scripts/vertical.mjs film.json -o vertical.json --title "<歌名>" --sub "<作者>"
ave validate vertical.json
ave frame vertical.json --at 3,50,120,200 --cols 4 --width 270 -o out/vertical.png
```
脚本把横版的歌词片段复制过来，改成 9:16 设计、`centerFree` + `"centerDir": "tb"`（字在上下两条带里，中间是横版画面的带子）。
检查：字不压在中间的带子上；`ave layout vertical.json --every 2`。
