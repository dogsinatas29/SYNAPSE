import { GraphModel, Node, Edge } from '../../GraphModel';
import { EvidenceType } from '../../reporting/types';
import { Logger } from '../../../utils/Logger';
import {
    AmbiguousPromotionRecord,
    AxisAContractEvaluator,
    AxisAPipelineContractObservation,
    buildFailedAxisAObservation,
    evaluateAxisAPipelineContracts
} from '../AxisAContractBridge';
import type {
    PromotedViaKind,
    SplitAuditState,
    SplitLineageAuditEntryInput
} from '../AxisASplitLineageContract';
import { compareUtf16, normalizeWorkspaceFilePath } from '../AxisASemanticsContract';
import { classifyRawNode } from '../AxisANodeClassificationContract';
import { CanonicalEdgeRecord, resolveCanonicalNodeFilePath } from '../CanonicalAnalysisInputBuilder';

export interface BoundaryNode {
    id: string;
    members: string[]; // 속한 파일들
    internalEdges: number;
    externalEdges: number;
    inboundEdges?: number;
    size: number;      // members.length
    cohesion: number;  // internal / (internal + external)
    strength: string;  // 'Strong' | 'Weak' 등 텍스트 혹은 점수
    metadata?: {
        systemDeps: number;
        unknownDeps: number;
        projectExternalDeps: number;
        projectIntegrity: number;
        projectExternalUniqueDeps: number;
        projectExternalTopTargets: Array<{ target: string, count: number }>;
    };
}

export interface BoundaryEdge {
    from: string;
    to: string;
    dependencyCount: number; // 예: Scene → Core (847)
    edgeTypeCounts?: Record<string, number>;
    weight: number;
}

export interface BoundaryCandidateAudit {
    id: string;
    members: number;
    internalEdges: number;
    externalEdges: number;
    cohesion: number;
    targetConcentration: number;
    inboundEdges: number; // For Control Ranking
    result: 'PROMOTED' | 'REJECT_SMALL' | 'REJECT_WEAK' | 'WRAPPER';
    memberFiles?: string[]; // v0.3.34.40: Track actual member files for audit
    depth?: number; // v0.3.34.40: Track candidate depth in prefix tree
    metadata?: {
        systemDeps: number;
        unknownDeps: number;
        projectExternalDeps: number;
        projectIntegrity: number;
        projectExternalUniqueDeps: number;
        projectExternalTopTargets: Array<{ target: string, count: number }>;
    };
}

export interface BoundaryBuildOptions {
    workspaceRoot?: string;
    contractEvaluator?: AxisAContractEvaluator;
    outOfScopeBoundaryEdges?: ReadonlyArray<CanonicalEdgeRecord>;
    strictCanonicalPathContract?: boolean;
}

export interface BoundaryResult {
    nodes: BoundaryNode[];
    edges: BoundaryEdge[];
    splitWrappers?: string[];
    auditLog?: BoundaryCandidateAudit[];
    axisAContractObservation?: AxisAPipelineContractObservation;
}

export class BoundaryGraphBuilder {
    private static readonly DEFAULT_DENSITY_THRESHOLD = 0.3;
    private static readonly DEFAULT_EXTERNAL_RATIO = 0.2;
    // QUALITY FILTER: Reduced minimums to prevent slaughtering feature modules in low-cohesion projects
    private static readonly MIN_BOUNDARY_MEMBERS = 5;
    private static readonly MIN_INTERNAL_EDGES = 3;
    private static readonly MAX_BOUNDARY_SIZE = 1500;

