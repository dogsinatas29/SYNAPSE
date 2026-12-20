import * as fs from 'fs';
import * as path from 'path';
import { classifyRawNode, RawNodeObservationInput } from './analysis/AxisANodeClassificationContract';

export type P0EdgeType = 'INCLUDE' | 'CALL' | 'REFERENCE' | 'DB_QUERY' | 'OTHER';

export type P0TargetKind =
    | 'URI_GHOST'
    | 'URI_EXTERNAL'
    | 'URI_OTHER'
    | 'CONFLICT_UNRESOLVED_EXTERNAL_URI'
    | 'UNRESOLVED_NON_URI'
    | 'STDLIB_NON_URI'
    | 'REAL_FILE'
    | 'NON_FILE_OR_UNVERIFIED';

export type P0BalanceStatus = 'BALANCED' | 'UNBALANCED' | 'NOT_COMPARABLE';
export type P0WeightBucket = 'w=1' | 'w=2' | 'w=3..5' | 'w>=6';

export interface P0LossCountPair {
    edgeRecordCount: number;
    cumulativeWeight: number;
}

export interface P0BalanceCheck {
    status: P0BalanceStatus;
    delta: number;
}

export interface P0Stage0Metrics {
    totalFilesScanned: number;
    truncatedFilesGt1MB: number;
    lowConfidenceDroppedRefs: number;
}

export interface P0GateAccounting {
    gateName: string;
    inputCount: number;
    droppedCount: number;
    droppedByReason: Record<string, number>;
    transformedCount: number;
    createdExtraCount: number;
    outputCount: number;
    balanceStatus: P0BalanceStatus;
    delta: number;
    details?: Record<string, number>;
}

export interface P0EvictionSummary {
    byTypeAndTarget: Record<string, Record<string, P0LossCountPair>>;
    byTopDir: Record<string, P0LossCountPair>;
    byWeightBucket: Record<P0WeightBucket, P0LossCountPair>;
}

export interface P0StreamingPruneEvent {
    pruneIndex: number;
    beforeSize: number;
    afterSize: number;
    evictedEdgeRecords: number;
    evictedCumulativeWeight: number;
    summary: P0EvictionSummary;
}

export interface P0EdgeBuilderAccounting {
    rawCandidates: number;
    preMapRejectedCount: number;
    preMapRejectedByReason: Record<string, number>;
    mapProcessedCount: number;
    dedupMergedEvents: number;
    mapInsertEvents: number;
    maxMapSizeObserved: number;
    postLoopMapSize: number;
    streamingPruneCount: number;
    streamingEvictedEdgeRecords: number;
    streamingEvictedCumulativeWeight: number;
    streamingPruneEvents: P0StreamingPruneEvent[];
    streamingEvictedSummary: P0EvictionSummary;
    finalCapTriggered: boolean;
    finalCapEvictedEdgeRecords: number;
    finalCapEvictedCumulativeWeight: number;
    finalCapEvictedSummary: P0EvictionSummary;
    edgeBuilderOutputLen: number;
    trueUniqueKeys: 'NOT_MEASURED_IN_P0';
    inputByTypeAndTarget: Record<string, Record<string, number>>;
    outputByTypeAndTarget: Record<string, Record<string, P0LossCountPair>>;
    accountingChecks: {
        inputConsumption: P0BalanceCheck;
        mapProcessed: P0BalanceCheck;
        postLoopMap: P0BalanceCheck;
        finalOutput: P0BalanceCheck;
    };
}

export interface P0PipelineCoverageAccounting {
    stage0_preScanner: P0Stage0Metrics;
    stage1_scannerRawCount: number;
    stage1_scannerByRawType: Record<string, number>;
    gate1a_ghostPolicy: P0GateAccounting;
    gate1b_referenceResolver: P0GateAccounting;
    stage2_ghostExpander: P0GateAccounting;
    stage2_outputByTypeAndTarget: Record<string, Record<string, number>>;
    gate2_5_validReferences: P0GateAccounting;
    stage3_to_6_edgeBuilder: P0EdgeBuilderAccounting;
}

