---
name: vocaloid-style-mv
description: >-
  用 ave（JSON 工程驱动的视频剪辑工具）给一首歌做 V 家 / J-pop 风格的歌词 MV（文字 PV）：静止系（一张分层插画撑全曲：
  按段落换取景、随时间换光、字是画面的主角）、多场景手书风、带 3D 序列的完整版，交付 16:9 母版、分享码率、可选 9:16 竖版。
  输入只需要歌曲音频和 LRC 歌词；没有生图工具也能做（程序化矢量插画）。触发场景：用户给了一首歌（mp3/wav）和歌词，
  说“做个 MV / PV / 歌词视频 / 动态歌词 / 文字 PV / V家手书 / 给这首歌配个视频”，或日文“この曲のMVを作って /
  歌詞動画 / リリックビデオ / ボカロPV”，或英文 “make a lyric video / music video for this song”。
  不适用：剪辑已有实拍素材、合集混剪。
---

# V 家风格歌词 MV（用 ave 做）

你手里有：这个 skill 目录、`ave` 命令（`ave guide` 是它的总说明）、一首歌的音频、一份 LRC 歌词。目标：一支
**像样的文字 PV** —— 字是主角（大、是构图的一部分、主歌克制副歌放开），**一部片一个样子**（一种风格、一套字体、一组
颜色），画面每一段都在变（取景、光、色），每个剪辑点落在真实的拍 / 小节上，第一帧是设计过的封面，结尾有收束。

`<skill>` = 本文件所在目录。`ave` 没装成全局命令时写 `node <ave 目录>/ave.mjs …`，并设环境变量
`AVE_CMD="node <ave 目录>/ave.mjs"`（skill 的脚本靠它调用 ave）。

**工具须知（先读，省得踩坑）**
- ave 工程文件（`film.json`、`vertical.json`）是 **JSONC**：第一行就是 `//` 注释，还可能有尾逗号——`JSON.parse`
  会失败，也**不要**写补丁脚本去改它（`storyboard.json`、`scene.json` 是普通 JSON）。读一个字段：
  `node <skill>/scripts/jsonc.mjs film.json markers.filmEnd`（点路径，数字是数组下标；不给路径 = 整份转成 JSON）；自己的脚本里 `import { readJsonc } from '<skill>/scripts/jsonc.mjs'`；看工程概况：
  `ave info film.json`。改工程：改 `storyboard.json` 再 `apply`，选歌词部件见第 10 步，钉句子用 `ave lyric pin`（第 13 步）。
- 长任务（`ave render` 整首 7–8 分钟、`storyboard.mjs check` 约 1.5 分钟）**放到后台跑**，把输出写进日志文件；
  等的时候做别的（看工程帧、写自查表、准备竖版），不要空等、不要每隔几秒去读进度。进度在日志里：
  `render 3360/7446 frames  18.6 fps  eta 220s`；结束那行是 `… in 403.08s (1.62s per video second)`。

## 选体量（先定这个；拿不准就选静止系）

| 体量 | 什么时候选 | 文档 |
|---|---|---|
| **静止系**（默认） | 没有现成素材 / 没有生图工具 / 时间有限。它最稳，也最容易做得好看 | 本页 + `references/01-still-mv.md` |
| 多场景手书风 | 用户给了多张图，或同意用生图工具 | `references/05-multi-scene.md` |
| 带 3D 的完整版 | 多场景之上，本机有 Blender，间奏需要大场面 | `references/06-3d.md` |

## 静止系流程（每步：命令 → 看什么 → 合格标准；细节在 `references/01-still-mv.md`，按步骤编号对应）

1. **检查机器**：`ave doctor --no-browser`。合格：最后一行 `ready.`。看 `lyric motion engine` 那行：`ok` = 歌词用
   歌词动效引擎（默认，效果好得多）；没有 = 歌词用文字片段（第 7 步加 `--text plain`）。
2. **建工程**：空文件夹里 `ave init film.json --template still-mv`；用户的歌复制成 `media/song.mp3`，LRC 复制成
   `lyrics/song.lrc`。合格：`ave validate film.json` 是 `ok`。
