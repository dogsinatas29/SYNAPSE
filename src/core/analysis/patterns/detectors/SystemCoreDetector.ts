import { DetectorContext } from '../DetectorContext';
import { PatternDetector } from '../PatternDetector';
import { PatternFinding } from '../PatternFinding';
import { PatternId } from '../PatternId';
import { EvidenceItem } from '../EvidenceItem';
import { ScopeResolver } from '../../ScopeResolver';
import { isBuildOrPackagingAsset } from '../../../../utils/exclusionRules';
import { PlatformHeaderPolicy } from '../../PlatformHeaderPolicy';
import { ArchitectureHeaderPolicy } from '../../ArchitectureHeaderPolicy';
import { classifyRawNode } from '../../AxisANodeClassificationContract';
import {
    CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
    CANONICAL_FILTER_POLICY_VERSION,
    resolveCanonicalNodeFilePath
} from '../../CanonicalAnalysisInputBuilder';
import {
    compareUtf16,
    G2BoundaryInput,
    normalizeWorkspaceFilePath,
    partitionFilesG2
} from '../../AxisASemanticsContract';
import { Logger } from '../../../../utils/Logger';

interface G2UnitAccum {
    targetId: string;
    canonicalKey: string;
    unitOrigin: 'BOUNDARY_PARTITION' | 'UNPROMOTED_DIR_UNIT';
    members: string[];
    depUnits: Set<string>;
    depFiles: Set<string>;
    inboundEdges: number;
    outboundEdges: number;
}

export class SystemCoreDetector implements PatternDetector {

