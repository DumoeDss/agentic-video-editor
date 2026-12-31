# FAQ（よくある質問）

## フォント

### Q. 別マシンで開くと文字の改行位置や見た目が変わります

システムフォントは OS や端末ごとに異なるため、固定したいフォントはプロジェクトに同梱して宣言してください。

```jsonc
"fonts": [
  { "family": "BrandSans", "src": "fonts/BrandSans-Bold.ttf", "weight": 700 }
]
```

`ave fonts --project film.json` を実行すると、各フォントが `[ok, in the project]` / `[ok, installed]` / `[ok, from the font store]` / `[MISSING]` のどこから解決されているか一目で確認できます。

### Q. 不足しているオープンフォントは自動で取得されますか？

はい。SIL OFL または Apache ライセンスのフォント（Google Fonts 由来）がローカルに見つからない場合、`render` / `preview` / `layout` / `check` / `lyric try` 実行時に `.cache/fonts/` へライセンス文書付きで自動取得し、現在のユーザー向けにインストールします（管理者権限不要）。

- 自動ダウンロードを完全に無効化する：`--no-font-download` フラグ、`AVE_FONT_DOWNLOAD=0`、または `ave.config.json` に `{ "fonts": { "download": false } }`
- OS へのインストールを行わずストア保管のみにする：`AVE_FONT_INSTALL=0` または `ave fonts install --no-install`
- プロジェクトや JIZURA エンジン向けの事前取得：`ave fonts install --project film.json` / `ave fonts install --engine`

詳細は [docs/fonts.md](../../../fonts.md) を参照してください。

---

## GPU 描画とソフトウェア描画の決定論

### Q. 異なる PC や GPU でもビット単位で完全に同じフレームになりますか？

- **同一マシン・同一フォント・同一 Chrome ビルド**では、プレビュー一時停止・`ave frame`・`ave render` 間でビット単位に完全一致します（`ave frame --hash` で SHA-256 を検証可能）。
- **異なる GPU 間**では、WebGL2 シェーダーや Three.js モジュールの浮動小数点丸めにより最下位ビットにわずかな差が生じることがあります。視覚的には同等ですが、厳密なクロス環境一致が必要な場合は環境変数 **`AVE_GPU=software`** を指定してください（描画は大幅に遅くなります）。
- 現在使用中の WebGL レンダラー確認は `ave gpu`、決定論セルフチェックは `ave check film.json`、GPU 間の視覚許容差の数値比較には内蔵の 5 指標ビジュアル差分（`largest_block` / `mean_block` / `mean_pixel` / `far_pixels` / `flicker`）を使います。

---

## WebCodecs 書き出しと `ave render` の使い分け

### Q. ブラウザの WebCodecs MP4 書き出しと CLI の `ave render` はどちらを使えばいいですか？

| 観点 | ブラウザ WebCodecs 書き出し | CLI `ave render` |
| --- | --- | --- |
| FFmpeg 依存 | 不要（ブラウザ内蔵 `VideoEncoder` + `AudioEncoder`） | 必要（libx264 + AAC） |
| 対応範囲 | 動画・画像・テキスト・WebGL2 エフェクト／トランジション・ACEScct 調色・JIZURA 歌詞PV・音声ミックス | 全クリップ種別（独立 `html` iframe クリップ含む） |
| 得意な用途 | 編集直後のワンクリック確認・素早い共有書き出し | 本番納品・`-14 LUFS` 厳密正規化・`--chunk-cache` 増分レンダリング・`--all-variants` 一括出力・CI 自動化 |

独立した `html` iframe クリップを含むプロジェクトや、バッチ処理・厳密なラウドネス規定がある案件では `ave render` を使ってください。

---

## 同梱 JIZURA エンジンとブラウザ ESM

### Q. 歌詞PV（`lyricMotion`）を使うのに外部ツールを別途入れる必要はありますか？

不要です。`ave` は MIT ライセンスの **JIZURA** エンジン本体（`v0.13.0`、1,715 パーツ・27 スタイル）を `vendor/jizura/` にそのまま同梱しているため、追加設定なしで動作します。別のローカル版 JIZURA に差し替えたい場合のみ、環境変数 `AVE_LYRIC_ENGINE=<dir>` または `ave.config.json` の `"lyricEngine"` で上書きしてください。

### Q. 自分の Web アプリから JIZURA の決定論描画エンジンだけを使えますか？

はい。`npm run build:lyric-engine` を実行すると、Node.js 非依存の単一ファイル `dist/lyric-engine.browser.mjs`（MIT ライセンス表記付き）が生成されます。パッケージエクスポート `agentic-video-editor/lyric-engine` から `createLyricRenderer` と `listLyricStyles` を直接 `import` できます。