3. **听歌**：`ave beats media/song.mp3 --project film.json --write analysis/song.json`。合格：`ave info film.json`
   里有 `beat map: … beats` 和 `@section2…`。
4. **读歌词**：`ave lrc check lyrics/song.lrc --project film.json`，`ave lrc clean lyrics/song.lrc -o lyrics/mv.lrc`，
   在 `mv.lrc` 上加标记：每段副歌 1–2 处 `*强调*`、每段副歌最多一行结尾 `!`（決め行）。合格：没有 `earlier than`
   （时间倒序）的 warning；`note: the project ends at …` 说明工程还没有歌的长度——先做第 3 步。
5. **定概念**：三行字——歌在讲什么、画面的世界（地点 + 时刻）、**时间怎么走**（例：夜 → 黎明）；再加一句**歌的气质**（夜的
   抒情、都市的冷、夏的明亮……，第 9 步按它定风格）。见 `references/02-taste.md`。
6. **画插画**：`node <skill>/scripts/scenery.mjs --list` 选题材；按第 5 步的时间顺序选 2–3 个色板：
   `node <skill>/scripts/scenery.mjs --theme <题材> --palettes <色板1>,<色板2>,<色板3> --seed <n> --out art`。
   看 `ave frame art/<色板>/preview.svg --time 0 -o out/art-<色板>.png`。合格：一眼说得出时刻和氛围；有主角（人物 /
   小物）；有光源；天空有一大片安静的地方；输出里有 `quiet areas measured`（每个色板的“安静区”图，分镜靠它放字）。
7. **分镜表（必做）**，顺序固定：**draft → 改段落 → fill → 手改 → apply**：
   `node <skill>/scripts/storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc --title "<歌名>" --artist "<作者>" -o storyboard.json`
   打印的表里 `part`（主歌 / 副歌……）是按响度**猜**的：对照歌词改 `storyboard.json` 里每行的 `part` 和起止时间，
   然后 `node <skill>/scripts/storyboard.mjs fill storyboard.json`（其余字段按段落重填，长于 16 秒的镜头自动切开）。
   之后想换哪个镜头的取景、字色，直接改那个字段——`fill` 以后再跑也**不会**覆盖你改过的字段（表里带 `*`），
   `fill --force` 才全部重填。`draft` 只跑一次（它重写整个文件）。怎么认段落、弱起句怎么算、怎么拆一个镜头、每个默认值
   的理由：`references/03-storyboard.md`。合格：表里每段名字对、最长镜头 ≤ 16 秒。
8. **生成工程**：`node <skill>/scripts/storyboard.mjs apply storyboard.json film.json`，再 `ave validate film.json`。
   字体：`ave fonts --project film.json` 看歌词风格要的字体从哪来，缺的 `ave fonts install --project film.json` 取来装上（`--no-install`：只存进工具的字体库、不装进系统，渲染照样用）
   （只取 Google Fonts 的开源字体；渲染时也会自动取；离线 `--no-font-download`，docs/fonts.md）。
   合格：`ok`；warning 只允许“字体只在本机有 / 引擎的字体不在本机”这一类；`apply` 最后一行是 `random picks: every part the
   storyboard names can be drawn`。此时歌词引擎是**全量**的（七个部件包全开，1,715 个部件随机）：这只是起点，下两步才是选。
   `apply` 随时可以重跑。旧工程拷过来做新片：`apply … --no-import-pins`（不把旧 film.json 的钉子抄回来，03 第 4 节）。
9. **定风格（必做，在选部件之前）**——`references/11-style.md`：一部片**一个**主风格（`look`）、**一套**字体（`fontRoles`：
   display / serif / body 各钉一个，全片字体家族 ≤ 3，HUD 等宽字不算）、**一组**强调色和叠影色（`colors`）；第二风格只给
   一两个段落、写明理由（`styleWhy`），字体和颜色照旧。按第 5 步写的歌的气质，从 11 第 4 节的起步配置挑一组（表只是起点），用
   `ave lyric try film.json --line <n> --parts … --look <风格> --font-roles look -o out/style-<风格>.png` 在**自己的画**上比两三种
   （11 第 5 节；**比较风格必须加 `--font-roles look`**：分镜钉了字体，不加它 `try` 用钉住的字体画，比的只是配色），定了写进分镜表的 `lyricEngine`（全片一处，段落和镜头按键继承），`deny` 加上 `@own-fonts`（自带字体的部件），
   `apply`。`notes.md` 里写一句为什么选它。重复的句子默认和第一次一样（`"repeats": "same"`，11 第 7 节）。