    public detect(context: any, simContext?: any): PatternFinding[] {
        const findings: PatternFinding[] = [];

        if (
            !context ||
            !context.snapshot ||
            !Array.isArray(context.snapshot.nodes) ||
            !Array.isArray(context.snapshot.edges)
        ) {
            Logger.warn('[SYSTEM_CORE_DETECTOR] Skipped: context.snapshot unavailable.');
            return findings;
        }

        // P0-6: Enforce policy & classification contract version parity when v2 canonical evidence is present
        const savedMeta = simContext?.executionMeta;
        const savedIdentity = simContext?.analysisInputIdentity;
        if (savedMeta?.schemaVersion === 2 && savedIdentity) {
            if (
                savedIdentity.filterPolicyVersion !== CANONICAL_FILTER_POLICY_VERSION ||
                savedIdentity.classificationContractVersion !== CANONICAL_CLASSIFICATION_CONTRACT_VERSION
            ) {
                Logger.warn(
                    `[SYSTEM_CORE_DETECTOR] Skipped: canonical policy/classification version mismatch ` +
                        `(saved filter=${savedIdentity.filterPolicyVersion}, cls=${savedIdentity.classificationContractVersion} vs ` +
                        `expected filter=${CANONICAL_FILTER_POLICY_VERSION}, cls=${CANONICAL_CLASSIFICATION_CONTRACT_VERSION}).`
                );
                return findings;
            }
        }

        // Preprocess nodes using exact Filter B + D3 + shared canonical path resolution contract
        const normalizedRealFiles: string[] = [];
        const rawNodeIdToNormPath = new Map<string, string>();
        for (const node of context.snapshot.nodes) {
            const rawFilterId = node?.id || node?.data?.file || '';
            if (
                isBuildOrPackagingAsset(rawFilterId) ||
                PlatformHeaderPolicy.isPlatformHeader(rawFilterId) ||
                ArchitectureHeaderPolicy.isArchitectureHeader(rawFilterId)
            ) {
                continue;
            }
            const cls = classifyRawNode(node);
            if (cls.observedCandidateKind !== 'REAL_FILE') {
                continue;
            }
            const pathRes = resolveCanonicalNodeFilePath(node, context.workspaceRoot, true);
            if (!pathRes.ok) {
                if (pathRes.code === 'NODE_PATH_FIELD_CONFLICT' || pathRes.code === 'MISSING_TOP_LEVEL_FILE_PATH') {
                    Logger.warn(`[SYSTEM_CORE_DETECTOR] Skipped: canonical path contract violation (${pathRes.code}): ${pathRes.detail}`);
                    return findings;
                }
                continue;
            }
            if (pathRes.skippedNonLocal || !pathRes.normalizedPath) {
                continue;
            }
            const rawPath = cls.observation.raw.rawFilePath;
            normalizedRealFiles.push(pathRes.normalizedPath);
            if (typeof node.id === 'string') {
                rawNodeIdToNormPath.set(node.id, pathRes.normalizedPath);
            }
            if (typeof rawPath === 'string' && rawPath !== node.id) {
                rawNodeIdToNormPath.set(rawPath, pathRes.normalizedPath);
            }
        }

        const boundaryInputs: G2BoundaryInput[] = [];
        const simFindings = simContext?.evidenceBundle?.findings;
        if (Array.isArray(simFindings)) {
            for (const f of simFindings) {
                if (f?.type === 'semantic' && f?.evidenceType === 'BOUNDARY_NODE' && typeof f?.targetId === 'string') {
                    boundaryInputs.push({
                        id: f.targetId,
                        members: Array.isArray(f.metadata?.members) ? [...f.metadata.members] : []
                    });
                }
            }
        }

        // Explicit inclusion verification (Boundary members ⊆ A1 normalizedRealFiles)
        const normalizedRealFileSet = new Set<string>(normalizedRealFiles);
        let nonIncludedBoundaryMembers = 0;
        for (const b of boundaryInputs) {
            for (const m of b.members) {
                const nm = normalizeWorkspaceFilePath(m, context.workspaceRoot);
                if (!nm.ok || !normalizedRealFileSet.has(nm.normalizedPath)) {
                    nonIncludedBoundaryMembers++;
                }
            }
        }
        if (nonIncludedBoundaryMembers > 0) {
            Logger.warn(
                `[SYSTEM_CORE_DETECTOR] BOUNDARY_MEMBER_NOT_IN_A1_POPULATION count=${nonIncludedBoundaryMembers}`
            );
        }

        const g2 = partitionFilesG2(normalizedRealFiles, boundaryInputs, context.workspaceRoot);
        if (g2.status !== 'VALID') {
            Logger.warn(`[SYSTEM_CORE_DETECTOR] Skipped: G2 partition INVALID (violations=${g2.violations.length}).`);
            return findings;
        }

        const unitStats = new Map<string, G2UnitAccum>();
        for (const unit of g2.units) {
            unitStats.set(unit.canonicalKey, {
                targetId: unit.displayId,
                canonicalKey: unit.canonicalKey,
                unitOrigin: unit.unitOrigin === 'BOUNDARY_PARTITION' ? 'BOUNDARY_PARTITION' : 'UNPROMOTED_DIR_UNIT',
                members: [...unit.memberPaths],
                depUnits: new Set<string>(),
                depFiles: new Set<string>(),
                inboundEdges: 0,
                outboundEdges: 0
            });
        }

        for (const edge of context.snapshot.edges) {
            const srcRaw = edge?.from ?? edge?.source;
            const tgtRaw = edge?.to ?? edge?.target;
            if (typeof srcRaw !== 'string' || typeof tgtRaw !== 'string') continue;

            const srcNorm = rawNodeIdToNormPath.get(srcRaw);
            const tgtNorm = rawNodeIdToNormPath.get(tgtRaw);
            if (!srcNorm || !tgtNorm) continue;

            const srcUnitKey = g2.fileToUnitKey.get(srcNorm);
            const tgtUnitKey = g2.fileToUnitKey.get(tgtNorm);
            if (!srcUnitKey || !tgtUnitKey || srcUnitKey === tgtUnitKey) continue;

            const tgtAccum = unitStats.get(tgtUnitKey);
            const srcAccum = unitStats.get(srcUnitKey);
            if (tgtAccum) {
                tgtAccum.inboundEdges++;
                tgtAccum.depUnits.add(srcUnitKey);
                tgtAccum.depFiles.add(srcNorm);
            }
            if (srcAccum) {
                srcAccum.outboundEdges++;
            }
        }

        // Base Qualification: Must have inbound dependencies from at least 2 external G2 units
        let scoredCandidates = Array.from(unitStats.values())
            .map(u => ({
                targetId: u.targetId,
                canonicalKey: u.canonicalKey,
                unitOrigin: u.unitOrigin,
                members: u.members,
                dependentUnitCount: u.depUnits.size,
                dependentFileCount: u.depFiles.size,
                inboundEdges: u.inboundEdges,
                outboundEdges: u.outboundEdges
            }))
            .filter(c => c.inboundEdges > 0 && c.dependentUnitCount >= 2);

        const universeCandidates = scoredCandidates.length;

        // Declared Scope Exclusion (Phase A)
        const scopeResolver: ScopeResolver = context?.scopeResolver || ScopeResolver.loadConfig(context?.workspaceRoot);
        let excludedByScopeCount = 0;

        if (scopeResolver && scopeResolver.hasExclusions()) {
            scoredCandidates = scoredCandidates.filter(c => {
                const members: string[] = c.members || [];
                if (members.length > 0) {
                    // Full Component Match: Exclude only if ALL members match scopeExclusions
                    const allExcluded = members.every(m => scopeResolver.matches(m));
                    if (allExcluded) {
                        excludedByScopeCount++;
                        return false;
                    }
                }
                return true;
            });
            if (excludedByScopeCount > 0) {
                console.log(`[SYSTEM_CORE_DETECTOR] Excluded ${excludedByScopeCount} components by scopeExclusions Full Match.`);
            }
        }

        const eligibleCandidates = scoredCandidates.length;
        if (eligibleCandidates === 0) return findings;

        // Option 2 Lexicographic Priority: dependentUnitCount DESC -> dependentFileCount DESC -> inboundEdges DESC -> displayId UTF-16 ASC
        scoredCandidates.sort((a, b) =>
            b.dependentUnitCount - a.dependentUnitCount ||
            b.dependentFileCount - a.dependentFileCount ||
            b.inboundEdges - a.inboundEdges ||
            compareUtf16(a.targetId, b.targetId)
        );

        const p90Count = Math.ceil(0.1 * eligibleCandidates);
        const selectedCandidates = scoredCandidates.slice(0, p90Count);
        const maxDepUnits = scoredCandidates[0]?.dependentUnitCount || 1;

        // Map to PatternFinding
        for (let idx = 0; idx < selectedCandidates.length; idx++) {
            const c = selectedCandidates[idx];
            const confidence = maxDepUnits > 0 ? Number((c.dependentUnitCount / maxDepUnits).toFixed(2)) : 1.0;

            const selectionBasisStr = scopeResolver && scopeResolver.hasExclusions()
                ? `Top 10% (P90) G2 Fan-In priority: ranked #${idx + 1} of ${eligibleCandidates} eligible candidates (dependentUnitCount=${c.dependentUnitCount}, dependentFileCount=${c.dependentFileCount}, inboundEdges=${c.inboundEdges}, outboundEdges=${c.outboundEdges}, unitOrigin=${c.unitOrigin})`
                : `Top 10% (P90) G2 Fan-In priority: ranked #${idx + 1} of ${universeCandidates} candidates (dependentUnitCount=${c.dependentUnitCount}, dependentFileCount=${c.dependentFileCount}, inboundEdges=${c.inboundEdges}, outboundEdges=${c.outboundEdges}, unitOrigin=${c.unitOrigin})`;

            const members: string[] = c.members || [];
            let excludedMembersCount = 0;
            if (scopeResolver && scopeResolver.hasExclusions() && members.length > 0) {
                for (const m of members) {
                    if (scopeResolver.matches(m)) {
                        excludedMembersCount++;
                    }
                }
            }
            const eligibleMembersCount = members.length - excludedMembersCount;
            const scopeStatus = (scopeResolver && scopeResolver.hasExclusions() && excludedMembersCount > 0 && eligibleMembersCount > 0)
                ? `Partially Excluded (Eligible: ${eligibleMembersCount}/${members.length}, Excluded: ${excludedMembersCount}/${members.length})`
                : undefined;

            const evidenceItem: EvidenceItem = {
                evidenceId: `E-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
                type: "SEMANTIC_METRICS",
                sourceId: c.targetId,
                description: `System Core (G2 Fan-In priority: dependentUnitCount=${c.dependentUnitCount}, dependentFileCount=${c.dependentFileCount}, inboundEdges=${c.inboundEdges}, outboundEdges=${c.outboundEdges})`,
                filePath: c.targetId,
                graphNodeId: c.targetId,
                metadata: {
                    fanIn: c.inboundEdges,
                    dependentUnitCount: c.dependentUnitCount,
                    dependentFileCount: c.dependentFileCount,
                    inboundEdges: c.inboundEdges,
                    outboundEdges: c.outboundEdges,
                    unitOrigin: c.unitOrigin,
                    memberCount: members.length,
                    rank: idx + 1,
                    totalCandidates: universeCandidates,
                    universeCandidates: universeCandidates,
                    excludedByScope: excludedByScopeCount,
                    eligibleCandidates: eligibleCandidates,
                    hasScopeExclusions: scopeResolver && scopeResolver.hasExclusions(),
                    scopeStatus
                },
                selectionBasis: selectionBasisStr
            };

            findings.push({
                findingId: `F-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
                patternId: PatternId.SYSTEM_CORE,
                targetScope: 'NODE',
                targetId: c.targetId,
                confidence,
                evidence: [evidenceItem]
            });
        }

        return findings;
    }
}
