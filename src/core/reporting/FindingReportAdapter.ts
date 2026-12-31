import { PatternFinding } from '../analysis/patterns/PatternFinding';
import { PatternId } from '../analysis/patterns/PatternId';
import { ReportSection } from '../../types/schema';
import { traceReportConsume } from '../analysis/pipeline/DiagnosticTracer';
import { QUESTION_DICTIONARY } from './ReportContract';
import { CurrentRunMeta, formatCurrentRunInputStatusLabel } from './SimulationIntegrityContract';

export interface FindingRenderStatusContext {
    currentRunMeta?: CurrentRunMeta;
    isLegacyEmpty?: boolean;
    projectSnapshotUnavailable?: boolean;
}

export class FindingReportAdapter {
    private formatEmptyFinding(statusContext?: FindingRenderStatusContext): string {
        const meta = statusContext?.currentRunMeta;
        if (meta) {
            const inputLabel = formatCurrentRunInputStatusLabel(meta);
            const reasonSuffix = meta.failureReason ? ` Reason: ${meta.failureReason}.` : '';
            return (
                `Finding:\nSimulation did not produce usable evidence ` +
                `(Input Status: ${inputLabel}; Analysis Status: ${meta.analysisStatus}; Persistence Status: ${meta.persistenceStatus}).${reasonSuffix}\n\n`
            );
        }
        if (statusContext?.isLegacyEmpty) {
            return (
                `Finding:\nNo findings present in unverified legacy evidence ([UNVERIFIED_LEGACY_EMPTY]). ` +
                `Cannot distinguish a verified empty result from an empty or failed legacy run.\n\n`
            );
        }
        return `Finding:\nNo verified finding emitted.\n\n`;
    }
    private resolveRenderEvidenceKeys(sectionId: string, displayExclude: ReadonlyArray<string> = []): string[] {
        const contract = QUESTION_DICTIONARY[sectionId];
        const allowed = contract?.allowedEvidence ? [...contract.allowedEvidence] : [];
        if (displayExclude.length === 0) return allowed;
        const excludeSet = new Set(displayExclude);
        return allowed.filter(k => !excludeSet.has(k));
    }

