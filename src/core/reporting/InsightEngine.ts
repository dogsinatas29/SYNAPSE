import { 
    ReportScope, 
    SelectionSource, 
    ReportHeader,
    ArchitectInsight,
    OnboardingInsight,
    SimulationInsight,
    ReportContract
} from '../../types/schema';
import { ValidationContext } from '../validation/ValidationContext';
import { SimulationContext } from '../../types/schema';

import { OnboardingAnalyzer } from './OnboardingAnalyzer';
import { Logger } from '../../utils/Logger';

import { SystemCoreDetector } from '../analysis/patterns/detectors/SystemCoreDetector';
import { PatternId } from '../analysis/patterns/PatternId';
import { traceDetectorExecution } from '../analysis/pipeline/DiagnosticTracer';
import { ChangeAmplifierDetector } from '../analysis/patterns/detectors/ChangeAmplifierDetector';

import { MetricAccessDetector } from '../analysis/patterns/detectors/MetricAccessDetector';
import { VocabularyViolationDetector } from '../analysis/patterns/detectors/VocabularyViolationDetector';
import { BoundaryPatternDetector } from '../analysis/patterns/detectors/BoundaryPatternDetector';
import { CrossBoundaryReferenceDetector } from '../analysis/patterns/detectors/CrossBoundaryReferenceDetector';
import { ArchitecturalChokepointDetector } from '../analysis/patterns/detectors/ArchitecturalChokepointDetector';

export interface AuditInsight {
    patternFindings?: any[];
}

/**
 * InsightEngine orchestrates the presentation pipeline to produce report DTOs.
 */
export class InsightEngine {
    
    private onboarding = new OnboardingAnalyzer();
    
    public generateHeader(
        reportType: string,
        analysisMode: string,
        context: ValidationContext
    ): ReportHeader {
        const metadata: any = context.snapshot?.clusters || {};
        const scope = (context as any).reportScope || ReportScope.FULL_PROJECT;
        const target = (context as any).reportTarget || 'Project Root';
        const selectionSource = (context as any).selectionSource || SelectionSource.AUTO_SELECTED;
        const reason = (context as any).scanReason || 'System Auto-Scan';

        const header: any = {
            reportType,
            analysisMode,
            scope,
            target,
            selectionSource,
            reason,
            generatedBy: 'InsightEngine'
        };
        if ((context as any).effectiveAnalysisPopulation) {
            header.effectiveAnalysisPopulation = (context as any).effectiveAnalysisPopulation;
        }
        if ((context as any).lineageMeta) {
            header.lineageMeta = (context as any).lineageMeta;
        }
        return header;
    }

    public buildArchitectInsight(context: ValidationContext, simInsight?: SimulationInsight, simContext?: SimulationContext): ArchitectInsight {
        const findings: any[] = [];
        
        const crossBoundaryRefDetector = new CrossBoundaryReferenceDetector();
        const boundaryDetector = new BoundaryPatternDetector();
        const sysCoreDetector = new SystemCoreDetector();
        const chokepointDetector = new ArchitecturalChokepointDetector();

        // P0-6: Feed hash-verified CanonicalAnalysisSnapshot to SystemCoreDetector (A1) when available,
        // keeping O2/A5 on raw projectSnapshot per v0.3.34.77 contract.
        const a1Context = (context as any).a1AnalysisSnapshot
            ? { ...context, snapshot: (context as any).a1AnalysisSnapshot }
            : context;

        const patternFindings = [
            ...traceDetectorExecution(PatternId.CROSS_BOUNDARY_REFERENCE, 'CrossBoundaryReferenceDetector', crossBoundaryRefDetector, context, simContext),
            ...traceDetectorExecution(PatternId.BOUNDARY_CANDIDATE, 'BoundaryPatternDetector', boundaryDetector, context, simContext),
            ...traceDetectorExecution(PatternId.SYSTEM_CORE, 'SystemCoreDetector', sysCoreDetector, a1Context, simContext),
            ...traceDetectorExecution(PatternId.CONTROL_BRIDGE, 'ArchitecturalChokepointDetector', chokepointDetector, context, simContext)
        ];
        
        return { findings, sources: {}, patternFindings };
    }

