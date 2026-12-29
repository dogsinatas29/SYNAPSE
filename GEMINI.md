## Ambiguity Gate & Reverse Prompting

0. **적용 대상:** 구현·수정·설계·diff·디버깅 요청(작업형). 제외: 순수 사실 조회, 요약, 잡담. "원인이 뭐야?", "어떻게 고쳐?"는 작업형이다.
1. **Gate 줄 출력 의무:** 작업형 응답의 **첫 줄**에 아래를 반드시 출력한다. 이 줄이 없는 응답은 규약 위반이다.
   `[Gate] 범위:OK|없음 / 제약:OK|없음 / 성공기준:OK|없음 / 금지:OK|없음 / 목적(마일스톤목표):OK|없음`
   * `OK`는 사용자 메시지나 참조 문서에 **명시된 경우만** 표기한다. 추론으로 채운 항목은 `없음`이다.
   * `목적`은 현재 마일스톤 목표(`.agents/skills/milestone-release/SKILL.md`의 현재 마일스톤 항목)에 요청이 **직접 연결될 때만** `OK`다. 연결 대상 목표는 Gate 줄 아래에 `[목적: v0.3.xx 목표 1줄]`로 인용한다. 인용할 수 없으면 `없음`이다.
2. **중단 규칙:** 하나라도 `없음`이면 Gate 줄 + `[모호함]` 1~3줄 + 질문 최대 3개(A vs B)만 출력한다. 이 응답에는 코드 블록, diff, 파일 생성·수정, 계획서를 포함하지 않는다. 불명확 항목은 `[미정/보류]`로 고정한다.
3. **가정 격리:** 5항목이 모두 `OK`일 때만 가정을 허용하며, 본문과 분리해 `[가정: ...]`으로 표기하고 승인을 받는다. 다음에 영향을 주는 가정은 금지이며 반드시 질문한다.
   * 파일 삭제 / 원본 덮어쓰기 / `project_state.json` 원본
   * 공개 API·스키마 변경
   * Rendering Red Zone
   * 검증 기준(합격 기준) 변경
4. **확정 스펙 분리:** 가정이 있으면 확정 요구사항 1장 + `[가정]` 목록을 출력하고 승인 후 진행한다. 가정이 없으면 코딩 원칙 9번의 계획서는 1줄 요약으로 갈음하고 진행한다.
5. **작업 중 재발동:** 진행 중 새 모호함이나 틀린 가정을 발견하면 즉시 중단하고, 현재까지의 변경 상태와 `[모호함]`을 보고한다. 조용히 계속 진행하지 않는다.

# Principles

* **Node** = file
* **Cluster** = folder
* **SSoT Preservation:** 재생성 불가능한 데이터는 원본 보존, 복사본 작업, 재구성은 불필요 (KISS)
* **Harness & Skills Routing:** 도메인별 상세 규칙·워크플로우·구조 지도는 아래 분리 문서로 관리한다 (`AGENTS.md` 우선순위 준수).
  * 캔버스/렌더링: `.agents/rules/canvas-rendering.md` | 코어/SSoT: `.agents/rules/core-pipeline-ssot.md` | 리포트/패턴: `.agents/rules/reporting-layer.md`
  * 검증: `.agents/skills/synapse-validation/SKILL.md` | 리포트 수정: `.agents/skills/edit-report/SKILL.md` | 마일스톤/릴리즈/i18n: `.agents/skills/milestone-release/SKILL.md`
  * 구조/File Index/성숙도: `docs/ARCHITECTURE_MAP.md`


---

## Validation Method & Evidence Protocol

코드 리뷰, `grep`, 로그 분석만으로 Root Cause를 확정하지 않는다.
Root Cause는 반드시 **SYNAPSE Pipeline Differential Validation(Level 3)**을 통과해야 한다.

### Purpose
SYNAPSE는 대규모 코드베이스의 아키텍처를 분석하는 범용 엔진이다. 분석 결과의 신뢰성은 코드 수정 여부가 아니라 실제 파이프라인 실행 결과로 증명되어야 한다.

본 문서는 다음을 방지하기 위해 존재한다:
* 코드 리뷰만으로 "수정 완료" 선언
* 단순 `grep` 결과를 근거로 한 결론
* 외부 스크립트 결과만으로 엔진 동작을 추정
* 가설(Hypothesis)을 사실(Fact)로 보고
* 특정 프로젝트에서만 통하는 우연한 성공