    public build(nodes: Node[], edges: Edge[], options?: BoundaryBuildOptions): BoundaryResult {
        if (!nodes) nodes = [];
        if (!edges) edges = [];

        // 1. Initial Candidates (Top-level directories)
        interface Candidate {
            id: string;
            members: Node[];
            auditEventId: string;
            parentAuditEventId: string | null;
            lineageRootId: string;
            lineageDepth: number;
        }
        
        const queue: Candidate[] = [];
        const initialGroups = new Map<string, Node[]>();
        const splitWrappers: string[] = [];
        const allNodeIds = new Set<string>(nodes.map(n => n.id));
        const outOfScopeBoundaryEdges = options?.outOfScopeBoundaryEdges;

        // P0-2 Entry Invariants when outOfScopeBoundaryEdges is provided (Fail-Closed)
        const scopeBoundaryOutBySource = new Map<string, CanonicalEdgeRecord[]>();
        const scopeBoundaryInByTarget = new Map<string, CanonicalEdgeRecord[]>();
        if (outOfScopeBoundaryEdges !== undefined) {
            for (const n of nodes) {
                if ((n as any)?.type === 'aggregate' || (typeof n?.id === 'string' && n.id.startsWith('AGGREGATE_'))) {
                    throw new Error(`BOUNDARY_CONTRACT_VIOLATION: aggregate node forbidden in canonical snapshot (${String(n?.id)})`);
                }
            }
            const internalEdgeIds = new Set<string>();
            for (const e of edges) {
                if (typeof e?.id === 'string' && e.id.length > 0) internalEdgeIds.add(e.id);
            }
            const seenBoundaryIds = new Set<string>();
            for (const be of outOfScopeBoundaryEdges) {
                if (
                    typeof be?.id !== 'string' ||
                    be.id.length === 0 ||
                    typeof be?.from !== 'string' ||
                    be.from.length === 0 ||
                    typeof be?.to !== 'string' ||
                    be.to.length === 0
                ) {
                    throw new Error('BOUNDARY_CONTRACT_VIOLATION: outOfScopeBoundaryEdge missing id/from/to');
                }
                if (be.from.startsWith('AGGREGATE_') || be.to.startsWith('AGGREGATE_')) {
                    throw new Error(`BOUNDARY_CONTRACT_VIOLATION: aggregate endpoint forbidden in outOfScopeBoundaryEdge (${be.id})`);
                }
                if (internalEdgeIds.has(be.id)) {
                    throw new Error(`BOUNDARY_CONTRACT_VIOLATION: duplicate edge id across internal and outOfScopeBoundaryEdges (${be.id})`);
                }
                if (seenBoundaryIds.has(be.id)) {
                    throw new Error(`BOUNDARY_CONTRACT_VIOLATION: duplicate edge id inside outOfScopeBoundaryEdges (${be.id})`);
                }
                seenBoundaryIds.add(be.id);

                const fromIn = allNodeIds.has(be.from);
                const toIn = allNodeIds.has(be.to);
                if (fromIn === toIn) {
                    throw new Error(
                        `BOUNDARY_CONTRACT_VIOLATION: outOfScopeBoundaryEdge must have exactly one endpoint in snapshot.nodes (${be.id}: fromIn=${fromIn}, toIn=${toIn})`
                    );
                }
                if (fromIn) {
                    let arr = scopeBoundaryOutBySource.get(be.from);
                    if (!arr) { arr = []; scopeBoundaryOutBySource.set(be.from, arr); }
                    arr.push(be);
                } else {
                    let arr = scopeBoundaryInByTarget.get(be.to);
                    if (!arr) { arr = []; scopeBoundaryInByTarget.set(be.to, arr); }
                    arr.push(be);
                }
            }
        }
        const validStructuralNodeIds = new Set<string>();
        const nodeNormalizedPath = new Map<string, string>();
        let auditSeq = 0;
        const splitLineageEntries: SplitLineageAuditEntryInput[] = [];
        const ambiguousPromotions: AmbiguousPromotionRecord[] = [];
        
        const diag = { 
            processed: 0, promoted: 0, split: 0, rejectedSmall: 0, rejectedWeak: 0,
            rawNodes: nodes.length, filteredSymbols: 0, filteredVirtualUris: 0,
            filteredGhostNodes: 0, uncollectedInternalGhosts: 0, filteredUnnormalizablePaths: 0,
            filteredFiles: 0, collapsedDirectories: 0, candidateCount: 0 
        };

        for (const node of nodes) {
            const cls = classifyRawNode(node);
            // P5-01: Exclude virtual URI nodes (ghost://, external://, etc.) from boundary directory clustering
            if (cls.observation.derived.uriPrefix !== 'NONE') {
                diag.filteredVirtualUris++;
                continue;
            }
            // P5-02: Exclude status==='ghost' nodes from boundary candidates while tracking resolvableInternal count
            if (cls.observation.raw.observedStatus === 'ghost') {
                if (cls.observation.raw.rawGhostClassification === 'resolvableInternal') {
                    diag.uncollectedInternalGhosts++;
                }
                diag.filteredGhostNodes++;
                continue;
            }
            if (
                cls.observedCandidateKind === 'EXCLUDED_SYNTHETIC' ||
                cls.observedCandidateKind === 'EXCLUDED_NON_FILE_SYMBOL'
            ) {
                diag.filteredSymbols++;
                continue;
            }

            const pathRes = resolveCanonicalNodeFilePath(node as any, options?.workspaceRoot, false);
            if (!pathRes.ok) {
                if (options?.strictCanonicalPathContract) {
                    throw new Error(`CANONICAL_PATH_CONTRACT_VIOLATION(${pathRes.code}): ${pathRes.detail}`);
                }
                if (pathRes.code === 'UNNORMALIZABLE_PATH') {
                    diag.filteredUnnormalizablePaths++;
                } else {
                    diag.filteredSymbols++;
                }
                continue;
            }
            if (pathRes.skippedNonLocal || !pathRes.normalizedPath) {
                diag.filteredSymbols++;
                continue;
            }
            const path = node.filePath as string;
            
            // P0: Filter out AST symbols that lack file paths
            const hasPathDelim = path.includes('/') || path.includes('\\') || path.includes('.');
            const isKnownFile = ['makefile', 'kconfig', 'readme', 'license', 'authors', 'changes', 'maintainers', 'copying'].includes(path.split(/[\/\\]/).pop()!.toLowerCase());
            
            // DROP hasFileMeta check because Linux Kernel AST parser lies with origin='filesystem' for pure symbols.
            if (!hasPathDelim && !isKnownFile) {
                if (diag.filteredSymbols < 20) {
                    Logger.info(`[P0_DROP] ${path}`);
                }
                diag.filteredSymbols++;
                continue; 
            }

            const normalizedPath = pathRes.normalizedPath;
            nodeNormalizedPath.set(node.id, normalizedPath);

            validStructuralNodeIds.add(node.id);
            
            // Phase 15.6: Dump node samples to verify if they are files, classes, or raw symbols
            if (validStructuralNodeIds.size <= 50) {
                Logger.info(`[NODE_SAMPLE] id=${node.id} | filePath=${node.filePath || 'UNDEFINED'} | type=${(node as any).type || (node.data as any)?.type || 'UNDEFINED'}`);
            }

            const parts = normalizedPath.split('/');
            let clusterId = 'unknown';

            if (parts.length > 1) {
                clusterId = parts[0];
            } else {
                clusterId = 'root';
            }

            if (!initialGroups.has(clusterId)) initialGroups.set(clusterId, []);
            initialGroups.get(clusterId)!.push(node);
        }
        
        for (const [id, members] of initialGroups.entries()) {
            const auditEventId = `boundary-audit-${++auditSeq}`;
            queue.push({
                id,
                members,
                auditEventId,
                parentAuditEventId: null,
                lineageRootId: auditEventId,
                lineageDepth: 0
            });
        }
        diag.candidateCount = initialGroups.size;
        
        // v0.3.34.40: Dump initial grouping for audit
        Logger.info(`[BOUNDARY_DISCOVERY_START] Queued ${queue.length} top-level candidates from ${nodes.length} nodes.`);
        Logger.info(`[CANDIDATE_GEN_AUDIT] Initial Groups:`);
        for (const [id, members] of initialGroups.entries()) {
            Logger.info(`  ${id}: ${members.length} nodes`);
        }

        // Edge index for fast lookup
        const edgesBySource = new Map<string, Edge[]>();
        const edgesByTarget = new Map<string, Edge[]>();
        
        for (const edge of edges) {
            if (!edge.from || !edge.to) continue;
            if (!edgesBySource.has(edge.from)) edgesBySource.set(edge.from, []);
            if (!edgesByTarget.has(edge.to)) edgesByTarget.set(edge.to, []);
            edgesBySource.get(edge.from)!.push(edge);
            edgesByTarget.get(edge.to)!.push(edge);
        }

        const boundaryNodes = new Map<string, BoundaryNode>();
        const nodeToBoundary = new Map<string, string>(); // Record successful boundaries
        const nodeToLastCandidate = new Map<string, string>(); // Record deepest checked prefix
        const auditLog: BoundaryCandidateAudit[] = []; // Track all candidates for audit

        // 2. Queue-based Hierarchical Validation and Promotion
        while (queue.length > 0) {
            const candidate = queue.shift()!;
            diag.processed++;
            
            let internalEdges = 0;
            let externalEdges = 0; // Outbound (Fan-Out)
            let inboundEdges = 0;  // Inbound (Fan-In) - Used for Control Ranking
            const externalTargets = new Map<string, number>();

            // P2 Instrumentation
            let structuralExternalDeps = 0;
            const structuralExternalTargets = new Map<string, number>();
            let sdkDeps = 0;
            const sdkTargets = new Map<string, number>();
            let unknownDeps = 0;
            const unknownTargets = new Map<string, number>();

            const memberIds = candidate.members.map(n => n.id);
            const memberSet = new Set(memberIds);
            
            for (const id of memberIds) {
                nodeToLastCandidate.set(id, candidate.id);
            }

            const subfolders = new Map<string, string>();
            const uniqueSubfolders = new Set<string>();
            let hasFiles = false;

            for (const id of memberIds) {
                const memberPath = nodeNormalizedPath.get(id) ?? id;
                let relativePath = memberPath;
                if (memberPath.startsWith(candidate.id + '/')) {
                    relativePath = memberPath.substring(candidate.id.length + 1);
                }
                const parts = relativePath.split(/[\/\\]/);
                const sub = parts.length > 1 ? parts[0] : '__root__';
                subfolders.set(id, sub);
                if (sub === '__root__') {
                    hasFiles = true;
                } else {
                    uniqueSubfolders.add(sub);
                }
            }

            // P2: Pass-Through Collapse (Single child directory, no direct files)
            const isPassThrough = uniqueSubfolders.size === 1 && !hasFiles;
            
            // P1: Leaf Directory (No subdirectories, only direct files)
            const isLeafDirectory = uniqueSubfolders.size === 0 && hasFiles;

            let crossSubfolderEdges = 0;

            for (const memberId of memberIds) {
                const sourceSubfolder = subfolders.get(memberId);
                const outEdges = edgesBySource.get(memberId) || [];
                for (const outEdge of outEdges) {
                    if (memberSet.has(outEdge.to!)) {
                        internalEdges++;
                        const targetSubfolder = subfolders.get(outEdge.to!);
                        if (sourceSubfolder !== targetSubfolder) {
                            crossSubfolderEdges++;
                        }
                    } else {
                        externalEdges++;
                        const targetParts = outEdge.to!.split(/[\/\\]/);
                        const targetPrefix = targetParts[0] === 'src' && targetParts.length > 1 ? `src/${targetParts[1]}` : targetParts[0];
                        externalTargets.set(targetPrefix, (externalTargets.get(targetPrefix) || 0) + 1);

                        // P2 Dependency Classification
                        if (validStructuralNodeIds.has(outEdge.to!)) {
                            structuralExternalDeps++;
                            structuralExternalTargets.set(outEdge.to!, (structuralExternalTargets.get(outEdge.to!) || 0) + 1);
                        } else if (
                            outEdge.to!.startsWith('java/') || 
                            outEdge.to!.startsWith('javax/') || 
                            outEdge.to!.startsWith('android/') || 
                            outEdge.to!.startsWith('androidx/') || 
                            outEdge.to!.startsWith('kotlin/') ||
                            allNodeIds.has(outEdge.to!) // Originally projectExternalDeps, but not structural, likely framework method symbols
                        ) {
                            sdkDeps++;
                            sdkTargets.set(outEdge.to!, (sdkTargets.get(outEdge.to!) || 0) + 1);
                        } else {
                            unknownDeps++;
                            unknownTargets.set(outEdge.to!, (unknownTargets.get(outEdge.to!) || 0) + 1);
                        }
                    }
                }
                
                // Count Inbound Edges (Fan-In) from internal snapshot edges
                const inEdges = edgesByTarget.get(memberId) || [];
                for (const inEdge of inEdges) {
                    if (!memberSet.has(inEdge.from!)) {
                        inboundEdges++;
                    }
                }

                // P0-2: Consume outOfScopeBoundaryEdges (Boundary-only external/inbound; never internalEdges or members)
                const scopeOutEdges = scopeBoundaryOutBySource.get(memberId) || [];
                for (const bOutEdge of scopeOutEdges) {
                    externalEdges++;
                    const targetParts = bOutEdge.to.split(/[\/\\]/);
                    const targetPrefix = targetParts[0] === 'src' && targetParts.length > 1 ? `src/${targetParts[1]}` : targetParts[0];
                    externalTargets.set(targetPrefix, (externalTargets.get(targetPrefix) || 0) + 1);
                    structuralExternalDeps++;
                    structuralExternalTargets.set(bOutEdge.to, (structuralExternalTargets.get(bOutEdge.to) || 0) + 1);
                }

                const scopeInEdges = scopeBoundaryInByTarget.get(memberId) || [];
                for (const _bInEdge of scopeInEdges) {
                    inboundEdges++;
                }
            }

            // Phase 15.2: Cohesion Formula Redesign
            // 1. Reward structural depth by weighting crossSubfolderEdges
            const adjustedInternal = internalEdges + crossSubfolderEdges;
            
            // Phase 15.3 & 15.5: Abstraction Level Tracking & File vs Symbol Split
            const structuralExternalUniqueFolders = new Set<string>();
            const structuralExternalUniqueClusters = new Set<string>();
            const clusterCounts = new Map<string, number>();
            let structuralExternalUniqueFileTargets = 0;
            let structuralExternalUniqueSymbolTargets = 0;

            // Calculate Folders and Clusters for external targets
            for (const target of structuralExternalTargets.keys()) {
                const isFile = target.endsWith('.java') || target.endsWith('.kt') || target.endsWith('.ts') || target.endsWith('.cpp') || target.includes('/') || target.includes('\\');
                if (isFile) {
                    structuralExternalUniqueFileTargets++;
                } else {
                    structuralExternalUniqueSymbolTargets++;
                }

                const parts = target.split(/[\/\\]/);
                
                // Folder heuristic (remove last segment which is usually file/class name)
                if (parts.length > 1) {
                    structuralExternalUniqueFolders.add(parts.slice(0, -1).join('/'));
                } else {
                    structuralExternalUniqueFolders.add(target);
                }

                // Cluster heuristic (reusing SYNAPSE logic to see if it matches architectural boundaries)
                let clusterId = 'unknown';
                if (parts.length >= 2 && parts[0] === 'app' && parts[1] === 'src') {
                    // For Android typical structure, grab up to 6 depth (e.g. app/src/main/java/de/danoeh)
                    // We'll use depth 7 to capture the actual module (e.g. app/src/main/java/de/danoeh/antennapod/storage)
                    clusterId = parts.slice(0, Math.min(parts.length, 7)).join('/');
                } else if (parts.length >= 1) {
                    clusterId = parts[0];
                }
                
                structuralExternalUniqueClusters.add(clusterId);
                const targetWeight = structuralExternalTargets.get(target) || 1;
                clusterCounts.set(clusterId, (clusterCounts.get(clusterId) || 0) + targetWeight);
            }

            const structuralExternalUniqueDeps = structuralExternalTargets.size;
            const compressionRatio = structuralExternalUniqueClusters.size > 0 
                ? structuralExternalUniqueDeps / structuralExternalUniqueClusters.size 
                : 0;

            const sdkUniqueDeps = sdkTargets.size;
            const unknownUniqueDeps = unknownTargets.size;

            const totalStructuralEdges = adjustedInternal + structuralExternalUniqueDeps;
            const cohesion = totalStructuralEdges > 0 ? adjustedInternal / totalStructuralEdges : 0;
            const submoduleCouplingRatio = internalEdges > 0 ? crossSubfolderEdges / internalEdges : 0;
            
            let maxExternalTargetEdges = 0;
            for (const count of structuralExternalTargets.values()) {
                if (count > maxExternalTargetEdges) maxExternalTargetEdges = count;
            }
            const targetConcentration = structuralExternalDeps > 0 ? maxExternalTargetEdges / structuralExternalDeps : 0;

            const projectIntegrity = (internalEdges + structuralExternalUniqueDeps) > 0 
                ? internalEdges / (internalEdges + structuralExternalUniqueDeps)
                : 0;

            const structuralExternalTopTargets = Array.from(structuralExternalTargets.entries())
                .sort((a, b) => b[1] - a[1])
                .slice(0, 10)
                .map(e => ({ target: e[0], count: e[1] }));

            const auditMetadata = {
                systemDeps: sdkDeps,
                unknownDeps,
                projectExternalDeps: structuralExternalDeps,
                projectIntegrity: parseFloat(projectIntegrity.toFixed(3)),
                projectExternalUniqueDeps: structuralExternalUniqueDeps,
                projectExternalTopTargets: structuralExternalTopTargets
            };

            let resultStatus = '';

            // Promotion Rules (Semantic Pattern Consistency)
            // 1. High absolute cohesion (Independent module)
            // 2. Moderate cohesion BUT highly focused external communication (Dependent but structured module)
            // 3. Massive Subsystem (High volume of internal interactions indicates a boundary despite fan-out)
            
            // A directory is a wrapper (not a subsystem) if its internal submodules don't talk to each other.
            // If < 20% of internal edges cross subfolders, it's just a bucket of isolated modules.
            
            // P1: Leaf directories have no submodules, so they cannot be structural wrappers.
            const isStructuralWrapper = !isLeafDirectory && !isPassThrough && memberIds.length >= 50 && submoduleCouplingRatio < 0.20;
            const isWrapper = !isLeafDirectory && !isPassThrough && (memberIds.length >= (validStructuralNodeIds.size * 0.50) || isStructuralWrapper); 
            
            const isMassive = !isPassThrough && memberIds.length >= 100 && internalEdges >= 1000;
            // BOUNDARY QUALITY FILTER: Must meet minimum size/complexity to even be considered for promotion
            const meetsQualityFilter = memberIds.length >= BoundaryGraphBuilder.MIN_BOUNDARY_MEMBERS && internalEdges >= BoundaryGraphBuilder.MIN_INTERNAL_EDGES;
            const promotedByHighCohesion = cohesion >= 0.45;
            const promotedByFocusedExternal = cohesion >= 0.2 && targetConcentration >= 0.5;
            const promotedByMassive = isMassive;
            const isPromoted = !isPassThrough && meetsQualityFilter && (promotedByHighCohesion || promotedByFocusedExternal || promotedByMassive);

            const wrapperReason = `isStructural=${isStructuralWrapper}(size>=50:${memberIds.length>=50}, coupling=${submoduleCouplingRatio.toFixed(3)}), size>50%:${memberIds.length >= (validStructuralNodeIds.size * 0.50)}`;
            const promoteReason = `quality=${meetsQualityFilter}, cohesion=${cohesion.toFixed(3)}, target=${targetConcentration.toFixed(3)}, massive=${isMassive}`;

            let lineageAuditResult: SplitAuditState;
            let lineagePromotedVia: PromotedViaKind[] | null | undefined = null;

            if (isPassThrough) {
                resultStatus = 'SPLIT';
                lineageAuditResult = 'SPLIT_PASSTHROUGH';
                diag.collapsedDirectories++;
            } else if (memberIds.length > BoundaryGraphBuilder.MAX_BOUNDARY_SIZE && !isLeafDirectory) {
                resultStatus = 'SPLIT';
                lineageAuditResult = 'SPLIT_OVERSIZE';
                diag.split++;
            } else if (isWrapper) {
                resultStatus = 'SPLIT';
                lineageAuditResult = 'SPLIT_WRAPPER';
                diag.split++;
            } else if (isPromoted) {
                // STRONG BOUNDARY STOP RULE: Stop splitting if it has high cohesion or massive structure
                resultStatus = 'PROMOTED';
                lineageAuditResult = 'PROMOTED';
                const matchedClauses: PromotedViaKind[] = [];
                if (promotedByHighCohesion) matchedClauses.push('HIGH_COHESION');
                if (promotedByFocusedExternal) matchedClauses.push('FOCUSED_EXTERNAL');
                if (promotedByMassive) matchedClauses.push('MASSIVE_SUBSYSTEM');
                matchedClauses.sort(compareUtf16);
                if (matchedClauses.length > 1) {
                    ambiguousPromotions.push({
                        auditEventId: candidate.auditEventId,
                        candidateId: candidate.id,
                        matchedClauses: [...matchedClauses]
                    });
                }
                // P5-03 Option B: Preserve all matched promotion clauses without priority collapse
                lineagePromotedVia = matchedClauses.length > 0 ? matchedClauses : undefined;
            } else if (memberIds.length < BoundaryGraphBuilder.MIN_BOUNDARY_MEMBERS || internalEdges < BoundaryGraphBuilder.MIN_INTERNAL_EDGES) {
                resultStatus = 'REJECT_SMALL';
                lineageAuditResult = 'REJECT_SMALL';
                diag.rejectedSmall++;
            } else if (isLeafDirectory) {
                // P1: Leaf directories (files only) cannot be SPLIT further.
                // FALLBACK PROMOTION: If it meets the basic size/edge quality filter, promote it.
                // Otherwise low-cohesion Android feature packages disappear entirely.
                if (meetsQualityFilter) {
                    resultStatus = 'PROMOTED';
                    lineageAuditResult = 'PROMOTED';
                    lineagePromotedVia = ['LEAF_FALLBACK'];
                } else {
                    resultStatus = 'REJECT_WEAK';
                    lineageAuditResult = 'REJECT_WEAK';
                    diag.rejectedWeak++;
                }
            } else {
                resultStatus = 'SPLIT';
                lineageAuditResult = 'SPLIT_UNPROMOTED_PARENT';
            }

            Logger.info(`[DEBUG_DECISION] path=${candidate.id} | size=${memberIds.length} | internalEdges=${internalEdges} | cohesion=${cohesion.toFixed(3)} | isWrapper=${isWrapper} [${wrapperReason}] | isPromoted=${isPromoted} [${promoteReason}] | resultStatus=${resultStatus}`);



            const structuralExternalTopClusters = Array.from(clusterCounts.entries())
                .sort((a, b) => b[1] - a[1])
                .slice(0, 10)
                .map(([k, v]) => `${k}=${v}`)
                .join(', ');

            

            const cohesionNew = totalStructuralEdges > 0 ? adjustedInternal / totalStructuralEdges : 0;
            
            Logger.info(`\n[COHESION_FORMULA]
path=${candidate.id}
internalEdges=${internalEdges}
crossSubfolderEdges=${crossSubfolderEdges}

structuralExternalDeps=${structuralExternalDeps}
structuralExternalUniqueTargets=${structuralExternalUniqueDeps}
  └─ fileTargets=${structuralExternalUniqueFileTargets}
  └─ symbolTargets=${structuralExternalUniqueSymbolTargets}
structuralExternalUniqueFolders=${structuralExternalUniqueFolders.size}
structuralExternalUniqueClusters=${structuralExternalUniqueClusters.size}
realFileCompressionRatio=${compressionRatio.toFixed(1)}

TopExternalClusters: ${structuralExternalTopClusters}

sdkDeps=${sdkDeps}
sdkUniqueDeps=${sdkUniqueDeps}

unknownDeps=${unknownDeps}
unknownUniqueDeps=${unknownUniqueDeps}

numerator=${adjustedInternal}
denominator=${totalStructuralEdges}
final=${cohesionNew.toFixed(3)}\n`);

            // Record audit entry for this candidate
            let auditResult: BoundaryCandidateAudit['result'];
            if (resultStatus === 'PROMOTED') {
                auditResult = 'PROMOTED';
            } else if (resultStatus === 'REJECT_SMALL') {
                auditResult = 'REJECT_SMALL';
            } else if (isWrapper) {
                auditResult = 'WRAPPER';
            } else {
                auditResult = 'REJECT_WEAK';
            }
            auditLog.push({
                id: candidate.id,
                members: memberIds.length,
                internalEdges,
                externalEdges,
                inboundEdges,
                cohesion: parseFloat(cohesion.toFixed(3)),
                targetConcentration: parseFloat(targetConcentration.toFixed(3)),
                result: auditResult,
                memberFiles: memberIds.slice(0, 20), // v0.3.34.40: Track first 20 member files for audit
                depth: candidate.id.split('/').length, // v0.3.34.40: Track depth in prefix tree
                metadata: auditMetadata
            });

            // v0.3.34.40: Dump candidate details for audit
            Logger.info(`[CANDIDATE_GEN_AUDIT] ${candidate.id}: members=${memberIds.length}, depth=${candidate.id.split('/').length}, result=${auditResult}`);
            if (memberIds.length <= 20) {
                Logger.info(`  Files: ${memberIds.join(', ')}`);
            } else {
                Logger.info(`  Files (first 20): ${memberIds.slice(0, 20).join(', ')}...`);
            }

            // Dump SUBMODULE_ANALYSIS for large candidates to help tune heuristics
            if (memberIds.length > 500) {
                const subfolderCounts = new Map<string, number>();
                for (const sub of subfolders.values()) {
                    subfolderCounts.set(sub, (subfolderCounts.get(sub) || 0) + 1);
                }
                const sortedSubfolders = Array.from(subfolderCounts.entries())
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 5)
                    .map(e => `${e[0]}(${e[1]})`);
                
                Logger.info(`[SUBMODULE_ANALYSIS] ` + JSON.stringify({
                    id: candidate.id,
                    subfolders: sortedSubfolders,
                    internalEdges,
                    crossSubfolderEdges,
                    submoduleCouplingRatio: parseFloat(submoduleCouplingRatio.toFixed(3)),
                    result: resultStatus
                }));
            }

            Logger.info(JSON.stringify({
                event: 'BOUNDARY_CANDIDATE',
                id: candidate.id,
                members: memberIds.length,
                internalEdges,
                externalEdges,
                inboundEdges,
                cohesion: parseFloat(cohesion.toFixed(3)),
                concentration: parseFloat(targetConcentration.toFixed(3)),
                result: resultStatus
            }));

            let droppedDirectWrapperFiles = 0;

            if (resultStatus === 'PROMOTED') {
                // Phase 19: Boundary Strength Logic Overhaul
                // Removed brutal sizeFactor penalty that forced all small/medium modules to 'Weak'.
                // High Fan-In (inboundEdges) acts as a direct floor for strength, as they are architectural foundations.
                let strengthVal = cohesion;
                if (memberIds.length < 5) strengthVal -= 0.15; // Penalty for tiny fragments
                
                let strengthText = 'Weak';
                
                if (isMassive || strengthVal >= 0.75 || inboundEdges >= 100) {
                    strengthText = 'Strong';
                } else if (strengthVal >= 0.45 || inboundEdges >= 30) {
                    strengthText = 'Moderate';
                }

                boundaryNodes.set(candidate.id, {
                    id: candidate.id,
                    members: memberIds,
                    internalEdges,
                    externalEdges,
                    inboundEdges,
                    size: memberIds.length,
                    cohesion,
                    strength: strengthText,
                    metadata: auditMetadata
                });
                for (const id of memberIds) nodeToBoundary.set(id, candidate.id);
                diag.promoted++;
            } else if (resultStatus === 'SPLIT') {
                // Attempt to split into sub-directories
                splitWrappers.push(candidate.id);
                const subGroups = new Map<string, Node[]>();
                const prefixParts = candidate.id.split(/[\/\\]/);
                
                for (const node of candidate.members) {
                    const path = nodeNormalizedPath.get(node.id) ?? (node.filePath || (node.data as any)?.file || node.id);
                    let nextPrefix = path;
                    const parts = path.split(/[\/\\]/);
                    
                    if (parts.length > prefixParts.length) {
                        // P5-04b: Only treat segment as direct file when it is the terminal path segment (preserves dotted dirs like conversion_1.0)
                        const isTerminalSegment = prefixParts.length === parts.length - 1;
                        if (isTerminalSegment) {
                            // P1: Direct files inside a wrapper cannot form a boundary.
                            nextPrefix = candidate.id + '/__files__';
                        } else {
                            nextPrefix = parts.slice(0, prefixParts.length + 1).join('/');
                        }
                    } else {
                        nextPrefix = candidate.id + '/__files__';
                    }
                    
                    if (!subGroups.has(nextPrefix)) subGroups.set(nextPrefix, []);
                    subGroups.get(nextPrefix)!.push(node);
                }

                if (subGroups.size > 0) {
                    if (!isPassThrough) diag.split++; // Avoid double counting if it's a pass-through
                    for (const [nextId, subMembers] of subGroups.entries()) {
                        if (nextId.endsWith('/__files__')) {
                            // P1: Orphan files inside a wrapper cannot be a subsystem
                            droppedDirectWrapperFiles += subMembers.length;
                            diag.filteredFiles += subMembers.length;
                            continue;
                        }
                        const childAuditEventId = `boundary-audit-${++auditSeq}`;
                        queue.push({
                            id: nextId,
                            members: subMembers,
                            auditEventId: childAuditEventId,
                            parentAuditEventId: candidate.auditEventId,
                            lineageRootId: candidate.lineageRootId,
                            lineageDepth: candidate.lineageDepth + 1
                        });
                        diag.candidateCount++;
                    }
                } else {
                    diag.rejectedWeak++;
                }
            }

            const lineageEntry: SplitLineageAuditEntryInput = {
                auditEventId: candidate.auditEventId,
                candidateId: candidate.id,
                parentAuditEventId: candidate.parentAuditEventId,
                lineageRootId: candidate.lineageRootId,
                depth: candidate.lineageDepth,
                auditResult: lineageAuditResult,
                droppedDirectWrapperFiles
            };
            if (lineagePromotedVia !== undefined) {
                lineageEntry.promotedVia = lineagePromotedVia;
            }
            splitLineageEntries.push(lineageEntry);
        }

