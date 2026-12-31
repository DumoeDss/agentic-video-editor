# 对照表：PV 风格歌词 MV 流水线 → ave

对照对象：上游开源项目 `vocaloid-style-mv-pipeline`（MIT，只读参考）。它是一套「浏览器里的 Canvas2D/WebGL2 引擎 + 24 个场景 +
13 个转场 + 后期管线 + Python 音频/歌词工具 + 生图/抠像工具 + Blender 脚本 + 渲染/审片工具」。

目标不是把它的引擎搬进 ave，而是让 ave 能**表达**它能做的东西：能做成通用机制的做成工程字段 / 注册表里的
效果、转场、片段类型 / CLI 命令；属于某一部片子的「场景」用 ave 已有的片段、分组、遮罩、着色器表达，在 skill
里给做法。

状态：**已有** = ave 现有机制直接能做；**部分** = 能做但缺关键一环；**没有** = 需要补。
处理：**补** = 本分支新增的 ave 能力（文档位置见各行）；**做法** = 不改 ave，skill 里给配方；**外部** = 依赖
ave 之外的工具，做成可选步骤；**歌词层** = 歌词动效片段（lyricMotion）的能力，见第 11 节（另一位开发者的分支已合并进来）。

---

## 1. 分层合成

| 参考项目能力 | ave 现状 | 处理 |
|---|---|---|
| 场景层（插画 + 镜头 + 角色 + 粒子） | 已有：轨道按顺序叠放；一个镜头 = 一个 `group` | 做法（skill：一个镜头一个组，镜头放在 `sequence` 轨道上） |
| 文字层（歌词、自定义字、HUD），不吃后期 | 已有：歌词轨放在后期调整层之上 | 做法 |
| **前景层：角色画在歌词前面，歌词从身后穿过** | 已有：角色图放在歌词轨**之上**的轨道；同一套滤镜写进 `styles` 给前景用，前景与场景的「线条抖动 + 调色」一致 | 做法（skill 的「字从身后穿过」配方；转场时前景轨要有自己的 `transitionIn`/淡入） |
| 后期层（只作用于场景、不碰文字） | 已有：`adjustment` 片段只作用于它**下方**的轨道 → 放在场景轨与歌词轨之间 | 做法 |
| 整片后期（辉光、颗粒、暗角盖过文字） | 已有：最上层再放一个 `adjustment` | 做法 |
| 只给文字加色散（`textCa`） | 已有：歌词片段自己的 `filters`（`rgbSplit` / `chromaticAberration`） | 做法 |
| 按段落换「看法」（`Z.LOOKS`） | 已有：`styles` / `constants` | 做法 |

## 2. 后期

| 参考项目能力 | ave 现状 | 处理 |
|---|---|---|
| **2 拍一动的线条抖动（line boil，12 次/秒重新取样的低频位移）** | 没有（`heatHaze`/`waterRipple` 是连续流动，不是一拍一换） | **补**：GPU 效果 `lineBoil`（幅度 px、尺度、`drawRate`），`docs/fx-library.md` |
| **OKLab 调色板渐变映射（亮度 → 多段色带，两套色带混合）** | 部分：`duotone` 只有两色；`.cube` LUT 要另做文件 | **补**：GPU 效果 `gradientMap`（2–8 个色标，OKLab 插值，`amount`），`docs/fx-library.md`；镜头间切换色板由转场自然混合 |
| 辉光（bloom，阈值、半径） | 已有：`bloom`、`diffusion`、`glow` | — |
| 色散（径向 CA） | 已有：`chromaticAberration`、`rgbSplit`、转场 `rgbShiftCut` | — |
| 故障（横向切片错位） | 已有：效果 `glitch`、转场 `glitchCut`、`vhsTracking` | — |
| 缩放模糊 | 已有：`zoomBurst`、转场 `crossZoom` | — |
| 颗粒 | 已有：`filmGrain`（每帧变化、可复现） | — |
| 闪白 / 彩色闪 | 已有：白色 `color` 片段 + `fadeOut`；转场 `glowFlash`、`fadeBlack`（`color`） | 做法；**节拍上的闪**用下面的「节拍脉冲」 |
| 遮幅（2.39:1 黑边，可动画） | 已有：两条黑色 `shape`，或 `mask` | 做法 |
| 反相、暗角、淡出、曝光/对比/饱和/lift/gain | 已有：`invert`、`lensVignette`、`fadeOut`、`colorGrade`、`grade` | — |
| **随拍脉冲（beatCA、beatBloom、beatZoom、底鼓震动、`Z.globalFX` 的大拍闪）** | 没有：只能手写每一拍的关键帧 | **补**：任意可动画字段可写 `{"pulse": {...}}`，按拍/强拍/小节/指定时刻生成关键帧，`docs/schema.md`「Beat pulses」 |
| 每秒闪烁 ≤ 3 次的光敏安全检查 | 没有 | **补**：并进 `ave check`，默认开（工程或成片；`--no-flashes` 关），`docs/cli.md` |