export interface P0Stage8SerializationAccounting {
    edgeBuilderOutputLen: number;
    frozenGraphEdgesLen: number;
    manualEdgesAppendedLen: number;
    preSerializeEdgesLen: number;
    validSerializedEdgeCount: number;
    nullFallbackCount: number;
    serializationStatus: 'OK' | 'SERIALIZATION_DEGRADED';
    preSerializeCheck: P0BalanceCheck;
    serializationCheck: P0BalanceCheck;
}

export interface P0SsotBinding {
    runId: string;
    ssotFilePath: string;
    ssotFileBytes: number;
    ssotSavedAtIso: string;
    ssotEdgeCount: number;
    ssotSha256: string;
}

export interface GraphCoverageLedger {
    schemaVersion: 1;
    runId: string;
    bootstrapPath: 'bootstrap' | 'liteBootstrap';
    projectRoot: string;
    stage0_preScanner: P0Stage0Metrics;
    stage1_scannerRawCount: number;
    stage1_scannerByRawType: Record<string, number>;
    gate1a_ghostPolicy: P0GateAccounting;
    gate1b_referenceResolver: P0GateAccounting;
    stage2_ghostExpander: P0GateAccounting;
    stage2_outputByTypeAndTarget: Record<string, Record<string, number>>;
    gate2_5_validReferences: P0GateAccounting;
    stage3_to_6_edgeBuilder: P0EdgeBuilderAccounting;
    stage8_ssotSerialization: P0Stage8SerializationAccounting;
    ssotBinding: P0SsotBinding;
    bindingInvariantCheck: P0BalanceCheck;
}

/** Computes a signed delta and BALANCED/UNBALANCED status without altering numbers. */
export function makeBalanceCheck(actual: number, expected: number): P0BalanceCheck {
    const delta = actual - expected;
    return {
        status: delta === 0 ? 'BALANCED' : 'UNBALANCED',
        delta
    };
}

/** Normalizes EdgeBuilder mapped edge type into fixed P0 buckets. */
export function normalizeP0EdgeType(mappedType: string): P0EdgeType {
    if (mappedType === 'INCLUDE') return 'INCLUDE';
    if (mappedType === 'CALL') return 'CALL';
    if (mappedType === 'REFERENCE') return 'REFERENCE';
    if (mappedType === 'DB_QUERY') return 'DB_QUERY';
    return 'OTHER';
}

/**
 * Classifies an expanded reference / edge target into an exclusive P0TargetKind.
 * Evaluates resolutionKind === 'unresolved' BEFORE URI scheme inspection so that
 * unresolved records can never enter URI_EXTERNAL, and reuses AxisA classifyRawNode
 * for REAL_FILE confirmation.
 */
export function classifyP0TargetKind(
    targetId: string,
    resolutionKind: string | undefined,
    realNodeMap?: ReadonlyMap<string, RawNodeObservationInput>
): P0TargetKind {
    const id = typeof targetId === 'string' ? targetId : '';

    // Priority 1: Enforce resolutionKind === 'unresolved' exclusivity before URI schemes
    if (resolutionKind === 'unresolved') {
        if (id.startsWith('ghost://')) return 'URI_GHOST';
        if (id.startsWith('external://')) return 'CONFLICT_UNRESOLVED_EXTERNAL_URI';
        return 'UNRESOLVED_NON_URI';
    }

    // Priority 2: URI prefixes for non-unresolved records
    if (id.startsWith('ghost://')) return 'URI_GHOST';
    if (id.startsWith('external://')) return 'URI_EXTERNAL';
    if (id.startsWith('builtin://') || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(id)) {
        return 'URI_OTHER';
    }

    // Priority 3: URI-less targets
    if (resolutionKind === 'stdlib') {
        return 'STDLIB_NON_URI';
    }

    const targetNode = realNodeMap?.get(id);
    if (targetNode) {
        const cls = classifyRawNode(targetNode);
        if (cls.observedCandidateKind === 'REAL_FILE') {
            return 'REAL_FILE';
        }
    }
    return 'NON_FILE_OR_UNVERIFIED';
}

