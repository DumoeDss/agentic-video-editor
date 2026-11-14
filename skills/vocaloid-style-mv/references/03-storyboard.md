# 分镜表：一首歌的段落 → 取景、光、字

静止系的成败在这一步。一张画要撑四分钟，靠的是**每一段换一个看法**：换取景（同一张大图里的全景 / 中景 / 特写 /
天空 / 细节）、换光（色板随时间走）、换字的风格（主歌克制、副歌放开）。分镜表把这些写成一张小表，脚本把表变成工程。

## 1. 起草

```sh
node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json
```
输出（节选，一首 4 分钟的歌）：
```
  #   from    to      part         framing  move   palette  lyrics  look     first line
  1   0:00.0  0:01.3  intro        full     push   night    none    -
  2   0:01.3  0:15.6  verse        subject  push   night    motion  ocean    …
  4   0:26.2  0:40.4  pre          close    push   night    motion  ocean    …
  5   0:40.4  0:54.7  chorus       wide     drift  blue     motion  sunset   …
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
一个镜头里有两段，就把那一行复制一份、各改起止。然后：
```sh
node <skill>/scripts/storyboard.mjs fill storyboard.json
```
`fill` 按新的段落重填其余字段，并把长于 16 秒的镜头在中间的小节线切开。合格：表里每一行的 part 对、最长镜头 ≤ 16 秒、
没有 `WARNING`（镜头之间有空隙或重叠）。

## 3. 每个字段的默认值和理由（一般不用改）

| 字段 | 默认 | 理由 |
|---|---|---|
| `framing` | intro `full`；verse `subject` ↔ 题材自己的细节（`town` / `shore` / `road`）交替；pre `close`；chorus `wide` → `sky` → `light` → `full`；interlude `light` / `sky`；bridge `close` ↔ `subject`；last-chorus `full` → `sky` → `wide` → `light`；outro `wide` | 主歌离主角近（歌里的“我”在说话）；预副歌更近（紧张）；副歌拉开到天空（释放）；间奏看光（没有字，画面说话）；桥段最近最静；最后的副歌最宽 |
| `move` | 主歌、预副歌、桥段 `push`（慢慢推近）；副歌、间奏 `drift`（慢慢横移）；outro `pull`（慢慢拉远） | 推近 = 收紧，横移 = 舒展，拉远 = 告别 |
| `palette` | 第一个色板到第一次副歌前；中间的色板分给中段；最后一个色板从最后一次副歌开始 | 时间在走：夜 → 蓝调 → 黎明，最后一次副歌迎来光。换色板在副歌第一拍，交叉淡化一小节 |
| `particles` | 安静段 `calm`（少、慢）；副歌 `open`（多、亮）；预副歌和桥段没有 | 疏密：不是每段都撒东西 |
| `lyrics` | 有引擎 `motion`，没有用 `--text plain` | 引擎的文字 PV 远比文字片段好看 |
| `look` | 浅色字的画面：安静段 `ocean`、副歌 `sunset`；深色字的画面：安静段 `paper`、副歌 `sumi` | 换风格本身就告诉观众“副歌来了”；这几种在插画上实测好读、不盖画 |

`apply` 再固定做这些（不在表里）：
- 安静段的歌词放在主角两侧（`centerFree` + `lr`：中间留给人物）；副歌的字可以占满画面。
- 歌词引擎的随机部件排除盖画的、会闪的、把字打碎的、漫画对话框（`deny`: `@opaque` `@slates` `@3d` `@ui` `@flashes` + 几种故障特效 + `bubble`）；安静段只用
  calm / emotional / editorial 情绪的部件；色板说浅色字就只用浅字配色（`schemes`）；故障、色散调低；字下面一层柔和阴影。
- 副歌第一拍：镜头 0.7 秒拉开到副歌的取景 + 一次白闪；副歌里每个强拍轻推一下、色散跳一下。
- 主角在 `drawRate: 12` 的组里（一秒 12 张，手绘感），整张画 `lineBoil`；层与层之间视差（远的动得少、近的动得多）。
- 第一帧 = 封面（插画全景 + 大标题，不淡入），第一句之前离开；最后一句之后 4 秒：署名卡 + 淡出到色板最暗的颜色。
- 一个间奏前的歌词片段在它最后一句结束处截断（引擎会在长空档里自己放一张“间奏”字卡，不要）。

想改单个镜头：直接改那一行的字段（比如某个副歌用 `light` 取景、某句歌词用另一种 `look`），然后 `apply`。
**不要**再跑 `fill`（会把手改的字段重填）。

## 4. 生成工程

```sh
node <skill>/scripts/storyboard.mjs apply storyboard.json film.json
ave validate film.json
```
输出：`… 23 shots, 3 palettes (night → blue → dawn), 3 open parts, 8 lyric clips, film end 4:08.2`。`apply` 每次整份重写
`film.json` 的轨道（画面、粒子、调色、闪光、歌词、标题、质感、音乐），保留画布、拍子图、标记。所以：**要改就改
storyboard.json 再 apply**；对 film.json 的手改在下次 apply 时会丢。

`validate` 的 warning：`look "…" uses fonts that are not available here` 是正常的（引擎的字体本机没装，用 Noto 代替；
有字体文件可以按提示写 `fontMap`）。其他 warning 要处理。

## 5. 合格标准（第 9 步审片时逐条确认）

`node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json`：
```
PASS  the picture changes visibly at least every 20 s: longest unchanged stretch 14.0 s, from 0:01.5
PASS  the first frame is a picture (the cover), not black: first frame brightness 12 %, contrast 7.2 % (a picture: > 8 % and > 4 %)
PASS  the film ends on a fade (after its end card): last frame brightness 25 %, 3 s before 40 %
PASS  the choruses look different from the verses: mean difference 16.2 % (composition, light)
```
作对照：第一轮自测那支 65 秒、只有一个取景、底部小字幕的片子，三条都是 FAIL（最长不变 39.0 秒；首帧是黑的：
亮度 8 %、对比 3.6 %；硬切在副歌末尾：最后一帧和 3 秒前一样亮）。
（它把去掉歌词的画面按 1/8 大小渲一遍，4 分钟的歌约 30 秒。）任何一条 FAIL：按它给的时间去看那一段，通常是某个
镜头太长（切开）或两个相邻镜头用了同一个取景（换一个）。
