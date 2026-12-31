# SYNAPSE Architecture Map & Reference Index

> **용도:** 본 문서는 코딩/검증 규칙(Rule)이 아닌 **프로젝트 구조 파악 및 맥락 확인용 참조 지도(Reference Map)**입니다.  
> **원칙:** 수정 작업 전 파일 위치와 상태를 확인할 때 참조하며, 코어 헌법(`GEMINI.md`)의 Context Confirmation 원칙을 지원합니다.  
> **기준 워킹 트리:** `v0.3.34.79` Phase 1 완료 시점 (`2026-12-31`, 소스·분석 계약 교차 검증 PASS; `dist/` 재빌드·Extension Host·VSIX 및 Phase 2는 별도 승인 대기)

---

## 1. SYNAPSE 성숙도 레벨 및 아키텍처 계층 (`v0.3.34.78 ~ v0.3.34.79 Phase 1`)

### 1.1 4-계층 아키텍처 (Immutable SSoT → Canonical Input → Independent Validation → Contract Reporting)
SYNAPSE는 원본 `project_state.json` 불변 보존과 결정론적 증거 계보를 기반으로 4개 계층을 엄격히 분리합니다.

* **Layer 1 — Immutable SSoT & Scanning (`BootstrapEngine`, `DataPipeline`, `*Scanner`, `EdgeBuilder`, `GraphCoverageLedger`):**
  * 파일 시스템과 그래프를 단일 진실의 원천(SSoT, DB-Free)으로 삼으며, 스캔 단계에서 엣지 상한 절단 없이 다중 언어 의존성과 `GraphCoverageLedger`를 수집합니다.
  * 캔버스 좌표(`LayoutStorage`)와 사용자 오버레이(`UserGraphStorage`)는 `project_state.json`과 물리적으로 분리 저장합니다.
* **Layer 2 — Canonical Analysis Input & Integrity (`CanonicalAnalysisInputBuilder`, `AxisA*Contract`, `SimulationIntegrityContract`):**
  * 불변 원본 SSoT를 손실 없이 복제·정규화해 `canonicalHashVersion: 2` (`analysisGraphSha256`)와 동결 스냅샷(`CanonicalAnalysisSnapshot`)을 생성합니다.
  * 노드 4-집합(`N_cls`, `N_pol`, `N_eff`, `N_out`)과 엣지 5-집합(Priority 1~5, `unexplainedDropCount = 0`), R1 사유별 분해(`MIXED_ENDPOINTS`, `mixedPolicies`), R5 빈 클러스터 배타 3분류(`emptyScopeClusterBreakdown`)를 강제합니다.
* **Layer 3 — Independent Validation Tier (`ValidationEngine`, `VirtualDebugger`, `BoundaryGraphBuilder`, `BetweennessProvider`, `PatternDetectors`):**
  * `ValidationEngine`은 독립 Webpack 번들(`dist/validation/ValidationEngine.js`)로 빌드되어 VS Code Extension Host와 분리된 Worker 스레드에서 실행됩니다(`v0.3.34.78` Linux Kernel 3축 실증 완료).
  * `ValidationContext` / `SimulationContext`가 증거 계보(`runId`, `projectSnapshotIdentity`, `analysisInputIdentity`, `trustStatus = CONTRACT_VALIDATED`)를 Fail-Closed로 검증합니다.
* **Layer 4 — Contract-Aligned Reporting (`ReportContract`, `FindingReportAdapter`, `InsightEngine`, `ReportBundleGenerator`, `EvidenceViewerBuilder`):**
  * `ReportContract.allowedEvidence`를 Markdown(`ARCHITECT_REPORT`, `ONBOARDING_REPORT`, `SIMULATION_DEBUG`)과 HTML(`EVIDENCE_VIEWER.html`)의 단일 출력 계약(SSoT)으로 사용합니다(`v0.3.34.79` Phase 1 완료).
  * A1(정적 팬인·`unitOrigin` 구분), A2(실제 내부 `edgeTypeCounts` 분리), A3(outbound-only `isolationRatio` 및 `inboundEdges` 분리), A5(정적 Betweenness 2단계 가중치·`clusterScore` 단일화·R2 독립성)의 지표-의미 정합성을 보장합니다.
* **Evidence Flow 진화:**
  * Legacy: `Scanner → Graph → Report`
  * Intermediate (`v0.3.34.41+`): `Scanner → Graph → Validation Study → Validation Claim → Report`
  * Current (`v0.3.34.78 ~ v0.3.34.79 Phase 1`): `Immutable SSoT → CanonicalAnalysisInputBuilder (v2 Hash & 5-Set Accounting) → ValidationEngine (Worker) → ReportContract (Single SSoT) → 3 Reports + Evidence Viewer`

### 1.2 성숙도 레벨 (Maturity Levels)
* **Level 1:** Static Inventory (단순 정적 목록) ✅ 통과
* **Level 2:** Dependency Analysis (구조 관찰 및 원인 후보 제시) ✅ 통과
* **Level 3:** Architectural Diagnostics (반복 검증된 가설) ✅ 통과
* **Level 3.5+:** Canonical Evidence & Cross-Project Verified Contract (현재 상태) 📍
  * `v0.3.34.78`: 로컬 배포판 VSIX(`6.61 MiB`, `.js.map` 0개, SHA `d6387283...`) 기준 Linux Kernel `7.2-rc3` 및 Godot `godot-master` 실구동·Worker 3축 검증 완료.
  * `v0.3.34.79` Phase 1: Godot(`2,303`건) 및 Linux Kernel(`78,587 N / 734,682 E`, `22,544`건) 소스 파이프라인 교차 검증 PASS (기존 계산값·`analysisGraphSha256`·5-집합 수지 100% 보존 + A1~A5·R1/R5 계약 정합화 완료).
* **Level 4:** Universal Cross-Project Patterns (다수 생태계 횡단 일반화 패턴 — Linux/Godot 외 추가 생태계 확장 검증 진행 중)
* **Level 5:** Automated Decision Support (자동 리팩토링·런타임 안전성 증명 엔진 — 보류, AST/동적 시그널 6종 선행 필요)

> *현재 위치: 숙련된 엔지니어·아키텍트가 대규모 모노레포의 정적 의존성, 경계 교차점, 제외 회계 및 조사 우선순위를 감사 가능한 증거 기반으로 판단하는 데 신뢰할 수 있는 수준(Level 3.5+)이나, 실제 런타임 제어 흐름·리팩터링 안전성을 자동 판정하는 Level 5 엔진은 아닙니다.*

