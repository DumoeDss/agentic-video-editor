<p align="center">
  <img src="../../images/ave-logo.svg" alt="Agentic Video Editor (ave)" width="136">
</p>

<h1 align="center">Agentic Video Editor (ave)</h1>

<h3 align="center">JSON 파일 하나로 완성하는 타임라인 — AI 에이전트와 영상 편집자를 위한 결정론적 비디오 엔진</h3>

<p align="center">
  <img src="https://img.shields.io/badge/License-MIT-22A06B?style=flat-square" alt="MIT License">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522.18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.18">
  <img src="https://img.shields.io/badge/WebGL2-47%20%EC%A0%84%ED%99%98%20%C2%B7%2049%20%EC%9D%B4%ED%8E%99%ED%8A%B8-6E56CF?style=flat-square" alt="47 Transitions · 49 WebGL2 Effects">
  <img src="https://img.shields.io/badge/%EA%B0%80%EC%82%AC%20PV-1%2C715%20%ED%8C%8C%EC%B8%A0%20%C2%B7%2027%20%EC%8A%A4%ED%83%80%EC%9D%BC-D97706?style=flat-square" alt="1715 Kinetic Typography Parts · 27 Styles">
  <img src="https://img.shields.io/badge/Export-WebCodecs%20MP4%20%2B%20FFmpeg-2D7FF9?style=flat-square" alt="WebCodecs + FFmpeg">
  <img src="https://img.shields.io/badge/Agent%20CLI-29%EA%B0%9C%20--json%20%EB%AA%85%EB%A0%B9-111827?style=flat-square" alt="29 JSON CLI Commands">
</p>

<p align="center">
  <a href="../../../README.md">English</a> · <a href="../zh/README.md">简体中文</a> · <a href="../ja/README.md">日本語</a> · <b>한국어</b>
</p>

**Agentic Video Editor(`ave`)**는 **단일 `project.json` 파일**을 유일한 진실 공급원(Single Source of Truth)으로 삼는 오픈소스 영상 편집 엔진입니다. 렌더링은 순수 함수 `render(project.json, frame) → pixels`로 정의됩니다. AI 에이전트는 JSON 프로젝트를 작성한 뒤 CLI로 **스키마·브리프 일괄 검증, 컷·전환 컨택트 시트 검수, 텍스트 가독성·레이아웃·음향 라우드니스·샷별 이상치(QC) 수치 점검**까지 닫힌 루프로 완결할 수 있고, 사람은 브라우저 내장 NLE(타임라인, 믹서, 이펙트 라이브러리, ACEScct 컬러 페이지, 리뷰 잉크 오버레이)에서 같은 파일을 열어 바로 다듬거나 **WebCodecs로 FFmpeg 없이 MP4를 하드웨어 직출**할 수 있습니다. 순수 MIT 라이선스, 로컬 우선 설계입니다.

<p align="center">
  <a href="#showcase"><b>시연</b></a> ·
  <a href="#features"><b>핵심 기능</b></a> ·
  <a href="#architecture"><b>동작 원리</b></a> ·
  <a href="#install"><b>빠른 시작</b></a> ·
  <a href="#modes"><b>4가지 사용 방식</b></a> ·
  <a href="#commands"><b>명령어 요약</b></a> ·
  <a href="#docs"><b>문서</b></a>
</p>

<a id="showcase"></a>

<p align="center">
  <img src="../../images/hero-reel-ko.webp" alt="ave 자체로 렌더링한 1080p 데모 영상: 3D 타임라인, 멀티뷰 검수 시트, JSON 한 줄 수정 즉시 반영 및 고속 렌더" width="100%">
</p>
<p align="center"><sub>▲ 위 데모 릴은 <b>ave의 순수 JSON 프로젝트 + Three.js 모듈 클립 + 자체 제작 WebGL2 컬러 그레이딩·전환</b>으로 직접 렌더링한 결과물입니다.</sub></p>

