import { ProjectState } from '../../../types/schema';
import { AnalysisContext, ArchitectureAnalyzer, AnalyzerResult, SemanticFinding } from '../types';
import { BoundaryGraphBuilder } from './BoundaryGraphBuilder';
import type { AxisAContractEvaluator } from '../AxisAContractBridge';
import type { CanonicalEdgeRecord } from '../CanonicalAnalysisInputBuilder';
import { EvidenceType } from '../../reporting/types';
import { Logger } from '../../../utils/Logger';

export class BoundaryAnalyzer implements ArchitectureAnalyzer {
    public readonly id = 'BoundaryAnalyzer';
    private builder: BoundaryGraphBuilder;
    private readonly contractEvaluator?: AxisAContractEvaluator;
    private readonly outOfScopeBoundaryEdges?: ReadonlyArray<CanonicalEdgeRecord>;
    private readonly strictCanonicalPathContract?: boolean;

    constructor(options?: {
        contractEvaluator?: AxisAContractEvaluator;
        outOfScopeBoundaryEdges?: ReadonlyArray<CanonicalEdgeRecord>;
        strictCanonicalPathContract?: boolean;
    }) {
        this.builder = new BoundaryGraphBuilder();
        this.contractEvaluator = options?.contractEvaluator;
        this.outOfScopeBoundaryEdges = options?.outOfScopeBoundaryEdges;
        this.strictCanonicalPathContract = options?.strictCanonicalPathContract;
    }

    public analyze(state: ProjectState, context: AnalysisContext): AnalyzerResult {
        const findings: SemanticFinding[] = [];

        // Build the Boundary Graph using the provided state snapshot directly
        // rather than relying on a potentially empty global GraphModel.
        const result = this.builder.build(state.nodes || [], state.edges || [], {
            workspaceRoot: context.workspaceRoot,
            contractEvaluator: this.contractEvaluator,
            outOfScopeBoundaryEdges: this.outOfScopeBoundaryEdges,
            strictCanonicalPathContract: this.strictCanonicalPathContract
        });
        context.axisAContractObservation = result.axisAContractObservation;
        try {
            if (result.axisAContractObservation?.status === 'OBSERVED') {
                Logger.info(
                    `[AXIS_A_OBSERVATION] nodes=${result.axisAContractObservation.nodeClassification.summary.totalNodes} g1Status=${result.axisAContractObservation.partition.g1.status} g2Status=${result.axisAContractObservation.partition.g2.status} lineageStatus=${result.axisAContractObservation.splitLineage.result.status}`
                );
            } else if (result.axisAContractObservation?.status === 'OBSERVATION_FAILED') {
                Logger.warn(
                    `[AXIS_A_OBSERVATION] status=OBSERVATION_FAILED error=${result.axisAContractObservation.errorMessage}`
                );
            }
        } catch {
            // Observation logging must never disrupt host analyzer.
        }

        // Generate Semantic Findings for Boundary Nodes
        for (const node of result.nodes) {
            findings.push({
                type: 'semantic',
                category: 'ARCHITECTURE',
                evidenceType: EvidenceType.BOUNDARY_NODE,
                targetId: node.id,
                message: `Boundary Node discovered: ${node.id} with ${node.size} members (Strength: ${node.strength})`,
                metadata: {
                    members: node.members,
                    internalEdges: node.internalEdges,
                    externalEdges: node.externalEdges,
                    inboundEdges: node.inboundEdges, // Added for Control Ranking
                    size: node.size,
                    cohesion: node.cohesion,
                    strength: node.strength
                }
            });
        }

        if (result.splitWrappers) {
            for (const wrapperId of result.splitWrappers) {
                findings.push({
                    type: 'semantic',
                    category: 'ARCHITECTURE',
                    evidenceType: EvidenceType.WRAPPER_NODE,
                    targetId: wrapperId,
                    message: `Wrapper Node split: ${wrapperId}`,
                    metadata: {}
                });
            }
        }

        // Generate Semantic Findings for Cross Boundary Dependencies
        for (const edge of result.edges) {
            findings.push({
                type: 'semantic',
                category: 'ARCHITECTURE',
                evidenceType: EvidenceType.CROSS_BOUNDARY_DEPENDENCY,
                targetId: edge.from, // Focus on source
                message: `Cross Boundary Dependency: ${edge.from} -> ${edge.to} (${edge.dependencyCount} dependencies)`,
                metadata: {
                    from: edge.from,
                    to: edge.to,
                    dependencyCount: edge.dependencyCount,
                    ...(edge.edgeTypeCounts ? { edgeTypeCounts: { ...edge.edgeTypeCounts } } : {}),
                    weight: edge.weight
                }
            });
        }

        // Generate Semantic Findings for Rejected Candidates (v0.3.34.39 Audit)
        if (result.auditLog) {
            for (const candidate of result.auditLog) {
                if (candidate.result !== 'PROMOTED') {
                    findings.push({
                        type: 'semantic',
                        category: 'DEBUG',
                        evidenceType: EvidenceType.REJECTED_CANDIDATE,
                        targetId: candidate.id,
                        message: `Rejected Boundary Candidate: ${candidate.id} (${candidate.result})`,
                        metadata: {
                            members: candidate.members,
                            internalEdges: candidate.internalEdges,
                            externalEdges: candidate.externalEdges,
                            inboundEdges: candidate.inboundEdges, // Added for Control Ranking
                            cohesion: candidate.cohesion,
                            targetConcentration: candidate.targetConcentration,
                            result: candidate.result,
                            memberFiles: candidate.memberFiles, // v0.3.34.40: Pass member files
                            depth: candidate.depth // v0.3.34.40: Pass depth
                        }
                    });
                }
            }
        }

        console.log(`[DT-4] BoundaryAnalyzer: findings=${findings.length}`);
        console.log('BOUNDARY_OUTPUT_FINDINGS', findings.length);
        return { findings };
    }
}