## 3. 24 个场景（工具箱，不是固定外观）

判断标准：能拆成「通用机制 + 这部片子的内容」的，补机制；纯属某部片子的母题（裂开的天空、玻璃心、铁道道口……），
用 ave 的片段表达、在 skill 里给做法，不做成 ave 内置。

| 场景 | 做什么 | ave 现状 | 处理 |
|---|---|---|---|
| `illust` | 背景 + 推拉摇移 + 视差剪纸层 + 角色 + 粒子 | 已有：`image` + `scale`/`position` 关键帧；多层视差 = 多个片段不同速度；角色摇摆/呼吸 = `shake`（低频）+ `scale` 关键帧；剪影 = `duotone` 同色；轮廓光 = 同图加 `duotone` + `softBlur` + `blend: add` 偏移一点；粒子见 `particles` | 做法；粒子 **补**（下一行） |
| `illust` 的 fx：embers / fireflies / rain / dust / feathers / rays | 闭式粒子 | 没有（只能写 module 片段） | **补**：片段类型 `particles`（火星、萤火、雨、雪、尘、花瓣/羽毛、光斑、集中线、速度线、光束），闭式、可复现，`docs/schema.md`「particles」 |
| `solid` | 纯色/渐变 + 粒子 | 已有 + `particles` | 做法 |
| `jz` | 整屏 JIZURA 文字 PV | 已有：`lyricMotion` 的 `"mode": "full"` | — |
| `kanjiSlam` | 每拍砸一个巨字 + 镜头冲击 + 速度线 | 已有：`text` + `repeat`（`"start": "@hook+{i}b"`）+ `pop` 入场；镜头冲击 = 组 `scale` 的节拍脉冲；速度线 = `particles` | 做法 |
| `typeCard` | 黑底一行小字打字 + 发丝线；或每拍闪字 | 已有：`typewriter` + `shape`；每拍闪 = `repeat` | 做法 |
| `titleRiff` | 片头：太阳圆、巨字随重音砸下、HUD、标题组合 | 已有：`shape` 椭圆、`text`、节拍时间 | 做法 |
| `ember` | 一颗火星随包络呼吸，停顿处全黑 | 已有 + `particles` + 节拍脉冲；停顿时刻来自 `ave beats --map` 的 stops | 做法 |
| `converge` | 所有母题旋进一点 → 白场 | 部分：没有「旋进一点」的粒子；各母题片段写 `rotate`/`position`/`scale` 关键帧收向一点 + `particles` 的 `focusLines` + 白色 `color` 淡入 | 做法 |
| `afterimage` | 标题的负片残像淡出 | 已有：`invert` + `duotone` + `fadeOut` | 做法 |
| `tunnel` | 穿过一圈圈歌词飞向光 | 已有：`text` + `repeat` + 指数 `scale`；或 `module`（three.js） | 做法 |
| `heart` / `skyShatter` | 物体/天空碎裂落下 | 没有碎裂 | **补**：GPU 转场 `shatter`（碎片带旋转落下；对透明的 B 也成立 = 物体碎掉） |
| `thread` | 一根线游走穿过画面 | 已有：`path` 的 `points` 整体可动画 + `trimEnd` + `bloom` | 做法 |
| `fall` | 下坠 + 速度线 + 停顿处定格 | 部分：速度线 `particles`；定格需要时间重映射 | **补**：组的 `timeRemap`（定格/倒放/慢放） |
| `flame` | 手中火苗 | 部分：`particles`（火星）+ 径向渐变；火焰本身是这部片子的道具 | 做法 / 图片素材 |
| `ink` | 墨迹缠绕 | 部分：`inkBleed` 转场、`displaceMorph`；完整墨迹生长要 `module` | 做法（module） |
| `wetFloor` | 字像雨滴落进水洼 + 涟漪 | 已有：`text` 下落 + `repeat` 椭圆扩散 + `waterRipple` | 做法 |
| `train` | 列车频闪通过、窗里是她 | 已有：`shape` + `repeat` + `position` 关键帧 | 做法 |
| `memories` | 照片按拍落桌、手写说明、边缘烧掉 | 已有：组（白边+图）+ 旋转/位移、`typewriter`、`filmBurn` 转场到空 | 做法 |
| `road` | 透视光路 | 已有：`rotateX` 透视 + 渐变；或 `module` | 做法 |
| `panels` | 漫画分格：斜分隔、错拍打开、每拍推近、合成一格 | 已有：组 + 多边形 `mask`（`path`）+ 节拍脉冲 | 做法 |
| `burst` | 每拍一个小镜头 | 已有：`sequence` 组，`"duration": "1b"`（拍子图下按真实拍） | 做法 |
| `ref` | 冻结 / 倒带 / 融化另一个镜头 | 没有 | **补**：组的 `timeRemap`；冻结 = 常数，倒带 = 递减；融化 = 转场 `liquidMelt` |
| `seq` | Blender 序列帧按歌曲时间回放 | 部分：`video` 片段；序列帧要先合成视频 | 做法（skill 给 ffmpeg 命令；带透明用 WebM VP9） |
| 2 拍画（12 fps 的「画」+ 平滑的镜头） | 没有 | **补**：组的 `drawRate`（组里的内容每秒变 N 次，外面的镜头照常平滑） |
| 镜头表 | 每个镜头选场景、看法、转场（参考项目在代码里写） | 没有（ave 不决定“拍什么”） | 做法：skill 的 `storyboard.mjs`（按段落起草镜头表 → 按歌词改段落 → 生成工程 → 量画面变化）；静止系用同一张画的不同取景和时刻 |