<p align="center">
  <a href="../../lyric-motion.md"><img src="../../images/demo-lyric-ko.webp" alt="내장 가사 PV 모션 엔진: 1,715개 키네틱 타이포그래피 파츠와 27개 스타일을 오프라인 샌드박스에서 결정론적으로 렌더링" width="32%"></a>
  <a href="docs/editor.md"><img src="../../images/demo-editor-en.webp" alt="브라우저 비주얼 NLE와 ACEScct 컬러 페이지: 멀티트랙 타임라인, 컬러 휠 전후 분할 비교, 실시간 스코프" width="32%"></a>
  <a href="../../fx-library.md"><img src="../../images/demo-fx.webp" alt="47종 전환, 49종 자체 WebGL2 GPU 이펙트, 시네마틱 그레이딩 및 Three.js 3D 씬" width="32%"></a>
</p>

<p align="center">
  <sub><b>좌</b>: 가사 PV 모션 엔진 &nbsp;·&nbsp; <b>중</b>: 브라우저 NLE 및 ACEScct 컬러 페이지 &nbsp;·&nbsp; <b>우</b>: WebGL2 이펙트 및 3D 모듈</sub>
</p>

<p align="center">📖 편집자와 개발자를 위한 실전 가이드: <a href="docs/README.md"><b>ave 한국어 문서</b></a> · AI 에이전트 레시피: <a href="../../agent-guide.md"><b>Agent 가이드</b></a></p>

---

<a id="features"></a>

### ave 핵심 기능

