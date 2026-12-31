# 핵심 워크플로 (AI 에이전트 · 멀티 타깃 · 플러그인 · PV 스타일 MV)

이 가이드는 `ave`의 강점이 가장 잘 드러나는 6가지 실전 워크플로를 명령어 중심으로 정리합니다.

---

## 1. AI 에이전트 폐루프 (작성 → 검증 → 시트 확인 → 정량 QC → 렌더)

AI 에이전트가 `ave`를 처음 접할 때는 `ave guide`부터 읽게 하세요. 전체 루프, 빌딩 블록 선택 기준, 바로 복사해 쓸 수 있는 **28개 레시피**, 납품 전 체크리스트가 토픽 단위로 제공됩니다.

```sh
ave guide                         # 진입점: 전체 루프와 원칙
ave guide --list                  # 토픽(loop, choose, recipes, checklist, fields) 및 섹션 목록
ave guide recipes lower-third     # 특정 레시피 JSON 원문 출력
ave guide ref cli qc              # 영문 레퍼런스 특정 섹션 조회
```

모든 CLI 명령은 `--json`을 지원하며 종료 코드가 고정되어 있습니다(`0` 정상 · `1` 프로젝트/미디어 오류 · `2` 인자 오류 · `3` 런타임 실패).

### 표준 QA 루프

```sh
# 1) 미디어 분석 및 비트 추출
ave probe media/a.mp4 media/song.mp3 --json
ave beats media/song.mp3 --map --project film.json --json

# 2) 스키마 + 브리프 요구사항 + owner 출처 일괄 검증
ave validate film.json --brief brief.md --json

# 3) 시각 검수용 컨택트 시트 (첫 프레임, 모든 컷, 전환 중점, 마지막 프레임 + 파형)
ave frame film.json --sheet auto --waveform -o out/sheet.png

# 4) 레이아웃·겹침·화면 이탈·배경 대비 가독성·최소 크기/읽기 시간 검사
ave layout film.json --every 1 --brief brief.md --json

# 5) 샷별 MAD 영상·음향 결함 탐지 + 이상치 시트
ave qc film.json --sheet out/qc.png --json

# 6) 오디오 라우드니스(LUFS/LRA/dBTP) + 20 Hz–20 kHz STFT 스펙트로그램
ave audio film.json --spectrogram out/spec.png --waveform out/wave.png --json

# 7) HTML/모듈/가사 클립 결정론 + WCAG 광과민성 플래시 안전성 검사
ave check film.json --json

# 8) 청크 캐시 최종 렌더링 및 결과 파일 재검증
ave render film.json --chunk-cache -o out/film.mp4 --json
ave qc out/film.mp4 --json
```

### `--brief` 검증과 `owner` 출처 추적

- `--brief <brief.md|brief.json>`를 `ave validate`나 `ave layout`에 넘기면 요구 해상도, fps, 목표 길이(허용 오차 포함), 반드시 노출되어야 할 인용 문구 누락 여부를 자동으로 점검합니다.
- `--json` 출력의 모든 이슈에는 등록된 사유 코드(`code`)와 값의 출처(`owner`: `direct`, `style`, `constant`, `repeat`, `group`)가 기록되어, 에이전트가 잘못된 클립을 덮어쓰지 않고 실제 정의 위치(예: `styles.caption`)를 정확히 수정할 수 있습니다.

### `ave qc --sheet`와 5지표 비주얼 디프

- **`ave qc`**는 타임라인이나 완성된 MP4를 샷 단위로 분할한 뒤 leave-one-out MAD(중앙값 절대 편차) 통계로 영상 결함(`black_frame`, 의도적 정지와 구분되는 `repeated_frame`, 바운딩 박스 포함 `flash`, `flicker`, `soft_frame`)과 음향 결함(`sound_empty`, `sound_length`, `sound_silent`, `sound_clipping`, `sound_true_peak`, `sound_gap`, 컷 연계 `sound_jump`)을 검출합니다. `--sheet out.png`를 붙이면 결함당 5패널(전체+박스, `t-1`/`t`/`t+1` 크롭, 4배 증폭 차분)과 dBFS 스트립을 한 장에 그려 줍니다.
- **교차 GPU 5지표 비주얼 디프**(`src/core/visual-diff.ts`): 서로 다른 GPU나 드라이버 환경에서 렌더링 결과를 회귀 비교할 때 `largest_block`(16×16 최대 블록 평균 RGB 차), `mean_block`, `mean_pixel`, `far_pixels`(채널 차 ≥ 8 픽셀 비율), `flicker`(인접 프레임 부호 차분) 5개 지표로 허용 오차 이탈 여부를 정량 판정합니다.