### 1.3 핵심 기술 부채 (Tech Debt Backlog — `v0.3.34.79` Phase 2 기준)
* [ ] **Onboarding / Architect 번들 중복 재생성 제거:** `PROJECTION_DISABLED` 상태로 인해 `Onboarding` 생성 시 `architect` 전체 번들이 재실행되는 병목 해소 (`ReportProjection` 활성화 또는 번들/`Run ID` 캐시 재사용).
* [ ] **`EvidenceViewerBuilder` 대량 카드 구조화 및 헤더 Coverage 고지:** Linux `11,000+` 카드 일괄 렌더링 개선(페이지네이션·지연 렌더링) 및 `GraphCoverageLedger`/Resolver 미해소율 리포트 헤더 반영.
* [ ] **`ReferenceResolver` 다중 Include 후보 우선순위 해소 (P1):** C/C++ 다중 Include 후보 충돌 및 `unresolved INCLUDE` 정밀도 개선.
* [ ] **운영 위생 정리:** `synapse_report/temp_target_state.json` 잔여물 정책, `1-Synapse.log` 대량 디버그 로그 게이팅, 레거시 `[VP-01/03/06]` 비교기와 Canonical 모집단 정합화.
* [ ] **Track B / Track D 감사:** O2 진입점 역전 원인 감사(`main/main.cpp`, `init/main.c`) 및 Windows 드라이브 루트·테스트 경로 정규식 계약 감사.
* [ ] **메모리·성능 후보 실측 심사:** 기본 OFF 4종(`I-01~03`, `I-06`) 실측·활성화 심사 및 Stage D-1 Linux 런타임 분산 계측.
* [ ] **장기 백로그 (Level 5 전제):** Cost/Risk Estimation Engine, `VSCodeProvider` LSP TODO 스텁, `GEMINI.md` Pattern Audit 6종(Dynamic/Source-Signal/Definition Gap) 해소를 위한 AST/동적 실행 시그널.

---

## 2. ROOT Structure (디렉터리 트리 및 산출물)
*Last Updated: `v0.3.34.79` Phase 1 Working Tree (`2026-12-31`)*

### 2.1 📂 Source Directory Tree (`v0.3.34.79` Phase 1 Working Tree)
*(참고: `.github/`, `assets/`, `mile_stone/`, `release_note/`, `resources/`는 최상위 디렉터리로 표시하며, 소스·규칙·스크립트·UI·루트 파일은 현재 워킹 트리 기준으로 전수 동기화했습니다.)*

