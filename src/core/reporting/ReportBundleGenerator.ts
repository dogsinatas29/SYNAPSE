import * as fs from 'fs';
import * as path from 'path';
import { InsightEngine } from './InsightEngine';
import { ReportScope, SelectionSource, ReportContract } from '../../types/schema';
import { QUESTION_DICTIONARY } from './ReportContract';
import { ValidationEvidence } from './types';
import { Logger } from '../../utils/Logger';
import { OnboardingReportBuilder } from './OnboardingReportBuilder';
import { ValidationRenderer } from './ValidationRenderer';
import { FindingReportAdapter } from './FindingReportAdapter';
import { EvidenceViewerBuilder } from './EvidenceViewerBuilder';
import { DiagnosticTracer } from '../analysis/pipeline/DiagnosticTracer';
import { ScopeResolver } from '../analysis/ScopeResolver';
import {
    AnalysisInputIdentity,
    CurrentRunMeta,
    EffectiveAnalysisPopulationRecord,
    EvidenceTrustEvaluation,
    ProjectSnapshotIdentity,
    RequestedScopeRecord,
    SnapshotWarning,
    computeAnalysisGraphSha256,
    evaluateEvidenceTrustFromString,
    evaluateSnapshotWarnings,
    isCurrentRunMetaUnusable,
    buildIntegrityNoticeMarkdown,
    formatCurrentRunInputStatusLabel
} from './SimulationIntegrityContract';
import {
    CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
    CANONICAL_FILTER_POLICY_VERSION,
    CanonicalAnalysisInputBuilder,
    CanonicalEdgeRecord,
    computeCanonicalAnalysisInputSha256
} from '../analysis/CanonicalAnalysisInputBuilder';
import {
    arePolicyArraysIdentical,
    deepCloneSnapshot,
    extractProjectionPolicyId,
    isReportProjectionEnabled
} from './ReportProjection';

export class ReportBundleGenerator {
    