---

## 2. `variants` 멀티 타깃 매트릭스

같은 기획으로 16:9 유튜브 본편, 9:16 쇼츠, 다국어 버전 등을 따로 복사해 관리하면 수정 시 동기화가 깨집니다. `project.json`에 `variants`를 정의하고 클립별 `when` 조건과 `constants` 오버라이드를 활용하면 파일 하나로 모든 버전을 일괄 검증·렌더링할 수 있습니다.

```sh
# 특정 변형만 검증 및 요약 확인
ave validate film.json --variant vertical --set lang=ko --json
ave info film.json --variant vertical --json

# 특정 변형 또는 전체 변형 일괄 렌더링
ave render film.json --variant vertical --chunk-cache -o out/film-vertical.mp4
ave render film.json --all-variants --chunk-cache -o out/film.mp4
```

---

## 3. `moments` 타임라인 계약과 `ave beats --conform`

배경음악을 교체하거나 템포가 다른 트랙에 기존 편집을 맞출 때, 중요한 컷이나 대사 구간이 깨지지 않도록 `project.json`에 **`moments`** 계약을 선언할 수 있습니다.

- **하드/소프트 핀(Hard / Soft Pin)**: 특정 이벤트가 반드시 맞춰져야 하는 시각이나 비트 제약.
- **`hold` 컷 보호 구간**: 핵심 동작이나 텍스트 판독 중에 컷이 끼어들지 않도록 보호.
- **`notBefore` 순서 제약**: 선행 장면이나 이벤트보다 앞서 배치되지 않도록 보장.

`ave validate`는 프로젝트의 `moments` 계약을 자동 검증하며, `ave beats --conform`은 새 음악의 비트 그리드에 맞춰 클립 타이밍을 비례 재배치합니다.

```sh
# 새 음악의 비트에 맞춰 타임라인 재배치 (하드 계약 위반 시 쓰지 않고 종료 코드 1 반환)
ave beats media/new-track.mp3 --conform film.json --min-shot 0.8 --write film-conformed.json --json
```

All-or-nothing 방식으로 동작하므로 단 하나의 하드 계약이나 `--min-shot` 최소 샷 길이라도 위반되면 파일을 덮어쓰지 않고 상세 사유와 함께 종료합니다.

---

## 4. 라이선스 및 저작권 원장 (`ave licenses`)

외부 납품이나 오픈소스 배포 전, 프로젝트가 실제로 사용하는 모든 자산의 라이선스를 한 번에 감사할 수 있습니다.

```sh
ave licenses film.json --out out/LICENCES.json --md out/LICENCES.md --strict
```

점검 대상은 다음과 같습니다.
- 프로젝트 내장 폰트(`"fonts"`), 오픈 폰트 스토어(`.cache/fonts/`), 로컬 OS 시스템 폰트(재배포 불가 폰트 경고)
- 가져온 HyperFrames 컴포넌트의 `LICENSE.md`
- `lyricMotion` 클립 사용 시 내장 JIZURA `LICENSE` 고지
- 활성화된 외부 플러그인 모델의 출처 및 라이선스
- 프로젝트 `assets` / `meta.licenses` / 형제 `licenses.json`에 선언된 미디어 자산 라이선스

누락된 라이선스가 있으면 경고를 출력하며, `--strict`를 붙이면 CI 게이트처럼 종료 코드 `1`로 차단합니다.

---

## 5. 외부 런타임 플러그인 워크플로 (`speech-interview`)

인터뷰·강연·유튜브 토크 편집처럼 음성 텍스트 기반 워크플로는 MIT 코어 밖의 외부 플러그인 `plugins/speech-interview/`로 깔끔하게 분리되어 있습니다.