```text
.
├── .agents
│   ├── rules
│   │   ├── canvas-rendering.md
│   │   ├── core-pipeline-ssot.md
│   │   └── reporting-layer.md
│   └── skills
│       ├── edit-report
│       │   └── SKILL.md
│       ├── milestone-release
│       │   └── SKILL.md
│       └── synapse-validation
│           └── SKILL.md
├── .github
├── assets
├── docs
│   ├── media
│   ├── ARCHITECTURE_MAP.md
│   └── determinism.md
├── mile_stone
├── release_note
├── resources
├── scripts
│   ├── debug
│   │   └── debug_entrypoint_detector.ts
│   ├── validation
│   │   ├── godot_phase_b_allow_ids.json
│   │   ├── phase_b_transformer.ts
│   │   ├── resolver_trace_audit.ts
│   │   ├── simulate_l3_differential.ts
│   │   ├── simulate_path_normalization.ts
│   │   ├── simulate_role_classification.ts
│   │   ├── verify_phase_c_filter_cleanup.ts
│   │   └── vscode_phase_b_allow_ids.json
│   ├── audit_extension_clusters.ts
│   ├── create-account.js
│   ├── extension_discovery_audit.ts
│   ├── run-validation-pipeline.ts
│   ├── run_reasoning_on_real_graph.ts
│   ├── test_architecture_dependency_audit.ts
│   ├── test_architecture_verification_26.ts
│   ├── test_architecture_verification_27.ts
│   ├── test_architecture_verification_28_29.ts
│   ├── test_architecture_verification_30.ts
│   ├── test_generate.ts
│   ├── test_local_header.ts
│   ├── test_local_header2.ts
│   ├── test_regression.ts
│   ├── test_scope_resolver.ts
│   ├── test_session_bug.ts
│   ├── update_project_state.ts
│   ├── verify_anomaly_collector.ts
│   ├── verify_atomic_ssot_replacement.ts
│   ├── verify_layout_storage.ts
│   ├── verify_o2_pipeline.ts
│   ├── verify_partial_match_members.ts
│   └── verify_user_graph_storage.ts
├── src
│   ├── analysis
│   │   └── hintEngine.ts
│   ├── bootstrap
│   │   └── BootstrapEngine.ts
│   ├── cli
│   │   ├── BatchRunner.ts
│   │   ├── ProjectAnalyzer.ts
│   │   ├── ReportVerifier.ts
│   │   ├── SummaryGenerator.ts
│   │   ├── ast_verification_engine.ts
│   │   ├── audit_evidence.ts
│   │   ├── audit_gate_g.ts
│   │   ├── audit_gate_i.ts
│   │   ├── audit_gate_j.ts
│   │   ├── audit_gate_k.ts
│   │   ├── audit_gate_l.ts
│   │   ├── audit_gate_m.ts
│   │   ├── audit_gate_n_series.ts
│   │   ├── audit_gate_o_series.ts
│   │   ├── audit_phase_12_2_5_coordination_audit.ts
│   │   ├── audit_phase_12_2_6_5_service_investigation.ts
│   │   ├── audit_phase_12_2_6_revalidation.ts
│   │   ├── audit_phase_12_3_determinism_and_regression.ts
│   │   ├── audit_phase_12_4_5_dossier.ts
│   │   ├── audit_phase_12_4_falsification.ts
│   │   ├── audit_phase_12_5_final_report.ts
│   │   ├── audit_phase_12_7_generalization.ts
│   │   ├── audit_phase_12_7_v2_discovery.ts
│   │   ├── audit_phase_12_7_v3_minimal_search.ts
│   │   ├── audit_phase_12_7_v4_hub_vs_authority.ts
│   │   ├── audit_phase_12_7_v5_essence.ts
│   │   ├── audit_phase_12_7_v6_constraint_falsification.ts
│   │   ├── audit_phase_12_7_v7_constraint_taxonomy.ts
│   │   ├── audit_phase_12_adversarial.ts
│   │   ├── audit_phase_12_known_truth.ts
│   │   ├── audit_phase_12_known_truth_vscode.ts
│   │   ├── audit_pipeline.ts
│   │   ├── b5_validation_layer.ts
│   │   ├── community_edge_audit.ts
│   │   ├── core_metrics_lab.ts
│   │   ├── generate_drift_report.ts
│   │   ├── generate_surgery_report.ts
│   │   ├── run_b5_bundle.ts
│   │   ├── run_census.ts
│   │   ├── run_placement_analysis.ts
│   │   ├── run_signal_census.ts
│   │   ├── run_stability_report.ts
│   │   ├── run_synapse_actual_census.ts
│   │   ├── signal_laboratory.ts
│   │   ├── stage_a5_validator.ts
│   │   ├── test_bundle_generator.ts
│   │   ├── test_entry_point.ts
│   │   ├── test_o2_generation.ts
│   │   ├── test_o2_lineage.ts
│   │   └── verify_determinism.ts
│   ├── core
│   │   ├── analysis
│   │   │   ├── aggregation
│   │   │   │   └── ReportAggregator.ts
│   │   │   ├── analyzers
│   │   │   │   ├── BoundaryAnalyzer.ts
│   │   │   │   ├── BoundaryGraphBuilder.ts
│   │   │   │   ├── BoundaryGuardAnalyzer.ts
│   │   │   │   ├── CycleAnalyzer.ts
│   │   │   │   ├── DeadEndAnalyzer.ts
│   │   │   │   ├── DependencyPressureAnalyzer.ts
│   │   │   │   ├── FractureAnalyzer.ts
│   │   │   │   ├── IsolatedNodeAnalyzer.ts
│   │   │   │   ├── NecrosisAnalyzer.ts
│   │   │   │   └── SchemaViolationAnalyzer.ts
│   │   │   ├── ast
│   │   │   │   └── AstSymbolResolver.ts
│   │   │   ├── intent
│   │   │   │   ├── ActionCandidate.ts
│   │   │   │   ├── ArchitectMapGenerator.ts
│   │   │   │   ├── ArchitectureActionGenerator.ts
│   │   │   │   ├── ConfidenceEngine.ts
│   │   │   │   ├── EvidenceAggregator.ts
│   │   │   │   ├── EvidenceIR.ts
│   │   │   │   ├── FindingGenerator.ts
│   │   │   │   ├── HtmlReportGenerator.ts
│   │   │   │   ├── IEvidenceProvider.ts
│   │   │   │   ├── IntentEdge.ts
│   │   │   │   ├── MarkdownExporter.ts
│   │   │   │   ├── ReasonedReportBundle.ts
│   │   │   │   ├── RegexProvider.ts
│   │   │   │   ├── ResolutionBaselineRegistry.ts
│   │   │   │   └── VSCodeProvider.ts
│   │   │   ├── patterns
│   │   │   │   ├── detectors
│   │   │   │   │   ├── ArchitecturalChokepointDetector.ts
│   │   │   │   │   ├── BoundaryPatternDetector.ts
│   │   │   │   │   ├── CascadeFailureDetector.ts
│   │   │   │   │   ├── ChangeAmplifierDetector.ts
│   │   │   │   │   ├── CrossBoundaryReferenceDetector.ts
│   │   │   │   │   ├── EntryPointDetector.ts
│   │   │   │   │   ├── MetricAccessDetector.ts
│   │   │   │   │   ├── OnboardingPatternDetector.ts
│   │   │   │   │   ├── SafeRefactoringZoneDetector.ts
│   │   │   │   │   ├── SystemCoreDetector.ts
│   │   │   │   │   └── VocabularyViolationDetector.ts
│   │   │   │   ├── DetectorContext.ts
│   │   │   │   ├── EvidenceItem.ts
│   │   │   │   ├── PatternDetector.ts
│   │   │   │   ├── PatternFinding.ts
│   │   │   │   ├── PatternId.ts
│   │   │   │   └── PatternRegistry.ts
│   │   │   ├── pipeline
│   │   │   │   ├── DetectorFactory.ts
│   │   │   │   ├── DiagnosticPipeline.ts
│   │   │   │   ├── DiagnosticTracer.ts
│   │   │   │   └── DiagnosticTypes.ts
│   │   │   ├── providers
│   │   │   │   ├── BetweennessProvider.ts
│   │   │   │   ├── CategoryClassifier.ts
│   │   │   │   └── ClusterAggregator.ts
│   │   │   ├── reasoning
│   │   │   │   ├── CommunityDetector.ts
│   │   │   │   ├── DependencyClassifier.ts
│   │   │   │   ├── InterventionEngine.ts
│   │   │   │   ├── ReasoningEngine.ts
│   │   │   │   ├── SmellDetector.ts
│   │   │   │   └── TarjanSCC.ts
│   │   │   ├── semantic
│   │   │   │   ├── ProjectContextDetector.ts
│   │   │   │   ├── SemanticClassifier.ts
│   │   │   │   └── SymbolResolver.ts
│   │   │   ├── ArchitectureAnalysisEngine.ts
│   │   │   ├── ArchitectureHeaderPolicy.ts
│   │   │   ├── AxisAContractBridge.ts
│   │   │   ├── AxisANodeClassificationContract.ts
│   │   │   ├── AxisASemanticsContract.ts
│   │   │   ├── AxisASplitLineageContract.ts
│   │   │   ├── CanonicalAnalysisInputBuilder.ts
│   │   │   ├── ClusterBridgeAnalyzer.ts
│   │   │   ├── ContractHeaderPolicy.ts
│   │   │   ├── GraphViewBuilder.ts
│   │   │   ├── InterventionSimulator.ts
│   │   │   ├── PlatformHeaderPolicy.ts
│   │   │   ├── ReportExporter.ts
│   │   │   ├── ScopeResolver.ts
│   │   │   ├── SemanticContext.ts
│   │   │   ├── TargetSelector.ts
│   │   │   └── types.ts
│   │   ├── benchmark
│   │   │   ├── BenchmarkGraphGenerator.ts
│   │   │   └── BenchmarkHarness.ts
│   │   ├── build
│   │   │   ├── BuildMetadataAdapter.ts
│   │   │   └── BuildMetadataTypes.ts
│   │   ├── canvas-engine
│   │   │   ├── CanvasEngine.ts
│   │   │   ├── Intent.ts
│   │   │   ├── PhaseGate.ts
│   │   │   ├── RenderProtocol.ts
│   │   │   ├── RuleEngine.ts
│   │   │   ├── ScenarioRunner.ts
│   │   │   ├── SpatialRuleBook.ts
│   │   │   ├── StateManager.ts
│   │   │   ├── ValidationHarness.ts
│   │   │   └── VisualRuleBook.ts
│   │   ├── collaboration
│   │   │   ├── AccountManager.ts
│   │   │   ├── ArchitectureIndexBuilder.ts
│   │   │   ├── BoundaryGuard.ts
│   │   │   ├── CollaborationTransport.ts
│   │   │   ├── CompareEngine.ts
│   │   │   ├── CompareProjection.ts
│   │   │   ├── EdgeGenerator.ts
│   │   │   ├── HarvestEngine.ts
│   │   │   ├── HarvestProjection.ts
│   │   │   ├── HarvestSessionManager.ts
│   │   │   ├── IdentityManager.ts
│   │   │   ├── MountManager.ts
│   │   │   ├── ReferenceVerifier.ts
│   │   │   ├── RemoteLayerProjector.ts
│   │   │   ├── RestCollaborationTransport.ts
│   │   │   ├── RuntimeInitializer.ts
│   │   │   └── SessionManager.ts
│   │   ├── ir
│   │   │   ├── evaluators
│   │   │   ├── generators
│   │   │   ├── models
│   │   │   ├── promoters
│   │   │   └── ArchitectureIrBuilder.ts
│   │   ├── layout
│   │   │   ├── LayoutStorage.ts
│   │   │   └── UserGraphStorage.ts
│   │   ├── metrology
│   │   │   ├── Reengineering
│   │   │   ├── Verification
│   │   │   ├── __tests__
│   │   │   ├── AgreementMatrixBuilder.ts
│   │   │   ├── AmplificationTracker.ts
│   │   │   ├── BenchmarkSnapshotter.ts
│   │   │   ├── BlindSpotMapper.ts
│   │   │   ├── CostProfiler.ts
│   │   │   ├── PropertyRegistry.ts
│   │   │   └── index.ts
│   │   ├── projection
│   │   │   ├── ProjectionLayer.ts
│   │   │   ├── RenderProjectionBuilder.ts
│   │   │   └── RuleStore.ts
│   │   ├── reasoning
│   │   │   ├── analysis
│   │   │   ├── analyzers
│   │   │   ├── answers
│   │   │   ├── builder
│   │   │   ├── builders
│   │   │   ├── evidence
│   │   │   ├── model
│   │   │   ├── ontology
│   │   │   ├── pipeline
│   │   │   ├── rules
│   │   │   ├── signal
│   │   │   ├── snapshot
│   │   │   └── ReasoningPipelineRunner.ts
│   │   ├── reporting
│   │   │   ├── ArchitectReportBuilder.ts
│   │   │   ├── BoundaryAnalysisReportBuilder.ts
│   │   │   ├── DomainBoundaryPolicy.ts
│   │   │   ├── EvidenceViewerBuilder.ts
│   │   │   ├── FindingReportAdapter.ts
│   │   │   ├── FrontierPartitioner.ts
│   │   │   ├── InsightEngine.ts
│   │   │   ├── OnboardingAnalyzer.ts
│   │   │   ├── OnboardingReportBuilder.ts
│   │   │   ├── ParetoFrontier.ts
│   │   │   ├── R3CallClassifier.ts
│   │   │   ├── ReportBundleGenerator.ts
│   │   │   ├── ReportContract.ts
│   │   │   ├── ReportProjection.ts
│   │   │   ├── RiskClassifier.ts
│   │   │   ├── RiskVectorBuilder.ts
│   │   │   ├── RootCauseAggregator.ts
│   │   │   ├── RootCauseAggregator.ts.patch
│   │   │   ├── SimulationIntegrityContract.ts
│   │   │   ├── ValidationRenderer.ts
│   │   │   └── types.ts
│   │   ├── resolvers
│   │   │   ├── LanguageResolver.ts
│   │   │   ├── TypeScriptResolver.ts
│   │   │   └── foo
│   │   ├── simulation
│   │   │   ├── evidence
│   │   │   ├── propagation
│   │   │   ├── scenario
│   │   │   ├── state
│   │   │   ├── SimulationBoundaryResolver.ts
│   │   │   ├── SimulationProjectionBuilder.ts
│   │   │   ├── SimulationScopeResolver.ts
│   │   │   ├── SimulationSession.ts
│   │   │   ├── SimulationSnapshot.ts
│   │   │   ├── SimulationTargetSelector.ts
│   │   │   ├── TopologyMutator.ts
│   │   │   └── TopologyOverlay.ts
│   │   ├── transaction
│   │   │   ├── CommitManager.ts
│   │   │   ├── ExecutionLayer.ts
│   │   │   ├── ProjectStateSerializer.ts
│   │   │   └── VerificationLayer.ts
│   │   ├── validation
│   │   │   ├── AccuracyBenchmark.ts
│   │   │   ├── ArchitectureAuditor.ts
│   │   │   ├── BaselineTruthDataset.ts
│   │   │   ├── ValidationContext.ts
│   │   │   ├── ValidationEngine.ts
│   │   │   └── ValidationReportBuilder.ts
│   │   ├── AiOrchestrator.ts
│   │   ├── AnomalyCollector.ts
│   │   ├── ArchitectureDSL.ts
│   │   ├── BillingManager.ts
│   │   ├── BlacklistOrchestrator.ts
│   │   ├── BoundsDiagnosticReporter.ts
│   │   ├── CDPManager.ts
│   │   ├── ClusterBuilder.ts
│   │   ├── ClusterHierarchy.ts
│   │   ├── CommandInterceptor.ts
│   │   ├── CommunityDetector.ts
│   │   ├── ConfigScanner.ts
│   │   ├── ControlSystem.ts
│   │   ├── CppScanner.ts
│   │   ├── DataPipeline.ts
│   │   ├── DatabaseEngine.ts
│   │   ├── DebuggerSystem.ts
│   │   ├── DiagnosticReporter.ts
│   │   ├── DirectChatScraper.ts
│   │   ├── DirectoryTreeBuilder.ts
│   │   ├── EdgeBuilder.ts
│   │   ├── EdgeCodeRefactorer.ts
│   │   ├── ExternalReferenceSemantics.ts
│   │   ├── FailurePropagator.ts
│   │   ├── FileScanner.ts
│   │   ├── FlowScanner.ts
│   │   ├── FlowchartGenerator.ts
│   │   ├── GeminiParser.ts
│   │   ├── GhostClassifier.ts
│   │   ├── GhostExpander.ts
│   │   ├── GhostPolicy.ts
│   │   ├── GoScanner.ts
│   │   ├── GraphAnalyzer.ts
│   │   ├── GraphCoverageLedger.ts
│   │   ├── GraphModel.ts
│   │   ├── GridSystem.ts
│   │   ├── JVMAuditor.ts
│   │   ├── JavaScanner.ts
│   │   ├── JsTsScanner.ts
│   │   ├── KotlinScanner.ts
│   │   ├── LayoutDiagnosticReporter.ts
│   │   ├── LayoutEngine.ts
│   │   ├── LogicAnalyzer.ts
│   │   ├── MarkdownScanner.ts
│   │   ├── NodeBuilder.ts
│   │   ├── PbSessionWatcher.ts
│   │   ├── PhaseManager.ts
│   │   ├── ProjectMetadata.ts
│   │   ├── PromptLogger.ts
│   │   ├── PythonScanner.ts
│   │   ├── ReferenceResolver.ts
│   │   ├── RendererCore.ts
│   │   ├── ReportExporter.ts
│   │   ├── RuleEngine.ts
│   │   ├── RustScanner.ts
│   │   ├── ScannerRegistry.ts
│   │   ├── ShellScanner.ts
│   │   ├── SnapshotSystem.ts
│   │   ├── SqlScanner.ts
│   │   ├── StateAuditPipeline.ts
│   │   ├── SymbolIndex.ts
│   │   ├── SynapseIgnore.ts
│   │   ├── TransitionGrammar.ts
│   │   ├── VirtualDebugger.ts
│   │   ├── VisibleGraphResolver.ts
│   │   ├── VscdbAdapter.ts
│   │   ├── WebviewInterceptor.ts
│   │   ├── filterSnapshot.ts
│   │   └── graphBuilder.ts
│   ├── explorer
│   │   └── ArchitectureExplorer.ts
│   ├── rust_checker
│   │   ├── mod.rs
│   │   ├── reporter.rs
│   │   └── state_checker.rs
│   ├── server
│   │   ├── register-vscode-mock.ts
│   │   ├── server.ts
│   │   ├── standalone.ts
│   │   └── vscode.ts
│   ├── test
│   │   ├── __mocks__
│   │   │   └── vscode.ts
│   │   ├── axis_a_pipeline_integration.test.ts
│   │   ├── axis_a_unit1_contracts.test.ts
│   │   ├── axis_a_unit2_contracts.test.ts
│   │   ├── axis_a_unit3_contracts.test.ts
│   │   ├── axis_b_contracts.test.ts
│   │   ├── axis_c_contracts.test.ts
│   │   ├── axis_d_d1_contracts.test.ts
│   │   ├── axis_d_d2_contracts.test.ts
│   │   ├── b1_2_user_graph_cow.test.ts
│   │   ├── diagnostic_log_policy.test.ts
│   │   ├── intervention_stability.test.ts
│   │   ├── p0_canonical_analysis_input.test.ts
│   │   ├── p0_graph_coverage_ledger.test.ts
│   │   ├── p1_1_render_projection.test.ts
│   │   ├── phase1_validation.test.ts
│   │   ├── phase1b_report_contract_alignment.test.ts
│   │   ├── phase2_validation.test.ts
│   │   ├── phase4_integration_boundary.test.ts
│   │   ├── phase9_product_integration.test.ts
│   │   ├── security_integration.test.ts
│   │   └── security_regression.test.ts
│   ├── types
│   │   ├── metrology.ts
│   │   └── schema.ts
│   ├── utils
│   │   ├── ChatExtractor.ts
│   │   ├── Logger.ts
│   │   ├── SensitiveInfoMasker.ts
│   │   ├── determinism.ts
│   │   ├── exclusionRules.ts
│   │   ├── hash_utils.ts
│   │   └── visualHints.ts
│   ├── vs
│   │   ├── base
│   │   ├── editor
│   │   ├── platform
│   │   ├── server
│   │   ├── sessions
│   │   └── workbench
│   ├── webview
│   │   └── CanvasPanel.ts
│   ├── cli.ts
│   ├── client.ts
│   ├── extension.ts
│   ├── main.ts
│   ├── test-webview.ts
│   └── verify_v0.3.10.ts
├── ui
│   ├── canvas-engine.js
│   ├── cluster-hierarchy.js
│   ├── engine-core.js
│   ├── i18n.js
│   ├── index.html
│   ├── rbush.js
│   ├── synapse-theme.js
│   └── webgl-renderer.js
├── .gitignore
├── .synapseignore
├── .vscodeignore
├── AGENTS.md
├── GEMINI.md
├── LICENSE
├── README.ko.md
├── README.md
├── RULES.md
├── build-guard.js
├── package-lock.json
├── package.json
├── robots.txt
├── synapse.config.json
├── tsconfig.json
└── webpack.config.js
```