    private formatEvidenceValue(v: any): string {
        if (typeof v === 'number') {
            if (Number.isInteger(v)) return String(v);
            if (v !== 0 && Math.abs(v) < 0.0005) return v.toPrecision(3);
            return v.toFixed(3);
        }
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            const entries = Object.entries(v as Record<string, unknown>)
                .filter(([, count]) => typeof count === 'number')
                .sort(([kA, vA], [kB, vB]) => {
                    const diff = (vB as number) - (vA as number);
                    if (diff !== 0) return diff;
                    return kA < kB ? -1 : kA > kB ? 1 : 0;
                });
            if (entries.length > 0) {
                return `{${entries.map(([ek, ev]) => `${ek}: ${ev}`).join(', ')}}`;
            }
            return JSON.stringify(v);
        }
        return String(v);
    }

    private formatDetailedFindings(
        uniqueFindings: Map<string, any>,
        count: number,
        section: string,
        allowedMetrics: string[],
        options?: { appendUnitOriginBadge?: boolean }
    ): string {
        let content = '';
        const displayFindings = Array.from(uniqueFindings.values()).slice(0, 5);
        for (const f of displayFindings) {
            const targetName = Array.isArray(f.targetId) ? f.targetId.join(', ') : String(f.targetId);
            let evidenceStr = '';
            let targetSuffix = '';
            
            if (f.evidence && f.evidence.length > 0) {
                const ev = f.evidence[0];
                if (options?.appendUnitOriginBadge && typeof ev.metadata?.unitOrigin === 'string' && ev.metadata.unitOrigin.length > 0) {
                    targetSuffix = ` (\`${ev.metadata.unitOrigin}\`)`;
                }
                let metrics = 'N/A';
                if (ev.metadata) {
                    const metadataMap = ev.metadata as Record<string, unknown>;
                    const orderedPairs: Array<[string, unknown]> = [];
                    for (const key of allowedMetrics) {
                        if (Object.prototype.hasOwnProperty.call(metadataMap, key) && metadataMap[key] !== undefined) {
                            orderedPairs.push([key, metadataMap[key]]);
                        }
                    }
                    if (orderedPairs.length > 0) {
                        metrics = orderedPairs
                            .map(([k, v]) => `${k}=${this.formatEvidenceValue(v)}`)
                            .join(', ');
                    }
                }
                const basis = f.selectionBasis || ev.selectionBasis || (typeof ev.predicate === 'string' ? ev.predicate : JSON.stringify(ev.predicate)) || 'No selection basis provided by detector';
                evidenceStr = `\n  - Observed: ${metrics}`;
                if (ev.metadata?.scopeStatus) {
                    evidenceStr += `\n  - Scope Status: ${ev.metadata.scopeStatus}`;
                }
                evidenceStr += `\n  - Selection Basis: ${basis}`;
            }
            
            content += `- **Target**: \`${targetName}\`${targetSuffix}${evidenceStr}\n`;
        }
        if (count > 5) {
            content += `- ... and ${count - 5} more.\n\n`;
        } else {
            content += `\n`;
        }
        content += `[View All Detailed Evidence](EVIDENCE_VIEWER.html#${section})\n`;
        return content;
    }

    public buildOnboardingSections(findings: PatternFinding[], statusContext?: FindingRenderStatusContext): ReportSection[] {
        const sections: ReportSection[] = [];

        // --- O2: Observation Question ---
        const contractO2 = QUESTION_DICTIONARY["O2"];
        const o2Findings = findings.filter(f => contractO2.supportingPatterns.includes(f.patternId));
        
        let contentO2 = `Question:\n${contractO2.question}\n\n`;
        contentO2 += `Vocabulary:\n${contractO2.vocabulary.join(', ')}\n\n`;
        if (contractO2.interpretationGuide) {
            contentO2 += `Interpretation Guide:\n${contractO2.interpretationGuide}\n\n`;
        }
        
        const uniqueO2 = new Map<string, any>();
        for (const f of o2Findings) {
            const key = Array.isArray(f.targetId) ? f.targetId.join(', ') : String(f.targetId);
            uniqueO2.set(key, f);
        }
        const o2Count = uniqueO2.size;
        
        if (statusContext?.projectSnapshotUnavailable) {
            contentO2 += `Finding:\nAnalysis unavailable: Raw project_state.json snapshot could not be loaded. Structural O2 analysis was skipped and filtered-graph findings were not substituted.\n\n`;
        } else if (o2Count > 0) {
            contentO2 += `Finding:\nTop ${o2Count} static dependency roots observed as architecture exploration candidates (ranked by outgoing fan-out).\n\n`;
            contentO2 += this.formatDetailedFindings(uniqueO2, o2Count, "O2", this.resolveRenderEvidenceKeys("O2"));
            contentO2 += `\n> Note: These static dependency roots are structural exploration candidates only and do not guarantee runtime execution entry points or an optimal code reading order.\n`;
            
            o2Findings.forEach(f => {
                if (f.findingId) traceReportConsume(f.findingId, 'ONBOARDING_REPORT', 'onboarding.entry_points');
            });
        } else {
            contentO2 += this.formatEmptyFinding(statusContext);
            contentO2 += `[View All Detailed Evidence](EVIDENCE_VIEWER.html#O2)\n`;
        }
        
        sections.push({
            title: "O2 — Architecture Exploration Candidates (Static Dependency Roots)",
            content: contentO2
        });

        return sections;
    }

    public buildExecutionSections(findings: PatternFinding[], statusContext?: FindingRenderStatusContext): ReportSection[] {
        const sections: ReportSection[] = [];

        // --- E2: Validation Question ---
        const contractE2 = QUESTION_DICTIONARY["E2"];
        const e2Findings = findings.filter(f => contractE2.supportingPatterns.includes(f.patternId));
        
        let contentE2 = `Question:\n${contractE2.question}\n\n`;
        if (contractE2.analysisBasis) {
            contentE2 += `Analysis Basis:\n${contractE2.analysisBasis}\n\n`;
        }
        contentE2 += `Vocabulary:\n${contractE2.vocabulary.join(', ')}\n\n`;
        if (contractE2.interpretationGuide) {
            contentE2 += `Interpretation Guide:\n${contractE2.interpretationGuide}\n\n`;
        }
        
        const uniqueE2 = new Map<string, any>();
        for (const f of e2Findings) {
            const key = Array.isArray(f.targetId) ? f.targetId.join(', ') : String(f.targetId);
            uniqueE2.set(key, f);
        }
        const e2Count = uniqueE2.size;
        const e2Meta = e2Findings[0]?.evidence?.[0]?.metadata;
        let e2TotalStr = '';
        if (e2Meta?.hasScopeExclusions) {
            e2TotalStr = e2Meta.eligibleCandidates !== undefined ? ` (${e2Count} selected / ${e2Meta.eligibleCandidates} eligible candidates)` : '';
        } else if (e2Meta?.totalCandidates) {
            e2TotalStr = ` (${e2Count} selected / ${e2Meta.totalCandidates} candidates)`;
        }
        
        if (e2Count > 0) {
            contentE2 += `Finding:\nTop 10% static structural complexity candidates observed${e2TotalStr} (ranked by complexityScore).\n\n`;
            contentE2 += this.formatDetailedFindings(uniqueE2, e2Count, "E2", this.resolveRenderEvidenceKeys("E2"));
            
            e2Findings.forEach(f => {
                if (f.findingId) traceReportConsume(f.findingId, 'SIMULATION_DEBUG', 'simulation.change_amplifiers');
            });
        } else {
            contentE2 += this.formatEmptyFinding(statusContext);
            contentE2 += `[View All Detailed Evidence](EVIDENCE_VIEWER.html#E2)\n`;
        }

        contentE2 += `\n> Note: Analysis Basis is STATIC_COMPLEXITY_SCAN. These candidates are ranked solely from static graph density and external edge counts; they do not represent runtime execution tracing, observed change propagation paths, or a verified list of impacted files or modules.\n`;

        sections.push({
            title: "E2 — Change Amplification Candidates (Static Complexity Scan)",
            content: contentE2
        });

        return sections;
    }

    public buildArchitectSections(findings: PatternFinding[], statusContext?: FindingRenderStatusContext): ReportSection[] {
        const sections: ReportSection[] = [];

        // --- A1: Validation Question ---
        const contractA1 = QUESTION_DICTIONARY["A1"];
        const a1Findings = findings.filter(f => contractA1.supportingPatterns.includes(f.patternId));
        
        let contentA1 = `Question:\n${contractA1.question}\n\n`;
        contentA1 += `Vocabulary:\n${contractA1.vocabulary.join(', ')}\n\n`;
        if (contractA1.interpretationGuide) {
            contentA1 += `Interpretation Guide:\n${contractA1.interpretationGuide}\n\n`;
        }
        
        const uniqueA1 = new Map<string, any>();
        for (const f of a1Findings) {
            const key = Array.isArray(f.targetId) ? f.targetId.join(', ') : String(f.targetId);
            uniqueA1.set(key, f);
        }
        const a1Count = uniqueA1.size;
        const a1Meta = a1Findings[0]?.evidence?.[0]?.metadata;
        let a1TotalStr = '';
        if (a1Meta?.hasScopeExclusions) {
            a1TotalStr = a1Meta.eligibleCandidates !== undefined ? ` (${a1Count} selected / ${a1Meta.eligibleCandidates} eligible candidates)` : '';
        } else if (a1Meta?.totalCandidates) {
            a1TotalStr = ` (${a1Count} selected / ${a1Meta.totalCandidates} candidates)`;
        }
        
        if (a1Count > 0) {
            let boundaryPartitionCount = 0;
            let unpromotedDirUnitCount = 0;
            for (const f of uniqueA1.values()) {
                const origin = f?.evidence?.[0]?.metadata?.unitOrigin;
                if (origin === 'BOUNDARY_PARTITION') boundaryPartitionCount++;
                else if (origin === 'UNPROMOTED_DIR_UNIT') unpromotedDirUnitCount++;
            }
            const originDistStr = (boundaryPartitionCount + unpromotedDirUnitCount > 0)
                ? ` [BOUNDARY_PARTITION: ${boundaryPartitionCount}, UNPROMOTED_DIR_UNIT: ${unpromotedDirUnitCount}]`
                : '';
            contentA1 += `Finding:\nTop 10% system cores observed${a1TotalStr}${originDistStr}.\n\n`;
            contentA1 += this.formatDetailedFindings(
                uniqueA1,
                a1Count,
                "A1",
                this.resolveRenderEvidenceKeys("A1"),
                { appendUnitOriginBadge: true }
            );
            
            a1Findings.forEach(f => {
                if (f.findingId) traceReportConsume(f.findingId, 'ARCHITECT_REPORT', 'architect.system_cores');
            });
        } else {
            contentA1 += this.formatEmptyFinding(statusContext);
            contentA1 += `[View All Detailed Evidence](EVIDENCE_VIEWER.html#A1)\n`;
        }

        sections.push({
            title: "A1 — System Core Validation",
            content: contentA1
        });

        // --- A2: Observation Question ---
        const contractA2 = QUESTION_DICTIONARY["A2"];
        const a2Findings = findings.filter(f => contractA2.supportingPatterns.includes(f.patternId));
        
        let contentA2 = `Question:\n${contractA2.question}\n\n`;
        contentA2 += `Vocabulary:\n${contractA2.vocabulary.join(', ')}\n\n`;
        if (contractA2.interpretationGuide) {
            contentA2 += `Interpretation Guide:\n${contractA2.interpretationGuide}\n\n`;
        }
        
        const uniqueA2 = new Map<string, any>();
        for (const f of a2Findings) {
            const key = Array.isArray(f.targetId) ? f.targetId.join(', ') : String(f.targetId);
            uniqueA2.set(key, f);
        }
        const a2Count = uniqueA2.size;
        
        if (a2Count > 0) {
            contentA2 += `Finding:\n${a2Count} module contact points observed (top 5 by dependencyCount).\n\n`;
            contentA2 += this.formatDetailedFindings(uniqueA2, a2Count, "A2", this.resolveRenderEvidenceKeys("A2", ['source', 'target']));
            
            a2Findings.forEach(f => {
                if (f.findingId) traceReportConsume(f.findingId, 'ARCHITECT_REPORT', 'architect.module_contact_points');
            });
        } else {
            contentA2 += this.formatEmptyFinding(statusContext);
            contentA2 += `[View All Detailed Evidence](EVIDENCE_VIEWER.html#A2)\n`;
        }

        sections.push({
            title: "A2 — Module Contact Points",
            content: contentA2
        });

        // --- A3: Observation Question ---
        const contractA3 = QUESTION_DICTIONARY["A3"];
        const boundaryFindings = findings.filter(f => contractA3.supportingPatterns.includes(f.patternId));
        
        let contentA3 = `Question:\n${contractA3.question}\n\n`;
        contentA3 += `Vocabulary:\n${contractA3.vocabulary.join(', ')}\n\n`;
        if (contractA3.interpretationGuide) {
            contentA3 += `Interpretation Guide:\n${contractA3.interpretationGuide}\n\n`;
        }
        
        const uniqueA3 = new Map<string, any>();
        for (const f of boundaryFindings) {
            const key = Array.isArray(f.targetId) ? f.targetId.join(', ') : String(f.targetId);
            uniqueA3.set(key, f);
        }
        const a3Count = uniqueA3.size;
        
        if (a3Count > 0) {
            let highCount = 0;
            let moderateCount = 0;
            let lowCount = 0;
            for (const f of uniqueA3.values()) {
                if (f.patternId === PatternId.HIGH_ISOLATION_BOUNDARY) highCount++;
                else if (f.patternId === PatternId.BOUNDARY_CANDIDATE) moderateCount++;
                else if (f.patternId === PatternId.LOW_ISOLATION_BOUNDARY) lowCount++;
            }
            contentA3 += `Finding:\n${a3Count} structural boundaries observed (High: ${highCount}, Moderate: ${moderateCount}, Low: ${lowCount}; top 5 by total edge volume).\n\n`;
            contentA3 += this.formatDetailedFindings(uniqueA3, a3Count, "A3", this.resolveRenderEvidenceKeys("A3", ['size', 'crossBoundaryReferences']));
            
            boundaryFindings.forEach(f => {
                if (f.findingId) traceReportConsume(f.findingId, 'ARCHITECT_REPORT', 'architect.structural_boundaries');
            });
        } else {
            contentA3 += this.formatEmptyFinding(statusContext);
            contentA3 += `[View All Detailed Evidence](EVIDENCE_VIEWER.html#A3)\n`;
        }

        sections.push({
            title: "A3 — Structural Boundaries",
            content: contentA3
        });

        // --- A5: Validation Question ---
        const contractA5 = QUESTION_DICTIONARY["A5"];
        const a5Findings = findings.filter(f => contractA5.supportingPatterns.includes(f.patternId));
        
        let contentA5 = `Question:\n${contractA5.question}\n\n`;
        contentA5 += `Vocabulary:\n${contractA5.vocabulary.join(', ')}\n\n`;
        if (contractA5.interpretationGuide) {
            contentA5 += `Interpretation Guide:\n${contractA5.interpretationGuide}\n\n`;
        }
        
        const uniqueA5 = new Map<string, any>();
        for (const f of a5Findings) {
            const key = Array.isArray(f.targetId) ? f.targetId.join(', ') : String(f.targetId);
            uniqueA5.set(key, f);
        }
        const a5Count = uniqueA5.size;
        
        if (statusContext?.projectSnapshotUnavailable) {
            contentA5 += `Finding:\nAnalysis unavailable: Raw project_state.json snapshot could not be loaded. Structural A5 analysis was skipped and filtered-graph findings were not substituted.\n\n`;
        } else if (a5Count > 0) {
            contentA5 += `Finding:\n${a5Count} structural bridge chokepoints observed.\n\n`;
            contentA5 += this.formatDetailedFindings(uniqueA5, a5Count, "A5", this.resolveRenderEvidenceKeys("A5"));
            
            a5Findings.forEach(f => {
                if (f.findingId) traceReportConsume(f.findingId, 'ARCHITECT_REPORT', 'architect.chokepoints');
            });
        } else {
            contentA5 += this.formatEmptyFinding(statusContext);
            contentA5 += `[View All Detailed Evidence](EVIDENCE_VIEWER.html#A5)\n`;
        }

        sections.push({
            title: "A5 — Structural Bridge Chokepoints (Static Betweenness)",
            content: contentA5
        });

        return sections;
    }
}
