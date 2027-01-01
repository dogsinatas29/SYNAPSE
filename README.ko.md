# <img src="./resources/synapse-icon.png" width="40" height="40" /> SYNAPSE

> **LLM 시스템을 위한 시각적 아키텍처 엔진**

**코드를 읽지 마세요. 아키텍처를 보세요.**

소프트웨어가 어려운 이유는 코드 때문이 아닙니다.

소프트웨어가 어려운 이유는 보이지 않는 관계성(relationships) 때문입니다.

SYNAPSE는 소스 코드를 탐색 가능한 아키텍처 맵으로 변환하여,
엔지니어가 대규모 소프트웨어 시스템 전반의 의존성, 실행 흐름,
병목 현상, 그리고 시스템 전체의 상호작용을 시각화할 수 있게 해줍니다.

[![Version](https://img.shields.io/badge/version-v0.3.34.78-brightgreen.png)](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.78)
[![Latest Release](https://img.shields.io/badge/latest-v0.3.34.78-orange.png)](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.78)
![Status](https://img.shields.io/badge/status-Experimental-blue.png)

[🇺🇸 English Version](./README.md)


---

SYNAPSE가 어떻게 시스템을 이해하도록 도와주는가?

수백 개의 파일과 수천 개의 의존성 속에서,
실제로 중요한 단 몇 개의 핵심 노드들만을 직관적으로 보여줍니다.

## 시냅스가 시스템의 구조를 어떻게 이해하는가?

| 1. 전체 의존성 맵 | 2. 외부 의존성 제거 |
| :---: | :---: |
| ![전체 의존성 맵](assets/1.png) | ![외부 의존성 제거](assets/2.png) |
| *"실제 프로젝트는 이렇게 생겼습니다."* | *"노이즈를 제거합니다"* |
| **3. 핵심 노드 집중** | **4. 트래픽 히트맵** |
| ![핵심 노드 집중](assets/3.png) | ![트래픽 히트맵](assets/4.png) |
| *"어디를 봐야 하는지 알려줍니다"* | *"어디가 가장 중요한지 보여줍니다"* |

---

# 왜 시냅스인가? (Why SYNAPSE?)

현대의 소프트웨어는 더 이상 단일 개발자에 의해 작성되지 않습니다.

문제는 코드를 작성하는 것이 아닙니다.

문제는 수천 개의 파일, 수많은 개발자, 그리고 분산된 시스템이 전체로서 어떻게 상호작용하는지 '이해'하는 것입니다.

SYNAPSE는 소스 코드를 시각적인 아키텍처 맵으로 변환합니다.

> **별도의 외부 분석 플랫폼이 필요 없습니다:** SYNAPSE는 구조 탐색, 시각화, 영향 범위 추적, 증거 기반 보고서 생성 전 과정을 **VS Code 및 호환 Fork 내부에서 로컬 워크스페이스 그대로 완결**합니다.

| 핵심 가치 | 제공하는 역할 | 상세 안내 (보고서·분석 섹션) |
| :--- | :--- | :--- |
| **1. Discover** | 대형 모노레포의 전체 구조를 빠르게 파악합니다 | [분석 및 보고서 생성 동작 방식](#report-pipeline) · [보고서 샘플 (Linux / Godot)](#report-samples) |
| **2. Visualize** | 복잡한 의존성과 구조적 관계를 시각적으로 탐색합니다 | [의미론적 분석 & 레이어 가시성](#semantic-visualization) · [클러스터 가시성](#cluster-visibility) · [Evidence Viewer 및 샘플](#report-samples) |
| **3. Trace Impact** | 특정 영역을 변경했을 때 연결된 영향 범위를 조사합니다 | [증거 기반 보고서 생성](#evidence-backed-reports) · [Virtual Debug · Architect 보고서](#report-responsibilities) |
| **4. Guide Investigation** | 어디서부터 읽고, 어디를 분리해 조사해야 하는지 가이드라인을 제공합니다 | [Onboarding 탐색 후보 안내](#report-responsibilities) · [분석 제외 범위 설정 (`scopeExclusions`)](#scope-exclusions) |

아키텍트와 시니어 엔지니어는 다음을 수행할 수 있습니다:

* 아키텍처 병목 현상 식별
* 의존성 체인 추적
* 프로젝트 전체의 논리 구조 시각화
* 하비스트(Harvest)를 통한 원격 팀 산출물 수집
* 수동으로 파일을 탐색할 필요 없이 거대한 코드베이스 리뷰

SYNAPSE는 **가시성(Visibility)**에 최우선적으로 집중합니다.

동기화(Synchronization)가 아닙니다.
이슈 트래킹(Issue tracking)이 아닙니다.
소스 제어(Source control)가 아닙니다.

오로지 **가시성(Visibility)**입니다.

---

# 누구를 위한 것인가? (Who Is It For?)

### 아키텍처 리뷰 (Architecture Review)
* 테크 리드 (Tech Leads)
* 스태프 엔지니어 (Staff Engineers)
* CTO

거대한 프로젝트의 구조를 파악하고 의존성을 추적해야 하는 사람들.

### 분산 개발 팀 (Distributed Development Teams)
* 원격 근무 팀
* VM 기반 개발 환경
* 다중 OS 환경

여러 사람이 만든 결과물을 한 공간에서 시각화해야 하는 팀.

### 레거시 프로젝트 (Legacy & Brownfield Projects)
* 오래된 코드베이스
* 문서 없는 프로젝트
* 구조 파악이 어려운 시스템

코드를 읽기 전에 구조를 먼저 보고 싶은 사람들.

## 📸 데모

![Interaction Demo](assets/synapse_feature_demo.webp)
*확대/축소, 레이어 가시성 제어 및 트래픽 히트맵 데모.*

![Zoom Detail Demo](assets/synapse_zoom_detail.webp)
*아이콘, 배지, 툴팁을 보여주는 딥 줌 세부 화면.*

![Topology View](assets/v0.3.21/synapse_topology_v0.3.21.png)

## 🎨 시각적 어휘

SYNAPSE는 풍부한 시각적 어휘를 사용하여 아키텍처의 성격과 건강 상태를 전달합니다.

### 1. 📄 엔티티 타입 (정체성 아이콘)
노드의 물리적 성격이나 아키텍처적 역할을 정의합니다.

> *참고: 캔버스 노드의 테두리 색상과 발광(Glow)은 엔티티 타입별 색상이 아니라 **`SYNAPSE_THEME.getFullNodeStyle`의 노드 상태 및 역할 오버레이**가 동적으로 결정합니다.*

| 아이콘 | 타입 | 의미 | 시각적 스타일 |
| :--- | :--- | :--- | :--- |
| 📄 | Active Source | 물리적 소스 파일 (Logic, Config 등). | 단색 테두리(`#a89984`), 기본 배경(`#3c3836`) |
| ⚡ | Atomic Logic | 핵심/진입점/Atomic 서명 파일 (`atomic`, `core`, `entry`, `hasAtomicSignature`). *(`Awaiting Approval` 상태에도 공용)* | `DTR >= 0.7` 시 보라색 빛(`#8a2be2`) |
| 📁 | Folder | 디렉토리 구조 클러스터. | 폴더 클러스터 컨테이너 (`📁` 접힘 / `📂` 펼침) |
| ☁️ / 🌐 / 🗄️ | External | 외부 의존성 (`api` → `☁️`, `db`/`sql` → `🗄️`, 일반 라이브러리 `os`/`fs` 등 → `🌐`). | 녹색 점선 테두리 (`#8ec07c`, `dash [5, 5]`) |
| 📚 | Doc Shelf | 마일스톤, 릴리즈 노트, 아키텍처 문서 (`.md`, `.txt`). | 캔버스에서 기본 숨김 처리 (`doc_shelf` 클러스터) |
| 🧪 | Test Case | 단위 테스트 및 검증 스크립트 (`.test.`, `_test`). | 기본 박스 (테두리는 노드 상태/역할 따름) |
| 🧩 | Component | 모듈화된 UI 또는 논리적 컴포넌트 단위 (`logic` 타입). | 기본 박스 (테두리는 노드 상태/역할 따름) |
| ⚙️ | Processor | 엔진, 프로세서 또는 렌더러 (`engine`, `processor`, `renderer`). | 기본 박스 (테두리는 노드 상태/역할 따름) |
| 🤝 | Service | 공유 서비스 또는 프로바이더 (`service`, `provider`). | 기본 박스 (테두리는 노드 상태/역할 따름) |
| ⛩️ | Gate | 라우터, 컨트롤러, 검증기 또는 게이트 (`router`, `controller`, `gate`). | 마름모(Diamond) 도형 |
| 📋 | Data Record | 설정, DB 스키마, 모델, 테이블 (`CONFIG`/`DATA`, `schema`, `model`, `table`). | 두꺼운 테두리(`4px`, `#83a598`), `CONFIG`/`DATA` 청록색 배경(`#076678`) |
| 👻 | Ghost Source | 물리적 파일이 누락된 내부 소스 참조. | 회색 점선 테두리 (`#928374`, `dash [4, 4]`), 투명도 `0.6` |

### 2. 🎨 노드 상태 & 빛 효과 (Glow)
노드의 현재 추론 상태와 시각적 중요도를 정의합니다.

| 상태 | 시각적 힌트 | 색상 | 의미 |
| :--- | :--- | :--- | :--- |
| **Active** | ✅ / 실선 테두리 | `#83a598` | 코드베이스에서 검증되고 현재 활성화됨 (`status === 'active'`). |
| **High DTR** | 보라색 빛 | `#8a2be2` | 높은 결정론적 추론 밀도 (`dtr >= 0.7`). |
| **Proposed / Pending** | ❓ / 점멸 점선 테두리 | `#fabd2f` | 제안된 아키텍처 노드 (`proposed` / `pending`). |
| **Ghost** | 점선 테두리 | `#928374` | 미구현 또는 물리적 파일이 없는 참조 노드 (투명도 `0.6`). |
| **Deleted** | ❌ / 흐림 처리 | `#282828` | 폐기/삭제 처리된 노드 (투명도 `0.3`). |
| **Warning** | ⚠️ / 붉은 테두리·빛 | `#fb4934` | 오류 또는 구조적 경고가 감지됨 (`warning` / `isError`). |
| **Necrosis** | 💀 | `#1d2021` / `#fb4934` | 치명적 논리/구문 오류; 어두운 배경 + `#fb4934` 테두리. |
| **Tombstone** | 🪦 | `#1d2021` | 복구 불가능한 실패 상태 (`error_tombstone`). |

### 3. ➡️ 논리 & 흐름 마커
플로우/상세/엣지 뷰에서 `SYNAPSE_THEME`이 사용하는 마커 및 도형입니다.

| 아이콘 | 타입 | 의미 |
| :--- | :--- | :--- |
| ↻ / 🔁 | Loop | 반복 로직 (테마 `loop` 토큰 `↻`, `loop`/`iter` 육각형 도형, `loop` 엣지 `🔁`). |
| ◈ | Decision | 분기·검증 로직 (`validator`, `checker`, `router`, `gate`, `is_*` 마름모 도형). |
| 🖨️ | Output | 터미널 로깅 또는 출력 (`print:` / `console.log` 노드 아이콘 + 평행사변형 도형). |
| 📡 | Signal | 함수 호출 / RPC 신호 (`call` 엣지 아이콘 및 검증 진행 표시). |
| 📊 | Payload | 데이터 흐름 엣지 아이콘 (`data_flow`). |
| 🕒 | Async / Reserved | 테마 `async` 토큰 및 예약 클러스터 (`sys_cluster_reserved`) 표식. |

### 4. ⚠️ 위험 & 정화 마커
아키텍처 결함 및 깨진 의존성에 실제로 렌더링되는 시각 표식입니다.

| 아이콘 | 타입 | 의미 | 시각적 스타일 |
| :--- | :--- | :--- | :--- |
| 💀 | Necrosis | 노드 진단/아키텍처 실패 (`necroticNodeIds` / `error_necrosis`). | `#1d2021` 배경, `#fb4934` 테두리, 방사형 그라데이션 + 줌 > `0.8` 시 `💀` |
| 🪦 | Tombstone | 복구 불가 영구 실패 상태 (`error_tombstone`). | 어두운 `#1d2021` 배경 + `🪦` 마커 |
| 💥 | Fracture | 깨진 의존성 또는 경계 침범 (`broken_fracture`). | 붉은 점선 엣지(`#fb4934`, `3px`) + `💥` 엣지 아이콘 |
| ⚠️ | Warning / Fault | 노드 오류 상태 (`warning` / `isError`). | 붉은색 `#fb4934` 테두리 & 빛 |

### 5. ✅ 상호작용 & 승인 배지
노드와 엣지 위의 승인, AI 검증, 잠금 상태를 나타내는 배지입니다.

| 배지 | 상태 | 의미 |
| :--- | :--- | :--- |
| ✅ | Confirmed | 확정된 엣지 배지 (`confirmed`) 및 연결 확정 메뉴. |
| 🤖 | AI Validated | AI 검증 완료 엣지 배지 (`validation.isAi`) 및 추론 패널 표식. |
| ❓ | Pending | 제안/대기 노드 배지(우측 하단) 및 승인 대기 엣지 배지 (`pending_confirm`). |
| ❌ | Error / Delete | 유효하지 않은 엣지 위험 배지 (`!validation.valid`) 및 편집 모드 삭제 배지. |
| 🔒 | Locked | 노드 잠금 배지 (`node.data.isLocked`, 우측 상단) 및 편집 잠금 상태. |

### 🔗 엣지(연결선) 규칙
SYNAPSE는 `SYNAPSE_THEME.EDGES` / `getEdgeStyle`을 통해 논리적 연결과 데이터 흐름을 구분합니다.

| 엣지 타입 | 색상 | 스타일 & 두께 | 아이콘 | 의미 |
| :--- | :--- | :--- | :--- | :--- |
| **Dependency** | `#ebdbb2` | 실선 `2px` | 🔗 | 표준 모듈 의존성 또는 임포트. |
| **Reference / Include** | `#928374` | 점선 `1.5px` (`[4, 4]`) | 🔗 / 📝 | 약한 포함 (`include`) 또는 참조 (`reference`). |
| **Data Flow** | `#83a598` | 실선 `3px` | 📊 | 데이터 전송 또는 페이로드 이동 (`data_flow`). |
| **Event / Call** | `#fe8019` | 실선 `2px` | ⚡ / 📡 | 이벤트 트리거 (`event`, `⚡`) 또는 함수 호출 (`call`, `📡`). |
| **Conditional** | `#d3869b` | 실선 `1px` | ❓ | 조건 분기 (`conditional`). |
| **API Call** | `#8ec07c` | 점선 `2px` (`[4, 4]`) | 🌐 | 외부 API 또는 서비스 간 호출 (`api_call`). |
| **DB Query** | `#d3869b` | 실선 `3px` | 🛢️ | 데이터베이스 쿼리 또는 뮤테이션 (`db_query`). |
| **Loop / Back** | `#fe8019` | 점선(dotted) `2px` (`[2, 4]`) | 🔁 | 루프백 (`loop` / `loop_back`) 또는 역방향 흐름. |
| **Broken Fracture** | `#fb4934` | 점선(dotted) `3px` (`[2, 2]`) | 💥 | 손상/파단된 의존성 엣지 (`broken_fracture`). |
| **Highlighted** | `#fabd2f` | 실선 `5px` | ➤ | 호버 또는 선택된 활성 경로 (`highlighted`). |

## 🚀 빠른 시작

단 몇 초 만에 시각적 아키텍처 여정을 시작해 보세요.

### 1. 확장 프로그램 설치
[Releases](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.78)에서 최신 `.vsix` 파일을 다운로드하고 다음 명령을 실행하세요:
```bash
code --install-extension synapse-visual-architecture-v0.3.34.78.vsix
```

### 2. 캔버스 실행
에디터 제목 표시줄이나 사이드바에서 **🧠 캔버스 아이콘**을 클릭하거나, 명령 팔레트(`Ctrl+Shift+P` / macOS `Cmd+Shift+P`)를 열어 **`SYNAPSE: Open Canvas`**를 실행합니다.

### 3. 즉각적인 분석
단축키 **`Ctrl+Alt+P`**(macOS: **`Cmd+Alt+P`**)를 누르거나 명령 팔레트(`Ctrl+Shift+P` / `Cmd+Shift+P`)에서 **`SYNAPSE: Bootstrap from MD…`**를 실행한 뒤 **`⚡ Lite Bootstrap`**을 선택하여 프로젝트 아키텍처를 자동으로 스캔하고 시각화합니다.

### 4. 보고서 생성
캔버스 상단의 **`🔍 Verify`** 메뉴를 열어 아래 순서로 보고서를 생성합니다:
1. **`📡 Simulation Debug`** *(권장 첫 단계)* — `project_state.json`에서 정규 분석과 독립 `ValidationEngine` Worker 검증을 수행하고, 최신 시뮬레이션 증거와 함께 `SIMULATION_DEBUG.md`·`EVIDENCE_VIEWER.html`을 생성합니다.
2. **`📐 Architecture Report`** — 핵심 모듈, 경계 및 구조적 의존성을 담은 `ARCHITECT_REPORT.md`와 `BoundaryAnalysisReport.md`를 생성합니다.
3. **`🌱 Onboarding Report`** — 아키텍처 탐색 후보와 주요 구조 영역을 안내하는 `ONBOARDING_REPORT.md`를 생성합니다.

- **분석 범위 지정:** 캔버스에서 아무것도 선택하지 않으면 **전체 프로젝트**를 분석합니다. 특정 클러스터나 노드를 클릭하면 해당 범위로 한정되며, 캔버스 빈 공간을 클릭하면 다시 전체 프로젝트 범위로 돌아갑니다.
- **저장 위치:** 생성된 보고서는 워크스페이스의 `synapse_report/` 폴더에 저장되며 VS Code에서 자동으로 열립니다.

---

## ✨ 주요 기능

- **🧠 실시간 그래프 시각화**: 프로젝트의 라이브 네트워크 매핑.
- **🚫 2단계 제외 제어 (Blacklist / Scope Exclusion)**: 캔버스·스캔 제외(`blacklist`, O(1) 경로 매칭)와 보고서 후보 전용 제외(`scopeExclusions`, 캔버스 및 `project_state.json` 보존)를 용도에 맞게 분리 제공.
- **🖱️ 탐색기 컨텍스트 통합**: 파일/폴더를 우클릭하여 `SYNAPSE: Toggle Blacklist`(캔버스 뷰 즉시 갱신) 또는 `SYNAPSE: Toggle Analysis Scope Exclusion`(캔버스 변경 없이 다음 보고서 생성 시 반영)을 실행.
  ![Explorer Menu](assets/v0.3.23/synapse_explorer_menu.png)
- **🔍 N-hop 포커스 뷰**: 중요한 핵심 노드 자동 식별 및 집중 조명.
- **📝 증거 기반 아키텍처 보고서 생성**: 불변 `project_state.json` 스냅샷에서 `Simulation Debug`, `Architecture Report`(`BoundaryAnalysisReport` 포함), `Onboarding Report` 및 대화형 `Evidence Viewer` HTML을 전체 프로젝트 또는 선택 클러스터/노드 범위로 직접 생성.
- **🛡️ Fail-Closed 검증 & 독립 Worker 실행**: 선택 상태와 보고서 계보(`Run ID`, SSoT/스냅샷 SHA-256)를 Fail-Closed로 보호하고, 무거운 검증 연산을 독립 `ValidationEngine` Worker 스레드로 오프로드.
- **🧩 다중 언어 스캔 엔진**: TypeScript/JS, Python, Rust, C/C++, Java, Kotlin, Go를 기존 엣지 상한 절단 없이 통합 스캔.
- **의미론적 줌 (Semantic Zoom, LOD)**: 레이아웃 계산을 가시성 상태와 분리해 최대 ~10만 노드 규모 그래프 탐색 지원.

---

<a id="semantic-visualization"></a>
## 🔍 의미론적 분석 & 레이어 가시성

SYNAPSE는 방대한 그래프를 분석하기 위해 레이어 가시성을 제어하고 중요한 논리 경로를 격리하는 강력한 의미론적 필터를 제공합니다.

| 1. 기본 뷰 (Default View) | 2. 리프 노드 숨기기 (노이즈 감소) |
| :---: | :---: |
| ![Default View](assets/v0.3.22/synapse_default_view.png) | ![Hide Leaf](assets/v0.3.22/synapse_hide_lead.png) |
| **3. 상위 노드 포커스 (N-hop)** | **4. 트래픽 히트맵 (베타)** |
| ![Focus Top](assets/v0.3.22/synapse_focus_top.png) | ![Traffic Heatmap](assets/v0.3.22/synapse_traffic_heatmap.png) |


### 예시

**전체 그래프:**
```text
A ─ B ─ C ─ D ─ E  
│   │  
F   G ─ H ─ I  
```

---

**포커스 뷰 (N = 1, 기준점 = C):**
```text
B ─ C ─ D  
    │  
    G  
```

---

**포커스 뷰 (N = 2, 기준점 = C):**
```text
A ─ B ─ C ─ D ─ E  
│       │  
F       G ─ H  
```

### 왜 중요한가요?
- **즉각적인 범위 축소**: 거대한 그래프에서 디버깅 범위를 순식간에 좁힙니다.
- **경로 추적**: 특정 실행 흐름을 빠르게 추적합니다.
- **지역적 이상 감지**: 특정 영역 내의 구조적 결함을 찾아냅니다.

<!-- [Hidden: Flow View temporarily disabled in current UI]
### 🔀 자동 생성 순서도 (Flow View)
SYNAPSE는 아키텍처 구조를 기반으로 논리적 흐름을 보여주는 순서도(Flowchart)를 자동 생성합니다.

**순서도 생성 조건:**
- 그래프에 `Flow`, `Calls`, `Depends` 등과 같이 유효한 논리 또는 데이터 흐름 엣지(Edge)가 최소 한 개 이상 존재해야 합니다.
- 흩어져 있는 단독 노드들이 아닌 서로 연결된 논리적 맥락을 가진 노드들이 존재해야 합니다.
- UI 상단의 `View -> Flow View` 메뉴를 클릭하여 확인할 수 있습니다.

![Flow View Screenshot](assets/network/flowview.png)
순서도 이미지

![Flow View Screenshot 2](assets/network/flow2.png)
순서도에서도 특정 노드의 정보 확인이 가능하다

![Network Attached Flow View](assets/network/network_attached_flowview.png)
네트워크에 접속한 클라이언트의 로직 역시 순서도에 포함된다.
-->

---

<a id="cluster-visibility"></a>
## 📂 클러스터 가시성 (Cluster Visibility)

SYNAPSE는 방대한 아키텍처를 효과적으로 관리하기 위해 **클러스터 가시성 패널**을 제공합니다. 파일 탐색기와 유사한 계층 구조를 통해 복잡한 폴더(클러스터) 구조를 한눈에 파악하고 제어할 수 있습니다.

![Cluster Visibility](assets/cluster_visibility2.png)

### 퀵 액션 (Quick Actions)
- **모든 클러스터 -**: 전체 클러스터 트리를 접어 최소한의 정보만 표시합니다.
- **루트만 보기**: 최상위 루트 클러스터들만 표시하도록 가시성을 제어합니다.
- **모든 클러스터 +**: 전체 클러스터 트리를 펼쳐 모든 하위 구조를 표시합니다.

### 1. 직관적인 계층 관리 & 누적 카운트
가시성 패널은 프로젝트의 실제 폴더 구조를 그대로 반영합니다. 폴더 이름 옆의 숫자는 해당 폴더 및 모든 하위 폴더에 포함된 **전체 노드(파일)의 누적 합산 개수**를 나타냅니다. 최상위 폴더만 보더라도 그 아래에 얼마나 많은 컴포넌트가 있는지 즉각적으로 알 수 있습니다.

![Cluster Fold](assets/cluster_fold.png)

### 2. 가시성 연쇄 제어 (Cascade Toggle)
체크박스를 클릭하여 특정 폴더의 가시성을 끄거나 켤 수 있습니다. 부모 폴더의 가시성을 변경하면 **그 아래에 속한 모든 자식 폴더들의 상태가 연쇄적으로 동기화(Cascade)** 되므로, 수백 개의 노드가 담긴 대형 모듈도 클릭 한 번으로 숨기거나 펼칠 수 있습니다.

### 3. 카메라 추적 (REVEAL)
폴더 옆의 `→` (REVEAL) 버튼을 누르면 캔버스 카메라가 해당 폴더 내의 노드들이 모여있는 위치로 즉시 부드럽게 이동합니다. 사용자가 수동으로 노드를 이리저리 드래그해 옮겼더라도 **실시간 물리 좌표를 정확히 추적**하여 화면 중앙에 맞춰줍니다.

### 4. 네트워크 클라이언트 식별
네트워크에 연결된 클라이언트가 생성한 클러스터들은 가시성 패널에서 명확히 구분되어 표시됩니다. 시스템이 자동으로 클러스터 이름 앞에 클라이언트의 계정명(`[계정명]`)을 덧붙여 주어, 원격 네임스페이스들이 완벽하게 격리되고 손쉽게 식별 가능해집니다.

![Network Attached Cluster](assets/network_attached_cluster.png)

---

## 🌾 Harvest

Harvest는 협업 참여자의 작업 결과를 아키텍트(서버)가 안전하게 수집하는 스냅샷 기반 수집 시스템입니다.

[![SYNAPSE Harvest Demo](https://img.youtube.com/vi/ctQZHE7ZZ3A/0.jpg)](https://youtu.be/ctQZHE7ZZ3A)

Harvest는 일반적인 양방향 동기화(Synchronization)를 목표로 하지 않습니다. 기존의 Client ↔ Server ↔ Client 구조는 소유권 충돌과 상태 불일치(State Conflict)를 유발할 수 있으며, 이는 예측 불가능한 동작(Undefined Behavior)의 원인이 됩니다.

이를 방지하기 위해 Harvest는 **아키텍트 중심의 단방향 수집 모델**을 채택합니다.

```text
Client → Snapshot → Server → Archive
```

![Network Attached File](assets/network/network_attached_file.png)
네트워크에 접속한 클라이언트의 파일이 시냅스 화면에 직접 표시되어 로직 검증 가능.

![Harvest](assets/network/harvest.png)
네트워크에 접속한 클라이언트의 파일들 중 검증된 파일들만 수확하듯 서버에 저장할 수 있다.

Harvest의 목적은 코드의 통합이 아니라, **안전한 수집 및 보존**입니다.

### How It Works

#### Visibility-Based Harvest

Harvest는 프로젝트 전체를 무차별적으로 수집하지 않습니다.

아키텍트가 캔버스에서 가시성(Visibility)이 활성화된 클라이언트 레이어만 선택적으로 수집하며, 복사 대상 파일 역시 UI를 통해 직접 선택할 수 있습니다.

이를 통해 불필요한 데이터 유입과 저장소 오염을 최소화합니다.

#### Client Isolation

수집된 파일은 하나의 공유 폴더에 통합되지 않습니다.

각 클라이언트는 독립된 User Root를 가지며, 수집 결과는 사용자별 Harvest 공간에 보관됩니다.

```text
.synapse/
└─ clients/
   ├─ userA/
   │  └─ harvest/
   └─ userB/
      └─ harvest/
```

이 구조는 다음을 보장합니다.

* 소유권 추적 가능
* 안전한 비교(Diff)
* 개별 삭제 가능
* 덮어쓰기 충돌 방지

#### Harvest Lock

Harvest가 진행되는 동안 대상 클라이언트에는 잠금(LOCK) 상태가 적용됩니다.

클라이언트 화면에는 Harvest 진행 중임을 알리는 경고 레이어가 표시되며, 수집 중 발생할 수 있는 상태 변경을 최소화합니다.

Harvest Lock은 데이터 무결성을 보조하기 위한 안전장치이며, 수집 과정의 결정론적 상태를 유지하는 것을 목표로 합니다.

### Directory Layout

```text
.synapse/
└─ clients/
   ├─ {username}/
   │  ├─ harvest/
   │  ├─ metadata.json
   │  ├─ snapshots/
   │  └─ cache/
   └─ ...
```

#### harvest/

실제 수집된 소스코드가 원본 구조를 유지한 채 저장됩니다.

#### metadata.json

세션 정보, 클라이언트 식별자, 협업 메타데이터를 저장합니다.

#### snapshots/

향후 버전에서 사용할 이력 및 백업 레이어입니다.

#### cache/

원격 파일 열람 및 임시 데이터 처리를 위한 버퍼 공간입니다.

### Safety Guarantees

#### File Collision Protection

동일한 파일명을 가진 경우에도 사용자별 저장 공간이 분리되어 있으므로 충돌이나 덮어쓰기가 발생하지 않습니다.

#### Path Traversal Protection

상위 디렉토리 접근(../)과 같은 경로 이탈 시도는 서버 측에서 차단됩니다.

#### Type-Safe Result Processing

Harvest 결과 데이터는 명시적인 타입 구조를 통해 처리되며, 런타임 키 불일치로 인한 데이터 손실을 방지합니다.

### Harvest Is Not Sync

Harvest는 데이터를 수집하고 보존하는 기능입니다.

Harvest는 자동 병합, 자동 덮어쓰기, 충돌 해결을 수행하지 않습니다.

코드 통합(Integration)은 아키텍트의 검토와 판단을 거쳐 수동으로 이루어지며, 자동 동기화 기능은 Harvest의 책임 범위에 포함되지 않습니다.

---

## 🔍 Verify (아키텍처 논리 리포트)

Verify는 아키텍처 그래프의 상태를 실시간으로 진단하는 Architect 전용 시스템입니다. **현재 서버에 접속 중인 모든 원격 클라이언트**의 아키텍처 레이어를 포함하여 분석합니다.

> ⚠️ **분석 범위**: Verify는 Architect의 로컬 프로젝트 그래프뿐만 아니라, 현재 연결된 협업 클라이언트들이 서버로 전송한 아키텍처 그래프도 분석 대상에 포함됩니다. 캔버스에서 레이어가 활성화(가시성 ON)된 클라이언트는 모두 진단 범위에 속합니다.

### Verify 메뉴 항목

<a id="evidence-backed-reports"></a>
#### 증거 기반 보고서 생성 (Evidence-Backed Report Generation)

SYNAPSE 보고서는 근거 없는 아키텍처적 가정이 아니라, 구조적 관찰과 추적 가능한 증거(Evidence)를 바탕으로 생성됩니다.

보고서 파이프라인은 다음과 같은 명시적인 증거 계약을 따릅니다:

**질문(Question) → 필수 용어(Required Vocabulary) → 허용된 증거(Allowed Evidence) → 지원 패턴(Supporting Pattern) → 지원 메트릭(Supporting Metric) → 주장(Claim)**

각 단계는 정의된 책임을 갖습니다:

- **Question:** 조사 중인 아키텍처적 질문을 정의합니다.
- **Required Vocabulary:** 관찰을 표현하는 데 필요한 개념을 정의합니다.
- **Allowed Evidence:** 결과를 뒷받침할 수 있는 증거를 제한합니다.
- **Supporting Pattern:** 평가되는 구조적 패턴을 정의합니다.
- **Supporting Metric:** 패턴 결과에 대해 측정 가능한 근거를 제공합니다.
- **Claim:** 가용한 증거에 의해 뒷받침되는 결론만을 제시합니다.

발견된 구조가 자동으로 아키텍처적 결함을 의미하지는 않습니다. 높은 연결성(Connectivity), 중심성(Centrality), 또는 의존성 집중만으로 해당 컴포넌트가 잘못 설계되었다고 단정할 수 없습니다.

SYNAPSE는 관찰된 구조와 해석을 명확히 구분합니다. 증거가 불충분할 경우, 보고서는 의도를 추론하거나 시정 조치를 권고하는 대신 그 한계를 있는 그대로 보존해야 합니다.

<a id="report-responsibilities"></a>
#### 보고서의 책임 (Report Responsibilities)

- **Virtual Debug:** 구조적 관찰, 검증 결과 및 이를 뒷받침하는 증거를 추적합니다.
- **Architect:** 숙련된 엔지니어가 시스템 구조, 핵심 노드, 경계 및 의존성 관계를 이해할 수 있도록 돕습니다.
- **Onboarding:** 새로운 기여자가 가용한 증거의 범위 내에서 아키텍처 탐색 후보(관측된 수신 의존성이 없는 정적 의존성 루트, Static Dependency Roots)와 주요 구조 영역을 탐색할 수 있도록 안내합니다. 이는 실제 런타임 실행 진입점이나 최적의 코드 읽기 순서를 보장하지 않습니다.

보고서는 분석 파이프라인에서 검증된 결과만을 제시합니다. 독자가 보고된 결론을 뒷받침하는 관찰 및 메트릭으로 다시 추적할 수 있도록 상세 증거는 항상 검사 가능한 상태로 유지되어야 합니다.

<a id="report-pipeline"></a>
#### 분석 및 보고서 생성 동작 방식 (`v0.3.34.78`)

1. **불변 SSoT 직접 입력 (Canonical Analysis Input):** 캔버스/WebView의 실시간 뷰 상태를 거치지 않고, 디스크의 불변 `project_state.json`을 깊은 복사·정규화한 정규 스냅샷(`CanonicalAnalysisInputBuilder`)으로 분석합니다. 이를 통해 뷰 필터링 과정의 엣지·필드 누락을 차단하며, 캔버스 좌표(`LayoutStorage`)와 수동 편집(`UserGraphStorage`)은 SSoT와 분리 관리합니다.
2. **전체 엣지 커버리지 및 상호배타적 수지 정산:** 스캔 단계에서 기존 엣지 상한 절단 없이 원시 의존성 엣지를 수집하고, 분석 시 모든 엣지를 상호배타적 집합(정규·필터·중복·무효)으로 정산해 설명되지 않는 누락을 방지합니다.
3. **통합 모수 및 결정론적 순위 산정:** 경계 분석(Boundary)과 핵심 모듈 탐지(`A1 SystemCore`)가 동일한 경계 모수를 공유하며, 결정론적 다중 정렬 기준과 고립도 분류를 적용합니다. `scopeExclusions`는 후보 선정 단계에만 적용되어 원본 그래프를 훼손하지 않습니다.
4. **Fail-Closed 검증·계보 기록 및 독립 Worker 실행:** 선택 상태와 이전 실행 증거의 오용을 Fail-Closed(`SimulationIntegrityContract`)로 차단하며, 생성되는 모든 보고서에 공통 계보 메타데이터(`Run ID`, `SSoT SHA-256`, `Snapshot SHA-256`)를 기록합니다. 무거운 검증 연산은 Extension Host 메인 스레드와 분리된 독립 `ValidationEngine` Worker 번들에서 실행됩니다.
5. **현재 범위 한계:** 온보딩 `O2`는 관측된 수신 의존성이 없는 정적 의존성 루트를 제시하며 런타임 실행 진입점을 보장하지 않습니다(C/C++ 프로젝트에서는 내부 호출 엣지 유입으로 `main.cpp`·`init/main.c` 같은 실제 진입 파일이 상위 후보에서 밀릴 수 있습니다).

<a id="scope-exclusions"></a>
#### 분석 제외 범위 설정 (`scopeExclusions`)

서드파티(`thirdparty/**`), 벤더링 코드, 테스트(`tests/**`), 자동 생성 코드 등이 리포트 상위 추천(O2 / A1 / E2)에 노출되지 않도록 **분석 제외 범위**를 선언할 수 있습니다.

- **Blacklist와 Analysis Scope Exclusion의 차이 (2종 제외 기능 비교):**

  | 구분 | 설정 키 | 캔버스 시각화 | 원본 SSoT (`project_state.json`) | 보고서 후보 (`O2` / `A1` / `E2`) | 반영 시점 |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | **`SYNAPSE: Toggle Blacklist`** | `blacklist` (`folders`, `files`) | 즉시 제거 | 즉시 변경 없음; 다음 Bootstrap / Deep Re-Scan 시 스캔·생성에 미포함 | 다음 Bootstrap / Deep Re-Scan 이후 제외 | 캔버스는 즉시, 정규 보고서는 재부트스트랩 후 반영 |
  | **`SYNAPSE: Toggle Analysis Scope Exclusion`** | `scopeExclusions` | 유지 (계속 표시) | 원본 및 측정 그래프 그대로 보존 | 후보 선정 단계에서만 제외 (제외 수·모수는 보고서 상단 `Declared Scope Exclusions` 및 `Scope Exclusion Accounting`에 기록) | 재부트스트랩 없이 다음 보고서 생성 시 즉시 반영 |

**방법 1: VS Code 탐색기 우클릭 토글 (권장)**
1. VS Code 탐색기에서 제외할 폴더 또는 파일을 선택(다중 선택 지원)하고 마우스 우클릭합니다.
2. **`SYNAPSE: Toggle Analysis Scope Exclusion`**을 클릭합니다.
   - 폴더는 `<폴더명>/**`(예: `tests` → `tests/**`) 형식으로 자동 정규화되고, 파일은 상대 경로 그대로 `synapse.config.json`의 `scopeExclusions` 배열에 추가/제거됩니다.
   - `synapse.config.json`이 없으면 최소 구성으로 자동 생성되며, 기존 파일이 있으면 `blacklist` 등 다른 설정 키는 그대로 보존됩니다.
3. Verify 메뉴에서 보고서(`Simulation Debug`, `Architecture Report`, `Onboarding Report`)를 다시 생성하면 즉시 반영됩니다.

**방법 2: `synapse.config.json` 직접 편집**
```json
{
  "scopeExclusions": [
    "thirdparty/**",
    "tests/**"
  ]
}
```
- **설정 우선순위 (First-Win, 병합 없음):** CLI 플래그 > 환경변수(`SYNAPSE_SCOPE_EXCLUSIONS`) > `.vscode/settings.json`(`"synapse.analysis.scopeExclusions"`, JSONC 주석 지원) > `synapse.config.json`
- **패턴 규칙:** 워크스페이스 기준 상대 경로와 `/` 구분자만 허용합니다. 폴더 전체 제외 시 `tests/` 대신 `tests/**`를 사용해야 합니다(선행/후행 슬래시는 `INVALID_PATTERN`으로 거부됨).

<a id="report-samples"></a>
### 📝 보고서 샘플 (v0.3.34.78)

| 프로젝트 | Architect Report | Onboarding Report | Simulation Debug | Evidence Viewer |
|---------|------------------|-------------------|------------------|-----------------|
| **Linux Kernel (`7.2-rc3`)** | [링크](./assets/0.3.34.78/linux/ARCHITECT_REPORT.md) | [링크](./assets/0.3.34.78/linux/ONBOARDING_REPORT.md) | [링크](./assets/0.3.34.78/linux/SIMULATION_DEBUG.md) | [링크](./assets/0.3.34.78/linux/EVIDENCE_VIEWER.html) |
| **Godot (`godot-master`)** | [링크](./assets/0.3.34.78/godot/ARCHITECT_REPORT.md) | [링크](./assets/0.3.34.78/godot/ONBOARDING_REPORT.md) | [링크](./assets/0.3.34.78/godot/SIMULATION_DEBUG.md) | [링크](./assets/0.3.34.78/godot/EVIDENCE_VIEWER.html) |

#### 💎 Det Bootstrap (결정론적 기준선 재확립)
`BootstrapEngine`의 원자적 SSoT 교체 경로를 통해 현재 워크스페이스 기준의 결정론적 그래프 기준선을 다시 수립합니다. 분리 저장된 캔버스 좌표와 사용자 편집 이력을 유지하면서 누적된 상태 편차를 초기화할 때 사용합니다.

#### 🔄 Deep Re-Scan — 심층 재스캔
전체 프로젝트 디렉터리를 처음부터 완전히 재스캔합니다. 이전에 캐시된 그래프 데이터를 폐기하고 파일-노드-엣지 파이프라인 전체를 재실행하여 그래프를 실제 파일 시스템 상태와 다시 맞춥니다.

### 검증 범위 및 기준선 (Verification Scope)

SYNAPSE는 단일 종합 점수 대신 필수 건전성 검증(폴백·유령 노드·중복 노드·허브 집중도·미해석 임포트 비율)과 추적 가능한 증거 체인으로 분석 결과의 신뢰성을 확인합니다.

> ℹ️ **검증 범위**: Linux Kernel `7.2-rc3`, Godot `godot-master`, VSCode, AntennaPod, PostgreSQL 등 최대 ~10만 노드·~73.4만 원시 엣지 규모의 오픈소스 기준선에서 검증되었습니다. 보고서 지표는 스캔된 정적 스냅샷 범위 내의 구조적 관측값이며, 모든 생태계나 런타임 동작 전체에 대한 보편적 보증을 의미하지 않습니다.

---

## 🏗️ 아키텍처

SYNAPSE는 다음 레이어들로 구성됩니다:
- **다중 언어 스캐너 & 엣지 파이프라인**: TypeScript/JS, Python, Rust, C/C++, Java, Kotlin, Go 프로젝트의 파일 및 의존성·호출 엣지를 기존 상한 절단 없이 추출합니다.
- **불변 SSoT & 분리 스토리지**: 파일 시스템 우선·무DB 원칙으로 구조 그래프 원본을 `project_state.json`에 보존하고, 휘발성 캔버스 좌표(`LayoutStorage`)와 수동 편집(`UserGraphStorage`)을 분리 저장합니다.
- **정규 입력 & 독립 Worker 검증 엔진**: `project_state.json`에서 읽기 전용 정규 스냅샷을 생성하고 Fail-Closed 선택·계보 계약을 강제하며, 검증 연산을 독립 `ValidationEngine` Worker 스레드에서 수행합니다.
- **증거 기반 리포팅 레이어**: 공통 실행·스냅샷 해시로 상호 연결된 `Virtual Debug`, `Architect`, `Onboarding`, `Evidence Viewer` 산출물을 생성합니다.
- **하이브리드 2D/3D 시각화 레이어**: 레이아웃 계산과 가시성 상태를 분리한 채 공간 인덱싱 및 시맨틱 LOD 기반의 WebGL/Canvas2D 가속 렌더링을 제공합니다.

> **⚠️ 트러블슈팅: `Accel ON` 시 캔버스가 비어있거나 노드가 사라지는 경우**  
> WebGL 가속을 켰을 때 노드와 엣지가 사라진다면, 현재 구동 환경(Webview)에서 GPU 컨텍스트 생성을 차단하고 있을 확률이 높습니다.  
> **해결 방법**: IDE의 `argv.json` 파일(예: `~/.antigravity-ide/argv.json` 또는 VSCode 설정)을 열어 `"disable-hardware-acceleration": false,` 옵션을 명시적으로 추가하고 IDE를 재시작하세요.

---

## 🧠 철학

**"당신이 보는 것이 곧 LLM의 로직입니다 (What you see is the logic of LLM)"**

SYNAPSE는 코드 중심 개발의 한계를 극복하기 위해 만들어졌습니다. 대규모 언어 모델(LLM)의 추론과 물리적인 코드 아키텍처 사이의 간극을 연결하여, 추상적인 논리를 상호작용 가능한 고성능 노드-엣지 네트워크로 변환합니다.

---

## 📜 변경 이력 (Revision History)

| 버전 | 릴리스 날짜 | 설명 |
| :---: | :---: | :--- |
| [**v0.3.34.79**](https://github.com/dogsinatas29/SYNAPSE/tree/v0.3.34.79) | 2027-01-01 | **아키텍트 보고서 의미 정합성 정렬(Phase 1) · 격리/기본 프로필 횡단 검증 · `v0.3.34.80` 이관 마감 *(GitHub Pre-release Draft 보류)***: `.78` 핵심 계산값과 5-집합 Edge ID 수지(`unexplainedDrop = 0`)를 보존하면서 Phase 1-A~1-D(소스 12개 + 테스트 2개, `npx tsc --noEmit` `0`오류, 단위 테스트 `21/21` 스위트·`200/200` 테스트 PASS)를 완료했습니다. A5 명칭·점수 정합화(`STRUCTURAL_BRIDGE`, `weightedBetweennessSum`/`rawBetweennessSum`, `clusterScore`·`MAX_PLUS_DIMINISHING_RETURNS`), A2 `edgeTypeCounts`(`CALL`/`INCLUDE` 분리), A3 `inboundEdges` 병기, A1 `unitOrigin`(`BOUNDARY_PARTITION` vs `UNPROMOTED_DIR_UNIT`) 명시, R1/R5 `Exclusion Breakdown` 헤더 분해를 반영했습니다. Source Map `0`개 로컬 VSIX(`6,935,657 B`, `877` 엔트리, SHA `1f6609c9...`)를 패키징해 격리(B3/B5) 및 기본 VS Code 프로필에서 Godot `godot-master`(`74.47s`, `2,303 === 2,303`, drift `0`)·Linux Kernel `7.2-rc3`(`312.44s`, `22,544 === 22,544`, drift `0`, FD 180 `(tgid, fd)` 포렌식 오탐 해소) 실구동을 통과했습니다. `main` 및 Annotated Tag `v0.3.34.79`(`55bf0bca...`)를 원격 반영하고 GitHub Draft Pre-release를 저장했으나, 실사용 제품 품질 교차 검증에서 확인된 아래 문제들로 인해 **공개 Publish를 보류하고 `v0.3.34.80`으로 이관**합니다.<br>**확인된 문제점 및 `v0.3.34.80` 이관 사항**: (1) **클러스터 집계 `+1` 표기 모순(`P0`)**: `InsightEngine.ts`가 `selectable + non-selectable(folder_root)` 합산값을 `selectable clusters` 및 `0-effective-node scope clusters` 옆에 분리 없이 출력해 Godot `448+1=449 ≠ 448`, Linux `2,838+161=2,999 ≠ 2,998` 모순이 발생합니다. (2) **Boundary 승격 누락(`P0`, 리눅스 교차 검증 발견)**: `BoundaryGraphBuilder.ts`의 `isStructuralWrapper`가 직속 파일 간 `root→root` 엣지가 많은 서브시스템을 `couplingRatio < 0.20` 래퍼로 오판하고, 분할 시 `droppedDirectWrapperFiles`로 직속 파일을 영구 폐기해 Linux `mm`(`145`파일)·`lib`(`235`)·`drivers/base`(`40`)·`include/linux`(`1,515`, `SPLIT_OVERSIZE`가 `auditLog`에 `REJECT_WEAK`로 오라벨링)·`fs` VFS 코어(`75`) 및 Godot `platform/windows`(`47`)가 `BOUNDARY_NODE`(`A2`/`A3`/`E2`)에서 통째 탈락하고 `A1`에만 `UNPROMOTED_DIR_UNIT`으로 남습니다. (3) **O2 온보딩 진입점 역전 및 Self-Loop 탈락(`P0`)**: `EntryPointDetector.ts`가 자기참조 self-loop를 제외하지 않아 `godot_windows.cpp`·`arch/x86/boot/main.c`가 `in=1`로 탈락하고, `fanIn===0` 절대 조건으로 실제 진입점(`main/main.cpp` `out=164/in=12`, `init/main.c` `out=197/in=22`)이 탈락하며 `.mm`/`.S` 확장자도 누락돼 `ONBOARDING_REPORT.md`가 등록/유틸/보드 파일 5줄만 출력합니다. (4) **E2 방향성 역전 및 `SIMULATION_DEBUG` 라벨 충돌(`P0`)**: `ChangeAmplifierDetector.ts`가 `inboundEdges`를 미반영하고 `BOUNDARY_NODE`만 소비해 Godot `core`(`#5`, `in=12,533`)가 `editor`보다 22배 낮고 Linux `drivers/gpu/drm/i915`(`in=62`)가 `kernel`(`#2`, `in=25,567`)을 제치고 1위로 역전되며, `SIMULATION_DEBUG.md`는 `GRAPH_SIMULATION` 헤더에도 불구하고 실제 전파 시뮬레이션 없이 정적 `STATIC_COMPLEXITY_SCAN` P90 5줄만 출력합니다. (5) **스코프 제외 미적용 및 테스트 코드 혼합(`P1`)**: `ScopeResolver`가 `O2`/`A1`/`E2`에만 적용되고 `A2`/`A3`/`A5`에 미적용돼 Godot `thirdparty/**`가 `A3` 48.6%(High 88.9%)·`A2` 65.8%·`A5` 25%를 점유하고, Linux에서는 `tools/testing/selftests/**` 테스트 코드가 `A2` `#2`·`#4`(`657`건)를 점령합니다. (6) **A5 가중치 분포·`CategoryClassifier`·`A3` 드라이버 편향(`P1`)**: `ClusterAggregator`에 카테고리 분포 집계가 없어 `weighted===raw`(Godot 20/20, Linux 19/20)가 가중치 미적용처럼 보이고, `CategoryClassifier` 정규식이 앞 슬래시(`/tests/`)를 강제해 루트 `tests/...`를 놓치며, `A3` 총량 정렬에서 대형 리프 드라이버가 Linux Top 5 중 4자리를 차지합니다. (7) **Evidence Viewer 대량 렌더링 및 배포 경계(`P1`)**: `EvidenceViewerBuilder.ts`가 검색·필터·페이지네이션 없이 전 항목을 2중 정적 DOM으로 출력해 Linux 기준 `8.46 MB`(`22,544`건) 단일 HTML이 생성됩니다. 또한 `package.json` `"version": "0.3.34"` 유지로 VS Code Marketplace는 `NOT-READY`이며, A-9 잔여 감사 상태(`Worker 계층 3 콜백 UNVERIFIED`, `hostWideZeroMutation NOT_MET`, `R4-C NOT_PERFORMED`, `A-4 67 vs 68 UNATTRIBUTED`)는 원형 유지합니다. |
| [**v0.3.34.78**](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.78) | 2026-12-29 | **Graph Coverage 복구 · P0 Canonical Analysis Input · 독립 Worker 번들 · Source Map 제외 로컬 배포**: Track A 본감사를 완료하고 `EdgeBuilder.ts`의 `300K` Streaming Prune · `150K` Final Cap 상한을 해제(`Linux Kernel 7.2-rc3` Raw 엣지 `734,682`건 전수 수집)했으며, Wave A/B/C-1·P0 계측·P1-1 `RenderProjectionBuilder`·Persistence C/A/S5-B를 제품 파이프라인에 편입했습니다. **P0 Canonical Analysis Input**(`CanonicalAnalysisInputBuilder.ts` 외 10개 파일)을 구현하여 Canvas/WebView 경유 `~71K` 엣지·필드 손실을 차단하고 불변 `project_state.json` 직접 입력(`canonicalHashVersion: 2`), 5-집합 Edge ID 수지(`unexplainedDrop = 0`), 3-상태(`EMPTY`/`VALID`/`CORRUPT`) Selection Ledger Fail-Closed(`46/46` 변이 지점), `schemaVersion: 2` 계보(`Run ID`, `SSoT SHA`, `Snapshot SHA`)를 확립했으며 Gate 4 무완화 통과로 Linux `A1 SystemCore`를 `0건 → 88건`으로 복구했습니다. `EntryPointDetector.ts` 동결 Snapshot 불변성(Direction A, Cached=Cacheless `6/6`)과 0바이트 3파일 섀도잉 격리(`tsc --noEmit` `0`오류, `npm run test:unit` `20/20` 스위트·`195/195` 테스트 PASS)를 완료했습니다. 3번째 독립 Webpack Compiler(`dist/validation/ValidationEngine.js`, `W-1~W-3C`)로 Worker 경로 불일치를 해소하고, `.vscodeignore` M1 규칙(`**/*.js.map`, `!node_modules/protobufjs/**/!(*.js.map)`)으로 VSIX 내 Source Map `525`개를 전수 제외해 패키지 크기를 `15.48 MiB → 6.61 MiB`(`-57.30%`, `877` 엔트리, SHA `d6387283...`, 로컬 `dist/` `.map` 유지)로 축소했습니다. Source Map `0`개 최종 VSIX로 Linux `7.2-rc3` 격리 실구동(`LD-3 ALL PASS`: Worker 3축, Run 8 동등성 `18/18`, `319.93s`, Peak RSS `4,353 MiB`)을 입증하고, 기존 설치본(`2,237`파일) 백업 후 기본 VS Code 프로필 로컬 배포(`LD-4.1~4.4 PASS`, `876`파일, `.map` `0`개) 및 Linux `7.2-rc3`(LD-3 기준선 100% 일치, 오류 `0`) · Godot `godot-master`(신규 부트스트랩 `16s`, `9,892 N / 66,907 E`, Mandatory Sanity Checks `5/5 PASS`, A1 Top 5 = `core`/`scene`/`modules`/`editor`/`servers/rendering`, Virtual Debug `8s`, 오류 `0`) 횡단 실사용 확인을 마쳤습니다.<br>**현재 한계 및 `v0.3.34.79` 이관 항목**: (1) 외부·마켓플레이스 배포는 미승인(`package.json` `"0.3.34"` 유지)이며, `LD-4.5` 기본 프로필 자동 실구동은 Workspace Trust `Restricted Mode` 감지 즉시 중단(`PAUSED_FOR_WORKSPACE_TRUST`)되어 `LD-4.6`은 LD-3 동결 증거 참조 + 사용자 수동 확인으로 마감했습니다. (2) 메모리 최적화 4종(`I-01`/`I-02`/`I-03`/`I-06`)과 `ReportProjection`은 기본 OFF(활성화 미승인), Stage D-1 Linux는 미실행(`0회`) 상태입니다. (3) 최초 목표 중 미착수인 Track B(O2 진입점 역전 — Godot `main/main.cpp` `inDegree=12` · Linux `init/main.c`), Track D(Windows 경로·`specs`/`__tests__`), Track C(보류)와 실사용 확인 과제인 P1(`ReferenceResolver` 다중 Include), P2(`EVIDENCE_VIEWER.html` Linux `11,279`카드/`7.05 MB` 구조화·Coverage 헤더), Onboarding 시 `architect` 번들 49초 중복 재생성, `temp_target_state.json`(`226 MB`/`29 MB`) 미정리, `1-Synapse.log` 9.4만 줄 디버그 로그 폭주, 레거시 `[VP-01/03/06]` 비교기 불일치는 모두 `v0.3.34.79`로 이관했습니다. |
| **v0.3.34.77** | 2026-12-03 | **보고서 신뢰성 · G2 기반 System Core/Isolation 정합화 · 결정론적 정렬 · Trace/Brandes 최적화**: 4개 작업 축(`C → A → B → D`) 기준으로 `v0.3.34.77`을 마감했습니다. **축 C (`U6` — `CLOSED WITH RECORDED EXCEPTIONS`)**: `SimulationIntegrityContract` 및 `CurrentRunMeta`를 도입해 이전 실패/미저장 증거 재사용을 차단하고, 원본 `project_state.json` 부재 시 `O2`/`A5`/`A1`의 필터링 그래프 폴백을 금지(`PROJECT_SNAPSHOT_UNAVAILABLE`)했으며 `E2`를 `STATIC_COMPLEXITY_SCAN` 표기로 정합화했습니다. **축 A (문제 ① System Core · ③ Isolation — `CLOSED`)**: Unit 1~3 계약 모듈(`AxisASemanticsContract`, `AxisANodeClassificationContract`, `AxisASplitLineageContract`)과 `AxisAContractBridge`를 도입하고, `Filter B`(`PlatformHeaderPolicy`)·`DirectoryTreeBuilder`(`P5-05`)를 교정했으며, `SystemCoreDetector`에 G2 전체 유닛 기준 사전식 순위(`dependentUnitCount DESC → dependentFileCount DESC → inboundEdges DESC → displayId UTF-16 ASC`, `P90`, G1 폴백 제거)를, `BoundaryPatternDetector`에 `isolationRatio` 기준 `(0.75, 0.45)`를 적용해 5개 실프로젝트에서 `High < 0.75` 모순 `170 → 0`건을 해소했습니다. **축 B (문제 ② A2/A3 정렬 · ⑥ A5 `topNode` — ② `CLOSED` / ⑥ `CLOSED WITH PERFORMANCE CAVEAT`)**: A2(`dependencyCount DESC → targetId UTF-16 ASC`)와 A3(`(internalEdges + externalEdges) DESC → members DESC → isolationRatio DESC → targetId UTF-16 ASC`) 결정론적 정렬과 MD/HTML 2회 연속 바이트 일치를 확보하고, A1/A3 `ReportContract`·`FindingReportAdapter` 계약을 동기화했으며, `ClusterAggregator`·`ArchitecturalChokepointDetector`에서 원시 노드 ID `topNode`를 노출했습니다(`AntennaPod`·`PostgreSQL` 실측 확인). **축 D (Track D-1 Trace · D-2 Brandes/중복 제거 — `CLOSED`)**: `InsightEngine`의 미사용 `RiskClassifier` 레거시 경로를 제거하고 `OnboardingAnalyzer`에서 `SafeRefactoringZoneDetector` Trace만 제외(`ZERO_IN_DEGREE_NODE` `51,439`건 및 `ReportConsume` lineage 보존), `DiagnosticTracer.dump()`를 Compact JSON + `finally` 초기화로 전환, `buildSimulationInsight` 중복 Boundary/Chokepoint 호출을 제거(`allFindings.json` 중복 `359`건 제거, Linux `diagnostic_trace.json` `478.2MB / 1,794,983 events → 181.7KB / 901 events`)했으며, `BetweennessProvider` 반복 배열 사전 할당 최적화로 `AntennaPod`(`640`노드)·`PostgreSQL`(`2,747`노드)·`Linux Kernel`(`70,372`노드) 엄격 `===` 오라클 불일치 `0`건을 검증했습니다. `npx tsc --noEmit`(오류 `0`건) 및 `npx jest --runInBand --silent`(`14/14` 스위트, `133/133` 테스트 PASS)을 통과했습니다.<br>**범위 및 알려진 한계점**: `Gate 4 = INVALID` 및 `P5-04a = ACCEPTED WITH CAVEAT` 유지, A5 실그래프 검증 중 `Godot`·`VS Code`·`Linux Kernel`은 사전 컷오프(`rawNodes > 5,000`)로 `NOT RUN — PERFORMANCE LIMIT` 기록, 전체 보고서 파이프라인 속도 향상 배수는 `UNVERIFIED` 유지, `package.json` `"version": "0.3.34"` 유지 및 VSIX/릴리스 제외(`NOT AUTHORIZED`). |
| **v0.3.34.76** | 2026-11-28 | **O2 의미 정합성 보완 (`Static Dependency Roots` / `Architecture Exploration Candidates`)**: O2 탐지 알고리즘(`inDegree === 0 && outDegree > 0`), 원본 SSoT(`project_state.json`), 그래프 데이터는 변경하지 않고 온보딩 보고서 표현과 Evidence 설명을 O2의 실제 정체성에 맞게 정렬했습니다. `FindingReportAdapter.ts`(O2 제목을 `O2 — Architecture Exploration Candidates (Static Dependency Roots)`로 변경, Finding 리드 정정, 실제 런타임 실행 진입점 및 최적 코드 읽기 순서 비보장 `> Note:` 추가, `onboarding.entry_points` 키 유지), `ReportContract.ts`(O2 `interpretationGuide` 보완), `EntryPointDetector.ts`(`DEPENDENCY_ROOT` Evidence `description` 정합화 및 하위 호환용 `type: "EXECUTION_METRIC"` 유지) 3개 파일을 정밀 수정했습니다. 격리 Phase 5 검증(실행 예외 기록 포함: `tsc --noEmit`, 단위 테스트 `6/6` 스위트·`40/40` 테스트, `ScopeResolver` 검증, Godot/VSCode Before/After Diff 동등성) 및 실제 5개 코드베이스(Godot, AntennaPod, PostgreSQL, VS Code, Linux Kernel) 신규 생성 보고서 직접 확인·교차 검토를 완료했습니다.<br>**범위 및 알려진 한계점**: 실제 런타임 실행 진입점 탐지는 이번 범위 제외(향후 `E3` 후보), Phase D-2 Policy C는 `DEFERRED — SEMANTIC REVIEW REQUIRED` 유지, 원시 JSON Evidence의 `type: "EXECUTION_METRIC"` 필드는 하위 호환성을 위해 유지됩니다. |
| **v0.3.34.75** | 2026-11-28 | **선언적 분석 범위 제외(`scopeExclusions`), SSoT 분리·원자적 Re-Bootstrap, IDE 리포트 UX 및 안정화**: 원본 `project_state.json`과 측정 그래프를 보존한 채 리포트 후보 선정(O2/A1/E2)에서만 선언 경로(`thirdparty/**`, `tests/**` 등)를 제외하는 `ScopeResolver`(`CLI > 환경변수 > .vscode/settings.json(JSONC) > synapse.config.json`)와 리포트 헤더 `Declared Scope Exclusions` / `Scope Exclusion Accounting`·Partial-Match 표기를 도입했습니다. VS Code 탐색기 우클릭 **`SYNAPSE: Toggle Analysis Scope Exclusion`**(단일·다중 선택, 폴더 `<folder>/**` 자동 정규화, 기존 `synapse.config.json` 키 보존)을 추가했습니다. 캔버스 좌표(`LayoutStorage`)와 사용자 편집(`UserGraphStorage`)을 불변 SSoT에서 분리하고, `CanvasPanel`의 Re-Bootstrap 이중 쓰기·선행 초기화를 제거하여 `BootstrapEngine` 단일 쓰기 소유권을 확립했으며, `liteBootstrap()` 원자적 교체(`atomicSaveProjectState`)와 7대 편집 선행 가드를 구현했습니다. `NodeBuilder`의 루트 `tests/...` 테스트 분류 우회를 교정하고, `diagnostic_log.txt` 쓰기를 `SYNAPSE_WRITE_DIAGNOSTIC_LOG=1` Opt-In(기본 OFF)으로 전환했으며, Full Jest(`6/6` 스위트·`40/40` 테스트 PASS) 정상화, Onboarding/Architect `workspaceRoot` 누락 수정, `VirtualDebugger` 리포트 오류 표출, 전 보고서 버튼 `withProgress` 진행 알림 및 2중 중복 클릭 방지 가드를 적용했습니다.<br>**보고서 알려진 한계점 (Known Limitations)**: C/C++ 프로젝트에서 CALL 엣지 유입으로 인해 실제 진입점(`main.cpp`)의 `inDegree > 0`이 되어 `fanIn === 0` 기준을 탈락하고 말단 구현 파일이 `inDegree = 0`을 유지하며 상위로 올라오는 O2 진입점 역전 현상이 잔존합니다 (Phase D-2 Policy C 검토는 `DEFERRED — SEMANTIC REVIEW REQUIRED`로 보류되었으며, O2는 `STATIC DEPENDENCY ROOT` 지표로 유지됩니다). |
| **v0.3.34.74** | 2026-11-11 | **빌드 자산 격리, Rust 로컬 크레이트 해석 및 리포트 품질 개선**: NodeBuilder에 빌드 및 패키징 스크립트 격리 원칙($V_{\text{build}} \cap V_{\text{app}} = \varnothing$)을 적용하여 빌드 메타데이터 파일이 런타임 그래프로 누출되는 현상을 원천 차단했습니다. ReferenceResolver에 Rust 워크스페이스/로컬 크레이트 해석기를 탑재하여 멀티 크레이트 프로젝트의 유령 노드(Ghost)를 대폭 축소했습니다. 아키텍처 리포트(O2/A1/E2) 전면 고도화: O2 섹션 제목의 불필요한 확장자 나열 제거, A1 및 E2 랭킹에 동적 P90 상위 10% 컷오프(`ceil(0.1 * N)`) 적용, 비결정론적 슬라이스 설명 문구를 팩트 기반 기준으로 교체, 마크다운 표 소수점 3자리 통일, 가상 노드 식별자 불일치(`Node.id === Node.filePath`)를 해결했습니다.<br>**보고서 알려진 한계점 (Known Limitations)**: (1) 최상위 루트 테스트 경로(`tests/...`)의 선두 슬래시 누락으로 인해 NodeBuilder의 테스트 컴포넌트 필터가 우회되는 현상, (2) 명시적 스코프 경계 선언이 없어 thirdparty/vendored 코드가 상위 후보군에 잔존하는 문제, (3) C/C++ 프로젝트에서 CALL 엣지로 인해 실제 진입점(`main.cpp`)의 `inDegree > 0`이 되어 `fanIn === 0` 기준을 탈락하고 말단 구현 파일이 상위로 올라오는 O2 진입점 역전 현상이 보고되었습니다. |
| [**v0.3.34.73.fix1**](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.73.fix1) | 2026-10-10 | **무한 부트스트랩(EROFS) 해결 및 UX 개선**: 샌드박스 외 파일 생성 시 크래시 및 무한 재시도 현상 수정. `.inc`, `.inl`, `.hh` 스캐너 지원을 통해 누락되었던 핵심 엣지 593건 복구 완료. 화면 줌 비율에 맞춰 클러스터 헤더 이동 판정 범위를 동적으로 확대하여 편의성 대폭 개선. |
| [**v0.3.34.73**](https://github.com/dogsinatas29/SYNAPSE/releases/tag/v0.3.34.73) | 2026-10-09 | **리졸버 추적 계측 (Resolver Trace Instrumentation)**: 내부 참조 해석 전 과정을 성공/실패 사실(`targetPathExists`, `targetNodeExists`, `resolverMatched`, `edgeCreated`) 단위로 기록하는 P1 추적 생성 기능을 구현했습니다. |
| **v0.3.34.72** | 2026-10-09 | **해석 가능성 및 온보딩 품질 고도화**: '증거 기반 구조 탐색(Evidence-backed structural exploration)' 목표에 맞춰 Executive 보고서를 제거하고 핵심 가치(O2, A2)를 완성하는 제품 피벗을 수행했습니다. |
| **v0.3.34.41** | 2026-09-07 | **Validation Engine Completion & Provenance Tracking**: 단순 정적 분석을 넘어 구조 붕괴를 시뮬레이션하는 Validation Engine(Level 3.5) 구축. `ValidationClaim`에 `supportingStudyIds`를 도입하여 Claim과 Study의 소유권을 명확히 분리하고 완벽한 증거 추적(Provenance) 체계 확립. Executive Report를 대개편하여 어림짐작이 아닌 검증된(`SUPPORTED`) 사실만 렌더링하도록 수정("연구자가 증명하고 출판사가 렌더링한다" 원칙). VSCode 단일 데이터셋 과적합 문제를 해결하기 위해 Decision Engine(P4) 도입을 보류하고 NestJS, Linux Kernel 등 다수 이기종 프로젝트 교차 검증을 우선 목표로 재설정. |
| **v0.3.34.40** | 2026-08-30 | **복잡도(Complexity)와 지배력(Control) 랭킹 분리**: 아키텍처 분석을 Report A(복잡도)와 Report B(지배력)로 분리했습니다. InsightEngine을 고도화하여 의존성 집중도(Fan-In / `inboundEdges`)를 계산함으로써, 단순 복잡한 허브(`i915`)와 실제 시스템 권력자(`arch/arm`, `drivers/acpi`, `block`)를 구분해냈습니다. 바운더리 승격 감사(Audit)를 통해 가짜 서브시스템 필터링 기준이 완벽히 동작함을 증명했습니다. |
| **v0.3.34.31** | 2026-08-24 | **시맨틱 허브 인지 및 래퍼 부활 버그 수정**: 시맨틱 엔진을 고도화하여 단순한 Fan-out 기반의 구조적 결함과 의도된 아키텍처 허브를 완벽히 구분하도록 개선했습니다. VSCode의 `src/vs`, Godot의 `core`, `scene`, `servers/rendering` 같은 거대 핵심 모듈들이 이제 `[CRITICAL] STRUCTURAL_DEFECT`가 아닌 `[INFO] INTENDED_HUB`로 정확히 분류됩니다. `BoundaryGraphBuilder`가 폐기(SPLIT)한 래퍼 디렉토리(예: `extensions/copilot`)를 `RootCauseAggregator`가 가짜 허브로 부활시키던 'Wrapper Resurrection' 버그를 수정했습니다. 이를 위해 `splitWrappers` 추적, `EvidenceType.WRAPPER_NODE` 방출, 그리고 최대 Depth 5까지 파고드는 동적 집계 드릴다운 로직을 구현했습니다. VSCode와 Godot 아키텍처에서 성공적으로 검증을 완료했습니다. |
| **v0.3.34.24** | 2026-08-20 | **Architecture State Model — 그래프 → 상태 그래프**: `UNKNOWN`을 분류 실패에서 **상태 머신 완전성(State Machine Completeness) 문제**로 재정의(`UNKNOWN = Transition Missing`). FSM 기반 상태 모델 전체 도입: `LifecycleState`(DISCOVERED→CLASSIFIED, 단방향), `HealthState`(UNCLUSTERED / UNCLASSIFIED / CORRUPTED), `ViewState`(뷰 기준 상태, 노드 상태 아님), `ReferenceState`(RESOLVED / GHOST, 엣지 기준), `FSMCompleteness`(KNOWN / INCOMPLETE / INVALID, NodeState에서 분리된 검증 결과). `NodeState`가 세 축을 단일 객체로 집약. `AnomalyCollector` 구현 — 순수 상태 판정기, 아키텍처 패턴 추론 없음. `ValidationEngine.analyzeState()`에 try/catch 래핑으로 비파괴적 주입. 모든 ASR 보고서에 Section 8 `Architecture State Report` 추가 (FSM Completeness 표 + Health/View/Reference 이상 분류 출력). `UNCLASSIFIED` = Soft Anomaly로 지정(Role Ontology 공백, FSM 위반 아님). AntennaPod(839 노드), VSCode Main(12,373 노드), Linux Kernel 7.2-rc3(70,089 노드) 검증: FSM ✅ PASS, 3개 프로젝트 모두 `AGGREGATE_unknown = 0` 달성. 로드맵 첫 번째 마일스톤: 정적 그래프 → 상태 그래프 → 전이 기록 → 시뮬레이션 엔진. |
| **v0.3.34.23** | 2026-08-19 | **Architecture IR Builder — Q4 Extension Point Engine**: `IMPLEMENTS`/`EXTENDS` 엣지에서 구조적 확장 축을 발견하는 다단계 Candidate → Evidence → Promotion 파이프라인 확립. 다중 라인 혼합 상속 선언을 처리하도록 `JavaScanner` 및 `KotlinScanner` 정규식 재작성(AntennaPod 기준 `EXTENDS: 174`, `IMPLEMENTS: 98` 복구). Webpack 클래스 맹글링에 의해 첫 번째 이후 모든 스캐너가 묵음으로 등록 거부되던 `ScannerRegistry` 치명적 버그 수정(이름 문자열 비교 → 생성자 참조 동등성). `FileScanner` 생성자 자동 등록으로 레거시 `parseJava()` 폴백 영구 차단. `answer.findings` → `answer.items` 필드명 불일치로 Q4가 항상 빈 결과를 출력하던 버그 수정. Android/Java SDK 노이즈 필터링을 위한 `isFrameworkType()` 추가. AntennaPod 전체 파이프라인 검증: `PodcastSearcher`, `Playable`, `SwipeAction` Extension Point 확인. `AGGREGATE_unknown` 근본 원인 추적: `nodeFound: false` = View Scope 이탈(분류 실패 아님) — `AGGREGATE_out_of_scope` 상태 분리 도입, v0.3.34.24 Node Lifecycle FSM의 설계 기반 마련. |
| **v0.3.34.19b** | 2026-08-13 | **서브그래프 격리 버그 수정**: 클러스터 스코프 분석 시 `AGGREGATE_*` 노드(VirtualDebugger의 외부 클러스터 대체 플레이스홀더)가 `intentEdges`를 통해 `impactMap`, `consumers`, `ghostEvidence`, `boundaryEvidence`로 유입되어 `extensions/*`, `cli/*` 외부 경로가 workbench 스코프 보고서를 오염시키던 버그 수정. `ValidationEngine.ts` 4개 지점에 `startsWith('AGGREGATE_')` 단일 가드 추가. 수정 후: coupling breakdown이 전역 통계 복사(extensions 42.7% > vs 39%)에서 벗어나 `vs(43.9%) > extensions(42%)`로 재조정되어 진정한 서브그래프 격리 확인. BFS reachability 순회는 AGGREGATE 노드가 nodeMap에 없어 별도 패치 불필요로 확인. |
| **v0.3.34.19a** | 2026-08-12 | **Cost Projection 근본 원인 수정 및 Collapse 상태 모델 분리**: `Files Affected = 100` 고정 버그의 근본 원인 제거 — `ValidationEngine`이 candidate 객체에 `consumers` 필드를 채우지 않아 `ValidationReportBuilder`가 항상 Top N 컷오프(100)를 fallback으로 사용하던 문제. `intentEdges` 역방향 탐색으로 실제 fan-in consumer 목록을 candidate에 주입. `?? 0` 가드를 추가하여 `undefined` 출력 방지. 파손된 `_preCollapseState` 핫픽스를 제거하고 `collapsed`(사용자 의도) / `forcedCollapsed`(조상 강제) 2-필드 모델로 교체하여 부모 expand 시 사용자가 접은 자식 클러스터가 강제로 열리던 문제 해결. |
| **v0.3.34.19** | 2026-08-12 | **Auditor 검증 레이어 및 보고서 신뢰성 확보**: RAW Top 20 덤프 로그를 통해 TEST_ARTIFACT 페널티 파이프라인을 물리적으로 증명합니다. `vscode-test-resolver`가 RAW 14위에서 최종 Top 10에서 완전히 탈락하는 것을 확인했습니다. `bfsLimit`을 최대 200으로 동적 산출하여 Top 50 == Top 100 집계 버그를 수정했습니다. `UI_COMPONENT` 및 `DOMAIN_SERVICE` 분류 규칙을 신설하여 UNKNOWN 대량 발생 문제를 해결했습니다. 건강한 코드베이스에서 Cost Projection이 항상 0/0/0/0을 반환하던 버그를 `topImpactFiles` fallback으로 수정했습니다. Auditor를 Sort 이전에 실행하도록 순서를 조정하여 TEST_ARTIFACT 페널티가 정상 작동하도록 수정했습니다. |
| **v0.3.34.17** | 2026-08-09 | **ASR 3.0 안정화 및 데이터 신뢰성 확보**: 주관적 진단(Diagnosis)에서 팩트 기반 스캔(Scan)으로 리포트 철학 전면 개편. 6단계 MRI 논리 흐름으로 레이아웃 재편. Impact Files 산출 시 Top 50 컷오프를 제거하고 전체 엣지를 집계하여 정확도 복원. `isGhost` 메타데이터 의존성 복구 및 Webview 로컬 파일 절대 경로 바인딩 버그 수정. |
| **v0.3.33.1_fix2** | 2026-07-20 | **Layout Engine 독립성 확보 및 초거대 스케일 성능 최적화**: 레이아웃 계산 로직이 가시성 상태(`cluster.collapsed`)에 오염되어 좌표계가 붕괴되는 치명적인 버그를 수정하여 Layout Graph와 Visible Graph를 완벽히 분리했습니다. `drawClusters` 및 `aggregateEdges` 구간의 O(N*C) 순회 병목을 O(1) 인덱스 매핑으로 파괴하여 렌더링 준비 시간을 1,830ms에서 5ms로 단축(약 366배 향상)했습니다. **VSCODE-main** 및 **리눅스 커널(Linux Kernel 72 rc3)** 수준의 초거대 모노레포를 대상으로 테스트를 성공적으로 완료했습니다. |
| **v0.3.33.1_fix** | 2026-07-16 | **Render Virtualization & Pipeline Repair**: VSCode-main과 같은 거대 모노레포 환경에서 엣지 수가 50,000개를 초과할 경우 렌더링 파이프라인 전체가 즉시 강제 종료(Abort)되던 하드코딩된 방어 로직을 제거했습니다. 이제 Spatial Hashing 기반 컬링으로 무사히 렌더링을 시도합니다. `LINES (No Badges)` 엣지 가시성 모드를 복구하고, 렌더러 심층부(`[EDGE_STATS]`, `[ARC_DRAW]`)에 핵심 텔레메트리 프로브를 주입하여 LOD 동작을 4단계로 추적할 수 있도록 개선했습니다. 또한 빈 디렉토리의 과도한 패딩을 제거하여 클러스터 거대화(Bloat) 버그를 수정했습니다. |
| **v0.3.33.1** | 2026-07-15 | **심미성 및 LOD 최적화**: "Roots Only(루트만 표시)" 모드에서 최상위 프로젝트 폴더만 통째로 닫혀버려 242개의 하위(Continent) 폴더들이 전부 소멸하던 가시성 버그를 수정했습니다. 이제 Depth-1 대륙 레벨까지 올바르게 루트(Root)로 식별되어 깔끔하게 펼쳐진(Expanded) 상태로 구조를 조망할 수 있습니다. 거대 모노레포에서 엣지가 조기 소멸하는 문제를 해결하기 위해 3단계 엣지 LOD(FULL/CLUSTER/NONE)를 도입했습니다. 트랙패드로 줌인/아웃 시 화면이 급격히 확대되는 현미경(Microscope) 효과를 비선형 DeltaY 민감도 로직으로 해결했습니다. |
| **v0.3.33** | 2026-07-14 | **클러스터 계층 및 드래그 로직 개편**: 기존의 고립된 노드 드래그 방식에서 벗어나, 상위 클러스터 드래그 시 소속된 모든 하위 클러스터와 노드들이 재귀적으로 함께 이동하도록 단일 경로(`draggingCluster`)로 통합했습니다. 클러스터 가시성 패널에 3개의 퀵 액션 버튼(`모든 클러스터 -`, `루트만 보기`, `모든 클러스터 +`)을 추가하여 대규모 구조의 시야를 빠르게 제어할 수 있습니다. 또한 깊이(Depth) 기반 우선순위를 적용한 히트 감지(`getClusterHeaderAt`)를 통해 중첩된 환경에서도 부모 클러스터가 정확히 선택되도록 개선했습니다. |
| **v0.3.32.4** | 2026-07-05 | **UX 및 가시성 옵션 개선**: 클러스터 가시성 패널에 하위 폴더 누적 카운트 기능 및 가시성 연쇄 동기화(Cascade)를 적용했습니다. REVEAL 기능의 실시간 좌표 추적 버그를 수정하고, 원격 접속 클라이언트의 클러스터 네임스페이스를 `👤 계정명` 형태로 완벽 격리했습니다. 또한 초기화(Reset State) 기능 작동 시 발생하던 메모리 누수를 해결했습니다. |
| **v0.3.32.2** | 2026-06-29 | **수동 노드 삭제 동기화 및 아키텍처 물리엔진 오류 수정**: 수동 생성 제네릭 노드의 삭제 동기화 실패(절대/상대 경로 조합 오류)를 해결했습니다. `EXTERNAL_PACKAGES` 화이트리스트를 7개 언어 100여 개 주요 라이브러리로 대폭 확장하여 허위 Ghost 오류를 박멸했습니다. 정규식을 고도화해 `[SYNAPSE_NETWORK_LINK]` 원격 통신 의존성을 정확히 파싱하고 `cluster_ghost_network_remote` 클러스터로 묶어냈습니다. 물리 엔진에서 누락되던 루트(Unclustered) 파일 노드를 위해 가상의 `📁 Root` 클러스터를 주입하여, 좌표 `(0,0)`의 무한 겹침 착시 버그를 고쳤습니다. UI 워크스페이스 상태 저장 시 발생하던 JSON 직렬화 스키마 검증기 오작동(False-positive)도 예외 처리했습니다. |
| **v0.3.32.1** | 2026-06-27 | **크로스-네트워크 추적 및 시맨틱 순서도 도입**: 순서도의 렌더링 품질을 크게 개선했습니다(단일 패스 Barycenter 정렬로 엣지 교차 최소화, 붉은 점선 백엣지 시각화). `[SYNAPSE_NETWORK_LINK]` 매크로를 도입하여 언어의 문법 한계를 넘은 명시적 크로스-프로젝트 의존성 파서를 구현했습니다. 로컬 노드와 원격 클라이언트 노드를 정확히 식별(IFF 로직)하여 렌더링 오류를 수정하고, Harvest를 통한 분산 아키텍처 DAG 병합을 순서도 뷰에서 완벽하게 증명했습니다. |
| **v0.3.32** | 2026-06-26 | **협업 노드 가시성 복구**: 클라이언트 노드 전체가 `!isGhost` 필터에 걸려 순서도에서 증발하던 버그를 100% 수정했습니다. `debug`/`survival`/`flow` 단계 전반에 걸쳐 분열되었던 클라이언트 식별 필터를 하나로 통일했습니다. 클라이언트 연결 시 `buildFlow()` 엔진이 무음 크래시를 일으키던 `reasons` 참조 오류를 패치했습니다. 기여 엔티티 그래프 Phase 0 (파일경로 + 유저ID 고유성 보장) 검증 완료. |
| **v0.3.31** | 2026-06-25 | **진단 안정화 및 관찰 가능성 강화**: `doc`/`file`/`folder` 타입 노드의 허위 Necrosis 경고 수정. Pressure 계산식을 `criticalIssues / totalNodes` 비율 기반으로 정규화. Ghost Cluster(`cluster_ghosts`, `doc_shelf`)를 의존성 힌트 대상에서 제외. `clientTimestamp` 기반 Stale 불투명도 시각화(Active/Stale/Offline) 추가. 툴팁에 `"[username] Updated Xm ago"` 표시. 클라이언트 크래시 후 디버깅 단서 보존을 위한 15분 Soft Disconnect 캐시 보존 구현. |
| **v0.3.30.2** | 2026-06-25 | **보안 검증 및 수확(Harvest) 안정화**: 6대 크리티컬 보안 위협(Path Traversal, 권한 우회, SSE 오염, 락 우회 등) 전면 차단 확인. 어드민 UI 포트 충돌 및 403 인증 오류 수정. 수확 실행 시 발생하던 `unshift` 에러를 방어하기 위해 레거시 배열 포맷의 `accounts.json` 및 `synapse_history.json` 파싱 역호환성 추가. |
| **v0.3.30** | 2026-06-22 | **하비스트(Harvest) 기반 협업 모델**: 세션 관리(Session), 안전한 SSH 마운트, 원격 레이어 프로젝션 기능이 포함된 대규모 아키텍처 갱신. Harvest 시스템 및 권한 계층 완벽 통합. |
| **v0.3.29** | 2026-06-06 | **클러스터 겹침 해소 및 External 레이어 수정**: FNV-1a 해시 기반 원형 배치(Initial Spread) + Mass 기반 Cluster Push-Apart 엔진 도입으로 클러스터/노드 겹침 해결. External 레이어 ON 시 External Ghosts 클러스터 박스가 보이지 않는 버그 수정. Align Architecture 시 클러스터 팽창 50% 감소(roleOffsets 절반 축소). |
| **v0.3.27** | 2026-05-28 | **데이터 동기화 탄력성 및 레이어 독립성**: 유령 엣지가 사라지는(`Edges: 0`) 치명적인 데이터 동기화 버그 해결. 스캔된 폴더와 커스텀 그룹화를 구조적 손상 없이 분리하는 UI 레이어 로직 강화. |
| **v0.3.26** | 2026-05-26 | **2D 엣지 검증 패치**: HTML5 Canvas API 컨텍스트에서 유효하지 않은 `[0, 0]` dash array Fallback으로 인해 2D 모드에서 실선 엣지가 렌더링되지 않는 버그 수정. |
| **v0.3.25** | 2026-05-25 | **클러스터 인식 로컬 정렬**: 아키텍처 정렬 시 전역 좌표 붕괴를 방지하기 위해 노드가 속한 클러스터의 중력 중심을 기준으로 정렬되도록 레이아웃 물리 엔진 리팩토링. |
| **v0.3.24** | 2026-05-24 | **RULES.md 내장 및 부트스트랩 강화**: 표준 DTR(동적 사고 라우팅) 및 강제 파일 투영 규칙을 부트스트랩 엔진에 깊게 내장하여 초기화 시 보안 및 설계 제약 조건을 기본으로 확립. |
| **v0.3.23** | 2026-05-02 | **하이브리드 블랙리스트 및 지능형 온보딩**: O(1) 경로 매칭 블랙리스트 시스템 구현. 즉시 예외 처리를 위한 탐색기 컨텍스트 메뉴 추가. 웹뷰 레이아웃 붕괴 문제 해결. |
| **v0.3.22.11** | 2026-04-22 | **상호작용 안정성 및 좌표 독립성**: 타임스탬프 가드 및 위치 영속성을 통한 노드 드래그 지터(Jitter) 해결. SSoT 레이어 전반의 절대 좌표계 통합. |
| **v0.3.22.10** | 2026-04-20 | **렌더링 일관성 및 정체성 바인딩(SSoT)**: 100% 데이터 일관성을 위한 전체 2D/3D 시각적 동기화 및 SSoT 기반 툴팁 정체성 바인딩. |
| **v0.3.21** | 2026-04-18 | **시각적 일관성 및 엣지 번들링**: 규칙(Convention) 전체 동기화, 베지어 곡선 흐름 통합 및 스냅샷 무결성을 위한 기억상실(Amnesia) 가드. |
| **v0.3.20** | 2026-04-17 | **Rust 영속성 및 엔진 강화**: Rust 지원을 위한 경로 기반 ID 도입, 물리적 안정성을 위한 속도 클램핑. |
| **v0.3.18** | 2026-04-17 | **진단 힌트 엔진**: 실시간 아키텍처 분석 (R1-R5), Zero-Unknown 의미론적 라벨링. |

---

## 📜 라이선스 및 작성자
이 프로젝트는 [GNU General Public License v3.0](LICENSE) 라이선스를 따릅니다.  
Created with 🧠 by [dogsinatas29](https://github.com/dogsinatas29)
