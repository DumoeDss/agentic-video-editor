# 多场景手书风

多张图（生成的、用户给的、实拍的、或程序化插画的几个题材 / 取景），每个镜头一个组，按小节切；转场、冻结、碎裂、分格、巨字。
先把 `01-still-mv.md` 的 1–4 步做完（工程、拍子图、歌词），这里只讲多出来的东西。

**歌词和段落仍交给分镜脚本**（01 第 6–10 步：一张简单的底画 `art/scene.json`、分镜表、定风格、选部件、`check`），画面分两种放：
- 一镜一张图或一段实拍：分镜表那一行写 `"media"`（`04-pictures.md` 第 2 节）；
- 要转场、冻结、分格、巨字这些手写的镜头组：写进一个和歌一样长的工程 `scenes.json`（下面几节的写法，时间就是歌的时间），
  分镜表里用到它的那几行写 `"media": "scenes.json"`——它按歌的时间播放，盖住底画，歌词、颗粒、闪光照常在上面。
`scenes.json` 是手写的：用编辑工具直接改；`apply` 只重写 `film.json`，不动它。

## 1. 镜头表（先写在纸上）

一行一个镜头：`# | 小节 | 歌词 | 画面 | 动作 / 转场`。3–4 分钟的歌 40–80 个镜头；主歌镜头 2.5–5 秒（2–4 小节），
副歌 1–2 秒（2–4 拍），几个长镜头（≥ 8 小节）。每句歌词配一个“回答”它的画面：直接画出来、换成象征、或者只给字。
同一个母题（圆、线、碎片……）在全片反复出现、每次有一点变化：这是“作者感”的来源。

## 2. 镜头 = 组，放在 sequence 轨道上

```jsonc
{ "id": "shots", "type": "visual", "sequence": true, "clips": [
  { "id": "s01", "type": "group", "start": "0bar", "duration": "4bar", "filters": [{ "type": "lineBoil" }], "clips": [ … ] },
  { "id": "s02", "type": "group", "duration": "2bar", "transitionIn": { "type": "circleReveal", "duration": 0.5 }, "clips": [ … ] },
  { "id": "s03", "type": "group", "duration": "6b", "clips": [ … ] }
] }
```
- 长度写小节 / 拍（拍子图下是真实拍子），一个镜头变长，后面的全部跟着走。
- 切在强拍上；副歌第一拍、`drop`、`return` 是大动作的位置；歌词句子开头可以用 `"@l15~b"` 吸到最近的拍。
- 每个镜头组里：背景图（推拉）、人物（前景）、粒子、各自的 `gradientMap`（换镜头 = 换色板时，转场自然混合两套色）。
- 整片统一的质感（颗粒、暗角）放在最上面的调整层；只作用于画面的效果（色板、辉光、色散）放在画面轨和歌词轨之间。

## 3. 参考工具箱：常见“场景”在 ave 里怎么做

