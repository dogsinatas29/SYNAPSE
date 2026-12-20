import { Edge } from '../../types/schema';
import {
    GraphCoverageLedger,
    P0BalanceCheck,
    P0EdgeType,
    classifyP0TargetKind,
    extractTopDir,
    makeBalanceCheck,
    normalizeP0EdgeType,
    verifyLedgerForSsot
} from '../GraphCoverageLedger';
import { RawNodeObservationInput } from '../analysis/AxisANodeClassificationContract';
import { UserGraphData } from '../layout/UserGraphStorage';

export const DEFAULT_COVERAGE_RESERVE_RATIO = 0.30;
export const DEFAULT_K_OUT = 1;
export const DEFAULT_K_IN = 1;
export const FIXED_K_PAIR = 1 as const;

export const DEFAULT_TYPE_ORDER: readonly P0EdgeType[] = [
    'INCLUDE',
    'CALL',
    'REFERENCE',
    'DB_QUERY',
    'OTHER'
];

export const DEFAULT_TYPE_WEIGHTS: Record<P0EdgeType, number> = {
    INCLUDE: 0.50,
    CALL: 0.35,
    REFERENCE: 0.10,
    DB_QUERY: 0.025,
    OTHER: 0.025
};

/**
 * Re-iterable provider contract for SSoT edges.
 * NOTE (R2-04): Multi-phase aggregation + fair-share selection requires multiple passes
 * or a dedicated 2-pass/indexed bucket builder in P1-2b; it is NOT a 1-pass stream.
 */
export interface SsotEdgeProvider {
    iterate(): Iterable<Edge>;
}

export interface RenderProjectionPolicy {
    maxRenderEdges?: number | null;
    coverageReserveRatio?: number;
    kOut?: number;
    kIn?: number;
    typeWeights?: Partial<Record<P0EdgeType, number>>;
}

export type DirectionGuaranteeStatus =
    | 'NO_ELIGIBLE_EDGE'
    | 'PARTIAL_CANDIDATE_SUPPLY'
    | 'GUARANTEED_SATISFIED'
    | 'BEST_EFFORT_BUDGET_EXCEEDED';

export type PhaseAStatus =
    | 'GUARANTEED'
    | 'SATISFIED_BY_OVERLAP'
    | 'BEST_EFFORT_BUDGET_EXCEEDED'
    | 'SKIPPED_BUDGET_EXHAUSTED';

export interface StarvedSubsystemEntry {
    subsystem: string;
    direction: 'OUT' | 'IN';
    severity: 'ZERO_SELECTION' | 'PARTIAL_SELECTION';
    guaranteeFailure: true;
    eligible: number;
    target: number;
    selected: number;
    deficit: number;
}

export interface SsotNodeDegree {
    inDegree: number;
    outDegree: number;
}

export interface RenderProjectionInput {
    nodes: ReadonlyArray<RawNodeObservationInput & { id?: string; cluster_id?: string; data?: any }>;
    ssotEdgeProvider: SsotEdgeProvider;
    userGraphEdges: ReadonlyArray<Edge>;
    ssotSha256: string;
    userOverlay?: UserGraphData;
    p0Ledger?: GraphCoverageLedger | null;
    policy?: RenderProjectionPolicy;
}

export interface RenderProjectionMetrics {
    schemaVersion: 3;
    policyVersion: 'p1-1-coupled-coverage-v2.2';
    budgetEnabled: boolean;
    maxRenderEdges: number | null;
    coverageReserveRatio: number;
    kOut: number;
    kIn: number;
    kPair: 1;
    budgetTriggered: boolean;
    passthrough: boolean;
    sourceIngestion:
        | {
            status: 'LINKED_VALID';
            ledgerRunId: string;
            totalFilesScanned: number;
            truncatedFilesGt1MB: number;
            lowConfidenceDroppedRefs: number;
            unrecordedParseStatuses: 'NOT_RECORDED_IN_P0_LEDGER';
            extractionCompletenessGuaranteed: false;
        }
        | { status: 'UNAVAILABLE_OR_STALE' };
    analysisGraph: {
        ssotSha256: string;
        totalSsotEdges: number;
        ssotByType: Record<string, number>;
        ssotByTargetKind: {
            REAL_FILE: number;
            URI_GHOST: number;
            URI_EXTERNAL: number;
            URI_OTHER: number;
            OTHER_OR_UNVERIFIED: number;
        };
        ssotDegreeScope: 'CURRENT_SSOT_ONLY';
        analysisCapLoss:
            | {
                status: 'LINKED_VALID';
                ledgerRunId: string;
                streamingEvictedRecords: number;
                streamingEvictedCumulativeWeight: number;
                finalCapEvictedRecords: number;
                finalCapEvictedCumulativeWeight: number;
            }
            | { status: 'UNAVAILABLE_OR_STALE' };
    };
    ssotAccounting: {
        ssotTotal: number;
        ssotRenderSelected: number;
        ssotManualSelected: number;
        ssotAutoSelected: number;
        ssotRenderBudgetExcluded: number;
        ssotUserOverlayHidden: number;
        ssotInvalidEndpoint: number;
        balanceCheck: P0BalanceCheck;
        note: 'BALANCED verifies projection accounting only, NOT source or analysis completeness';
    };
    userGraphAccounting: {
        userGraphTotal: number;
        userEdgeSelected: number;
        userEdgeExcluded: number;
        balanceCheck: P0BalanceCheck;
    };
    phaseBudgetSummary: {
        autoBudgetTotal: number | null;
        coverageReserveBudget: number | null;
        a1ConservativeDemandUpperBound: number;
        a1SufficientConditionMet: boolean;
        a1Status: PhaseAStatus;
        a2Status: PhaseAStatus;
        a1SelectedCount: number;
        a2SelectedCount: number;
        phaseBSelectedCount: number;
        totalAutoSelectedCount: number;
    };
    coverageMetrics: {
        byType: Record<string, {
            ssotEligible: number;
            phaseASelected: number;
            phaseBSelected: number;
            renderSelected: number;
            renderBudgetExcluded: number;
        }>;
        bySubsystem: Record<string, {
            ssotOutEligible: number;
            renderOutSelected: number;
            outStatus: DirectionGuaranteeStatus;
            outSurvivalRate: number | null;
            ssotInEligible: number;
            renderInSelected: number;
            inStatus: DirectionGuaranteeStatus;
            inSurvivalRate: number | null;
        }>;
        crossSubsystemPairs: {
            totalSsotCrossPairs: number;
            renderCoveredCrossPairs: number;
            crossPairSurvivalRate: number | null;
            totalSsotCrossPairTypes: number;
            renderCoveredCrossPairTypes: number;
        };
        fileLevelSurvival: {
            ssotConnectedFiles: number;
            renderConnectedFiles: number;
            fileSurvivalRate: number | null;
            guaranteed: false;
        };
        pathConnectivity: {
            measured: false;
            guaranteed: false;
            scope: 'OUT_OF_P1_1_SCOPE';
        };
        starvedSubsystems: StarvedSubsystemEntry[];
    };
}

