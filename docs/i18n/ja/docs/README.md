# ave 日本語ドキュメント

**Agentic Video Editor（`ave`）** は、1つの `project.json` を唯一の真実として扱う決定論的な動画編集エンジンです。ブラウザ上の NLE で行った操作は即座にプロジェクトファイルへ書き戻され、CLI は同じファイルから静止画・コンタクトシート・レイアウト検証・音響／映像 QC・MP4 書き出しを実行します。同じファイルとフレーム番号からは、いつでも同じピクセルが得られます。

このドキュメント集では、導入からブラウザ NLE の操作、AI エージェントや外部プラグインを活用した実践ワークフロー、トラブルシュートまでを日本語で簡潔にまとめています（プロジェクト概要は [日本語 README](../README.md) を参照してください）。

| ガイド | 内容 |
| --- | --- |
| [クイックスタート](quick-start.md) | Node.js ≥ 22.18 / Chrome / ffmpeg の準備、`ave doctor`、`ave init --template`、`ave preview --open`、WebCodecs MP4 書き出し、`ave render --chunk-cache`、`ave plugin` 実行 |
| [ブラウザ NLE ガイド](editor.md) | タイムライン、ミキサー、エフェクト＆タイトル庫、ACEScct カラーページ＆スコープ、JIZURA 歌詞インスペクター、レビュー／インク注釈サイドカー（`ave note`）、`--tool-host` 埋め込み |
| [実践ワークフロー](workflows.md) | AI エージェント閉ループ（`ave guide`・`--brief`・`ave qc --sheet`・`ave audio --spectrogram`）、`variants` マトリクス、`moments` 契約＋`ave beats --conform`、`ave licenses`、`speech-interview` プラグイン、PVスタイルMV 制作 |
| [FAQ（よくある質問）](faq.md) | フォント管理、GPU とソフトウェア描画の決定論、WebCodecs と `ave render` の使い分け、同梱 JIZURA とブラウザ ESM、チャンクキャッシュ管理、OS 別注意点 |

![ブラウザ NLE の全体画面](../../zh/manual/img/editor-overview.jpg)

## 2つの入り口と共同編集

- **ブラウザ NLE で編集する**：`ave preview film.json --open` でローカル編集画面を開き、タイムライン操作・直感的な文字編集・調色・WebCodecs MP4 書き出しを行います。保存ボタンは不要で、すべての変更が最小差分で `project.json` に反映されます。
- **AI エージェントと協働する**：`ave guide` をエージェントに渡せば、構造検証・コンタクトシート視認・レイアウト／音響／QC 計測・レンダリングまでコマンドラインだけで完結します。レビュー指摘は `<film>.notes.json` サイドカー（`ave note`）で往復でき、同じプロジェクトを人間と AI が並行して安全に磨けます。

## 英語リファレンス（正式仕様）

スキーマの全フィールドや CLI の全オプション・`--json` 出力構造は、以下の英語リファレンスを正本としています。

| ドキュメント | 内容 |
| --- | --- |
| [schema.md](../../../schema.md) | `project.json` の全フィールド、トラック、クリップ、キーフレーム、`variants`、`moments` |
| [cli.md](../../../cli.md) | 全 29 CLI コマンドの引数・出力例・`--json` スキーマ |
| [agent-guide.md](../../../agent-guide.md) | AI エージェント向け作業ループ・28 レシピ・納品チェックリスト |
| [templates.md](../../../templates.md) | 6 種の組み込みプロジェクトテンプレート |
| [titles.md](../../../titles.md) | 20 種の組み込みタイトルコンポーネントとテキストアニメーション |
| [fx-library.md](../../../fx-library.md) · [shaders.md](../../../shaders.md) | 47 トランジション・49 WebGL2 エフェクトと独自 `.glsl` 作成 |
| [color.md](../../../color.md) | ACEScct 調色、カーブ、LUT、クオリファイアー、スコープ計測 |
| [html-clips.md](../../../html-clips.md) · [hyperframes.md](../../../hyperframes.md) · [modules.md](../../../modules.md) | HTML/CSS/SVG クリップ、HyperFrames 取り込み、Three.js 等の ES モジュール |
| [lyric-motion.md](../../../lyric-motion.md) | 同梱 JIZURA による `lyricMotion` クリップと 1,715 パーツ制御 |
| [fonts.md](../../../fonts.md) | フォント解決・自動取得・ローカルストア管理 |
| [extending.md](../../../extending.md) | 単一ファイルでの機能拡張と外部ランタイムプラグイン仕様（`ave plugin`） |
| [pv-mv-parity.md](../../../pv-mv-parity.md) | PVスタイルMV 機能対応表（制作スキル：[SKILL.md](../../../../skills/pv-style-mv/SKILL.md)） |
