# 出片与交付

## 1. 母版（16:9）

```sh
ave render film.json -o out/film.mp4
ave frame out/film.mp4 --every 2.5 --width 320 --cols 6 -o out/review.png
ave check out/film.mp4
ave audio out/film.mp4
```
- 母版：H.264（CRF 18）、AAC、BT.709，`+faststart`。65 秒 1080p 本机约 2 分钟。
- 先要快速看整体：`ave render film.json -o out/draft.mp4 --preview`（一半大小，几倍快）。
- 看成片文件本身的联系表；`ave check out/film.mp4` 只查闪烁；`ave audio` 约 −14 LUFS。

## 2. 分享码率与 720p 预览

从母版重新编码（不用重渲）：
```sh
ffmpeg -v error -y -i out/film.mp4 -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 192k -movflags +faststart out/film_share.mp4
ffmpeg -v error -y -i out/film.mp4 -vf scale=1280:-2 -c:v libx264 -preset medium -crf 25 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 128k -movflags +faststart out/film_preview720.mp4
ave probe out/film.mp4 out/film_share.mp4 out/film_preview720.mp4
```
65 秒的例子：母版 45.7 MB，分享版 29.3 MB，720p 6.6 MB。

## 3. 竖版（9:16）：重排，不是裁切

```sh
node <skill>/scripts/vertical.mjs film.json -o vertical.json --title "<歌名>" --sub "<作者>"
ave lrc clips lyrics/mv.lrc --project vertical.json --layout vertical --to <片尾秒数>
ave validate vertical.json
ave frame vertical.json --at 3,20,45,63.5 --cols 4 --width 300 -o out/vertical.png
ave render vertical.json -o out/vertical.mp4
```
- 脚本做的：横版片子（`comp` 片段，`hideTracks` 去掉所有带字的轨道：歌词、片头）放在画面中间的带子里；背后是
  插画天空层的模糊版（按片子的 `gradientMap` 色板上色），顶部小标题。`--band 16:9` 让带子显示完整画面
  （默认 `6:5`：中间部分更大）。
- 歌词按竖屏重新排：`--layout vertical` 放在带子下方，字号按宽度。字体、强调色从横版的 `styles` 里抄过来。
- 检查：带子里的主体（人物、太阳）没有被 `6:5` 切掉（被切就用 `--band 16:9`，或在 `vertical.json` 里给
  `picture` 的 `crop.center` 关键帧，逐段平移）；歌词换行没有落单的一两个字（在歌词副本里加 `/`）；
  `ave layout vertical.json --every 2` 没有 `hard to read`。

## 4. 交给用户

列出文件、大小、时长（`ave probe`），说清你验证了什么（联系表、可读性、闪烁、响度）、哪些没验证（比如没在手机上
看过竖版）。不要替用户上传或发布。