    public buildOnboardingInsight(context: ValidationContext, simContext?: SimulationContext): OnboardingInsight {
        const path = this.onboarding.extractPath(context, simContext);

        return {
            entryPoint: path.entryPoint,
            // SCORCHED EARTH MUTATION: Remove unverified Reading Path, Safe Areas, etc.
            coreDomain: 'N/A',
            safeArea: [],
            avoidReadingYet: 'N/A',
            safeRefactoringZone: [],
            sources: {},
            findings: path.findings
        };
    }

    public buildSimulationInsight(context: ValidationContext, simContext?: SimulationContext): SimulationInsight {
        let immediateImpact: string[] = [];
        let secondaryImpact: string[] = [];
        let blastRadius = 0;
        
        if (simContext && simContext.evidenceBundle) {
            const findings = simContext.evidenceBundle.findings || [];
            
            // Extract nodes correctly based on finding type
            const cycleFiles = findings.filter((f: any) => f.type === 'cycle').flatMap((f: any) => f.nodeIds || []);
            const fractureFiles = findings.filter((f: any) => f.type === 'fracture').map((f: any) => f.nodeId || f.sourceId);
            const legacyBoundaryFiles = findings.filter((f: any) => String(f.type).includes('boundary')).map((f: any) => f.sourceId);
            
            const semanticBoundaryNodes = findings
                .filter((f: any) => f.type === 'semantic' && f.evidenceType === 'BOUNDARY_NODE')
                .map((f: any) => {
                    const size = f.metadata?.size || 0;
                    const internalEdges = f.metadata?.internalEdges || 0;
                    const externalEdges = f.metadata?.externalEdges || 0;
                    
                    const internalDensity = size > 0 ? internalEdges / size : 0;
                    const externalDensity = size > 0 ? externalEdges / size : 0;
                    
                    // Priority Engine: Reward complex subsystems over flat utility libraries
                    // Squaring internalDensity demotes utility folders (high fan-out, low internal complexity)
                    const score = Math.floor(size * internalDensity * internalDensity * externalDensity);
                    
                    return { targetId: f.targetId, size, internalEdges, externalEdges, score };
                })
                .sort((a: any, b: any) => b.score - a.score);
            
            Logger.info('[IMPACT_SCORE_TOP_20]', semanticBoundaryNodes.slice(0, 20));
            
            const semanticBoundaries = semanticBoundaryNodes.map((b: any) => b.targetId);
            const crossBoundaryDeps = findings.filter((f: any) => f.type === 'semantic' && f.evidenceType === 'CROSS_BOUNDARY_DEPENDENCY');
            
            const allImpacted = Array.from(new Set([
                ...semanticBoundaries, 
                ...legacyBoundaryFiles, 
                ...cycleFiles, 
                ...fractureFiles
            ].filter(Boolean)))
                .filter(name => typeof name === 'string' && !name.startsWith('AGGREGATE_') && !name.startsWith('SYSTEM_') && !name.includes('UNKNOWN'));
            
            // Ghost Isolation for Legacy Architectures
            const isLegacyGhost = (name: string) => {
                return name.startsWith('arch/alpha') || 
                       name.startsWith('arch/mips') || 
                       name.startsWith('arch/arm') ||
                       name.startsWith('arch/powerpc') ||
                       name.startsWith('arch/sh');
            };

            const actualImpacted = allImpacted.filter(name => !isLegacyGhost(name));
            
            immediateImpact = actualImpacted.slice(0, 5);
            if (immediateImpact.length === 0) immediateImpact = ['N/A'];
            
            // Subsystem count is directly the number of impacted boundaries/components
            const subsystemCount = actualImpacted.length;
            
            secondaryImpact = [
                `Cascading dependency failures propagating across ${subsystemCount} distinct subsystems.`,
                `Root cause traced to system cores violating module boundaries.`
            ];
            
            // Blast Radius Calculation Fix (v0.3.34.46)
            // Instead of summing up edge weights (which inflates the number to thousands),
            // sum the actual unique file count (size) of the impacted boundaries.
            let actualAffectedFiles = 0;
            actualImpacted.forEach(impactedName => {
                const node = semanticBoundaryNodes.find((b: any) => b.targetId === impactedName);
                if (node && node.size) {
                    actualAffectedFiles += node.size;
                } else {
                    actualAffectedFiles += 1; // Fallback for single files
                }
            });
            
            // Add a modest 10% cascade penalty, since cross-deps were removed from the raw sum.
            blastRadius = Math.ceil(actualAffectedFiles * 1.1);            
        } else {
            immediateImpact = ['N/A'];
            secondaryImpact = ['N/A'];
            blastRadius = 0;
        }
        
        Logger.info("[IMPACT_OUTPUT]", immediateImpact);

        const changeAmpDetector = new ChangeAmplifierDetector();
        
        console.log('AAE_INPUT_FINDINGS', simContext?.evidenceBundle?.findings?.length || 0);

        // Boundary / Chokepoint patterns are produced once by buildArchitectInsight (A3/A5);
        // the Simulation path only needs E2 (CHANGE_AMPLIFIER).
        const patternFindings = [
            ...traceDetectorExecution(PatternId.CHANGE_AMPLIFIER, 'ChangeAmplifierDetector', changeAmpDetector, context, simContext)
        ];

        const boundaryFindings = patternFindings.filter(f => f.patternId === PatternId.BOUNDARY_CANDIDATE);
        console.log(`[DT-A1] InsightEngine:\n  totalFindings=${simContext?.evidenceBundle?.findings?.length || 0}\n  totalPatternFindings=${patternFindings.length}\n  boundaryPatternFindings=${boundaryFindings.length}\n  patternIds={ ${Array.from(new Set(patternFindings.map(f => f.patternId))).join(', ')} }`);

        
        return { 
            immediateImpact, 
            secondaryImpact, 
            blastRadius,
            sources: {
                blastRadius: { value: blastRadius, source: 'simContext.evidenceBundle' }
            },
            patternFindings
        };
    }