## 4. 13 个转场

| 参考项目 | ave | 处理 |
|---|---|---|
| `cut` | 已有（不写转场） | — |
| `xfade` | 已有 `crossfade` | — |
| `flash` | 已有 `glowFlash` / `fadeBlack`（`color` 白） | — |
| `black` | 已有 `fadeBlack` | — |
| `iris` | 已有 `circleReveal`（光圈外沿的亮环 = 一个扩大的椭圆描边） | 做法 |
| `irisClose` | 已有 `circleReveal` `mode: close` | — |
| `barrier`（道口栏杆扫下） | 没有专门转场 | 做法：B 放上一层轨道，用旋转的 `path` 遮罩擦入 + 一条条纹 `shape` 当「栏杆」（门、书页、幕布同理） |
| `wipe`（斜向硬边 + 色边） | 已有 `softWipe`（`softness: 0`，`angle`）；色边 = 一条跟着走的 `shape` | 做法 |
| `slices` | 已有 `stripes` / `blinds` | — |
| `push` | 已有 `push` | — |
| `zoom` | 已有 `zoom` / `crossZoom` | — |
| `ink` | 已有 `inkBleed` | — |
| `shatter` | 没有 | **补**：GPU 转场 `shatter` |

## 5. 音频分析

| 参考项目能力 | ave 现状（`ave beats`） | 处理 |
|---|---|---|
| 节拍、第一个强拍、小节 | 已有，但是**固定速度的网格**（`bpm` + `beatOffset`） | **补**：跟随速度漂移的节拍跟踪（每一拍的真实时间） |
| **速度漂移处理（不要用 n·60/bpm）** | 没有：工程里只有一个 `bpm` | **补**：工程字段 `"beats"`（拍子图：每一拍的时间），有它时 `"8b"`、`"2bar"`、`"@x+2b"` 都按真实拍子算；`ave beats --project film.json` 直接写进工程 |
| 剪辑点吸附到真实的拍/小节 | 没有 | **补**：时间表达式的吸附后缀 `"14.95~b"`、`"@l12~bar"`（最近的拍 / 小节线 / 半拍 `~8`） |
| 段落 | 部分：按响度和音色的变化给出小节线候选 | 补：`--map` 同时列出候选和每段能量；段落命名（主歌/副歌）由 agent 结合歌词定，写成 `markers` |
| 停顿（stop / gap） | 没有 | **补**：`ave beats --map` 列出停顿（深度、长短） |
| 冲击点（drop / breakdown / 孤立重击 / 段落起点 / 最后一击） | 部分：最强重音 + 结尾分析 | **补**：`--map` 列出冲击点（种类、强度、是否在强拍） |
| 逐帧包络（rms / low / mid / high / onset，30 fps） | 没有 | **补**：`ave beats --write analysis.json` 写出逐帧包络和拍子（module 片段可读；skill 的 Blender 脚本读其中的强拍） |
| 人声有无（分离人声后检测） | 没有 | 不做：要人声分离模型；有 LRC 时用歌词行时间代替（skill 说明） |
| 听节拍对不对（加 click 的试听文件） | 没有 | **补**：`ave beats --click out.wav`（给人耳朵检查用；agent 看 `--map` 的置信度和波形图） |

