# 审片：硬性清单

审片是质量的主要来源。**做完必须审，至少两轮**（工程 → 改 → 成片 → 改）。每轮把下面的清单从头到尾过一遍，**每条写下
结论**（PASS / FAIL + 时间 + 改了什么），交付时把这张表交给用户。看图时打开图片本身看，不要只看命令说 ok。

## 1. 一轮审片跑什么（4 分钟的歌，本机约 3 分钟；`check` 放后台）

```sh
ave validate film.json
node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json > out/check.txt 2>&1
ave layout film.json --every 2 > out/layout.txt
ave frame film.json --at <每个镜头的中点>,<每段副歌第一拍后 0.3 秒>,0,<片尾前 1 秒> --cols 6 --width 320 -o out/shots.png
ave check film.json --no-flashes
ave audio film.json
ave lyric fonts film.json > out/fonts.txt
ave lyric check film.json --sheet out/lines.png > out/lyric-check.txt
```
每个镜头的中点：`node -e "const s=require('./storyboard.json').shots;console.log(s.map(x=>((x.from+x.to)/2).toFixed(1)).join(','))"`
（`storyboard.json` 是普通 JSON，可以 `require`；film.json 不行，见 SKILL.md 的工具须知）。
成片之后（必做，`01-still-mv.md` 第 13 步）：`ave frame out/film.mp4 --every 5 --width 320 --cols 6 -o out/review.png` **打开看**、
`ave check out/film.mp4`（全片闪烁）、`ave audio out/film.mp4`。

## 2. 清单（可判定的条目；命令给出的数字就是判据）

