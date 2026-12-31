# クイックスタート

インストールから最初の動画書き出し・外部プラグイン実行までを数分で体験する手順です。

## 1. 前提環境とセットアップ

以下を用意してください。

- **Node.js ≥ 22.18**：TypeScript をネイティブ実行するため、別途ビルドは不要です。
- **Google Chrome または Microsoft Edge**：インストール済みのブラウザをヘッドレス描画に使用します（追加のブラウザダウンロードはありません）。
- **ffmpeg と ffprobe**（PATH が通っていること）：`ave render` での H.264 / AAC エンコードや動画メタデータ解析に必要です。

リポジトリ直下でセットアップを実行します。

```sh
git clone https://github.com/DumoeDss/agentic-video-editor.git
cd agentic-video-editor
npm install
npm link
ave doctor
```

- `npm install` は `zod`・`playwright-core`・`esbuild` の 3 パッケージのみを導入します。
- `npm link` で `ave` コマンドを PATH へ登録します（グローバル登録しない場合は `node ave.mjs ...` に読み替えてください）。
- `ave doctor` は Node.js、ffmpeg/ffprobe、Chrome/Edge と GPU レンダラー、HTML-in-Canvas 対応、空きディスク容量、同梱 JIZURA エンジンや任意ツールをまとめて診断し、利用可能な機能と対処法を表示します。
- `examples/` やテスト用のサンプル素材を生成したい場合は、初回のみ `npm run assets` を実行してください（約 30 秒）。

## 2. テンプレートからプロジェクトを作成

まずは利用可能なテンプレートを確認し、新しいプロジェクトを生成します。

```sh
ave list templates
ave init my/film.json --template promo
```

主な組み込みテンプレート：

| テンプレート | 用途 |
| --- | --- |
| `promo` | ビート同期の 5 シーン構成・字幕・調色・`-14 LUFS` 正規化済みプロモーション動画 |
| `interview` | トーク／インタビュー向け構成 |
| `vertical` | 9:16 縦型ショート動画（セーフエリア設計済み） |
| `data` | グラフ・数値カード中心のデータ解説動画 |
| `lyric-mv` | 同梱 JIZURA エンジンを使う歌詞PV テンプレート |
| `still-mv` | 1 枚絵・マルチレイヤーで楽曲を通す PVスタイルMV テンプレート |

`my/film.json`（コメント付き JSONC）と `my/media/`（プレースホルダー素材）が生成されます。解像度やフレームレートを変えたい場合は `--width 1080 --height 1920 --fps 60` のように指定できます。

## 3. ブラウザ NLE で開いて編集する

```sh
ave preview my/film.json --open
```

ブラウザで `http://127.0.0.1:4870/` が自動的に開きます。

- **再生とシーク**：`Space` で再生／一時停止、`←` / `→` で 1 フレーム移動、`Shift+←` / `→` で 1 秒移動。
- **素材の差し替え**：`my/media/` 内のプレースホルダー素材を同じファイル名で上書きするか、画面へメディアファイルをドラッグ＆ドロップします。変更は自動検知され、約 0.2 秒でリロードされます。
- **文字の編集**：プレビュー画面上のテキストをダブルクリックして直接入力できます（`Ctrl+Enter` 確定、`Esc` キャンセル）。
- **即時保存**：すべての編集は `my/film.json` へ最小差分で直接書き込まれます。コメントや整形は維持されます。

## 4. 書き出し前のクイックチェック

書き出し前に CLI で全体を一瞬で確認しておくと手戻りを防げます。

```sh
ave validate my/film.json
ave frame my/film.json --sheet auto --waveform -o my/check.png
ave audio my/film.json
```

- `ave validate` はフィールド誤記・素材不足・フォント欠落・音量異常を 1 回ですべて報告します。
- `ave frame --sheet auto --waveform` は先頭・各カット開始点・各トランジション中点・末尾のコンタクトシートにミックス音声の波形を添えて出力します。
- `ave audio` は統合ラウドネス（LUFS）・LRA・トゥルーピークとトラック別レベルを計測します。

## 5. MP4 を書き出す（WebCodecs / CLI）

### 方法 A：ブラウザから WebCodecs で即時書き出し（FFmpeg 不要）

`ave preview` の上部ツールバーにある MP4 書き出しボタンをクリックすると、ブラウザ内蔵の `VideoEncoder` / `AudioEncoder`（GPU ハードウェアエンコード）で直接 MP4 を生成します。動画・画像・テキスト・WebGL2 エフェクト＆トランジション・調色・JIZURA 歌詞PV・ミックス音声に対応します。

### 方法 B：CLI で高速・本番書き出し（`ave render`）

```sh
# 半解像度・高速プレビュー書き出し
ave render my/film.json --preview -o my/draft.mp4

# 本番 H.264 + AAC 書き出し（カット境界チャンクキャッシュ有効）
ave render my/film.json --chunk-cache -o my/film.mp4
```

`--chunk-cache` を付けると、視覚的なカット／トランジション境界（最大長は `--chunk-sec`、既定 `2.0` 秒）ごとにコンテンツハッシュ付き fMP4 チャンクを `.cache/chunks/` にキャッシュします。一部クリップだけを修正して再レンダリングする際、未変更チャンクは再エンコードなしで結合され、100% ヒット時はブラウザすら起動しません。

## 6. 外部プラグインを試す（`ave plugin`）

`ave` にはランタイム外部プラグイン機構があり、標準で MIT の `speech-interview` プラグインが同梱されています。

```sh
# 検出されたプラグイン一覧と詳細を確認
ave plugin list
ave plugin info speech-interview

# 字幕ファイル（SRT / VTT / JSON）をドライランで解析
ave plugin run speech-interview import-transcript interview.srt --dry-run --json

# 無音区間のカット計画を生成し、プロジェクトへ適用
ave plugin run speech-interview cut-pauses transcript.json --min-gap 0.6 --keep-pad 0.15 --project my/film.json --track main --write
```

## 次のステップ

- ブラウザ NLE の全機能を知る → [ブラウザ NLE ガイド](editor.md)
- AI エージェント閉ループ・QC・バリアント・契約・PVスタイルMV を学ぶ → [実践ワークフロー](workflows.md)
- よくある疑問を解決する → [FAQ](faq.md)
