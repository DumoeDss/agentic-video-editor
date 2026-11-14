# 用歌词动效引擎代替文字片段（lyricMotion）

文字片段（`ave lrc clips`）稳、好控制，是这个 skill 的默认。另一条路是 `lyricMotion` 片段：由用户本机的歌词动效
引擎（JIZURA，不属于 ave）自动排版、做动效——更“文字 PV”，但外观由引擎决定，需要挑。

## 1. 有没有引擎

```sh
ave doctor --no-browser
ave list lyric-looks
```
`ok   lyric motion engine: JIZURA … at …` = 有；`ave list lyric-looks` 列出风格。没有就继续用文字片段。

## 2. 用法（替换歌词轨）

在 `film.json` 里把 `lyrics` / `chorusLyrics` 两条轨换成一条：
```jsonc
{ "id": "lyrics", "type": "visual", "clips": [
  { "id": "lyric", "type": "lyricMotion", "start": 0, "end": "@filmEnd", "lyricsFile": "lyrics/mv.lrc",
    "look": "noir", "seed": 7, "typeset": true, "unify": true, "beatSync": true, "fx": { "flash": false } }
] }
```
- 仍然放在调色调整层**之上**（字不吃色板），人物前景放在它之上（字从身后穿过）。
- `"fx": { "flash": false }`：闪光交给你自己的 `flash` 轨，好统一控制闪烁次数。
- 歌词标记（`/`、`*强调*`、`!`）引擎也认。
- 白天 / 高调的画面需要深色字：用 `"colors"` 覆盖风格的颜色（`ave guide ref lyric-motion`）。
- 审片同文字片段：`ave layout --every 2` 也检查歌词动效层的可读性；改了 `seed` 或风格，整片的排版都会变，要整片重看。

## 3. 预留：歌词层的新能力（等合入后补写）

以下能力在另一个分支开发中，合入后这一节会写成具体做法并重跑自测；在此之前不要假设它们存在：

- **部件目录与黑名单**：列出引擎的排版 / 镜头 / 装饰部件，并在工程里排除不想要的（不透明卡片、整屏色块、
  漫画式装饰）。——待补
- **配色子集**：只用深色字或只用浅色字的配色方案（按画面明暗选）。——待补
- **一部片多套方案**：主歌、副歌、间奏用不同风格，按镜头或段落切换且衔接自然。——待补
- **镜头检查器**：查某一时刻用了哪些部件，定位“这一帧为什么难看”。——待补
- **逐句钉部件**：给某一句指定排版 / 入场，不受随机种子影响。——待补
