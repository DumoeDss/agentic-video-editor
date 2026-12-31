<p align="center">
  <img src="../../images/ave-logo.svg" alt="Agentic Video Editor (ave)" width="136">
</p>

<h1 align="center">Agentic Video Editor (ave)</h1>

<h3 align="center">1つの JSON が、タイムラインのすべて —— AI エージェントと人間のエディターのための決定論的動画エンジン</h3>

<p align="center">
  <img src="https://img.shields.io/badge/License-MIT-22A06B?style=flat-square" alt="MIT License">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522.18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.18">
  <img src="https://img.shields.io/badge/WebGL2-47%20%E3%83%88%E3%83%A9%E3%83%B3%E3%82%B8%E3%82%B7%E3%83%A7%E3%83%B3%20%C2%B7%2049%20%E3%82%A8%E3%83%95%E3%82%A7%E3%82%AF%E3%83%88-6E56CF?style=flat-square" alt="47 Transitions · 49 WebGL Effects">
  <img src="https://img.shields.io/badge/%E6%AD%8C%E8%A9%9EPV-1%2C715%20%E3%83%91%E3%83%BC%E3%83%84%20%C2%B7%2027%20%E3%82%B9%E3%82%BF%E3%82%A4%E3%83%AB-D97706?style=flat-square" alt="1715 Lyric Motion Parts · 27 Styles">
  <img src="https://img.shields.io/badge/Export-WebCodecs%20MP4%20%2B%20FFmpeg-2D7FF9?style=flat-square" alt="WebCodecs + FFmpeg">
  <img src="https://img.shields.io/badge/Agent%20CLI-29%20--json%20%E3%82%B3%E3%83%9E%E3%83%B3%E3%83%89-111827?style=flat-square" alt="29 JSON CLI Commands">
</p>

<p align="center">
  <a href="../../../README.md">English</a> · <a href="../zh/README.md">简体中文</a> · <b>日本語</b> · <a href="../ko/README.md">한국어</a>
</p>

**Agentic Video Editor（`ave`）** は、**単一の `project.json`** を唯一の真実（Single Source of Truth）とする MIT ライセンスの動画編集エンジンです。レンダリングは純粋関数 `render(project.json, frame) → pixels` として厳密に定義されており、ブラウザ編集画面・静止画確認・最終書き出しのすべてで同一のピクセルが得られます。AI エージェントは CLI から **要件チェック・カット点コンタクトシート生成・文字重なり／可読性／音響・映像欠陥の数値検証** を自律的に回し、人間は同じファイルをブラウザ NLE（タイムライン・ミキサー・エフェクト庫・ACEScct カラーページ・インク注釈レビュー）で直接微調整して **WebCodecs で FFmpeg レスに MP4 をハードウェア書き出し** できます。

<p align="center">
  <a href="#showcase"><b>デモ映像</b></a> ·
  <a href="#features"><b>主な機能</b></a> ·
  <a href="#architecture"><b>仕組み</b></a> ·
  <a href="#install"><b>クイックスタート</b></a> ·
  <a href="#usage"><b>4つの使い方</b></a> ·
  <a href="#commands"><b>コマンド一覧</b></a> ·
  <a href="#docs"><b>ドキュメント</b></a>
</p>

<a id="showcase"></a>

<p align="center">
  <img src="../../images/hero-reel-ja.webp" alt="ave 自身の JSON プロジェクトと Three.js モジュール、WebGL2 調色・トランジションでレンダリングされた 1080p デモリール" width="100%">
</p>
<p align="center"><sub>▲ 上のデモ映像は <b>ave 自身（純粋な JSON プロジェクト + Three.js 3D モジュール + 自前 WebGL2 調色＆トランジション）</b> で直接レンダリングしています。</sub></p>

