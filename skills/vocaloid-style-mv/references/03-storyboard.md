# 分镜表：一首歌的段落 → 取景、光、字

一张画撑全曲的成败在这一步。一张画要撑四分钟，靠的是**每一段换一个看法**：换取景（同一张大图里的全景 / 中景 / 特写 /
天空 / 细节）、换光（色板随时间走）、换字的分量（主歌克制、副歌放开：版式、字号、动作——字体和颜色全片一套，
`11-style.md`）。分镜表把这些写成一张小表，脚本把表变成工程。

## 1. 起草

```sh
node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json
```
输出（节选，一首 4 分钟的歌）：
```
  #   from    to      part         framing  move   palette  lyrics  look     text   first line
  1   0:00.0  0:01.3  intro        full     push   night    none    -        -
  2   0:01.3  0:15.6  verse        sky      push   night    motion  gold     light  …
  4   0:26.2  0:40.4  pre          close    push   night    motion  gold     light  …
  5   0:40.4  0:54.7  chorus       sky      drift  blue     motion  gold     light  …
```
每行是一个镜头（约 8 小节，在段落线上切）。`draft` 按响度和亮度**猜** `part`：前半首通常对，后半首常常错（桥段和
最后的副歌一样响）。**你必须对照歌词改**。`look` 一列是那个镜头的歌词风格：全片一个（`lyricEngine.look`），`draft` 先写
模板的 `gold`、明朝三件套、琥珀色（`lyricEngine` 里的 `look` / `fontRoles` / `colors`），`01-still-mv.md` 第 9 步按歌定（`11-style.md`）。

## 2. 对照歌词改段落（决策点：按下面的规则，不要凭感觉）

把 `ave lrc check lyrics/mv.lrc --project film.json` 的时间列和表并排看：

| 段落 | 怎么认 | 例 |
|---|---|---|
| `intro` | 第一句歌词之前 | 0:00–第一句 |
| `verse`（主歌） | 叙事的句子，较安静；每次歌词不同 | |
| `pre`（预副歌） | 副歌前 4–8 小节的“爬坡”，常常每次歌词相同 | |
| `chorus`（副歌） | 全曲最响的段；**几次副歌的开头句式相同**（同样的前几个字、同样的节奏）；常含歌名里的词 | |
| `interlude`（间奏） | 两段歌词之间 ≥ 4 小节没有歌词 | |
| `bridge`（桥段） | 第二次副歌之后、最后一次副歌之前，和别处都不像的一段（可以很响） | |
| `last-chorus` | 最后一次副歌，加上它后面再唱的副歌 / 预副歌的反复，直到歌词结束 | |
| `outro` | 最后一句之后 | |

改法：在 `storyboard.json` 的 `shots` 里改 `part`；段落真正的起点不在镜头边界上时，改 `from` / `to`（前一行的
`to` = 后一行的 `from`，起点放在**那句歌词开始前的小节线**上——`analysis/song.json` 的 `downbeats` 是全部小节线）。
一个镜头里有两段，就把那一行复制一份、各改起止。

**拆一个镜头（例）**：第 15 行是 `2:30.7–2:39.5 bridge`，想让 2:30.7 开口的那一句单独成一镜（做整屏文字卡），在下一句
开始前的小节线 2:33.2 切开（`analysis/song.json` 的 `downbeats` 里找离那句开头最近、又在它之前的一个）：
```jsonc
// 拆之前
{ "from": 150.662, "to": 159.5, "part": "bridge", "framing": "close", "move": "push", "palette": "blue", "lyrics": "motion", "text": "light", "auto": { … } },
// 拆之后：复制成两行，改 from / to；新的一行只写 from / to / part（其余字段留空，fill 补上），想要的方向写进 engine
{ "from": 150.662, "to": 153.2, "part": "bridge", "engine": { "mode": "full" } },
{ "from": 153.2, "to": 159.5, "part": "bridge", "framing": "close", "move": "push", "palette": "blue", "lyrics": "motion", "text": "light", "auto": { … } },
```
`fill` 补上第一行的 `framing` / `move` / `palette` / `particles` / `lyrics` / `text`（它们是空的），第二行原样（字段还是
`fill` 当初填的，它照段落重算；你手改过的、带 `*` 的不动）；`lines` / `first` 是表里显示用的，也由 `fill` 重写。前一行的
`to` 必须等于后一行的 `from`（不等，`fill` 打出 `WARNING`）。