## 6. 歌词对时

| 参考项目能力 | ave 现状 | 处理 |
|---|---|---|
| LRC 读写 | 部分：`lyricMotion` 读 LRC；编辑器可拖动行时间 | **补**：`ave lrc`：检查、清洗（网易云 JSON 行、三位毫秒、空行时间戳当行尾、乱序）、每行可读时长检查、对拍、写成工程里的 `markers`、生成原生文字片段轨 |
| `/` 切分、`*强调*`、`!` 决め行 | 部分：JIZURA 懂；原生文字片段没有对应 | **补**：`ave lrc clips` 把三种标记变成换行/分镜、强调色 run、决め行样式 |
| 无时间戳时对时（Whisper + 强制对齐） | 没有 | 不做：要语音识别 / 对齐模型（本机 Python 装了 faster-whisper，但没有缓存的模型，未验证）；skill 的路径：向用户要带时间的 LRC，或用户自己对时；`ave lrc check` 列出没有时间的行 |

## 7. 素材

| 参考项目能力 | ave 现状 | 处理 |
|---|---|---|
| 角色设定 → 母版 → 以母版为参考出各姿势 | 没有（生图在 ave 之外） | 外部：skill 写方法（设定句、风格块、母版锁定、两次出图）；本机 Codex CLI 是否可用只报告，不替用户配置 |
| 抠像成 RGBA（绿/品红背景、去溢色、裁边） | 没有（`grade` 的限定器只调色，不出透明） | **补**：`ave matte`（纯色背景 → 透明 PNG：自动取背景色、边缘解混、去溢色、裁边；输出提示主体被画框切到、主体里残留背景色；`--preview` 在黑/白/橙底上看边缘），`docs/cli.md` |
| 背景生成 | 外部 | 外部；**没有生图工具时**：skill 的程序化矢量插画脚本（`scenery.mjs`，分层 SVG：平滑渐变天空与薄雾、有亮暗面的云、柔和光源、空气透视、主角（人物剪影 / 小人物）、同一张画的几个时刻（色板）、画里的几个构图（取景表））+ 用户自己的图 |

## 8. Blender 卡通 3D

| 参考项目能力 | ave 现状 | 处理 |
|---|---|---|
| 按节拍做镜头的卡通 3D 序列帧 | 没有（ave 不依赖 Blender） | 外部：skill 给一个自己写的 Blender 脚本模板（读 `ave beats --write` 的强拍，Workbench 平涂 + 物体描边，镜头每个强拍加速；输出序列帧），本机有 Blender 时可选，只验证过 24 帧小样、外观很基础；缺了的降级：用 2.5D（视差层 + 透视倾斜） |
| 序列帧回放 | 部分：`video` 片段 | 做法：ffmpeg 合成视频再放进工程 |

## 9. 交付与审片

