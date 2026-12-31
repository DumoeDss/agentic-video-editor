# 定风格：一部片一个字体声音、一种风格、一组颜色

`01-still-mv.md` 第 9 步：分镜表生成了工程（第 8 步，`ave lyric try` 要用它在你自己的画上试）之后、给每段填方向选部件（第 10 步）之前做，
写进分镜表的 `lyricEngine`，再 `apply`。它决定这部片**像不像同一部片**。`draft` 先写了模板的一套（`gold`、明朝、琥珀色），
不改就是它——按这首歌重新定。

**歌词不是日语**：引擎自己认语言（日语、简体 / 繁体中文、韩语、英语；认错了在分镜表 `lyricEngine` 写 `"lang": "zh-Hans"` 之类），
每种语言有自己的一套字体：`fontRoles` 的键照用，画出来的是那种语言的字体。下面表里的字体名按日语写；非日语歌词定风格时
看 `ave lyric fonts film.json` 实际画了哪些家族、有没有缺字（缺的字会退到别的字体，字体数就超了）。

**比较风格时一定加 `--font-roles look`**：分镜一钉 `fontRoles`（模板就钉了），`ave lyric try --look <风格>` 默认用的是**钉住的
字体**，比出来的只是配色和纹理；加 `--font-roles look` 才是每个风格自己的字体（第 5 节；没加时 `try` 会提醒一句）。

**为什么要先定**：歌词引擎的每种风格（`look`）各有 2–3 个候选字体，每个镜头随机抽一个；风格又按段落换（以前的默认是
主歌 `ocean`、副歌 `sunset`，深色字 `paper` / `sumi`）。实测（`ave lyric fonts`）：上一版整首 80 个镜头画了 **10 个字体家族**、
3 种风格、没有统一的强调色——看起来是几部片剪在一起。做得好的手书风文字 PV 是反过来的：先写风格规范；一种风格撑起大半
部片（参照工程的示例 27 个镜头里 17 个是同一种：标题、正文、小字全是明朝），第二种只在预副歌、第三种只在最后的副歌；所有
镜头一组强调色和叠影色；字体角色固定，每段最多 3 个家族。

## 1. 定四件事

```jsonc
"lyricEngine": {
  "look": "gold",                                                            // 1 主风格
  "fontRoles": { "display": "shippori", "serif": "mincho", "body": "mincho_light" },  // 2 字体角色：各钉一个
  "colors": { "accent": "#FFA552", "ghostA": "#39C6E0", "ghostB": "#C8373A" },  // 3 强调色、叠影色
  "repeats": "same",                                                         // 重复的句子和第一次一样（默认）
  "deny": ["@flashes", "@own-fonts"],
  "parts": {
    "pre": { "look": "noir", "styleWhy": "预副歌的紧张：noir 的故障排法；字体和颜色不变" }   // 4 可选：第二风格
  }
}
```

1. **主风格 `look`**：一个。它带来配色方案（深浅字）、纹理、版式偏好、HUD；字体交给 `fontRoles`。
2. **字体角色 `fontRoles`**：`display`（大字、标题、决め行）、`serif`（正文的明朝）、`body`（小字、副文）各钉一个引擎字体。
   全片**字体家族 ≤ 3**（HUD 的等宽小字不算）。同一家族不同字重算一个：`mincho`（Noto Serif JP 500）和 `mincho_light`
   （300）是一个家族。
3. **颜色 `colors`**：`accent`（强调色：`*强调*` 的字、引擎的强调块）、`ghostA` / `ghostB`（字的色差叠影）。从**自己的画**取：
   强调色 = 画里那盏灯 / 那片晚霞的颜色；两个叠影一冷一暖（`#39C6E0` 青 + `#C8373A` 朱）。引擎会按每套配色的底色把它们
   调到看得见（对比度），不用自己算。
4. **第二风格（可选）**：只给**一两个段落**，在那一段的方向里写 `look` 和 `styleWhy`（为什么这里要换）。`fontRoles` 和
   `colors` 按键继承：不写就沿用全片的——换的只是排法偏好和纹理，字体和颜色不变。没有理由就不要第二风格。

三层继承（全片 → 段落 → 镜头），各字段怎么合并：

