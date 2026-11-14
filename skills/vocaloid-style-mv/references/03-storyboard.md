# 分镜表：一首歌的段落 → 取景、光、字

静止系的成败在这一步。一张画要撑四分钟，靠的是**每一段换一个看法**：换取景（同一张大图里的全景 / 中景 / 特写 /
天空 / 细节）、换光（色板随时间走）、换字的风格（主歌克制、副歌放开）。分镜表把这些写成一张小表，脚本把表变成工程。

## 1. 起草

```sh
node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json
```
输出（节选，一首 4 分钟的歌）：
```
  #   from    to      part         framing  move   palette  lyrics  look     text   first line
  1   0:00.0  0:01.3  intro        full     push   night    none    -        -
  2   0:01.3  0:15.6  verse        sky      push   night    motion  ocean    light  …
  4   0:26.2  0:40.4  pre          close    push   night    motion  ocean    light  …
  5   0:40.4  0:54.7  chorus       sky      drift  blue     motion  sunset   light  …
```
每行是一个镜头（约 8 小节，在段落线上切）。`draft` 按响度和亮度**猜** `part`：前半首通常对，后半首常常错（桥段和
最后的副歌一样响）。**你必须对照歌词改**。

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
| `framing` | 每段先试自己的：intro `full`；verse `subject` ↔ 题材自己的细节（`town` / `shore` / `road`）交替；pre `close`；chorus `wide` → `sky` → `light` → `full`；interlude `light` / `sky`；bridge `close` ↔ `subject`；last-chorus `full` → `sky` → `wide` → `light`；outro `wide`。**有歌词的镜头**：字放不进这个取景的安静区（< 85 %）就换段落的下一个取景，再试 `sky` / `wide` / `light` / `full`，不用前一个镜头的取景；都不够就用最安静的那个（`apply` 会垫一层晕） | 主歌离主角近（歌里的“我”在说话）；预副歌更近（紧张）；副歌拉开到天空（释放）；间奏看光（没有字，画面说话）；桥段最近最静；最后的副歌最宽。但**字读得清优先**：主角身后满是亮窗时，近景放不下字 |
| `text` | 色板的 `text`（`light` / `dark`）先试；另一种字色的安静区更大就用另一种 | 黎明的画面上半亮下半暗：深色字放在亮天空上、浅色字放在暗楼上，挑地方大的那个 |
| `move` | 主歌、预副歌、桥段 `push`（慢慢推近）；副歌、间奏 `drift`（慢慢横移）；outro `pull`（慢慢拉远） | 推近 = 收紧，横移 = 舒展，拉远 = 告别 |
| `palette` | 第一个色板到第一次副歌前；中间的色板分给中段；最后一个色板从最后一次副歌开始 | 时间在走：夜 → 蓝调 → 黎明，最后一次副歌迎来光。换色板在副歌第一拍，交叉淡化一小节 |
| `particles` | 安静段 `calm`（少、慢）；副歌 `open`（多、亮）；预副歌和桥段没有 | 疏密：不是每段都撒东西 |
| `lyrics` | 有引擎 `motion`，没有用 `--text plain` | 引擎的文字 PV 远比文字片段好看 |
| `look` | 浅色字（`text: light`）：安静段 `ocean`、副歌 `sunset`；深色字：安静段 `paper`、副歌 `sumi` | 换风格本身就告诉观众“副歌来了”；这几种在插画上实测好读、不盖画 |

`apply` 再固定做这些（不在表里）：
- **字的位置**：每个镜头的歌词片段放在那个镜头（取景 + 运镜之后）安静区里最大的框里（`size` / `position`，按引擎
  的版面比例 16:9 / 21:9 / 4:3 / 1:1 / 3:4 找，宽至少半屏；避开主角）。框里安静的部分不到 85 %：字下面垫一层柔和的
  暗晕（深色字垫亮晕，`scrims` 轨道）。
- **歌词引擎的部件范围**，来自分镜表的 `lyricEngine`（`draft` 写入默认值，可以改）：
  - `allow: ["@readable"]`——随机只从“每一帧都一眼可读”的部件里挑：横排的 `center` / `quote`，整字淡入、模糊、擦除、
    平移的入场退场，安静的保持，慢镜头，几种细线装饰；没有特效、背景、镜头间转场。`[]` = 不限。
  - `deny`：`@opaque` `@slates` `@3d` `@ui` `@flashes` `@still-mv`（在插画上廉价或把字打碎的部件）+ 几种故障特效 + 漫画对话框；
    `denyMore`：你自己加的（例 `"layout:quote"`）。
  - `unify: false`——开着时引擎会把一句的几个镜头互相变形，变形的那几帧两种排法叠在一起。
  - `lines`：钉住的句子（`09-lyric-motion.md` 第 7 节）。
  - 另外固定：安静段只用 calm / emotional / editorial 情绪的部件；字色跟 `text` 走（`schemes`）；故障、色散为 0；字下面一层柔和阴影。