| 场景 | 做法 |
|---|---|
| 插画镜头（背景 + 推拉 + 人物 + 粒子） | `image` + `scale`/`position` 关键帧；视差 = 多层不同速度；人物摇摆 = `"filters": [{ "type": "shake", "amount": 2, "rotation": 0.6, "frequency": 0.5 }]`；粒子 `particles` |
| 剪影 / 轮廓光 | 剪影：人物加 `duotone`（两色都写剪影色）；轮廓光：同图复制一层，`duotone` 暖色 + `softBlur` 3 + `"blend": "add"`，往光源方向偏几像素，放在人物下面 |
| 字从身后穿过 | 人物放在歌词轨上面的轨道（`ave guide recipes text-behind`） |
| 每拍砸一个巨字 | `text` + `repeat`（见下例）+ `pop` 入场；镜头冲击 = 外层组 `scale` 的 `pulse`；速度线 `particles` `speedLines` / 集中线 `focusLines` |
| 安静的字卡 | 黑底 `color` + 一行小字 `typewriter` + 一条细线 `shape` |
| 冻结 / 倒放 / 慢放某个镜头 | 组的 `timeRemap`（`ave guide recipes freeze-shatter`）；冻结时外层镜头继续缓推，画面才“活” |
| 碎裂 | 转场 `shatter`；物体碎掉：物体单独一条轨，下一个片段是空组，用 `shatter` 转过去 |
| 融化 / 墨迹 / 撕开 | 转场 `liquidMelt` / `inkBleed` / `pageCurl` |
| 漫画分格 | 几个组，各带一个斜边多边形 `mask`（`"type": "path"`），按八分音符错开出现，每拍推近一点 |
| 每拍一个小镜头 | sequence 上一串 `"duration": "1b"` 的组；拍子快（> 150 BPM）用 `"2b"` |
| 落下的照片 / 回忆 | 组（白框 `shape` + 图）旋转、位移落下；手写说明 `typewriter`；离场 `filmBurn` |
| 光、萤火、雨、雪、花瓣 | `particles` 的 `rays` `fireflies` `rain` `snow` `petals`；光晕 = 径向 `gradient` + `"blend": "add"` |
| 一根线穿过画面 | `path`（`points` 整体关键帧）+ `trimEnd` 从 0 到 1 + `bloom` |
| 隧道（穿过一圈圈字） | `text` + `repeat`，每个副本 `scale` 指数放大、透明度渐出 |
| 残像结尾 | 标题文字 + `invert` 或 `duotone` 冷色，`fadeOut` 3 秒，片尾在音乐静下后多留几秒 |
| 2 拍画（手绘的节奏） | 画出来的东西放进 `"drawRate": 12` 的组；镜头（外层组）保持平滑；全画面 `lineBoil` |

巨字砸拍（4 拍 4 个字，每拍一个，外层每拍一冲）：
```jsonc
{ "id": "slam", "type": "group", "start": "@section3", "duration": "4b",
  "scale": { "pulse": { "on": "beats", "base": 1, "peak": 1.06, "decay": 0.2 } },
  "clips": [
    { "type": "color", "color": "#0a1230" },
    { "type": "particles", "kind": "focusLines", "color": "#f4f7ff", "count": 70 },
    { "id": "slam-{n}", "type": "text", "start": "@section3+{i}b", "duration": "1b", "fontSize": 460, "fontWeight": 900, "color": "#f4f7ff",
      "animIn": { "type": "pop", "duration": 0.12 },
      "repeat": { "count": 4, "vars": { "text": ["走", "り", "出", "せ"] } } }
  ] }
```
（`"8b"` 这类写法在组里也是**整首歌**的第几拍，所以写成“组开始的那个标记 + 第几拍”：`"@section3+{i}b"`；`repeat` 的 `{i}` 从 0 起。）

## 4. 转场：从画面里来，别做装饰

| 想要 | 用 |
|---|---|
| 硬切 | 不写转场（大多数镜头） |
| 叠化 | `crossfade` |
| 闪白 / 闪色 | `glowFlash`（`color`）；黑场 `fadeBlack` |
| 圆形开合（太阳 → 灯 → 句号的形状匹配） | `circleReveal`（`center` 放在两个画面共有的圆上；`"mode": "close"` 收拢） |
| 推、擦、条带 | `push`、`softWipe`（`softness: 0` 硬边）、`stripes`、`blinds` |
| 冲进去 | `crossZoom`、`zoom` |
| 墨、碎、烧、融 | `inkBleed`、`shatter`、`filmBurn`、`liquidMelt` |
| 物体扫过画面（栏杆、门、书页） | 下一个镜头放在上一层轨道，用旋转的 `path` 遮罩露出来，再加一条 `shape` 当那个物体 |
全部转场与参数：`ave list transitions`。一段音乐里最多一两种转场；段落交界才用大转场。

## 5. 审片

同一张画撑全曲（`08-review.md`），再加：每个镜头的中点出一张（`ave frame film.json --at <各镜头中点> -o out/shots.png`），
先看节奏和构图；转场看 `ave frame film.json --sheet auto`（它会挑转场中点）。
