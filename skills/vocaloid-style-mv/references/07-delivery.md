# 出片与交付

## 1. 母版（16:9）

```sh
ave render film.json -o out/film.mp4
ave frame out/film.mp4 --every 5 --width 320 --cols 7 -o out/review.png
ave check out/film.mp4
ave audio out/film.mp4
```
- 母版：H.264（CRF 18）、AAC、BT.709，`+faststart`。4 分钟 1080p（带歌词引擎）本机约 8 分半。
- 先要快速看整体：`ave render film.json -o out/draft.mp4 --preview`（一半大小，几倍快）。
- 看成片文件本身的联系表；`ave check out/film.mp4` 只查闪烁；`ave audio` 约 −14 LUFS。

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
- 脚本做的：横版片子（`comp` 片段，`hideTracks` 去掉所有带字的轨道：歌词、标题卡）放在画面中间的带子里；背后是
  插画天空层的模糊版，压暗；顶部小标题。
- 歌词：横版用歌词引擎时，脚本把那些片段复制过来，改成 9:16 设计、字在带子上下两条带里（`centerFree` +
  `"centerDir": "tb"`），带子默认 16:9（完整画面）；上下两条带的底是暗的，所以横版里深色字的段落换成浅色字的风格（`ocean` / `sunset`），标题挪到最上面。横版用文字片段时，脚本之后再跑
  `ave lrc clips lyrics/mv.lrc --project vertical.json --layout vertical --to <片尾秒数>`，带子默认 `6:5`（中间部分更大）。
- 检查：带子里的主角没有被切掉（`6:5` 切掉了就用 `--band 16:9`）；字不压在带子上；`ave layout vertical.json --every 2`。

## 4. 交给用户

列出文件、大小、时长（`ave probe`），说清你验证了什么（联系表、可读性、闪烁、响度）、哪些没验证（比如没在手机上
看过竖版）。不要替用户上传或发布。
