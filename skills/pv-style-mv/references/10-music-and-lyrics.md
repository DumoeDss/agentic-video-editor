# 听歌与歌词

## 1. `ave beats --map` 的每一部分

```sh
ave beats media/song.mp3 --map
```
- **tempo**：`steady` = 速度稳定（多数电子编曲、流行 / 动画曲）；`drifts N %` = 速度在漂（乐队现场、AI 生成的歌、渐慢），
  这时一个固定 bpm 撑不过 30 小节，必须用拍子图（下一节）。`confidence` 低于 0.35：节拍不可靠，剪辑点优先用
  歌词行和段落线。
- **beats**：第 0 拍 = 第一个强拍；`pickup` = 它前面的弱起拍。
- **sections**：音乐变化的小节线（按和声、音色、响度的变化找的）。同一个字母 = 两段明显相像；`energy` 是相对
  最响那段的分贝数（0 dB 最响）。自动分段只是候选：对照歌词定名字——歌词重复出现、能量高、前面有 `drop` 的通常
  是副歌；最安静、只有一两件乐器的是前奏 / 间奏 / 落 sabi。分得太粗时（一段 50 小节）以歌词为准细分。
- **stops**：音乐忽然空掉的地方（≥ 13 dB 的跌落）。最好的“静”：冻结画面、切黑、屏住呼吸，下一拍再爆发。
- **impacts**：`drop`（低音进来）、`breakdown`（低音走掉）、`return`（停顿后回来）、`hit`（最强的几下）、
  `section`、`last_hit`、`end`。大动作放这里。
- `--click clicks.wav`：歌 + 节拍点击声（强拍高音）。你听不到，但可以交给用户确认节拍对不对。
- `--write analysis.json`：全部数据 + 每帧的包络（`rms` `low` `mid` `high` `onset`，0..1，30 fps），给 module 片段或
  Blender 脚本用（`06-3d.md`）。

## 2. 拍子图写进工程，以及之后能写什么

```sh
ave beats media/song.mp3 --project film.json
```
工程里多了 `"beats"`（每一拍的时间）、`"bpm"`、`"beatOffset"`、`"beatsPerBar"` 和 markers。之后：

| 写法 | 意思 |
|---|---|
| `"start": "16bar"` | 第 16 小节的第一拍（真实时间） |
| `"start": "@section3"`、`"@drop1"`、`"@stop2"` | 段落、低音进入、停顿 |
| `"start": "@section3-1b"` | 段落前一拍（适合提前开始的动作） |
| `"duration": "2b"` | 从片段开始数两拍（速度漂也准） |
| `"start": "40.17~b"` | 离 40.17 秒最近的拍；`~bar` 最近的小节线、`~8` 最近的半拍 |
| `"start": "@l15~bar"` | 第 15 句歌词附近的小节线（先 `ave lrc markers` 写入行标记 `l1…`） |

`ave info film.json` 打印每个 marker 的秒数和帧号，以及开头 / 结尾的速度。歌在片子里不从 0 秒开始时：
`ave beats media/song.mp3 --project film.json --offset 2.5`。

## 3. 节拍脉冲：让东西跟着拍子动

任何可动画的字段都可以写成 `{"pulse": {…}}`，读工程时按拍子变成关键帧：

```jsonc
// 副歌每个强拍轻推一下（放在镜头组里面的一个组上，和外面的缓推叠加）
"scale":  { "pulse": { "on": "downbeats", "from": "@chorus", "to": "@chorusEnd", "base": 1, "peak": 1.025, "decay": 0.35 } }
// 光晕在副歌每个强拍亮一下
"opacity": { "pulse": { "on": "downbeats", "from": "@chorus", "to": "@chorusEnd", "base": 0.5, "peak": 1, "decay": 0.6 } }
// 调整层里的色散每拍一跳
"filters": [{ "type": "chromaticAberration", "amount": { "pulse": { "on": "beats", "from": "@chorus", "to": "@chorusEnd", "base": 0, "peak": 7, "decay": 0.25 } } }]
```
`on`：`beats` / `downbeats`（= `bars`）/ `halfbeats` / 时刻列表（`["@drop1", "@section5"]`）；`every: 2` 隔一拍；
`shift: 2` 每小节第三拍；`attack` 提前多少秒开始升。分寸：缩放 1.02–1.04，色散 4–8 px，光 +0.3–0.5。
全屏闪光不要用 `beats`——会超过每秒 3 次（`ave check` 会拦）；闪光用时刻列表，只放在段落第一拍。

## 4. 歌词：LRC

```sh
ave lrc check lyrics/song.lrc --project film.json
ave lrc clean lyrics/song.lrc -o lyrics/mv.lrc
```
- 时间戳 `[分:秒.百分秒]`（三位小数也行），一行几个时间戳 = 唱了几遍。播放器导出的 LRC 开头常有 JSON 作者行、
  `作词 : …` 行、空时间戳：都会被认出并跳过，`check` 会列出来。