| 字段 | 合并 |
|---|---|
| `look` | 后一层替换（段落、镜头自己的 `look` 是例外，要写 `styleWhy`） |
| `fontRoles` `colors` | 按键合并：段落只写 `{ "accent": "#FF5A3C" }`，其余沿用全片 |
| `repeats` | 后一层替换 |
| `styleWhy` | 只在段落 / 镜头上写；`check` 的 `one film` 把这些镜头列成“声明过的例外”，不计入家族和颜色 |

## 2. 27 个风格的字体组成

引擎每个风格的默认字体（`fontRoles` 没钉时，每个镜头从中随机抽）。**钉了 `fontRoles` 之后，风格的字体就换成你钉的**，风格
只留下配色、纹理、版式偏好、HUD。表里“浅色字 / 深色字”= 有没有那种配色方案（暗画面用浅色字，亮画面用深色字；没有就
`validate` 会说）。

| 风格 | 名字 | 默认字体（display / serif / body） | 家族 | 声音 | 浅色字 | 深色字 |
|---|---|---|---|---|---|---|
| `gold` | 金夜 | shippori mincho_light / shippori mincho_light / mincho_light | 2 | 单一明朝 | ✓ | ✓ |
| `specimen` | スペシメン | mincho_bold mincho_black / mincho mincho_light / mincho | 2 | 单一明朝 | ✓ | ✓ |
| `mono` | モノ・RGB | mincho_black mincho_bold / mincho_bold / mincho | 2 | 单一明朝 | ✓ | — |
| `paper` | ペーパー・インク | mincho_black tokumin / mincho_black mincho_bold / mincho | 3 | 单一明朝 | ✓ | ✓ |
| `hrRuin` | 廃墟 | mincho_black shippori / mincho mincho_light / mincho_light | 3 | 单一明朝 | ✓ | ✓ |
| `hrNightRec` | 深夜の録画 | gothic_bold gothic_black / mincho / gothic_med | 2 | 黑体 + 明朝 | ✓ | ✓ |
| `caution` | コーション | mincho_black gothic_black / mincho_black mincho_bold / gothic_bold | 3 | 明朝 + 黑体 | ✓ | ✓ |
| `newsprint` | 新聞 | mincho_black gothic_bold / mincho_bold mincho / mincho | 3 | 明朝 + 黑体 | ✓ | ✓ |
| `hud` | ダークHUD | gothic_black zenkaku / mincho_bold mincho_light / gothic_med | 3 | 黑体 + 明朝 | ✓ | — |
| `transit` | トランジット | zenkaku gothic_black / mincho_bold / gothic_bold | 3 | 黑体 + 明朝 | ✓ | — |
| `noir` | ノワール・クロマ | gothic_black dela zenkaku / mincho_light mincho / gothic_med | 4 | 黑体 + 明朝 | ✓ | ✓ |
| `crimson` | クリムゾン・シグナル | gothic_black zenkaku / mincho / gothic_med sansui | 4 | 黑体 + 明朝 | ✓ | — |
| `ocean` | 深海 | gothic_light zenkaku / mincho_light mincho / sansui | 4 | 黑体 + 明朝 | ✓ | ✓ |
| `blueprint` | ブループリント | dela gothic_black / mincho_bold / gothic_bold | 3 | 粗展示 + 黑体 + 明朝 | ✓ | ✓ |
| `rouge` | ルージュ・グラデ | gothic_black dela / mincho_black / gothic_med | 3 | 粗展示 + 黑体 + 明朝 | ✓ | ✓ |
| `mint` | ミント・ターミナル | gothic_black dela / mincho / gothic_med sansui | 4 | 粗展示 + 黑体 + 明朝 | ✓ | ✓ |
| `sunset` | 夕焼けグラデ | tokumin mincho_black dela / mincho_black shippori / gothic_med | 5 | 混合 | ✓ | ✓ |
| `synth80` | シンセ80s | rampart dela / mincho_bold / gothic_bold | 4 | 混合（立体描边） | ✓ | ✓ |
| `kraft` | クラフト紙 | dela zenkaku / tokumin mincho_bold / klee | 5 | 混合（含手写） | ✓ | ✓ |
| `acid` | アシッド | reggae dot dela / mincho_black / sansui | 5 | 混合（含像素） | ✓ | ✓ |
| `vapor` | ヴェイパー | mincho dot mincho_black / mincho_light mincho / sansui | 4 | 明朝 + 像素 | ✓ | ✓ |
| `magenta` | ポップ・マゼンタ | round pop gothic_black / mincho_bold / round gothic_bold | 4 | 圆体 + 黑体 | ✓ | ✓ |
| `candy` | キャンディ | potta pop round / kiwi / round kiwi | 4 | 圆体 + 流行体 | ✓ | ✓ |
| `sakura` | サクラ | kiwi shippori / shippori mincho_light / kiwi | 3 | 圆明朝 + 明朝 | ✓ | ✓ |
| `forest` | 森の手帖 | klee shippori / shippori mincho / klee | 3 | 手写 + 明朝 | ✓ | ✓ |
| `sumi` | 墨と朱 | brush mincho_black / brush shippori / klee | 4 | 毛笔 + 明朝 + 手写 | ✓ | ✓ |
| `hrCurse` | 呪いの手紙 | klee brush mincho_black / klee mincho / klee mincho | 4 | 手写 + 毛笔 + 明朝 | ✓ | ✓ |

