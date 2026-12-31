# 자주 묻는 질문 (FAQ)

## 폰트와 타이포그래피

### Q. 다른 PC에서 열었더니 줄바꿈이 달라지거나 폰트가 바뀌었습니다.

클립에 폰트를 지정하지 않았거나 로컬 OS 시스템 폰트(예: 맑은 고딕, Microsoft YaHei)에만 의존하면 환경마다 글리프 폭이 달라집니다. 어느 머신에서나 똑같이 렌더링하려면 재배포가 허용된 오픈 폰트 파일을 프로젝트에 포함하세요.

```jsonc
"fonts": [
  { "family": "Pretendard", "src": "fonts/Pretendard-Bold.woff2", "weight": 700 }
]
```

현재 프로젝트가 어떤 폰트를 어디서 불러오는지는 `ave fonts --project film.json`으로 즉시 확인할 수 있습니다. 가사 PV 클립(`lyricMotion`)이 실제로 화면에 그려 낸 폰트 패밀리는 `ave lyric fonts film.json`으로 점검합니다.

### Q. 프로젝트에 없는 오픈 폰트는 자동으로 내려받나요? 오프라인 환경에서는 어떻게 끄나요?

네. 렌더링·프리뷰·`ave lyric try`·`ave layout` 실행 시 프로젝트가 요청한 폰트가 로컬에 없고 Google Fonts 저장소의 SIL OFL / Apache-2.0 오픈 폰트에 해당하면 `.cache/fonts/<family>/`에 라이선스 파일과 함께 자동 저장합니다. 수동으로 미리 받으려면 `ave fonts install --project film.json` 또는 `ave fonts install --engine`을 실행하세요.

완전 오프라인 환경이거나 자동 다운로드를 막고 싶다면 아래 중 하나를 사용합니다.
- 명령 인자: `--no-font-download` (모든 명령에서 지원)
- 환경 변수: `AVE_FONT_DOWNLOAD=0`
- 로컬 설정(`ave.config.json`): `{ "fonts": { "download": false } }`

---

## 결정론과 GPU vs 소프트웨어 렌더링

### Q. 같은 프로젝트인데 다른 PC의 GPU에서 해시가 1~2비트 다릅니다.

같은 머신·같은 폰트·같은 Chrome 빌드에서는 100% 비트 단위로 일치합니다. 다만 WebGL2 이펙트나 Three.js 모듈 클립은 GPU 벤더(NVIDIA/AMD/Intel) 드라이버의 부동소수점 반올림 차이로 최하위 비트가 미세하게 달라질 수 있습니다.

- 현재 헤드리스 Chrome의 WebGL 백엔드 확인: `ave gpu`
- **머신 독립적 픽셀 일치**가 필요할 때: `AVE_GPU=software` (SwiftShader 소프트웨어 WebGL 사용 — 속도는 느리지만 머신과 무관하게 동일한 픽셀 출력)
- **비결정론적 코드 탐지**: HTML·모듈·가사 클립을 작성했다면 `ave check film.json`으로 서로 다른 두 브라우저(순차/셔플 프레임 순서)에서 SHA-256이 일치하는지 검증하세요.
- **교차 GPU 허용 오차 검증**: `src/core/visual-diff.ts`의 5지표 비주얼 디프(`largest_block`, `mean_block`, `mean_pixel`, `far_pixels`, `flicker`)로 시각적 회귀 여부를 정량 판정할 수 있습니다.

### Q. 브라우저 편집기에서 재생할 때와 최종 MP4가 미세하게 다르게 보입니다.

**일시정지(정지 프레임)** 상태의 화면이 최종 내보내기와 픽셀 단위로 동일합니다(상단에 `정확한 프레임` 표시). 재생 중에는 실시간 속도를 유지하기 위해 `<video>` 요소 기반 근사 프레임을 보여 줍니다. 특정 프레임을 확실히 검수하려면 일시정지하거나 `ave frame film.json --time 4.2 -o f.png`를 사용하세요.

---

## WebCodecs 직출 vs CLI `ave render`

### Q. 브라우저 편집기의 WebCodecs MP4 내보내기와 `ave render` 중 무엇을 써야 하나요?

| 항목 | 브라우저 WebCodecs 직출 | CLI `ave render` |
| --- | --- | --- |
| **필요 도구** | Chrome/Edge만 있으면 됨 (FFmpeg 불필요) | ffmpeg + libx264 + AAC 필요 |
| **지원 클립** | 비디오, 이미지, 텍스트, WebGL2 전환/이펙트, 컬러 그레이딩, 내장 JIZURA 가사 PV, 오디오 믹스 | **모든 클립**(교차 출처/독립 iframe `html` 클립 포함) |
| **강점** | 편집 직후 버튼 한 번으로 빠른 하드웨어 MP4 추출 | `-14 LUFS` 방송 규격, `--chunk-cache` 증분 렌더, `--all-variants` 배치 출력, 헤드리스 CI 자동화 |

정리하면, 빠른 시사본이나 일반 편집·가사 PV 결과물은 WebCodecs 직출이 가장 간편하고, **iframe 기반 HTML 클립이 포함되었거나 `-14 LUFS` 정규화·멀티 변형 배치·청크 캐시 반복 렌더**가 필요할 때는 `ave render`를 쓰면 됩니다.

---

## 내장 JIZURA 가사 PV 엔진과 브라우저 ESM

### Q. 가사 PV(`lyricMotion`)를 쓰려면 별도 엔진을 설치해야 하나요?

