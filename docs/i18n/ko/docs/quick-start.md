# 빠른 시작

10분 안에 `ave`를 설치하고, 템플릿으로 첫 프로젝트를 만든 뒤 브라우저 편집기(WebCodecs MP4 직출), 청크 캐시 CLI 렌더링, 외부 플러그인까지 한 번에 실행해 보는 안내입니다.

## 1. 사전 준비와 설치

아래 세 가지가 필요합니다.

- **Node.js ≥ 22.18** — TypeScript 파일을 별도 빌드 없이 네이티브로 실행합니다.
- **Google Chrome 또는 Microsoft Edge** — `ave`가 헤드리스 프레임 렌더와 검수에 시스템 브라우저를 재사용하며 별도 브라우저를 내려받지 않습니다.
- **ffmpeg + ffprobe** — PATH에서 실행 가능해야 합니다(`ave render`의 H.264/AAC 인코딩 및 미디어 메타데이터 분석에 사용).

저장소를 받은 뒤 프로젝트 폴더에서 설치합니다.

```sh
git clone https://github.com/DumoeDss/agentic-video-editor.git
cd agentic-video-editor
npm install          # zod, playwright-core, esbuild 설치
npm link             # 전역 `ave` 명령 등록 (최초 1회)
ave doctor           # 실행 환경 일괄 점검
```

`npm link`를 쓰지 않으려면 저장소 안에서 `node ave.mjs <명령>`(다른 폴더에서는 `node <ave 경로>/ave.mjs <명령>`)으로 동일하게 실행할 수 있습니다. 예제 프로젝트와 테스트용 미디어가 필요하면 `npm run assets`를 한 번 실행하세요(ffmpeg로 약 30초 소요).

### `ave doctor`로 환경 확인

```sh
ave doctor
# 브라우저 기동을 건너뛰고 빠르게 확인할 때
ave doctor --no-browser
```

`ave doctor`는 Node 버전, npm 패키지, ffmpeg/ffprobe(libx264/AAC 포함), Chrome/Edge 및 WebGL GPU 백엔드, 캐시·임시 디스크 여유 공간, 내장 JIZURA 가사 PV 엔진과 기본 폰트 상태를 점검하고 **이 머신에서 바로 쓸 수 있는 기능 목록**을 출력합니다. 문제가 있으면 해결 방법까지 함께 안내합니다.

---

## 2. 템플릿으로 첫 프로젝트 만들기

```sh
ave list templates
ave init my/film.json --template promo
```

사용 가능한 대표 템플릿은 다음과 같습니다.

| 템플릿 | 용도 |
| --- | --- |
| `promo` | 비트에 맞춘 5개 씬 구성의 제품 홍보 영상(기본 추천) |
| `interview` | 인터뷰·토크 영상(하단 자막바, 오디오 더킹 구성) |
| `vertical` | 9:16 세로형 쇼츠/릴스(커버 프레임과 피드 안전 영역 반영) |
| `data` | 차트·지표 카드 중심의 데이터 요약 영상 |
| `lyric-mv` | 내장 JIZURA 가사 PV 엔진을 활용한 풀 모션 가사 영상 |
| `still-mv` | 레이어 일러스트 한 장을 중심으로 구성하는 PV 스타일 가사 영상 |

`ave init`은 주석이 달린 `my/film.json`, ffmpeg로 생성한 플레이스홀더 미디어(`my/media/`), 필요한 내장 타이틀 컴포넌트(`my/components/`)를 함께 만들어 줍니다.

---

## 3. 브라우저 편집기 열고 수정하기

```sh
ave preview my/film.json --open
```

기본 주소 `http://127.0.0.1:4870/`로 브라우저 NLE가 열립니다.

1. **재생·탐색**: `Space` 재생/일시정지, `←`/`→` 1프레임 이동, `Shift+←`/`→` 1초 이동.
2. **소재 교체**: 가장 간단한 방법은 `my/media/` 안의 플레이스홀더 파일(예: `shot1.mp4`)을 같은 이름의 내 영상·음악으로 덮어쓰는 것입니다. 파일 감시기가 자동으로 다시 불러옵니다.
3. **텍스트 수정**: 캔버스에서 텍스트를 **더블클릭**해 바로 고치거나, 우측 인스펙터의 텍스트 칸에서 수정합니다.
4. **즉시 저장**: 별도 저장 버튼 없이 모든 변경이 유효성 검사를 거쳐 `my/film.json`에 곧바로 기록됩니다.