/** Extracts top-level directory bucket from an edge source ID. */
export function extractTopDir(fromId: string): string {
    if (!fromId) return '__empty__';
    if (fromId.includes('://')) return '__virtual__';
    const norm = fromId.replace(/\\/g, '/');
    const idx = norm.indexOf('/');
    return idx === -1 ? '__root__' : norm.slice(0, idx);
}

/** Maps an edge weight into a discrete weight bucket. */
export function getWeightBucket(weight: number): P0WeightBucket {
    if (weight <= 1) return 'w=1';
    if (weight === 2) return 'w=2';
    if (weight <= 5) return 'w=3..5';
    return 'w>=6';
}

/** Creates an empty eviction summary structure with fixed weight buckets. */
export function createEmptyEvictionSummary(): P0EvictionSummary {
    return {
        byTypeAndTarget: {},
        byTopDir: {},
        byWeightBucket: {
            'w=1': { edgeRecordCount: 0, cumulativeWeight: 0 },
            'w=2': { edgeRecordCount: 0, cumulativeWeight: 0 },
            'w=3..5': { edgeRecordCount: 0, cumulativeWeight: 0 },
            'w>=6': { edgeRecordCount: 0, cumulativeWeight: 0 }
        }
    };
}

/** Records one evicted edge record and its cumulative weight into an eviction summary. */
export function recordEvictedEdge(
    summary: P0EvictionSummary,
    edgeType: P0EdgeType,
    targetKind: P0TargetKind,
    fromId: string,
    weight: number
): void {
    const w = typeof weight === 'number' && weight > 0 ? weight : 1;

    if (!summary.byTypeAndTarget[edgeType]) {
        summary.byTypeAndTarget[edgeType] = {};
    }
    if (!summary.byTypeAndTarget[edgeType][targetKind]) {
        summary.byTypeAndTarget[edgeType][targetKind] = { edgeRecordCount: 0, cumulativeWeight: 0 };
    }
    summary.byTypeAndTarget[edgeType][targetKind].edgeRecordCount++;
    summary.byTypeAndTarget[edgeType][targetKind].cumulativeWeight += w;

    const topDir = extractTopDir(fromId);
    if (!summary.byTopDir[topDir]) {
        summary.byTopDir[topDir] = { edgeRecordCount: 0, cumulativeWeight: 0 };
    }
    summary.byTopDir[topDir].edgeRecordCount++;
    summary.byTopDir[topDir].cumulativeWeight += w;

    const bucket = getWeightBucket(w);
    summary.byWeightBucket[bucket].edgeRecordCount++;
    summary.byWeightBucket[bucket].cumulativeWeight += w;
}

/** Merges a source eviction summary into a target cumulative eviction summary. */
export function mergeEvictionSummary(target: P0EvictionSummary, source: P0EvictionSummary): void {
    for (const [edgeType, targetMap] of Object.entries(source.byTypeAndTarget)) {
        if (!target.byTypeAndTarget[edgeType]) target.byTypeAndTarget[edgeType] = {};
        for (const [targetKind, pair] of Object.entries(targetMap)) {
            if (!target.byTypeAndTarget[edgeType][targetKind]) {
                target.byTypeAndTarget[edgeType][targetKind] = { edgeRecordCount: 0, cumulativeWeight: 0 };
            }
            target.byTypeAndTarget[edgeType][targetKind].edgeRecordCount += pair.edgeRecordCount;
            target.byTypeAndTarget[edgeType][targetKind].cumulativeWeight += pair.cumulativeWeight;
        }
    }

    for (const [topDir, pair] of Object.entries(source.byTopDir)) {
        if (!target.byTopDir[topDir]) {
            target.byTopDir[topDir] = { edgeRecordCount: 0, cumulativeWeight: 0 };
        }
        target.byTopDir[topDir].edgeRecordCount += pair.edgeRecordCount;
        target.byTopDir[topDir].cumulativeWeight += pair.cumulativeWeight;
    }

    for (const bucket of ['w=1', 'w=2', 'w=3..5', 'w>=6'] as P0WeightBucket[]) {
        target.byWeightBucket[bucket].edgeRecordCount += source.byWeightBucket[bucket].edgeRecordCount;
        target.byWeightBucket[bucket].cumulativeWeight += source.byWeightBucket[bucket].cumulativeWeight;
    }
}

