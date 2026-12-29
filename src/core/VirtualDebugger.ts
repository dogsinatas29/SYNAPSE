import * as vscode from 'vscode';
import * as fs from 'fs';
import { ValidationEngine } from './validation/ValidationEngine';
import { ValidationReportBuilder } from './validation/ValidationReportBuilder';
import { GraphSnapshot } from './validation/ValidationContext';
import * as path from 'path';
import { ProjectState, SimulationContext, Node, Edge, NodeStatus, EdgeType, HealthState, ViewState, UNCHARTED_CONTINENT } from '../types/schema';
import { Logger } from '../utils/Logger';
import { isBuildOrPackagingAsset } from '../utils/exclusionRules';
import {
    CurrentRunMeta,
    SavedExecutionMeta,
    ProjectSnapshotIdentity,
    AnalysisInputIdentity,
    ScopeMode,
    RequestedScopeRecord,
    EffectiveAnalysisPopulationRecord,
    EdgeIdAccounting,
    DerivedScopeDisplay,
    generateRunId,
    computeProjectStateSha256,
    isValidProjectSnapshotIdentity,
    appendFailureReason,
    validateAndNormalizeRawInput,
    finalizePostFilterInputStatus,
    buildAnalysisInputIdentity
} from './reporting/SimulationIntegrityContract';
import {
    CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
    CANONICAL_FILTER_POLICY_VERSION,
    CANONICAL_HASH_VERSION,
    CanonicalAnalysisInputBuilder,
    CanonicalEdgeRecord,
    ScopeSelectionRequest,
    computeCanonicalAnalysisInputSha256,
    deepCloneJsonLossless
} from './analysis/CanonicalAnalysisInputBuilder';
import {
    ProjectionFailureCode,
    ProjectionStats,
    ReportProjection,
    ReportProjectionIndex,
    ReportProjectionSessionStore,
    deepFreezeSnapshot,
    formatProjectionFailureGuidance,
    isReportProjectionEnabled,
    validateProjectionPopulation
} from './reporting/ReportProjection';

export interface DebugImpact {
    necrosisNodeIds: string[];
    fractureEdgeIds: string[];
    reports: {
        nodeId: string;
        message: string;
        severity: vscode.DiagnosticSeverity;
        line: number;
    }[];
}

export interface DiagnosticRecord {
    relativePath: string;
    severity: vscode.DiagnosticSeverity;
    message: string;
    line: number;
    source?: string;
}

export interface DiagnosticProvider {
    getDiagnostics(): Promise<DiagnosticRecord[]>;
}

export class LocalDiagnosticProvider implements DiagnosticProvider {
    async getDiagnostics(): Promise<DiagnosticRecord[]> {
        Logger.info('[VD-CHECKPOINT-LOCAL-1] vscode.languages.getDiagnostics() called');
        const diagnostics = vscode.languages.getDiagnostics();
        Logger.info(`[VD-CHECKPOINT-LOCAL-2] vscode.languages.getDiagnostics() returned ${diagnostics.length} entries`);

        const records: DiagnosticRecord[] = [];
        let totalCount = 0;
        for (const [uri, diagList] of diagnostics) {
            totalCount += diagList.length;
            const relativePath = vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/');
            for (const diag of diagList) {
                records.push({
                    relativePath,
                    severity: diag.severity,
                    message: diag.message,
                    line: diag.range.start.line,
                    source: diag.source
                });
            }
        }
        Logger.info(`[VD-CHECKPOINT-LOCAL-3] Mapped ${totalCount} diagnostics`);
        return records;
    }
}

export class DiagnosticsStore {
    private static _instance: DiagnosticsStore;
    private _snapshots = new Map<string, { timestamp: number, diagnostics: any[] }>();

    public static getInstance() {
        if (!this._instance) this._instance = new DiagnosticsStore();
        return this._instance;
    }

    public updateSnapshot(clientId: string, timestamp: number, diagnostics: any[]) {
        this._snapshots.set(clientId, { timestamp, diagnostics });
    }

    public getActiveDiagnostics(): DiagnosticRecord[] {
        const now = Date.now();
        const records: DiagnosticRecord[] = [];
        for (const [clientId, snap] of this._snapshots.entries()) {
            // STALE check: 95 seconds
            if (now - snap.timestamp > 95000) {
                Logger.info(`[DiagnosticsStore] Client ${clientId} diagnostics are STALE.`);
                continue;
            }
            for (const d of snap.diagnostics) {
                records.push({
                    relativePath: d.relativePath,
                    severity: d.severity,
                    message: d.message,
                    line: d.line,
                    source: d.source
                });
            }
        }
        return records;
    }
}

export class RemoteDiagnosticProvider implements DiagnosticProvider {
    async getDiagnostics(): Promise<DiagnosticRecord[]> {
        return DiagnosticsStore.getInstance().getActiveDiagnostics();
    }
}

export class VirtualDebugger {
    private static _tempFileCounter = 0;

    private static writeSimulationEvidenceAtomicallySync(
        targetPath: string,
        payload: SimulationContext,
        projectStatePath: string
    ): { committed: true; directoryFsyncConfirmed: boolean; durabilityWarning?: string } {
        // Pre-Commit final defense: verify projectSnapshotIdentity + raw project_state.json bytes + SHA-256 BEFORE creating temp file
        if (!isValidProjectSnapshotIdentity(payload?.projectSnapshotIdentity)) {
            throw new Error('[PROJECT_STATE_IDENTITY_INVALID] Missing or malformed projectSnapshotIdentity');
        }
        if (!projectStatePath || !fs.existsSync(projectStatePath)) {
            throw new Error('[PROJECT_STATE_SNAPSHOT_UNAVAILABLE] Raw project_state.json not found');
        }

        let diskBytes: Buffer;
        try {
            const stateStat = fs.statSync(projectStatePath);
            if (!stateStat.isFile()) {
                throw new Error('project_state.json is not a regular file');
            }
            diskBytes = fs.readFileSync(projectStatePath);
        } catch (readErr: any) {
            throw new Error(`[PROJECT_STATE_SNAPSHOT_UNAVAILABLE] Unable to read raw project_state.json: ${readErr?.message || String(readErr)}`);
        }

        const actualDiskSha256 = computeProjectStateSha256(diskBytes);
        if (actualDiskSha256 !== payload.projectSnapshotIdentity.projectStateSha256) {
            throw new Error(
                `[PROJECT_STATE_SNAPSHOT_DRIFT] Disk project_state.json SHA-256 (${actualDiskSha256.slice(0, 12)}) ` +
                `differs from analysis-time SHA-256 (${payload.projectSnapshotIdentity.projectStateSha256.slice(0, 12)})`
            );
        }

        const targetDir = path.dirname(targetPath);
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }

        const tempPath = `${targetPath}.tmp.${Date.now()}.${process.pid}.${++VirtualDebugger._tempFileCounter}`;
        const reserveFd = fs.openSync(tempPath, 'wx');
        try {
            const serialized = JSON.stringify(payload);
            const buf = Buffer.from(serialized, 'utf-8');
            let offset = 0;
            while (offset < buf.length) {
                offset += fs.writeSync(reserveFd, buf, offset, buf.length - offset);
            }
            fs.closeSync(reserveFd);
        } catch (writeErr) {
            try { fs.closeSync(reserveFd); } catch { /* ignore */ }
            if (fs.existsSync(tempPath)) {
                try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
            }
            throw writeErr;
        }

        try {
            const tempStat = fs.lstatSync(tempPath);
            if (!tempStat.isFile() || tempStat.isSymbolicLink()) {
                throw new Error(`[SIMULATION_EVIDENCE_SECURITY] Invalid temporary file: ${tempPath}`);
            }

            const tempFd = fs.openSync(tempPath, 'r+');
            try {
                const fStat = fs.fstatSync(tempFd);
                if (!fStat.isFile() || fStat.size === 0) {
                    throw new Error(`[SIMULATION_EVIDENCE_TRUNCATION] Truncated temporary file (size=${fStat.size})`);
                }
                const tailSize = Math.min(64, fStat.size);
                const tailBuf = Buffer.alloc(tailSize);
                fs.readSync(tempFd, tailBuf, 0, tailSize, fStat.size - tailSize);
                const trailer = tailBuf.toString('utf-8').trimEnd();
                if (!trailer.endsWith('}')) {
                    throw new Error(`[SIMULATION_EVIDENCE_TRUNCATION] Invalid JSON trailer: "${trailer.slice(-5)}"`);
                }
                fs.fsyncSync(tempFd);
            } finally {
                fs.closeSync(tempFd);
            }

            fs.renameSync(tempPath, targetPath);
        } catch (preCommitErr) {
            if (fs.existsSync(tempPath)) {
                try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
            }
            throw preCommitErr;
        }

