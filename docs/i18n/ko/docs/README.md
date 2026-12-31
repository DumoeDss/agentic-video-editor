# ave 한국어 문서

**Agentic Video Editor(`ave`)**는 단일 JSON 프로젝트 파일을 중심으로 동작하는 결정론적 영상 편집 엔진입니다. 브라우저 편집기에서 수행하는 모든 조작이 즉시 `project.json`에 기록되며, CLI 역시 같은 파일로 검수 시트 생성, 레이아웃·음향·QC 분석, 최종 MP4 렌더링을 수행합니다. 프로젝트 파일과 프레임 번호가 같다면 언제든 동일한 픽셀이 렌더링됩니다.

이 문서는 실무에서 `ave`를 바로 적용할 수 있도록 핵심 흐름을 한국어로 정리한 가이드입니다. 모든 필드 명세와 세부 CLI 플래그의 공식 기준은 영문 레퍼런스 문서를 따릅니다.

| 가이드 | 다루는 내용 |
| --- | --- |
| [빠른 시작](quick-start.md) | Node ≥ 22.18 / Chrome / ffmpeg 설치, `ave doctor`, 템플릿 생성, 브라우저 편집기, WebCodecs MP4 직출, `ave render --chunk-cache`, 외부 플러그인 실행 |
| [브라우저 편집기](editor.md) | 타임라인, 오디오 믹서, 이펙트·타이틀 라이브러리, ACEScct 컬러 페이지와 스코프, JIZURA 가사 인스펙터, 리뷰 잉크 사이드카(`ave note`), `--tool-host` 임베딩 |
| [핵심 워크플로](workflows.md) | AI 에이전트 폐루프(`ave guide`, `--brief`, `ave qc --sheet`, `ave audio --spectrogram`), `variants`, `moments` + `ave beats --conform`, `ave licenses`, `speech-interview` 플러그인, `PV 스타일 MV` 제작 |
| [자주 묻는 질문 (FAQ)](faq.md) | 폰트 관리, GPU vs 소프트웨어 결정론, WebCodecs vs `ave render` 경계, 내장 JIZURA 엔진과 브라우저 ESM, 청크 캐시·데몬 관리, OS별 참고 사항 |

![ave 브라우저 편집기 전체 화면](../../zh/manual/img/editor-overview.jpg)

## 두 가지 작업 방식이 만나는 지점

- **사람이 브라우저 편집기에서 직접 편집**: `ave preview film.json --open`으로 로컬 NLE를 열어 타임라인 드래그, 텍스트 인라인 편집, 오디오 믹싱, ACEScct 그레이딩, 리뷰 잉크 메모를 수행하고 WebCodecs로 즉시 MP4를 내보냅니다.
- **AI 에이전트가 CLI로 자동 편집·검수**: `ave guide`로 작업 루프와 28개 레시피를 읽은 에이전트가 `project.json`을 작성·수정하고, `validate`·`frame --sheet auto`·`layout`·`qc`·`audio`로 결과를 검증합니다. 두 도구가 같은 `project.json`을 실시간 감시하므로 사람과 에이전트가 번갈아 작업해도 흐름이 끊기지 않습니다.

## 주요 용어

한국어 문서에서는 편집기 UI 및 영문 레퍼런스와 대응되도록 아래 용어를 일관되게 사용합니다.

- **프로젝트(`project.json`)**, **트랙(비주얼 트랙 / 오디오 트랙)**, **클립**, **그룹(씬 / `sequence`)**, **플레이헤드**
- **전환(Transition)**, **이펙트(Effect)**, **조정 레이어(Adjustment Layer)**, **키프레임**, **이징(Easing)**, **마스크**
- **컬러 그레이딩**, **프라이머리 휠**, **퀄리파이어**, **파워 윈도우**, **스코프**
- **라우드니스(LUFS)**, **트루 피크(dBTP)**, **더킹(Ducking)**, **사이드카 노트(`.notes.json`)**

UI 다국어 구조와 전체 용어 대조표는 [docs/i18n.md](../../../i18n.md)를 참고하세요.

## 영문 공식 레퍼런스 문서

필드 전체 스펙과 명령별 세부 옵션은 아래 영문 기준 문서를 확인하세요.

| 영문 레퍼런스 | 설명 |
| --- | --- |
| [schema.md](../../../schema.md) | `project.json`의 트랙, 클립, 키프레임, 스타일, `variants`, `moments` 전체 스키마 |
| [cli.md](../../../cli.md) | 29개 CLI 명령의 모든 인자, 동작 규칙, `--json` 응답 형식 및 환경 변수 |
| [agent-guide.md](../../../agent-guide.md) | AI 에이전트 작업 루프, 빌딩 블록 선택 가이드, 28개 레시피 진입점 |
| [templates.md](../../../templates.md) | `promo`, `interview`, `vertical`, `data`, `lyric-mv`, `still-mv` 템플릿 구조 |
| [titles.md](../../../titles.md) | 20개 내장 타이틀 컴포넌트와 11종 텍스트 애니메이션·16개 프리셋 |
| [fx-library.md](../../../fx-library.md) · [shaders.md](../../../shaders.md) | 47종 전환, 49종 이펙트(72개 WebGL2 셰이더) 목록과 커스텀 `.glsl` 가이드 |
| [color.md](../../../color.md) | ACEScct 파이프라인, 휠·커브·`.cube` LUT·퀄리파이어·윈도우·스코프 CLI |
| [html-clips.md](../../../html-clips.md) · [hyperframes.md](../../../hyperframes.md) | HTML/CSS/SVG 클립, 결정론 규칙, HyperFrames 컴포넌트 가져오기 |
| [modules.md](../../../modules.md) | 2D Canvas 및 Three.js WebGL 커스텀 ES 모듈 클립 작성법 |
| [lyric-motion.md](../../../lyric-motion.md) | 내장 JIZURA 가사 PV 엔진, 27개 스타일, 1,715개 파츠 고정(`lines`), 브라우저 ESM |
| [fonts.md](../../../fonts.md) | 시스템 폰트 탐색, 오픈 폰트 자동 내려받기, 오프라인 정책 |
| [extending.md](../../../extending.md) | 단일 파일 전환/이펙트/클립 확장 및 외부 런타임 플러그인(`ave plugin`) 규격 |

← [한국어 README로 돌아가기](../README.md)