10. **选歌词的样子（必做，这是好不好看的关键）**——`references/09-lyric-motion.md`：
   - 定每段的气质（主歌讲述、预副歌爬坡、副歌放开、桥段换气、决め行整屏），一段一句话写进 `notes.md`；**不换字体**：段落
     之间靠版式、字号、动作量、取景、光拉开（11 第 6 节）；
   - 每段挑一句歌词，用试看工具在**自己的画**上看一批部件：
     `ave lyric try film.json --line <n> --parts layout --random 48 --measure -o out/try-<段落>.png`，打开看，记下好看的 id；
   - 写进分镜表：`lyricEngine.parts.<段落>` = 候选池（`allow`）、情绪（`moods`）、动作量（`fx`）、要不要背景 / 大镜头；副歌和决め行用大的、
     整屏的、有冲击的；想要**整屏文字卡**的镜头写 `"engine": { "mode": "full" }`（一首歌至少一处）；某个部件包这首歌不要
     （例：不是恐怖题材就关 ホラー）写 `"sets": { "horror": false }`（09 第 3 节）；`apply` 最后的 `random picks` 一段点名池里
     抽不到的 id，有 `ERROR` 必须改；
   - 读不出的部件：`@scramble` `@slow-reveal` `@count-in` `@occlude` `@smear` `@faint-copies` 是实测的名单（09 第 7 节，每个
     说了多短的句子别用）；某一段句子短、唱得快，就把相应的名单加进那一段的 `deny`。分镜三层的 `allow` 按类别合并（09 第 6 节）；
   - 一句几个镜头：默认一句一个镜头、一个样子（`"split": "line"`）；长句或要打节奏的那一句在歌词里写 `/` 切开；副歌要逐词
     快切就给那一段 `"split": "engine"` + `fx.density`。`ave lyric show film.json` 看每句的镜头（09 第 8 节）；
   - `fill`、`apply`、`ave frame film.json --every 5 --width 320 --cols 6 -o out/pass1.png` 看一遍，再调。
   反模式：遇到乱的就整类禁掉、用一个“安全”白名单锁住全片。乱的那一句用 `ave lyric pin` 换掉，或把那**一个**部件加进
   那一段的 `deny`。
11. **审片（必做，至少两轮）**：跑 `references/08-review.md` 的整套检查：`storyboard.mjs check`（画面多久变一次、首尾帧、
    副歌与主歌的差别、有没有句子被片段边界截断、**一部片**（实际画出的字体家族 ≤ 3、一个风格、一组颜色）；字压在亮处的帧、
    短于 0.8 秒的镜头、一句换了几种样子的句子作为提示列出）、
    `ave fonts --project film.json`（没有 MISSING）、`ave lyric fonts film.json`（成片实际画了哪些字体、各占几个镜头）、`check` 的
    `time moves on`（每次换色板 ΔE ≥ 20）和
    `the last line is on screen until it is sung`、`ave lyric check film.json --sheet out/lines.png`（每句能不能读，逐句列出；`lines.png`
    每镜一帧：**整张看一遍**，字体、颜色、装饰像不像同一部片）、`ave frame` 每个镜头一张联系表**逐张看**、
    `ave check`（闪烁）。清单里每一条都要有结论（通过 / 不通过 + 改了什么）。
12. **出片**（后台跑，见上面的工具须知）：`ave render film.json -o out/film.mp4 > out/render.log 2>&1`。4 分钟 1080p
    约 7–8 分钟。完了：`ave check out/film.mp4`（闪烁；不过就把报的时间点上的部件加进 `deny`）、`ave audio out/film.mp4`
    （交付用这个文件的响度）。