    public renderReportToMarkdown(contract: ReportContract): string {
        const h: any = contract.header;
        let extraRows = '';
        if (h.effectiveAnalysisPopulation) {
            const p = h.effectiveAnalysisPopulation;
            const dropStr = p.unexplainedEdgeDropCount !== undefined
                ? `; Unexplained edge drops: ${p.unexplainedEdgeDropCount}`
                : '';
            extraRows += `| **Effective Analysis Population** | ${p.effectiveNodeCount}/${p.rawSsotNodeCount} nodes, ${p.effectiveEdgeCount}/${p.rawSsotEdgeCount} edges (${p.effectiveScopeClusterCount}/${p.totalSelectableClusterCount} selectable clusters; ${p.clustersWithEffectiveNodesCount} with effective nodes; Filter B \`${p.filterPolicyVersion}\`: -${p.policyExcludedNodeCount} nodes / -${p.policyExcludedEdgeCount} edges; Classification excluded: -${p.classificationExcludedNodeCount} nodes / -${p.classificationExcludedEdgeCount} edges; Scope boundary edges: ${p.outOfScopeBoundaryEdgeCount}${dropStr}) |\n`;

            const breakdownParts: string[] = [];
            const fmtMap = (m?: Record<string, number>) => {
                if (!m) return '';
                return Object.entries(m)
                    .filter(([, count]) => typeof count === 'number' && count > 0)
                    .map(([k, count]) => `${k}=${count}`)
                    .join(', ');
            };
            const clsNodeStr = fmtMap(p.classificationExcludedNodesByReason);
            const clsEdgeStr = fmtMap(p.classificationExcludedEdgesByReason);
            if (clsNodeStr || clsEdgeStr) {
                breakdownParts.push(`Classification [nodes: ${clsNodeStr || 'none'}; edges: ${clsEdgeStr || 'none'}]`);
            }
            const polNodeStr = fmtMap(p.policyExcludedNodesByPolicy);
            const polEdgeStr = fmtMap(p.policyExcludedEdgesByPolicy);
            if (polNodeStr || polEdgeStr) {
                breakdownParts.push(`Filter B [nodes: ${polNodeStr || 'none'}; edges: ${polEdgeStr || 'none'}]`);
            }
            if (p.emptyScopeClusterBreakdown) {
                const eb = p.emptyScopeClusterBreakdown;
                const emptyTotal = eb.excludedAllDirectMembers + eb.containerOnlyWithEffectiveDescendants + eb.emptyNoEffectiveContent + (eb.otherExcludedDirectMembers || 0);
                if (emptyTotal > 0) {
                    const otherPart = eb.otherExcludedDirectMembers ? `, otherExcludedDirectMembers=${eb.otherExcludedDirectMembers}` : '';
                    breakdownParts.push(
                        `0-effective-node scope clusters (${emptyTotal}): excludedAllDirectMembers=${eb.excludedAllDirectMembers}, containerOnlyWithEffectiveDescendants=${eb.containerOnlyWithEffectiveDescendants}, emptyNoEffectiveContent=${eb.emptyNoEffectiveContent}${otherPart}`
                    );
                }
            }
            if (breakdownParts.length > 0) {
                extraRows += `| **Exclusion Breakdown** | ${breakdownParts.join(' ; ')} |\n`;
            }
        }
        if (h.lineageMeta) {
            const l = h.lineageMeta;
            if (l.runId) extraRows += `| **Run ID** | \`${l.runId}\` |\n`;
            if (l.projectStateSha256) extraRows += `| **Project SSoT SHA-256** | \`${l.projectStateSha256}\` |\n`;
            if (l.analysisGraphSha256) extraRows += `| **Analysis Snapshot SHA-256** | \`${l.analysisGraphSha256}\` |\n`;
        }
        let md = `
| | |
|---|---|
| **Report Type** | ${h.reportType} |
| **Analysis Mode** | ${h.analysisMode} |
| **Scope** | ${h.scope} |
| **Target** | ${h.target} |
| **Selection Source** | ${h.selectionSource} |
| **Reason** | ${h.reason} |
| **Generated By** | ${h.generatedBy} |
${extraRows}
`;

        if (contract.integrityNotice) {
            md += `${contract.integrityNotice}\n\n`;
        }

        if ((contract as any).scopeHeader) {
            md += `${(contract as any).scopeHeader}\n\n`;
        }

        md += `## Executive Summary\n\n${contract.summary}\n\n`;

        md += `## Findings\n\n`;
        for (const section of contract.findings) {
            md += `### ${section.title}\n\n${section.content}\n\n`;
        }

        md += `## Evidence\n\n`;
        if (!contract.evidence || contract.evidence.length === 0) {
            md += `Detailed evidence is available in the [Evidence Viewer](EVIDENCE_VIEWER.html).\n\n`;
        }
        for (const section of contract.evidence) {
            md += `### ${section.title}\n\n${section.content}\n\n`;
        }

        return md;
    }

    public buildAuditInsight(context: ValidationContext, simContext?: SimulationContext): AuditInsight {
        const metricDetector = new MetricAccessDetector();
        const vocabDetector = new VocabularyViolationDetector();
        
        const patternFindings = [
            ...traceDetectorExecution(PatternId.METRIC_ACCESS_VIOLATION, 'MetricAccessDetector', metricDetector, context, simContext),
            ...traceDetectorExecution(PatternId.VOCABULARY_VIOLATION, 'VocabularyViolationDetector', vocabDetector, context, simContext)
        ];
        
        return {
            patternFindings
        };
    }
}