### 2.2 🧪 Generated Artifacts, Runtime & Documentation Directories
런타임·빌드·문서 자산 디렉터리 (소스 코드 트리와 분리 관리):
* `dist/` — Webpack/TSC 빌드 산출물 (`1,041`개 파일, `v0.3.34.78` 동결 상태; 독립 Worker 번들 `dist/validation/ValidationEngine.js` 포함, 별도 승인 시에만 재빌드)
* `node_modules/` — NPM 패키지 의존성 (VSIX 패키징 시 `.vscodeignore` 허용 6개 패키지만 선별 포함)
* `synapse_data/` — 로컬 워크스페이스 실행 시 생성되는 불변 SSoT 및 메타데이터 (`project_state.json`, `layout.json`, `graph_coverage_ledger.*.json`)
* `synapse_report/` — 시냅스 정규 리포트 출력 (`surgery/ARCHITECT_REPORT.md`, `ONBOARDING_REPORT.md`, `SIMULATION_DEBUG.md`, `EVIDENCE_VIEWER.html`, `allFindings.json`, `simulation_evidence.json`)
* `assets/` — README 및 릴리즈 문서용 스크린샷·샘플 보고서 (`assets/0.3.34.78/{linux,godot}/` 8종 샘플 포함)
* `mile_stone/` & `release_note/` — 버전별 마일스톤 문서(`v0.3.34.78.md`, `v0.3.34.79.md`, `*_log.md`) 및 릴리즈 노트(`v0.3.34.78_release_notes.md`)
* `resources/` — 확장 아이콘, 노드/엣지 스타일 SVG·PNG, 버전별 스크린샷
* `scratch/` — 검증용 일회성 스크립트·러너·임시 덤프 (Git 제외)