**弱起（pickup）**：一句歌词在小节线之前就开口（“あ / の日”的“あ”唱在上一小节的最后半拍），是常态，不是错。段落线
仍然放在**小节线**上（剪辑点落在拍子上），那句歌词算后一段的：脚本按“这句的中点唱在哪个镜头”分配句子，开头提前
不到一拍半的句子跟后一段走，它的歌词片段从这句开口前 0.2 秒开始（所以字比新画面早出现一点——这是对的，字跟着声音）。
怎么判断：`ave lrc check` 的 `beat (bar.beat, off)` 列，`bar.beat` 是 `x.4` 或 `x.3`（上一小节的最后一两拍）、下一句前没有
停顿的，就是弱起。`check --storyboard storyboard.json` 会逐条列出：
```
note  pickup: 2:29.8 "…" starts 0.81 s before the bridge at 2:30.7 — most of it is sung in the bridge: shown with it (a pickup)
```
**不要**为了弱起把段落线挪到小节中间；只有当一句的大半都唱在前一段时（`most of it is sung before`）才需要想一想：
那是前一段的尾句，不是弱起。真被截断的句子（片段边界切在一句中间）`check` 会报 FAIL（`no lyric line is cut`）。

然后：
```sh
node <skill>/scripts/storyboard.mjs fill storyboard.json
```
`fill` 按新的段落重填其余字段，并把长于 16 秒的镜头在中间的小节线切开。它记得自己填过什么（每行的 `auto`）：你之后
手改的字段（表里带 `*`）再跑 `fill` 也不动；`fill --force` 全部重填。合格：表里每一行的 part 对、最长镜头 ≤ 16 秒、
没有 `WARNING`（镜头之间有空隙或重叠）。

## 3. 每个字段的默认值和理由（一般不用改）

| 字段 | 默认 | 理由 |
|---|---|---|
| `framing` | intro `full`；verse `subject` ↔ 题材自己的细节（`town` / `shore` / `road`）交替；pre `close`；chorus `wide` → `sky` → `light` → `full`；interlude `light` / `sky`；bridge `close` ↔ `subject`；last-chorus `full` → `sky` → `wide` → `light`；outro `wide`；不用前一个镜头的取景。镜头写了 `"place": "quiet"`（字放进安静区）时：字放不进这个取景的安静区（< 85 %）就换段落的下一个取景，再试 `sky` / `wide` / `light` / `full` | 主歌离主角近（歌里的“我”在说话）；预副歌更近（紧张）；副歌拉开到天空（释放）；间奏看光（没有字，画面说话）；桥段最近最静；最后的副歌最宽 |
| `text` | 色板的 `text`（`light` / `dark`）先试；另一种字色的安静区更大就用另一种 | 黎明的画面上半亮下半暗：深色字放在亮天空上、浅色字放在暗楼上，挑地方大的那个 |
| `move` | 主歌、预副歌、桥段 `push`（慢慢推近）；副歌、间奏 `drift`（慢慢横移）；outro `pull`（慢慢拉远） | 推近 = 收紧，横移 = 舒展，拉远 = 告别 |
| `palette` | 第一个色板到第一次副歌前；中间的色板分给中段；最后一个色板从最后一次副歌开始 | 时间在走：夜 → 蓝调 → 黎明，最后一次副歌迎来光。换色板在副歌第一拍，交叉淡化一小节 |
| `particles` | 安静段 `calm`（少、慢）；副歌 `open`（多、亮）；预副歌和桥段没有 | 疏密：不是每段都撒东西 |
| `lyrics` | 有引擎 `motion`，没有用 `--text plain` | 引擎的文字 PV 远比文字片段好看 |
| `look` | **不按段落换**：全片一个（`lyricEngine.look`，模板写 `gold`）；`fill` 不再填它，旧分镜里 `fill` 填过的 `ocean` / `sunset` / `paper` / `sumi` 再跑 `fill` 时清掉（手改过的留下） | 一部片一个字体声音：副歌靠取景、光、粒子、字号和版式打开，不靠换字体（`11-style.md`）。`gold` 是单一明朝、深浅两种字色都有 |