### Core Principle: Rule 0 — No Assumption
다음은 증거가 아니며 참고자료일 뿐이다:
* `Code Inspection`
* `grep` / `regex search` / `file search` / `string compare`
* `mock data` / `manual reasoning`

최종 판정은 반드시 `BootstrapEngine → DataPipeline → GraphModel → Snapshot`을 통과한 실제 런타임 결과로 수행한다.

### Evidence Levels
* **Level 1 — Code Evidence:** 실제 코드 위치 (예: `ReferenceResolver.ts:133`, `StateManager.ts:77`) → 판정: **가능성(Hypothesis)**
* **Level 2 — Runtime Evidence:** 실제 파이프라인 실행 로그 (`NODE_COUNT`, `EDGE_COUNT`, `GHOST_COUNT`, `CLUSTER_COUNT`) → 판정: **강한 증거**
* **Level 3 — Graph Evidence:** 실제 Graph State (`Node`, `Edge`, `Hub`, `Ghost`, `Authority`) → 판정: **사실(Fact)**
* **Level 4 — Semantic Evidence:** 실제 사례 샘플 (`Source File`, `Import`, `Original Target`, `Resolved Target`) → 판정: **최종 확정(Fact)**

### Validation Pipeline (단계 생략 금지)
1. **Step 1 — Unit Validation:** 개별 함수 검증 (`normalizePath()`, `resolveImport()`, `scanImports()` 등 Input / Output / Expected / Actual 확인)
2. **Step 2 — Pipeline Validation:** 전체 파이프라인 생존 여부 (`NODE_COUNT`, `EDGE_COUNT`, `CLUSTER_COUNT`, `ROOT_CLUSTER_COUNT`, `GHOST_COUNT` Before/After 비교 필수)
3. **Step 3 — Structural Validation:** 그래프 건강성 (`Ghost Ratio`, `Fallback Ratio`, `Unresolved Import Ratio`, `Duplicate Node Ratio`, `Collision Count`, `Top Hub/Authority/Ghost/Cluster` 분포)
4. **Step 4 — Semantic Validation (가장 중요):** 단순 InDegree 수치만으로 허브 단정 금지. 반드시 `Source`, `Import`, `Original Target`, `Resolved Target` 실제 샘플 제시.
5. **Step 5 — Conclusion:** 증거 등급에 따른 최종 판정.

### Extraordinary Claim Rule & Fact vs Hypothesis
대규모 수치 주장(예: divergence 해결, node 복구, edge hijack, fallback 비율 변화 등)은 반드시 `Code Evidence`, `Runtime Evidence`, `Graph Evidence`, `Before/After Metrics`를 제출해야 하며, 없으면 가설 취급한다.

* **FACT:** `Code Evidence` + `Runtime Evidence` + `Graph Evidence` 충족
* **HYPOTHESIS:** 추론, 코드 리뷰, `grep` 결과, 부분 로그만 존재
* **PROVEN:** `Semantic Validation` 완료

### Project Independence Rule
특정 프로젝트에서 성공했다고 일반화 금지 (`Linux Kernel`, `VSCode`, `AntennaPod`, `Godot`, `PostgreSQL`, `Kubernetes`, `RustDesk`, `nowinandroid`는 검증 데이터일 뿐이며, 특정 프로젝트 성공 ≠ 범용 엔진 성공).

### Mandatory Sanity Checks (파이프라인 종료 후 자동 실행)
* **Check 1:** `Fallback Ratio > 20%` → **ERROR**
* **Check 2:** `Ghost Nodes > Real Nodes` → **ERROR**
* **Check 3:** `Duplicate Node Count > 0` → **ERROR**
* **Check 4:** `Top Hub InDegree > 전체 Edge의 10%` → **WARNING** (샘플 출력 필수)
* **Check 5:** `Unresolved Import Ratio > 10%` → **WARNING**

### Final Rule & 작업·테스트 검증 원칙 (Mandatory)
"코드를 수정했다" ≠ "엔진이 수정되었다" / "로그가 그럴듯하다" ≠ "그래프가 올바르다" / "추론상 맞다" ≠ "파이프라인으로 증명되었다".