- 📄 **단일 `project.json`이 곧 전체 타임라인.** 트랙, 씬 그룹(`sequence`), 스타일·상수, 36종 이징 키프레임, 비트 그리드(`"8b"`, `"@drop"`), `repeat` 복제, 마스크, 3D 틸트, 중첩 컴포지션(`comp`), 크롭까지 모두 사람이 읽고 Git으로 diff할 수 있는 JSON 한 파일에 담깁니다.
- 👁️ **AI가 직접 보고 수치로 검증하는 QA 루프.** `ave validate --brief`로 스키마·요구사항(해상도·길이·필수 문구)을 한 번에 점검하고, `ave frame --sheet auto`로 첫 프레임·모든 컷·전환 중점·마지막 프레임을 한 장의 컨택트 시트로 뽑습니다. `ave layout`은 텍스트 겹침·화면 이탈·배경 대비 가독성을 측정하고, `ave qc`는 샷별 로버스트 MAD 통계로 블랙 프레임·정지·플래시·플리커·오디오 끊김을 찾아 이상치 시트를 생성합니다. `ave audio --spectrogram`은 LUFS·LRA·트루 피크와 20 Hz–20 kHz STFT 스펙트로그램을 출력하며, 교차 GPU 회귀 검증용 **5지표 비주얼 디프**(`largest_block`, `mean_block`, `mean_pixel`, `far_pixels`, `flicker`), 이슈 출처 추적(`owner`: `direct`/`style`/`constant`/`repeat`/`group`), `ave licenses` 라이선스 원장 생성까지 갖췄습니다.
- ✍️ **MIT JIZURA 내장 가사 PV 모션 엔진 + 단독 브라우저 ESM.** 1,715개 키네틱 타이포그래피 파츠와 27개 스타일을 제공하는 MIT 라이선스 [JIZURA](https://github.com/852wa/JIZURA)(`v0.13.0`) 코어를 `vendor/jizura/`에 기본 내장했습니다. 오프라인 샌드박스로 프레임 간 잔상과 전역 상태 오염을 제거해 임의 시킹과 병렬 렌더에서도 픽셀 단위로 일관됩니다. Node.js 의존성이 전혀 없는 단일 브라우저 번들 `dist/lyric-engine.browser.mjs`도 별도로 빌드해 다른 웹 편집기에 바로 `import`할 수 있습니다.
- 🎨 **ACEScct 컬러 그레이딩 & 실시간 스코프.** 자체 개발한 컬러 사이언스 파이프라인으로 프라이머리 4휠, RGB/Hue 커브, `.cube` LUT, 퀄리파이어, 파워 윈도우, 카메라 로그(Sony S-Log3·ARRI LogC·Apple Log 등) → ACEScct 입력 변환과 파형·RGB 퍼레이드·벡터스코프·히스토그램을 지원합니다.
- ✨ **47종 전환 + 49종 WebGL2 GPU 이펙트.** 총 72개 GLSL 셰이더를 외부 복사 없이 직접 작성했습니다. 조정 레이어(Adjustment Layer), 모션 블러, 모션 트레일, 사용자 `.glsl` 셰이더 연결을 모두 지원합니다.
- 🧩 **HTML / HyperFrames / Three.js 3D 모듈 클립.** 일반 HTML/CSS/SVG 문서(CSS Animations, Web Animations, `ave.onSeek()`, HyperFrames)와 20개 내장 타이틀 컴포넌트, 2D Canvas·Three.js WebGL 커스텀 ES 모듈을 프레임 번호에 맞춰 정확히 구동합니다.
- 🚀 **이중 내보내기 엔진: 브라우저 WebCodecs 무-FFmpeg MP4 + 청크 캐시 `ave render`.** 브라우저 편집기에서 버튼 한 번으로 `VideoEncoder` + `AudioEncoder` 하드웨어 MP4를 즉시 추출합니다(가사 PV·WebGL 이펙트·컬러 그레이딩·믹싱 포함). CLI `ave render --chunk-cache`는 컷·전환 경계에 맞춰 fMP4 청크를 콘텐츠 해시로 캐싱해 재인코딩 없이 결합하며, `-14 LUFS` 라우드니스 정규화와 H.264 + AAC 최종 출력을 제공합니다.
- 🎯 **`variants` 멀티 타깃 매트릭스 + `moments` 타임라인 계약 + `ave beats --conform`.** 하나의 프로젝트 파일에서 가로(16:9)·세로(9:16)·다국어 등 여러 버전을 `variants`와 `--set k=v`로 관리합니다. `moments`(하드/소프트 핀, `hold` 컷 보호 구간, `notBefore` 순서 제약)를 선언하면 `ave beats --conform`이 계약을 어기지 않는 선에서 새 곡의 비트 그리드에 맞춰 타임라인을 안전하게 재배치합니다.
- 🖥️ **브라우저 NLE + `--tool-host` 임베딩 + 리뷰 잉크 사이드카.** `ave preview`로 타임라인·믹서·이펙트/타이틀 라이브러리·컬러 페이지·가사 파츠 인스펙터를 바로 엽니다. `--tool-host` 토큰 핸드셰이크로 데스크톱 워크스페이스 패널에 안전하게 내장할 수 있고, `ave note`와 리뷰 오버레이는 `project.json`을 건드리지 않는 `<film>.notes.json` 사이드카에 벡터 잉크 주석과 전후 비교 스냅샷을 저장합니다.
- 🔌 **런타임 외부 플러그인 시스템(`ave plugin`) & 레퍼런스 `speech-interview`.** MIT 코어를 가볍게 유지하면서 외부 플러그인을 설치·활성화·실행할 수 있습니다. 기본 포함된 순수 MIT `plugins/speech-interview/` 플러그인은 SRT/VTT/단어 JSON 자막 가져오기, 침묵·추임새(영어/중국어)·재촬영 분석, 리플 컷, 자막 트랙 생성, J/L-컷 분리를 100% 오프라인으로 처리하며, 선택형 ONNX 모델은 요청 시에만 SHA-256 검증 후 내려받습니다.
- 🎵 **내장 `PV 스타일 MV` 제작 스킬.** [skills/pv-style-mv/SKILL.md](../../../skills/pv-style-mv/SKILL.md)에 곡의 비트·구조 분석(`ave beats --map`), 가사 정리(`ave lrc`), 스토리보드, 일관된 타이포그래피 연출, 가독성·광과민성 플래시 검수까지 아우르는 가사 PV 제작 워크플로가 정리되어 있습니다.
- 🔓 **순수 MIT 오픈소스.** 독점 라이선스 `gsap` 의존성을 완전히 제거했으며, 모든 셰이더·컬러 사이언스·타이틀 컴포넌트를 자체 작성했습니다. 전체 서드파티 고지는 [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md)에서 확인할 수 있습니다.

---

<a id="architecture"></a>

## 동작 원리와 AI 에이전트 폐루프

기존 영상 편집기는 상태가 바이너리 파일과 GUI 메모리에 갇혀 AI가 다룰 수 없고, FFmpeg 필터 스크립트만으로는 사람이 정밀하게 수정하기 어렵습니다. `ave`는 **단일 JSON 진실 + 결정론적 렌더 코어 + 사람/에이전트 이중 진입점**으로 이 간극을 해소합니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/pipeline-ko-dark.svg">
  <img src="../../images/pipeline-ko-light.svg" alt="ave 아키텍처: AI 에이전트와 브라우저 NLE가 project.json을 공유하며 WebGL2, 내장 JIZURA 가사 PV 엔진, 정량 QC를 거쳐 WebCodecs MP4, ave render, 독립 브라우저 ESM으로 출력" width="100%">
</picture>

<p align="center"><sub>AI 에이전트는 29개 <code>--json</code> CLI 명령으로 「작성 → 검증 → 시트 확인 → 정량 QC → 렌더」 루프를 돌리고, 사람은 언제든 같은 <code>project.json</code>을 브라우저 편집기에서 다듬어 WebCodecs로 즉시 내보낼 수 있습니다.</sub></p>

`ave frame project.json --sheet auto -o sheet.png` 한 줄이면 첫 프레임(커버), 모든 클립 시작점, 전환 중점, 마지막 프레임이 프레임 번호·라벨과 함께 한 장의 고해상도 컨택트 시트로 정리되어 멀티모달 모델과 사람 모두 **"보고 고치는"** 워크플로를 밟을 수 있습니다.

<p align="center">
  <img src="../../images/agent-sheet-ko.webp" alt="ave frame --sheet auto가 생성한 15프레임 자동 검수 컨택트 시트" width="98%">
</p>

---

<a id="install"></a>

## 30초 빠른 시작

**Node.js ≥ 22.18**(TypeScript 네이티브 실행, 별도 빌드 불필요)과 로컬에 설치된 **Google Chrome 또는 Microsoft Edge**가 필요합니다. `ave render` CLI 최종 렌더링과 미디어 분석을 위해 PATH에 **ffmpeg + ffprobe**를 준비하세요.

```sh
git clone https://github.com/DumoeDss/agentic-video-editor.git
cd agentic-video-editor
npm install          # 런타임 의존성 3개: zod, playwright-core, esbuild (100% MIT/Apache-2.0)
npm link             # 전역 `ave` 명령 등록 (생략 시 `node ave.mjs ...` 사용)
ave doctor           # Node, ffmpeg, Chrome/Edge GPU, 디스크 여유 공간, 내장 JIZURA 엔진 일괄 점검
```

---

<a id="modes"></a>

## 4가지 사용 방식

### 1. 브라우저 NLE (영상 편집자용 · WebCodecs 무-FFmpeg MP4 직출)

```sh
# 템플릿으로 프로젝트 생성 (promo / interview / vertical / data / lyric-mv / still-mv)
ave init my/film.json --template lyric-mv

# 브라우저 편집기 실행 (모든 편집이 film.json에 즉시 저장, 상단 버튼으로 WebCodecs MP4 바로 추출)
ave preview my/film.json --open

# 또는 컷 단위 청크 캐시 + -14 LUFS 정규화로 CLI 최종 렌더링
ave render my/film.json --chunk-cache -o out/film.mp4
```

### 2. AI 에이전트 CLI (Claude Code / Codex / Cursor / 데스크톱 워크스페이스)

모든 명령은 `--json` 구조화 출력과 일관된 종료 코드(`0` 정상 · `1` 프로젝트/미디어 오류 · `2` 인자 오류 · `3` 런타임 실패)를 제공합니다.

```sh
ave guide                                                   # AI 진입점: 작업 루프와 선택 기준
ave guide --list                                            # 전체 토픽 및 28개 복사 가능 레시피 목록
ave validate film.json --brief brief.md --json              # 스키마·요구사항·owner 출처 일괄 검증
ave frame film.json --sheet auto --waveform -o check.png    # 전 구간 컷·전환 컨택트 시트 + 파형
ave layout film.json --every 1 --json                       # 겹침·화면 이탈·배경 대비 가독성 수치화
ave qc film.json --sheet qc.png --json                      # 샷별 MAD 영상·음향 결함 탐지
ave audio film.json --spectrogram spec.png --json           # LUFS·트루 피크 + STFT 스펙트로그램
ave licenses film.json --out LICENCES.json --md LICENCES.md # 폰트·JIZURA·플러그인·미디어 라이선스 원장
```

- **호스트 앱 내장**: `ave preview film.json --tool-host`는 1회용 토큰 URL과 `/health` 엔드포인트로 데스크톱 AI 워크스페이스 패널에 안전하게 통합됩니다.
- **PV 스타일 MV 워크플로**: [skills/pv-style-mv/SKILL.md](../../../skills/pv-style-mv/SKILL.md)로 곡 구조 분석부터 가사 PV 연출·검수까지 에이전트가 일관되게 수행할 수 있습니다.

### 3. 런타임 외부 플러그인 (`ave plugin` + `speech-interview`)

```sh
ave plugin list                                             # 발견된 플러그인과 활성 상태 조회
ave plugin info speech-interview                            # 명령 목록과 선택형 모델 사양 확인
ave plugin run speech-interview analyze transcript.json --lang auto --min-gap 0.6 --dry-run --json
ave plugin run speech-interview cut-pauses transcript.json --project film.json --track main --write
ave plugin run speech-interview captions transcript.json --max-chars 32 --project film.json --write
ave plugin run speech-interview jl-cut --project film.json --track main --mode auto --write
```

자세한 사용법은 [plugins/speech-interview/README.md](../../../plugins/speech-interview/README.md)를 참고하세요.

### 4. 단독 브라우저 가사 PV 결정론적 엔진 (Node.js 의존성 0)

이미 자체 타임라인이나 WebCodecs 파이프라인을 갖춘 웹/데스크톱 앱이라면 `ave` 전체를 설치하지 않고 JIZURA 기반 결정론적 가사 렌더러만 단일 ESM으로 가져다 쓸 수 있습니다.

```sh
npm run build:lyric-engine   # dist/lyric-engine.browser.mjs 생성 (MIT 라이선스 고지 포함)
```

```js
import { createLyricRenderer, listLyricStyles } from 'agentic-video-editor/lyric-engine';

const renderer = createLyricRenderer({
  lyrics: '[00:01.00]타임라인을 코드로 쓰다\n[00:04.20]모든 프레임을 눈으로 확인하다!',
  project: { style: 'kinetic', seed: 42 },
  transparent: true,
  width: 1920,
  height: 1080,
});

// 프레임 번호/시각만으로 결정론적 렌더링 — 임의 시킹과 WebCodecs 내보내기에서도 상태 오염 없음
renderer.renderFrame(ctx2d, 2.5);
```

---

<a id="commands"></a>

## 명령어 요약 (총 29개 CLI 명령)

| 분류 | 명령어 | 설명 |
| --- | --- | --- |
| **진단·가이드** | `ave doctor` / `ave guide` / `ave list` | 실행 환경·GPU·엔진 점검; AI 작업 루프·28개 레시피; 등록된 전환·이펙트·파츠·템플릿 조회 |
| **생성·검증·정보** | `ave init` / `ave validate` / `ave info` / `ave probe` | 템플릿 초기화; 스키마·`--brief`·`--variant`·`moments` 검증; 타임라인 요약; 미디어 메타데이터 분석 |
| **시각·품질 검수** | `ave frame` / `ave layout` / `ave qc` / `ave check` | 단프레임/`--sheet auto` 추출; 박스·겹침·가독성 측정; 샷별 MAD 영상·음향 QC; 결정론·플래시 안전성 검증 |
| **오디오·비트** | `ave audio` / `ave beats` | LUFS·트루 피크·`--waveform`·`--spectrogram`; BPM·강박·구간 분석(`--map`) 및 계약 기반 리맵(`--conform`) |
| **가사 PV·자막** | `ave lrc` / `ave lyric` / `ave matte` | LRC 검사·정리·마커·텍스트 클립 변환; 1,715개 파츠 조회·고정(`pin`)·시험 시트(`try`)·가독성(`check`)·실제 폰트(`fonts`); 단색 배경 누끼 |
| **컬러·소재·폰트** | `ave scope` / `ave color` / `ave lut` / `ave import` / `ave fonts` | 영상 스코프; 색상 샘플·그레이드 복사·프리셋·윈도우; `.cube` LUT 정보·추출; HyperFrames 컴포넌트 가져오기; 시스템/오픈 폰트 관리 |
| **협업·규정·플러그인** | `ave note` / `ave licenses` / `ave plugin` | `<film>.notes.json` 리뷰 잉크 사이드카; `LICENCES.json`/`LICENCES.md` 라이선스 원장; 외부 플러그인 설치·모델 검증·실행 |
| **편집기·렌더·관리** | `ave preview` / `ave render` / `ave daemon` / `ave cache` / `ave gpu` | 브라우저 NLE(`--tool-host` 포함); MP4 렌더(`--chunk-cache`, `--all-variants`); 웜 데몬·캐시·GPU 백엔드 관리 |

전체 옵션과 `--json` 응답 스키마는 [docs/cli.md](../../cli.md)에서 확인할 수 있습니다.

---

## 현재 한계와 주의사항

도입 전에 알아두면 좋은 기술적 경계를 투명하게 공개합니다.

- **머신 간 픽셀 일치성**: 같은 머신·같은 폰트·같은 Chrome 버전에서는 매번 비트 단위로 동일한 프레임이 나옵니다. 다른 GPU에서는 WebGL 이펙트 최하위 비트에 미세한 부동소수점 차이가 생길 수 있으며(`AVE_GPU=software`로 머신 독립 출력 가능, 속도 저하), `src/core/visual-diff.ts`의 5지표 허용 오차로 교차 GPU 품질을 관리합니다.
- **WebCodecs 내보내기 범위**: 브라우저 NLE의 MP4 직출은 비디오·이미지·텍스트·WebGL 전환/이펙트·컬러 그레이딩·내장 가사 PV를 모두 지원합니다. 교차 출처 또는 독립 iframe 기반 `html` 클립이나 `-14 LUFS` 방송 규격, `--all-variants` 일괄 출력에는 CLI `ave render`를 사용하세요.
- **3D 표현 방식**: 타임라인 기본 3D는 평면 레이어의 공간 틸트입니다. 실제 3D 씬은 Three.js/WebGL을 구동하는 `module` 클립으로 구현합니다(상단 데모 릴 참고).
- **텍스트 조판**: 라틴 문자와 한중일(CJK) 금칙 줄바꿈·리치 텍스트 런을 지원합니다. 아랍어 등 RTL 조판과 일반 텍스트 클립의 세로쓰기는 미지원입니다(세로 가사 연출은 내장 `lyricMotion` 사용).
- **검증 플랫폼**: 전체 자동화 인수 테스트는 주로 Windows 11에서 검증되었습니다. macOS와 Linux 환경에서도 Node ≥ 22.18 + Chrome + ffmpeg 조합으로 동작하며 커뮤니티 제보와 PR을 환영합니다.

---

<a id="docs"></a>

## 문서

| 문서 | 내용 |
| --- | --- |
| [한국어 실전 문서 (docs/README.md)](docs/README.md) | [빠른 시작](docs/quick-start.md) · [브라우저 편집기](docs/editor.md) · [에이전트·플러그인·가사 PV 워크플로](docs/workflows.md) · [FAQ](docs/faq.md) |
| [AI Agent 가이드](../../agent-guide.md) | 에이전트 폐루프, 빌딩 블록 선택 기준, 28개 레시피, 납품 체크리스트 |
| [프로젝트 Schema 레퍼런스](../../schema.md) | `project.json`의 트랙, 클립, 키프레임, `variants`, `moments` 전체 필드 정의 |
| [CLI 레퍼런스](../../cli.md) | 29개 CLI 명령의 모든 플래그, 예제, `--json` 출력 구조 |
| [가사 PV 모션](../../lyric-motion.md) | `lyricMotion` 클립, 27개 스타일, 1,715개 파츠 고정(`lines`)과 가독성 검증 |
| [전환·이펙트 라이브러리](../../fx-library.md) · [셰이더](../../shaders.md) | 47종 전환, 49종 WebGL2 이펙트 목록 및 커스텀 `.glsl` 작성법 |
| [컬러 그레이딩](../../color.md) | ACEScct, 휠, 커브, 퀄리파이어, 파워 윈도우, `.cube` LUT, 스코프 |
| [HTML 클립](../../html-clips.md) · [HyperFrames](../../hyperframes.md) · [모듈 클립](../../modules.md) | HTML/CSS/SVG, HyperFrames 레지스트리, Three.js 3D 모듈 연동 |
| [템플릿](../../templates.md) · [타이틀 컴포넌트](../../titles.md) · [폰트](../../fonts.md) | 6종 프로젝트 템플릿, 20개 내장 타이틀 컴포넌트, 오픈 폰트 자동 관리 |
| [확장 개발](../../extending.md) · [변경 이력](../../../CHANGELOG.md) | 전환·이펙트·클립·외부 런타임 플러그인 개발 가이드 및 릴리스 노트 |

---

<a id="license"></a>

## 라이선스 및 크레딧

이 프로젝트는 [MIT License](../../../LICENSE)로 배포됩니다. 전체 서드파티 고지는 [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md)에 수록되어 있습니다.

- **가사 PV 모션 엔진 — [JIZURA](https://github.com/852wa/JIZURA)** (MIT License, Copyright © 2026 hakoniwa): 순수 렌더링 엔진 소스(`v0.13.0`, 에디터 UI 제외)를 `vendor/jizura/`에 원형 그대로 내장하고 저작권·라이선스 전문을 유지합니다. 오프라인 샌드박스, 프레임 결정론적 어댑터, 에이전트 CLI 연동은 `agentic-video-editor`가 독립적으로 유지보수하며 JIZURA 원작자의 공식 보증을 의미하지 않습니다.
- **모든 WebGL2 셰이더, ACEScct/OKLab 컬러 사이언스, 20개 타이틀 컴포넌트**는 본 프로젝트에서 자체 작성했으며, 독점 라이선스 `gsap`은 저장소에서 완전히 제거되었습니다.

---

## Star History

<a href="https://www.star-history.com/#DumoeDss/agentic-video-editor&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=DumoeDss/agentic-video-editor&type=Date" width="100%" />
  </picture>
</a>