    public static async generateInitialVirtualDebugBundle(params: {
        context: any;
        rootPath: string;
        message: any;
        currentRunMeta: CurrentRunMeta;
        projectSnapshotIdentity: ProjectSnapshotIdentity;
        expectedAnalysisInputIdentity: AnalysisInputIdentity;
        analysisSnapshot: Readonly<{ nodes: any[]; edges: any[]; clusters: any[] }>;
        outOfScopeBoundaryEdges?: ReadonlyArray<CanonicalEdgeRecord>;
        requestedScope?: RequestedScopeRecord;
        effectiveAnalysisPopulation?: EffectiveAnalysisPopulationRecord;
    }): Promise<string> {
        const {
            context,
            rootPath,
            message,
            currentRunMeta,
            projectSnapshotIdentity,
            expectedAnalysisInputIdentity,
            analysisSnapshot,
            outOfScopeBoundaryEdges,
            requestedScope,
            effectiveAnalysisPopulation
        } = params || ({} as any);

        if (!currentRunMeta || typeof currentRunMeta.runId !== 'string' || currentRunMeta.runId.length === 0) {
            throw new Error('INITIAL_RUN_META_MISSING: currentRunMeta.runId is required');
        }
        if (!projectSnapshotIdentity || typeof projectSnapshotIdentity.projectStateSha256 !== 'string' || projectSnapshotIdentity.projectStateSha256.length === 0) {
            throw new Error('INITIAL_PROJECT_SNAPSHOT_MISMATCH: projectSnapshotIdentity.projectStateSha256 is required');
        }
        if (!expectedAnalysisInputIdentity || typeof expectedAnalysisInputIdentity.analysisGraphSha256 !== 'string' || expectedAnalysisInputIdentity.analysisGraphSha256.length === 0) {
            throw new Error('INITIAL_ANALYSIS_HASH_MISMATCH: expectedAnalysisInputIdentity.analysisGraphSha256 is required');
        }
        if (!Array.isArray(expectedAnalysisInputIdentity.filterPoliciesApplied)) {
            throw new Error('INITIAL_POLICY_MISMATCH: expectedAnalysisInputIdentity.filterPoliciesApplied is required');
        }
        if (!analysisSnapshot || !Array.isArray(analysisSnapshot.nodes) || !Array.isArray(analysisSnapshot.edges) || !Array.isArray(analysisSnapshot.clusters)) {
            throw new Error('INITIAL_ANALYSIS_SNAPSHOT_MISSING: frozen analysisSnapshot is required');
        }

        const simContextPath = path.join(rootPath, 'synapse_report', 'surgery', 'simulation_evidence.json');
        if (!fs.existsSync(simContextPath)) {
            throw new Error('INITIAL_EVIDENCE_MISSING: simulation_evidence.json not found');
        }
        const trustResult = evaluateEvidenceTrustFromString(fs.readFileSync(simContextPath, 'utf-8'));
        const trustEvaluation = trustResult.evaluation;
        if (trustEvaluation.trustStatus !== 'CONTRACT_VALIDATED') {
            throw new Error(`INITIAL_EVIDENCE_NOT_CONTRACT_VALIDATED: ${trustEvaluation.reason || trustEvaluation.trustStatus}`);
        }
        if (currentRunMeta.runId !== trustEvaluation.savedRunId) {
            throw new Error('INITIAL_RUN_ID_MISMATCH: currentRunMeta.runId differs from saved evidence runId');
        }
        if (projectSnapshotIdentity.projectStateSha256 !== trustEvaluation.savedProjectSnapshotIdentity?.projectStateSha256) {
            throw new Error('INITIAL_PROJECT_SNAPSHOT_MISMATCH: projectStateSha256 differs from saved evidence');
        }
        const isV2Canonical =
            trustEvaluation.evidenceSchemaVersion === 2 &&
            trustEvaluation.savedAnalysisInputIdentity?.canonicalHashVersion === 2 &&
            Boolean(trustEvaluation.savedRequestedScope) &&
            Boolean(trustEvaluation.savedEffectiveAnalysisPopulation);

        const recomputedSha = isV2Canonical
            ? computeCanonicalAnalysisInputSha256({
                  nodes: analysisSnapshot.nodes,
                  edges: analysisSnapshot.edges,
                  outOfScopeBoundaryEdges: outOfScopeBoundaryEdges || [],
                  clusters: analysisSnapshot.clusters,
                  filterPoliciesApplied: expectedAnalysisInputIdentity.filterPoliciesApplied,
                  filterPolicyVersion:
                      expectedAnalysisInputIdentity.filterPolicyVersion || CANONICAL_FILTER_POLICY_VERSION,
                  classificationContractVersion:
                      expectedAnalysisInputIdentity.classificationContractVersion ||
                      CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
                  requestedScope: {
                      requestedMode: (requestedScope || trustEvaluation.savedRequestedScope!).requestedMode,
                      requestedClusterIds: (requestedScope || trustEvaluation.savedRequestedScope!).requestedClusterIds,
                      effectiveScopeMode: (requestedScope || trustEvaluation.savedRequestedScope!).effectiveScopeMode
                  },
                  effectiveScopeClusterIds: (
                      effectiveAnalysisPopulation || trustEvaluation.savedEffectiveAnalysisPopulation!
                  ).effectiveScopeClusterIds
              })
            : computeAnalysisGraphSha256(analysisSnapshot);
        if (
            expectedAnalysisInputIdentity.analysisGraphSha256 !== trustEvaluation.savedAnalysisInputIdentity?.analysisGraphSha256 ||
            recomputedSha !== trustEvaluation.savedAnalysisInputIdentity?.analysisGraphSha256
        ) {
            throw new Error('INITIAL_ANALYSIS_HASH_MISMATCH: analysisGraphSha256 differs from saved evidence');
        }
        if (!arePolicyArraysIdentical(expectedAnalysisInputIdentity.filterPoliciesApplied, trustEvaluation.savedAnalysisInputIdentity?.filterPoliciesApplied)) {
            throw new Error('INITIAL_POLICY_MISMATCH: filterPoliciesApplied differs from saved evidence');
        }

        const isolatedContext = {
            ...context,
            currentRunMeta,
            projectSnapshotIdentity,
            expectedAnalysisInputIdentity,
            a1AnalysisSnapshot: analysisSnapshot,
            projectSnapshot: context.projectSnapshot || analysisSnapshot,
            snapshot: context.projectSnapshot || analysisSnapshot
        };
        return ReportBundleGenerator._renderBundleInternal(isolatedContext, rootPath, message, {
            simulationContext: trustResult.parsed,
            trustEvaluation,
            snapshotWarnings: [],
            findingsCount: Array.isArray(trustResult.parsed?.evidenceBundle?.findings)
                ? trustResult.parsed.evidenceBundle.findings.length
                : 0,
            currentRunUnusable: false,
            forcedSnapshot: isV2Canonical ? undefined : analysisSnapshot,
            a1VerifiedSnapshot: analysisSnapshot
        });
    }