<p align="center">
  <a href="../../lyric-motion.md"><img src="../../images/demo-lyric-ja.webp" alt="組み込み JIZURA 歌詞PVエンジン：1,715 パーツ・27 スタイルをオフライン決定論サンドボックスで逐フレーム描画" width="32%"></a>
  <a href="docs/editor.md"><img src="../../images/demo-editor-en.webp" alt="ブラウザ NLE と ACEScct カラーページ：マルチトラック・タイムライン、スプリット比較、リアルタイムスコープ" width="32%"></a>
  <a href="../../fx-library.md"><img src="../../images/demo-fx.webp" alt="47 種のトランジション、49 種の WebGL2 GPU エフェクト、シネマティック調色と Three.js 3D シーン" width="32%"></a>
</p>

<p align="center">
  <sub><b>左</b>：歌詞PV モーション &nbsp;·&nbsp; <b>中央</b>：ブラウザ NLE &amp; ACEScct カラー &nbsp;·&nbsp; <b>右</b>：WebGL2 エフェクト &amp; 3D</sub>
</p>

<p align="center">📖 日本語ドキュメント一覧：<a href="docs/README.md"><b>ave 日本語ガイド</b></a> · AI エージェント向け完全ガイド：<a href="../../agent-guide.md"><b>Agent Guide</b></a></p>

---

<a id="features"></a>

### 主な機能

- 📄 **1つの `project.json` がタイムラインのすべて。** トラック、シーン単位の `sequence` グループ、スタイル＆定数、36 種のイージング対応キーフレーム、ビートグリッド（`"8b"` / `"@drop"`）、マスク、3D チルト、ネスト合成（`comp`）、クロップ指定まですべてを平文 JSONC に格納。Git で差分管理でき、AI と人間が同一ファイルをリアルタイムに共有できます。
- 👁️ **AI が「見て・測って・直す」自律 QA ループ。** `ave validate --brief` で制作ブリーフ（解像度・FPS・尺・必須文言）と構造エラーを一括検証し、`ave frame --sheet auto` で先頭・全カット・全トランジション中点・末尾を1枚のコンタクトシートに集約。`ave layout` が文字のはみ出し・重なり・視認コントラスト・読了時間・最小サイズ・改行ばらつきを数値化し、`ave qc` がショット適応型の MAD 統計で黒フレーム・フリーズ・フラッシュ・フリッカー・ピンボケ・音切れ・クリッピング・カット時の音量段差を検出します。さらに `ave audio --spectrogram`（20 Hz–20 kHz 対数 STFT スペクトログラム）、GPU 間の **5 指標ビジュアル差分**（`largest_block` / `mean_block` / `mean_pixel` / `far_pixels` / `flicker`）、指摘元の来歴を示す `owner` 属性、ライセンス監査 `ave licenses` まで標準装備。
- ✍️ **MIT 同梱の JIZURA 歌詞PVエンジン（1,715 パーツ・27 スタイル）。** `vendor/jizura/` に JIZURA エンジン本体を同梱し、オフライン決定論サンドボックスでシークや並列描画時のフレーム崩れを完全に解消。単体ブラウザ ESM `dist/lyric-engine.browser.mjs` もビルドでき、Node.js なしで他の Web エディターからそのまま `import` できます。
- 🎨 **ACEScct カラーグレーディング＆リアルタイムスコープ。** サードパーティの LUT や外部コードに頼らない自前カラーサイエンス実装。プライマリ 4 ホイール、RGB／色相カーブ、`.cube` LUT、クオリファイアー＆パワーウィンドウ、Sony S-Log3 / ARRI LogC / Apple Log 等のカメラ Log 入力変換、波形・パレード・ベクトルスコープ・ヒストグラムをブラウザと CLI（`ave scope` / `ave color`）の両方で利用できます。
- ✨ **47 種のトランジション + 49 種の WebGL2 GPU エフェクト。** 全 72 本の GLSL シェーダーをゼロから独自実装。調整レイヤー、モーションブラー、モーショントレイルに加え、自作 `.glsl` シェーダーの直接マウントにも対応します。
- 🧩 **HTML / HyperFrames / Three.js 3D モジュールをフレーム同期で合成。** HTML/CSS/SVG（CSS Animations・Web Animations・`ave.onSeek()`・HyperFrames、組み込みタイトルコンポーネント 20 種）やカスタム ES モジュール（2D Canvas / Three.js WebGL）を通常クリップと同様にフレーム単位で決定論駆動できます。
- 🚀 **デュアル書き出し：ブラウザ WebCodecs 直出力 + チャンクキャッシュ対応 `ave render`。** ブラウザ編集画面からは `VideoEncoder` + `AudioEncoder` で FFmpeg 不要の GPU ハードウェア MP4 書き出しが可能。本格バッチ書き出しや `-14 LUFS` 放送基準ラウドネス正規化、カット境界単位の fMP4 再利用による高速増分レンダリングは `ave render --chunk-cache` が担います。
- 🔀 **単一プロジェクトの `variants` マトリクス & `moments` タイムライン契約。** 1本の `project.json` から `variants` と `when` 条件（`--variant` / `--all-variants` / `--set k=v`）で 16:9・9:16・多言語版を一括展開。さらに `moments`（`hard`/`soft` ピン、`hold` カット保護窓、`notBefore` 順序制約）を宣言しておけば、`ave beats --conform` で楽曲変更時も契約を守りながら安全にビート再適合できます。
- 🖥️ **ブラウザ NLE + `--tool-host` 埋め込み + `<film>.notes.json` インク注釈サイドカー。** `ave preview` で即起動するマルチトラック NLE に加え、フレーム上へ直接ベクター注釈を描けるレビュー機能（`ave note` / `/api/notes`）は `project.json` を汚さないサイドカー保存を採用。`--tool-host` を使えばデスクトップワークスペースへネイティブパネルとして安全に埋め込めます。
- 🔌 **ランタイム外部プラグイン機構（`ave plugin`）＆公式 `speech-interview`。** コアを純 MIT・実行依存 3 パッケージ（`zod`, `playwright-core`, `esbuild`）の軽量構成に保ったまま、字幕インポート・無音／フィラー除去・言い直し検出・J/L カット自動化などを提供する [`plugins/speech-interview/`](../../../plugins/speech-interview/README.md) をはじめとする外部プラグインを自由に着脱できます。
- 🎬 **PVスタイルMV 制作スキル標準同梱。** 楽曲ビート解析・LRC 整備・絵コンテ・歌詞PV 演出・フラッシュ安全検査までを体系化した [skills/pv-style-mv/SKILL.md](../../../skills/pv-style-mv/SKILL.md) を収録。