| # | 条目 | 怎么判 | 合格 |
|---|---|---|---|
| 1 | 工程有效 | `ave validate` | `ok`，warning 只有“字体不在本机” |
| 2 | 画面一直在变 | `check` 第 1 行：最长不变的一段 | ≤ 20 秒（PASS） |
| 3 | 首帧是封面 | `check` 第 2 行 + `out/shots.png` 第一张 | PASS（亮度 > 8 % 且对比 > 4 %），且看得到插画 + 大标题 |
| 4 | 结尾收束 | `check` 第 3 行 + 最后一张 | PASS（最后一帧比 3 秒前暗 20 % 以上 = 淡出），且最后几秒是署名卡 |
| 5 | 副歌和主歌看得出不同 | `check` 第 4 行 + 联系表 | 差别 ≥ 5 %（PASS；量的是不带歌词的画面），且一眼分得出：取景、光、字的分量（字号、版式、动作）不同——字体和颜色是同一套 |
| 6 | 同一取景不连用 | `storyboard.json` | 相邻两个镜头的 `framing` 不同（间奏、outro 除外） |
| 7 | 字读得清 | `ave layout` 的 `hard to read` | 没有；有的话，每个时间点 `ave frame film.json --time <t> -o out/t.png` 原尺寸看：字的边缘和背后分得清就记“看过，可读”，分不清就改（见下表）。歌词引擎的层按整层的框量，常常误报，所以必须看图 |
| 8 | 小字没有淹在亮窗里 | `check` 的 `hint  words over busy or bright parts …`（提示，不判 FAIL）+ `out/shots.png` | 列出的每一帧都看过（`out/words-check/`）：大字、满版、文字卡压在画上是选择，记“看过，设计如此”；过渡帧记“看过，过渡”；小字的笔画被 3 个以上亮窗 / 电线穿过、认不出 → 钉那一句或那个镜头 `"place": "quiet"` |
| 8b | 没有真正读不出的句子 | `ave lyric check film.json --sheet out/lines.png`；`lines.png` 每一张 | `check` 列出的每一镜都处理了（钉别的部件，或把那个部件从那一段拿掉；有意保留的写明为什么）；`lines.png`（每镜中点一帧）里没有两句叠住、碎得认不出、小到看不见的。**`check` 看不见、只能看图的**：字被入场 / 效果在像素上切成条、撕开、压成一道色带（字形记录里字还是完整的，例：一句 1.6 秒的副歌，入场还没走完就被切成一条橙色）、整句模糊——`lines.png` 里每一张都对着这几种看，短句（2 秒以下）尤其看入场 |
| 8d | 选过（不是全量随机） | `storyboard.json` 的 `lyricEngine` | 每种段落都有方向（`parts.<段落>` 的候选池 / 情绪），是看过 `ave lyric try` 的联系表后写的；至少一处整屏文字卡（`"mode": "full"`）；没有一个“安全”白名单盖住全片 |
| 8g | 写的部件都抽得到 | `apply` 最后的 `random picks` 一段；`ave validate` | 没有 `ERROR`（某一类被滤空，引擎每个镜头都退回 `center` 之类）；每条 warning 看过：那个 id 是有意关掉的（`sets` / `deny` / `moods`），不是写错了地方（`09-lyric-motion.md` 第 6 节） |
| 8c | 没有句子被截断 | `check` 的 `no lyric line is cut where a lyric clip ends` | PASS；`note  pickup:` 是弱起，看一眼字是不是跟声音一起出来（`03-storyboard.md` 第 2 节） |
| 8e | 一句一个样子 | `check` 的 `note  lyric shots` 和两条 `hint`；`ave lyric show film.json` | 没有短于约 0.8 秒的镜头；没有一句在几种不相干的样子之间换（除非那一段明说了要快切）；有就：那一段回到 `"split": "line"`，或那一句写 `single` / `cuts`，或歌词里用 `/` 定切点（`09-lyric-motion.md` 第 8 节） |
| 8f | 字体是风格指定的 | `ave fonts --project film.json`；`ave validate` | 没有 `MISSING`；`validate` 没有 `uses fonts that are not available here`（有就 `ave fonts install --project film.json`；离线时在自查表里写明用了替代字体） |
| 8h | 一部片 | `check` 的 `one film`；`ave lyric fonts film.json` | PASS：实际画出来的字体家族 ≤ 3（HUD 等宽字不算）、一个歌词风格（第二风格只在写了 `styleWhy` 的段落，最多 2 段）、每个歌词片段同一组颜色。FAIL 列出的每一镜：钉别的版式（`ave lyric pin`），或把那个部件 deny（`@own-fonts`），或风格写回全片的；有意的例外写 `styleWhy`（`11-style.md` 第 8 节） |
| 8i | 整体风格（看图） | `out/lines.png`（每句一帧）**整张**看一遍，再和 `out/review.png` 对一下 | 像同一部片：字体是同一个声音（明朝就全是明朝，不在中间冒出毛笔、像素、圆体、手写）；颜色是同一组（强调色、叠影色不随段落换）；装饰的语言一致（不在一部安静的片子里突然出现票据、价签、拼贴字）。主歌和副歌的差别在字号、版式、取景和光上。不像的那几张记下时间，`ave lyric show film.json --time <t>` 查部件，钉或 deny |
| 9 | 字够大、主歌副歌分得出 | `out/shots.png`（320 宽） | 主歌的字在 320 宽的图里看得清每个字（约 ≥ 10 px 高）；副歌明显更大 / 更满 / 更有冲击 |
| 10 | 主角不被字盖住 | 主歌 / 桥段的镜头 | 人物的头和上身没有被字压住 |
| 11 | 副歌入口“打开” | 每段副歌第一拍后 0.3 秒那张 | 和前一张比：取景更宽、有白闪、字更大 / 更满（字体和颜色不换） |
| 12 | 时间在走 | `check` 的 `time moves on`；联系表从头到尾 | PASS：每次换色板，前后两段画面的平均色 ΔE ≥ 20（CIELAB；它报出每一步的 ΔE 和亮度变化）；色板按概念的顺序变（例：夜 → 蓝调 → 黎明），最后一次副歌在最后的时刻 |
| 12b | 最后一句唱完才走 | `check` 的 `the last line is on screen until it is sung` | PASS：最后一句留到唱完（歌词的结束标记，没有就是音乐结束处）；FAIL 时照它说的做（重新 `apply`；或给歌词加结束标记 `[mm:ss.xx]-`） |
| 13 | 闪烁安全 | `ave check out/film.mp4` | `flashes: ok`，每秒 ≤ 3 次，没有红闪 |
| 14 | 确定性 | `ave check film.json --no-flashes` | `ok: every frame … identical` |
| 15 | 响度 | `ave audio out/film.mp4` 的 `output` 行 | 约 −14 LUFS（−15 到 −13）、true peak ≤ −1 dBTP（`07-delivery.md` 第 1 节） |
| 16 | 署名 | 首帧、片尾 | 歌名、作者和用户给的一字不差；封面的歌名大（约画面高度的 1/5）、在安静的地方 |
| 17 | 成片后处理真正读不出的句子（必做） | 成片联系表 | 挑出读不出的句子，`ave lyric show film.json --time <t>` 查片段、行号、部件，`ave lyric try … --line <n>` 看替代，`ave lyric pin …` 钉上，`apply`，确认帧，重渲；自查表里写钉了哪几句、为什么（`01-still-mv.md` 第 13 步）。实在没有，写“看过 50 张，没有” |

## 3. 不合格怎么改