- `clean` 产生一份只有歌词、按时间排好、格式统一的副本——在副本上加标记，原文件不动。最后一句后面的结束标记
  （`[04:07.39]-` 或只有时间的一行）留在副本里：它说的是最后一句唱到哪里，歌词动效片段会让最后一句留到那时
  （没有它，分镜按音乐结束处算，`03-storyboard.md` 第 3 节）。
- 标记（写在副本里）：

  | 标记 | 文字片段（`ave lrc clips`）里变成 | 用量 |
  |---|---|---|
  | `/` | 换行（同一个片段里两行） | 一行太长、或要按意群断 |
  | `*词*` | 用 `lyricEmph` 样式的一段（强调色） | 每段副歌 1–2 处 |
  | 行尾 `!` | 再叠加 `lyricKime` 样式（更大、弹出） | 每段副歌最多 1 行 |
  | `行|注` | 注释（文字片段里不显示） | 罕用 |
  | `[interlude]` | 间奏：前一句不再拖到这里 | 长间奏前 |

- 行标记：`ave lrc markers lyrics/mv.lrc --project film.json` 写入 `l1`、`l2`……，之后 `"@l12"` 就是第 12 句的时间。
- 文字片段（没有歌词动效引擎时分镜脚本用 `--text plain` 自己排；`ave lrc clips` 用于附加的对照字幕、或手工排一段）：
  `ave lrc clips lyrics/mv.lrc --project film.json [--from s --to s] [--track 名字] [--style 样式]
  [--layout bottom|top|center|left|right|vertical] [--lead 0.15]`。每句从“唱出前 0.15 秒”到下一句开始；样式只写
  一次（`lyric` / `lyricEmph` / `lyricKime`，已存在的不覆盖），之后改样式就改了全部句子。

## 5. 字为什么比声音早一点出来（提前量）

文字片段从唱出前 **0.15 秒**开始（`--lead 0.15`）；歌词引擎的片段从它第一句前 **0.2 秒**开始（`typeset` 本来就把每句提前
0.2 秒放出来）。这是故意的：
- 眼睛读字比耳朵听到声音慢。字和声音同时出现，观众会觉得字“晚了半拍”；早 0.1–0.25 秒看起来才是“同时”。
- 字有入场动画（淡入、模糊、擦除，通常 0.2–0.4 秒）。提前开始，唱出第一个音时字已经基本立住了。
- LRC 的时间戳是人打的点，常常比真正开口晚几十毫秒。

所以 `ave lrc check` 的时间、`ave lyric show` 的行时间、片段的 `start` 差 0.15 / 0.2 秒是对的，不要“修”回去。只在整份
歌词都明显早或晚时才改：`ave lrc clean … --shift <秒>`（整份平移），或文字片段的 `--lead`。

## 6. 弱起：一句在小节线之前就开口

`ave lrc check` 的 `beat (bar.beat, off)` 列给出每句开口落在第几小节第几拍。`x.4`（或 `x.3.5`、`x.3`）= 上一小节的最后
一拍（半拍）就开口了，下一小节的强拍才是这句的重心——这是弱起。段落线（镜头切换）照样放在小节线上；分镜脚本按
“这句的中点唱在哪个镜头”分句，所以弱起句跟后面的段落走，字比新画面早出现一点（`03-storyboard.md` 第 2 节）。
`storyboard.mjs check --storyboard storyboard.json` 会逐条列出 `note  pickup: …`；被片段边界截断的句子是 FAIL，不是 note。

## 7. 一句歌词几个镜头（`/` 和 `!`）

分镜脚本默认每句一个镜头、从出现保持到唱完。要切开一句，在 `lyrics/mv.lrc` 里那一句中间写 `/`（`風が少しだけ/冷たい夜に`）：
它就在那里切成两镜，两镜同一个版式。行尾 `!`（决め行）在默认下本来就是一个镜头，`!` 让它更强调；开着 `unify` 时它是
一个大镜头。副歌想按词打点、想要引擎自己的快切，见 `09-lyric-motion.md` 第 8 节（`"split": "engine"` + `fx.density`）。
确认切得对：`ave lyric show film.json --line <n>` 列出那一句的镜头。

## 8. 歌词从哪来：三档，都要用户校对

错字和错时都会烧进每一帧，所以不管歌词怎么来的，**用户过目之后才往下做**（`SKILL.md` 的第一个检查点）。

1. **官方歌词**（永远先问）。带时间的 LRC 直接用：网易云、QQ 音乐、Apple Music 等的歌词大多能导出。官方文本还定了写法
   （汉字还是假名、在哪换行），识别出来的文字代替不了它。只有文字、没有时间：第 2 档。
2. **有字、没时间**：本机**强制对齐**——把已知的文字对到人声上，得到每句（还能到每个字）的开始时间。
3. **只有歌**：本机**识别**出文字（跑几遍、互相对照），再对齐；没把握的句子标出来交给用户。这时仍然请用户找官方歌词。

本机识别、对齐不是把歌发到外部服务：模型在这台机器上跑。这个 skill 不带这些工具、不带模型；第一次需要时由你在当时的机器上
装，装之前告诉用户装什么、多大、放在哪。

**先整理文本**（对齐和校对都按它）：一行一句、按唱的顺序；副歌唱几遍就写几遍（文本里只写了一遍的要展开）；`[Chorus]`、
「作词 / 作曲」、空行这些不是歌词的去掉；和用户确认这份文本，它就是片子里的字。