        // Post-Commit durability check: renameSync already replaced targetPath; never throw or revert to FAILED
        let directoryFsyncConfirmed = false;
        let durabilityWarning: string | undefined;
        try {
            const dirFd = fs.openSync(targetDir, 'r');
            try {
                fs.fsyncSync(dirFd);
                directoryFsyncConfirmed = true;
            } finally {
                fs.closeSync(dirFd);
            }
        } catch (dirErr: any) {
            durabilityWarning = dirErr?.message || String(dirErr);
            Logger.warn(`[SIMULATION_EVIDENCE_DURABILITY_UNCONFIRMED] Parent directory fsync failed after commit: ${durabilityWarning}`);
        }

        return { committed: true, directoryFsyncConfirmed, durabilityWarning };
    }

    public static loadRawProjectSnapshotReadOnly(workspaceRoot: string): {
        projectSnapshot?: GraphSnapshot;
        projectSnapshotIdentity?: ProjectSnapshotIdentity;
        projectSnapshotError?: string;
    } {
        if (!workspaceRoot) {
            return { projectSnapshotError: 'WORKSPACE_ROOT_UNAVAILABLE' };
        }
        const stateFile = path.join(workspaceRoot, 'synapse_data', 'project_state.json');
        if (!fs.existsSync(stateFile)) {
            return { projectSnapshotError: 'FILE_NOT_FOUND' };
        }

        try {
            const rawBytes = fs.readFileSync(stateFile);
            const projectStateSha256 = computeProjectStateSha256(rawBytes);
            let parsed: any = JSON.parse(rawBytes.toString('utf-8'));
            if (typeof parsed === 'string') parsed = JSON.parse(parsed);

            const nodes = Array.isArray(parsed?.nodes)
                ? parsed.nodes
                : (parsed?.nodes && typeof parsed.nodes === 'object' ? Object.values(parsed.nodes) : []);
            const edges = Array.isArray(parsed?.edges)
                ? parsed.edges
                : (parsed?.edges && typeof parsed.edges === 'object' ? Object.values(parsed.edges) : []);
            const clusters = Array.isArray(parsed?.clusters)
                ? parsed.clusters
                : (parsed?.clusters && typeof parsed.clusters === 'object' ? Object.values(parsed.clusters) : []);

            return {
                projectSnapshot: { nodes, edges, clusters },
                projectSnapshotIdentity: {
                    projectStateSha256,
                    rawNodeCount: nodes.length,
                    rawEdgeCount: edges.length,
                    rawClusterCount: clusters.length
                }
            };
        } catch (err: any) {
            const errMsg = err?.message || String(err);
            Logger.warn(`[VirtualDebugger] Failed read-only load of project_state.json: ${errMsg}`);
            return { projectSnapshotError: errMsg };
        }
    }

    private async generateIncompleteRunReport(
        workspaceRoot: string,
        currentRunMeta: CurrentRunMeta,
        projectSnapshot?: GraphSnapshot,
        projectSnapshotIdentity?: ProjectSnapshotIdentity,
        reportScope?: string,
        reportTarget?: string,
        selectionSource?: string,
        projectionIncompleteNotice?: string
    ): Promise<{ surgeryReportUri?: any; surgeryReportError?: string }> {
        if (!workspaceRoot) return {};
        try {
            const { ReportBundleGenerator } = require('./reporting/ReportBundleGenerator');
            const context: any = {
                snapshot: projectSnapshot ?? { nodes: [], edges: [], clusters: [] },
                projectSnapshot,
                projectSnapshotIdentity,
                currentRunMeta,
                projectionIncompleteNotice,
                metrics: { topImpactFiles: [], systemAssemblyPoints: [] },
                workspaceRoot,
                reportScope: reportScope || 'FULL_PROJECT',
                reportTarget: reportTarget || 'Project Root',
                selectionSource: selectionSource || 'USER_SELECTED'
            };
            const mdPath = await ReportBundleGenerator.generateBundle(context, workspaceRoot, {
                command: 'fetchSimulationDebug',
                scope: context.reportScope,
                target: context.reportTarget,
                selectionSource: context.selectionSource
            });
            return { surgeryReportUri: vscode.Uri.file(mdPath) };
        } catch (err: any) {
            const msg = err?.message || String(err);
            Logger.error(`[VirtualDebugger] Failed to generate incomplete-run report: ${msg}`);
            return { surgeryReportError: msg };
        }
    }

    /**
     * Harvests diagnostics from VS Code and maps them to the current project state.
     */
    public async performVirtualDebug(
        state: ProjectState,
        workspaceRoot: string,
        visibleClusterIds?: string[],
        reportScope?: string,
        reportTarget?: string,
        selectionSource?: string,
        reportProjection?: ReportProjectionIndex,
        canonicalOptions?: {
            scopeRequest?: ScopeSelectionRequest;
            requireEdgeId?: boolean;
            strictRealFileClassification?: boolean;
        }
    ): Promise<{
        evidence: any;
        reports: any[];
        analyzedNodeCount: number;
        runId?: string;
        projectSnapshotIdentity?: ProjectSnapshotIdentity;
        analysisInputIdentity?: AnalysisInputIdentity;
        analysisSnapshot?: Readonly<{ nodes: any[]; edges: any[]; clusters: any[] }>;
        outOfScopeBoundaryEdges?: ReadonlyArray<CanonicalEdgeRecord>;
        requestedScope?: RequestedScopeRecord;
        effectiveAnalysisPopulation?: EffectiveAnalysisPopulationRecord;
        edgeIdAccounting?: EdgeIdAccounting;
        derivedDisplay?: DerivedScopeDisplay;
        projectionStats?: ProjectionStats | null;
        projectionApplied?: boolean;
        persistenceStatus?: CurrentRunMeta['persistenceStatus'];
        surgeryReportUri?: any;
        surgeryReportError?: string;
    }> {
        const perfLog = (stage: string, context?: any) => {
            const mem = process.memoryUsage();
            console.log(`[MEM_TRACE] [${stage}]`, JSON.stringify({
                heapUsed: Math.round(mem.heapUsed / 1024 / 1024) + 'MB',
                heapTotal: Math.round(mem.heapTotal / 1024 / 1024) + 'MB',
                rss: Math.round(mem.rss / 1024 / 1024) + 'MB',
                external: Math.round(mem.external / 1024 / 1024) + 'MB',
                arrayBuffers: Math.round(((mem as any).arrayBuffers || 0) / 1024 / 1024) + 'MB',
                time: Date.now(),
                ...context
            }));
        };

        const runId = generateRunId();
        const rawInputNodeHint = Array.isArray(state?.nodes) ? state.nodes.length : undefined;
        const rawInputEdgeHint = Array.isArray(state?.edges) ? state.edges.length : undefined;
        perfLog('Phase 1 Start - Bootstrap / Graph Load', { inputNodes: rawInputNodeHint, inputEdges: rawInputEdgeHint });
        const phase1Start = Date.now();
        console.log("[STEP-1] VirtualDebug start");
        Logger.info(`[VirtualDebugger] Starting Virtual Debug (AAE Facade, runId=${runId})...`);

        const { projectSnapshot, projectSnapshotIdentity, projectSnapshotError } = VirtualDebugger.loadRawProjectSnapshotReadOnly(workspaceRoot);

        // Stage 1: Raw Input Validation & Plain-Object / Collection Normalization
        const rawValidation = validateAndNormalizeRawInput(state);
        if (!rawValidation.valid) {
            const invalidMeta: CurrentRunMeta = {
                runId,
                rawInputValidated: false,
                inputStatus: 'INVALID',
                analysisStatus: 'NOT_STARTED',
                persistenceStatus: 'NOT_ATTEMPTED',
                analyzerCount: 0,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                failureReason: rawValidation.reason || 'INVALID_RAW_INPUT',
                rawInputNodeCount: 0,
                rawInputEdgeCount: 0,
                rawInputClusterCount: 0,
                effectiveNodeCount: 0,
                effectiveEdgeCount: 0,
                effectiveClusterCount: 0,
                timestamp: Date.now()
            };
            Logger.error(`[VirtualDebugger] Raw input validation failed: ${invalidMeta.failureReason}`);
            const incompleteReport = await this.generateIncompleteRunReport(
                workspaceRoot,
                invalidMeta,
                projectSnapshot,
                projectSnapshotIdentity,
                reportScope,
                reportTarget,
                selectionSource
            );
            return {
                evidence: { version: 1, timestamp: Date.now(), findings: [] },
                reports: [],
                analyzedNodeCount: 0,
                ...incompleteReport
            };
        }

        const rawStateNodes = rawValidation.nodes;
        const rawStateEdges = rawValidation.edges;
        const allClusters = rawValidation.clusters;

        if (rawValidation.inputStatus === 'EMPTY_RAW_INPUT') {
            const emptyRawMeta: CurrentRunMeta = {
                runId,
                rawInputValidated: true,
                inputStatus: 'EMPTY_RAW_INPUT',
                analysisStatus: 'NOT_STARTED',
                persistenceStatus: 'NOT_ATTEMPTED',
                analyzerCount: 0,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                failureReason: 'RAW_INPUT_HAS_ZERO_NODES',
                rawInputNodeCount: 0,
                rawInputEdgeCount: rawStateEdges.length,
                rawInputClusterCount: allClusters.length,
                effectiveNodeCount: 0,
                effectiveEdgeCount: rawStateEdges.length,
                effectiveClusterCount: allClusters.length,
                timestamp: Date.now()
            };
            Logger.warn('[VirtualDebugger] Empty raw input (0 nodes); skipping filters, analysis, and evidence persistence.');
            const incompleteReport = await this.generateIncompleteRunReport(
                workspaceRoot,
                emptyRawMeta,
                projectSnapshot,
                projectSnapshotIdentity,
                reportScope,
                reportTarget,
                selectionSource
            );
            return {
                evidence: { version: 1, timestamp: Date.now(), findings: [] },
                reports: [],
                analyzedNodeCount: 0,
                ...incompleteReport
            };
        }

        // Stage 2: targetNodes / targetEdges construction + Filter A & Filter B
        const projectionRequested = Boolean(reportProjection) || isReportProjectionEnabled();
        let effectiveProjection: ReportProjectionIndex | null = null;
        if (projectionRequested) {
            const candidateProj = reportProjection || ReportProjectionSessionStore.get(workspaceRoot)?.projectionIndex || null;
            if (!candidateProj) {
                const lastFailure = ReportProjectionSessionStore.getLastFailure(workspaceRoot);
                if (lastFailure) {
                    throw new Error(formatProjectionFailureGuidance(lastFailure.reasonCode, lastFailure.detail));
                }
                throw new Error(formatProjectionFailureGuidance('INDEX_NOT_BUILT'));
            }
            const popCheck = validateProjectionPopulation({ edges: rawStateEdges }, candidateProj);
            if (!popCheck.ok) {
                throw new Error(formatProjectionFailureGuidance((popCheck.reason as ProjectionFailureCode) || 'POPULATION_INCLUSION_VIOLATION'));
            }
            effectiveProjection = candidateProj;
        }

        let targetNodes: any[] = [];
        let targetEdges: any[] = [];
        let targetClusters: any[] = allClusters;
        let outOfScopeBoundaryEdges: ReadonlyArray<CanonicalEdgeRecord> = [];
        let canonicalIdentityFromBuilder: AnalysisInputIdentity | undefined;
        let canonicalRequestedScope: RequestedScopeRecord | undefined;
        let canonicalEffectivePopulation: EffectiveAnalysisPopulationRecord | undefined;
        let canonicalEdgeIdAccounting: EdgeIdAccounting | undefined;
        let canonicalDerivedDisplay: DerivedScopeDisplay | undefined;
        let canonicalUsed = false;
        let projectionStats: ProjectionStats | null = null;
        let projectionApplied = false;
        let postVisibilityNodeCount = rawStateNodes.length;
        let phase2Start = Date.now();

        try {
            // P0 Canonical Analysis Input path: never re-collect from WebView/GraphModel, never rewrite endpoints to AGGREGATE_*
            const hasConfirmedStatusNodes = rawStateNodes.some((n: any) => n?.status === 'confirmed');
            const strictRealFileClassification =
                canonicalOptions?.strictRealFileClassification !== undefined
                    ? canonicalOptions.strictRealFileClassification
                    : (Boolean(canonicalOptions?.scopeRequest) || hasConfirmedStatusNodes);
            const requireEdgeId =
                canonicalOptions?.requireEdgeId !== undefined
                    ? canonicalOptions.requireEdgeId
                    : Boolean(canonicalOptions?.scopeRequest);

            let effectiveScopeRequest: ScopeSelectionRequest;
            if (canonicalOptions?.scopeRequest) {
                effectiveScopeRequest = canonicalOptions.scopeRequest;
            } else if (visibleClusterIds !== undefined) {
                effectiveScopeRequest = {
                    requestedMode: 'SELECTED_CLUSTER',
                    requestedClusterIds: [...visibleClusterIds],
                    selectionSource: 'API_CALL'
                };
            } else {
                effectiveScopeRequest = {
                    requestedMode: 'FULL_PROJECT',
                    requestedClusterIds: [],
                    selectionSource: 'DEFAULT_FULL_PROJECT'
                };
            }

            // Trigger any getter exceptions on rawStateNodes inside Stage 2 filter try/catch
            for (const n of rawStateNodes) {
                void n.cluster_id;
            }

            const canonicalRes = CanonicalAnalysisInputBuilder.build(
                { nodes: rawStateNodes, edges: rawStateEdges, clusters: allClusters },
                {
                    workspaceRoot,
                    scopeRequest: effectiveScopeRequest,
                    requireEdgeId,
                    strictRealFileClassification
                }
            );

            if (!canonicalRes.ok) {
                if (canonicalRes.failureCode === 'EMPTY_AFTER_FILTER') {
                    targetNodes = [];
                    targetEdges = [];
                    targetClusters = allClusters;
                    postVisibilityNodeCount = 0;
                } else {
                    throw new Error(
                        `CANONICAL_INPUT_BUILD_FAILED(${canonicalRes.failureCode}): ${(canonicalRes.failureDetails || []).join('; ')}`
                    );
                }
            } else {
                canonicalUsed = true;
                targetNodes = [...canonicalRes.snapshot!.nodes];
                targetEdges = [...canonicalRes.snapshot!.edges];
                targetClusters = [...canonicalRes.snapshot!.clusters];
                outOfScopeBoundaryEdges = canonicalRes.outOfScopeBoundaryEdges || [];
                canonicalIdentityFromBuilder = canonicalRes.analysisInputIdentity;
                canonicalRequestedScope = canonicalRes.requestedScope;
                canonicalEffectivePopulation = canonicalRes.effectiveAnalysisPopulation;
                canonicalEdgeIdAccounting = canonicalRes.edgeIdAccounting;
                canonicalDerivedDisplay = canonicalRes.derivedDisplay;
                postVisibilityNodeCount = targetNodes.length;
            }

            console.log("[AUDIT] VirtualDebugger Start");
            console.log("[AUDIT] state.nodes", targetNodes.length);
            console.log("[AUDIT] state.edges", targetEdges.length);
            console.log("[AUDIT] state.clusters", targetClusters.length);
            perfLog('Phase 1 End - Canonical Graph Loaded', { durationMs: Date.now() - phase1Start, targetNodes: targetNodes.length, targetEdges: targetEdges.length });
            phase2Start = Date.now();

            if (effectiveProjection && targetNodes.length > 0) {
                const projRes = ReportProjection.applyProjectionToEdges(targetEdges, effectiveProjection);
                targetEdges = projRes.projectedEdges;
                projectionStats = projRes.stats;
                projectionApplied = true;
                Logger.info(`[REPORT_PROJECTION] Policy=${projectionStats.policyId} | Input=${projectionStats.inputEdgeCount} | PreservedCALL=${projectionStats.preservedCallCount} (NonCpp=${projectionStats.preservedNonCppCallCount}) | PreservedINCLUDE=${projectionStats.preservedIncludeCount} | IsolatedCALL=${projectionStats.isolatedCallCount} → Projected=${projectionStats.projectedEdgeCount}`);
            }
        } catch (filterErr: any) {
            // P1-8-A: Stage 2 filter exception leaves inputStatus undefined (not finalized) with rawInputValidated=true
            const filterFailedMeta: CurrentRunMeta = {
                runId,
                rawInputValidated: true,
                inputStatus: undefined,
                analysisStatus: 'FAILED',
                persistenceStatus: 'NOT_ATTEMPTED',
                analyzerCount: 0,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                abortedByFatalError: true,
                failureReason: `INPUT_FILTER_STAGE_FAILED: ${filterErr?.message || String(filterErr)}`,
                rawInputNodeCount: rawStateNodes.length,
                rawInputEdgeCount: rawStateEdges.length,
                rawInputClusterCount: allClusters.length,
                effectiveNodeCount: 0,
                effectiveEdgeCount: 0,
                effectiveClusterCount: allClusters.length,
                timestamp: Date.now()
            };
            Logger.error(`[VirtualDebugger] Filter stage failed fatally: ${filterFailedMeta.failureReason}`);
            const incompleteReport = await this.generateIncompleteRunReport(
                workspaceRoot,
                filterFailedMeta,
                projectSnapshot,
                projectSnapshotIdentity,
                reportScope,
                reportTarget,
                selectionSource
            );
            return {
                evidence: { version: 1, timestamp: Date.now(), findings: [] },
                reports: [],
                analyzedNodeCount: 0,
                ...incompleteReport
            };
        }

        // Stage 3: Finalize post-filter inputStatus BEFORE ArchitectureAnalysisEngine
        const finalInputStatus = finalizePostFilterInputStatus(rawStateNodes.length, targetNodes.length);
        if (finalInputStatus === 'EMPTY_AFTER_FILTER') {
            const emptyFilterMeta: CurrentRunMeta = {
                runId,
                rawInputValidated: true,
                inputStatus: 'EMPTY_AFTER_FILTER',
                analysisStatus: 'NOT_STARTED',
                persistenceStatus: 'NOT_ATTEMPTED',
                analyzerCount: 0,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                failureReason: 'ALL_NODES_EXCLUDED_BY_FILTERS',
                rawInputNodeCount: rawStateNodes.length,
                rawInputEdgeCount: rawStateEdges.length,
                rawInputClusterCount: allClusters.length,
                postVisibilityNodeCount,
                effectiveNodeCount: 0,
                effectiveEdgeCount: targetEdges.length,
                effectiveClusterCount: allClusters.length,
                timestamp: Date.now()
            };
            Logger.warn(`[VirtualDebugger] Empty after filtering (raw=${rawStateNodes.length}, postVisibility=${postVisibilityNodeCount}, effective=0); skipping analysis and evidence persistence.`);
            const incompleteReport = await this.generateIncompleteRunReport(
                workspaceRoot,
                emptyFilterMeta,
                projectSnapshot,
                projectSnapshotIdentity,
                reportScope,
                reportTarget,
                selectionSource
            );
            return {
                evidence: { version: 1, timestamp: Date.now(), findings: [] },
                reports: [],
                analyzedNodeCount: 0,
                ...incompleteReport
            };
        }

        Logger.info(`[RUNTIME_SCOPE]\nvisibleClusters=${allClusters.length}\nvisibleNodes=${targetNodes.length}\nruntimeNodes=${targetNodes.length}`);

        Logger.info('[PRE_AAE_COLLAPSE]', allClusters.filter((c: any) => c?.collapsed === true).length);

        Logger.info('[VD-CHECKPOINT-1] Creating targetState');
        const targetState = { ...state, nodes: targetNodes, edges: targetEdges, clusters: targetClusters };
        console.log(
            '[VD_SNAPSHOT_BUILD]',
            {
                nodes: targetState.nodes?.length,
                edges: targetState.edges?.length,
                clusters: targetState.clusters?.length
            }
        );

        const nodesBefore = state.nodes;
        const edgesBefore = state.edges;
        const nodeCountBefore = rawStateNodes.length;
        const edgeCountBefore = rawStateEdges.length;

        Logger.info('[VD-CHECKPOINT-2] Stringifying hashBefore');
        const hashBefore = JSON.stringify(rawStateNodes.map((n: any) => n.status));

        Logger.info('[VD-CHECKPOINT-3] Getting diagnostics start');

        Logger.info('[VD-CHECKPOINT-3.1] Creating providers');
        const localProvider = new LocalDiagnosticProvider();
        const remoteProvider = new RemoteDiagnosticProvider();

        Logger.info('[VD-CHECKPOINT-3.2] Calling Promise.all');
        const [localDiags, remoteDiags] = await Promise.all([
            (async () => {
                Logger.info('[VD-CHECKPOINT-3.3] Local getDiagnostics start');
                const diags = await localProvider.getDiagnostics();
                Logger.info('[VD-CHECKPOINT-3.4] Local getDiagnostics end');
                return diags;
            })(),
            (async () => {
                Logger.info('[VD-CHECKPOINT-3.5] Remote getDiagnostics start');
                const diags = await remoteProvider.getDiagnostics();
                Logger.info('[VD-CHECKPOINT-3.6] Remote getDiagnostics end');
                return diags;
            })()
        ]);

        Logger.info('[VD-CHECKPOINT-4] Diagnostics ready');
        const allDiags = [...localDiags, ...remoteDiags];

        perfLog('Phase 2 End - VD Preparation', { durationMs: Date.now() - phase2Start, diagnostics: allDiags.length });
        const phase3Start = Date.now();

        Logger.info('[VD-CHECKPOINT-5] Loading analyzers');
        const { ArchitectureAnalysisEngine } = require('./analysis/ArchitectureAnalysisEngine');
        const { NecrosisAnalyzer } = require('./analysis/analyzers/NecrosisAnalyzer');
        const { FractureAnalyzer } = require('./analysis/analyzers/FractureAnalyzer');
        const { CycleAnalyzer } = require('./analysis/analyzers/CycleAnalyzer');
        const { BoundaryGuardAnalyzer } = require('./analysis/analyzers/BoundaryGuardAnalyzer');
        const { DependencyPressureAnalyzer } = require('./analysis/analyzers/DependencyPressureAnalyzer');
        const { SchemaViolationAnalyzer } = require('./analysis/analyzers/SchemaViolationAnalyzer');
        const { DeadEndAnalyzer } = require('./analysis/analyzers/DeadEndAnalyzer');
        const { BoundaryAnalyzer } = require('./analysis/analyzers/BoundaryAnalyzer');
        const { IsolatedNodeAnalyzer } = require('./analysis/analyzers/IsolatedNodeAnalyzer');
        const { ReportExporter } = require('./analysis/ReportExporter');
        const { ReportAggregator } = require('./analysis/aggregation/ReportAggregator');

        Logger.info('[VD-CHECKPOINT-6] Registering analyzers');
        const engine = new ArchitectureAnalysisEngine();
        engine.registerAnalyzer(new NecrosisAnalyzer());
        engine.registerAnalyzer(new FractureAnalyzer());
        engine.registerAnalyzer(new BoundaryAnalyzer({
            outOfScopeBoundaryEdges,
            strictCanonicalPathContract: canonicalUsed
        })); // Added for Semantic Boundary Discovery
        engine.registerAnalyzer(new CycleAnalyzer());
        engine.registerAnalyzer(new BoundaryGuardAnalyzer());
        engine.registerAnalyzer(new DependencyPressureAnalyzer());
        engine.registerAnalyzer(new SchemaViolationAnalyzer());
        engine.registerAnalyzer(new DeadEndAnalyzer());
        console.log('[ASR_SCOPE]', {
            expanded: visibleClusterIds?.length || 0,
            collapsed: (targetState.clusters?.length || 0) - (visibleClusterIds?.length || 0)
        });

        console.log('[ASR_GRAPH_INPUT]', {
            nodes: targetState.nodes?.length,
            edges: targetState.edges?.length,
            clusters: targetState.clusters?.length,
            diagnostics: allDiags.length
        });
        console.log('[ASR_GRAPH_SAMPLE]', {
            firstNodes: targetState.nodes?.slice(0, 5).map((n: any) => n.id),
            firstEdges: targetState.edges?.slice(0, 5).map((e: any) => `${e.from}->${e.to}`)
        });
        const filterPoliciesApplied: string[] = canonicalEffectivePopulation
            ? [...canonicalEffectivePopulation.filterPoliciesApplied]
            : ['BUILD_OR_PACKAGING_ASSET', 'PLATFORM_HEADER_POLICY', 'ARCHITECTURE_HEADER_POLICY'];
        if (projectionApplied && effectiveProjection) {
            filterPoliciesApplied.push(effectiveProjection.policyId);
        }

        const analysisSnapshot = deepFreezeSnapshot({ nodes: targetNodes, edges: targetEdges, clusters: targetClusters });
        const scopeMode: ScopeMode = canonicalRequestedScope
            ? canonicalRequestedScope.effectiveScopeMode
            : (visibleClusterIds !== undefined ? 'SELECTED_CLUSTER' : 'FULL_PROJECT');

        let analysisInputIdentity: AnalysisInputIdentity;
        if (canonicalUsed && canonicalIdentityFromBuilder && canonicalRequestedScope && canonicalEffectivePopulation) {
            if (projectionApplied && effectiveProjection) {
                const recomputedV2Sha = computeCanonicalAnalysisInputSha256({
                    nodes: analysisSnapshot.nodes,
                    edges: analysisSnapshot.edges,
                    outOfScopeBoundaryEdges,
                    clusters: analysisSnapshot.clusters,
                    filterPoliciesApplied,
                    filterPolicyVersion: CANONICAL_FILTER_POLICY_VERSION,
                    classificationContractVersion: CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
                    requestedScope: {
                        requestedMode: canonicalRequestedScope.requestedMode,
                        requestedClusterIds: canonicalRequestedScope.requestedClusterIds,
                        effectiveScopeMode: canonicalRequestedScope.effectiveScopeMode
                    },
                    effectiveScopeClusterIds: canonicalEffectivePopulation.effectiveScopeClusterIds
                });
                analysisInputIdentity = {
                    ...canonicalIdentityFromBuilder,
                    analysisGraphSha256: recomputedV2Sha,
                    effectiveNodeCount: analysisSnapshot.nodes.length,
                    effectiveEdgeCount: analysisSnapshot.edges.length,
                    effectiveClusterCount: analysisSnapshot.clusters.length,
                    filterPoliciesApplied: [...filterPoliciesApplied]
                };
            } else {
                analysisInputIdentity = canonicalIdentityFromBuilder;
            }
        } else {
            analysisInputIdentity = buildAnalysisInputIdentity(analysisSnapshot, filterPoliciesApplied);
        }

        let evidenceBundle: any;
        let executionSummary: {
            analysisStatus: CurrentRunMeta['analysisStatus'];
            analyzerCount: number;
            completedAnalyzerCount: number;
            failedAnalyzers: string[];
            abortedByFatalError: boolean;
            failureReason?: string;
        };

        try {
            const runOutcome = engine.runWithSummary(targetState, allDiags, workspaceRoot);
            evidenceBundle = runOutcome.evidenceBundle;
            executionSummary = runOutcome.executionSummary;
        } catch (engineErr: any) {
            evidenceBundle = { version: 1, timestamp: Date.now(), findings: [] };
            executionSummary = {
                analysisStatus: 'FAILED',
                analyzerCount: 0,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                abortedByFatalError: true,
                failureReason: `ENGINE_RUN_FATAL: ${engineErr?.message || String(engineErr)}`
            };
        }

        const currentRunMeta: CurrentRunMeta = {
            runId,
            rawInputValidated: true,
            inputStatus: 'VALID',
            analysisStatus: executionSummary.analysisStatus,
            persistenceStatus: 'NOT_ATTEMPTED',
            analyzerCount: executionSummary.analyzerCount,
            completedAnalyzerCount: executionSummary.completedAnalyzerCount,
            failedAnalyzers: executionSummary.failedAnalyzers,
            abortedByFatalError: executionSummary.abortedByFatalError,
            failureReason: executionSummary.failureReason,
            rawInputNodeCount: rawStateNodes.length,
            rawInputEdgeCount: rawStateEdges.length,
            rawInputClusterCount: allClusters.length,
            postVisibilityNodeCount,
            effectiveNodeCount: targetNodes.length,
            effectiveEdgeCount: targetEdges.length,
            effectiveClusterCount: targetClusters.length,
            timestamp: Date.now()
        };

        perfLog('Phase 3 End - Analyzer / Aggregation', { durationMs: Date.now() - phase3Start, findings: evidenceBundle.findings.length });
        const phase4Start = Date.now();

        Logger.info(`[CHECKPOINT-A] AAE returned`);
        console.log('[AAE_RESULT]', {
            findings: evidenceBundle.findings.length,
            necrosis: evidenceBundle.findings.filter((f: any) => f.type === 'necrosis').length,
            fracture: evidenceBundle.findings.filter((f: any) => f.type === 'fracture').length,
            cycle: evidenceBundle.findings.filter((f: any) => f.type === 'cycle').length
        });

        console.log('VD_OUTPUT_FINDINGS', evidenceBundle.findings.length);

        // DT-B1: Evidence Generation Phase
        const simEvidenceGen = evidenceBundle.findings.filter((f: any) => f.type === 'SIMULATION' || f.evidenceType === 'SIMULATION');
        const propEvidenceGen = evidenceBundle.findings.filter((f: any) => f.type === 'PROPAGATION' || f.evidenceType === 'PROPAGATION');
        const cascadeEvidenceGen = evidenceBundle.findings.filter((f: any) => f.type === 'CASCADE' || f.evidenceType === 'CASCADE');

        console.log(`[DT-B1] VirtualDebug Evidence Gen:\n  SIMULATION=${simEvidenceGen.length}\n  PROPAGATION=${propEvidenceGen.length}\n  CASCADE=${cascadeEvidenceGen.length}`);

        if (simEvidenceGen.length === 0) {
            console.log(`[DT-B1.5] Samples of other evidence types:\n`, JSON.stringify(evidenceBundle.findings.slice(0, 5).map((f: any) => ({ type: f.type, evidenceType: f.evidenceType, semanticType: f.semanticType })), null, 2));
        }
        Logger.info(`[CHECKPOINT-A1] findings=${evidenceBundle.findings.length}`);

        const persistenceBlockReasons: string[] = [];
        if (!workspaceRoot) {
            persistenceBlockReasons.push('WORKSPACE_ROOT_UNAVAILABLE');
        }
        if (currentRunMeta.abortedByFatalError || currentRunMeta.analysisStatus === 'FAILED') {
            if (!currentRunMeta.failureReason) {
                persistenceBlockReasons.push('ANALYSIS_FAILED');
            }
        } else if (currentRunMeta.analysisStatus !== 'COMPLETED' && currentRunMeta.analysisStatus !== 'PARTIAL') {
            persistenceBlockReasons.push('ANALYSIS_NOT_COMPLETABLE');
        } else if (
            currentRunMeta.completedAnalyzerCount + currentRunMeta.failedAnalyzers.length !==
            currentRunMeta.analyzerCount
        ) {
            persistenceBlockReasons.push('ANALYZER_SETTLEMENT_MISMATCH');
        }

        if (workspaceRoot) {
            if (!projectSnapshotIdentity) {
                persistenceBlockReasons.push(
                    `PROJECT_STATE_SNAPSHOT_UNAVAILABLE: ${projectSnapshotError || 'FILE_MISSING_OR_UNREADABLE'}`
                );
            } else if (!isValidProjectSnapshotIdentity(projectSnapshotIdentity)) {
                persistenceBlockReasons.push('PROJECT_STATE_IDENTITY_INVALID');
            }
        }

        const canPersistEvidence =
            Boolean(workspaceRoot) &&
            !currentRunMeta.abortedByFatalError &&
            (currentRunMeta.analysisStatus === 'COMPLETED' || currentRunMeta.analysisStatus === 'PARTIAL') &&
            currentRunMeta.completedAnalyzerCount + currentRunMeta.failedAnalyzers.length === currentRunMeta.analyzerCount &&
            Boolean(projectSnapshotIdentity) &&
            isValidProjectSnapshotIdentity(projectSnapshotIdentity);

        if (canPersistEvidence && projectSnapshotIdentity) {
            const simContextPath = require('path').join(workspaceRoot, 'synapse_report', 'surgery', 'simulation_evidence.json');
            const projectStatePath = require('path').join(workspaceRoot, 'synapse_data', 'project_state.json');
            const useV2Schema = Boolean(
                canonicalUsed &&
                canonicalRequestedScope &&
                canonicalEffectivePopulation &&
                canonicalEdgeIdAccounting &&
                canonicalDerivedDisplay &&
                !projectionApplied
            );
            const savedExecutionMeta: SavedExecutionMeta = {
                schemaVersion: useV2Schema ? 2 : 1,
                runId,
                inputStatus: 'VALID',
                analysisStatus: currentRunMeta.analysisStatus as 'COMPLETED' | 'PARTIAL',
                analyzerCount: currentRunMeta.analyzerCount,
                completedAnalyzerCount: currentRunMeta.completedAnalyzerCount,
                failedAnalyzers: currentRunMeta.failedAnalyzers,
                rawInputNodeCount: currentRunMeta.rawInputNodeCount,
                rawInputEdgeCount: currentRunMeta.rawInputEdgeCount,
                rawInputClusterCount: currentRunMeta.rawInputClusterCount,
                effectiveNodeCount: currentRunMeta.effectiveNodeCount,
                effectiveEdgeCount: currentRunMeta.effectiveEdgeCount,
                effectiveClusterCount: currentRunMeta.effectiveClusterCount,
                postVisibilityNodeCount,
                timestamp: Date.now()
            };
            const simulationContext: any = {
                timestamp: Date.now(),
                runId,
                executionMeta: savedExecutionMeta,
                projectSnapshotIdentity,
                analysisInputIdentity,
                scopeMode,
                ...(useV2Schema
                    ? {
                          requestedScope: canonicalRequestedScope,
                          effectiveAnalysisPopulation: canonicalEffectivePopulation,
                          edgeIdAccounting: canonicalEdgeIdAccounting,
                          derivedDisplay: canonicalDerivedDisplay
                      }
                    : {}),
                evidenceBundle: evidenceBundle,
                visibleClusterIds: canonicalEffectivePopulation
                    ? [...canonicalEffectivePopulation.effectiveScopeClusterIds]
                    : visibleClusterIds
            };

            Logger.info('[SIM_CONTEXT]', {
                findings: evidenceBundle?.findings?.length ?? 0,
                clusters: visibleClusterIds?.length ?? 0,
                analysisStatus: savedExecutionMeta.analysisStatus
            });

            console.log(`[DATA_TRACE] VirtualDebugger before write: findings=${simulationContext.evidenceBundle?.findings?.length}, path=${simContextPath}`);
            try {
                const saveResult = VirtualDebugger.writeSimulationEvidenceAtomicallySync(
                    simContextPath,
                    simulationContext,
                    projectStatePath
                );
                currentRunMeta.persistenceStatus = 'SAVED';
                if (!saveResult.directoryFsyncConfirmed) {
                    currentRunMeta.durabilityUnconfirmed = true;
                }
                perfLog('Phase 4 End - Evidence Serialization / File Write', { durationMs: Date.now() - phase4Start, fileSize: fs.statSync(simContextPath).size });
            } catch (saveErr: any) {
                currentRunMeta.persistenceStatus = 'FAILED';
                currentRunMeta.failureReason = appendFailureReason(currentRunMeta.failureReason, [
                    `EVIDENCE_PERSISTENCE_FAILED: ${saveErr?.message || String(saveErr)}`
                ]);
                Logger.error(`[VirtualDebugger] Atomic save failed (Pre-Commit; existing evidence preserved if rename did not run): ${currentRunMeta.failureReason}`);
                perfLog('Phase 4 End - Evidence Serialization / File Write FAILED', { durationMs: Date.now() - phase4Start });
            }
        } else {
            currentRunMeta.persistenceStatus = 'NOT_ATTEMPTED';
            currentRunMeta.failureReason = appendFailureReason(currentRunMeta.failureReason, persistenceBlockReasons);
            Logger.warn(`[VirtualDebugger] Skipping simulation_evidence.json overwrite (analysisStatus=${currentRunMeta.analysisStatus}, reason=${currentRunMeta.failureReason || 'NONE'}).`);
        }
        const phase5Start = Date.now();

        // [v0.3.34.31] Dump Boundary Analysis Report for Semantic Discovery Verification
        if (workspaceRoot && currentRunMeta.persistenceStatus === 'SAVED') {
            try {
                const { BoundaryAnalysisReportBuilder } = require('./reporting/BoundaryAnalysisReportBuilder');
                const bReport = BoundaryAnalysisReportBuilder.build(evidenceBundle);
                const bReportPath = require('path').join(workspaceRoot, 'synapse_report', 'BoundaryAnalysisReport.md');
                require('fs').writeFileSync(bReportPath, bReport, 'utf-8');
                Logger.info(`[BoundaryGraphBuilder] Dumped BoundaryAnalysisReport to ${bReportPath}`);
            } catch (err) {
                Logger.error('[BoundaryGraphBuilder] Failed to build BoundaryAnalysisReport', err);
            }
        }

        // P0 Ownership Boundary: keep `analysisSnapshot` deeply frozen while giving downstream
        // legacy mutating consumers (ReportAggregator, ReasoningEngine/TarjanSCC, ClusterBridgeAnalyzer,
        // ValidationEngine) an isolated mutable deep clone.
        const reasoningTargetState: any = {
            ...targetState,
            nodes: deepCloneJsonLossless(analysisSnapshot.nodes),
            edges: deepCloneJsonLossless(analysisSnapshot.edges),
            clusters: deepCloneJsonLossless(analysisSnapshot.clusters)
        };

        Logger.info(`[CHECKPOINT-B] before aggregate`);
        perfLog("Phase 4.2 Start - ReportAggregator");
        const aggregatedBundle = ReportAggregator.aggregate(evidenceBundle, reasoningTargetState);
        perfLog("Phase 4.2 End - ReportAggregator");
        Logger.info(`[CHECKPOINT-C] after aggregate`);

        const { ReasoningEngine } = require('./analysis/reasoning/ReasoningEngine');
        Logger.info(`[CHECKPOINT-D] before reason`);
        perfLog("Phase 4.3 Start - ReasoningEngine");
        const reasonedBundle = ReasoningEngine.reason(aggregatedBundle, reasoningTargetState, visibleClusterIds);
        perfLog("Phase 4.3 End - ReasoningEngine");
        Logger.info(`[CHECKPOINT-E] after reason`);

        // [v0.3.35] Fix empty array fallback bug
        const { ClusterBridgeAnalyzer } = require('./analysis/ClusterBridgeAnalyzer');
        const activeClusterIds = visibleClusterIds !== undefined
            ? visibleClusterIds
            : allClusters.map((c: any) => c.id);
        Logger.info(`[VD_BRIDGE_SCOPE] Using ${visibleClusterIds?.length ? 'VISIBLE' : 'ALL'} clusters (count=${activeClusterIds.length})`);
        console.log('[COUPLING_CALL]', {
            activeClusterIds: activeClusterIds.length,
            nodes: reasoningTargetState.nodes?.length,
            edges: reasoningTargetState.edges?.length
        });
        const bridges = ClusterBridgeAnalyzer.analyzeVisibleClusters(activeClusterIds, reasoningTargetState.nodes || [], reasoningTargetState.edges || [], reasoningTargetState.clusters);
        console.log('[COUPLING_RESULT]', { bridges: bridges.length });
        reasonedBundle.clusterBridges = bridges;
        Logger.info(`[CHECKPOINT-E1] after ClusterBridgeAnalyzer`);
        Logger.info('[POST_AAE_COLLAPSE]', (Array.isArray(state.clusters) ? state.clusters : Object.values(state.clusters || {})).filter((c: any) => c?.collapsed === true).length);
        Logger.info('[POST_AAE_VISIBLE]', visibleClusterIds?.length || 0);


        let surgeryReportUri: any = null;
        let surgeryReportError: string | undefined = undefined;
        if (workspaceRoot) {
            Logger.info(`[CHECKPOINT-F] before ValidationEngine execution (Surgery Pipeline)`);
            const fs = require('fs');
            const path = require('path');

            // Phase 1: Temporary JSON dump for CLI compatibility / debugging
            if (process.env.SYNAPSE_DEBUG_DUMP === 'true') {
                const tempStatePath = path.join(workspaceRoot, 'synapse_report', 'temp_target_state.json');
                fs.mkdirSync(path.join(workspaceRoot, 'synapse_report'), { recursive: true });
                fs.writeFileSync(tempStatePath, JSON.stringify(reasoningTargetState), 'utf8');
                console.log("[ASR] temp dump ok");
            }

            try {
                // 1. Run Validation Engine directly
                Logger.info(`[Laboratory] Running Validation Engine in-memory`);
                console.log("[ASR] validation start");

                // Construct GraphSnapshot from mutable working copy (analysisSnapshot remains deeply frozen)
                const snapshot: GraphSnapshot = {
                    nodes: reasoningTargetState.nodes || [],
                    edges: reasoningTargetState.edges || [],
                    clusters: reasoningTargetState.clusters || []
                };

                console.log(
                    '[ASR_SNAPSHOT]',
                    {
                        nodes: snapshot.nodes.length,
                        edges: snapshot.edges.length,
                        clusters: snapshot.clusters?.length ?? 0
                    }
                );

                console.log(
                    '[ASR_CLUSTER_SAMPLE]',
                    snapshot.clusters
                        ?.slice(0, 20)
                        .map((c: any) => ({
                            id: c.id,
                            collapsed: c.collapsed
                        }))
                );

                // Run Graph Edge Aggregator to generate IntentEdge Cache for ASR Evidence Layer
                const edgeMap = new Map<string, any>();
                for (const e of snapshot.edges) {
                    const fromId = e.originalFrom || e.from;
                    const toId = e.originalTo || e.to;
                    if (!fromId || !toId) continue;
                    const key = `${fromId}|${toId}`;
                    if (!edgeMap.has(key)) {
                        const isGhost = (e.originalFrom && e.from.includes('AGGREGATE')) || (e.originalTo && e.to.includes('AGGREGATE'));
                        edgeMap.set(key, { source: fromId, target: toId, evidenceCount: 0, isGhost });
                    }
                    edgeMap.get(key).evidenceCount += (e.weight ?? 1);
                }
                const intentEdges = Array.from(edgeMap.values());

                const analysisMode = visibleClusterIds !== undefined ? 'SELECTED_CLUSTER' : 'GLOBAL';
                const selectedClusters = visibleClusterIds || [];
                const nodeCount = snapshot.nodes.length;
                const edgeCount = snapshot.edges.length;
                const visibleClusterCount = visibleClusterIds?.length || (snapshot.clusters?.length ?? 0);

                console.log("[SCOPE_AUDIT]", {
                    analysisMode,
                    selectedClusters,
                    nodeCount,
                    edgeCount,
                    visibleClusterCount
                });

                perfLog("Phase 4.4 Start - ValidationEngine");
                let context: any;
                try {
                    context = await new Promise((resolve, reject) => {
                        const { Worker } = require('worker_threads');
                        const path = require('path');
                        const fs = require('fs');
                        
                        const tempStatePath = path.join(workspaceRoot, 'synapse_report', 'temp_target_state.json');
                        fs.mkdirSync(path.dirname(tempStatePath), { recursive: true });
                        fs.writeFileSync(tempStatePath, JSON.stringify(snapshot));
                        
                        const workerCode = `
                            const { parentPort, workerData } = require('worker_threads');
                            const fs = require('fs');
                            const { ValidationEngine } = require(workerData.enginePath);
                            try {
                                const data = JSON.parse(fs.readFileSync(workerData.snapshotPath, 'utf8'));
                                const snapshot = {
                                    nodes: data.nodes || [],
                                    edges: data.edges || [],
                                    clusters: data.clusters || []
                                };
                                const context = ValidationEngine.analyzeState(snapshot, 1, workerData.workspaceRoot, workerData.intentEdges);
                                parentPort.postMessage({ success: true, context });
                            } catch (err) {
                                parentPort.postMessage({ success: false, error: err.message, stack: err.stack });
                            }
                        `;
                        const worker = new Worker(workerCode, {
                            eval: true,
                            workerData: {
                                snapshotPath: tempStatePath,
                                workspaceRoot,
                                intentEdges,
                                enginePath: path.join(__dirname, 'validation', 'ValidationEngine.js')
                            }
                        });
                        worker.on('message', (msg: any) => {
                            if (msg.success) resolve(msg.context);
                            else reject(new Error(msg.error + "\\n" + msg.stack));
                        });
                        worker.on('error', reject);
                        worker.on('exit', (code: number) => {
                            if (code !== 0) reject(new Error(`Worker stopped with exit code ${code}`));
                        });
                    });
                } catch (e: any) {
                    Logger.error(`ValidationEngine Worker failed: ${e.message}`);
                    console.log("[ASR] Worker failed, falling back to sync", e.message);
                    context = ValidationEngine.analyzeState(snapshot, 1, workspaceRoot, intentEdges);
                }
                perfLog("Phase 4.4 End - ValidationEngine");
                (context as any).reportScope = canonicalDerivedDisplay?.scopeLabel || reportScope || 'FULL_PROJECT';
                (context as any).reportTarget = canonicalDerivedDisplay?.targetSummary || reportTarget || 'Project Root';
                (context as any).selectionSource = canonicalRequestedScope?.selectionSource || selectionSource || 'DEFAULT_FULL_PROJECT';
                (context as any).effectiveAnalysisPopulation = canonicalEffectivePopulation;
                (context as any).requestedScopeRecord = canonicalRequestedScope;
                (context as any).lineageMeta = {
                    runId,
                    projectStateSha256: projectSnapshotIdentity?.projectStateSha256,
                    analysisGraphSha256: analysisInputIdentity.analysisGraphSha256
                };
                console.log("[ASR] validation exit 0");

                try {
                    const { ReasoningPipelineRunner } = require('./reasoning/ReasoningPipelineRunner');
                    perfLog("Phase 4.5 Start - ReasoningPipelineRunner");
                    const answerBundle = ReasoningPipelineRunner.run(snapshot, context);
                    perfLog("Phase 4.5 End - ReasoningPipelineRunner");
                    (context as any).answerBundle = answerBundle;
                    console.log("[REASONING] bundle attached");
                    console.log("[REASONING]", answerBundle?.extensionPoints?.length);
                    console.log("[REASONING_CONTEXT]", !!(context as any).answerBundle);
                } catch (reasoningErr: any) {
                    console.log("[ASR] reasoning pipeline failed", reasoningErr.message);
                    console.error("[REASONING] failed", reasoningErr);
                }

                console.log(
                    '[ASR_CTX]',
                    {
                        findings: (context.metrics as any).findings?.length,
                        communities: (context.metrics as any).communities?.length,
                        species: (context.metrics as any).species?.length,
                        diagnostics: (context.metrics as any).diagnostics?.length
                    }
                );

                console.log(
                    '[ASR_REPORT_INPUT]',
                    Object.keys(context.metrics)
                );

                // 2. Run generate_surgery_report logic
                Logger.info(`[Laboratory] Generating Surgery Report (SIMULATION_DEBUG)...`);
                console.log("[ASR] surgery start");

                (context as any).currentRunMeta = currentRunMeta;
                (context as any).projectSnapshot = projectSnapshot;
                (context as any).projectSnapshotIdentity = projectSnapshotIdentity;
                (context as any).expectedAnalysisInputIdentity = analysisInputIdentity;

                const { ReportBundleGenerator } = require('./reporting/ReportBundleGenerator');
                perfLog("Phase 5.1 Start - ReportBundleGenerator");
                const mdPath = currentRunMeta.persistenceStatus === 'SAVED'
                    ? await ReportBundleGenerator.generateInitialVirtualDebugBundle({
                        context,
                        rootPath: workspaceRoot,
                        message: { command: 'fetchSimulationDebug', scope: (context as any).reportScope, target: (context as any).reportTarget, selectionSource: (context as any).selectionSource },
                        currentRunMeta,
                        projectSnapshotIdentity,
                        expectedAnalysisInputIdentity: analysisInputIdentity,
                        analysisSnapshot,
                        outOfScopeBoundaryEdges,
                        requestedScope: canonicalRequestedScope,
                        effectiveAnalysisPopulation: canonicalEffectivePopulation
                    })
                    : await ReportBundleGenerator.generateBundle(
                        {
                            ...context,
                            projectionIncompleteNotice: projectionRequested ? 'PROJECTION_NOT_REUSED (INCOMPLETE_RUN)' : undefined
                        },
                        workspaceRoot,
                        { command: 'fetchSimulationDebug', scope: (context as any).reportScope, target: (context as any).reportTarget, selectionSource: (context as any).selectionSource }
                    );
                console.log("[ASR] surgery exit 0");
                perfLog("Phase 5.1 End - ReportBundleGenerator", { mdSize: require("fs").statSync(mdPath).size });

                surgeryReportUri = vscode.Uri.file(mdPath);
                console.log("[ASR] report generated", surgeryReportUri.fsPath);
            } catch (err: any) {
                surgeryReportError = err?.message || String(err);
                Logger.error(`[Surgery Error] Engine execution failed: ${surgeryReportError}`);
                console.log("[ASR] execution failed", surgeryReportError);
                if (err.stack) Logger.error(`STACK: ${err.stack}`);
            }
            Logger.info(`[CHECKPOINT-G] after ValidationEngine execution`);
        }

        // Extract reports from necrosis findings for the Markdown report
        const reports = evidenceBundle.findings
            .filter((f: any) => f.type === 'necrosis')
            .map((f: any) => ({
                nodeId: f.nodeId,
                message: f.message,
                severity: f.severity,
                line: 0 // Placeholder, as line is no longer strictly needed for the summary
            }));

        const necroCount = evidenceBundle.findings.filter((f: any) => f.type === 'necrosis').length;
        const fractureCount = evidenceBundle.findings.filter((f: any) => f.type === 'fracture').length;
        Logger.info(`[VirtualDebugger] Scan complete: ${necroCount} necrosis, ${fractureCount} fractures.`);

        // --- [VP-01] Cycle Match Test ---
        const { LogicAnalyzer } = require('./LogicAnalyzer');
        const legacyAnalyzer = new LogicAnalyzer();
        const legacyInputState = Array.isArray(state.nodes)
            ? state
            : { ...state, nodes: rawStateNodes, edges: rawStateEdges, clusters: allClusters };
        const legacyAllIssues = legacyAnalyzer.analyze(legacyInputState);
        const legacyCycles = legacyAllIssues.filter((i: any) => i.type === 'circular');

        const newCycles = evidenceBundle.findings.filter((f: any) => f.type === 'cycle');

        const legacyCount = legacyCycles.length;
        const newCount = newCycles.length;

        const legacyNodesStr = JSON.stringify(legacyCycles.map((c: any) => c.nodeIds).sort());
        const newNodesStr = JSON.stringify(newCycles.map((c: any) => c.nodeIds).sort());

        const legacyPaths = JSON.stringify(legacyCycles.map((c: any) => c.message).sort());
        const newPaths = JSON.stringify(newCycles.map((c: any) => c.message).sort());

        if (legacyCount === newCount && legacyNodesStr === newNodesStr && legacyPaths === newPaths) {
            Logger.info(`[VP-01] Cycle Match Test: PASS (Count: ${newCount}, Exact Node & Path Match)`);
        } else {
            Logger.error(`[VP-01] Cycle Match Test: FAIL`);
            Logger.error(`Legacy Count: ${legacyCount}, New Count: ${newCount}`);
            // [v0.3.34.8] Prevent massive JSON dump that freezes terminal and Extension Host
            Logger.error(`[VP-01] Mismatch details omitted for huge graphs to prevent OOM/freezing.`);
        }
        // --------------------------------

        // --- [VP-03] Boundary & Pressure Match Test ---
        const legacyArchViolations = legacyAllIssues.filter((i: any) => i.type === 'architecture-violation');

        // Split legacy pressures
        const legacyBottleneck = legacyAllIssues.filter((i: any) => i.type === 'bottleneck' && i.message.includes('병목 지점 의심'));
        const legacyHint = legacyAllIssues.filter((i: any) => (i.type === 'bottleneck' && i.message.includes('[Hint]')) || i.type === 'warning');

        const newBoundaries = evidenceBundle.findings.filter((f: any) => f.type === 'boundary');

        // Split new pressures
        const newBottleneck = evidenceBundle.findings.filter((f: any) => f.type === 'pressure' && f.pressureType === 'bottleneck');
        const newHint = evidenceBundle.findings.filter((f: any) => f.type === 'pressure' && (f.pressureType === 'warning' || f.pressureType === 'fan-out' || f.pressureType === 'fan-in'));

        Logger.info(`[VP-03-SPLIT] Legacy Bottleneck: ${legacyBottleneck.length}, New Bottleneck: ${newBottleneck.length}`);
        Logger.info(`[VP-03-SPLIT] Legacy Hint: ${legacyHint.length}, New Hint: ${newHint.length}`);

        const legacyPressures = legacyBottleneck.length + legacyHint.length;
        const newPressures = newBottleneck.length + newHint.length;

        // LogicAnalyzer.detectDeterministicViolations also emits 'architecture-violation', so legacy might be slightly larger.
        if (newBoundaries.length <= legacyArchViolations.length && newPressures === legacyPressures) {
            Logger.info(`[VP-03] Boundary & Pressure Match Test: PASS (Boundary: ${newBoundaries.length}, Pressure: ${newPressures})`);
        } else {
            Logger.warn(`[VP-03] Boundary/Pressure Count Mismatch. Legacy Arch: ${legacyArchViolations.length}, New Boundary: ${newBoundaries.length} / Legacy Pressure: ${legacyPressures}, New Pressure: ${newPressures}`);
        }
        // --------------------------------

        // --- [VP-04] Schema Match Test ---
        const legacySchemas = legacyAllIssues.filter((i: any) => i.type === 'schema-violation');
        const newSchemas = evidenceBundle.findings.filter((f: any) => f.type === 'schema');
        if (legacySchemas.length === newSchemas.length) {
            Logger.info(`[VP-04] Schema Match Test: PASS (${newSchemas.length})`);
        } else {
            Logger.error(`[VP-04] Schema Match Test: FAIL (Legacy: ${legacySchemas.length}, New: ${newSchemas.length})`);
        }
        // --------------------------------

        // --- [VP-05] DeadEnd Match Test ---
        const legacyDeadEnds = legacyAllIssues.filter((i: any) => i.type === 'dead-end');
        const newDeadEnds = evidenceBundle.findings.filter((f: any) => f.type === 'structural' && f.structuralType === 'dead-end');
        if (legacyDeadEnds.length === newDeadEnds.length) {
            Logger.info(`[VP-05] DeadEnd Match Test: PASS (${newDeadEnds.length})`);
        } else {
            Logger.error(`[VP-05] DeadEnd Match Test: FAIL (Legacy: ${legacyDeadEnds.length}, New: ${newDeadEnds.length})`);
        }
        // --------------------------------

        // --- [VP-06] Isolated Match Test ---
        const legacyIsolated = legacyAllIssues.filter((i: any) => i.type === 'isolated');
        const newIsolated = evidenceBundle.findings.filter((f: any) => f.type === 'structural' && f.structuralType === 'isolated');
        if (legacyIsolated.length === newIsolated.length) {
            Logger.info(`[VP-06] Isolated Match Test: PASS (${newIsolated.length})`);
        } else {
            Logger.error(`[VP-06] Isolated Match Test: FAIL (Legacy: ${legacyIsolated.length}, New: ${newIsolated.length})`);
        }
        // --------------------------------

        // --- [VP-02] State Mutation Check (After) ---
        const nodeCountAfter = Array.isArray(state.nodes) ? state.nodes.length : Object.keys(state.nodes || {}).length;
        const edgeCountAfter = Array.isArray(state.edges) ? state.edges.length : Object.keys(state.edges || {}).length;
        const afterNodes = Array.isArray(state.nodes) ? state.nodes : Object.values(state.nodes || {});
        const hashAfter = JSON.stringify(afterNodes.map((n: any) => n.status));

        const isNodeRefSame = nodesBefore === state.nodes;
        const isEdgeRefSame = edgesBefore === state.edges;

        if (hashBefore === hashAfter && nodeCountBefore === nodeCountAfter && edgeCountBefore === edgeCountAfter && isNodeRefSame && isEdgeRefSame) {
            Logger.info(`[VP-02] ProjectState Mutation Test: PASS (0 Mutations, Same Object Refs)`);
        } else {
            Logger.error(`[VP-02] ProjectState Mutation Test: FAIL (State was mutated!)`);
        }
        // --------------------------------------------

        perfLog('Phase 5 End - Post-write / Completion', { durationMs: Date.now() - phase5Start });

        return {
            evidence: evidenceBundle,
            reports,
            analyzedNodeCount: targetNodes.length,
            runId,
            projectSnapshotIdentity,
            analysisInputIdentity,
            analysisSnapshot,
            outOfScopeBoundaryEdges,
            requestedScope: canonicalRequestedScope,
            effectiveAnalysisPopulation: canonicalEffectivePopulation,
            edgeIdAccounting: canonicalEdgeIdAccounting,
            derivedDisplay: canonicalDerivedDisplay,
            projectionStats,
            projectionApplied,
            persistenceStatus: currentRunMeta.persistenceStatus,
            surgeryReportUri,
            surgeryReportError
        };
    }

    /**
     * @deprecated ProjectState should not be mutated. Use EvidenceBundle overlay instead.
     */
    public applyImpactToState(state: ProjectState, impact: DebugImpact): ProjectState {
        Logger.warn('[VirtualDebugger] applyImpactToState is deprecated and will not mutate state.');
        return state;
    }
}
