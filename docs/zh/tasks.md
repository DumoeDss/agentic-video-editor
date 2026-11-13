# 常见任务

下面的做法在编辑器里和直接改工程文件都可以。工程文件里的写法给出了最小的例子；完整字段见 [schema.md](../schema.md)。

## 换素材

- 同名替换：把新文件用同样的名字放进 `media/`（或工程里写的位置），编辑器自动重新载入。
- 换文件名：把片段的 `"src"` 改成新文件（路径相对于工程文件）。
- 素材比片段短时，最后一帧会定格，校验会警告差多少秒；把片段改短，或者用 `"in"`（素材入点，秒）从更早的地方开始。
- 先看素材：`node ave.mjs frame media/a.mp4 --sheet auto -o a.png` 直接给一段视频出联系表（不需要工程），`node ave.mjs audio media/song.mp3` 量一首歌的响度。
- 慢放（`"speed"` 小于 1）有顿挫感时，给视频片段加 `"frameBlend": true`：每一帧由前后两帧按比例混合，更顺滑、稍软。
- 竖拍的手机视频放进横屏工程：`"fit": "contain"`（完整显示，两边透明）或 `"cover"`（铺满，裁掉多余部分，默认）。

## 改字幕、标题

- 在画面上双击文字直接改，或在属性面板的「文字」里改。
- 同一类字幕用同一个样式：工程的 `"styles"` 里定义一次，片段里写 `"style": "caption"`；改样式的字号，所有字幕一起变。
- 长句子加 `"maxWidth": 1500` 自动换行，中文在字与字之间换行，英文在单词之间换行。
- 字幕看不清：加阴影 `"shadow"`、底板 `"background"`，或在字幕下面放一条从透明到深色的渐变衬底（模板里的 `scrim` 样式）。

## 加转场

- 效果库里的转场拖到两个片段之间的剪切点上。两个片段必须**首尾相接**（前一个的结束正好是后一个的开始）。
- 默认居中对齐：转场跨在剪切点两边，前一个片段要多播放半个转场时长、后一个要提前半个转场时长开始——视频素材在片段范围外要有画面，否则会定格。
- 克制：大多数剪切不需要转场，0.3–0.8 秒，一部片子一两种就够。片头从黑场淡入、片尾淡出到黑场用 `fadeIn` / `fadeOut`，不用转场。

## 卡点剪辑

```jsonc
"bpm": 120, "beatOffset": 0.1,          // 配乐的速度，和第一个强拍的时间（秒）
"markers": { "drop": "8b" },            // 起名的时刻
…
{ "id": "c2", "type": "video", "src": "media/b.mp4", "duration": "2b" }   // 2 拍长
{ "start": "@drop", … }                                                   // 放在标记处
```

配乐的速度和第一个强拍不用自己量：`node ave.mjs beats media/music.mp3` 会给出速度、第一个强拍、段落、最强的重音，以及最后一记重音和它的尾音（从哪里开始衰减、哪里低了 20 dB、哪里归于静音），并直接打印可以填进工程的 `bpm`、`beatOffset` 和 `markers`。

把镜头放在依次排列的轨道上（`"sequence": true`），每个镜头的长度用拍子写，切点自然落在拍点上。拖动片段时也会吸附到拍点。`node ave.mjs info 工程.json` 会列出每个时间换算成的秒数和帧号。

## 压低配乐（人声、旁白下）

- 最省事：配乐轨道的「fx」→「闪避」打开，选人声所在的轨道；人声出现时配乐自动压低（例如 −12 dB）。
- 只在几处压低：在配乐片段的音量线上加几个点，画出一个下凹。
- 整片响度：「总输出」设成 −14 LUFS，导出时自动调整并防止爆音。

## 把长曲剪短

同一首歌放两段：前一段从开头用到某个小节，后一段从歌曲结尾部分的某个小节开始，第二段设 `"crossfade": 0.3`（秒）交叉淡化。两个切点选在小节的同一个位置，就听不出接缝；让歌曲最后的重音落在落版出现的那一刻。

## 调色