export interface RenderProjectionResult {
    projectedSsotEdges: Edge[];
    projectedUserEdges: Edge[];
    ssotDegrees: Map<string, SsotNodeDegree>;
    metrics: RenderProjectionMetrics;
}

interface CandidateRecord {
    idx: number;
    edge: Edge;
    p0Type: P0EdgeType;
    targetRank: number;
    fromDir: string;
    toDir: string;
    pairKey: string;
    pairTypeKey: string;
    isCross: boolean;
    weight: number;
    hashA: number;
    hashB: number;
    fromId: string;
    toId: string;
    edgeId: string;
}

function fnv1aPair(input: string): [number, number] {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    for (let i = 0; i < input.length; i++) {
        const c = input.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= (c + i) & 0xff;
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return [h1 >>> 0, h2 >>> 0];
}

function compareStrings(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

function compareCandidates(a: CandidateRecord, b: CandidateRecord): number {
    if (a.targetRank !== b.targetRank) return b.targetRank - a.targetRank;
    if (a.isCross !== b.isCross) return a.isCross ? -1 : 1;
    if (a.weight !== b.weight) return b.weight - a.weight;
    if (a.hashA !== b.hashA) return a.hashA - b.hashA;
    if (a.hashB !== b.hashB) return a.hashB - b.hashB;
    const fc = compareStrings(a.fromId, b.fromId);
    if (fc !== 0) return fc;
    const tc = compareStrings(a.toId, b.toId);
    if (tc !== 0) return tc;
    const pc = compareStrings(a.p0Type, b.p0Type);
    if (pc !== 0) return pc;
    return compareStrings(a.edgeId, b.edgeId);
}

function compareDirHashes(a: string, b: string): number {
    const [ha1, ha2] = fnv1aPair(a);
    const [hb1, hb2] = fnv1aPair(b);
    if (ha1 !== hb1) return ha1 - hb1;
    if (ha2 !== hb2) return ha2 - hb2;
    return compareStrings(a, b);
}

function targetKindRank(targetKind: string): number {
    if (targetKind === 'REAL_FILE') return 3;
    if (targetKind === 'URI_EXTERNAL') return 2;
    if (targetKind === 'URI_OTHER') return 1;
    return 0;
}

function isManualEdge(edge: Edge): boolean {
    if (!edge) return false;
    const status = (edge as any).status;
    if (status === 'pending' || status === 'pending_confirm' || status === 'manual') return true;
    if ((edge as any).layer === 'user') return true;
    const data = (edge as any).data;
    if (data && (data.layer === 'user' || data.projected === false)) return true;
    if (typeof edge.id === 'string' && edge.id.startsWith('edge_node_manual_')) return true;
    return false;
}

function isPositiveWeight(w: unknown): number {
    return typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1;
}

/**
 * Water-filling budget allocator across weighted buckets bounded by per-bucket capacities.
 * Uses deterministic key-hash tie-breaking for fractional remainders.
 */
function allocateWeightedWaterFill(
    totalBudget: number,
    capacities: Map<string, number>,
    weights: Map<string, number>
): Map<string, number> {
    const alloc = new Map<string, number>();
    const active: string[] = [];
    for (const [k, cap] of capacities.entries()) {
        alloc.set(k, 0);
        if (cap > 0) active.push(k);
    }
    let remaining = Math.max(0, Math.floor(totalBudget));
    let guard = 0;

    while (remaining > 0 && active.length > 0 && guard < 1000) {
        guard++;
        let weightSum = 0;
        for (const k of active) {
            weightSum += Math.max(0, weights.get(k) || 0);
        }

        let grantedInRound = 0;
        const nextActive: string[] = [];

        if (weightSum <= 0) {
            // Equal distribution across remaining active buckets
            const base = Math.floor(remaining / active.length);
            if (base > 0) {
                for (const k of active) {
                    const remCap = (capacities.get(k) || 0) - (alloc.get(k) || 0);
                    const add = Math.min(base, remCap);
                    alloc.set(k, (alloc.get(k) || 0) + add);
                    grantedInRound += add;
                }
            }
            remaining -= grantedInRound;
            if (remaining > 0) {
                const ordered = active
                    .filter(k => (capacities.get(k) || 0) > (alloc.get(k) || 0))
                    .sort(compareDirHashes);
                for (const k of ordered) {
                    if (remaining <= 0) break;
                    alloc.set(k, (alloc.get(k) || 0) + 1);
                    remaining--;
                    grantedInRound++;
                }
            }
        } else {
            const fracOrder: Array<{ k: string; frac: number }> = [];
            for (const k of active) {
                const w = Math.max(0, weights.get(k) || 0);
                const remCap = (capacities.get(k) || 0) - (alloc.get(k) || 0);
                const rawShare = (remaining * w) / weightSum;
                const floorShare = Math.min(Math.floor(rawShare), remCap);
                if (floorShare > 0) {
                    alloc.set(k, (alloc.get(k) || 0) + floorShare);
                    grantedInRound += floorShare;
                }
                if ((capacities.get(k) || 0) > (alloc.get(k) || 0) && w > 0) {
                    fracOrder.push({ k, frac: rawShare - Math.floor(rawShare) });
                }
            }
            remaining -= grantedInRound;
            if (remaining > 0 && fracOrder.length > 0) {
                fracOrder.sort((a, b) => {
                    if (b.frac !== a.frac) return b.frac - a.frac;
                    return compareDirHashes(a.k, b.k);
                });
                for (const item of fracOrder) {
                    if (remaining <= 0) break;
                    const remCap = (capacities.get(item.k) || 0) - (alloc.get(item.k) || 0);
                    if (remCap > 0) {
                        alloc.set(item.k, (alloc.get(item.k) || 0) + 1);
                        remaining--;
                        grantedInRound++;
                    }
                }
            }
        }

        for (const k of active) {
            if ((capacities.get(k) || 0) > (alloc.get(k) || 0)) {
                nextActive.push(k);
            }
        }
        active.length = 0;
        active.push(...nextActive);

        if (grantedInRound === 0) break;
    }

    return alloc;
}

export class RenderProjectionBuilder {
    public static build(input: RenderProjectionInput): RenderProjectionResult {
        const policy = input.policy || {};
        const budgetEnabled = typeof policy.maxRenderEdges === 'number'
            && Number.isFinite(policy.maxRenderEdges)
            && policy.maxRenderEdges >= 0;
        const maxRenderEdges: number | null = budgetEnabled
            ? Math.floor(policy.maxRenderEdges!)
            : null;
        const coverageReserveRatio = policy.coverageReserveRatio !== undefined
            ? Math.min(1, Math.max(0, policy.coverageReserveRatio))
            : DEFAULT_COVERAGE_RESERVE_RATIO;
        const kOut = policy.kOut !== undefined ? Math.max(1, Math.floor(policy.kOut)) : DEFAULT_K_OUT;
        const kIn = policy.kIn !== undefined ? Math.max(1, Math.floor(policy.kIn)) : DEFAULT_K_IN;
        const typeWeights: Record<P0EdgeType, number> = {
            INCLUDE: policy.typeWeights?.INCLUDE ?? DEFAULT_TYPE_WEIGHTS.INCLUDE,
            CALL: policy.typeWeights?.CALL ?? DEFAULT_TYPE_WEIGHTS.CALL,
            REFERENCE: policy.typeWeights?.REFERENCE ?? DEFAULT_TYPE_WEIGHTS.REFERENCE,
            DB_QUERY: policy.typeWeights?.DB_QUERY ?? DEFAULT_TYPE_WEIGHTS.DB_QUERY,
            OTHER: policy.typeWeights?.OTHER ?? DEFAULT_TYPE_WEIGHTS.OTHER
        };

        // 1. Node & Overlay Indexes
        const nodeMap = new Map<string, RawNodeObservationInput>();
        for (const n of input.nodes || []) {
            if (n && typeof n.id === 'string' && n.id.length > 0) {
                nodeMap.set(n.id, n);
            }
        }
        const hiddenNodeIds = new Set<string>(input.userOverlay?.hiddenNodeIds || []);
        const hiddenEdgeIds = new Set<string>(input.userOverlay?.hiddenEdgeIds || []);

        // 2. Single SSoT Pass: mutually exclusive classification + ssotDegrees + analysis summary
        let ssotTotal = 0;
        let ssotInvalidEndpoint = 0;
        let ssotUserOverlayHidden = 0;
        const ssotByType: Record<string, number> = {};
        const ssotByTargetKind = {
            REAL_FILE: 0,
            URI_GHOST: 0,
            URI_EXTERNAL: 0,
            URI_OTHER: 0,
            OTHER_OR_UNVERIFIED: 0
        };
        const ssotDegrees = new Map<string, SsotNodeDegree>();

        const manualSelectedEdges: Edge[] = [];
        const autoCandidates: CandidateRecord[] = [];
        const ssotConnectedFileSet = new Set<string>();

        const bumpDegree = (id: string, dir: 'in' | 'out') => {
            let entry = ssotDegrees.get(id);
            if (!entry) {
                entry = { inDegree: 0, outDegree: 0 };
                ssotDegrees.set(id, entry);
            }
            if (dir === 'out') entry.outDegree++;
            else entry.inDegree++;
        };

        for (const edge of input.ssotEdgeProvider.iterate()) {
            ssotTotal++;
            const fromId = edge && typeof edge.from === 'string' ? edge.from : '';
            const toId = edge && typeof edge.to === 'string' ? edge.to : '';
            const edgeId = edge && typeof edge.id === 'string' ? edge.id : '';

            const p0Type = normalizeP0EdgeType(String((edge as any)?.type || 'OTHER').toUpperCase());
            ssotByType[p0Type] = (ssotByType[p0Type] || 0) + 1;

            const resolutionKind = (edge as any)?.data?.resolutionKind;
            const targetKind = classifyP0TargetKind(toId, resolutionKind, nodeMap);
            if (targetKind === 'REAL_FILE') ssotByTargetKind.REAL_FILE++;
            else if (targetKind === 'URI_GHOST') ssotByTargetKind.URI_GHOST++;
            else if (targetKind === 'URI_EXTERNAL') ssotByTargetKind.URI_EXTERNAL++;
            else if (targetKind === 'URI_OTHER') ssotByTargetKind.URI_OTHER++;
            else ssotByTargetKind.OTHER_OR_UNVERIFIED++;

            if (fromId) bumpDegree(fromId, 'out');
            if (toId) bumpDegree(toId, 'in');

            // Mutually exclusive Priority 1: InvalidEndpoint
            if (!edge || !fromId || !toId || !nodeMap.has(fromId) || !nodeMap.has(toId)) {
                ssotInvalidEndpoint++;
                continue;
            }

            // Mutually exclusive Priority 2: UserOverlayHidden
            if ((edgeId && hiddenEdgeIds.has(edgeId)) || hiddenNodeIds.has(fromId) || hiddenNodeIds.has(toId)) {
                ssotUserOverlayHidden++;
                continue;
            }

            // Eligible for rendering (Priority 3 vs 4)
            ssotConnectedFileSet.add(fromId);
            ssotConnectedFileSet.add(toId);

            if (isManualEdge(edge)) {
                manualSelectedEdges.push(edge);
                continue;
            }

            const fromDir = extractTopDir(fromId);
            const toDir = extractTopDir(toId);
            const isCross = fromDir !== toDir;
            const pairKey = `${fromDir}\0${toDir}`;
            const [hashA, hashB] = fnv1aPair(`${fromId}\0${toId}\0${p0Type}\0${edgeId}`);

            autoCandidates.push({
                idx: autoCandidates.length,
                edge,
                p0Type,
                targetRank: targetKindRank(targetKind),
                fromDir,
                toDir,
                pairKey,
                pairTypeKey: `${pairKey}\0${p0Type}`,
                isCross,
                weight: isPositiveWeight((edge as any).weight),
                hashA,
                hashB,
                fromId,
                toId,
                edgeId
            });
        }

        // 3. Per-type & per-subsystem eligibility tallies
        const allSubsystems = new Set<string>();
        const eligibleOutCount = new Map<string, number>();
        const eligibleInCount = new Map<string, number>();
        const eligibleByType = new Map<P0EdgeType, number>();
        for (const t of DEFAULT_TYPE_ORDER) eligibleByType.set(t, 0);

        for (const c of autoCandidates) {
            allSubsystems.add(c.fromDir);
            allSubsystems.add(c.toDir);
            eligibleOutCount.set(c.fromDir, (eligibleOutCount.get(c.fromDir) || 0) + 1);
            eligibleInCount.set(c.toDir, (eligibleInCount.get(c.toDir) || 0) + 1);
            eligibleByType.set(c.p0Type, (eligibleByType.get(c.p0Type) || 0) + 1);
        }

        // Track Phase A/B metrics & single shared selectedSet
        const autoBudgetTotal: number | null = maxRenderEdges !== null
            ? Math.max(0, maxRenderEdges - manualSelectedEdges.length)
            : null;
        const coverageReserveBudget: number | null = autoBudgetTotal !== null
            ? Math.floor(autoBudgetTotal * coverageReserveRatio)
            : null;
        const passthrough = autoBudgetTotal === null || autoCandidates.length <= autoBudgetTotal;
        const budgetTriggered = !passthrough;

        const selectedSet = new Set<number>();
        const phaseASelectedByType: Record<P0EdgeType, number> = {
            INCLUDE: 0, CALL: 0, REFERENCE: 0, DB_QUERY: 0, OTHER: 0
        };
        const phaseBSelectedByType: Record<P0EdgeType, number> = {
            INCLUDE: 0, CALL: 0, REFERENCE: 0, DB_QUERY: 0, OTHER: 0
        };

        const selectedOutCount = new Map<string, number>();
        const selectedInCount = new Map<string, number>();
        const selectedPairCount = new Map<string, number>();
        const selectedPairTypeCount = new Map<string, number>();

        let a1SelectedCount = 0;
        let a2SelectedCount = 0;
        let phaseBSelectedCount = 0;
        let autoUsed = 0;
        let covUsed = 0;

        const markSelected = (c: CandidateRecord, phase: 'A1' | 'A2' | 'B'): boolean => {
            if (selectedSet.has(c.idx)) return false;
            selectedSet.add(c.idx);
            selectedOutCount.set(c.fromDir, (selectedOutCount.get(c.fromDir) || 0) + 1);
            selectedInCount.set(c.toDir, (selectedInCount.get(c.toDir) || 0) + 1);
            if (c.isCross) {
                selectedPairCount.set(c.pairKey, (selectedPairCount.get(c.pairKey) || 0) + 1);
                selectedPairTypeCount.set(c.pairTypeKey, (selectedPairTypeCount.get(c.pairTypeKey) || 0) + 1);
            }
            if (phase === 'B') {
                phaseBSelectedByType[c.p0Type]++;
                phaseBSelectedCount++;
            } else {
                phaseASelectedByType[c.p0Type]++;
                if (phase === 'A1') a1SelectedCount++;
                else a2SelectedCount++;
                covUsed++;
            }
            autoUsed++;
            return true;
        };

        // Precompute cross-pair universe for both Phase A2 and coverageMetrics
        interface CrossPairBucket {
            pairKey: string;
            fromDir: string;
            toDir: string;
            hasRealFile: boolean;
            maxWeight: number;
            byType: Map<P0EdgeType, CandidateRecord[]>;
        }
        const crossPairs = new Map<string, CrossPairBucket>();
        let totalSsotCrossPairTypes = 0;
        for (const c of autoCandidates) {
            if (!c.isCross) continue;
            let bucket = crossPairs.get(c.pairKey);
            if (!bucket) {
                bucket = {
                    pairKey: c.pairKey,
                    fromDir: c.fromDir,
                    toDir: c.toDir,
                    hasRealFile: false,
                    maxWeight: 0,
                    byType: new Map()
                };
                crossPairs.set(c.pairKey, bucket);
            }
            if (c.targetRank === 3) bucket.hasRealFile = true;
            if (c.weight > bucket.maxWeight) bucket.maxWeight = c.weight;
            let list = bucket.byType.get(c.p0Type);
            if (!list) {
                list = [];
                bucket.byType.set(c.p0Type, list);
                totalSsotCrossPairTypes++;
            }
            list.push(c);
        }
        for (const bucket of crossPairs.values()) {
            for (const list of bucket.byType.values()) {
                list.sort(compareCandidates);
            }
        }

        // Conservative A1 demand upper bound (R2-01 correction: D_out+ / D_in+ separately)
        let a1ConservativeDemandUpperBound = 0;
        for (const d of allSubsystems) {
            const eOut = eligibleOutCount.get(d) || 0;
            const eIn = eligibleInCount.get(d) || 0;
            if (eOut > 0) a1ConservativeDemandUpperBound += Math.min(kOut, eOut);
            if (eIn > 0) a1ConservativeDemandUpperBound += Math.min(kIn, eIn);
        }
        const a1SufficientConditionMet = coverageReserveBudget === null
            ? true
            : coverageReserveBudget >= a1ConservativeDemandUpperBound;

        let a1Status: PhaseAStatus = 'GUARANTEED';
        let a2Status: PhaseAStatus = 'GUARANTEED';

        if (passthrough) {
            for (const c of autoCandidates) {
                markSelected(c, 'B');
            }
            a1Status = 'GUARANTEED';
            a2Status = 'GUARANTEED';
        } else {
            const activeAutoBudget = autoBudgetTotal!;
            const activeCovBudget = coverageReserveBudget!;
            // Build per-(dir, direction, type) sorted queues for Phase A1
            type DirTypeQueues = { rrIdx: number; cursors: number[]; queues: CandidateRecord[][] };
            const makeDirTypeMap = () => {
                const map = new Map<string, DirTypeQueues>();
                for (const d of allSubsystems) {
                    map.set(d, {
                        rrIdx: 0,
                        cursors: [0, 0, 0, 0, 0],
                        queues: [[], [], [], [], []]
                    });
                }
                return map;
            };
            const outQueues = makeDirTypeMap();
            const inQueues = makeDirTypeMap();
            const typeIdxMap = new Map<P0EdgeType, number>(DEFAULT_TYPE_ORDER.map((t, i) => [t, i]));

            for (const c of autoCandidates) {
                const tIdx = typeIdxMap.get(c.p0Type) ?? 4;
                outQueues.get(c.fromDir)!.queues[tIdx].push(c);
                inQueues.get(c.toDir)!.queues[tIdx].push(c);
            }
            for (const entry of outQueues.values()) {
                for (const q of entry.queues) q.sort(compareCandidates);
            }
            for (const entry of inQueues.values()) {
                for (const q of entry.queues) q.sort(compareCandidates);
            }

            const popNextForDir = (dt: DirTypeQueues): CandidateRecord | null => {
                for (let step = 0; step < DEFAULT_TYPE_ORDER.length; step++) {
                    const tIdx = (dt.rrIdx + step) % DEFAULT_TYPE_ORDER.length;
                    const q = dt.queues[tIdx];
                    let cursor = dt.cursors[tIdx];
                    while (cursor < q.length && selectedSet.has(q[cursor].idx)) {
                        cursor++;
                    }
                    dt.cursors[tIdx] = cursor;
                    if (cursor < q.length) {
                        const chosen = q[cursor];
                        dt.cursors[tIdx] = cursor + 1;
                        dt.rrIdx = (tIdx + 1) % DEFAULT_TYPE_ORDER.length;
                        return chosen;
                    }
                }
                return null;
            };

            const sortedDirsByTotalDemand = Array.from(allSubsystems).sort((a, b) => {
                const totA = (eligibleOutCount.get(a) || 0) + (eligibleInCount.get(a) || 0);
                const totB = (eligibleOutCount.get(b) || 0) + (eligibleInCount.get(b) || 0);
                if (totB !== totA) return totB - totA;
                return compareDirHashes(a, b);
            });

            // Phase A1: Round-by-round Out floor then In floor within coverageReserveBudget
            const maxRounds = Math.max(kOut, kIn);
            for (let r = 1; r <= maxRounds && covUsed < activeCovBudget; r++) {
                if (r <= kOut) {
                    for (const d of sortedDirsByTotalDemand) {
                        if (covUsed >= activeCovBudget) break;
                        const eOut = eligibleOutCount.get(d) || 0;
                        const sOut = selectedOutCount.get(d) || 0;
                        if (eOut >= r && sOut < r) {
                            const cand = popNextForDir(outQueues.get(d)!);
                            if (cand) markSelected(cand, 'A1');
                        }
                    }
                }
                if (r <= kIn) {
                    for (const d of sortedDirsByTotalDemand) {
                        if (covUsed >= activeCovBudget) break;
                        const eIn = eligibleInCount.get(d) || 0;
                        const sIn = selectedInCount.get(d) || 0;
                        if (eIn >= r && sIn < r) {
                            const cand = popNextForDir(inQueues.get(d)!);
                            if (cand) markSelected(cand, 'A1');
                        }
                    }
                }
            }

            // Evaluate a1Status strictly at Phase A1 completion (before Phase A2 & Phase B)
            let a1HadDeficit = false;
            for (const d of allSubsystems) {
                const eOut = eligibleOutCount.get(d) || 0;
                const eIn = eligibleInCount.get(d) || 0;
                if (eOut > 0 && (selectedOutCount.get(d) || 0) < Math.min(kOut, eOut)) {
                    a1HadDeficit = true;
                    break;
                }
                if (eIn > 0 && (selectedInCount.get(d) || 0) < Math.min(kIn, eIn)) {
                    a1HadDeficit = true;
                    break;
                }
            }
            if (a1HadDeficit) {
                a1Status = 'BEST_EFFORT_BUDGET_EXCEEDED';
            } else if (a1SufficientConditionMet) {
                a1Status = 'GUARANTEED';
            } else {
                a1Status = 'SATISFIED_BY_OVERLAP';
            }

            // Phase A2: Cross-subsystem pair representative coverage
            const covRemAfterA1 = Math.max(0, activeCovBudget - covUsed);
            const sortedCrossPairs = Array.from(crossPairs.values()).sort((a, b) => {
                if (a.hasRealFile !== b.hasRealFile) return a.hasRealFile ? -1 : 1;
                if (b.maxWeight !== a.maxWeight) return b.maxWeight - a.maxWeight;
                return compareDirHashes(a.pairKey, b.pairKey);
            });

            if (covRemAfterA1 === 0 && totalSsotCrossPairTypes > selectedPairTypeCount.size) {
                a2Status = 'SKIPPED_BUDGET_EXHAUSTED';
            } else {
                const pickBestUnselectedFromPair = (bucket: CrossPairBucket, preferredType?: P0EdgeType): CandidateRecord | null => {
                    if (preferredType) {
                        const list = bucket.byType.get(preferredType) || [];
                        for (const c of list) {
                            if (!selectedSet.has(c.idx)) return c;
                        }
                        return null;
                    }
                    let best: CandidateRecord | null = null;
                    for (const list of bucket.byType.values()) {
                        for (const c of list) {
                            if (!selectedSet.has(c.idx)) {
                                if (!best || compareCandidates(c, best) < 0) best = c;
                                break;
                            }
                        }
                    }
                    return best;
                };

                // Pass 1: uncovered cross-subsystem pairs (fixed contract: FIXED_K_PAIR = 1)
                for (const bucket of sortedCrossPairs) {
                    if (covUsed >= activeCovBudget) break;
                    if ((selectedPairCount.get(bucket.pairKey) || 0) === 0) {
                        const cand = pickBestUnselectedFromPair(bucket);
                        if (cand) markSelected(cand, 'A2');
                    }
                }

                // Pass 2: uncovered (pair, type) representatives round-robin across edge types
                if (covUsed < activeCovBudget) {
                    for (const t of DEFAULT_TYPE_ORDER) {
                        if (covUsed >= activeCovBudget) break;
                        for (const bucket of sortedCrossPairs) {
                            if (covUsed >= activeCovBudget) break;
                            if (!bucket.byType.has(t)) continue;
                            const ptKey = `${bucket.pairKey}\0${t}`;
                            if ((selectedPairTypeCount.get(ptKey) || 0) === 0) {
                                const cand = pickBestUnselectedFromPair(bucket, t);
                                if (cand) markSelected(cand, 'A2');
                            }
                        }
                    }
                }

                const targetPairDemand = crossPairs.size * FIXED_K_PAIR;
                const coveredPairs = Array.from(crossPairs.keys()).filter(pk => (selectedPairCount.get(pk) || 0) >= FIXED_K_PAIR).length;
                if (coveredPairs < crossPairs.size || selectedPairTypeCount.size < totalSsotCrossPairTypes) {
                    a2Status = 'BEST_EFFORT_BUDGET_EXCEEDED';
                } else {
                    a2Status = covRemAfterA1 >= Math.max(targetPairDemand, totalSsotCrossPairTypes)
                        ? 'GUARANTEED'
                        : 'SATISFIED_BY_OVERLAP';
                }
            }

            // Phase B: Remaining budget allocated by Type Quota minus Phase A + Max-Min Fair Share across fromDir + Round-Robin across toDir
            let bRem = Math.max(0, activeAutoBudget - autoUsed);
            if (bRem > 0) {
                const unselectedByTypeDirTo = new Map<P0EdgeType, Map<string, Map<string, CandidateRecord[]>>>();
                const remCapByType = new Map<string, number>();
                for (const t of DEFAULT_TYPE_ORDER) {
                    unselectedByTypeDirTo.set(t, new Map());
                    remCapByType.set(t, 0);
                }

                for (const c of autoCandidates) {
                    if (selectedSet.has(c.idx)) continue;
                    const byDir = unselectedByTypeDirTo.get(c.p0Type)!;
                    let byTo = byDir.get(c.fromDir);
                    if (!byTo) {
                        byTo = new Map();
                        byDir.set(c.fromDir, byTo);
                    }
                    let list = byTo.get(c.toDir);
                    if (!list) {
                        list = [];
                        byTo.set(c.toDir, list);
                    }
                    list.push(c);
                    remCapByType.set(c.p0Type, (remCapByType.get(c.p0Type) || 0) + 1);
                }

                // Deduct Phase A type counts from full autoBudgetTotal targets (R2-03)
                const phaseBTypeWeights = new Map<string, number>();
                let sumRemTargetWeights = 0;
                for (const t of DEFAULT_TYPE_ORDER) {
                    const targetTotalForType = Math.floor(activeAutoBudget * typeWeights[t]);
                    const remTarget = Math.max(0, targetTotalForType - phaseASelectedByType[t]);
                    if ((remCapByType.get(t) || 0) > 0) {
                        phaseBTypeWeights.set(t, remTarget);
                        sumRemTargetWeights += remTarget;
                    }
                }
                if (sumRemTargetWeights <= 0) {
                    for (const t of DEFAULT_TYPE_ORDER) {
                        if ((remCapByType.get(t) || 0) > 0) {
                            phaseBTypeWeights.set(t, typeWeights[t]);
                        }
                    }
                }

                const phaseBTypeAlloc = allocateWeightedWaterFill(bRem, remCapByType, phaseBTypeWeights);
                let allocatedInPhaseB = 0;
                for (const v of phaseBTypeAlloc.values()) allocatedInPhaseB += v;
                // Second fill pass using base typeWeights if remTarget saturated some types before spending bRem
                if (allocatedInPhaseB < bRem) {
                    const leftoverCap = new Map<string, number>();
                    const baseW = new Map<string, number>();
                    for (const t of DEFAULT_TYPE_ORDER) {
                        const rem = (remCapByType.get(t) || 0) - (phaseBTypeAlloc.get(t) || 0);
                        if (rem > 0) {
                            leftoverCap.set(t, rem);
                            baseW.set(t, typeWeights[t]);
                        }
                    }
                    const extraAlloc = allocateWeightedWaterFill(bRem - allocatedInPhaseB, leftoverCap, baseW);
                    for (const [t, v] of extraAlloc.entries()) {
                        phaseBTypeAlloc.set(t, (phaseBTypeAlloc.get(t) || 0) + v);
                    }
                }

                for (const t of DEFAULT_TYPE_ORDER) {
                    const typeQuota = phaseBTypeAlloc.get(t) || 0;
                    if (typeQuota <= 0) continue;

                    const byDir = unselectedByTypeDirTo.get(t)!;
                    const dirCaps = new Map<string, number>();
                    const dirEqualWeights = new Map<string, number>();
                    for (const [fromDir, byTo] of byDir.entries()) {
                        let cnt = 0;
                        for (const list of byTo.values()) {
                            list.sort(compareCandidates);
                            cnt += list.length;
                        }
                        if (cnt > 0) {
                            dirCaps.set(fromDir, cnt);
                            dirEqualWeights.set(fromDir, 0); // Equal Max-Min Fair Share across fromDir
                        }
                    }

                    const dirAlloc = allocateWeightedWaterFill(typeQuota, dirCaps, dirEqualWeights);
                    const sortedFromDirs = Array.from(dirAlloc.keys()).sort(compareDirHashes);

                    for (const fromDir of sortedFromDirs) {
                        const want = dirAlloc.get(fromDir) || 0;
                        if (want <= 0) continue;
                        const byTo = byDir.get(fromDir)!;
                        const sortedToDirs = Array.from(byTo.keys()).sort(compareDirHashes);
                        const cursors = new Array<number>(sortedToDirs.length).fill(0);
                        let pulled = 0;
                        let rr = 0;
                        let emptyPasses = 0;

                        while (pulled < want && emptyPasses < sortedToDirs.length && sortedToDirs.length > 0) {
                            const toDir = sortedToDirs[rr];
                            const list = byTo.get(toDir)!;
                            let idx = cursors[rr];
                            while (idx < list.length && selectedSet.has(list[idx].idx)) idx++;
                            cursors[rr] = idx;
                            if (idx < list.length) {
                                markSelected(list[idx], 'B');
                                cursors[rr] = idx + 1;
                                pulled++;
                                emptyPasses = 0;
                            } else {
                                emptyPasses++;
                            }
                            rr = (rr + 1) % sortedToDirs.length;
                        }
                    }
                }
            }
        }

        // 4. Materialize deterministic projectedSsotEdges
        const chosenAuto = Array.from(selectedSet).map(idx => autoCandidates[idx]);
        chosenAuto.sort(compareCandidates);
        const projectedSsotEdges: Edge[] = [
            ...manualSelectedEdges.slice().sort((a, b) => compareStrings(String(a.id || ''), String(b.id || ''))),
            ...chosenAuto.map(c => c.edge)
        ];

        // 5. Evaluate R2-01 per-subsystem directional guarantee statuses & starvedSubsystems
        const starvedSubsystems: StarvedSubsystemEntry[] = [];
        const bySubsystem: RenderProjectionMetrics['coverageMetrics']['bySubsystem'] = {};

        const evaluateDirection = (
            subsystem: string,
            direction: 'OUT' | 'IN',
            eligible: number,
            selected: number,
            k: number
        ): DirectionGuaranteeStatus => {
            if (eligible === 0) return 'NO_ELIGIBLE_EDGE';
            const target = Math.min(k, eligible);
            if (selected < target) {
                starvedSubsystems.push({
                    subsystem,
                    direction,
                    severity: selected === 0 ? 'ZERO_SELECTION' : 'PARTIAL_SELECTION',
                    guaranteeFailure: true,
                    eligible,
                    target,
                    selected,
                    deficit: target - selected
                });
                return 'BEST_EFFORT_BUDGET_EXCEEDED';
            }
            if (eligible < k) return 'PARTIAL_CANDIDATE_SUPPLY';
            return 'GUARANTEED_SATISFIED';
        };

        const sortedAllSubsystems = Array.from(allSubsystems).sort(compareStrings);
        for (const d of sortedAllSubsystems) {
            const eOut = eligibleOutCount.get(d) || 0;
            const sOut = selectedOutCount.get(d) || 0;
            const eIn = eligibleInCount.get(d) || 0;
            const sIn = selectedInCount.get(d) || 0;
            const outStatus = evaluateDirection(d, 'OUT', eOut, sOut, kOut);
            const inStatus = evaluateDirection(d, 'IN', eIn, sIn, kIn);
            bySubsystem[d] = {
                ssotOutEligible: eOut,
                renderOutSelected: sOut,
                outStatus,
                outSurvivalRate: eOut > 0 ? +(sOut / eOut).toFixed(4) : null,
                ssotInEligible: eIn,
                renderInSelected: sIn,
                inStatus,
                inSurvivalRate: eIn > 0 ? +(sIn / eIn).toFixed(4) : null
            };
        }

        // Type-level coverage summary
        const byTypeMetrics: RenderProjectionMetrics['coverageMetrics']['byType'] = {};
        for (const t of DEFAULT_TYPE_ORDER) {
            const elig = eligibleByType.get(t) || 0;
            const pA = phaseASelectedByType[t] || 0;
            const pB = phaseBSelectedByType[t] || 0;
            const sel = pA + pB;
            if (elig > 0 || sel > 0) {
                byTypeMetrics[t] = {
                    ssotEligible: elig,
                    phaseASelected: pA,
                    phaseBSelected: pB,
                    renderSelected: sel,
                    renderBudgetExcluded: elig - sel
                };
            }
        }

        // Cross-subsystem & File-level stats (R2-02 separated)
        const renderCoveredCrossPairs = Array.from(crossPairs.keys()).filter(k => (selectedPairCount.get(k) || 0) >= 1).length;
        const renderCoveredFiles = new Set<string>();
        for (const e of projectedSsotEdges) {
            if (e && typeof e.from === 'string') renderCoveredFiles.add(e.from);
            if (e && typeof e.to === 'string') renderCoveredFiles.add(e.to);
        }

        // 6. User Graph Edges independent pass (R2-03/Accounting separation)
        let userGraphTotal = 0;
        let userEdgeSelected = 0;
        let userEdgeExcluded = 0;
        const projectedUserEdges: Edge[] = [];
        for (const ue of input.userGraphEdges || []) {
            userGraphTotal++;
            const uFrom = ue && typeof ue.from === 'string' ? ue.from : '';
            const uTo = ue && typeof ue.to === 'string' ? ue.to : '';
            const uId = ue && typeof ue.id === 'string' ? ue.id : '';
            if (!ue || !uFrom || !uTo || !nodeMap.has(uFrom) || !nodeMap.has(uTo) ||
                (uId && hiddenEdgeIds.has(uId)) || hiddenNodeIds.has(uFrom) || hiddenNodeIds.has(uTo)) {
                userEdgeExcluded++;
                continue;
            }
            projectedUserEdges.push(ue);
            userEdgeSelected++;
        }

        // 7. SSoT Accounting & User Graph Accounting (strictly independent)
        const ssotManualSelected = manualSelectedEdges.length;
        const ssotAutoSelected = chosenAuto.length;
        const ssotRenderSelected = ssotManualSelected + ssotAutoSelected;
        const ssotRenderBudgetExcluded = autoCandidates.length - ssotAutoSelected;

        const ssotBalance = makeBalanceCheck(
            ssotTotal,
            ssotRenderSelected + ssotRenderBudgetExcluded + ssotUserOverlayHidden + ssotInvalidEndpoint
        );
        const userBalance = makeBalanceCheck(
            userGraphTotal,
            userEdgeSelected + userEdgeExcluded
        );

        // 8. P0 Ledger verification link (R2-06 exact fields)
        const ledgerValid = input.p0Ledger
            ? verifyLedgerForSsot(input.p0Ledger, input.ssotSha256) === 'VALID_FOR_SSOT'
            : false;

        const sourceIngestion: RenderProjectionMetrics['sourceIngestion'] = ledgerValid && input.p0Ledger
            ? {
                status: 'LINKED_VALID',
                ledgerRunId: input.p0Ledger.runId,
                totalFilesScanned: input.p0Ledger.stage0_preScanner.totalFilesScanned,
                truncatedFilesGt1MB: input.p0Ledger.stage0_preScanner.truncatedFilesGt1MB,
                lowConfidenceDroppedRefs: input.p0Ledger.stage0_preScanner.lowConfidenceDroppedRefs,
                unrecordedParseStatuses: 'NOT_RECORDED_IN_P0_LEDGER',
                extractionCompletenessGuaranteed: false
            }
            : { status: 'UNAVAILABLE_OR_STALE' };

        const analysisCapLoss: RenderProjectionMetrics['analysisGraph']['analysisCapLoss'] = ledgerValid && input.p0Ledger
            ? {
                status: 'LINKED_VALID',
                ledgerRunId: input.p0Ledger.runId,
                streamingEvictedRecords: input.p0Ledger.stage3_to_6_edgeBuilder.streamingEvictedEdgeRecords,
                streamingEvictedCumulativeWeight: input.p0Ledger.stage3_to_6_edgeBuilder.streamingEvictedCumulativeWeight,
                finalCapEvictedRecords: input.p0Ledger.stage3_to_6_edgeBuilder.finalCapEvictedEdgeRecords,
                finalCapEvictedCumulativeWeight: input.p0Ledger.stage3_to_6_edgeBuilder.finalCapEvictedCumulativeWeight
            }
            : { status: 'UNAVAILABLE_OR_STALE' };

        const metrics: RenderProjectionMetrics = {
            schemaVersion: 3,
            policyVersion: 'p1-1-coupled-coverage-v2.2',
            budgetEnabled,
            maxRenderEdges,
            coverageReserveRatio,
            kOut,
            kIn,
            kPair: FIXED_K_PAIR,
            budgetTriggered,
            passthrough,
            sourceIngestion,
            analysisGraph: {
                ssotSha256: input.ssotSha256,
                totalSsotEdges: ssotTotal,
                ssotByType,
                ssotByTargetKind,
                ssotDegreeScope: 'CURRENT_SSOT_ONLY',
                analysisCapLoss
            },
            ssotAccounting: {
                ssotTotal,
                ssotRenderSelected,
                ssotManualSelected,
                ssotAutoSelected,
                ssotRenderBudgetExcluded,
                ssotUserOverlayHidden,
                ssotInvalidEndpoint,
                balanceCheck: ssotBalance,
                note: 'BALANCED verifies projection accounting only, NOT source or analysis completeness'
            },
            userGraphAccounting: {
                userGraphTotal,
                userEdgeSelected,
                userEdgeExcluded,
                balanceCheck: userBalance
            },
            phaseBudgetSummary: {
                autoBudgetTotal,
                coverageReserveBudget,
                a1ConservativeDemandUpperBound,
                a1SufficientConditionMet,
                a1Status,
                a2Status,
                a1SelectedCount,
                a2SelectedCount,
                phaseBSelectedCount,
                totalAutoSelectedCount: ssotAutoSelected
            },
            coverageMetrics: {
                byType: byTypeMetrics,
                bySubsystem,
                crossSubsystemPairs: {
                    totalSsotCrossPairs: crossPairs.size,
                    renderCoveredCrossPairs,
                    crossPairSurvivalRate: crossPairs.size > 0
                        ? +(renderCoveredCrossPairs / crossPairs.size).toFixed(4)
                        : null,
                    totalSsotCrossPairTypes: totalSsotCrossPairTypes,
                    renderCoveredCrossPairTypes: selectedPairTypeCount.size
                },
                fileLevelSurvival: {
                    ssotConnectedFiles: ssotConnectedFileSet.size,
                    renderConnectedFiles: renderCoveredFiles.size,
                    fileSurvivalRate: ssotConnectedFileSet.size > 0
                        ? +(renderCoveredFiles.size / ssotConnectedFileSet.size).toFixed(4)
                        : null,
                    guaranteed: false
                },
                pathConnectivity: {
                    measured: false,
                    guaranteed: false,
                    scope: 'OUT_OF_P1_1_SCOPE'
                },
                starvedSubsystems
            }
        };

        return {
            projectedSsotEdges,
            projectedUserEdges,
            ssotDegrees,
            metrics
        };
    }
}