---

<a id="architecture"></a>

## 仕組みと AI エージェント・ループ

従来の動画編集ソフトは状態をバイナリ形式や GUI メモリに閉じ込めるため AI が扱いにくく、逆に生のスクリプト連結（FFmpeg フィルタの手書きなど）は人間が視覚的に微調整できません。`ave` は **「単一 JSON の真実 + 決定論レンダリング核 + ブラウザ NLE ＆ CLI の双方向編集」** でこの溝を埋めます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/pipeline-ja-dark.svg">
  <img src="../../images/pipeline-ja-light.svg" alt="ave アーキテクチャ図：AI エージェント CLI とブラウザ NLE・レビューサイドカーが単一の project.json（variants・moments・外部プラグイン対応）を共有し、WebGL2 / ACEScct / JIZURA / 適応型 QC・スペクトログラムを経て WebCodecs MP4・チャンクキャッシュ ave render・ブラウザ ESM へ出力する構成" width="100%">
</picture>

<p align="center"><sub>AI エージェントは 29 個の <code>--json</code> コマンドで「編集 → 検証 → 視認 → 数値計測 → 書き出し」の閉ループを回し、人間は同じ <code>project.json</code> をブラウザ上でいつでも直感的に仕上げられます。</sub></p>

`ave frame project.json --sheet auto -o sheet.png` を実行するだけで、冒頭フレーム・各クリップ開始点・各トランジション中点・最終フレームをフレーム番号と理由ラベル付きで1枚に一覧化できます。AI も人間も **「必ず見てから直す」** ことが可能です。