    public static async generateBundle(context: any, rootPath: string, message: any): Promise<string> {
        const bundleDir = path.join(rootPath, 'synapse_report', 'surgery');
        fs.mkdirSync(bundleDir, { recursive: true });

        const simContextPath = path.join(bundleDir, 'simulation_evidence.json');
        const currentRunMeta: CurrentRunMeta | undefined = context.currentRunMeta;
        const currentRunUnusable = isCurrentRunMetaUnusable(currentRunMeta);

        let simulationContext: any = undefined;
        let trustEvaluation: EvidenceTrustEvaluation | undefined = undefined;
        let snapshotWarnings: SnapshotWarning[] = [];
        let findingsCount = 0;
        let reusedAnalysisSnapshot: any = undefined;
        let a1VerifiedSnapshot: any = undefined;

        if (!currentRunUnusable) {
            if (!fs.existsSync(simContextPath)) {
                throw new Error('Simulation Evidence Not Found. Please run Virtual Debug first.');
            }

            const simulationContextStr = fs.readFileSync(simContextPath, 'utf-8');
            const trustResult = evaluateEvidenceTrustFromString(simulationContextStr);
            trustEvaluation = trustResult.evaluation;

            if (trustEvaluation.trustStatus === 'MISSING_OR_CORRUPT') {
                throw new Error(`Simulation Evidence Corrupt or Contract Invalid: ${trustEvaluation.reason || 'UNKNOWN'}`);
            }

            simulationContext = trustResult.parsed;
            findingsCount = Array.isArray(simulationContext?.evidenceBundle?.findings)
                ? simulationContext.evidenceBundle.findings.length
                : 0;

            const savedProjPolicy = extractProjectionPolicyId(trustEvaluation.savedAnalysisInputIdentity?.filterPoliciesApplied);
            const currentProjEnabled = isReportProjectionEnabled(context.enableReportProjection);

            if (!currentProjEnabled && !savedProjPolicy) {
                Logger.info('[REPORT_PROJECTION] PROJECTION_NOT_REUSED: PROJECTION_DISABLED');
            } else if (!currentProjEnabled && savedProjPolicy) {
                throw new Error('PROJECTION_POLICY_CONFLICT: SAVED_EVIDENCE_REQUIRES_PROJECTION');
            } else if (currentProjEnabled && !savedProjPolicy) {
                throw new Error('PROJECTION_POLICY_CONFLICT: SAVED_EVIDENCE_MISSING_PROJECTION');
            } else {
                // Both currentProjEnabled && savedProjPolicy -> B1 4-axis + policy order + hash recomputation
                if (trustEvaluation.trustStatus !== 'CONTRACT_VALIDATED') {
                    throw new Error(`PROJECTION_REUSE_REQUIRED: EVIDENCE_NOT_CONTRACT_VALIDATED (${trustEvaluation.trustStatus})`);
                }
                const cached = context.cachedVirtualDebugSession;
                if (!cached || !cached.analysisSnapshot || !cached.runId || !cached.projectStateSha256 || !cached.analysisInputIdentity) {
                    throw new Error('PROJECTION_REUSE_REQUIRED: CACHE_MISSING');
                }
                if (cached.runId !== trustEvaluation.savedRunId) {
                    throw new Error('PROJECTION_REUSE_REQUIRED: RUN_MISMATCH');
                }
                const currentProjectSha = context.projectSnapshotIdentity?.projectStateSha256;
                if (
                    !currentProjectSha ||
                    cached.projectStateSha256 !== currentProjectSha ||
                    currentProjectSha !== trustEvaluation.savedProjectSnapshotIdentity?.projectStateSha256
                ) {
                    throw new Error('PROJECTION_REUSE_REQUIRED: SNAPSHOT_MISMATCH');
                }
                if (!arePolicyArraysIdentical(cached.analysisInputIdentity.filterPoliciesApplied, trustEvaluation.savedAnalysisInputIdentity?.filterPoliciesApplied)) {
                    throw new Error('PROJECTION_REUSE_REQUIRED: FILTER_POLICY_MISMATCH');
                }
                const recomputedSha =
                    trustEvaluation.evidenceSchemaVersion === 2 &&
                    trustEvaluation.savedAnalysisInputIdentity?.canonicalHashVersion === 2 &&
                    trustEvaluation.savedRequestedScope &&
                    trustEvaluation.savedEffectiveAnalysisPopulation
                        ? computeCanonicalAnalysisInputSha256({
                              nodes: cached.analysisSnapshot.nodes,
                              edges: cached.analysisSnapshot.edges,
                              outOfScopeBoundaryEdges: cached.outOfScopeBoundaryEdges || [],
                              clusters: cached.analysisSnapshot.clusters,
                              filterPoliciesApplied: cached.analysisInputIdentity.filterPoliciesApplied,
                              filterPolicyVersion:
                                  cached.analysisInputIdentity.filterPolicyVersion || CANONICAL_FILTER_POLICY_VERSION,
                              classificationContractVersion:
                                  cached.analysisInputIdentity.classificationContractVersion ||
                                  CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
                              requestedScope: {
                                  requestedMode: trustEvaluation.savedRequestedScope.requestedMode,
                                  requestedClusterIds: trustEvaluation.savedRequestedScope.requestedClusterIds,
                                  effectiveScopeMode: trustEvaluation.savedRequestedScope.effectiveScopeMode
                              },
                              effectiveScopeClusterIds:
                                  trustEvaluation.savedEffectiveAnalysisPopulation.effectiveScopeClusterIds
                          })
                        : computeAnalysisGraphSha256(cached.analysisSnapshot);
                if (recomputedSha !== trustEvaluation.savedAnalysisInputIdentity?.analysisGraphSha256) {
                    throw new Error('PROJECTION_REUSE_REQUIRED: ANALYSIS_GRAPH_HASH_MISMATCH');
                }
                reusedAnalysisSnapshot = cached.analysisSnapshot;
            }

            // P0-6: Resolve verified identical CanonicalAnalysisSnapshot for A1 (SystemCoreDetector)
            // without ever parsing display strings (targetSummary / scopeLabel).
            if (
                trustEvaluation.trustStatus === 'CONTRACT_VALIDATED' &&
                trustEvaluation.evidenceSchemaVersion === 2 &&
                trustEvaluation.savedAnalysisInputIdentity?.canonicalHashVersion === 2 &&
                trustEvaluation.savedRequestedScope &&
                trustEvaluation.savedEffectiveAnalysisPopulation
            ) {
                const savedHash = trustEvaluation.savedAnalysisInputIdentity.analysisGraphSha256;
                const savedReqScope = trustEvaluation.savedRequestedScope;
                const savedEffPop = trustEvaluation.savedEffectiveAnalysisPopulation;
                const cached = context.cachedVirtualDebugSession;

                let matchedSnapshot: any = undefined;
                if (
                    cached?.analysisSnapshot &&
                    cached.runId === trustEvaluation.savedRunId &&
                    cached.projectStateSha256 === trustEvaluation.savedProjectSnapshotIdentity?.projectStateSha256
                ) {
                    const cachedSha = computeCanonicalAnalysisInputSha256({
                        nodes: cached.analysisSnapshot.nodes,
                        edges: cached.analysisSnapshot.edges,
                        outOfScopeBoundaryEdges: cached.outOfScopeBoundaryEdges || [],
                        clusters: cached.analysisSnapshot.clusters,
                        filterPoliciesApplied: cached.analysisInputIdentity?.filterPoliciesApplied || savedEffPop.filterPoliciesApplied,
                        filterPolicyVersion:
                            cached.analysisInputIdentity?.filterPolicyVersion || savedEffPop.filterPolicyVersion,
                        classificationContractVersion:
                            cached.analysisInputIdentity?.classificationContractVersion ||
                            savedEffPop.classificationContractVersion,
                        requestedScope: {
                            requestedMode: savedReqScope.requestedMode,
                            requestedClusterIds: savedReqScope.requestedClusterIds,
                            effectiveScopeMode: savedReqScope.effectiveScopeMode
                        },
                        effectiveScopeClusterIds: savedEffPop.effectiveScopeClusterIds
                    });
                    if (cachedSha === savedHash) {
                        matchedSnapshot = cached.analysisSnapshot;
                    }
                }

                // Deterministic rebuild from immutable SSoT + savedRequestedScope when cache is absent
                if (!matchedSnapshot && context.projectSnapshot) {
                    const strictReal = savedEffPop.filterPoliciesApplied.includes('AXIS_A_REAL_FILE_CLASSIFICATION');
                    const rebuilt = CanonicalAnalysisInputBuilder.build(context.projectSnapshot, {
                        workspaceRoot: rootPath,
                        scopeRequest: {
                            requestedMode: savedReqScope.requestedMode,
                            requestedClusterIds: savedReqScope.requestedClusterIds,
                            selectionSource: savedReqScope.selectionSource,
                            selectionEvidence: savedReqScope.selectionEvidence
                        },
                        requireEdgeId: false,
                        strictRealFileClassification: strictReal
                    });
                    if (
                        rebuilt.ok &&
                        rebuilt.snapshot &&
                        rebuilt.analysisInputIdentity?.analysisGraphSha256 === savedHash &&
                        rebuilt.analysisInputIdentity.filterPolicyVersion === savedEffPop.filterPolicyVersion &&
                        rebuilt.analysisInputIdentity.classificationContractVersion ===
                            savedEffPop.classificationContractVersion
                    ) {
                        matchedSnapshot = rebuilt.snapshot;
                    } else {
                        snapshotWarnings.push({
                            code: 'ANALYSIS_INPUT_MISMATCH',
                            message:
                                `Deterministic canonical rebuild for A1 did not match saved analysisGraphSha256 (${savedHash.slice(0, 12)}). ` +
                                `A1 canonical snapshot verification failed closed.`
                        });
                    }
                }

                if (matchedSnapshot) {
                    a1VerifiedSnapshot = matchedSnapshot;
                }
            }

            if (trustEvaluation.trustStatus === 'CONTRACT_VALIDATED') {
                const baseWarnings = evaluateSnapshotWarnings({
                    savedProjectSnapshotIdentity: trustEvaluation.savedProjectSnapshotIdentity,
                    currentProjectSnapshotIdentity: context.projectSnapshotIdentity,
                    savedRunId: trustEvaluation.savedRunId,
                    expectedRunId: currentRunMeta?.runId,
                    savedAnalysisInputIdentity: trustEvaluation.savedAnalysisInputIdentity,
                    expectedAnalysisInputIdentity: context.expectedAnalysisInputIdentity
                });
                snapshotWarnings = [...baseWarnings, ...snapshotWarnings];
            }

            console.log('RBG_INPUT_FINDINGS', findingsCount);
            console.log(`[DATA_TRACE] ReportBundleGenerator after read: findings=${findingsCount}, path=${simContextPath}, trust=${trustEvaluation.trustStatus}`);
        } else {
            Logger.warn(`[ReportBundleGenerator] Skipping disk simulation_evidence.json reuse due to unusable currentRunMeta (analysisStatus=${currentRunMeta?.analysisStatus}, persistenceStatus=${currentRunMeta?.persistenceStatus}).`);
        }

        return ReportBundleGenerator._renderBundleInternal(context, rootPath, message, {
            simulationContext,
            trustEvaluation,
            snapshotWarnings,
            findingsCount,
            currentRunUnusable,
            forcedSnapshot: reusedAnalysisSnapshot,
            a1VerifiedSnapshot
        });
    }