（HUD 的等宽字是每个风格的 `mono`：都是 IBM Plex Mono，`vapor` `acid` 先用 DotGothic16。它不能钉。）

## 3. 字体的性格

| 键 | 字体 | 性格 | 适合 |
|---|---|---|---|
| `shippori` | Shippori Mincho B1 800 | 粗壮的明朝：文学、抒情，经得起视频压缩 | 抒情歌的 display / serif |
| `mincho` `mincho_light` `mincho_bold` | Noto Serif JP 500 / 300 / 700 | 中性、干净的明朝：安静；light 适合小字 | serif、body |
| `mincho_black` | Zen Old Mincho 900 | 古典、厚重的明朝 | 巨字、决め行、标题（display） |
| `tokumin` | Kaisei Tokumin 800 | 有温度的粗明朝、旧印刷感 | 复古、纸感的 display |
| `gothic_black` `gothic_bold` `gothic_med` `gothic_light` | Noto Sans JP 900 / 700 / 500 / 300 | 中性黑体：现代、硬、干净；black 冲击 | 都市、电子；body |
| `zenkaku` | Zen Kaku Gothic New 900 | 硬朗的粗黑体，带一点人文 | 青春、摇滚的 display |
| `dela` | Dela Gothic One | 极粗的展示黑体：喊出来 | 只放 display（小字用它会糊） |
| `sansui` | IBM Plex Sans JP 500 | 理性、技术感的黑体 | 科技、终端感的 body |
| `round` | M PLUS Rounded 1c 800 | 圆体：可爱、轻 | 甜、流行 |
| `kiwi` | Kiwi Maru 500 | 圆明朝：柔和 | 温柔、童话 |
| `pop` | Mochiy Pop One | 卡通 POP 体 | 很俏皮的 display |
| `potta` | Potta One | 流行毛笔体 | 热闹、祭典的 display |
| `brush` | Yuji Syuku | 毛笔：墨、力度、和风 | 和风的 display |
| `klee` | Klee One 600 | 铅笔手写：日记、回忆 | 回忆、私语的 body |
| `dot` | DotGothic16 | 像素：信号、游戏、复古电子 | 电子 / 游戏题材的 display |
| `reggae` `rampart` | Reggae One / Rampart One | 装饰性很强的展示体（rampart 是立体描边） | 很少用；display |

## 4. 按歌的气质：起步配置

**这张表只是起点，不是答案**：同一种气质，换一张画、换一种光，合适的可能是另一行，或两行之间。选了哪一行，都**必须**用第 5 节的
办法在自己的画上比两三种（主歌的画、副歌的画、暗的和亮的）再定。全量原则不变——工具默认不收窄，这里是教你怎么做风格决定。`moods` 也会
过滤 `allow` 里的部件（09 第 6 节）；`deny` 里的名单见 09 第 7 节（`@own-fonts`：自带字体的部件，钉了 `fontRoles` 就该加）。