<p align="center">
  <img src="../../images/agent-sheet-ja.webp" alt="ave frame --sheet auto で生成された 15 フレームの自動コンタクトシート：カバーフレーム、3D シーン開始点、字幕切替点、最終フレームを一覧表示" width="98%">
</p>

---

<a id="install"></a>

## 30 秒クイックスタート

動作環境：**Node.js ≥ 22.18**（TypeScript をネイティブ実行、ビルド不要）、ローカルの **Google Chrome または Microsoft Edge**（ヘッドレス描画に使用）、および `ave render` やメディア解析用の **ffmpeg + ffprobe**（PATH 通し）。

```sh
git clone https://github.com/DumoeDss/agentic-video-editor.git
cd agentic-video-editor
npm install          # 実行依存は zod / playwright-core / esbuild の 3 つのみ（純 OSS）
npm link             # グローバルに `ave` コマンドを登録（未登録時は `node ave.mjs` を使用）
ave doctor           # Node・ffmpeg・Chrome/Edge GPU・空き容量・同梱 JIZURA エンジンを一括診断
```

---

<a id="usage"></a>

## 4つの使い方

### 1. ブラウザ NLE（人間向け・WebCodecs で FFmpeg 不要の MP4 書き出し）

```sh
# テンプレートからコメント付きプロジェクトを作成（promo / interview / vertical / data / lyric-mv / still-mv）
ave init my/film.json --template lyric-mv

# ブラウザ編集画面を起動（操作はすべて film.json へ即時反映。ツールバーから WebCodecs MP4 書き出し可能）
ave preview my/film.json --open

# チャンクキャッシュと -14 LUFS 正規化を使った CLI 本番書き出し
ave render my/film.json --chunk-cache -o out/film.mp4
```

### 2. AI エージェント CLI（Claude Code / Codex / Cursor / Elftia）

全コマンドが `--json` 構造化出力と一貫した終了コード（`0` 成功 · `1` プロジェクト／素材不備 · `2` 引数誤り · `3` 実行時障害）を返します。

```sh
ave guide                                       # AI 向け作業ループとルール総覧
ave guide --list                                # トピック一覧と 28 本のコピー可能レシピを確認
ave validate film.json --brief brief.md --json  # ブリーフ要件＋構造・タイミング・フォントを一括検証
ave frame film.json --sheet auto -o check.png   # 全カット・トランジションのコンタクトシート生成
ave layout film.json --every 1 --json           # 重なり・はみ出し・コントラスト・読了時間を数値チェック
ave audio film.json --spectrogram spec.png --json # LUFS / LRA / 真ピーク測定と STFT スペクトログラム出力
ave qc film.json --sheet qc.png --json          # ショット適応型 MAD で映像・音響欠陥を自動検出
ave licenses film.json --md LICENCES.md         # フォント・コンポーネント・JIZURA・素材の権利台帳を生成
```

- **デスクトップワークスペース埋め込み**：`ave preview film.json --tool-host` を使うとトークン認証付きローカルサーバーとして起動でき、Elftia などのデスクトップ環境へ編集パネルを直接組み込めます。
- **PVスタイルMV 制作スキル**：[skills/pv-style-mv/SKILL.md](../../../skills/pv-style-mv/SKILL.md) を使えば、楽曲ビート解析から絵コンテ・3D 演出・歌詞PV 仕上げまで一貫して構築できます。

### 3. 外部ランタイムプラグイン（`ave plugin` & `speech-interview`）

コア機能を肥大化させず、対談・トーク動画編集などのワークフローを外部プラグインとして実行できます。

```sh
ave plugin list
ave plugin info speech-interview
ave plugin run speech-interview import-transcript interview.srt --dry-run --json
ave plugin run speech-interview cut-pauses transcript.json --project film.json --track main --write
ave plugin run speech-interview captions transcript.json --max-chars 32 --project film.json --write
ave plugin run speech-interview jl-cut --project film.json --track main --mode auto --write
```

### 4. スタンドアロン・ブラウザ用 JIZURA ESM（Node.js 非依存）

