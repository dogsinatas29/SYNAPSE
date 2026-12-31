import { PatternDetector } from '../PatternDetector';
import { PatternFinding } from '../PatternFinding';
import { PatternId } from '../PatternId';
import { EvidenceItem } from '../EvidenceItem';
import { ValidationContext } from '../../../validation/ValidationContext';
import { SimulationContext } from '../../../../types/schema';
import { compareUtf16 } from '../../AxisASemanticsContract';

interface SortableBoundaryFinding {
    finding: PatternFinding;
    totalEdges: number;
    memberCount: number;
    rawIsolationRatio: number;
    targetId: string;
}

export class BoundaryPatternDetector implements PatternDetector {
    
    public detect(context: any, simContext?: any): PatternFinding[] {
        const allFindings = simContext?.evidenceBundle?.findings || [];
        
        // Count breakdown
        const breakdown = {
            total: allFindings.length,
            BOUNDARY_NODE: 0,
            SIMULATION: 0,
            PROPAGATION: 0,
            CASCADE: 0,
            other: 0
        };

        for (const f of allFindings) {
            if (f.evidenceType === 'BOUNDARY_NODE') breakdown.BOUNDARY_NODE++;
            else if (f.evidenceType === 'SIMULATION') breakdown.SIMULATION++;
            else if (f.evidenceType === 'PROPAGATION') breakdown.PROPAGATION++;
            else if (f.evidenceType === 'CASCADE') breakdown.CASCADE++;
            else breakdown.other++;
        }

        console.log(`[DATA_TRACE] BoundaryDetector input:\n  total=${breakdown.total}\n  BOUNDARY_NODE=${breakdown.BOUNDARY_NODE}\n  SIMULATION=${breakdown.SIMULATION}\n  PROPAGATION=${breakdown.PROPAGATION}\n  CASCADE=${breakdown.CASCADE}\n  other=${breakdown.other}`);

        const sortableFindings: SortableBoundaryFinding[] = [];
        let semanticFindings = allFindings.filter((f: any) => f.type === 'semantic' && f.evidenceType === 'BOUNDARY_NODE');

        const outputStats = {
            promoted: semanticFindings.length,
            Strong: 0,
            Moderate: 0,
            Weak: 0,
            Unmeasurable: 0,
            PatternFindings: 0
        };

        for (const semantic of semanticFindings) {
            const targetId = semantic.targetId;
            const members = semantic.metadata?.members || [];
            const size = semantic.metadata?.size || 0;
            const internalEdges = semantic.metadata?.internalEdges || 0;
            const externalEdges = semantic.metadata?.externalEdges || 0;
            const inbound = semantic.metadata?.inboundEdges || 0;
            const cohesionVal = semantic.metadata?.cohesion || 0;
            const promotionStrength = semantic.metadata?.strength;
            const denom = internalEdges + externalEdges;

            // R3: denominator 0 -> UNMEASURABLE; exclude from High/Moderate/Low emission without mutating simContext
            if (denom <= 0) {
                outputStats.Unmeasurable++;
                continue;
            }

            const isolationRatio = internalEdges / denom;
            const isolationRatioRounded = Number(isolationRatio.toFixed(4));
            const isMassive = size >= 100 && internalEdges >= 1000;

            let patternId: PatternId;
            let isolationGrade: 'High' | 'Moderate' | 'Low';
            let title: string;
            let operator: '>=' | '<';
            let cutoff: number;

            if (isolationRatio >= 0.75) {
                patternId = PatternId.HIGH_ISOLATION_BOUNDARY;
                isolationGrade = 'High';
                title = 'High Isolation Boundary';
                operator = '>=';
                cutoff = 0.75;
                outputStats.Strong++;
            } else if (isolationRatio >= 0.45) {
                patternId = PatternId.BOUNDARY_CANDIDATE;
                isolationGrade = 'Moderate';
                title = 'Moderate Isolation Boundary';
                operator = '>=';
                cutoff = 0.45;
                outputStats.Moderate++;
            } else {
                patternId = PatternId.LOW_ISOLATION_BOUNDARY;
                isolationGrade = 'Low';
                title = 'Low Isolation Boundary';
                operator = '<';
                cutoff = 0.45;
                outputStats.Weak++;
            }

            const basisStr = `Classified as ${title} because outbound isolationRatio=${isolationRatio.toFixed(3)} (${internalEdges} / (${internalEdges} + ${externalEdges})) ${operator} ${cutoff} (externalEdges is outbound-only; inboundEdges=${inbound} excluded; does not guarantee bidirectional isolation or safe refactoring).`;

            const evidenceItem: EvidenceItem = {
                evidenceId: `E-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
                type: 'STRUCTURAL_METRIC',
                description: `Isolation: ${isolationGrade} (ratio=${isolationRatio.toFixed(3)}), Internal: ${internalEdges}, External: ${externalEdges}, Size: ${size}`,
                sourceId: targetId,
                filePath: targetId,
                graphNodeId: targetId,
                metadata: {
                    strength: isolationGrade,
                    isolationGrade,
                    isolationRatio: isolationRatioRounded,
                    promotionStrength,
                    cohesion: cohesionVal,
                    inboundEdges: inbound,
                    isMassive,
                    size,
                    internalEdges,
                    externalEdges,
                    members: members.length
                },
                predicate: {
                    condition: 'ISOLATION_RATIO_CLASSIFICATION',
                    metric: 'isolationRatio',
                    operator,
                    cutoff,
                    actualValue: isolationRatioRounded
                },
                selectionBasis: basisStr
            };

            sortableFindings.push({
                finding: {
                    findingId: `F-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
                    patternId,
                    targetScope: 'CLUSTER',
                    targetId,
                    confidence: 1.0,
                    evidence: [evidenceItem],
                    context: { members }
                },
                totalEdges: denom,
                memberCount: members.length,
                rawIsolationRatio: isolationRatio,
                targetId
            });
            outputStats.PatternFindings++;
        }

        sortableFindings.sort((a, b) =>
            (b.totalEdges - a.totalEdges) ||
            (b.memberCount - a.memberCount) ||
            (b.rawIsolationRatio - a.rawIsolationRatio) ||
            compareUtf16(a.targetId, b.targetId)
        );

        console.log(`[DATA_TRACE] BoundaryDetector output:\n  promoted=${outputStats.promoted}\n  High=${outputStats.Strong}\n  Moderate=${outputStats.Moderate}\n  Low=${outputStats.Weak}\n  Unmeasurable=${outputStats.Unmeasurable}\n  PatternFindings=${outputStats.PatternFindings}`);

        return sortableFindings.map(item => item.finding);
    }
}
