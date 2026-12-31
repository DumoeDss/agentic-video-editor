# `speech-interview` — First-Party Optional AVE Plugin

Pure MIT, dependency-free speech & interview editing workflow for `ave`.
Lives outside `ave` core as an optional runtime plugin so core `ave` stays lean and dependency-free.

## Capabilities

- **Transcript import (`import-transcript`)**: Pure TypeScript parser for **SRT**, **WebVTT (VTT)** (including `<v Speaker>` tags and inline word timestamps), and **word-level JSON** (`{ words: [{ text, start, end, speaker?, confidence? }] }`).
- **Deterministic analysis (`analyze`)**:
  - **Pause / dead-air detection (`detectPauses`)**: locates long silent gaps and preserves natural breathing padding (`--min-gap`, `--keep-pad`).
  - **EN + ZH filler detection (`detectFillers`)**: detects English (`um`, `uh`, `like`, `you know`, ...) and Chinese (`嗯`, `呃`, `那个`, `就是说`, `然后呢`, ...) fillers plus custom `--extra-words`.
  - **Retake / false-start detection (`detectRetakes`)**: flags restarted phrases so agents or editors can review and cut false starts.
- **Non-destructive edit plans & `--write` project transforms**:
  - `cut-pauses` & `cut-fillers`: emit JSON cut plans with `--dry-run --json`, or ripple-cut a track cleanly in `project.json` with `--write --project`.
  - `captions`: generates schema-valid `ave` `text` clips and a readable default `caption` style (`--max-chars`, `--max-lines`, `--track`, `--style`).
  - `jl-cut`: builds audio/video J-cut and L-cut timing plans from a visual track and detaches audio onto a companion `audio` track with smooth fades.

## Usage Examples

```sh
# Inspect plugin info and declared models
ave plugin info speech-interview
ave plugin models speech-interview --dry-run --json

# 1. Import SRT / VTT / JSON transcript
ave plugin run speech-interview import-transcript interview.srt --dry-run --json

# 2. Analyze pauses, EN/ZH fillers, and retakes
ave plugin run speech-interview analyze transcript.json --lang auto --min-gap 0.6 --dry-run --json

# 3. Remove dead air (preview plan, then write to project.json)
ave plugin run speech-interview cut-pauses transcript.json --min-gap 0.6 --keep-pad 0.15 --dry-run --json
ave plugin run speech-interview cut-pauses transcript.json --project film.json --track main --write

# 4. Remove EN/ZH fillers
ave plugin run speech-interview cut-fillers transcript.json --lang auto --extra-words "basically,其实" --dry-run --json

# 5. Generate schema-valid ave captions track
ave plugin run speech-interview captions transcript.json --max-chars 32 --max-lines 2 --project film.json --write

# 6. Build J-cut / L-cut dialogue audio track
ave plugin run speech-interview jl-cut --project film.json --track main --lead 0.35 --lag 0.35 --mode auto --write
```

## Optional External Models & License Compliance

All built-in commands work **100% offline** with deterministic TypeScript analyzers and zero bundled model binaries.

`ave-plugin.json` also declares optional upstream ONNX model descriptors (`silero-vad-v5` [MIT] and `whisper-tiny-onnx` [MIT]) with `optional: true` and explicit upstream attribution. When downloaded via `ave plugin models speech-interview --download`, `ave` verifies SHA-256 checksums before placing files under `.cache/models/speech-interview/<modelId>/` and records attribution in `.cache/models/speech-interview/LICENCES.json`.