既存の Web 動画エディター（WebCodecs ベース等）へ歌詞PV 描画機能だけを軽量に組み込みたい場合は、単一ファイル ESM をビルドしてそのまま `import` できます。

```sh
npm run build:lyric-engine   # MIT ライセンス表記付きで dist/lyric-engine.browser.mjs を生成
```

```js
import { createLyricRenderer, listLyricStyles } from 'agentic-video-editor/lyric-engine';

const renderer = createLyricRenderer({
  lyrics: '[00:01.00]タイムラインをコードで描く\n[00:04.20]すべてのフレームを、確かなピクセルに!',
  project: { style: 'kinetic', seed: 42 },
  transparent: true,
  width: 1920,
  height: 1080,
});

// 任意時刻へのランダムシークでも完全に決定論的な 2D Canvas 描画
renderer.renderFrame(ctx2d, 2.5);
```

---

<a id="commands"></a>

## コマンド一覧（全 29 コマンド）

| カテゴリ | コマンド | 概要 |
| --- | --- | --- |
| **環境診断・ガイド** | `ave doctor` / `ave guide` / `ave list` | 動作環境と GPU の診断、AI 向け作業ループ＆28 レシピ参照、登録済みエフェクト・パーツ一覧 |
| **初期化・構成確認** | `ave init` / `ave validate` / `ave info` / `ave probe` | 6 種テンプレート生成、`--brief`/`--variant` 対応一括検証、タイムライン要約、素材メタ解析 |
| **視覚・数値 QA** | `ave frame` / `ave layout` / `ave qc` / `ave scope` / `ave check` | 静止画＆`--sheet auto`、レイアウト＆可読性測定、MAD 映像／音声欠陥検出、スコープ計測、決定論＆フラッシュ検査 |
| **音響・ビート解析** | `ave audio` / `ave beats` | LUFS／真ピーク／`--spectrogram` 出力、BPM・小節・構成・停止点検出（`--map`）および `moments` 契約下の `--conform` |
| **歌詞PV・LRC・素材** | `ave lrc` / `ave lyric` / `ave matte` / `ave fonts` / `ave import` | LRC 検証・整形・クリップ化、JIZURA 行別パーツ確認／ピン留め／試作、単色背景切り抜き、フォント導入、HyperFrames 取り込み |
| **カラーグレーディング** | `ave color` / `ave lut` | 色トレース＆クオリファイアー提案・調色コピー・プリセット・ウィンドウ追加、`.cube` LUT 解析＆書き出し |
| **レビュー・権限・拡張** | `ave note` / `ave licenses` / `ave plugin` | `.notes.json` レビュー注釈管理、ライセンス台帳（`LICENCES.json`/`LICENCES.md`）生成、外部プラグイン＆モデル管理 |
| **編集・書き出し・管理** | `ave preview` / `ave render` / `ave daemon` / `ave cache` / `ave gpu` | ブラウザ NLE（`--tool-host` 対応）、H.264+AAC 書き出し（`--chunk-cache`/`--all-variants`）、常駐デーモン・キャッシュ・GPU 確認 |

各コマンドの完全なオプションと `--json` 出力仕様は [docs/cli.md](../../cli.md) を参照してください。

---

## 制約事項と仕様上の境界

導入前に知っておくべき仕様上の境界を正直に明記します。

- **マシン間のピクセル同一性**：同一マシン・同一フォント・同一 Chrome ビルドではビット単位で完全に一致します。異なる GPU 間では WebGL2 シェーダーの末尾ビットに微小な丸め差が出る場合があります（厳密なクロスプラットフォーム一致が必要な場合は `AVE_GPU=software` を指定してください。処理は大幅に遅くなります）。
- **WebCodecs 書き出しの適用範囲**：ブラウザ上の MP4 書き出しは動画・画像・テキスト・WebGL2 エフェクト／トランジション・カラーグレーディング・JIZURA 歌詞PV を網羅します。クロスオリジンや独立した `html` iframe クリップを含む案件、または `-14 LUFS` 厳密正規化・チャンクキャッシュが必要な場合は `ave render` を使用してください。
- **3D 表現**：タイムライン標準の 3D は平面レイヤーのチルト変形です。本格的な 3D 空間シーンは `module` クリップ（Three.js / WebGL 等）で実装します。
- **テキスト組版**：欧文および日中韓（CJK）の禁則処理・カーニング・リッチテキストに対応しています。右横書き（RTL）および通常テキストクリップでの縦書きには未対応です（日本語の縦書きタイポグラフィ演出には同梱の `lyricMotion` を利用してください）。
- **検証済みプラットフォーム**：フル自動受け入れテストは Windows 11 で継続検証しています（macOS / Linux での動作報告や改善 PR も歓迎します）。