---

## 4. 컨택트 시트와 오디오 수치 점검

내보내기 전에 CLI로 전체 컷과 음량을 한눈에 확인해 두면 실수를 크게 줄일 수 있습니다.

```sh
ave validate my/film.json
ave frame my/film.json --sheet auto --waveform -o my/check.png
ave layout my/film.json --every 1
ave audio my/film.json
```

- `--sheet auto --waveform`: 첫 프레임, 모든 클립 시작점, 전환 중점, 마지막 프레임과 믹스 파형을 한 장에 모아 줍니다.
- `ave layout --every 1`: 매초 샘플링해 텍스트 겹침, 화면 밖 이탈, 배경 대비 가독성 부족(`hard to read`)을 수치로 잡아냅니다.
- `ave audio`: 최종 통합 라우드니스(LUFS)와 트루 피크(dBTP), 트랙별·클립별 레벨을 확인합니다.

---

## 5. MP4 내보내기 (WebCodecs vs CLI `ave render`)

### 방법 A: 브라우저 WebCodecs 무-FFmpeg 직출 (가장 빠름)

`ave preview` 상단 바에서 **MP4 내보내기**를 클릭하면 브라우저의 네이티브 `VideoEncoder` + `AudioEncoder`로 FFmpeg를 거치지 않고 GPU 하드웨어 인코딩 MP4를 바로 내려받습니다. 비디오, 이미지, 텍스트, WebGL2 전환·이펙트, 컬러 그레이딩, 내장 가사 PV 모션과 오디오 믹스가 모두 포함됩니다.

### 방법 B: CLI `ave render` + 청크 캐시 (반복 수정·배치·방송 규격)

```sh
# 빠른 저해상도 초안 (절반 해상도, ultrafast)
ave render my/film.json --preview -o my/draft.mp4

# 컷 경계 기반 청크 캐시로 최종 1080p H.264 + AAC (-14 LUFS) 출력
ave render my/film.json --chunk-cache -o my/final.mp4
```

`--chunk-cache`(또는 `AVE_CHUNK_CACHE=1`)를 켜면 타임라인을 컷·전환 경계(최대 `--chunk-sec`, 기본 `2.0`초)로 나누어 콘텐츠 해시 기반 fMP4 청크를 `.cache/chunks/`에 저장합니다. 한 클립만 고치고 다시 렌더링하면 바뀐 구간만 새로 그려 무손실 재인코딩 없이 빠르게 결합합니다. 100% 캐시 히트 시에는 헤드리스 브라우저조차 띄우지 않습니다.

---

## 6. 외부 플러그인 바로 실행해 보기 (`ave plugin`)

`ave`는 선택형 외부 런타임 플러그인을 지원하며, 순수 MIT 레퍼런스 플러그인 `speech-interview`가 저장소에 함께 포함되어 있습니다.

```sh
# 설치·발견된 플러그인 목록 및 상세 정보 확인
ave plugin list
ave plugin info speech-interview

# SRT/VTT/단어 JSON 자막을 파싱해 침묵·추임새 분석 미리보기 (--dry-run)
ave plugin run speech-interview import-transcript interview.srt --dry-run --json
ave plugin run speech-interview analyze transcript.json --lang auto --min-gap 0.6 --dry-run --json

# 컷 계획을 실제 프로젝트 파일에 반영 (--write)
ave plugin run speech-interview cut-pauses transcript.json --project my/film.json --track main --write
ave plugin run speech-interview captions transcript.json --max-chars 32 --project my/film.json --write
```

---

## 다음 단계

- 편집기 각 패널과 ACEScct 컬러 페이지, 리뷰 잉크 기능: [브라우저 편집기 가이드](editor.md)
- AI 에이전트 QA 폐루프, `variants`, `moments`, `PV 스타일 MV`: [핵심 워크플로](workflows.md)
- 폰트·결정론·캐시 관리 문제 해결: [FAQ](faq.md)
- 전체 CLI 옵션: [docs/cli.md](../../../cli.md)