13. **看成片、处理真正读不出的句子、重渲（必做）**：`ave frame out/film.mp4 --every 5 --width 320 --cols 6 -o out/review.png`
    **打开看**；挑出真正读不出的几句（不是“字很大很满”——那是选择；是两句叠住、碎得认不出、小到看不见、淹在亮处），
    和不像这部片的几镜（突然冒出另一种字体、进度条之类的界面装饰、一闪而过的万花筒效果），
    每句 `ave lyric show film.json --time <t>` 查出片段、行号和部件，`ave lyric try film.json --line <n> --parts <类别> …` 看几个替代，
    `ave lyric pin film.json --clip <片段> --line <行号> <类别>=<id> …` 钉上，`apply` 一次（钉的句子抄进分镜表），确认，再出片。
    钉一句只改这一句（和它再唱的那几次），别的句子不动；`pin` 和 `apply` 会说钉的部件哪里没显示、为什么。下一句的进场被
    衔接盖住，要钉的是**上一句**的 `transition=none`（09 第 10 节）。
    分享码率、720p、竖版：`references/07-delivery.md`。

## 审美门槛（短版；正反例见 references/02-taste.md）

- **字是主角**：歌词不是底部字幕。整屏大字、文字卡、满版排印、引擎的背景 / 镜头 / 效果都是这个体裁的语言；主歌和副歌
  一眼分得出（主歌讲述、副歌放开），决め行整屏级别。唯一的底线：没有真正读不出的句子（两句叠住、碎得认不出、小到
  看不见、淹在亮窗里）。底部一行小字幕只作为“附加的对照字幕”。
- **画面一直在变**：每 8 小节（≤ 16 秒）换一次取景；任意 20 秒内画面必须有看得见的构图或颜色变化（`check` 会量）。
- **时间在走**：同一张画按段落换色板（夜 → 蓝调 → 黎明），在副歌入口换；相邻两个色板一眼看得出是另一种光（`check` 量
  平均色 ΔE ≥ 20）。
- **一部片一个样子**：一个风格、一套字体（≤ 3 个家族）、一组强调色贯穿全片；第二风格只给一两段、有理由（`check` 的
  `one film` 会量，`references/11-style.md`）。
- **副歌要“打开”**：副歌第一拍：镜头从近处拉开到全景 + 一次白闪 + 粒子变多，字更大、版式更满、动作更多——**字体和颜色不换**；
  主歌只缓推。
- **首尾**：第一帧是封面（插画 + 大标题），不是黑屏；最后一句之后留白、署名卡、淡出。
- **安全**：每秒全屏闪烁 ≤ 3 次（`ave check` 会拦）。

## 参考文档

| 文件 | 何时读 |
|---|---|
| `references/01-still-mv.md` | 静止系每一步：命令、输出示例、合格标准、常见失败 |
| `references/02-taste.md` | 概念、配色、字、节奏：判断“好不好看”，每条有正反例 |
| `references/03-storyboard.md` | 分镜表：怎么认段落、取景 / 运镜 / 色板 / 字色的默认值和理由、怎么改 |
| `references/04-pictures.md` | 程序化插画（题材、色板、主角、取景）、用户自己的图、抠像、生图工具（须用户同意） |
| `references/05-multi-scene.md` | 多场景手书风：镜头组、按小节切、转场、冻结、碎裂、分格、巨字 |
| `references/06-3d.md` | 用 Blender 渲一段跟拍子的 3D 序列（可选） |
| `references/07-delivery.md` | 渲染、分享码率、720p、竖版重排 |
| `references/08-review.md` | **审片清单（硬性）**：每条可判定、带命令；常见毛病与修法 |
| `references/09-lyric-motion.md` | **选片**：引擎里有哪些家族和部件包、试看工具 `ave lyric try`、每段的方向怎么写、抽不到的部件怎么报、整屏文字卡、可选的名单、统一感的变形、逐句钉、HUD 小字和装饰的开关、竖屏 |
| `references/10-music-and-lyrics.md` | `ave beats --map` 的读法、拍子图与吸附、节拍脉冲、LRC 标记、没有时间戳怎么办 |
| `references/11-style.md` | **定风格**：一个风格、一套字体、一组颜色；27 个风格的字体组成、字体的性格、按歌的气质的起步配置、在自己的画上比较、副歌怎么打开、重复句一样、`one film` 检查 |
