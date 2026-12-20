import { Node, Cluster, NodeType } from './GraphModel';
import { NodeRole } from '../types/schema';
import { ResolvedReference } from './ReferenceResolver';
import { makeExternalSemantic } from './ExternalReferenceSemantics';
import { isBuildOrPackagingAsset } from '../utils/exclusionRules';
import { RawNodeObservationInput } from './analysis/AxisANodeClassificationContract';
import {
    P0GateAccounting,
    classifyP0TargetKind,
    incrementTypeTargetCount,
    makeBalanceCheck,
    normalizeP0EdgeType
} from './GraphCoverageLedger';

export interface ExpandedReference {
    sourceId: string;
    targetId: string;
    referenceType: string;
    isGhost: boolean;
    originalTarget?: string;
    provenance?: any;
    resolutionKind?: string;
    candidateCount?: number;
}

export interface ExpansionResult {
    ghostNodes: Node[];
    ghostClusters: Cluster[];
    expandedReferences: ExpandedReference[];
    accounting: P0GateAccounting;
    outputByTypeAndTarget: Record<string, Record<string, number>>;
    skippedGhostTargetReasons: Map<string, string>;
}

function mapRawReferenceTypeToP0(rawType: string): 'INCLUDE' | 'CALL' | 'REFERENCE' | 'DB_QUERY' | 'OTHER' {
    if (rawType === 'dependency') return 'INCLUDE';
    if (rawType === 'api_call') return 'CALL';
    if (rawType === 'db_query') return 'DB_QUERY';
    if (rawType === 'data_flow' || rawType === 'event' || rawType === 'conditional' || rawType === 'loop_back' || rawType === 'static_unidirectional' || rawType === 'IMPLEMENTS' || rawType === 'EXTENDS') {
        return 'OTHER';
    }
    return normalizeP0EdgeType('REFERENCE');
}