- 副歌第一拍：镜头 0.7 秒拉开到副歌的取景 + 一次白闪；副歌里每个强拍轻推一下、色散跳一下。
- 段落之间是硬切（在小节线上）；同一段里换取景是一小节的平移。前一个镜头的最后一句还没唱完（跨过小节线唱下来）时，
  这次平移**等到下一句出来**再开始（最多晚两小节）：一句字从头到尾都待在它被安排的那块安静区上，不会被移动的画面
  带上电线或窗。`fill` 选取景时也把这些时间算进去（新镜头的字比画面早出来的那一下、上一句留到新画面里的那一段）。
- 主角在 `drawRate: 12` 的组里（一秒 12 张，手绘感），整张画 `lineBoil`；层与层之间视差（远的动得少、近的动得多）。
- 第一帧 = 封面（插画全景 + 大标题：歌名约占画面高度的 1/5，下面一条细线和作者名，放在第一个镜头最大的安静区里，
  字色同样挑安静区大的那种，不淡入），第一句之前离开；最后一句之后 4 秒：署名卡（同样的排法，小一号）+ 淡出到色板最暗的颜色。
- 一个间奏前的歌词片段在它最后一句结束处截断（引擎会在长空档里自己放一张“间奏”字卡，不要）。

想改单个镜头：直接改那一行的字段（比如某个副歌用 `light` 取景、某句歌词用另一种 `look`、某个镜头用深色字），然后
`apply`。之后再跑 `fill` 也不会动它（表里带 `*`）；想回到默认值：删掉那个字段再 `fill`，或 `fill --force`（全部）。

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

`validate` 的 warning：`look "…" uses fonts that are not available here` 是正常的（引擎的字体本机没装，用 Noto 代替；
有字体文件可以按提示写 `fontMap`）。其他 warning 要处理。

## 5. 合格标准（第 9 步审片时逐条确认）

`node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json`：
```
PASS  the picture changes visibly at least every 20 s: longest unchanged stretch 14.0 s, from 0:01.5
PASS  the first frame is a picture (the cover), not black: first frame brightness 12 %, contrast 7.2 % (a picture: > 8 % and > 4 %)
PASS  the film ends on a fade (after its end card): last frame brightness 25 %, 3 s before 40 %
PASS  the choruses look different from the verses: mean difference 12.8 % (composition, light)
PASS  the lyrics sit on quiet parts of the picture (not on lit windows, wires, edges, or on light behind light words): 1 of 100 sampled frames have more than a third of their words on busy or bright places: 1:17.3 (97 %) (allowed: 5)
PASS  no lyric line is cut where a lyric clip ends: none
note  pickup: …
```
后两条是第三轮加的：`check` 每 2 秒把带字和不带字的画面各渲一张（1/4 大小），找出字的笔画，看笔画周围是不是忙的
（亮窗、电线、边缘）或和字一样亮；一帧里超过三分之一的字落在这种地方就记下这一帧，被记下的帧超过 5 %（至少允许 1 帧）就 FAIL。
带字的抽样帧在 `out/words-check/`，按报的时间去看。镜头之间、字正在入场退场的那一两帧偶尔会被记下，
看过是过渡就记“看过，过渡帧”（上面那一帧是两个镜头之间、只剩一个括号的一瞬）。`--no-words` 跳过这条（快一分钟）。
作对照：第一轮自测那支 65 秒、只有一个取景、底部小字幕的片子，三条都是 FAIL（最长不变 39.0 秒；首帧是黑的：
亮度 8 %、对比 3.6 %；硬切在副歌末尾：最后一帧和 3 秒前一样亮）。
（整套 4 分钟的歌约 1.5 分钟：放后台。）任何一条 FAIL：按它给的时间去看那一段，通常是某个镜头太长（切开）、两个
相邻镜头用了同一个取景（换一个）、或那个镜头的取景没有放字的地方（换 `framing` 或 `text`）。

作对照（第三轮）：另一次实做整首时用了全部部件、字放在固定区域，同一条检查记下 48 / 109 帧（FAIL：主歌的字压在亮窗上）。