---

## 3. File Index (파일별·폴더별 역할 및 상태 색인)

### 3.1 핵심 분석 입력·계약·리포트 계층 (`v0.3.34.78 ~ v0.3.34.79 Phase 1` 중점)

| 파일/폴더 경로 | 상태 | 주요 역할 및 기능 설명 |
| :--- | :--- | :--- |
| `src/core/analysis/CanonicalAnalysisInputBuilder.ts` | 🟢 Active (`v0.3.34.79` P1) | 불변 SSoT → `canonicalHashVersion: 2` 동결 스냅샷 생성, 4-집합 노드·5-집합 엣지 ID 회계(`unexplainedDropCount=0`), R1 사유별 분해(`MIXED_ENDPOINTS`, `mixedPolicies`), R5 빈 클러스터 배타 3분류(`emptyScopeClusterBreakdown`) |
| `src/core/analysis/AxisANodeClassificationContract.ts` | 🟢 Active (`v0.3.34.78`) | 원시 노드 6종 분류 계약(`REAL_FILE`, `EXCLUDED_GHOST`, `EXCLUDED_EXTERNAL_PACKAGE`, `EXCLUDED_SYNTHETIC`, `EXCLUDED_NON_FILE_SYMBOL`, `UNVERIFIED`) |
| `src/core/analysis/AxisASemanticsContract.ts` | 🟢 Active (`v0.3.34.78`) | 워크스페이스 경로 정규화, G2 구조 단위 식별 및 결정론적 정렬 계약 |
| `src/core/analysis/AxisAContractBridge.ts` / `AxisASplitLineageContract.ts` | 🟢 Active (`v0.3.34.78`) | Axis A 분류·분할 계보 브릿지 및 호환 계약 |
| `src/core/reporting/SimulationIntegrityContract.ts` | 🟢 Active (`v0.3.34.79` P1) | `simulation_evidence.json` v2 스키마·SHA-256 검증(`evaluateEvidenceTrust`), R1/R5 선택 필드 직렬화·재로드 보존 계약 |
| `src/core/reporting/ReportContract.ts` | 🟢 Active (`v0.3.34.79` P1) | A1~O2 리포트 지원 패턴, **MD/HTML 단일 `allowedEvidence` SSoT**, A5 `Structural Bridge Chokepoints (Static Betweenness)` 명칭·2단계 가중치·R2 독립성 및 A2/A3/A5 `scopeExclusions` 미적용 가이드 |
| `src/core/reporting/FindingReportAdapter.ts` | 🟢 Active (`v0.3.34.79` P1) | `ReportContract.allowedEvidence` 기반 정규 리포트 렌더링, `Record<string, number>` 결정론적 직렬화(`edgeTypeCounts`), 소수 3자리 포맷 통일, A1 `unitOrigin` 배지·A3 `inboundEdges`·A5 `clusterScore`/`aggregationAlpha` 출력 |
| `src/core/reporting/InsightEngine.ts` | 🟢 Active (`v0.3.34.79` P1) | Onboarding/Architect/Simulation 인사이트 생성 및 헤더 `Unexplained edge drops: 0`, `Exclusion Breakdown`(Classification / Filter B / 0-effective-node scope clusters) 렌더링 |
| `src/core/reporting/ReportBundleGenerator.ts` | 🟢 Active (`v0.3.34.79` P1) | 3대 정규 보고서(`ARCHITECT_REPORT`, `ONBOARDING_REPORT`, `SIMULATION_DEBUG`) 및 `EVIDENCE_VIEWER.html`/`allFindings.json` 번들 생성, `Scope Exclusion Accounting` 미적용(A2/A3/A5) 명시 |
| `src/core/reporting/ReportProjection.ts` | 🟡 Active (Flag OFF, P2 대상) | 보고서 프로젝션/세션 스토어 및 모집단 정합성 검증 모듈 (현재 `PROJECTION_DISABLED`; Phase 2에서 Onboarding 중복 재생성 제거 대상으로 검토) |
| `src/core/reporting/EvidenceViewerBuilder.ts` | 🟢 Active (`v0.3.34.79` P1) | `ReportContract.allowedEvidence` 기반 `EVIDENCE_VIEWER.html` 생성기 (Phase 2에서 대량 카드 페이지네이션·지연 렌더링 예정) |
| `src/core/reporting/DomainBoundaryPolicy.ts` / `R3CallClassifier.ts` | 🟢 Active (`v0.3.34.78`) | 도메인 경계 정책 및 R3 호출 분류 보조 모듈 |
| `src/core/reporting/BoundaryAnalysisReportBuilder.ts` | 🟡 Diagnostic | 정규 계약을 우회하는 디버그/진단용 덤프 빌더 (`REJECTED_CANDIDATE` 기록 용도) |
| `src/core/analysis/analyzers/BoundaryGraphBuilder.ts` | 🟢 Active (`v0.3.34.79` P1) | G2 경계 그래프 생성, `dependencyCount` 보존 + 실제 내부 `edgeTypeCounts` 비파괴 누적(미등록 문자열 원문 보존, 결측 시 `UNSPECIFIED`), Outbound/Inbound 엣지 분리 집계 |
| `src/core/analysis/analyzers/BoundaryAnalyzer.ts` | 🟢 Active (`v0.3.34.79` P1) | 경계 분석기; `edgeTypeCounts` 및 `inboundEdges` 메타데이터 전달 |
| `src/core/analysis/patterns/detectors/CrossBoundaryReferenceDetector.ts` | 🟢 Active (`v0.3.34.79` P1) | A2 모듈 접점 감지기; `dependencyCount` 순위 보존 + `edgeTypeCounts` 계약 메타데이터 노출 |
| `src/core/analysis/patterns/detectors/BoundaryPatternDetector.ts` | 🟢 Active (`v0.3.34.79` P1) | A3 구조적 경계 감지기; outbound-only `isolationRatio` 등급 보존 + `inboundEdges` 설명 및 노출 정합화 |
| `src/core/analysis/patterns/detectors/ArchitecturalChokepointDetector.ts` | 🟢 Active (`v0.3.34.79` P1) | A5 구조적 브리지 감지기; `PatternId.CONTROL_BRIDGE` 내부 키·`alpha=0.15` 수식 보존, `alphaScore` 완전 제거 및 `clusterScore` 단일화 |
| `src/core/analysis/patterns/detectors/SystemCoreDetector.ts` | 🟢 Active (`v0.3.34.79` P1) | A1 시스템 코어 감지기; P90·결정론적 정렬 보존, `unitOrigin` 분포 및 중복 제거된 `Selection Basis` 출력 |
| `src/core/analysis/patterns/detectors/EntryPointDetector.ts` | 🔒 Protected (`v0.3.34.78`) | O2 정적 의존성 루트 감지기 (`inDegree=0 && outDegree>0`, 동결 스냅샷 불변성 유지, `ScopeResolver` 연동) |
| `src/core/analysis/patterns/detectors/ChangeAmplifierDetector.ts` | 🟢 Active (`v0.3.34.78`) | E2 변경 증폭기 감지기; `ScopeResolver` 연동, P90 컷오프 및 결정론적 정렬 |
| `src/core/analysis/providers/BetweennessProvider.ts` / `CategoryClassifier.ts` / `ClusterAggregator.ts` | 🔒 Protected (`v0.3.34.78`) | A5 파일 수준 비가중 방향 Betweenness, 카테고리 가중치(`RUNTIME=1.0`, `UTILITY=0.5`, `TEST/GENERATED/COPY=0.0`), `MAX_PLUS_DIMINISHING_RETURNS` 클러스터 집계 (Phase 1 보호 대상) |
| `src/core/analysis/ScopeResolver.ts` | 🔒 Protected (`v0.3.34.78`) | Tier 3 선언적 범위 제외 해석기 (CLI > ENV > `.vscode/settings.json` JSONC > `synapse.config.json` First-Win; O2·A1·E2 적용) |
| `src/core/GraphCoverageLedger.ts` | 🟢 Active (`v0.3.34.78`) | 스캔·해석 단계 그래프 커버리지 원장(`graph_coverage_ledger.<runId>.json`) 기록 모듈 |
| `src/core/projection/RenderProjectionBuilder.ts` | 🟢 Active (`v0.3.34.78`) | 렌더링 전용 경량 프로젝션 빌더 (P1-1 계약 검증 대상) |