**装**
- **放哪**：一个独立的文件夹（例如工程旁的 `tools/asr/`，或用户指定的盘），Python 虚拟环境（`python -m venv`）和模型都放进去；
  模型的下载位置用环境变量指过去（Hugging Face 的 `HF_HOME`、PyTorch 的 `TORCH_HOME`；faster-whisper 也可以给 `download_root`），
  不要让它们默认落进系统盘的用户目录。一套下来约 1–3 GB。
- **装什么**（按机器和语言选一套）：
  - 人声分离——准确度提高最多的一步：Demucs，或 UVR 的 MDX-Net ONNX 模型（onnxruntime 跑，CPU 一首约两分钟）。
  - 识别：faster-whisper 的 `large-v3`（有 NVIDIA 显卡用 CUDA，一遍不到一分钟；只有 CPU 用 int8，慢几倍）。
  - 对齐：WhisperX（Whisper + 按语言选的 wav2vec2 对齐模型）、stable-ts 的 `align`（把给定的文字对到音频上），或 torchaudio 的
    `MMS_FA`（CTC 强制对齐；文字先转成拉丁字母：日语按假名转罗马字，`pykakasi`；中文转拼音，`pypinyin`）。
- 装完先拿 30 秒试跑：确认能出结果，估出整首要多久，再整首跑。

**对齐（第 2 档）**
1. 分出人声（`vocals.wav`），转成 16 kHz 单声道。
2. 每句先要一个大概的开始时间（±1 秒）：在人声上跑一遍识别、只取它的时间，或按段落手给。
3. WhisperX、stable-ts 的 `align` 可以把整首的文字直接对到整首人声上（它们自己切段），第 2 步可省；纯 CTC 的对齐（`MMS_FA`）
   要一次对一段（同一段落的几句，最多约 8 句），窗口从这几句的大概时间裁出来，整首一起对容易整体漂。英语按词直接对；韩语
   先转成拉丁字母。
4. 写成 LRC（`[mm:ss.xx]文字`），`ave lrc check lyrics/song.lrc --project film.json`。

一个示意（工具的参数以当时装的版本的 `--help` 为准）：
```sh
demucs --two-stems=vocals -o tools/asr/sep media/song.mp3          # → tools/asr/sep/htdemucs/song/vocals.wav
```
```python
import stable_whisper                                               # stable-ts
m = stable_whisper.load_model('large-v3', download_root='tools/asr/models')
r = m.align('tools/asr/sep/htdemucs/song/vocals.wav', open('lyrics/plain.txt', encoding='utf8').read(), language='ja', original_split=True)
with open('lyrics/song.lrc', 'w', encoding='utf8') as f:
    for s in r.segments:
        f.write(f'[{int(s.start // 60):02d}:{s.start % 60:05.2f}]{s.text.strip()}\n')
```
识别（第 3 档）同理换成 faster-whisper：`WhisperModel('large-v3', download_root=…)` 的 `transcribe(…, language='ja', beam_size=8,
vad_filter=False, condition_on_previous_text=False)`。

**识别（第 3 档）**
- **在分出的人声上跑**，不要在混音上；**关掉 VAD**（语音活动检测会把拉长的元音当成静音，吞掉一大段）；beam 8 左右；不拿上一段的
  文字当提示（`condition_on_previous_text=False`），否则一段幻觉会一路传下去。
- 换输入（两种分离模型的人声、中置声道）和参数跑几遍，逐句对照：几遍都一样的可信；不一样的标「没把握」，列出候选。
- **常见幻觉，见到就删**：静音、间奏、和声上冒出的「ご視聴ありがとうございました」「チャンネル登録…」「作詞・作曲・編曲 …」
  「字幕…」、成串重复的短词。没有词的哼唱段标成「（哼唱）」，不要编词。漏掉的一整句几遍里都看不出来——这也是要官方歌词的原因。
- Whisper 给的词时间偏早（另一套流程实测 0.04–2 秒，中位约 0.6 秒，长音之后最明显）：**不能当开始时间**，开始时间用对齐的。

**校对**
- 先自己查：每句的开始时间对着拍子图看（`ave lrc check --project` 的 `beat` 一列）——好的结果多半落在某个 16 分音符格点之后
  几十毫秒；落在一段静音里的开始时间，多半是把上一句的尾巴当成了这一句的头，挪到人声起来的地方。
- 给用户看：一张表（序号、时间、文字、没把握的标记和候选），加一个边听边看的预览——把工程复制一份 `proof.json`，
  `ave lrc clips lyrics/song.lrc --project proof.json --layout center` 把每句放成一个文字片段，`ave preview proof.json`。
- 用户改定的版本才是 `lyrics/song.lrc`；之后再改字，回到第 4 节重新 `ave lrc clean`。

不要凭感觉给每行平均分配时间——字和声音对不上，比没有字幕更糟。只有部分行有时间时，`ave lrc check` 会列出没有时间的行
（`… without a time (rows …: give them one)`），`ave lrc clips` 只放有时间的行。
