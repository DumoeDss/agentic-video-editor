# 审片：清单与常见毛病

审片是质量的主要来源：至少两轮（工程联系表 → 改 → 成片联系表 → 改）。每轮都**看图**，不要只看命令的 ok。

## 一轮审片跑什么

```sh
ave validate film.json
ave frame film.json --sheet auto -o out/sheet.png
ave frame film.json --at <主歌一点>,<副歌第一拍前后>,<决め行>,<片尾> --cols 4 --width 480 -o out/passN.png
ave layout film.json --every 2
ave check film.json
ave audio film.json
```
成片后再：`ave frame out/film.mp4 --every 2.5 --width 320 --cols 6 -o out/review.png`、`ave check out/film.mp4`。
联系表里看到一张奇怪的（全黑、全白），先在它前后各出几帧再判断：可能是设计好的“静”或闪光。

## 清单（每轮逐条过）

- [ ] **歌词**：每行读得完（`ave lrc check` 没有 `← short`，或已合并）；`ave layout` 没有 `hard to read`；
      字不压光源、不压人脸；主歌、副歌字号不同；没有落单的一两个字的换行。
- [ ] **节拍**：大动作（推近、闪光、换镜头）落在强拍上；歌词跟着声音（弱起的句子提前出现是对的）。
- [ ] **疏密**：主歌安静；副歌明显更强；至少三处“静”；结尾落在一个想法上（切在最后的重音、残像），不是随手淡出。
- [ ] **颜色**：全片一套色；强调色只出现在强调的地方；白天的画面没有发灰的辉光，夜晚的字是浅色。
- [ ] **闪烁**：`ave check` 是 `flashes: ok`；没有红色频闪。
- [ ] **声音**：约 −14 LUFS；片尾音乐有淡出或落在静音上。
- [ ] **署名**：歌名、作者按用户给的写，拼写一致；片头不和第一句歌词打架。
- [ ] **竖版**（做了的话）：主体没被切掉；字在带子下方、读得清；顶部标题和带子之间有空隙。

## 常见毛病

| 现象 | 原因 | 修 |
|---|---|---|
| 字在天空亮处发虚 | 浅色字压在亮色上 | 移到暗带；加柔和阴影（`blur` 12–16、`#000000aa`）；或在字后放一条半透明的暗色渐变 |
| 整片像一张静止的壁纸 | 只有缓推 | 副歌换取景、加 `pulse`、换粒子；每 8–16 小节一点变化 |
| 副歌没有“爆” | 副歌和主歌一样 | 副歌第一拍：推近 + 一次闪光 + 更大的字；副歌里强拍脉冲 |
| 太吵、看不清在演什么 | 效果全开 | 一个镜头一个主效果；色散、故障只在副歌强拍 |
| 字闪进闪出太快 | 句子短、唱得快 | 两句合成一个片段（歌词副本里写成一行，用 `/` 分开） |
| 联系表第一张是黑的 | 片头 `fadeIn` | 正常；另出封面 `ave frame film.json --time 3 -o out/cover.png` |
| `ave check` 报 `NOT deterministic` | module / HTML 片段用了随机数或时间 | 用 `ctx.random` / 帧号；`ave guide ref modules` |
| `ave check` 报 FLASHES | 闪光太密 | 闪光只放在段落第一拍；脉冲用 `downbeats` 或 `every: 2` |
| 片尾多出几秒空白 | 某个片段的 `end` 超过 `filmEnd` | 所有片段 `"end": "@filmEnd"`；`ave info` 查最长的那个 |
| `validate` 说字体只在本机有 | 用了系统字体 | 别的机器要一样，就把允许分发的字体文件放进工程的 `"fonts"` |
