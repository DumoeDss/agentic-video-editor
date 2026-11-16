# 出片与交付

## 1. 母版（16:9）

```sh
ave render film.json -o out/film.mp4 > out/render.log 2>&1      # 放后台
ave frame out/film.mp4 --every 5 --width 320 --cols 6 -o out/review.png
ave check out/film.mp4
ave audio out/film.mp4
```
- 母版：H.264（CRF 18）、AAC、BT.709，`+faststart`。
- **要多久**：4 分 8 秒的 1080p（带歌词引擎）本机 380–495 秒（字安静时约 400 秒，副歌用满引擎的背景、镜头、效果时约 490 秒），约 18–20 帧 / 秒（`… in 403.08s (1.62s per video second)`）。
  按“片长 × 1.5–2”估；机器慢、Chrome 被别的东西占着会更久。
- **怎么等**：后台跑、输出进日志。日志每几秒一行 `render 5025/7446 frames  18.5 fps  eta 131s`（已渲 / 总帧数、速度、
  预计剩余秒数），最后是文件、大小、用时。等的时候做别的（自查表、竖版工程、看工程帧），不要隔几秒读一次日志；
  只在需要时看最后一行。命令结束（日志最后的 `EXIT 0`）再做下一步。
- 先要快速看整体：`ave render film.json -o out/draft.mp4 --preview`（一半大小，几倍快）；只重渲一段看改动：
  `ave render film.json -o out/part.mp4 --from 1:50 --to 2:20`。
- 看成片文件本身的联系表；`ave check out/film.mp4` 只查闪烁。

**响度：`ave audio film.json` 和 `ave audio out/film.mp4` 量的不是一个东西**

| 命令 | 量什么 | 什么时候看 |
|---|---|---|
| `ave audio film.json` | 按 `render` 的方式现场混音再量：`input` = 混音（原歌）进总线之前，`output` = 过了总线（`"audio": {"loudness": -14}` 归一 + 限幅）之后——**`output` 是预测成片会是多少** | 出片前调响度 |
| `ave audio out/film.mp4` | 成片文件本身（AAC 编码之后），没有总线：`input` 和 `output` 是同一个数 | **交付的数字看这个** |

一首 4 分钟的歌：工程 `input -6.1 LUFS`（原歌本来就很响、峰值超过 0 dBFS）→ `output -14.0 LUFS`、true peak −6.7 dBTP；
成片 `-14.1 LUFS`、true peak −4.0 dBTP。响度基本一致；**峰值在 AAC 编码后会升高**（这里升了 2.7 dB），所以 true peak
只认成片的数。合格：成片 −15 到 −13 LUFS、true peak ≤ −1 dBTP。

## 2. 分享码率与 720p 预览

从母版重新编码（不用重渲）：
```sh
ffmpeg -v error -y -i out/film.mp4 -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 192k -movflags +faststart out/film_share.mp4
ffmpeg -v error -y -i out/film.mp4 -vf scale=1280:-2 -c:v libx264 -preset medium -crf 25 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 128k -movflags +faststart out/film_preview720.mp4
ave probe out/film.mp4 out/film_share.mp4 out/film_preview720.mp4
```
4 分 8 秒的例子：母版 192.5 MB，分享版 138.7 MB，720p 39.2 MB。

## 3. 竖版（9:16）：重排，不是裁切

```sh
node <skill>/scripts/vertical.mjs film.json -o vertical.json --title "<歌名>" --sub "<作者>"
ave validate vertical.json
ave frame vertical.json --at 3,50,120,200 --cols 4 --width 270 -o out/vertical.png
ave render vertical.json -o out/vertical.mp4
```
- 脚本做的：横版片子（`comp` 片段，`hideTracks` 去掉所有带字的轨道：歌词、标题卡，以及字下面的晕 `scrims`）放在画面中间的带子里；背后是
  插画天空层的模糊版，压暗；顶部小标题。
- 歌词：横版用歌词引擎时，脚本把那些片段复制过来，改成 9:16 设计、字在带子上下两条带里（`centerFree` +
  `"centerDir": "tb"`），带子默认 16:9（完整画面）；上下两条带的底是暗的，所以横版里深色字的段落换成同一风格的浅色字配色（`"schemes": "light-text"`；风格和字体不变），标题挪到最上面。横版用文字片段时，脚本之后再跑
  `ave lrc clips lyrics/mv.lrc --project vertical.json --layout vertical --to <片尾秒数>`，带子默认 `6:5`（中间部分更大）。
- 检查：带子里的主角没有被切掉（`6:5` 切掉了就用 `--band 16:9`）；字不压在带子上；`ave layout vertical.json --every 2`。

## 4. 交给用户

列出文件、大小、时长（`ave probe`），说清你验证了什么（联系表、可读性、闪烁、响度）、哪些没验证（比如没在手机上
看过竖版）。不要替用户上传或发布。
