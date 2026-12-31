# 実践ワークフロー

AI エージェントによる自律制作ループ、品質検証（ブリーフ・QC・スペクトログラム・5 指標差分）、単一プロジェクトからの多展開、外部プラグイン、そして PVスタイルMV 制作までの実践パターンをまとめます。

---

## 1. AI エージェントの標準閉ループ

AI エージェントには最初に `ave guide` を読ませます。全コマンドが `--json` と統一終了コード（`0` 成功 · `1` プロジェクト／素材異常 · `2` 引数誤り · `3` 実行時エラー）を返します。

```sh
# 0. ガイダンスと 28 本のレシピを確認
ave guide
ave guide --list
ave guide recipes lower-third

# 1. 素材の事実確認（プロジェクト不要）
ave probe media/clip.mp4 media/song.mp3 --json
ave frame media/clip.mp4 --sheet auto -o out/clip-check.png
ave beats media/song.mp3 --map --json

# 2. プロジェクト生成または編集 → 一括検証
ave init film.json --template promo
ave validate film.json --brief brief.md --json
ave info film.json --json

# 3. 視覚＋数値 QA（編集のたびに反復）
ave frame film.json --sheet auto --waveform -o out/sheet.png
ave layout film.json --every 1 --brief brief.md --json
ave audio film.json --spectrogram out/spec.png --json
ave qc film.json --sheet out/qc.png --json
ave scope film.json --time 2.5 --json

# 4. 決定論＆フラッシュ検査（HTML / モジュール / 歌詞PV を含む場合は必須）
ave check film.json --json

# 5. ライセンス台帳と最終書き出し
ave licenses film.json --out out/LICENCES.json --md out/LICENCES.md --strict
ave render film.json --chunk-cache -o out/film.mp4
```

### `--brief` と `owner` 来歴による自動修正

- **`--brief <brief.md|brief.json>`**：`ave validate` と `ave layout` の両方で指定でき、ブリーフに記載されたキャンバスサイズ・FPS・尺（許容幅含む）・必須引用テキストが欠落・逸脱していないかを自動チェックします。
- **`ave layout` の追加品質チェック**：重なり・画面外・背景コントラスト不足に加え、読了時間不足（`tooBrief`）、文字サイズ過小（`tooSmall`：短辺の 2.4% 未満）、同一トラック／スタイル内での改行数逸脱（`wrapOutlier`）を検出します。
- **`code` と `owner` 来歴**：`--json` の各指摘には登録済み理由コード（`code`）と値の発生元（`owner`: `direct` / `style` / `constant` / `repeat` / `group`）が付与されるため、エージェントは「クリップ直接値ではなく共通スタイル側を直すべき」といった判断を誤りません。

---

## 2. 適応型 QC・スペクトログラム・5 指標ビジュアル差分

### `ave qc`（ショット適応型 MAD 映像／音響欠陥検出）

```sh
ave qc film.json --sheet out/qc.png --json
# 書き出し済み MP4 への直接検査も可能
ave qc out/film.mp4 --sheet out/qc-mp4.png --json
```

タイムラインまたは書き出し動画をショット分割し、ショット内 Leave-one-out MAD 統計で異常フレームと音響欠陥を自動抽出します。

- **映像欠陥**：`black_frame`（黒フレーム）、`repeated_frame`（意図的な静止ホールドと区別した不自然なフリーズ）、`flash`（局所ポップとバウンディングボックス）、`flicker`、`soft_frame`（急なボケ）。
- **音響欠陥**：`sound_empty`、`sound_length`、`sound_silent`、`sound_clipping`、`sound_true_peak`、`sound_gap`、`sound_jump`（カット点と連動した不自然な音量段差）。
- **`--sheet out/qc.png`**：各映像異常について「全体フレーム＋赤枠 / `t-1`・`t`・`t+1` 拡大クロップ / 4 倍差分」の 5 パネルと、音響異常を強調した dBFS レベル帯を依存ゼロで描画します。

### `ave audio --spectrogram`

```sh
ave audio film.json --spectrogram out/spec.png --waveform out/wave.png --json
```

20 Hz–20 kHz の対数周波数 STFT パワースペクトログラムを出力します。dB カラーバー、クリップ／マーカー目盛り、アタック欠落マーク、ループ周期検出、クリッピング／無音オーバーレイ、ステレオ L/R パン帯を 1 枚で確認できます。

### GPU 間 5 指標ビジュアル差分

異なる GPU 間の微小な丸め差と実際の描画リグレッションを見分けるため、`ave` は 5 指標（`largest_block`・`mean_block`・`mean_pixel`・`far_pixels`・`flicker`）によるクロス GPU 許容差検証モデルを内蔵しています。`ave check` や `scripts/frame-hashes.ts` と組み合わせることで、シェーダー変更や環境移行時の品質劣化を定量的に検出できます。

---

## 3. 単一プロジェクトの `variants` マトリクス

1 本の `project.json` にトップレベルの `variants` 定義と、トラック／クリップ単位の `when` 条件を書くだけで、横型 16:9・縦型 9:16・日本語版／英語版・ショート版を一元管理できます。

```jsonc
{
  "constants": { "lang": "ja", "cta": "今すぐ試す" },
  "variants": {
    "vertical-en": {
      "canvas": { "width": 1080, "height": 1920, "fps": 30 },
      "constants": { "lang": "en", "cta": "Try it now" },
      "tags": ["vertical", "en"]
    }
  }
}
```