| 参考项目能力 | ave 现状 | 处理 |
|---|---|---|
| 16:9 母版 | 已有：`ave render`（x264 CRF 18、AAC） | — |
| 分享码率 | 已有：`ave render --crf 19 --preset slow`；或从母版用 ffmpeg 重编码（skill 的 07） | 做法 |
| 720p 预览 | 已有：`ave render --scale 0.6667 --crf 25`；或从母版重编码 | 做法 |
| **9:16 竖版重排（不是裁切）** | 部分：`comp` 能嵌入母版，`crop` 能逐镜头摆位，`lyricMotion` 有 `aspect: "9:16"` + `centerFree`；但嵌入的母版会带着它自己的歌词 | **补**：`comp` 片段的 `hideTracks`（嵌入母版时隐藏它的歌词轨），竖版工程里歌词按 9:16 重新排；skill 给竖版工程配方 |
| 片尾在歌曲之后再延几秒（静音补齐） | 已有：工程时长长于音频即可 | — |
| 单帧、联系表、每 N 秒审片表 | 已有：`ave frame --time`、`--sheet auto`、`ave frame out.mp4 --every 1.8` | — |
| 可读性检查 | 已有：`ave layout --every`（含歌词层对比度） | — |
| 上传分享 | 不做 | skill 明确不替用户上传/发布 |

## 10. 确定性

| 参考项目能力 | ave 现状 | 处理 |
|---|---|---|
| 有种子的噪声 | 已有：`ave_hash` / `ctx.random` / 效果的 `seed` | 新效果、粒子都用帧号 + 种子 |
| 闭式粒子 | 没有内置粒子 | **补**（`particles` 是位置 = f(时间, 种子) 的闭式） |
| 任意帧独立渲染 | 已有：渲染 = (工程, 帧号) 的纯函数 | 新机制（拍子图、脉冲、时间重映射、drawRate）都在解析阶段算成数字 |
| 分段并行无缝拼接 | 已有：8 帧一批多 worker、`ave check` | — |

## 11. 歌词层（lyricMotion）：合并 `feat/lyric-parts` 之后

最初这一节是缺口清单，交给另一位开发者；那边的功能合并进本分支后，状态如下（文档 `docs/lyric-motion.md`）。

| 能力 | 参考项目怎么用 | ave 现状 |
|---|---|---|
| 一部片里多套风格方案、按段落切换 | 4 套 plan（main / cf / noir / mono），每个镜头选一套 | 已有：几个 `lyricMotion` 片段首尾相接，各自 `"range": "clip"` + `offset` = 起点；一句只属于一个片段，不截断、不重复 |
| 部件黑名单 | 精心维护的拒绝列表（不透明卡片、整屏色块、「SCENE/CUT」字牌……） | 已有：`deny`（部件 id、`类别:通配`、命名列表 `@opaque` `@slates` `@3d` `@ui` `@flashes` `@still-mv`）；整首歌实测后补进了 `curtain`、`crossBands`、`ticker`、`@flashes`；`@still-mv` 收了一次整首实做里逐个确认的 38 项（加同类共 57 个）。都是可选的名单，skill 默认一个都不用 |
| 部件白名单 / 选片 | 参考项目靠黑名单一点点排除 | 第三轮：`allow` + `@readable`；第四轮改成**按段落选**：分镜表每段一个候选池（`lyricEngine.parts`），用 `ave lyric try` 在自己的画上看过再写；整屏文字卡（`mode: "full"`）；默认引擎全量 |
| 配色方案子集（深色字 / 浅色字） | `schemes: 'dark'/'light'/[索引]` | 已有：`"schemes": "dark-text"` / `"light-text"` / `[索引]`；没有深色字方案的风格 validate 会提醒 |
| 情绪标签过滤 | `MOODS` | 已有：`moods`（calm editorial emotional glitch graphic horror pop） |
| 镜头检查器 | `jz_cuts_at` | 已有：`ave lyric show film.json --time t` |
| 按行钉死部件 | — | 已有：`lines`（按歌词文本找行）、`ave lyric pin / unpin`、编辑器里逐行钉 |
| 竖屏、中间留空 | 9:16 + `centerFree` 上下带 | 已有：`centerFree` + `centerDir`，实测中间带 0–1 % 的歌词像素 |
| JIZURA 自己的全屏闪 | 关掉，由后期统一管闪烁预算 | 已有 `fx.flash` |
| 歌词跟拍（`beatSync`）跟随拍子图 | 按真实拍点 | 已补（本分支）：有拍子图 `"beats"` 时用它，没有才用固定网格 `bpm`/`beatOffset` |