| 歌的气质 | `look` | `fontRoles`（display / serif / body） | 家族 | `colors` 的取法 | `moods` | `sets` | `deny`（起步） | 可选的第二风格 |
|---|---|---|---|---|---|---|---|---|
| 夜、抒情、失去与回忆（慢到中速） | `gold` | shippori / mincho / mincho_light | 2 | 画里的暖光做 accent（琥珀），叠影青 + 朱 | `emotional` `calm` `editorial` | `horror: false`；不是和风题材 `wa: false` | `@flashes` `@own-fonts` `@ui` `@slates` | 预副歌 `noir`（紧张） |
| 文学、纸与墨、安静（民谣、原声） | `paper` 或 `specimen` | mincho_black / mincho / mincho_light | 2 | 朱或藏青做 accent | `calm` `editorial` `emotional` | `horror: false` `kinetic: false` | `@flashes` `@own-fonts` `@ui` `@3d` | 无 |
| 青春、夜到黎明（夜景上的字要一眼读清，到黎明变亮） | `noir`（夜里白字干净；有深色字配色给黎明的亮画） | zenkaku / mincho / gothic_med | 3 | 窗灯或朝阳的暖色做 accent，叠影青 + 粉 | `emotional` `graphic` `editorial` `pop` | `horror: false` `wa: false` | `@flashes` `@own-fonts` `@ui` | 无（亮起来靠色板和取景，不靠换风格） |
| 都市、电子、冷、快 | `noir` | gothic_black / mincho_light / gothic_med | 2 | 琥珀 accent，叠影青 + 品红 | `glitch` `graphic` `editorial` `emotional` | `horror: false` `wa: false` | `@flashes` `@own-fonts` | 最后的副歌 `mono`（RGB 分色的高潮） |
| 明亮、夏、青春（白天的画） | `ocean` | zenkaku / mincho / gothic_med | 3 | 天空的蓝或阳光的橙做 accent | `pop` `emotional` `graphic` `calm` | `horror: false` | `@flashes` `@own-fonts`（白天色板自动 `@stars`） | 无 |
| 可爱、甜、流行 | `candy`（或 `magenta`） | round / kiwi / round | 2 | 粉或紫做 accent | `pop` `graphic` `emotional` | `horror: false` | `@flashes` `@own-fonts` | 无 |
| 和风、古典、祭 | `sumi` | brush / shippori / mincho | 3 | 朱做 accent，叠影金 + 墨 | `emotional` `calm` `editorial` | `horror: false`（`wa` 开着） | `@flashes` `@ui`（和风板子的毛笔正好是 display，不用 deny 它们） | 无 |
| 怪谈、不安 | `hrRuin` | mincho_black / mincho / mincho_light | 2 | 暗红做 accent | `horror` `glitch` `emotional` | 全开 | `@flashes`（安全）`@own-fonts` | 无 |
| 复古、合成器 | `synth80` | dela / mincho_bold / gothic_bold | 3 | 霓虹青 + 品红 | `pop` `glitch` `graphic` | `horror: false` `wa: false` | `@flashes` `@own-fonts` | 无 |

段落的气质（主歌讲述、副歌放开）照旧写在 `lyricEngine.parts.<段落>` 的 `allow` / `moods` / `fx` 里（09 第 6 节），**不换字体**。

## 5. 在自己的画上比较

同一句歌词、同一批版式，换风格（字体用各自风格的）：
```sh
ave lyric try film.json --line 12 --parts layout:center --parts huge --parts vcols --parts columnsBig --parts dropCap --parts tySplitType \
  --look gold --font-roles look -o out/style-gold.png
ave lyric try film.json --line 12 --parts … --look noir --font-roles look -o out/style-noir.png
```
定了风格，比较几组字体（同一风格的配色和排法）：
```sh
ave lyric try film.json --line 12 --parts … --look gold --font-roles display=shippori,serif=mincho,body=mincho_light -o out/fonts-a.png
ave lyric try film.json --line 12 --parts … --look gold --font-roles display=mincho_black,serif=mincho,body=mincho_light -o out/fonts-b.png
```
各挑一句主歌、一句副歌（主歌的画和副歌的画不一样：暗画面和亮画面都要看）。看的时候问：字和这张画是不是一个世界；大字
（`huge` `columnsBig`）和小字（`center` `dropCap`）放在一起像不像同一个人排的；深浅两种字色都读得清。定了就写进分镜表的
`lyricEngine`（`look`、`fontRoles`、`colors`，要第二风格就写进那一段），`apply`，在 `notes.md` 里写一句为什么选它。

## 6. 副歌怎么“打开”（不换字体）