`apply` 再固定做这些（不在表里）：
- **歌词**：每个有歌词的镜头一个歌词片段，引擎用整个画面，部件**全量**（引擎的七个部件包全开，1,715 个部件都可能被
  抽到）——除非分镜表的 `lyricEngine` 给了方向：全片的、每段的（`lyricEngine.parts.<段落>`）、每个镜头的（`engine`）：
  风格 `look` / `fontRoles` / `colors`（全片一处，段落和镜头按键继承；第二风格要写 `styleWhy`，`11-style.md`）、重复句
  `repeats`（默认 `"same"`：和第一次一样）、候选池 `allow`、`deny`、`moods`、部件包开关 `sets`（`{ "horror": false }`）、`schemes`、`fx`、`seed`、`unify`、`mode`（`"full"` =
  整屏文字卡）、`place`（`"quiet"` = 字放进安静区）、`backgrounds` / `cameras`。怎么挑、怎么写：
  `09-lyric-motion.md`。固定的只有：字叠在画上时配色跟镜头的 `text` 走（暗画面浅色字），字下面一层柔和阴影；引擎自己的
  全屏闪关着（闪烁由 `ave check` 统一管）；`typeset`（文字整列）开着。
- **一句一个镜头**：每个歌词片段 `"split": "line"`（一句一个镜头，从出现保持到唱完；歌词里的 `/` 处切开）和
  `"lineLook": "line"`（切开的几段同一个版式和背景）。某一段要引擎的快切：那一段写 `"split": "engine"` + `fx.density`
  （`09-lyric-motion.md` 第 8 节）。
- `"place": "quiet"` 的镜头：歌词片段放在那个镜头（取景 + 运镜之后）安静区里最大的框里（`size` / `position`，按引擎的
  版面比例 16:9 / 21:9 / 4:3 / 1:1 / 3:4 找，宽至少半屏；避开主角）；框里安静的部分不到 85 %，字下面垫一层柔和的暗晕
  （深色字垫亮晕，`scrims` 轨道）。不写就不框：满版、出血、整屏类版式原样用。
- `lines`：钉住的句子（`09-lyric-motion.md` 第 10 节）。
- 副歌第一拍：镜头 0.7 秒拉开到副歌的取景 + 一次白闪；副歌里每个强拍轻推一下、色散跳一下。
- 段落之间是硬切（在小节线上）；同一段里换取景是一小节的平移。前一个镜头的最后一句还没唱完（跨过小节线唱下来）时，
  这次平移**等到下一句出来**再开始（最多晚两小节）：画面在字换的时候动，不在一句中间动。`"place": "quiet"` 的镜头，
  `fill` 选取景时也把这些时间算进去（新镜头的字比画面早出来的那一下、上一句留到新画面里的那一段）。
- 主角在 `drawRate: 12` 的组里（一秒 12 张，手绘感），整张画 `lineBoil`；层与层之间视差（远的动得少、近的动得多）。
- 第一帧 = 封面（插画全景 + 大标题：歌名约占画面高度的 1/5，下面一条细线和作者名，放在第一个镜头最大的安静区里，
  字色同样挑安静区大的那种，不淡入），第一句之前离开；最后一句之后 4 秒：署名卡（同样的排法，小一号）+ 淡出到色板最暗的颜色。