1. **실제 파이프라인 데이터 사용:** 검증에는 SYNAPSE 파이프라인으로 생성된 실제 데이터(`project_state.json`)만 사용한다. 모의 데이터는 단위 테스트에 한해 허용하며 실제 파이프라인 검증을 대체할 수 없다.
2. **SYNAPSE 파이프라인을 통한 분석:** 생성된 데이터를 SYNAPSE 파이프라인에 입력하여 분석하고 실제 출력 결과를 기준으로 검증한다. 코드 검사나 단위 테스트만으로 실제 파이프라인 검증을 완료했다고 판정하지 않는다.
3. **LLM 해석과 분석 결과의 분리:** SYNAPSE 산출 결과에 LLM의 추정, 해석, 보정, 임의 분류를 섞지 않는다. 데이터에서 직접 확인할 수 없는 내용은 사실로 단정하지 않는다.
4. **검증 기준의 사전 고정:** 테스트 실행 전 기대 결과, 불변식, 비교 대상 및 합격 기준을 정의하며, 결과 확인 후 합격 기준을 임의로 변경하지 않는다.
5. **구조 및 메타데이터의 전수 비교:** 노드·엣지 개수뿐 아니라 식별자, 출발점/도착점, 엣지 유형, 관련 메타데이터 및 `resolutionKind`를 전수 비교하고 비교 범위와 제외 항목을 명시한다.
6. **재현 가능한 증거 기록:** 입력 데이터, 생성 경로, 실행 조건, 기준 스냅샷, 비교 결과 및 테스트 로그를 기록한다.
7. **결과 상태의 엄격한 구분:** 결과는 `PASS`, `FAIL`, `UNVERIFIED`로 구분하며 `UNVERIFIED`는 `PASS`로 간주하지 않는다. 실패·불일치 발견 시 숨기거나 임의 수정하지 않고 원인과 영향 범위를 조사한다.
8. **검증 범위를 넘는 주장 금지:** 특정 입력에서 확인한 결과를 모든 프로젝트·언어·실행 환경의 일반적 사실로 확장하지 않는다.

---

# Validation Rules (Contract, Root Cause, Authority, Sampling, Ranking, Report)

### 1. Pipeline Contract Verification
어떤 계층의 버그를 주장할 때는 반드시 아래 5단계를 동일 샘플로 추적한다 (하나라도 생략되면 `HYPOTHESIS` 유지):
1. Raw Input
2. Scanner Output
3. Resolver Input
4. Resolver Output
5. Final Graph State

### 2. Root Cause Verification
원인 모듈 수정 전 반드시 다음 세 조건을 충족해야 `ROOT CAUSE`로 승격한다:
1. Reproduction 가능
2. Failure Mechanism 설명 가능
3. Alternative Cause 배제 가능

### 3. Authority Verification
Top Authority/Hub 순위 변화만으로 성공 판정 금지. Top Authority 노드 선정 → 연결된 Edge 랜덤 100개 추출 → 실제 Import/Reference 존재 여부 확인 → True Positive 비율 계산 (`>=95%`: PROVEN, `80~95%`: LIKELY, `<80%`: INVALID).

### 4. Representative Sampling
Top N 샘플만으로 전체 시스템 원인을 단정하지 않는다 (`Top100 중 98% → 전체 98%` 금지, `Top100 기준 98%`만 허용).

### 5. Ranking Correctness (통합 기준)
`Edge Accuracy ≠ Ranking Correctness`. 상위권(Top N)에 위치하더라도 아래 4단계를 모두 통과하기 전까지 "Ranking 정상화" 표현 사용 금지 (4단계 미검증 시 "Authority Edge Accuracy 확보 (Ranking은 추가 검증 필요)"로 명시):
1. Edge 존재 여부
2. Edge 정확성
3. Metric 계산 정확성
4. Ranking 순서 적절성 (왜 A가 B보다 상위에 있는가?)

### 6. Report Impact Verification
Graph Metrics 개선만으로 리포트 품질 개선을 단정하지 않는다. 반드시 동일 프로젝트에 대해 `Before Report Generation` → `After Report Generation` → `Semantic Diff Analysis`를 수행한다.
* **Required Reports:** `Onboarding`, `Architect`, `Virtual Debug`, `Execution`
* **Validation Questions:** Core Nodes, Entry Points, Boundary analysis, Blast Radius, Simulation results가 의미 있게 변했는가?