副歌用**同一套字体和颜色**，靠这些打开：
- **字号和版式**：副歌的候选池用大字、满版、图形的版式（`huge` `columnsBig` `halftoneBig` `tyCropGiant` `poster`），主歌用安静的；
- **字重**：大字版式多用 `display` 那个字体——把 `display` 钉成这套里最粗的那个（`shippori` 800、`mincho_black` 900）；
- **取景、粒子、光**：分镜默认就做了——副歌第一拍镜头拉开到全景、一次白闪、粒子变多、强拍上轻推；色板在副歌入口换时刻；
- **动作量**：副歌那一段 `"fx": { "motion": 0.85 }`，主歌 `0.55`。

## 7. 重复的句子：和第一次一样（`repeats`）

`"repeats": "same"`（分镜脚本的默认）：同一句歌词第二次、第三次唱时，和第一次**一模一样**——镜头、部件、参数、配色、点缀
都一样，第一次在别的歌词片段里也一样（片段按时间顺序，前面片段里第一次的样子带到后面）。钉在第一次上的部件也算在后面
那几次上（它们自己另有钉的除外）。`"repeats": "engine"`：每次重新抽。

它**不需要**开 `unify`：引擎的统一感把“重复句一样”和段落调色板、キメ、同一句几个镜头之间的变形（两套排法叠在一起的那几帧）、
粗细渐变（换成 Noto Sans / Serif JP 可变字重，不跟 `fontRoles`）绑在一个开关上，分不开；ave 用引擎自己的“锁定一句”
（`overrides[行].lock`）给后面那几次锁上第一次的样子，`unify` 照旧关着。

## 8. 检查：一部片

```sh
ave lyric fonts film.json              # 成片实际画出来的字体家族、各占多少镜头；风格、颜色
node <skill>/scripts/storyboard.mjs check film.json --storyboard storyboard.json   # 其中 "one film" 一条
```
```
font families drawn (shots that show them):
  Noto Serif JP 300/500                51 shots (66%)  lyric 48 · other text 19  — …
  Shippori Mincho B1 800               44 shots (57%)  lyric 44 · other text 0  — …
  IBM Plex Mono 500 (HUD)              41 shots (53%)  lyric 0 · other text 41  — …
2 families (the HUD's mono face not counted)
looks: paper 77 shots (20 clips)
colours: accent #FFA552 · ghosts #39C6E0 #C8373A in every lyric clip
```
（自测：同一首歌，第一次 `apply` 用模板默认、没 deny `@own-fonts`、和风包开着时是 5 个家族——3 镜和风板子的毛笔、1 镜
终端的等宽、1 镜粗黑体标签；deny `@own-fonts`、关掉和风包后 2 个。上一版是 10 个、3 种风格。）
`ave lyric fonts` 让引擎在每一镜的中点和离场前各画一次，记下真正画出来的字（引擎的字形记录，加上部件自己往画布上写的字）
用的字体——不是风格声明要的字体（那个是 `ave fonts --project`）。

`one film` 的判据（超了 FAIL，逐个列出哪个镜头、哪个版式用了哪个多出来的字体 / 风格）：
- **字体家族 ≤ 3**（HUD 等宽字不算）。依据：手书风文字 PV 的字体体系每段最多 3 个家族（参照工程示例的风格规范第 0 节
  第 4 条、6.2 节）；这里一部片就是一段字体。超了时，**不属于字体角色**（`fontRoles` 钉的，没钉就是风格自己的）的家族逐镜列出：
  那一句钉别的版式（`ave lyric pin`），或把那个部件 deny（`@own-fonts` 是实测自带字体的 56 个部件）；没钉 `fontRoles`、风格
  自己的角色就超过 3 个家族时也点名。没超但有角色之外的家族，PASS 里写一句 `outside the font roles: …`，看一眼。
- **风格**：一个主风格；别的风格只出现在写了 `styleWhy` 的段落 / 镜头里，最多一种、最多 2 个段落。
- **颜色**：每个歌词片段同一组 `accent` / `ghostA` / `ghostB`；两种以上风格却没设 `colors`（各用各的）也 FAIL。
- 写了 `styleWhy` 的镜头不计入家族和颜色，在结果里列成“declared”。

`@own-fonts`（09 第 7 节）：钉了 `fontRoles` 之后仍用自己的字体写字的部件，渲染实测——歌词本身用毛笔、手写、像素、等宽的
（和风的板子、便签、LED、终端、小票、字样本、拼贴信），或标签、数字用粗黑体的（站牌、价签、票）。实测之外，部件随机抽到
别的字体的概率不为零：`one film` 量的是成片本身，以它为准。