export class GhostExpander {
    public static expand(
        resolvedReferences: ResolvedReference[],
        existingClusterIds: ReadonlySet<string>,
        existingNodeIds: ReadonlySet<string>,
        internalNamespace?: string,
        realNodeMap?: ReadonlyMap<string, RawNodeObservationInput>
    ): ExpansionResult {
        const ghostNodes: Node[] = [];
        const ghostClusters: Cluster[] = [];
        const expandedReferences: ExpandedReference[] = [];

        // For GHOST_SUMMARY
        const ghostStats = {
            total: 0,
            byLanguage: {} as Record<string, number>,
            targets: {} as Record<string, number>,
            domainCounts: {} as Record<string, number>
        };

        console.error('[GHOST_EXPANDER_ENTER]', {
            existingNodeCount: existingNodeIds.size
        });
        
        // Phase 15.7: Dump Unresolved References for Root Cause Analysis
        const unresolvedSamples: string[] = [];
        let unresolvedTotalCount = 0;
        for (const ref of resolvedReferences) {
            if (ref.resolutionKind === 'unresolved') {
                unresolvedTotalCount++;
                if (unresolvedSamples.length < 100) {
                    unresolvedSamples.push(`${ref.targetId} (type: ${ref.referenceType || 'unknown'})`);
                }
            }
        }
        console.error(`\n[UNRESOLVED_SAMPLE] Total Unresolved: ${unresolvedTotalCount}\n  ${unresolvedSamples.join('\n  ')}\n`);
        
        const newClusterIds = new Set<string>();
        const newNodeIds = new Set<string>();

        // [v0.3.33.2] Precompute existing directories to avoid O(N*E) loop and GC thrashing
        const existingDirectories = new Set<string>();
        for (const id of existingNodeIds) {
            let dir = id;
            while (dir.includes('/')) {
                dir = dir.substring(0, dir.lastIndexOf('/'));
                existingDirectories.add(dir);
            }
        }

        const getGhostClusterId = (domain: string): string => {
            // [v0.3.35] External Layer Compression - 3-Tier 계층 도메인 분리 적용
            return `cluster_ghost_${domain}`;
        };

        const addGhostCluster = (cId: string, label: string, parentId: string | null = null) => {
            if (!existingClusterIds.has(cId) && !newClusterIds.has(cId)) {
                ghostClusters.push({
                    id: cId,
                    parent_id: parentId, // [v0.3.35] 계층 구조 연결
                    label: label,
                    type: 'system',
                    collapsed: false, // User Request: Expand all by default
                    position: { x: 0, y: 0 },
                    bounds: { x: 0, y: 0, width: 0, height: 0 },
                    children: [],
                    nodes: [],
                    data: { layer: 'external', continent: 'external', subcontinent: 'external' }
                });
                newClusterIds.add(cId);
            }
        };

        const extractGhostDomain = (id: string): string => {
            const p = id.split('/');
            if (p[0] === 'uapi') return 'uapi';
            if (p[0] === 'asm' || p[0] === 'arch') return 'asm';
            if (p[0] === 'trace') return 'trace';
            if (p[0] === 'generated') return 'generated';
            if (p[0] === 'linux' || id.includes('/linux/')) return 'linux';
            return p[0] || 'other';
        };

        const getIsolatedVirtualTargetId = (ref: ResolvedReference): string => {
            const isDocRef = ref.targetId.toLowerCase().endsWith('.md');
            if (isDocRef) return ref.targetId;

            if (ref.resolutionKind === 'resolved_external') {
                const srcExt = (ref.sourceId || '').toLowerCase().split('.').pop() || '';
                let ecosystem = 'pkg';
                if (srcExt === 'rs') ecosystem = 'cargo';
                else if (['ts', 'tsx', 'js', 'jsx'].includes(srcExt)) ecosystem = 'npm';
                else if (srcExt === 'py') ecosystem = 'pip';
                else if (srcExt === 'go') ecosystem = 'gomod';
                else if (['java', 'kt', 'kts'].includes(srcExt)) ecosystem = 'maven';
                else if (['c', 'cpp', 'cc', 'h', 'hpp', 'hh', 'inc', 'inl'].includes(srcExt)) ecosystem = 'sys';
                return `external://${ecosystem}/${ref.targetId}`;
            }

            if (ref.resolutionKind === 'unresolved') {
                const srcExt = (ref.sourceId || '').toLowerCase().split('.').pop() || '';
                let lang = 'unknown';
                if (['ts', 'tsx', 'js', 'jsx'].includes(srcExt)) lang = 'javascript';
                else if (srcExt === 'rs') lang = 'rust';
                else if (srcExt === 'py') lang = 'python';
                else if (srcExt === 'go') lang = 'go';
                else if (srcExt === 'java') lang = 'java';
                else if (['kt', 'kts'].includes(srcExt)) lang = 'kotlin';
                else if (['c', 'cpp', 'cc', 'h', 'hpp', 'hh', 'inc', 'inl'].includes(srcExt)) lang = 'cpp';
                else if (srcExt === 'sh') lang = 'shell';
                return `ghost://${lang}/${ref.targetId}`;
            }

            return ref.targetId;
        };

        let _ghostIdx = 0;
        const droppedByReason: Record<string, number> = { buildOrPackagingAsset: 0 };
        const outputByTypeAndTarget: Record<string, Record<string, number>> = {};
        const skippedGhostTargetReasons = new Map<string, string>();
        for (const ref of resolvedReferences) {
            _ghostIdx++;
            const isUnresolved = ref.resolutionKind === 'unresolved' || ref.resolutionKind === 'resolved_external';
            if (isUnresolved && isBuildOrPackagingAsset(ref.targetId)) {
                droppedByReason.buildOrPackagingAsset++;
                continue;
            }
            const targetNodeId = isUnresolved ? getIsolatedVirtualTargetId(ref) : ref.targetId;

            expandedReferences.push({
                sourceId: ref.sourceId,
                targetId: targetNodeId,
                referenceType: ref.referenceType,
                isGhost: isUnresolved,
                originalTarget: ref.originalTarget,
                provenance: ref.provenance,
                resolutionKind: ref.resolutionKind,
                candidateCount: ref.candidateCount
            });
            incrementTypeTargetCount(
                outputByTypeAndTarget,
                mapRawReferenceTypeToP0(ref.referenceType),
                classifyP0TargetKind(targetNodeId, ref.resolutionKind, realNodeMap)
            );

            if (isUnresolved) {
                const _origTarget = ref.originalTarget;
                const isDocRef = ref.targetId.toLowerCase().endsWith('.md');
                const cleanId = ref.fullPath ? ref.fullPath : _origTarget.replace('external://', '').replace('ghost://', '');

                let isExternal = false;
                if (ref.resolutionKind === 'resolved_external' || ref.referenceType === 'network_link') {
                    isExternal = true;
                }

                const ghostDomain = extractGhostDomain(ref.targetId);

                let ghostClusterId = isDocRef ? 'doc_shelf' : (isExternal ? getGhostClusterId(ghostDomain) : 'cluster_ghost_unverified');

                if (ref.referenceType === 'network_link') {
                    ghostClusterId = 'cluster_ghost_network_remote';
                    // We removed the console logs to keep it pure, or we can keep them out.
                }

                // [P2 Fix] Block unresolved api_call / FUNCTION_CALL from becoming ghost file nodes
                if (ref.resolutionKind !== 'resolved_external' && (ref.referenceType === 'api_call' || ref.provenance === 'FUNCTION_CALL' || ref.provenance?.includes('FUNCTION_CALL'))) {
                    if (!skippedGhostTargetReasons.has(targetNodeId)) skippedGhostTargetReasons.set(targetNodeId, 'callNodeSkipped');
                    continue; // Skip node creation, but remains in expandedReferences
                }

                if (isExternal && ghostClusterId !== 'doc_shelf') {
                    // [v0.3.35] 최상위 Root Cluster 강제 생성
                    addGhostCluster('cluster_ghosts', '🌐 External Dependencies', null);
                    
                    const label = ghostClusterId === 'cluster_ghost_network_remote' 
                        ? '🌐 Remote Network / Cross-Workspace' 
                        : `☁️ External (${ghostDomain})`;
                    
                    // [v0.3.35] Domain Sub-Cluster 생성 및 Parent 연결
                    addGhostCluster(ghostClusterId, label, 'cluster_ghosts');
                } else if (ghostClusterId === 'cluster_ghost_unverified') {
                    addGhostCluster('cluster_ghost_unverified', '⚠️ Unverified References', null);
                }

                let ghostContinent = 'unknown';
                if (isDocRef) {
                    ghostContinent = 'doc';
                } else if (ghostClusterId.startsWith('cluster_ghost_')) {
                    ghostContinent = ghostClusterId.replace('cluster_ghost_', '');
                } else if (ghostClusterId !== 'sys_cluster_reserved') {
                    ghostContinent = ghostClusterId;
                }

                // [Fix] Prevent creating ghost node if the target acts as a directory for existing nodes
                if (targetNodeId === '.' || targetNodeId === '..') {
                    if (!skippedGhostTargetReasons.has(targetNodeId)) skippedGhostTargetReasons.set(targetNodeId, 'relativeRootSkipped');
                    continue; // Completely ignore relative path roots
                }

                if (targetNodeId === 'src') {
                    console.error('[SRC_DEBUG]', {
                        targetNodeId,
                        existingNodeCount: existingNodeIds.size,
                        sample: Array.from(existingNodeIds).slice(0, 20)
                    });
                }

                const isActingAsDir = existingDirectories.has(targetNodeId);

                if (targetNodeId === 'src' || targetNodeId.startsWith('extensions/')) {
                    console.error('[GHOST_CHECK]', {
                        targetNodeId,
                        isActingAsDir,
                    });
                }

                if (isActingAsDir || existingNodeIds.has(targetNodeId)) {
                    if (!skippedGhostTargetReasons.has(targetNodeId)) skippedGhostTargetReasons.set(targetNodeId, 'dirOrExistingNodeSkipped');
                    continue; // Skip creating ghost node to prevent FILE_ACTING_AS_DIR crashes
                }

                if (!newNodeIds.has(targetNodeId)) {
                    // ==========================================
                    // [USER PROBE: GHOST_SUMMARY STATS]
                    // ==========================================
                    const ext = targetNodeId.split('.').pop() || '';
                    let parserLanguage = 'unknown';
                    if (['ts', 'js'].includes(ext)) parserLanguage = 'javascript/typescript';
                    else if (['rs'].includes(ext)) parserLanguage = 'rust';
                    else if (['py'].includes(ext)) parserLanguage = 'python';
                    else if (['md'].includes(ext)) parserLanguage = 'markdown';
                    
                    ghostStats.total++;
                    ghostStats.byLanguage[parserLanguage] = (ghostStats.byLanguage[parserLanguage] || 0) + 1;
                    ghostStats.targets[targetNodeId] = (ghostStats.targets[targetNodeId] || 0) + 1;
                    ghostStats.domainCounts[ghostDomain] = (ghostStats.domainCounts[ghostDomain] || 0) + 1;

                    if (targetNodeId === '.' || targetNodeId === '..' || targetNodeId === 'src' || targetNodeId.startsWith('extensions/')) {
                        console.error('[EXTERNAL_NODE_CREATED]', {
                            id: targetNodeId,
                            source: 'GhostExpander',
                            sourceFile: ref.sourceId,
                            referenceType: ref.referenceType,
                            originalTarget: ref.originalTarget
                        });
                    }

                    const cleanLabel = isDocRef ? targetNodeId.split('/').pop() || targetNodeId : ref.targetId;

                    ghostNodes.push({
                        id: targetNodeId,
                        filePath: targetNodeId,
                        type: isDocRef ? NodeType.DOCUMENTATION : (isExternal ? NodeType.EXTERNAL : NodeType.SYMBOL),
                        label: cleanLabel,
                        cluster_id: ghostClusterId,
                        status: 'ghost' as any,
                        layer: isExternal ? 'external' : 'ai',
                        position: { x: 0, y: 0 },
                        degree: 0,
                        createdBy: 'GhostExpander',
                        role: isDocRef ? NodeRole.DOCUMENT : (isExternal ? NodeRole.EXTERNAL : NodeRole.GHOST),
                        data: {
                            label: cleanLabel,
                            file: ref.targetId,
                            cluster_id: ghostClusterId,
                            icon: isDocRef ? '📚' : '👻',
                            hiddenOnCanvas: isDocRef,
                            continent: ghostContinent,
                            subcontinent: ghostContinent,
                            continent_type: 'EXTERNAL',
                            layer: isExternal ? 'external' : 'ai',
                            domain: ghostDomain,
                            sourceFile: ref.sourceId,
                            referenceType: ref.referenceType,
                            ...(isDocRef
                                ? makeExternalSemantic('DocumentationReference', 'DOCUMENTATION')
                                : (isExternal
                                    ? makeExternalSemantic('Unknown', 'UNKNOWN')
                                    : makeExternalSemantic('Unknown', 'UNKNOWN')))
                        },
                        intelligence: {},
                        visual: { opacity: isExternal ? 0.6 : 1.0 }
                    });
                    newNodeIds.add(targetNodeId);
                }
            }
        }

        // Print GHOST_SUMMARY
        console.log('[GHOST_SUMMARY]', {
            total: ghostStats.total,
            byLanguage: ghostStats.byLanguage,
            domainCounts: ghostStats.domainCounts,
            topTargets: Object.entries(ghostStats.targets)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 50)
                .map(([t, c]) => `${t} (${c})`)
        });