        Logger.info(`[BOUNDARY_DIAG] ${JSON.stringify(diag)}`);

        // 3. Create Boundary Graph Edges
        const boundaryEdgesMap = new Map<string, BoundaryEdge>();
        
        for (const edge of edges) {
            if (!edge.from || !edge.to) continue;
            
            let sourceCluster = nodeToBoundary.get(edge.from);
            let targetCluster = nodeToBoundary.get(edge.to);
            
            // If one of the endpoints is a promoted boundary but the other isn't, 
            // we still want to track where the edge goes!
            if (!sourceCluster && nodeToLastCandidate.has(edge.from)) {
                sourceCluster = nodeToLastCandidate.get(edge.from)! + ' (Unpromoted)';
            }
            if (!targetCluster && nodeToLastCandidate.has(edge.to)) {
                targetCluster = nodeToLastCandidate.get(edge.to)! + ' (Unpromoted)';
            }
            
            // Record edge only if at least one endpoint is a PROMOTED boundary, 
            // or if we want to see everything, just record it as long as they differ.
            // Semantic Boundary Graph should focus on paths touching at least one Boundary.
            const hasPromotedBoundary = nodeToBoundary.has(edge.from) || nodeToBoundary.has(edge.to);
            
            if (hasPromotedBoundary && sourceCluster && targetCluster && sourceCluster !== targetCluster) {
                const edgeKey = `${sourceCluster}->${targetCluster}`;
                if (!boundaryEdgesMap.has(edgeKey)) {
                    boundaryEdgesMap.set(edgeKey, {
                        from: sourceCluster,
                        to: targetCluster,
                        dependencyCount: 0,
                        edgeTypeCounts: {},
                        weight: 0
                    });
                }
                const bEdge = boundaryEdgesMap.get(edgeKey)!;
                bEdge.dependencyCount++;
                const rawEdgeType = (edge as any)?.type;
                const edgeTypeKey = typeof rawEdgeType === 'string' && rawEdgeType.trim().length > 0
                    ? rawEdgeType.trim()
                    : 'UNSPECIFIED';
                if (!bEdge.edgeTypeCounts) bEdge.edgeTypeCounts = {};
                bEdge.edgeTypeCounts[edgeTypeKey] = (bEdge.edgeTypeCounts[edgeTypeKey] || 0) + 1;
                bEdge.weight += (edge.weight || 1.0);
            }
        }

        console.log(`[DT-3] BoundaryGraphBuilder: promoted=${boundaryNodes.size}`);

        const evaluator = options?.contractEvaluator ?? evaluateAxisAPipelineContracts;
        const promotedNodes = Array.from(boundaryNodes.values());
        let axisAContractObservation: AxisAPipelineContractObservation;
        try {
            axisAContractObservation = evaluator({
                nodes,
                workspaceRoot: options?.workspaceRoot,
                promotedBoundaries: promotedNodes,
                splitLineageEntries,
                ambiguousPromotions
            });
        } catch (obsErr: unknown) {
            axisAContractObservation = buildFailedAxisAObservation(obsErr);
            try {
                Logger.warn(`[AXIS_A_OBSERVATION_FAILED] ${axisAContractObservation.errorMessage}`);
            } catch {
                // Observation logging must never disrupt or fail host boundary analysis.
            }
        }

        return {
            nodes: promotedNodes,
            edges: Array.from(boundaryEdgesMap.values()),
            splitWrappers,
            auditLog,
            axisAContractObservation
        };
    }
}