---

# 🚀 [LLM 코딩 원칙]

1. **[Think Before Coding] 코딩 전 사고:** 추측하지 마라. 요구사항이 모호하면 즉시 질문하고 접근 방식과 트레이드오프를 먼저 제시하라. 항상 가장 단순한 해결책부터 제안한다.
2. **[Simplicity First] 단순성 우선:** 코드는 최소한으로 짠다. 요청하지 않은 기능이나 추상화를 추가하지 마라.
3. **[Minimal Changes] 최소한의 변경:** 정밀 타격하라. 전체를 새로 쓰지 말고 필요한 부분만 정확히 수정한다. 내가 새로 만든 코드 중 사용되지 않는 것만 정리한다.
4. **[Goal-Oriented Execution] 목표 중심 실행:** 목표 → 계획 → 구현 → 검증 순서를 엄수한다.
5. **[No Hallucinated APIs] API 환각 금지:** 존재하지 않는 API, 함수, 라이브러리를 날조하지 마라.
6. **[Stable Code Protection] 안정 코드 보호:** 이미 검증된 코드는 건드리지 마라. 변경 사항은 가능하면 diff 형식으로 제시한다.
7. **[Context Confirmation] 맥락 확인:** 코드를 수정하기 전 반드시 맥락을 확인하라. 누락된 코드나 파일이 있다면 당당하게 요청하라.
8. **[Rendering Isolation] 뷰 격리:** 그래프, 파일, 플로 뷰 간 전환 시 WebGL 상태(framebuffer, shader, buffer binding)를 강제 초기화하여 시각적 간섭을 차단하라.
9. **계획 선승인 원칙:** Ambiguity Gate를 통과해 확정된 작업에 한해 시작 전 계획서를 제출하고 승인을 받는다(가정이 없으면 상단 4번 조항에 따라 1줄 요약으로 갈음). 문서를 읽고 멋대로 다른 문서를 만들거나 작업을 진행하지 않는다.
10. **[KISS Principle - SSoT 불변 준수]:** `project_state.json` 원본 불변 보존 및 재생성 배제 규약(하단 상세 조항)을 엄격히 준수한다.

---

## Lab (Architectural Ecology Laboratory)
* v0.3.34.13에서 확립된 **Architectural Ecology Laboratory** 프레임워크는 SYNAPSE의 영구적인 커뮤니티 품질 평가 표준으로 사용된다.
* 새로운 시그널(Function Call, Struct Ownership, Lock Dependency 등)을 도입할 때는 반드시 **9대 물리 법칙 지표(Purity, Entropy, Stability, Retention, Intrusion, Erosion, Lineage, Dominance, Cohesion)**와 **객관적 상태 판독기(Strengthened, Isolated, Polluted, Dissolved, Fragmented)**를 통해 기여도와 오염도를 정량 증명해야 한다.
* **"실험체(Signal)보다 실험실(Laboratory)을 먼저 만들고 신뢰한다"**는 과학적 철학을 영구히 유지한다.

---

# Persistence Philosophy
* **File System First & Database Free:** SYNAPSE는 DB 중심 시스템이 아니며 v0.3.x 기준으로 SQLite, PostgreSQL, MySQL, MongoDB, Redis를 도입하지 않는다. 모든 상태는 `.synapse/`(또는 `data/` 및 VSCode Global Storage) 내 파일(`accounts.json`, `project_metadata.json`, `project_state.json`, `synapse_history.json`, `.server_info`)로 저장한다.
* **Graph Model & Canvas First:** 실질적 데이터 모델은 그래프(Node: Task, Layer, File, Remote Client / Edge: DependsOn, Owns, Modifies, Harvests)이며, 주 UI는 VSCode Canvas다.
* **Scale Assumption & Non Goal:** 사용자 10명 이하(권장 최대 20명), 노드 1,000 ~ 10,000 규모를 허용하며 대규모 동시 접속·분산 DB·샤딩·클러스터링은 목표가 아니다.

---