        // [v0.3.34.40] Ghost Sample Evidence - Top20 with sourceFile + referenceType
        const ghostNodeMap = new Map<string, Node>(ghostNodes.map(n => [n.id, n]));
        console.log('[GHOST_SAMPLE]', Object.entries(ghostStats.targets)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 20)
            .map(([target, count]) => {
                const n = ghostNodeMap.get(target);
                return { target, count, sampleFile: n?.data?.sourceFile ?? 'unknown', referenceType: n?.data?.referenceType ?? 'unknown' };
            })
        );

        // [v0.3.34.40] Ghost Origin Type Stats - which referenceType is exploding
        const originTypeStats: Record<string, number> = {};
        for (const n of ghostNodes) {
            const rt = (n.data?.referenceType as string) || 'unknown';
            originTypeStats[rt] = (originTypeStats[rt] || 0) + 1;
        }
        console.log('[GHOST_ORIGIN_TYPE_STATS]', originTypeStats);

        console.error('[GHOST_DONE]', 'ghostNodes=', ghostNodes.length, 'ghostClusters=', ghostClusters.length, 'expandedReferences=', expandedReferences.length);
        const inputCount = resolvedReferences.length;
        const droppedCount = droppedByReason.buildOrPackagingAsset;
        const outputCount = expandedReferences.length;
        const balance = makeBalanceCheck(outputCount, inputCount - droppedCount);
        return {
            ghostNodes,
            ghostClusters,
            expandedReferences,
            accounting: {
                gateName: 'stage2_ghostExpander',
                inputCount,
                droppedCount,
                droppedByReason,
                transformedCount: outputCount,
                createdExtraCount: 0,
                outputCount,
                balanceStatus: balance.status,
                delta: balance.delta
            },
            outputByTypeAndTarget,
            skippedGhostTargetReasons
        };
    }
}