```sh
# 1) SRT / WebVTT / 단어 단위 JSON 대본 가져오기
ave plugin run speech-interview import-transcript raw.vtt --dry-run --json > transcript.json

# 2) 침묵(dead-air), 영어·중국어 추임새, 재촬영(false-start) 결정론적 분석
ave plugin run speech-interview analyze transcript.json --lang auto --min-gap 0.6 --dry-run --json

# 3) 긴 침묵과 추임새를 리플 컷으로 정리 (미리보기 후 --write로 project.json 반영)
ave plugin run speech-interview cut-pauses transcript.json --min-gap 0.6 --keep-pad 0.15 --project film.json --track main --write
ave plugin run speech-interview cut-fillers transcript.json --lang auto --extra-words "basically,그니까" --project film.json --track main --write

# 4) 스키마 유효 자막 트랙 자동 생성
ave plugin run speech-interview captions transcript.json --max-chars 32 --max-lines 2 --project film.json --write

# 5) 자연스러운 대화 전환을 위한 J-컷 / L-컷 오디오 트랙 분리
ave plugin run speech-interview jl-cut --project film.json --track main --lead 0.35 --lag 0.35 --mode auto --write
```

위 모든 명령은 기본 내장 TypeScript 분석기로 **100% 오프라인** 동작합니다. 선택형 ONNX 모델(`silero-vad-v5`, `whisper-tiny-onnx`)을 쓰고 싶을 때만 아래 명령으로 SHA-256 검증을 거쳐 `.cache/models/speech-interview/`에 내려받을 수 있습니다.

```sh
ave plugin models speech-interview --dry-run --json
ave plugin models speech-interview --download --model silero-vad-v5
```

---

## 6. `PV 스타일 MV` / `가사 PV` 제작 워크플로

저장소에 포함된 [skills/pv-style-mv/SKILL.md](../../../../skills/pv-style-mv/SKILL.md)는 노래 한 곡으로 타이포그래피 중심의 가사 PV(일명 `PV 스타일 MV`)를 제작하는 전체 규범과 스크립트를 제공합니다.

### 핵심 원칙

- **글자가 주인공**: 하단 자막이 아니라 풀스크린 타이포그래피, 키메(決め) 행 연출, 구절별 강약 대비로 곡의 서사를 이끕니다.
- **한 작품 한 스타일(One film, one style)**: 기본 스타일 1개, `fontRoles` 기준 실제 사용 폰트 패밀리 3개 이하, 일관된 강조 팔레트를 유지하고 후렴에서는 스타일 교체 대신 크기·밀도·카메라·파티클로 에너지를 확장합니다.
- **실제 비트 동기화와 광과민성 안전**: 가변 템포 곡도 `ave beats --map`으로 실제 박자에 맞추고, `ave check`로 초당 3회 초과 플래시나 적색 플래시를 반드시 차단합니다.

### 주요 명령 흐름

```sh
# 1) 프로젝트 초기화 및 곡의 실제 비트·구간·정지·임팩트 매핑
ave init mv/film.json --template still-mv
ave beats mv/media/song.mp3 --map --project mv/film.json --write mv/analysis/song.json --click mv/analysis/clicks.wav

# 2) LRC 가사 검증 및 정리 (플레이어 크레딧 제거, / 줄바꿈, *강조*, ! 키메 행)
ave lrc check mv/lyrics/song.lrc --project mv/film.json
ave lrc clean mv/lyrics/song.lrc -o mv/lyrics/clean.lrc

# 3) 실제 배경 위에 가사 PV 파츠 후보 비교 시트 생성 및 마음에 드는 파츠 고정
ave lyric show mv/film.json
ave lyric try mv/film.json --line 12 --parts layout --mood emotional --font-roles look -o mv/out/try-l12.png
ave lyric pin mv/film.json --line 12 layout=vcols enter=slideL

# 4) 전 소절 가독성·실제 렌더 폰트·플래시 안전성 검수
ave lyric check mv/film.json --sheet mv/out/lyric-check.png
ave lyric fonts mv/film.json
ave check mv/film.json
```

배경 일러스트를 가리는 불투명 카드나 광과민성 위험 파츠를 제외하려면 `lyricMotion` 클립의 `"deny"`에 `@opaque`, `@slates`, `@flashes`, `@still-mv` 같은 명명된 리스트를 지정하고, 차분한 가독성 위주 구간에는 `"allow": ["@readable"]`을 활용할 수 있습니다.

---

관련 영문 레퍼런스: [docs/agent-guide.md](../../../agent-guide.md) · [docs/cli.md](../../../cli.md) · [docs/lyric-motion.md](../../../lyric-motion.md) · [docs/extending.md](../../../extending.md)