### 3.2 코어 파이프라인·스캐너·렌더링·저장소·패키징

| 파일/폴더 경로 | 상태 | 주요 역할 및 기능 설명 |
| :--- | :--- | :--- |
| `src/core/EdgeBuilder.ts` | 🔒 Hard Freeze (`v0.3.34.78`) | 11종 내부 Edge Type 계약(`INCLUDE`, `CALL`, `REFERENCE`, `IMPLEMENTS` 등) 기반 엣지 생성기 (Phase 1 보호 대상) |
| `src/core/ReferenceResolver.ts` | 🟢 Active (`v0.3.34.78`) | 다중 언어 참조/심볼 해석기 (Rust `Cargo.toml` 크레이트 매핑, 서브모듈 방어; Phase 2 P1 다중 Include 우선순위 개선 대상) |
| `src/core/NodeBuilder.ts` / `ClusterBuilder.ts` | 🟢 Active (`v0.3.34.78`) | 노드·클러스터 생성기 (`NodeRole.TEST` 세그먼트 분류, 빌드 자산 격리, 유령 클러스터 프로브) |
| `src/core/DataPipeline.ts` | 🟢 Active (`v0.3.34.78`) | 물리 파일 시스템 스캔 → 노드/엣지/클러스터 추출(엣지 상한 절단 없음), `📁 Root` 배정, `diagnostic_log.txt` Opt-In 가드 |
| `src/core/VirtualDebugger.ts` | 🟢 Active (`v0.3.34.78`) | 가상 디버거, `CanonicalAnalysisInputBuilder` 연동, `ValidationEngine` 실행 및 `simulation_evidence.json` 원자적 커밋 |
| `src/core/validation/ValidationEngine.ts` | 🟢 Active (`v0.3.34.78`) | 8종 분석기 실행 코어; 독립 Webpack 번들(`dist/validation/ValidationEngine.js`)을 통해 Extension Host Worker 스레드에서 오프로드 실행 |
| `src/core/layout/` | 🟢 Active (`v0.3.34.78`) | `LayoutStorage.ts`, `UserGraphStorage.ts` (Copy-on-Write) — UI 좌표 및 사용자 오버레이 분리 저장소 (`project_state.json` 불변 격리) |
| `src/core/build/` | 🟢 Active (`v0.3.34.74`) | 빌드 산출물 메타데이터 수집 어댑터 (`BuildMetadataAdapter.ts`, `BuildMetadataTypes.ts`) |
| `src/core/canvas-engine/` | 🟢 Active | `CanvasEngine`, `Intent`, `PhaseGate`, `StateManager`, `RuleEngine`, `VisualRuleBook`, `SpatialRuleBook`, `ValidationHarness`, `ScenarioRunner`, `RenderProtocol` (10개 파일) |
| `src/core/transaction/` | 🟢 Active | `CommitManager`, `ExecutionLayer`, `VerificationLayer`, `ProjectStateSerializer` — 상태 변경 트랜잭션 무결성 검증 |
| `src/core/projection/` | 🟢 Active (`v0.3.34.78`) | `ProjectionLayer`, `RenderProjectionBuilder`, `RuleStore` — 설계 규칙 및 렌더링 투영 계층 |
| `src/core/simulation/` | 🟢 Active | `TopologyOverlay`, `SimulationSession`, `SimulationSnapshot`, `SimulationBoundaryResolver`, `SimulationScopeResolver`, `TopologyMutator` — 비파괴 What-if 시뮬레이터 |
| `src/core/collaboration/*` | 🟢 Active | `IdentityManager`, `SessionManager`, `RuntimeInitializer`, `CompareEngine`, `HarvestEngine`, `RemoteLayerProjector`, `BoundaryGuard`, `MountManager`, `AccountManager`, `CollaborationTransport` 등 (17개 파일) |
| `src/core/*Scanner.ts` | 🟢 Active | 다중 언어 스캐너 (`JsTsScanner`, `PythonScanner`, `RustScanner`, `CppScanner`, `GoScanner`, `JavaScanner`, `KotlinScanner`, `MarkdownScanner`, `SqlScanner`, `ShellScanner`, `ConfigScanner`, `FileScanner`, `FlowScanner`) |
| `src/core/StateAuditPipeline.ts` / `FailurePropagator.ts` | 🟢 Active | Anomaly·FSMAudit·Propagation 오케스트레이터 및 정적 파급 효과(Blast Radius) 연산기 |
| `src/core/ProjectMetadata.ts` / `SymbolIndex.ts` | 🟢 Active | 프로젝트 경계 UUID·메타데이터 관리 및 교차 파일 심볼/폴더 레지스트리 |
| `src/core/BlacklistOrchestrator.ts` / `SynapseIgnore.ts` | 🟢 Active | O(1) 하이브리드 블랙리스트 필터(`dist`, `node_modules` 등) 및 `.synapseignore` 파서 |
| `src/core/GraphModel.ts` / `GraphAnalyzer.ts` / `LayoutEngine.ts` / `RendererCore.ts` | 🟢 Active | 그래프 모델, 레이아웃 엔진(`Layout = Reality`), 렌더러 브릿지 |
| `src/core/GhostClassifier.ts` / `GhostExpander.ts` / `GhostPolicy.ts` / `ExternalReferenceSemantics.ts` | 🟢 Active | 고스트 노드 분류·확장 정책 및 외부 참조 시맨틱 분석 |
| `src/core/BillingManager.ts` | **Legacy** | 과금 뼈대 (현재 Dev 강제 Pro) |
| `src/core/WebviewInterceptor.ts` / `CommandInterceptor.ts` / `CDPManager.ts` / `DirectChatScraper.ts` / `ArchitectureDSL.ts` | **Orphaned** | 과거 Ghost Protocol·요격·하드카피 스크래퍼·YAML DSL 파서 (v0.3.10+ 미사용 격리) |
| `src/bootstrap/BootstrapEngine.ts` / `src/analysis/hintEngine.ts` | 🟢 Active (`v0.3.34.78`) | SSoT 단일 쓰기 소유권·원자적 교체(`atomicSaveProjectState`) 및 실시간 진단 힌트(R1~R5) |
| `src/webview/CanvasPanel.ts` / `src/extension.ts` | 🟢 Active (`v0.3.34.78`) | VS Code 확장 진입점·웹뷰 패널 (SSoT Zero-Write, Re-Bootstrap 편집 차단, `synapse.toggleScopeExclusion`, `withProgress` 중복 실행 잠금, Worker 오프로드 연동) |
| `src/server/*` / `src/explorer/` / `src/rust_checker/` | 🟢 Active | LSP 서버(`server.ts`, `standalone.ts`), 아키텍처 탐색기, Rust 종속성 체커 |
| `src/types/*` / `src/utils/*` | 🟢 Active | `schema.ts`, `metrology.ts`, `Logger.ts`, `SensitiveInfoMasker.ts`, `determinism.ts`, `exclusionRules.ts`, `hash_utils.ts`, `visualHints.ts`, `ChatExtractor.ts` |
| `ui/*` (8개 파일) | 🔒 Red Zone (`v0.3.34.78`) | `canvas-engine.js`, `webgl-renderer.js`, `engine-core.js`, `cluster-hierarchy.js`, `rbush.js`, `synapse-theme.js`, `i18n.js`, `index.html` (60FPS GPU 파이프라인·O(1) hover/pick 불변 구역) |
| `webpack.config.js` | 🔒 Protected (`v0.3.34.78`) | 멀티 컴파일러 Webpack 번들 설정 (Extension + LSP Server + **독립 Worker `dist/validation/ValidationEngine.js`**) |
| `.vscodeignore` | 🔒 Protected (`v0.3.34.78`) | M1 정책 A 적용 — VSIX 내 `**/*.js.map` 525개 전체 제외(`!node_modules/protobufjs/**/!(*.js.map)`), 허용 6개 런타임 패키지 보존 |
| `package.json` / `tsconfig.json` / `build-guard.js` | 🟢 Active (`v0.3.34.78`) | VS Code 확장 메타데이터(`"version": "0.3.34"`), TypeScript 설정, 마일스톤·릴리즈 노트 배포 가드 |
| `.agents/rules/` & `.agents/skills/` | 🟢 Active (`v0.3.34.76+`) | `AGENTS.md`·`GEMINI.md` 하네스 라우팅 도메인 규칙 3종(`canvas-rendering`, `core-pipeline-ssot`, `reporting-layer`) 및 워크플로우 스킬 3종(`edit-report`, `milestone-release`, `synapse-validation`) |

