import { ProjectState, Node, Edge } from '../../types/schema';
import { 
    AnalysisContext, 
    ArchitectureAnalyzer, 
    EvidenceBundle, 
    DiagnosticRecord
} from './types';
import { Logger } from '../../utils/Logger';
import { BoundaryAnalyzer } from './analyzers/BoundaryAnalyzer';
import { AnalysisStatus, sortUniqueStringsUtf16 } from '../reporting/SimulationIntegrityContract';
import type { AxisAPipelineContractObservation } from './AxisAContractBridge';

export interface AnalysisExecutionSummary {
    analysisStatus: AnalysisStatus;
    analyzerCount: number;
    completedAnalyzerCount: number;
    failedAnalyzers: string[];
    abortedByFatalError: boolean;
    failureReason?: string;
}

export class ArchitectureAnalysisEngine {
    private analyzers: ArchitectureAnalyzer[] = [];
    private lastExecutionSummary?: AnalysisExecutionSummary;

    constructor() {
        // VirtualDebugger manually registers analyzers
    }

    /**
     * Registers a new analyzer to the pipeline.
     * Execution order follows the order of registration.
     */
    public registerAnalyzer(analyzer: ArchitectureAnalyzer): void {
        this.analyzers.push(analyzer);
        Logger.info(`[AnalysisEngine] Registered analyzer: ${analyzer.id}`);
    }

    public getLastExecutionSummary(): AnalysisExecutionSummary | undefined {
        return this.lastExecutionSummary;
    }

    /**
     * Executes all registered analyzers sequentially and returns EvidenceBundle, execution summary,
     * and the current run's isolated Axis A contract observation (never cached across runs).
     */
    public runWithSummary(
        state: ProjectState,
        initialDiagnostics?: DiagnosticRecord[],
        workspaceRoot?: string
    ): {
        evidenceBundle: EvidenceBundle;
        executionSummary: AnalysisExecutionSummary;
        axisAContractObservation?: AxisAPipelineContractObservation;
    } {
        const selectedAnalyzers = [...this.analyzers];
        const analyzerCount = selectedAnalyzers.length;
        Logger.info(`[AnalysisEngine] Starting analysis pipeline with ${analyzerCount} analyzers`);

        if (analyzerCount === 0) {
            const executionSummary: AnalysisExecutionSummary = {
                analysisStatus: 'FAILED',
                analyzerCount: 0,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                abortedByFatalError: false,
                failureReason: 'NO_ANALYZERS_SELECTED'
            };
            this.lastExecutionSummary = executionSummary;
            return {
                evidenceBundle: {
                    version: 1 as 1,
                    timestamp: Date.now(),
                    findings: []
                },
                executionSummary,
                axisAContractObservation: undefined
            };
        }

        const nodeMap = new Map<string, Node>();
        const edgeMap = new Map<string, Edge>();

        const context: AnalysisContext = {
            findings: [],
            nodeMap,
            edgeMap,
            diagnostics: initialDiagnostics || [],
            workspaceRoot
        };

        try {
            // 1. Prepare O(1) maps for O(N) lookup optimizations inside analyzers
            if (state.nodes) {
                for (const node of state.nodes) {
                    nodeMap.set(node.id, node);
                }
            }

            if (state.edges) {
                for (const edge of state.edges) {
                    edgeMap.set(edge.id, edge);
                }
            }

            // 2.5 Run AstSymbolResolver (Zero Mutation)
            const { AstSymbolResolver } = require('./ast/AstSymbolResolver');
            const astResolver = new AstSymbolResolver();
            astResolver.resolve(state, context);
        } catch (prepError: any) {
            Logger.error('[AnalysisEngine] Fatal error during analysis preparation:', prepError);
            const executionSummary: AnalysisExecutionSummary = {
                analysisStatus: 'FAILED',
                analyzerCount,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                abortedByFatalError: true,
                failureReason: `ANALYSIS_PREP_FAILED: ${prepError?.message || String(prepError)}`
            };
            this.lastExecutionSummary = executionSummary;
            return {
                evidenceBundle: {
                    version: 1 as 1,
                    timestamp: Date.now(),
                    findings: []
                },
                executionSummary,
                axisAContractObservation: undefined
            };
        }

        // 3. Execute Accumulation Pipeline (Synchronous)
        let completedAnalyzerCount = 0;
        const failedAnalyzerSet = new Set<string>();
        console.time("AAE_TOTAL");
        for (const analyzer of selectedAnalyzers) {
            const label = `[AAE] ${analyzer.id}`;
            Logger.info(`[AAE_ENTER] ${analyzer.id}`);
            console.time(label);
            try {
                const result = analyzer.analyze(state, context);
                if (!result || !Array.isArray(result.findings)) {
                    throw new Error('Malformed analyzer result (findings array missing)');
                }
                for (const f of result.findings) {
                    context.findings.push(f);
                }
                completedAnalyzerCount++;
                Logger.info(`[AAE_EXIT] ${analyzer.id} findings=${result.findings.length}`);
            } catch (error) {
                Logger.error(`[AnalysisEngine] Analyzer ${analyzer.id} failed:`, error);
                failedAnalyzerSet.add(analyzer.id || 'UNKNOWN_ANALYZER');
                // We intentionally do not throw here to allow subsequent analyzers to run.
            } finally {
                console.timeEnd(label);
            }
        }
        console.timeEnd("AAE_TOTAL");

        const failedAnalyzers = sortUniqueStringsUtf16(Array.from(failedAnalyzerSet));
        let analysisStatus: AnalysisStatus;
        let failureReason: string | undefined;

        if (failedAnalyzers.length === 0 && completedAnalyzerCount === analyzerCount) {
            analysisStatus = 'COMPLETED';
        } else if (
            failedAnalyzers.length > 0 &&
            failedAnalyzers.length < analyzerCount &&
            completedAnalyzerCount + failedAnalyzers.length === analyzerCount
        ) {
            analysisStatus = 'PARTIAL';
        } else {
            analysisStatus = 'FAILED';
            failureReason =
                failedAnalyzers.length === analyzerCount
                    ? 'ALL_ANALYZERS_FAILED'
                    : 'ANALYZER_SETTLEMENT_MISMATCH';
        }

        const executionSummary: AnalysisExecutionSummary = {
            analysisStatus,
            analyzerCount,
            completedAnalyzerCount,
            failedAnalyzers,
            abortedByFatalError: false,
            failureReason
        };
        this.lastExecutionSummary = executionSummary;

        Logger.info(`[AnalysisEngine] Pipeline complete. Generated ${context.findings.length} findings. Status=${analysisStatus}`);
        Logger.info(`[DEBUG] findings=${context.findings.length}`);
        Logger.info(`[DEBUG] keys=${Object.keys(context).join(',')}`);
        Logger.info(`[DEBUG] before return context`);

        const result = {
            version: 1 as 1,
            timestamp: Date.now(),
            findings: context.findings
        } as any;

        Logger.info(`[DEBUG] context prepared`);

        return {
            evidenceBundle: result,
            executionSummary,
            axisAContractObservation: context.axisAContractObservation
        };
    }

    /**
     * Executes all registered analyzers sequentially and returns a unified EvidenceBundle.
     * This is a strictly synchronous, deterministic operation.
     */
    public run(state: ProjectState, initialDiagnostics?: DiagnosticRecord[], workspaceRoot?: string): EvidenceBundle {
        return this.runWithSummary(state, initialDiagnostics, workspaceRoot).evidenceBundle;
    }
}
