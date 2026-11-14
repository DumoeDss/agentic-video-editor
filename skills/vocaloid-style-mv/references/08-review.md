# 审片：硬性清单

审片是质量的主要来源。**做完必须审，至少两轮**（工程 → 改 → 成片 → 改）。每轮把下面的清单从头到尾过一遍，**每条写下
结论**（PASS / FAIL + 时间 + 改了什么），交付时把这张表交给用户。看图时打开图片本身看，不要只看命令说 ok。

## 1. 一轮审片跑什么（4 分钟的歌，本机约 3 分钟）

```sh
ave validate film.json
node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json
ave layout film.json --every 2 > out/layout.txt
ave frame film.json --at <每个镜头的中点>,<每段副歌第一拍后 0.3 秒>,0,<片尾前 1 秒> --cols 6 --width 320 -o out/shots.png
ave check film.json --no-flashes
ave audio film.json
```
每个镜头的中点：`node -e "const s=require('./storyboard.json').shots;console.log(s.map(x=>((x.from+x.to)/2).toFixed(1)).join(','))"`。
成片之后再：`ave frame out/film.mp4 --every 5 --width 320 --cols 6 -o out/review.png`、`ave check out/film.mp4`（全片闪烁）、
`ave audio out/film.mp4`。

## 2. 清单（可判定的条目；命令给出的数字就是判据）

| # | 条目 | 怎么判 | 合格 |
|---|---|---|---|
| 1 | 工程有效 | `ave validate` | `ok`，warning 只有“字体不在本机” |
| 2 | 画面一直在变 | `check` 第 1 行：最长不变的一段 | ≤ 20 秒（PASS） |
| 3 | 首帧是封面 | `check` 第 2 行 + `out/shots.png` 第一张 | PASS（亮度 > 8 % 且对比 > 4 %），且看得到插画 + 大标题 |
| 4 | 结尾收束 | `check` 第 3 行 + 最后一张 | PASS（最后一帧比 3 秒前暗 20 % 以上 = 淡出），且最后几秒是署名卡 |
| 5 | 副歌和主歌看得出不同 | `check` 第 4 行 + 联系表 | 差别 ≥ 5 %（PASS），且一眼分得出：取景、光、字的风格都不同 |
| 6 | 同一取景不连用 | `storyboard.json` | 相邻两个镜头的 `framing` 不同（间奏、outro 除外） |
| 7 | 字读得清 | `ave layout` 的 `hard to read` | 没有；有的话，每个时间点 `ave frame film.json --time <t> -o out/t.png` 原尺寸看：字的边缘和背后分得清就记“看过，可读”，分不清就改（见下表）。歌词引擎的层按整层的框量，常常误报，所以必须看图 |
| 8 | 字不压在密集的细节上 | `out/shots.png` 每张 | 字的背后数得出 3 个以上亮窗 / 电线 / 星点穿过笔画 → FAIL |
| 9 | 字够大 | `out/shots.png`（320 宽） | 主歌的字在 320 宽的图里看得清每个字（约 ≥ 10 px 高）；副歌更大 |
| 10 | 主角不被字盖住 | 主歌 / 桥段的镜头 | 人物的头和上身没有被字压住 |
| 11 | 副歌入口“打开” | 每段副歌第一拍后 0.3 秒那张 | 和前一张比：取景更宽、有白闪、字换了风格 |
| 12 | 时间在走 | 联系表从头到尾 | 色板按概念的顺序变（例：夜 → 蓝调 → 黎明），最后一次副歌在最后的时刻 |
| 13 | 闪烁安全 | `ave check out/film.mp4` | `flashes: ok`，每秒 ≤ 3 次，没有红闪 |
| 14 | 确定性 | `ave check film.json --no-flashes` | `ok: every frame … identical` |
| 15 | 响度 | `ave audio` | 约 −14 LUFS（−15 到 −13） |
| 16 | 署名 | 首帧、片尾 | 歌名、作者和用户给的一字不差 |

## 3. 不合格怎么改

| 现象 | 改法 |
|---|---|
| 某段太久不变（#2） | `storyboard.json` 里把那个镜头切成两行（各改起止），换一个 `framing`，`apply` |
| 首帧黑 / 没标题（#3） | `apply` 时 `--title` 有没有写；第一个镜头的 `framing` 用 `full` |
| 副歌和主歌差不多（#5） | 副歌的 `framing` 用 `wide` / `sky`，`look` 用另一种风格，`particles` 用 `open` |
| 字看不清（#7） | 换镜头的 `framing`（让字落在天空上）；深浅反了：色板的 `text`（`light` / `dark`）对不对；还不行，那一句用 `lines` 钉一个更简单的版式（`09-lyric-motion.md` 第 5 节） |
| 字压在窗格 / 电线上（#8） | 那个镜头换成 `sky` / `light` / `wide`；或用 `centerDir: "tb"`；或换一个窗少的色板 |
| 歌词引擎放出盖画的东西（卡片、色幕、滚动条、故障） | `ave lyric show film.json --time <t>` 看是哪个部件，把 `"类别:id"` 加进那个片段的 `deny`（脚本里的 `deny` 列表） |
| 闪烁超标（#13） | 闪光只在副歌第一拍；脉冲用 `downbeats` |
| 片尾多出空白 / 音乐被截 | `storyboard.json` 的 `end` 是音乐结束的秒数；片子比它多 4 秒（署名卡） |

## 4. 交付时写给用户的自查表（样式）

```
#2 画面变化   PASS  最长不变 14.0 s（0:01.5 起）
#7 可读性     PASS  ave layout 报 5 处；逐张看过，4 处可读（引擎整层框误报），0:48 一处模糊特效 → 已 deny vhsRoll
#8 字与细节   FAIL→改  0:08 字压在亮窗上 → 镜头 2 改为 sky
…
```