### Q. LRC の冒頭にある作詞・作曲クレジット行が歌詞として表示されませんか？

音楽プレイヤー形式の JSON クレジット行（`{"t":0,"c":[...]}`）、`作詞 : ...` / `Composer: ...` などのクレジット行、空タイムスタンプは自動で除外されます（除外内容は `ave validate` の `note:` に要約表示されます）。

### Q. 特定の歌詞パーツだけを差し替えたり、背景を覆う演出を禁止したりできますか？

- **特定の行だけ変更**：`ave lyric show film.json` で採用パーツを確認し、`ave lyric pin film.json --line 12 enter=slideL layout=vcols` で固定します（他行への副作用はありません）。
- **画面を覆うパーツや独自フォント・点滅パーツを除外**：クリップの `"deny"` に名前付きリスト（`"@opaque"`, `"@slates"`, `"@3d"`, `"@ui"`, `"@own-fonts"`, `"@flashes"` 等）を指定します。詳細は [docs/lyric-motion.md](../../../lyric-motion.md) を参照してください。

---

## チャンクキャッシュ・常駐デーモン・ディスク管理

### Q. 初回のフレーム出力や書き出しが少し遅いのはなぜですか？

初回実行時にヘッドレス Chrome の常駐レンダーデーモンを起動し、動画素材のプローブ・フレーム抽出キャッシュを作成するためです（初回数秒〜数十秒、以降は 1 コマンド ~0.7–1.2 秒程度に短縮されます）。デーモンは 10 分間アイドルが続くと自動終了します。手動で確認・停止する場合は以下を使います。

```sh
ave daemon status
ave daemon stop
```

デーモンを使わず都度フレッシュなブラウザで実行したい場合は `--no-daemon`（または `AVE_NO_DAEMON=1`）を指定します。

### Q. キャッシュが増えすぎたときや保存先を変えたいときはどうしますか？

`ave` はシステムのテンポラリフォルダやユーザープロファイルを汚さず、すべてリポジトリ内の `.cache/`（一時ファイルは `.cache/tmp/`、チャンクキャッシュは `.cache/chunks/`）へ書き込みます。

```sh
ave cache status            # 種別ごとのキャッシュ使用量を確認
ave cache clear chunks      # チャンクキャッシュのみ削除（vframes / audio / all 等も指定可）
ave cache prune             # 上限超過分の古い抽出フレームを削除
ave cache limit 5G          # 抽出フレームキャッシュの LRU 上限を変更
```

保存先を別ドライブへ移す場合は環境変数 `AVE_CACHE_DIR` / `AVE_TMP_DIR` を設定してください。また、`ave render` がフリーズしたブラウザで永遠に待たないように `--stall <秒>`（既定 180 秒）による自動リカバリ＆タイムアウト機構が組み込まれています。

---

## 映像・音声トラブルシュート

- **字幕が読みにくい**：`ave layout film.json --every 1` で背景に対するコントラスト不足（`hard to read`）を検出できます。テキストの `"shadow"`・`"background"` や、背後の暗幕グラデーション（scrim）を追加してください。
- **音が小さい／効果音が埋もれる**：`"audio": { "loudness": -14 }` を設定し、`ave audio film.json` の `clips against the rest of the mix` を確認してください。強調効果音は `0 LU` 前後、控えめなアクセントは `-3 〜 -6 LU` が目安です。
- **クリップ末尾で画面が止まる**：素材尺がクリップやトランジション必要尺より短くなっています。`ave validate` が不足秒数を明示するため、トリム調整・イン点変更・トランジション揃え変更を行ってください。
- **トランジションが付けられない**：`transitionIn` は同一トラック上で**隙間なく連続する**2 クリップ間にのみ設定できます。黒からのフェードイン／アウトには `fadeIn` / `fadeOut` を使います。

---

## OS 別ノート（Windows / macOS / Linux）

- **Windows 11（主要検証環境）**：フル自動受け入れテストを含む開発・検証の基準環境です。システムドライブの空き容量が少ない場合、`ave` 自体は別ドライブに置けますが `npm` キャッシュがシステムドライブを消費するため、先に `npm config set cache <別ドライブのフォルダ>` を設定しておくと安全です。
- **macOS / Linux**：Node.js ≥ 22.18、ffmpeg/ffprobe、ローカル Chrome/Edge が揃っていれば同様に動作します。`ave doctor` でブラウザ検出や WebGL ハードウェアアクセラレーションの状態を最初に確認してください。