/** Increments a nested [edgeType][targetKind] numeric matrix. */
export function incrementTypeTargetCount(
    matrix: Record<string, Record<string, number>>,
    edgeType: P0EdgeType,
    targetKind: P0TargetKind
): void {
    if (!matrix[edgeType]) matrix[edgeType] = {};
    matrix[edgeType][targetKind] = (matrix[edgeType][targetKind] || 0) + 1;
}

/** Increments a nested [edgeType][targetKind] count+weight pair matrix. */
export function incrementTypeTargetPair(
    matrix: Record<string, Record<string, P0LossCountPair>>,
    edgeType: P0EdgeType,
    targetKind: P0TargetKind,
    weight: number
): void {
    const w = typeof weight === 'number' && weight > 0 ? weight : 1;
    if (!matrix[edgeType]) matrix[edgeType] = {};
    if (!matrix[edgeType][targetKind]) {
        matrix[edgeType][targetKind] = { edgeRecordCount: 0, cumulativeWeight: 0 };
    }
    matrix[edgeType][targetKind].edgeRecordCount++;
    matrix[edgeType][targetKind].cumulativeWeight += w;
}

/**
 * Atomically persists a run-specific graph coverage ledger sidecar without ever
 * mutating project_state.json or throwing (Non-Fatal policy).
 */
export function writeGraphCoverageLedgerAtomic(
    stateDir: string,
    ledger: GraphCoverageLedger
): { ok: true; ledgerPath: string } | { ok: false; error: string } {
    const safeRunId = String(ledger.runId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '');
    const ledgerPath = path.join(stateDir, `graph_coverage_ledger.${safeRunId}.json`);
    const tempPath = `${ledgerPath}.tmp.${Date.now()}.${process.pid}`;
    let fd: number | null = null;

    try {
        if (!fs.existsSync(stateDir)) {
            fs.mkdirSync(stateDir, { recursive: true });
        }
        const buf = Buffer.from(JSON.stringify(ledger, null, 2), 'utf8');
        fd = fs.openSync(tempPath, 'wx');
        let offset = 0;
        while (offset < buf.length) {
            const written = fs.writeSync(fd, buf, offset, buf.length - offset);
            if (written <= 0) {
                throw new Error('Zero bytes written while persisting coverage ledger');
            }
            offset += written;
        }
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = null;
        fs.renameSync(tempPath, ledgerPath);
        return { ok: true, ledgerPath };
    } catch (err: any) {
        if (fd !== null) {
            try { fs.closeSync(fd); } catch { /* ignore */ }
        }
        if (fs.existsSync(tempPath)) {
            try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
        }
        return { ok: false, error: err?.message || String(err) };
    }
}

/**
 * Verifies whether a loaded sidecar ledger strictly corresponds to the target
 * project_state.json bytes (mandatory SHA-256 + edgeCount contract).
 */
export function verifyLedgerForSsot(
    ledger: GraphCoverageLedger | null | undefined,
    actualSsotSha256: string
): 'VALID_FOR_SSOT' | 'LEDGER_MISSING_OR_STALE' {
    if (!ledger || !ledger.ssotBinding || !ledger.stage8_ssotSerialization) {
        return 'LEDGER_MISSING_OR_STALE';
    }
    const sha = ledger.ssotBinding.ssotSha256;
    if (typeof sha !== 'string' || !/^[a-f0-9]{64}$/i.test(sha)) {
        return 'LEDGER_MISSING_OR_STALE';
    }
    if (sha.toLowerCase() !== String(actualSsotSha256 || '').toLowerCase()) {
        return 'LEDGER_MISSING_OR_STALE';
    }
    if (ledger.ssotBinding.ssotEdgeCount !== ledger.stage8_ssotSerialization.validSerializedEdgeCount) {
        return 'LEDGER_MISSING_OR_STALE';
    }
    return 'VALID_FOR_SSOT';
}