### 3.3 단위·계약 테스트 스위트 (`src/test/*` — 21개 스위트 / 200개 테스트 PASS)

| 테스트 파일 | 검증 영역 |
| :--- | :--- |
| `axis_a_unit1_contracts.test.ts`, `axis_a_unit2_contracts.test.ts`, `axis_a_unit3_contracts.test.ts`, `axis_a_pipeline_integration.test.ts` | Axis A 원시 노드 6종 분류, 경로 충돌, 분할 계보 및 파이프라인 통합 계약 |
| `axis_b_contracts.test.ts` | 어휘 위반(`VocabularyViolationDetector`)·메트릭 접근 계약 |
| `axis_c_contracts.test.ts` | 정규 보고서 3종 생성·`SelectionSource`·A5 불가 상태 문구 계약 (`v0.3.34.79` P1 동기화) |
| `axis_d_d1_contracts.test.ts`, `axis_d_d2_contracts.test.ts` | Axis D 결정론·회귀·격리 계약 |
| `p0_canonical_analysis_input.test.ts` | `CanonicalAnalysisInputBuilder` v2 해시, 5-집합 Edge ID 회계, Fail-Closed 입력 검증 |
| `p0_graph_coverage_ledger.test.ts` | `GraphCoverageLedger` 스캔·해석 커버리지 원장 계약 |
| `p1_1_render_projection.test.ts` | `RenderProjectionBuilder` 렌더링 투영 계약 |
| `b1_2_user_graph_cow.test.ts` | `UserGraphStorage` Copy-on-Write 및 SSoT 불변 격리 |
| `phase1b_report_contract_alignment.test.ts` | **`v0.3.34.79` Phase 1 신규 (5 tests)** — A1/A2/A3/A5 계약, R1 `MIXED_ENDPOINTS`/`mixedPolicies`, R5 빈 클러스터 3분류, `SimulationIntegrityContract` v2 재로드 동치 검증 |
| `phase1_validation.test.ts`, `phase2_validation.test.ts`, `phase4_integration_boundary.test.ts`, `phase9_product_integration.test.ts` | 단계별 검증·경계 통합·제품 통합 테스트 |
| `diagnostic_log_policy.test.ts`, `intervention_stability.test.ts`, `security_integration.test.ts`, `security_regression.test.ts` | 진단 로그 Opt-In 정책, 개입 시뮬레이션 안정성, 보안 통합·회귀 테스트 |