    private static async _renderBundleInternal(
        context: any,
        rootPath: string,
        message: any,
        resolved: {
            simulationContext: any;
            trustEvaluation?: EvidenceTrustEvaluation;
            snapshotWarnings: SnapshotWarning[];
            findingsCount: number;
            currentRunUnusable: boolean;
            forcedSnapshot?: any;
            a1VerifiedSnapshot?: any;
        }
    ): Promise<string> {
        const bundleDir = path.join(rootPath, 'synapse_report', 'surgery');
        fs.mkdirSync(bundleDir, { recursive: true });

        const insight = new InsightEngine();

        const { simulationContext, trustEvaluation, snapshotWarnings, findingsCount, currentRunUnusable, forcedSnapshot, a1VerifiedSnapshot } = resolved;

        // P0-3: Derive header scope/target/selectionSource strictly from verified execution metadata (v2) when available
        const hasVerifiedV2Scope =
            !currentRunUnusable &&
            trustEvaluation?.trustStatus === 'CONTRACT_VALIDATED' &&
            trustEvaluation.evidenceSchemaVersion === 2 &&
            Boolean(trustEvaluation.savedDerivedDisplay) &&
            Boolean(trustEvaluation.savedRequestedScope);

        const scope = hasVerifiedV2Scope
            ? trustEvaluation!.savedDerivedDisplay!.scopeLabel
            : (message.scope || ReportScope.FULL_PROJECT);
        const target = hasVerifiedV2Scope
            ? trustEvaluation!.savedDerivedDisplay!.targetSummary
            : (message.target || 'Project Root');
        const selectionSource = hasVerifiedV2Scope
            ? trustEvaluation!.savedRequestedScope!.selectionSource
            : (message.selectionSource || SelectionSource.AUTO_SELECTED);

        if (!context.workspaceRoot && rootPath) {
            context.workspaceRoot = rootPath;
        }
        context.reportScope = scope;
        context.reportTarget = target;
        context.selectionSource = selectionSource;
        context.scanReason = 'User Requested Generation';
        if (hasVerifiedV2Scope) {
            context.requestedScopeRecord = trustEvaluation!.savedRequestedScope;
            context.effectiveAnalysisPopulation = trustEvaluation!.savedEffectiveAnalysisPopulation;
            context.lineageMeta = {
                runId: trustEvaluation!.savedRunId,
                projectStateSha256: trustEvaluation!.savedProjectSnapshotIdentity?.projectStateSha256,
                analysisGraphSha256: trustEvaluation!.savedAnalysisInputIdentity?.analysisGraphSha256
            };
        }

        const currentRunMeta: CurrentRunMeta | undefined = context.currentRunMeta;

        const projectSnapshotUnavailable = currentRunMeta !== undefined && !context.projectSnapshot;

        let integrityNotice = buildIntegrityNoticeMarkdown({
            currentRunMeta,
            trustEvaluation,
            warnings: snapshotWarnings,
            findingsCount,
            projectSnapshotUnavailable
        });
        if (integrityNotice && context.projectionIncompleteNotice) {
            integrityNotice += `\n> - **Projection Status**: \`${context.projectionIncompleteNotice}\``;
        }

        const renderCopy = forcedSnapshot ? deepCloneSnapshot(forcedSnapshot) : undefined;
        const structuralContext = projectSnapshotUnavailable
            ? { ...context, snapshot: { nodes: [], edges: [], clusters: [] }, a1AnalysisSnapshot: undefined }
            : (renderCopy
                ? { ...context, snapshot: renderCopy, projectSnapshot: renderCopy, a1AnalysisSnapshot: a1VerifiedSnapshot || renderCopy }
                : (context.projectSnapshot
                    ? { ...context, snapshot: context.projectSnapshot, a1AnalysisSnapshot: a1VerifiedSnapshot }
                    : { ...context, a1AnalysisSnapshot: a1VerifiedSnapshot }));

        const adapterStatusContext = {
            currentRunMeta: currentRunUnusable ? currentRunMeta : undefined,
            isLegacyEmpty: !currentRunUnusable && trustEvaluation?.trustStatus === 'LEGACY_UNVERIFIED' && findingsCount === 0,
            projectSnapshotUnavailable
        };
        
        let evidenceCount = context.nodeStats?.length || 0;
        let formattedEvidence: any[] = [];
        if (simulationContext && simulationContext.evidenceBundle && simulationContext.evidenceBundle.findings) {
            const findings = simulationContext.evidenceBundle.findings;
            const semanticFindings = findings.filter((f: any) => f.type === 'semantic' && f.evidenceType === 'BOUNDARY_NODE');
            
            evidenceCount = semanticFindings.length;
            
            Logger.info("[EVIDENCE_SAMPLE]", findings.slice(0, 5));
            Logger.info("[SEMANTIC_COUNT]", semanticFindings.length);
            Logger.info("[BOUNDARY_TARGETS]", semanticFindings.slice(0, 10).map((f: any) => f.targetId));

            const scoredFindings = semanticFindings.map((f: any) => {
                const size = f.metadata?.size || 0;
                const internalEdges = f.metadata?.internalEdges || 0;
                const externalEdges = f.metadata?.externalEdges || 0;
                const inboundEdges = f.metadata?.inboundEdges || 0; // Fan-In
                
                const internalDensity = size > 0 ? internalEdges / size : 0;
                const externalDensity = size > 0 ? externalEdges / size : 0;
                return { ...f };
            });
            formattedEvidence = [];

            // Add Validation Study Raw Data to Evidence
            if (simulationContext.validationEvidence && simulationContext.validationEvidence.studies) {
                const rawDataContent = simulationContext.validationEvidence.studies
                    .filter((s: any) => s.evidence && s.evidence.length > 0)
                    .map((s: any) => {
                        const items = s.evidence.map((e: any) => `##### ${e.type}\n\`\`\`json\n${JSON.stringify(e.data, null, 2)}\n\`\`\``).join('\n\n');
                        return `#### Study Data: ${s.title}\n${items}\n`;
                    }).join('\n');
                
                if (rawDataContent) {
                    formattedEvidence.push({
                        title: 'Report C: SCC Validation Evidence',
                        content: rawDataContent
                    });
                }
            }
        }
        
        Logger.info('[REPORT] start');
        
        console.time('[PERF] buildOnboardingInsight');
        Logger.info('[REPORT] onboarding start');
        const onboardInsight = insight.buildOnboardingInsight(structuralContext, simulationContext);
        Logger.info('[REPORT] onboarding end');
        console.timeEnd('[PERF] buildOnboardingInsight');
        
        console.time('[PERF] buildSimulationInsight');
        const simInsight = insight.buildSimulationInsight(structuralContext, simulationContext);
        console.timeEnd('[PERF] buildSimulationInsight');
        
        // Architect Insight consumes Simulation Insight as per architectural requirements
        console.time('[PERF] buildArchitectInsight');
        Logger.info('[REPORT] architect start');
        const archInsight = insight.buildArchitectInsight(structuralContext, simInsight, simulationContext);
        Logger.info('[REPORT] architect end');
        console.timeEnd('[PERF] buildArchitectInsight');

        // Single common data boundary: invalidate O2/A5 findings if raw project_state.json was unavailable in VirtualDebugger flow
        const o2Patterns = QUESTION_DICTIONARY["O2"].supportingPatterns;
        const a5Patterns = QUESTION_DICTIONARY["A5"].supportingPatterns;
        const rawOnboardFindings = (onboardInsight as any).patternFindings || onboardInsight.findings || [];
        const rawArchFindings = archInsight.patternFindings || [];
        const rawSimFindings = simInsight.patternFindings || [];

        const effectiveOnboardFindings = projectSnapshotUnavailable
            ? rawOnboardFindings.filter((f: any) => !o2Patterns.includes(f.patternId))
            : rawOnboardFindings;
        const effectiveArchFindings = projectSnapshotUnavailable
            ? rawArchFindings.filter((f: any) => !a5Patterns.includes(f.patternId))
            : rawArchFindings;
        const effectiveSimFindings = projectSnapshotUnavailable
            ? rawSimFindings.filter((f: any) => !a5Patterns.includes(f.patternId))
            : rawSimFindings;

        if (projectSnapshotUnavailable) {
            onboardInsight.entryPoint = 'N/A';
            onboardInsight.findings = effectiveOnboardFindings;
            if ((onboardInsight as any).patternFindings) {
                (onboardInsight as any).patternFindings = effectiveOnboardFindings;
            }
            archInsight.patternFindings = effectiveArchFindings;
            simInsight.patternFindings = effectiveSimFindings;
        }

        const scopeResolver: ScopeResolver = structuralContext.scopeResolver || ScopeResolver.loadConfig(structuralContext.workspaceRoot);
        let scopeHeaderMd = '';

        if (scopeResolver && scopeResolver.hasExclusions()) {
            if (projectSnapshotUnavailable) {
                scopeHeaderMd = `- **Scope Exclusion Matching**: Skipped (\`PROJECT_SNAPSHOT_UNAVAILABLE\` — raw \`project_state.json\` unavailable; filtered analysis graph was not substituted).\n`;
            } else {
                const patterns = scopeResolver.getPatterns();
                const allNodes = structuralContext.snapshot?.nodes || [];
                const patternMatchCounts = new Map<string, number>();
                for (const p of patterns) {
                    patternMatchCounts.set(p, 0);
                }
                for (const n of allNodes) {
                    const fp = n.filePath || n.id;
                    if (fp) {
                        for (const p of patterns) {
                            if (scopeResolver.matchPattern(p, fp)) {
                                patternMatchCounts.set(p, (patternMatchCounts.get(p) || 0) + 1);
                            }
                        }
                    }
                }

                let patternLines = '';
                for (const p of patterns) {
                    const count = patternMatchCounts.get(p) || 0;
                    if (count === 0) {
                        patternLines += `  - \`${p}\`: 0 files matched [WARN] UNMATCHED\n`;
                    } else {
                        patternLines += `  - \`${p}\`: ${count} files matched\n`;
                    }
                }

                const o2Meta = effectiveOnboardFindings.find((f: any) => f.patternId === 'DEPENDENCY_ROOT')?.evidence?.[0]?.metadata;
                const o2Excluded = o2Meta?.excludedByScope || 0;
                const o2Eligible = o2Meta?.eligibleCandidates || 0;
                const o2Universe = o2Meta?.universeCandidates || 0;

                const a1Meta = effectiveArchFindings.find((f: any) => f.patternId === 'SYSTEM_CORE')?.evidence?.[0]?.metadata;
                const a1Excluded = a1Meta?.excludedByScope || 0;
                const a1Eligible = a1Meta?.eligibleCandidates || 0;
                const a1Universe = a1Meta?.universeCandidates || 0;

                const e2Meta = effectiveSimFindings.find((f: any) => f.patternId === 'CHANGE_AMPLIFIER')?.evidence?.[0]?.metadata;
                const e2Excluded = e2Meta?.excludedByScope || 0;
                const e2Eligible = e2Meta?.eligibleCandidates || 0;
                const e2Universe = e2Meta?.universeCandidates || 0;

                scopeHeaderMd = `- **Declared Scope Exclusions**:\n${patternLines}` +
                    `- **Scope Exclusion Accounting**:\n` +
                    `  - O2 (Dependency Roots): ${o2Excluded} nodes excluded (${o2Eligible} eligible / ${o2Universe} candidates)\n` +
                    `  - A1 (System Cores): ${a1Excluded} components excluded (${a1Eligible} eligible / ${a1Universe} candidates)\n` +
                    `  - E2 (Change Amplifiers): ${e2Excluded} components excluded (${e2Eligible} eligible / ${e2Universe} candidates)\n` +
                    `  - Not applied (baseline preserved): A2 (Module Contact Points), A3 (Structural Boundaries), A5 (Structural Bridges)\n`;
            }
        }

        let returnPath = '';
        
        if (message.command === 'fetchArchitectureReport') {
            const archHeader = insight.generateHeader('ARCHITECT', 'ARCHITECTURAL_SCAN', structuralContext);
            const cleanEvidence: any[] = [];
            const appendixData: any[] = [];
            
            const adapter = new FindingReportAdapter();
            const sections = adapter.buildArchitectSections(effectiveArchFindings, adapterStatusContext);

            const a1Count = new Set(effectiveArchFindings.filter((f: any) => f.patternId === 'SYSTEM_CORE').map((f: any) => f.targetId)).size;
            const a1Meta = effectiveArchFindings.find((f: any) => f.patternId === 'SYSTEM_CORE')?.evidence?.[0]?.metadata as any;
            const a1Total = a1Meta?.totalCandidates;
            const a1Eligible = a1Meta?.eligibleCandidates;
            const a1HasScope = a1Meta?.hasScopeExclusions;
            const a1Str = a1HasScope
                ? (a1Eligible !== undefined ? `top 10% (${a1Count} of ${a1Eligible} eligible candidates)` : `${a1Count}`)
                : (a1Total ? `top 10% (${a1Count} of ${a1Total} candidates)` : `${a1Count}`);
            const a2Count = new Set(effectiveArchFindings.filter((f: any) => f.patternId === 'CROSS_BOUNDARY_REFERENCE').map((f: any) => f.targetId)).size;
            const a3Count = new Set(effectiveArchFindings.filter((f: any) => QUESTION_DICTIONARY["A3"].supportingPatterns.includes(f.patternId)).map((f: any) => f.targetId)).size;
            const a5Count = new Set(effectiveArchFindings.filter((f: any) => f.patternId === 'CONTROL_BRIDGE').map((f: any) => f.targetId)).size;
            const a5SummaryStr = projectSnapshotUnavailable
                ? 'structural bridges unavailable (raw project_state.json missing)'
                : `${a5Count} structural bridges`;

            const archContract: ReportContract = {
                header: archHeader,
                summary: `Architectural structural scan observed ${a1Str} system cores, ${a2Count} cross-boundary reference points, ${a3Count} structural boundaries, and ${a5SummaryStr}.`,
                findings: sections,
                evidence: cleanEvidence,
                appendix: appendixData,
                integrityNotice
            };
            if (scopeHeaderMd) {
                (archContract as any).scopeHeader = scopeHeaderMd;
            }

            returnPath = path.join(bundleDir, 'ARCHITECT_REPORT.md');
            fs.writeFileSync(returnPath, insight.renderReportToMarkdown(archContract));
        }

        if (message.command === 'fetchOnboardingReport') {
            const onboardHeader = insight.generateHeader('ONBOARDING', 'ARCHITECTURAL_SCAN', structuralContext);
            const cleanEvidence: any[] = [];
            const appendixData: any[] = [];
            
            const adapter = new FindingReportAdapter();
            const onboardSections = adapter.buildOnboardingSections(effectiveOnboardFindings, adapterStatusContext);

            const o2Count = new Set(effectiveOnboardFindings.filter((f: any) => f.patternId === 'DEPENDENCY_ROOT').map((f: any) => f.targetId)).size;
            const onboardSummary = projectSnapshotUnavailable
                ? `Onboarding structural O2 scan skipped (raw project_state.json unavailable; filtered analysis graph was not substituted).`
                : `Onboarding scan observed top ${o2Count} structural dependency roots with zero incoming dependencies.`;

            const onboardContract: ReportContract = {
                header: onboardHeader,
                summary: onboardSummary,
                findings: onboardSections,
                evidence: cleanEvidence,
                appendix: appendixData,
                integrityNotice
            };
            if (scopeHeaderMd) {
                (onboardContract as any).scopeHeader = scopeHeaderMd;
            }

            returnPath = path.join(bundleDir, 'ONBOARDING_REPORT.md');
            fs.writeFileSync(returnPath, insight.renderReportToMarkdown(onboardContract));
        }

        // 03_SIMULATION_DEBUG is written during Virtual Debug itself, but we can write it if needed.
        // If someone directly wants a bundle that wasn't specific to the 3 above, we can just return SIMULATION_DEBUG
        if (!returnPath) {
            const debugHeader = insight.generateHeader('SIMULATION_DEBUG', 'GRAPH_SIMULATION', structuralContext);
            
            const cleanEvidence: any[] = [];
            const appendixData: any[] = [];

            const adapter = new FindingReportAdapter();
            console.time('[PERF] adapter.buildExecutionSections');
            const simSections = adapter.buildExecutionSections(effectiveSimFindings, adapterStatusContext);
            console.timeEnd('[PERF] adapter.buildExecutionSections');

            const e2Count = new Set(effectiveSimFindings.filter((f: any) => f.patternId === 'CHANGE_AMPLIFIER').map((f: any) => f.targetId)).size;
            const e2Meta = effectiveSimFindings.find((f: any) => f.patternId === 'CHANGE_AMPLIFIER')?.evidence?.[0]?.metadata as any;
            const e2Total = e2Meta?.totalCandidates;
            const e2Eligible = e2Meta?.eligibleCandidates;
            const e2HasScope = e2Meta?.hasScopeExclusions;
            const e2Str = e2HasScope
                ? (e2Eligible !== undefined ? `top 10% (${e2Count} of ${e2Eligible} eligible candidates)` : `${e2Count}`)
                : (e2Total ? `top 10% (${e2Count} of ${e2Total} candidates)` : `${e2Count}`);

            const debugSummary = currentRunUnusable
                ? `Static structural complexity scan did not complete (Input Status: ${formatCurrentRunInputStatusLabel(currentRunMeta!)}; Analysis Status: ${currentRunMeta!.analysisStatus}; Persistence Status: ${currentRunMeta!.persistenceStatus}). Previous evidence was not reused.`
                : `Static structural complexity scan observed ${e2Str} high-complexity structural coupling candidates (not runtime execution tracing).`;

            const debugContract: ReportContract = {
                header: debugHeader,
                summary: debugSummary,
                findings: simSections,
                evidence: cleanEvidence,
                appendix: appendixData,
                integrityNotice
            };
            if (scopeHeaderMd) {
                (debugContract as any).scopeHeader = scopeHeaderMd;
            }

            returnPath = path.join(bundleDir, 'SIMULATION_DEBUG.md');
            console.time('[PERF] renderReportToMarkdown');
            const md = insight.renderReportToMarkdown(debugContract);
            console.timeEnd('[PERF] renderReportToMarkdown');
            
            const sectionExists = md.includes('Impact Propagation (Pattern-based)');
            const renderedBoundaryItems = (md.match(/BOUNDARY/g) || []).length;
            console.log(`[DT-A4] Markdown:\n  reportSectionInputBoundary=0\n  section exists=${sectionExists}\n  renderedBoundaryItems=${renderedBoundaryItems}`);
            
            console.time('[PERF] writeFileSync MD');
            fs.writeFileSync(returnPath, md);
            console.timeEnd('[PERF] writeFileSync MD');
        }

        // --- Step 4-A: Separate HTML generation ---
        console.time('[PERF] extract allFindings');
        const allFindings = [
            ...effectiveOnboardFindings,
            ...effectiveSimFindings,
            ...effectiveArchFindings
        ];
        console.timeEnd('[PERF] extract allFindings');

        // (Omit indentation to avoid Invalid string length on huge graphs)
        console.time('[PERF] writeFileSync allFindings.json');
        fs.writeFileSync(path.join(bundleDir, 'allFindings.json'), JSON.stringify(allFindings));
        console.timeEnd('[PERF] writeFileSync allFindings.json');
        
        console.time('[PERF] EvidenceViewerBuilder.buildHtml');
        const evidenceHtml = EvidenceViewerBuilder.buildHtml(allFindings, bundleDir);
        console.timeEnd('[PERF] EvidenceViewerBuilder.buildHtml');
        
        console.time('[PERF] writeFileSync EVIDENCE_VIEWER.html');
        fs.writeFileSync(path.join(bundleDir, 'EVIDENCE_VIEWER.html'), evidenceHtml);
        console.timeEnd('[PERF] writeFileSync EVIDENCE_VIEWER.html');

        // Add DiagnosticTracer dump so we can debug why findings are empty
        DiagnosticTracer.getInstance().dump(bundleDir);

        return returnPath;
    }
}