1. 先逐个镜头平衡：曝光（偏移）、色温色调，看示波器的偏色读数（命令行 `ave scope` 的 cast 一行）回到中性。
2. 再定黑白点和对比度、饱和度。
3. 最后风格：在画面轨道之上、字幕轨道之下放一个调整图层，加一级校色和风格层，整片一致。
4. 「分屏」对比调色前后；命令行 `node ave.mjs scope 工程.json --time 4` 给出数字化的读数。

胶片感：调整图层上 `look`（warmFilm 等，强度 0.3–0.5）、`filmGrain`（0.1–0.25）、`lensVignette`（≤ 0.3）。宁淡勿浓。

把一个片段的调色导出成 LUT，给别的软件用（中间调细节这类要看邻近像素的部分 LUT 装不下，用 `--skip-spatial` 略过）：

```
node ave.mjs lut export 工程.json --clip shot1 -o look.cube --size 65
node ave.mjs lut info look.cube
```

从预设起步、让几个镜头一致：调色页的「预设」或效果库的「调色预设」给出起点；调好一个镜头后「复制调色」，在片段条里 Alt+单击其他镜头即可粘贴。命令行：

```
node ave.mjs color preset list 工程.json
node ave.mjs color preset apply 工程.json --preset film-print --clip shot1,shot2
node ave.mjs color copy 工程.json --from shot1 --to shot2,shot3
```

只调画面的一部分（天空、肤色、背景压暗）：在调色页加一层，用「限定器」的「吸管」框选要调的颜色，或在「窗口」页加一个形状；「键」切到「黑白」检查选区干不干净。命令行同样可以：先让取样给出限定器，粘贴进层里，再导出键看一眼：

```
node ave.mjs color sample 工程.json --clip shot1 --time 4 --at 600,300,80,80 --suggest-qualifier
node ave.mjs frame 工程.json --time 4 --matte shot1:1 -o key.png
```

## 用标题组件

效果库的「标题组件」里拖一个到画面轨道上，在属性面板改文字、颜色、位置和「整体大小」。命令行：`node ave.mjs list components` 列出全部，把 `presets/titles/<名称>/` 复制到工程旁的 `components/<名称>/`，再加一个 `"type": "html"` 片段。

## 竖屏

用竖屏模板 `node ave.mjs init 片子.json --template vertical`（1080×1920），或把 `canvas` 改成 `{ "width": 1080, "height": 1920, "fps": 30 }`。

手机应用会遮住画面的边缘：顶部约 250 像素（状态栏、频道标签）、底部约 400 像素（账号、文案、音乐）、右侧约 150 像素（点赞、评论、分享按钮）。文字和标志放在 x 60–930、y 250–1520 之内，居中的一行以 x 495 为中心；正文至少 48 像素，标题 90–160 像素。

横拍的素材放进竖屏有三种常见做法（`node ave.mjs guide recipes vertical-crop` 等给出完整工程）：

- 满屏裁切：`"crop": { "aspect": "box", "center": [0.4, 0.5] }` 取出和画面同比例的一块，`center` 加关键帧就是缓慢平移；
- 模糊背景加居中画面：同一段视频放两次，下层模糊变暗铺满，上层 1080×608 完整显示；
- 上图下文：画面放在上方的框里，文字在下方左对齐。

第一帧就是视频在信息流里的封面：短视频不要给第一个镜头加淡入，开场的标题从第一帧起就要看得见。

## 导出

```
node ave.mjs render 工程.json -o 成片.mp4               # 成片
node ave.mjs render 工程.json -o 小样.mp4 --preview     # 半尺寸、快速编码
node ave.mjs render 工程.json -o 片段.mp4 --from 10 --to 20
```

导出时会再报告一次警告（定格、响度），没有警告再交付。交付前直接检查成片文件本身：

```
node ave.mjs frame 成片.mp4 --every 1 --width 240 -o 检查.png
node ave.mjs audio 成片.mp4
node ave.mjs layout 工程.json --every 1
```

第三条按秒抽样整部片子，列出重叠、出画和难以看清的文字。