---

<a id="docs"></a>

## ドキュメント

| ドキュメント | 内容 |
| --- | --- |
| [日本語ドキュメント索引](docs/README.md) | [クイックスタート](docs/quick-start.md) · [ブラウザ NLE 解説](docs/editor.md) · [AI ＆ プラグイン実践ワークフロー](docs/workflows.md) · [FAQ](docs/faq.md) |
| [AI Agent Guide](../../agent-guide.md) | AI 向け閉ループ手順、ブロック選定基準、28 レシピ、納品前チェックリスト（英語原文） |
| [Schema 仕様](../../schema.md) | `project.json` の全トラック・クリップ・キーフレーム・`variants`・`moments` 定義（英語原文） |
| [CLI リファレンス](../../cli.md) | 全 29 コマンドのオプション・使用例・`--json` 出力構造（英語原文） |
| [歌詞PV モーション](../../lyric-motion.md) | `lyricMotion` クリップ、JIZURA 27 スタイル・1,715 パーツ、行別ピン留め（英語原文） |
| [エフェクト＆トランジション庫](../../fx-library.md) · [シェーダー](../../shaders.md) | 47 トランジション・49 エフェクト一覧と独自 `.glsl` 開発（英語原文） |
| [カラーグレーディング](../../color.md) | ACEScct、プライマリホイール、カーブ、クオリファイアー、ウィンドウ、スコープ（英語原文） |
| [HTML クリップ](../../html-clips.md) · [HyperFrames](../../hyperframes.md) · [カスタムモジュール](../../modules.md) | HTML/CSS/SVG、HyperFrames コンポーネント、Three.js 3D モジュール統合（英語原文） |
| [テンプレート](../../templates.md) · [タイトル](../../titles.md) · [フォント](../../fonts.md) | 6 種テンプレート、20 種組み込みタイトル、オープンフォント自動取得（英語原文） |
| [拡張＆外部プラグイン](../../extending.md) · [speech-interview](../../../plugins/speech-interview/README.md) | トランジション／エフェクト追加と外部ランタイムプラグイン開発（英語原文） |
| [PVスタイルMV スキル](../../../skills/pv-style-mv/SKILL.md) · [機能比較](../../pv-mv-parity.md) · [変更履歴](../../../CHANGELOG.md) | 楽曲 MV 制作スキルとリリース履歴 |

---

<a id="license"></a>

## ライセンスと謝辞

本プロジェクトは [MIT License](../../../LICENSE) のもとで公開されています。サードパーティ帰属の詳細は [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md) を参照してください。

- **歌詞PV モーションエンジン — [JIZURA](https://github.com/852wa/JIZURA)**（MIT License, Copyright © 2026 hakoniwa）：`vendor/jizura/` に純粋エンジン部（`v0.13.0`）を著作権・ライセンス表記そのまま同梱しています。決定論サンドボックス化・フレーム同期アダプター・エージェント連携機能は `agentic-video-editor` 側で独自に保守しており、JIZURA 原作者による公式推奨や関与を示すものではありません。
- **全 GPU シェーダー・ACEScct/OKLab カラーサイエンス・組み込みタイトルコンポーネント**は本プロジェクトの独自実装であり、プロプライエタリな `gsap` 依存は完全に除去されています。

---

## Star History

<a href="https://www.star-history.com/#DumoeDss/agentic-video-editor&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" />
  </picture>
</a>