| 现象 | 改法 |
|---|---|
| 某段太久不变（#2） | `storyboard.json` 里把那个镜头切成两行（各改起止），换一个 `framing`，`apply` |
| 首帧黑 / 没标题（#3） | `apply` 时 `--title` 有没有写；第一个镜头的 `framing` 用 `full` |
| 副歌和主歌差不多（#5） | 副歌的 `framing` 用 `wide` / `sky`，`particles` 用 `open`；副歌的候选池换大字 / 满版版式，`fx.motion` 高一点（不换 `look`、不换字体） |
| 一部片 FAIL：字体多了（#8h） | 列出的那几镜是哪个版式：`@own-fonts` 里的就 deny 这个名单（或那一个）；不在名单里的，钉别的版式；`fontRoles` 没钉就先钉（`11-style.md` 第 1 节） |
| 一部片 FAIL：风格多了 / 颜色不一（#8h） | 段落或镜头里的 `look` / `colors` 去掉（回到全片的）；真要第二风格，只留一两段并写 `styleWhy` |
| 字看不清（#7） | 深浅反了：镜头的 `text`（`light` / `dark`）对不对；还不行，`ave lyric try` 给那一句看几个版式，钉一个（`09-lyric-motion.md` 第 10 节） |
| 小字淹在窗格 / 电线里（#8） | 那一句钉一个大的版式；或那个镜头 `"engine": { "place": "quiet" }`（字放进安静区，`fill` 为它挑取景）；或换那个镜头的 `framing` |
| 两句叠在一起（#8b） | `ave lyric show --time` 查：某个版式自己的过渡（例 `knReflow`）——从那一段的候选池拿掉这一个；`→ morph`（开了 `unify`）——见 `09-lyric-motion.md` 第 9 节 |
| 字碎得认不出、太小（#8b） | `ave lyric show --time` 查部件；退场 / 入场正在进行的一两帧不算；一直认不出就钉那一句（#17） |
| 全片像一堆无关的东西（票据、搜索栏、色块）（#8d） | 还没选：每段一个候选池（`09-lyric-motion.md` 第 2、6 节） |
| 主歌副歌分不出 / 全片一种字幕（#8d、#9） | 选得太窄：副歌的池换成大字 / 满版 / 图形类，加整屏文字卡 |
| 歌词引擎放出和这首歌无关的东西（某张卡片、色幕、滚动条） | `ave lyric show film.json --time <t>` 看是哪个部件，把这**一个** `"类别:id"` 加进那一段的 `deny`，`apply`——不要整类禁掉 |
| 闪烁超标（#13） | `ave lyric show --time <报的时间>` 查部件，加进 `deny`（`@flashes` 含常见的）；分镜自己的闪光只在副歌第一拍 |
| 片尾多出空白 / 音乐被截 | `storyboard.json` 的 `end` 是音乐结束的秒数；片子比它多 4 秒（署名卡） |
| 色板换了却看不出（#12 FAIL） | 两个色板太近：换一个更远的（`04-pictures.md` 的 ΔE 表），或自己调色板拉开亮度 / 冷暖（`--palette 色板.json`），重画 `art` 再 `apply` |
| `random picks` 报 ERROR（#8g） | 照消息做：那一段的 `allow` 全被 `sets` / `deny` / `moods` 滤掉了——打开那个部件包（`"sets": { "extra2": true }`）、从 `deny` / `moods` 里放出来，或换池子 |

## 4. 交付时写给用户的自查表（样式）

```
#2 画面变化   PASS  最长不变 14.0 s（0:01.5 起）
#7 可读性     PASS  ave layout 报 5 处；逐张看过，4 处可读（引擎整层框误报），0:48 一处模糊特效 → 已 deny vhsRoll
#8 字与细节   看过  hint 列了 31 / 109 帧：副歌大字、满版、文字卡压在楼上（设计如此）；没有小字淹在窗里的
#8b 读不出    FAIL→改  0:05、1:20、2:40 两句叠住，都是 knReflow → 从主歌、预副歌的池拿掉这一个
#8d 选过      主歌 10 个版式、副歌 19 个大字类（看过 try 联系表）；桥段开头、最后副歌决め行那一镜两处整屏文字卡
#8h 一部片    PASS  2 个家族（Noto Serif JP、Shippori Mincho B1；HUD 不算）、paper 一种风格、一组颜色；第一次 apply 是 5 个家族：#23、#41、#53 和风板子的毛笔，#16 等宽，#47 粗黑体标签 → deny @own-fonts、关和风包
#8i 整体风格  看过 lines.png 77 张：同一种明朝、同一组琥珀 / 青；副歌更大更满；一镜 “Loading” 进度条（UI 装饰）→ deny @ui
#13 闪烁      PASS  每秒最多 2 次；全片 deny 了 @flashes、effect:strobe、decor:lightLeak
#17 钉句子    4 句：#69 tile + 噪点背景成了灰块 → columnsBig；#23 衔接 tyGridCells 把两句叠住 → transition=none；
              #12、#29 版式自带的重复把字弄淡 → tySplitType。重渲后看过
…
```