- **最后一句留到唱完**：引擎自己按字数给最后一句一个长度（10 个字 2.5 秒），常常比真唱的短。`apply` 算出最后一句唱到
  哪里——歌词里最后一句后面的结束标记（`[04:07.39]-` 或只有时间的一行），没有就是分镜表的 `end`（音乐的声音停下处），
  最多到这句开口后 8 秒——让歌词片段一直开到那里，并告诉引擎（片段的 `"lastLineEnd"`）。`check` 的 `the last line is on
  screen until it is sung` 量它。`draft` 的 `end` 取 `ave beats` 的 `silent from`（声音停下），不是 `last loud sound`
  （最后一个响的音：尾句和尾音还在它后面）。
- 一个间奏前的歌词片段在它最后一句结束处截断（引擎会在长空档里自己放一张“间奏”字卡，不要）。

想改单个镜头：直接改那一行的字段（比如某个副歌用 `light` 取景、某个镜头用深色字），然后
`apply`。某个镜头的歌词要另一种风格：那一行的 `engine` 写 `"look"` 和 `"styleWhy"`（为什么），`check` 的 `one film` 会把它
列成声明过的例外。之后再跑 `fill` 也不会动它（表里带 `*`）；想回到默认值：删掉那个字段再 `fill`，或 `fill --force`（全部）。

## 4. 生成工程

```sh
node <skill>/scripts/storyboard.mjs apply storyboard.json film.json
ave validate film.json
```
输出：`… 23 shots, 3 palettes (night → blue → dawn), 3 open parts, 20 lyric clips, film end 4:08.2`。`apply` 每次整份重写
`film.json` 的轨道（画面、粒子、调色、闪光、歌词、晕、标题、质感、音乐），保留画布、拍子图、标记。所以：**要改就改
storyboard.json 再 apply**；对 film.json 的手改在下次 apply 时会丢——唯一的例外是 `ave lyric pin` 钉的句子：`apply` 先把
它们抄进分镜表的 `lyricEngine.lines`（输出 `1 pinned line found in film.json kept in storyboard.json`），再写回对应的片段。
不需要、也不要写补丁脚本去改 film.json。

**从旧工程起步时的钉子**：把整个旧工程拷到新目录再 `apply`，旧 film.json 歌词片段里的钉子也会被这样抄回分镜表——
这是上面那条规则的结果，不是 bug。不想要旧钉子，两种干净的做法：
```sh
node <skill>/scripts/storyboard.mjs apply storyboard.json film.json --no-import-pins   # 只用分镜表自己的 lyricEngine.lines
ave lyric unpin film.json --all                                                         # 或先清掉 film.json 全部歌词片段的钉子
```
（分镜表自己的 `lyricEngine.lines` / `applied` 里如果也有旧钉子，一起删掉。）`--no-import-pins` 也会丢掉你**这次**用
`ave lyric pin` 新钉的句子：`apply` 打出 `WARNING: N pinned lines of film.json … dropped now`，后面附上可以直接粘进
`lyricEngine.lines` 的 JSON。先收进分镜表：`node <skill>/scripts/storyboard.mjs pins film.json --merge storyboard.json`
（不加 `--merge` 只打印）。

`apply` 最后一段是 **random picks**：分镜表点名、引擎却永远抽不到的部件（`allow` 里被 `sets` / `deny` / `moods` 滤掉的，
逐个点名、说怎么打开）；某一类整个被滤空（引擎每个镜头都退回 `center` 之类）是 `ERROR`，片子不合格、`apply` 返回 1。
没有问题时只有一行 `random picks: every part the storyboard names can be drawn`。

`validate` 的 warning：`look "…" uses fonts that are not available here` 是正常的（引擎的字体本机没装，用 Noto 代替；
有字体文件可以按提示写 `fontMap`）。其他 warning 要处理。

## 5. 合格标准（01 第 11 步审片时逐条确认）