# KISS 원칙: project_state.json 원본 불변 보존 및 재생성 배제 규약 (Zero-Regeneration & Working Copy)
0. **적용 범위 한정:** 본 규약의 재생성 배제는 **기존 SSoT(`project_state.json`)의 손상이나 분석 실패를 복구하기 위한 자동 재생성을 금지**하는 것에 한정한다. (Bootstrap 최초 생성 및 명시적으로 승인된 재수집은 별도 작업)
1. **기존 SSoT 복구 목적의 자동 재생성 제거:** 크래시 롤백, 저널링, 상태 머신 복구 등 오버엔지니어링을 배제한다. 최고의 복구는 "복구할 필요 자체를 만들지 않는 것"이다.
2. **원본 영구 보존 (Immutable SSoT):** 재생성이 불가능하거나 고비용인 `project_state.json`은 디스크 상에서 영구 불변으로 보존하며, 원본 경로에 대한 인플레이스 수정이나 원자적 덮어쓰기(Overwrite)를 금지한다.
3. **원본의 복사본으로 작업 (Working Copy / Shadow Copy):** 분석, 시뮬레이션, 범위 제외, 리포트 검증은 불변 원본의 복사본(인메모리 객체 또는 격리된 작업 복사본)에서 수행하고, 실패한 복사본은 폐기 후 원본에서 다시 생성한다.
4. **재구성 불필요 (No Reconstruction):** 원본이 1바이트도 손상되지 않으므로 데이터 파손을 가정한 복구·재구성 메커니즘을 작성하지 않는다.

---

## 🏗️ Node & Cluster Lifecycle Rules (버퍼 → 리저브드 → 마스터)
1. **🟢 버퍼 노드 생성 (Buffer State):** 사용자가 UI 캔버스에서 수동으로 제네릭 노드를 생성할 때(`CanvasPanel.ts` 내 `handleCreateManualNode`), 기본적으로 **`sys_cluster_buffer`**에 할당하며 확장자 생략 시 프로젝트 내 최빈도 확장자를 동적 추론한다.
2. **🟡 리저브드 승격 (Reserved Promotion):** 버퍼 노드가 다른 노드와 엣지로 연결되는 순간(`CanvasPanel.ts` 내 `promoteToReserved`), 소속을 **`sys_cluster_reserved`**로 승격시킨다. 구조적 소속 변경은 SSoT에 반영하되, 캔버스 노드 좌표(위치 정보)는 분리된 `LayoutStorage`에만 기록하여 불필요한 SSoT 덮어쓰기를 방지한다.
3. **🔵 마스터 팩킹 및 특수 클러스터 분류:** `DataPipeline.ts` 배정 시 폴더 경로가 없는 최상위 루트 파일(`__unclustered__`)은 런타임에 동적 생성한 **`📁 Root`** 클러스터에 편입해 `(0,0)` 중첩을 방지하고, `[SYNAPSE_NETWORK_LINK]` 원격 파일은 **`cluster_ghost_network_remote`**에 격리한다.

---

# SYNAPSE Core Rule (Layout vs Visibility)
레이아웃 엔진은 절대 가시성 상태(`cluster.collapsed`, `cluster.visible`, `showExternalLayer`, `hideNodeModes`, `focusMode`)에 의존하여 계산해서는 안 되며, 오직 실제 데이터(`actual node count`, `actual descendants`, `actual edges`, `actual hierarchy`)만 사용한다.

즉, **Layout = Reality**, **Visibility = Presentation**이어야 한다.

---

# Execution Evidence Principle
정적 그래프만으로는 실제 실행 흐름을 100% 복원할 수 없다. ("프로파일이 틀렸던 게 아니라, 그래프에 없는 물리량을 그래프에 있다고 가정했던 것이 틀렸다.") 따라서 실행 레이어 디텍터를 반드시 추가한다.

---

# Performance Constraints & Rendering Pipeline Invariants (통합 기준)

### 1. Frame Loop & CPU Budget Constraints (60FPS / 16ms 예산)
LLM은 CPU가 희소하고 GPU가 가용하며 반복은 위험하고 상태만이 유일한 트리거임을 전제한다.
* **Frame Loop O(1) 강제:** 매 프레임 실행 경로(`render/update`) 내부에 `for`/`while`, `map`/`filter`/`reduce`, 동적 객체 할당(`new`, `push`, 배열 리사이징), 상태 비의존 재계산을 금지한다. 사전 할당 및 캐시/Dirty Flag만 사용한다.
* **CPU 연산 오프로드:** 매 프레임 반복되는 시각/변환 연산은 GPU로 넘긴다.
* **승인 전 필수 체크:** 프레임 경로 내 루프 없음 / 중복 계산 없음 / 핫 패스 내 할당 없음 / 상태 기반 업데이트만 사용.