아니요. MIT 라이선스 [JIZURA](https://github.com/852wa/JIZURA)(`v0.13.0`) 순수 렌더링 엔진이 `vendor/jizura/`에 기본 내장되어 있어 별도 설치 없이 바로 동작합니다. 다른 로컬 JIZURA 버전을 쓰고 싶을 때만 환경 변수 `AVE_LYRIC_ENGINE` 또는 `ave.config.json`의 `"lyricEngine"`으로 경로를 덮어쓰면 됩니다.

### Q. 다른 웹 앱에서 JIZURA 가사 렌더러만 따로 가져다 쓸 수 있나요?

가능합니다. `npm run build:lyric-engine`을 실행하면 Node.js 의존성이 전혀 없는 단일 브라우저 ESM `dist/lyric-engine.browser.mjs`가 생성되며, 패키지 export `agentic-video-editor/lyric-engine`으로 바로 `import`해 `createLyricRenderer(...)`와 `renderer.renderFrame(ctx2d, timeSec)`을 호출할 수 있습니다.

### Q. LRC 파일 앞부분의 작사·작곡 크레딧이나 빈 타임스탬프가 가사로 찍히지 않나요?

아니요. 음악 플레이어 LRC에 포함된 JSON 크레딧 줄, `作词 : ...` / `Composer: ...` 같은 크레딧 줄, 미지원 헤더 태그, 종료 마크(`[04:07.39]-`), 빈 타임스탬프는 자동으로 걸러집니다. `ave lrc check`로 사전 점검할 수 있으며, 특정 소절의 연출만 바꾸고 싶을 때는 `ave lyric show` → `ave lyric try` → `ave lyric pin`으로 다른 소절에 영향 없이 해당 줄만 고정할 수 있습니다.

---

## 청크 캐시, 웜 데몬 및 디스크 관리

### Q. 첫 프레임 추출이나 렌더링이 유독 느린 이유는 무엇인가요?

최초 실행 시 헤드리스 Chrome을 띄워 **웜 렌더 데몬(render daemon)**을 초기화하고 비디오 프레임 인덱스를 추출하기 때문입니다. 이후 `ave frame`이나 `ave render`는 데몬이 유지하는 웜 브라우저를 재사용해 훨씬 빠르게 동작합니다. 데몬은 10분간 유휴 상태가 지나면 자동 종료되며, 직접 제어할 수도 있습니다.

```sh
ave daemon status
ave daemon stop
```

### Q. 청크 캐시(`.cache/chunks/`)와 프레임 캐시(`.cache/vframes/`) 용량은 어떻게 관리하나요?

`ave`는 시스템 임시 폴더나 사용자 프로필을 오염시키지 않고 저장소 내 `.cache/`(또는 `AVE_CACHE_DIR`)와 `.cache/tmp/`(또는 `AVE_TMP_DIR`)만 사용합니다.

- 추출 프레임 캐시 기본 한도: `5GB` (`AVE_CACHE_LIMIT` 또는 `ave cache limit 10GB`)
- 렌더링 청크 캐시 기본 한도: `2GB` (`AVE_CHUNK_CACHE_LIMIT`), LRU 방식으로 자동 정리
- 캐시 조회·정리 명령:

```sh
ave cache status
ave cache prune
ave cache clear chunks    # 특정 영역만 삭제: vframes | vindex | probe | audio | bundle | chunks | tmp | all
```

---

## 자주 겪는 편집·렌더 이슈

- **자막이 배경에 묻혀 안 보입니다**: `ave layout film.json --every 1`로 `hard to read` 경고를 찾고, 텍스트 그림자(`shadow`), 반투명 배경판(`background`), 하단 그라데이션 스크림을 추가하세요. 1080p 기준 본문 자막은 36px 이상을 권장합니다.
- **오디오가 너무 작거나 효과음이 배경음악에 묻힙니다**: 프로젝트에 `"audio": { "loudness": -14 }`를 추가하고 `ave audio film.json`의 `clips against the rest of the mix` 수치를 확인하세요(강조 효과음 약 `0 LU`, 포인트 효과음 `-3 ~ -6 LU`).
- **클립 끝에서 화면이 정지하거나 전환이 붙지 않습니다**: 소스 길이가 클립보다 짧거나 중앙 정렬 전환의 여유 핸들(양쪽 절반 길이)이 부족한 경우입니다. 전환은 서로 빈틈없이 맞닿은 두 클립 사이에만 적용할 수 있으며, `ave validate`가 정확히 몇 초가 부족한지 알려 줍니다.

---

## OS별 참고 사항 (Windows / macOS / Linux)

- **Windows 11**: 주력 개발·검증 플랫폼입니다. 전체 자동화 인수 테스트가 Windows 11에서 검증되었습니다. 시스템 드라이브 용량이 부족하다면 `npm config set cache <경로>`, `AVE_CACHE_DIR`, `AVE_TMP_DIR`를 여유 드라이브로 지정하세요.
- **macOS / Linux**: Node.js ≥ 22.18, `ffmpeg`/`ffprobe`, Chrome(또는 Chromium)을 설치하면 동일한 CLI와 브라우저 편집기를 사용할 수 있습니다. 브라우저를 자동 탐지하지 못하면 `AVE_BROWSER=/path/to/chrome`을 지정하고 `ave doctor`로 상태를 확인하세요.
- **시스템 폰트 경로**: `ave fonts`는 Windows(`%WINDIR%\Fonts` 및 사용자 폰트), macOS(`/System/Library/Fonts`, `/Library/Fonts`, `~/Library/Fonts`), Linux(`/usr/share/fonts`, `~/.fonts` 등)를 자동으로 스캔합니다.

---

관련 영문 레퍼런스: [docs/cli.md](../../../cli.md) · [docs/fonts.md](../../../fonts.md) · [docs/lyric-motion.md](../../../lyric-motion.md)