`node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json`：
```
PASS  the picture changes visibly at least every 20 s: longest unchanged stretch 14.5 s, from 0:01.5
PASS  the first frame is a picture (the cover), not black: first frame brightness 12 %, contrast 7.2 % (a picture: > 8 % and > 4 %)
PASS  the film ends on a fade (after its end card): last frame brightness 25 %, 3 s before 40 %
PASS  the choruses look different from the verses: mean difference 9.6 % of the picture without lyrics (composition, light — the lyric look does not count)
PASS  time moves on: every change of palette is another light: night → blue at 0:40.4: ΔE 25.7, brightness +16.3 L*; blue → dawn at 3:04.4: ΔE 37.7, brightness +26.7 L* (…)
PASS  no lyric line is cut where a lyric clip ends: none
PASS  the last line is on screen until it is sung: #75 "…" from 3:59.9 to 4:05.0, sung until 4:05.2 (the music's end)
PASS  one film: one type voice, one look, one set of colours: 2 font families (Noto Serif JP 51, Shippori Mincho B1 44; HUD IBM Plex Mono not counted; at most 3); look paper 77 shots; colours #FFA552 #39C6E0 #C8373A in every lyric clip
hint  words over busy or bright parts of the picture: 31 of 109 sampled frames have more than a third of their words there: 2:03.3 (78 %), 2:51.3 (69 %), … — look at those frames (out/words-check): a choice (big type, a card) is fine; small words lost on lit windows are not (pin that line, or "place": "quiet" for that shot)
note  pickup: …
```
`hint` 不是判决：`check` 每 2 秒把带字和不带字的画面各渲一张（1/4 大小），找出字的笔画，看笔画周围是不是忙的（亮窗、
电线、边缘）或和字一样亮，一帧里超过三分之一的字落在这种地方就列出来。字铺满画面、大字压在楼上、文字卡，都会被
列出——那是选择；要处理的只是小字淹在亮窗里、认不出的那种。带字的抽样帧在 `out/words-check/`。`--no-words` 跳过这条
（快一分钟）。
`the last line …`：“sung until” 后面括号里写着这个时间从哪来——取三者里**最早**的：歌词里最后一句后面的结束标记
（`the lyrics' end mark`）、分镜表的 `end`（`the music's end`：声音停下处）、这句开口后 8 秒（`8 s after it starts`）。结束标记
晚于音乐结束（播放器的结束标记常常晚一两秒）时取音乐结束，括号里写 `the music's end (the lyrics' end mark is later)`——片子
不会为了一个标记跑到音乐之后。
`the choruses look different …`：量的是**不带歌词的画面**（取景、光），和歌词换不换风格无关——副歌不需要换字体。
`one film`：让引擎把每个歌词镜头在中点和离场前各画一次（`ave lyric fonts`），数实际画出来的字体家族（HUD 等宽字不算，
≤ 3）、歌词风格（一个；第二个只在写了 `styleWhy` 的段落 / 镜头，最多 2 个段落）、颜色（每个片段同一组）；FAIL 时逐个列出
哪一镜（时间、片段、段落、版式）多用了哪个字体或风格。判据和改法：`11-style.md` 第 8 节。`--no-fonts` 跳过这条。
`time moves on`：每次换色板，前后两段画面的平均色（CIELAB，去掉交叉淡化）至少差 ΔE 20；FAIL = 两个色板在片子里看起来
是同一种光（例：旧的 `dusk-city` 色板在一整首片子里：夜 → 蓝调 14.0、蓝调 → 黎明 17.5），换更远的色板（`04-pictures.md` 的表）。`the last line …`：见第 3 节。
作对照：第一轮自测那支 65 秒、只有一个取景、底部小字幕的片子，三条都是 FAIL（最长不变 39.0 秒；首帧是黑的：
亮度 8 %、对比 3.6 %；硬切在副歌末尾：最后一帧和 3 秒前一样亮）。
（整套 4 分钟的歌约 2 分钟：放后台。）任何一条 FAIL：按它给的时间去看那一段，通常是某个镜头太长（切开）、两个
相邻镜头用了同一个取景（换一个）。