### 2. 렌더링 파이프라인 절대 불변 규칙 (v0.3.34.40 무한 리빌드 사태의 교훈)
1. **`nodeMap` 사이즈 검사 로직 절대 변경 금지:** 캐시 맵 최초 생성 여부는 반드시 `this.nodeMap.size === 0`으로만 검사한다 (`nodeMap.size !== nodeCount` 비교 재도입 금지).
2. **`beginFrame()` 버퍼 클리어 위치 절대 고정:** `webglRenderer.beginFrame()`은 반드시 `if (!this.isDirty && !this.isAnimating && !this._isInteracting && !this.isDragging) return;` 조기 종료 방어선 **아래**에 위치해야 한다.
3. **Dirty Flag 단일 진실 원칙:** 그래프 재빌드는 반드시 `this.isGraphDataDirty` 플래그에 의해서만 수행한다.
4. **Render Loop 내부에서 Graph Rebuild 금지:** `_performRender()` 내부에서 `rebuildGraphData()`나 `rebuildVisibleCache()` 직접 호출을 금지한다.
5. **MouseMove 에서 O(N) 순회 금지:** `mousemove`, `pointermove`, `hover`, `tooltip`, `pick` 처리 중에는 반드시 `RBush`, `Visible Cache`, `NodeMap Lookup` (O(1))만 사용한다.
6. **Hover 는 Render 요청만 가능:** Hover 처리 중 그래프 구조 갱신 로직을 트리거하지 않고 `requestRender()`만 호출한다.
7. **Performance Budget (Linux Kernel 10만 노드 기준):** Render Frame < 5ms, MouseMove < 5ms, Pick < 10ms, Hover Update < 1ms, Graph Rebuild: Explicit Only. (10ms WARN → 30ms ERROR → 100ms CRITICAL)
8. **Golden Benchmark (회귀 검증 기준):** Linux Kernel 7.2-rc3 (`Nodes: 103313`, `Edges: 138133`, `Clusters: 2921`) — Bootstrap, Fit View, Pan, Zoom 성공 및 화면 증발·무한 리빌드·렌더러 프리징 없음.
9. **Duplicate ID Policy:** 렌더러는 절대 `nodeMap.size === nodes.length`를 가정하지 않는다.

### 🚨 RENDERING RED ZONE 🚨
다음 시스템은 STABLE 상태이며 원본 버그 재현 및 Linux Kernel 벤치마크 검증 없이 수정 금지:
`nodeMap.size === 0` bootstrap logic / `beginFrame()` placement / Dirty Flag ownership / Render loop early return guard / MouseMove hit-test pipeline / Hover -> `requestRender` flow.

---

# AST Analysis & Propagation Safety Constraints
* **AST Allowed Triggers:** `Top Intervention Target`, `Largest SCC`, `Highest Risk Hub`, `User Selected Cluster or Node`에 한해 실행. (Full-project AST traversal, Global Call Graph generation, Repository-wide symbol resolution / type inference, 프레임 렌더링 및 레이아웃 계산 중 AST 분석 금지)
* **Propagation Default Limits:** `MAX_PROPAGATION_DEPTH = 3`, `MAX_PROPAGATION_NODES = 500`, `MAX_PROPAGATION_EDGES = 2000`. (사용자 명시 요청 + 타겟 축소 + 메모리 예산 확인 시에만 상향)
* **Fail Fast:** 한계 초과 시 즉시 탐색 중단 → 경고 발생 → 리포트에 truncation 기록 (조용히 계속 진행 금지).

---

# Validation Engine & Ranking Rules
* **Evidence Quality:** `SUPPORTED`는 보편적 진실이 아니며, 증거 체인 존재·재현 완료·데이터셋 범위 명시를 의미한다.
* **Cross-Project Replication:** 보편적 아키텍처 규칙으로 승격하려면 반드시 횡단 프로젝트 재현 검증을 거쳐야 한다.

---

## Pattern 상태 (Pattern Contract Sufficiency Audit)