> **삭제 및 정리 이력:**
> * `v0.3.34.74 ~ v0.3.34.75`: `test_scan.ts`, `GhostNodeManager.ts`, `ContextVault.ts`, `SubmissionManager.ts`, `tools/*`, 무확장자 0바이트 잔존 파일 5건 정리 및 임시 진단 스크립트 `scratch/` 격리.
> * `v0.3.34.78` 마감 정리 (`a4b4782`): 루트 잔존 `REVISION_HISTORY.md`, `ui/canvas-engine.js.{orig,patch,rej}`, `demo/`, 0바이트 파일 및 루트 구버전 `*.vsix` (`v0.3.34.73_fix1 ~ v0.3.34.76`) 삭제 완료 (최종 `.78` VSIX는 로컬 영구 보관 경로 및 GitHub Release `v0.3.34.78`에서 분리 관리).

---

## 4. 성능, Worker 격리 및 패키징 안정성 기준 (`v0.3.34.78 ~ v0.3.34.79`)

### 4.1 렌더링 파이프라인 (🚨 RENDERING RED ZONE)
* **테마 정규화 (`ui/synapse-theme.js`):** 실선 스타일의 `dash: [0, 0]` 투명선 문제를 빈 배열(`[]`)로 정규화 완료.
* **Canvas 2D 핫 패스 (`ui/canvas-engine.js`):** 60FPS 렌더 루프 내 `.every()` 순회를 제거하고 `this.ctx.setLineDash(style.dashPattern || [])` O(1) 직결 처리 완료. `nodeMap.size === 0` 부트스트랩 가드 및 `RBush` 기반 O(1) hover/pick 유지.
* **WebGL 버퍼 NaN 차단 (`ui/webgl-renderer.js`):** 빈 대시 배열(`[]`) 유입 시 `undefined → NaN` GPU 버퍼 오염 방지용 `0.0` 폴백 가드 및 조기 종료 방어선 아래 `beginFrame()` 배치 고정.
* **Golden Rendering Benchmark:** Linux Kernel `7.2-rc3` (`~100K` 노드 규모) 기준 Render Frame `< 5ms`, MouseMove `< 5ms`, 무한 리빌드·화면 증발 `0`건.

### 4.2 Worker 오프로드 및 로컬 배포 패키징 기준 (`v0.3.34.78` 검증 완료)
* **독립 Worker 번들 (`W-1 ~ W-3C`, `LD-3`):** `webpack.config.js` 멀티 컴파일러로 `dist/validation/ValidationEngine.js` 독립 방출. Linux Kernel 실제 Extension Host 환경에서 Worker 3축(`CLONE_THREAD` TID/Tgid 귀속 → 동일 TID `openat`/`close` → `exit(0)`, Sync Fallback `0`건) 입증.
* **M1 Source Map 제외 로컬 VSIX (`LD-1 ~ LD-4`):** `.vscodeignore`로 `.js.map` 525개 전체 제외(로컬 `dist/` `.map`은 디버깅용 유지), `877` 엔트리, `6.61 MiB` (`6,930,240 B`, W-3B 대비 `-57.30%`), SHA-256 `d63872838ef520049439589a4d6a0f8fc26828b02234efdd37680a678ad53826`, 기본 VS Code 프로필 설치 및 Linux/Godot 수동 실구동 확인.

### 4.3 Phase 1-D 소스 파이프라인 교차 검증 기준 (`v0.3.34.79` Phase 1 PASS)
* **Godot (`godot-master`):** `9,892 N / 66,907 E` → 유효 `8,740 N / 63,986 E` (`21.13s`), `unexplainedDropCount = 0`, `2,303/2,303` 구조적 Diff 무단 변경 `0`건, 독립 R5 `1 === 1` (`folder_misc` + `doc_shelf`).
* **Linux Kernel (`7.2-rc3`):** `78,587 N / 734,682 E` → 유효 `68,832 N / 545,532 E` (`366.33s`), `unexplainedDropCount = 0`, Filter B `mixedPolicies = 196`, 독립 R5 `161 === 161`, `22,544/22,544` 구조적 Diff 무단 변경 `0`건, `.78` `analysisGraphSha256` 완전 일치.
* *(주의: `v0.3.34.79` Phase 1 변경분의 `dist/` 재빌드, Extension Host 런타임 검증 및 `.79` VSIX 패키징은 별도 승인 단계로 미실행 상태입니다.)*