```sh
# 特定バリアントや定数上書きを検証・確認
ave validate film.json --variant vertical-en --set cta="Start Free" --json
ave info film.json --variant vertical-en

# 1 バリアントまたは全バリアントを一括レンダリング
ave render film.json --variant vertical-en -o out/film-vertical-en.mp4
ave render film.json --all-variants --chunk-cache -o out/film.mp4
```

---

## 4. `moments` 契約と `ave beats --conform`

「サビ頭の 0.0 秒誤差は許されない」「ナレーションの言い切り後 0.5 秒はカット禁止」「A の後に必ず B が来る」といった編集上の約束事を `project.json` の `moments`（`hard` / `soft` ピン、`hold` カット保護窓、`notBefore` 順序制約）として宣言できます。

- `ave validate` が毎回の編集時に `moments` 契約違反を自動チェックします。
- BGM を差し替えたり別バージョン尺へ合わせたりする際は、`ave beats --conform` でタイムラインを新しい楽曲のビートグリッドへ比例リマップできます。

```sh
ave beats media/new-bgm.mp3 --conform film.json --write film-conformed.json --min-shot 0.8 --json
```

`hard` 契約や `hold` 保護窓・`notBefore`・`--min-shot` を 1 つでも破る場合は**オール・オア・ナッシング**で書き込みを中止し、終了コード `1` で違反内容を返します。

---

## 5. ライセンス台帳の自動生成（`ave licenses`）

納品前にプロジェクトが使用している全素材の権利情報を 1 コマンドで棚卸しできます。

```sh
ave licenses film.json --out out/LICENCES.json --md out/LICENCES.md --strict
```

プロジェクト同梱／ローカル／ストアのフォント、取り込み済み HyperFrames の `LICENSE.md`、同梱 JIZURA の MIT ライセンス（`lyricMotion` 使用時）、有効な外部プラグインのモデル、および宣言済みメディア素材（`assets` / `meta.licenses` / 隣接 `licenses.json`）を監査し、権利情報未記載があれば警告を出します（`--strict` 指定時は終了コード `1`）。

---

## 6. 外部プラグイン実践：`speech-interview`

インタビュー・解説動画の編集では、同梱の純 MIT プラグイン [`plugins/speech-interview/`](../../../../plugins/speech-interview/README.md) を使います。組み込みコマンドはすべて外部バイナリ不要・完全オフラインで動作します。

```sh
# 1. SRT / WebVTT / 単語タイムスタンプ JSON を正規化
ave plugin run speech-interview import-transcript raw.vtt --dry-run --json > transcript.json

# 2. 無音区間・英語/中国語フィラー・言い直しを解析
ave plugin run speech-interview analyze transcript.json --lang auto --min-gap 0.6 --dry-run --json

# 3. 無音カットとフィラーカットをプレビュー確認し、project.json へ反映
ave plugin run speech-interview cut-pauses transcript.json --min-gap 0.6 --keep-pad 0.15 --project film.json --track main --write
ave plugin run speech-interview cut-fillers transcript.json --lang auto --extra-words "えーと,あのー" --project film.json --track main --write

# 4. スキーマ準拠の字幕トラックを自動生成
ave plugin run speech-interview captions transcript.json --max-chars 30 --max-lines 2 --project film.json --write

# 5. 会話トラックを分離し、自然な J カット / L カットを構成
ave plugin run speech-interview jl-cut --project film.json --track main --lead 0.35 --lag 0.35 --mode auto --write
```

任意の外部 ONNX モデル（`silero-vad-v5`・`whisper-tiny-onnx`、いずれも MIT）を利用したい場合は `ave plugin models speech-interview --download` で SHA-256 検証付きオンデマンド取得が可能です（オフライン環境では `--offline` または `AVE_PLUGIN_MODEL_DOWNLOAD=0` で取得を抑止）。

---

## 7. PVスタイルMV（歌詞PV）ワークフロー

楽曲に合わせた本格的な **PVスタイルMV** を制作する場合は、リポジトリ同梱の [skills/pv-style-mv/SKILL.md](../../../../skills/pv-style-mv/SKILL.md) を参照してください。代表的な手順は次の通りです。

```sh
# 1. テンプレート初期化と楽曲ビート解析（ビートマップ＋段落・ドロップ・停止点を書き込み）
ave init mv/film.json --template still-mv
ave beats mv/media/song.mp3 --map --project mv/film.json --write mv/analysis/song.json

# 2. LRC 歌詞の検証・クリーニング（クレジット行除去・強調 *word* / 決め行 ! の整備）
ave lrc check mv/lyrics/song.lrc --project mv/film.json
ave lrc clean mv/lyrics/song.lrc -o mv/lyrics/clean.lrc

# 3. JIZURA パーツ探索・行別試作・ピン留め
ave list lyric-parts enter --search slide --project mv/film.json
ave lyric try mv/film.json --line 12 --parts enter:slide --measure -o mv/out/try12.png
ave lyric pin mv/film.json --line 12 enter=slideL layout=vcols

# 4. 歌詞可読性・実描画フォント・光過敏フラッシュ検査
ave lyric check mv/film.json --sheet mv/out/lyric-check.png
ave lyric fonts mv/film.json
ave check mv/film.json
```

`ave check` は決定論検査と同時に**光過敏性フラッシュ検査**（1 秒あたり 3 回超の広範囲点滅や飽和赤フラッシュを検出）を既定で実行するため、公開前の安全基準チェックも自動化できます。