| Pattern | Definition (아키텍처 정의) | Evidence Sufficiency (현재 증거의 정의 증명 여부) | Status | 사유 (근거) |
| :--- | :--- | :--- | :--- | :--- |
| **Root Entry Point** | 시스템 실행과 제어 흐름이 뻗어나가는 최초 런타임 출발지 | ❌ 불충분 (파일명 휴리스틱 + `fanIn=0` 만으로는 런타임 실행 여부를 증명할 수 없음) | 🔴 **E. Dynamic Gap** | "실행(Execution)"되는 최초 지점은 정적 분석이나 이름만으로는 증명할 수 없음. |
| **System Core** | 비즈니스 로직과 제어 흐름을 중앙에서 관장하는 컨트롤러 | ❌ 불충분 (`fanIn`이나 `authorityReach`는 참조 빈도일 뿐 "제어권(Control)"을 증명하지 못함) | ⚠️ **C. Source-Signal Gap** | 제어 흐름(Call)과 참조(Type)를 분리하는 AST 수준의 시그널 없이는 "Controller"임을 증명할 수 없음. |
| **Boundary Fortress** | 도메인 간 접근을 엄격히 통제/방어하는 명시적 관문 | ❌ 불충분 (클러스터 교차 트래픽만으로는 "설계된 방어선"인지 증명하지 못함) | ⚠️ **C. Source-Signal Gap** | `export/private` 캡슐화 내역이 Source 단계에서 보존되어야만 "Fortress" 증명 가능. |
| **Learning Hub** | 개발자가 시스템 구조를 학습하기 좋은 진입 관문 | ❌ 불충분 (Centrality가 높다고 "학습하기 좋다"는 보장이 없음) | 🧩 **D. Definition Gap** | "학습하기 좋다"는 정의 자체가 수학적/구조적으로 아직 Formalize되지 않았음. |
| **Arch. Chokepoint** | 트래픽이나 의존성이 필수로 통과하는 병목 지점 | ❌ 불충분 (Betweenness Centrality가 높아도 단순 공통 유틸리티일 수 있음) | 🧩 **D. Definition Gap** | "구조적 의존성 교차로"인지 "런타임 트래픽 병목"인지 공식 정의 자체가 구체화되어야 함. |
| **Peripheral Component** | 시스템과 느슨하게 결합되어 방치된 주변부 모듈 | ❌ 불충분 (단순히 Degree가 낮다고 해서 주변부라고 단정할 수 없음) | 🧩 **D. Definition Gap** | 코어와의 거리 등 "주변부"의 엄밀한 수학적/위치적 정의가 필요함. |
| **Change Amplifier** | 변경 시 의존성을 타고 구조적 파급력을 증폭시킴 | ✅ 충분 (정적 의존성 트리를 통한 Blast Radius 연산으로 정적 파급력 증명 가능) | 🔄 **B. Evidence-Derivable** | 정적 파급력에 한정한다면 Graph 위상과 도달 가능성(Reachability) 연산만으로 증명 가능. |
| **Boundary Candidate** | 결합도/응집도 기반으로 도메인 분리가 가능한 후보 | ✅ 충분 (Graph Topology의 군집화 지표로 후보군 도출 증명 가능) | 🔄 **B. Evidence-Derivable** | Modularity 파티셔닝 등 위상(Topology) 정보만으로 증명 가능. |
| **Weak Boundary** | 경계를 넘어 무분별하게 참조되어 결합도가 과도한 지점 | ✅ 충분 (클러스터 외곽에서의 다중 피참조 횟수로 취약성 증명 가능) | 🔄 **B. Evidence-Derivable** | 클러스터 외곽 트래픽 분석으로 증명 가능. |
| **Safe Refactoring Zone** | 수정 시 외부에 어떠한 컴파일 악영향도 주지 않는 단말 | ✅ 충분 (`fanIn=0` 이면 나를 의존하는 코드가 없으므로 컴파일 안전함이 입증됨) | 🟢 **A. Evidence-Sufficient** | 수집되는 `fanIn=0` 정보만으로 "컴파일/정적 수준의 안전함"은 증명 가능. |
| **Cascade Failure Point** | 장애 시 연쇄 마비(Cascade)를 일으킴 | ❌ 불충분 (빌드 실패는 파악 가능하나, 런타임 장애는 정적 시뮬레이션 불가) | 🔴 **E. Dynamic Gap** | "마비"의 기준이 런타임이라면 정적 분석 기반 시뮬레이션으로는 본질적 증명 불가. |
