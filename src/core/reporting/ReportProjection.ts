/**
 * @fileoverview ReportProjection - Conservative in-memory report graph projection
 * @module core/reporting/ReportProjection
 *
 * Implements Rev.4 Wave B contracts:
 * - In-memory projection index without mutating SSoT (project_state.json)
 * - Non-C/C++ CALL Pass-through (preservedNonCppCallCount)
 * - Separated rawCallRowCount vs unique edge key population metrics
 * - Streaming Prune observability (streamingPruneOccurred, weightComparisonEligible, weightMismatchCallKeyCount)
 * - Cycle-safe deep defensive copy + recursive freeze (with Map/Set mutator guards)
 * - Project-root keyed in-memory session store
 */

import * as path from 'path';
import {
    buildStaticCompositeIndex,
    classifySingleCallRowP3,
    resolveLinuxDomainPolicyEnabled,
    R3ClassifierContext,
    R3ClassifierOptions
} from './R3CallClassifier';

export const PROJECTION_POLICY_ID_BASE = 'R3_REPORT_PROJECTION_CONSERVATIVE';
export const PROJECTION_POLICY_ID_P3_LINUX = 'R3_REPORT_PROJECTION_CONSERVATIVE_P3_LINUX';

export function isReportProjectionEnabled(explicitOpt?: boolean): boolean {
    if (typeof explicitOpt === 'boolean') {
        return explicitOpt;
    }
    return process.env.SYNAPSE_REPORT_PROJECTION === '1';
}

export function getProjectionPolicyId(options?: R3ClassifierOptions): string {
    return resolveLinuxDomainPolicyEnabled(options)
        ? PROJECTION_POLICY_ID_P3_LINUX
        : PROJECTION_POLICY_ID_BASE;
}

export function extractProjectionPolicyId(policies?: readonly string[] | null): string | null {
    if (!Array.isArray(policies)) return null;
    for (const p of policies) {
        if (p === PROJECTION_POLICY_ID_BASE || p === PROJECTION_POLICY_ID_P3_LINUX) {
            return p;
        }
    }
    return null;
}

export function arePolicyArraysIdentical(
    a?: readonly string[] | null,
    b?: readonly string[] | null
): boolean {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

function buildEdgeKey(edge: any): string {
    const from = edge?.from ?? edge?.source ?? '';
    const to = edge?.to ?? edge?.target ?? '';
    const type = edge?.type ?? '';
    return `${from}::${to}::${type}`;
}

export interface LedgerEdgeAccumulator {
    from: string;
    to: string;
    type: string;
    rows: number;
    cppRows: number;
    nonCppRows: number;
    nValid: number;
    nStatic: number;
    nNonStatic: number;
    nUnverified: number;
    nInvalid: number;
}

export interface RawRowCounters {
    rawCallRowCount: number;
    rawIncludeRowCount: number;
    rawOtherRowCount: number;
}

export function createEmptyRawRowCounters(): RawRowCounters {
    return { rawCallRowCount: 0, rawIncludeRowCount: 0, rawOtherRowCount: 0 };
}

export type CallEdgeVerdict =
    | 'VALID_EDGE'
    | 'NON_CPP_PASS_THROUGH'
    | 'INVALID_EDGE'
    | 'UNVERIFIED_MIXED_EDGE'
    | 'UNVERIFIED_ALL_EDGE'
    | 'MAPPING_ERROR';

export type CallPopulationStatus =
    | 'NOT_APPLICABLE'
    | 'COMPLETE'
    | 'PARTIAL_LOSS'
    | 'TOTAL_CALL_LOSS'
    | 'INCLUSION_VIOLATION';

export type Gate3WeightStatus = 'PASS' | 'FAIL' | 'INDETERMINATE';

export type ProjectionFailureCode =
    | 'CAP_CALL_STARVATION'
    | 'PARTIAL_CALL_LOSS'
    | 'POPULATION_INCLUSION_VIOLATION'
    | 'DUPLICATE_SSOT_CALL_KEY'
    | 'WEIGHT_MISMATCH'
    | 'WEIGHT_MISMATCH_UPWARD'
    | 'PRUNE_WEIGHT_INDETERMINATE'
    | 'PRUNE_COUNT_UNAVAILABLE'
    | 'PRUNE_COUNT_INVALID'
    | 'CONCURRENT_OVERLAP'
    | 'INVALID_PROJECTION_INDEX_STRUCTURE'
    | 'EDGE_BUILDER_FAILED'
    | 'INDEX_NOT_BUILT';

export interface SessionProjectionFailure {
    reasonCode: ProjectionFailureCode;
    detail: string;
    pipelineRunId: string;
    recordedAt: number;
}

export interface ReportProjectionPreFilterAudit {
    ssotTotalEdges: number;
    ssotCallEdges: number;
    ssotIncludeEdges: number;
    ssotOtherEdges: number;
    rawCallRowCount: number;
    rawIncludeRowCount: number;
    rawOtherRowCount: number;
    expectedUniqueCallEdgeCount: number;
    indexedUniqueCallEdgeCount: number;
    matchedUniqueCallEdgeCount: number;
    ledgerOnlyCallKeyCount: number;
    callSurvivalRatio: number | null;
    callPopulationStatus: CallPopulationStatus;
    confirmedCapEvictedCallKeyCount: number | null;
    validCallEdgeCount: number;
    nonCppPassThroughCallEdgeCount: number;
    isolatedCallEdgeCount: number;
    isolatedMixedEdgeCount: number;
    isolatedAllUnverifiedEdgeCount: number;
    isolatedInvalidEdgeCount: number;
    mappingErrorCount: number;
    missingInLedgerCallCount: number;
    weightMismatchCallKeyCount: number;
    upwardWeightMismatchCallKeyCount: number;
    duplicateSsotCallKeyCount: number;
    gate3WeightStatus: Gate3WeightStatus;
    gate3ReasonCode: ProjectionFailureCode | null;
    includeLedgerAuditMode: 'NOT_TRACKED_IN_CALL_ONLY_MODE';
    missingInLedgerIncludeCount: number | null;
    weightMismatchIncludeCount: number | null;
    streamingPruneCount: number | null;
    streamingPruneCountValid: boolean;
    streamingPruneOccurred: boolean;
    weightComparisonEligible: boolean;
    mappingErrorSamples: Array<{ edgeKey: string; reason: string; [key: string]: any }>;
}

export interface ReportProjectionIndex {
    policyId: string;
    preserveAllInclude: true;
    validCallEdgeKeys: Set<string>;
    nonCppPassThroughKeys: Set<string>;
    ssotExpectedCallWeights: Map<string, number>;
    callEdgeVerdictByKey: Map<string, CallEdgeVerdict>;
    mappingErrorEdgeKeys: Set<string>;
    preFilterAudit: ReportProjectionPreFilterAudit;
}

export interface ProjectionStats {
    policyId: string;
    inputEdgeCount: number;
    projectedEdgeCount: number;
    preservedCallCount: number;
    preservedNonCppCallCount: number;
    preservedIncludeCount: number;
    isolatedCallCount: number;
    isolatedMixedCount: number;
    isolatedAllUnverifiedCount: number;
    isolatedInvalidCount: number;
    isolatedMappingErrorCount: number;
    otherTypePreservedCount: number;
    errorRecords: Array<{ edgeKey: string; reason: string }>;
}

export interface PopulationValidationResult {
    ok: boolean;
    gate2Ok: boolean;
    gate3Ok: boolean;
    callPopulationStatus: CallPopulationStatus;
    gate3WeightStatus: Gate3WeightStatus;
    reason: ProjectionFailureCode | string | null;
    expectedUniqueCallEdgeCount: number;
    matchedUniqueCallEdgeCount: number;
    missingInLedgerCallCount: number;
    weightMismatchCallKeyCount: number;
    duplicateSsotCallKeyCount: number;
}

export interface SessionProjectionEntry {
    pipelineRunId: string;
    projectRoot: string;
    projectionIndex: ReportProjectionIndex;
    createdAt: number;
}

function deepCloneValue(val: unknown, cloneSeen: WeakMap<object, any>): any {
    if (val === null || typeof val !== 'object') {
        return val;
    }
    if (cloneSeen.has(val as object)) {
        return cloneSeen.get(val as object);
    }
    if (Array.isArray(val)) {
        const arr: any[] = new Array(val.length);
        cloneSeen.set(val, arr);
        for (let i = 0; i < val.length; i++) {
            arr[i] = deepCloneValue(val[i], cloneSeen);
        }
        return arr;
    }
    if (val instanceof Date) {
        return new Date(val.getTime());
    }
    if (val instanceof Map) {
        const clonedMap = new Map();
        cloneSeen.set(val, clonedMap);
        for (const [k, v] of val.entries()) {
            clonedMap.set(deepCloneValue(k, cloneSeen), deepCloneValue(v, cloneSeen));
        }
        return clonedMap;
    }
    if (val instanceof Set) {
        const clonedSet = new Set();
        cloneSeen.set(val, clonedSet);
        for (const v of val.values()) {
            clonedSet.add(deepCloneValue(v, cloneSeen));
        }
        return clonedSet;
    }
    const obj: Record<string, any> = {};
    cloneSeen.set(val as object, obj);
    for (const key of Object.keys(val as Record<string, unknown>)) {
        obj[key] = deepCloneValue((val as Record<string, unknown>)[key], cloneSeen);
    }
    return obj;
}

function freezeRecursive(val: unknown, freezeSeen: WeakSet<object>): void {
    if (val === null || typeof val !== 'object') {
        return;
    }
    const obj = val as object;
    if (freezeSeen.has(obj)) {
        return;
    }
    freezeSeen.add(obj);

    if (val instanceof Map) {
        for (const [k, v] of val.entries()) {
            freezeRecursive(k, freezeSeen);
            freezeRecursive(v, freezeSeen);
        }
        const reject = () => { throw new TypeError('Cannot mutate frozen Snapshot Map'); };
        Object.defineProperties(val, {
            set: { value: reject, configurable: false, writable: false },
            delete: { value: reject, configurable: false, writable: false },
            clear: { value: reject, configurable: false, writable: false }
        });
        Object.freeze(val);
        return;
    }

    if (val instanceof Set) {
        for (const v of val.values()) {
            freezeRecursive(v, freezeSeen);
        }
        const reject = () => { throw new TypeError('Cannot mutate frozen Snapshot Set'); };
        Object.defineProperties(val, {
            add: { value: reject, configurable: false, writable: false },
            delete: { value: reject, configurable: false, writable: false },
            clear: { value: reject, configurable: false, writable: false }
        });
        Object.freeze(val);
        return;
    }

    if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) {
            freezeRecursive(val[i], freezeSeen);
        }
        Object.freeze(val);
        return;
    }

    for (const key of Object.keys(val as Record<string, unknown>)) {
        freezeRecursive((val as Record<string, unknown>)[key], freezeSeen);
    }
    Object.freeze(obj);
}

export function deepCloneSnapshot<T extends { nodes: any[]; edges: any[]; clusters: any[] }>(snapshot: T): T {
    const cloneSeen = new WeakMap<object, any>();
    return deepCloneValue(snapshot, cloneSeen) as T;
}

export function deepFreezeSnapshot<T extends { nodes: any[]; edges: any[]; clusters: any[] }>(snapshot: T): Readonly<T> {
    const cloned = deepCloneSnapshot(snapshot);
    const freezeSeen = new WeakSet<object>();
    freezeRecursive(cloned, freezeSeen);
    return cloned;
}

export function aggregateLedgerRow(
    ledgerByKey: Map<string, LedgerEdgeAccumulator>,
    row: any,
    ctx: R3ClassifierContext,
    options?: R3ClassifierOptions,
    rawCounters?: RawRowCounters
): void {
    if (!row) return;
    const mappedType = row.observedMappedEdgeType;
    const edgeKey = row.observedEdgeKey;
    if (!edgeKey || !mappedType) return;

    if (rawCounters) {
        if (mappedType === 'CALL') rawCounters.rawCallRowCount++;
        else if (mappedType === 'INCLUDE') rawCounters.rawIncludeRowCount++;
        else rawCounters.rawOtherRowCount++;
    }

    if (mappedType !== 'CALL') {
        return;
    }

    let st = ledgerByKey.get(edgeKey);
    if (!st) {
        st = {
            from: row.from,
            to: row.to,
            type: mappedType,
            rows: 0,
            cppRows: 0,
            nonCppRows: 0,
            nValid: 0,
            nStatic: 0,
            nNonStatic: 0,
            nUnverified: 0,
            nInvalid: 0
        };
        ledgerByKey.set(edgeKey, st);
    }
    st.rows++;

    if (mappedType === 'CALL') {
        if (row.isCppSource === true) {
            st.cppRows++;
        } else {
            st.nonCppRows++;
        }
        const res = classifySingleCallRowP3(row, ctx, options);
        if (res.bucket === 'STATIC_VALID') {
            st.nValid++;
            st.nStatic++;
        } else if (res.bucket === 'NON_STATIC_VALID') {
            st.nValid++;
            st.nNonStatic++;
        } else if (res.bucket === 'INVALID') {
            st.nInvalid++;
        } else {
            st.nUnverified++;
        }
    }
}

export function finalizeProjectionIndex(
    rawState: { edges?: any[] | Record<string, any> },
    ledgerByKey: Map<string, LedgerEdgeAccumulator>,
    meta?: {
        streamingPruneCount?: number;
        enableLinuxDomainPolicy?: boolean;
        rawCounters?: RawRowCounters;
    }
): ReportProjectionIndex {
    const rawEdges: any[] = Array.isArray(rawState?.edges)
        ? rawState.edges
        : Object.values(rawState?.edges || {});

    const ssotCallByKey = new Map<string, { from: string; to: string; weight: number }>();
    const ssotIncludeByKey = new Map<string, { from: string; to: string; weight: number }>();
    const duplicateSsotCallKeys = new Set<string>();
    const duplicateSsotIncludeKeys = new Set<string>();
    let duplicateSsotCallKeyCount = 0;
    let ssotOtherEdgeCount = 0;

    for (const e of rawEdges) {
        const ek = buildEdgeKey(e);
        const w = typeof e?.weight === 'number' ? e.weight : 1;
        if (e?.type === 'CALL') {
            if (ssotCallByKey.has(ek)) {
                duplicateSsotCallKeyCount++;
                duplicateSsotCallKeys.add(ek);
            } else {
                ssotCallByKey.set(ek, { from: e.from, to: e.to, weight: w });
            }
        } else if (e?.type === 'INCLUDE') {
            if (ssotIncludeByKey.has(ek)) {
                duplicateSsotIncludeKeys.add(ek);
            } else {
                ssotIncludeByKey.set(ek, { from: e.from, to: e.to, weight: w });
            }
        } else {
            ssotOtherEdgeCount++;
        }
    }

    const validCallEdgeKeys = new Set<string>();
    const nonCppPassThroughKeys = new Set<string>();
    const ssotExpectedCallWeights = new Map<string, number>();
    const callEdgeVerdictByKey = new Map<string, CallEdgeVerdict>();
    const mappingErrorEdgeKeys = new Set<string>();
    const mappingErrorSamples: Array<{ edgeKey: string; reason: string; [key: string]: any }> = [];

    let validCallEdgeCount = 0;
    let nonCppPassThroughCallEdgeCount = 0;
    let matchedUniqueCallEdgeCount = 0;
    let isolatedMixedEdgeCount = 0;
    let isolatedAllUnverifiedEdgeCount = 0;
    let isolatedInvalidEdgeCount = 0;
    let missingInLedgerCallCount = 0;
    let weightMismatchCallKeyCount = 0;
    let upwardWeightMismatchCallKeyCount = 0;

    const recordMappingError = (ek: string, reason: string, detail: Record<string, any>) => {
        mappingErrorEdgeKeys.add(ek);
        if (mappingErrorSamples.length < 50) {
            mappingErrorSamples.push({ edgeKey: ek, reason, ...detail });
        }
    };

    for (const [ek, se] of ssotCallByKey.entries()) {
        ssotExpectedCallWeights.set(ek, se.weight);
        const st = ledgerByKey.get(ek);
        if (!st || st.rows === 0) {
            missingInLedgerCallCount++;
            recordMappingError(ek, 'MISSING_IN_LEDGER', { ssotWeight: se.weight });
            callEdgeVerdictByKey.set(ek, 'MAPPING_ERROR');
            continue;
        }

        // Gate 2 counts key existence independently from Gate 3 duplicate/weight integrity
        matchedUniqueCallEdgeCount++;

        if (duplicateSsotCallKeys.has(ek)) {
            recordMappingError(ek, 'DUPLICATE_SSOT_KEY', { ssotWeight: se.weight });
            callEdgeVerdictByKey.set(ek, 'MAPPING_ERROR');
            continue;
        }
        if (se.weight !== st.rows) {
            weightMismatchCallKeyCount++;
            if (se.weight > st.rows) {
                upwardWeightMismatchCallKeyCount++;
            }
            recordMappingError(ek, 'WEIGHT_MISMATCH', { ssotWeight: se.weight, ledgerRows: st.rows });
            callEdgeVerdictByKey.set(ek, 'MAPPING_ERROR');
            continue;
        }

        if (st.cppRows === 0 && st.nonCppRows > 0) {
            nonCppPassThroughCallEdgeCount++;
            nonCppPassThroughKeys.add(ek);
            validCallEdgeKeys.add(ek);
            callEdgeVerdictByKey.set(ek, 'NON_CPP_PASS_THROUGH');
        } else if (st.nInvalid > 0) {
            isolatedInvalidEdgeCount++;
            callEdgeVerdictByKey.set(ek, 'INVALID_EDGE');
        } else if (st.nUnverified > 0 && st.nValid > 0) {
            isolatedMixedEdgeCount++;
            callEdgeVerdictByKey.set(ek, 'UNVERIFIED_MIXED_EDGE');
        } else if (st.nUnverified > 0) {
            isolatedAllUnverifiedEdgeCount++;
            callEdgeVerdictByKey.set(ek, 'UNVERIFIED_ALL_EDGE');
        } else if (st.nValid > 0) {
            validCallEdgeCount++;
            validCallEdgeKeys.add(ek);
            callEdgeVerdictByKey.set(ek, 'VALID_EDGE');
        } else {
            missingInLedgerCallCount++;
            matchedUniqueCallEdgeCount--;
            recordMappingError(ek, 'ZERO_CLASSIFIED_ROWS', { ssotWeight: se.weight, ledgerRows: st.rows });
            callEdgeVerdictByKey.set(ek, 'MAPPING_ERROR');
        }
    }

    let indexedUniqueCallEdgeCount = 0;
    let ledgerOnlyCallKeyCount = 0;
    for (const [ek, st] of ledgerByKey.entries()) {
        if (st.type === 'CALL') {
            indexedUniqueCallEdgeCount++;
            if (!ssotCallByKey.has(ek)) {
                ledgerOnlyCallKeyCount++;
            }
        }
    }

    const rawPruneCount = meta?.streamingPruneCount;
    let streamingPruneCount: number | null = null;
    let streamingPruneCountValid = false;
    let pruneErrorCode: ProjectionFailureCode | null = null;
    if (rawPruneCount === undefined || rawPruneCount === null) {
        pruneErrorCode = 'PRUNE_COUNT_UNAVAILABLE';
    } else if (
        typeof rawPruneCount !== 'number' ||
        !Number.isFinite(rawPruneCount) ||
        !Number.isInteger(rawPruneCount) ||
        rawPruneCount < 0
    ) {
        pruneErrorCode = 'PRUNE_COUNT_INVALID';
    } else {
        streamingPruneCount = rawPruneCount;
        streamingPruneCountValid = true;
    }

    const streamingPruneOccurred = streamingPruneCountValid && (streamingPruneCount as number) > 0;
    const weightComparisonEligible = streamingPruneCountValid && streamingPruneCount === 0;
    const mappingErrorCount = missingInLedgerCallCount + weightMismatchCallKeyCount + duplicateSsotCallKeyCount;
    const expectedUniqueCallEdgeCount = ssotCallByKey.size;

    const callSurvivalRatio = indexedUniqueCallEdgeCount > 0
        ? expectedUniqueCallEdgeCount / indexedUniqueCallEdgeCount
        : null;

    let callPopulationStatus: CallPopulationStatus;
    if (indexedUniqueCallEdgeCount === 0 && expectedUniqueCallEdgeCount === 0) {
        callPopulationStatus = 'NOT_APPLICABLE';
    } else if (
        missingInLedgerCallCount > 0 ||
        expectedUniqueCallEdgeCount > indexedUniqueCallEdgeCount ||
        (indexedUniqueCallEdgeCount === 0 && expectedUniqueCallEdgeCount > 0)
    ) {
        callPopulationStatus = 'INCLUSION_VIOLATION';
    } else if (indexedUniqueCallEdgeCount > 0 && expectedUniqueCallEdgeCount === 0) {
        callPopulationStatus = 'TOTAL_CALL_LOSS';
    } else if (expectedUniqueCallEdgeCount < indexedUniqueCallEdgeCount) {
        callPopulationStatus = 'PARTIAL_LOSS';
    } else if (matchedUniqueCallEdgeCount === expectedUniqueCallEdgeCount) {
        callPopulationStatus = 'COMPLETE';
    } else {
        callPopulationStatus = 'INCLUSION_VIOLATION';
    }

    let gate3WeightStatus: Gate3WeightStatus;
    let gate3ReasonCode: ProjectionFailureCode | null = null;
    if (duplicateSsotCallKeyCount > 0) {
        gate3WeightStatus = 'FAIL';
        gate3ReasonCode = 'DUPLICATE_SSOT_CALL_KEY';
    } else if (!streamingPruneCountValid) {
        gate3WeightStatus = pruneErrorCode === 'PRUNE_COUNT_UNAVAILABLE' ? 'INDETERMINATE' : 'FAIL';
        gate3ReasonCode = pruneErrorCode;
    } else if (streamingPruneCount === 0 && weightMismatchCallKeyCount > 0) {
        gate3WeightStatus = 'FAIL';
        gate3ReasonCode = 'WEIGHT_MISMATCH';
    } else if ((streamingPruneCount as number) > 0 && upwardWeightMismatchCallKeyCount > 0) {
        gate3WeightStatus = 'FAIL';
        gate3ReasonCode = 'WEIGHT_MISMATCH_UPWARD';
    } else if ((streamingPruneCount as number) > 0) {
        gate3WeightStatus = 'INDETERMINATE';
        gate3ReasonCode = 'PRUNE_WEIGHT_INDETERMINATE';
    } else {
        gate3WeightStatus = 'PASS';
    }

    return {
        policyId: getProjectionPolicyId({ enableLinuxDomainPolicy: meta?.enableLinuxDomainPolicy }),
        preserveAllInclude: true,
        validCallEdgeKeys,
        nonCppPassThroughKeys,
        ssotExpectedCallWeights,
        callEdgeVerdictByKey,
        mappingErrorEdgeKeys,
        preFilterAudit: {
            ssotTotalEdges: rawEdges.length,
            ssotCallEdges: ssotCallByKey.size,
            ssotIncludeEdges: ssotIncludeByKey.size,
            ssotOtherEdges: ssotOtherEdgeCount,
            rawCallRowCount: meta?.rawCounters?.rawCallRowCount ?? 0,
            rawIncludeRowCount: meta?.rawCounters?.rawIncludeRowCount ?? 0,
            rawOtherRowCount: meta?.rawCounters?.rawOtherRowCount ?? 0,
            expectedUniqueCallEdgeCount,
            indexedUniqueCallEdgeCount,
            matchedUniqueCallEdgeCount,
            ledgerOnlyCallKeyCount,
            callSurvivalRatio,
            callPopulationStatus,
            confirmedCapEvictedCallKeyCount: null,
            validCallEdgeCount,
            nonCppPassThroughCallEdgeCount,
            isolatedCallEdgeCount: isolatedMixedEdgeCount + isolatedAllUnverifiedEdgeCount + isolatedInvalidEdgeCount + mappingErrorCount,
            isolatedMixedEdgeCount,
            isolatedAllUnverifiedEdgeCount,
            isolatedInvalidEdgeCount,
            mappingErrorCount,
            missingInLedgerCallCount,
            weightMismatchCallKeyCount,
            upwardWeightMismatchCallKeyCount,
            duplicateSsotCallKeyCount,
            gate3WeightStatus,
            gate3ReasonCode,
            includeLedgerAuditMode: 'NOT_TRACKED_IN_CALL_ONLY_MODE',
            missingInLedgerIncludeCount: null,
            weightMismatchIncludeCount: null,
            streamingPruneCount,
            streamingPruneCountValid,
            streamingPruneOccurred,
            weightComparisonEligible,
            mappingErrorSamples
        }
    };
}

export function isValidProjectionIndexStructure(idx: any): idx is ReportProjectionIndex {
    return Boolean(
        idx &&
        typeof idx.policyId === 'string' &&
        idx.validCallEdgeKeys instanceof Set &&
        idx.nonCppPassThroughKeys instanceof Set &&
        idx.ssotExpectedCallWeights instanceof Map &&
        idx.callEdgeVerdictByKey instanceof Map &&
        idx.mappingErrorEdgeKeys instanceof Set &&
        idx.preFilterAudit &&
        typeof idx.preFilterAudit.expectedUniqueCallEdgeCount === 'number'
    );
}

export function validateProjectionPopulation(
    rawState: { edges?: any[] | Record<string, any> },
    projectionIndex: ReportProjectionIndex | null | undefined
): PopulationValidationResult {
    if (!isValidProjectionIndexStructure(projectionIndex)) {
        return {
            ok: false,
            gate2Ok: false,
            gate3Ok: false,
            callPopulationStatus: 'INCLUSION_VIOLATION',
            gate3WeightStatus: 'FAIL',
            reason: 'INVALID_PROJECTION_INDEX_STRUCTURE',
            expectedUniqueCallEdgeCount: 0,
            matchedUniqueCallEdgeCount: 0,
            missingInLedgerCallCount: 0,
            weightMismatchCallKeyCount: 0,
            duplicateSsotCallKeyCount: 0
        };
    }

    const audit = projectionIndex.preFilterAudit;
    const gate2PreOk = (
        (audit.callPopulationStatus === 'COMPLETE' || audit.callPopulationStatus === 'NOT_APPLICABLE') &&
        audit.missingInLedgerCallCount === 0 &&
        audit.expectedUniqueCallEdgeCount === audit.matchedUniqueCallEdgeCount
    );
    const gate3PreOk = audit.gate3WeightStatus === 'PASS';

    if (!gate2PreOk || !gate3PreOk) {
        let reason: ProjectionFailureCode;
        if (audit.callPopulationStatus === 'TOTAL_CALL_LOSS') {
            reason = 'CAP_CALL_STARVATION';
        } else if (audit.callPopulationStatus === 'PARTIAL_LOSS') {
            reason = 'PARTIAL_CALL_LOSS';
        } else if (audit.callPopulationStatus === 'INCLUSION_VIOLATION' || audit.missingInLedgerCallCount > 0) {
            reason = 'POPULATION_INCLUSION_VIOLATION';
        } else if (audit.gate3ReasonCode) {
            reason = audit.gate3ReasonCode;
        } else if (audit.duplicateSsotCallKeyCount > 0) {
            reason = 'DUPLICATE_SSOT_CALL_KEY';
        } else if (audit.weightMismatchCallKeyCount > 0) {
            reason = 'WEIGHT_MISMATCH';
        } else {
            reason = 'POPULATION_INCLUSION_VIOLATION';
        }
        return {
            ok: false,
            gate2Ok: gate2PreOk,
            gate3Ok: gate3PreOk,
            callPopulationStatus: audit.callPopulationStatus,
            gate3WeightStatus: audit.gate3WeightStatus,
            reason,
            expectedUniqueCallEdgeCount: audit.expectedUniqueCallEdgeCount,
            matchedUniqueCallEdgeCount: audit.matchedUniqueCallEdgeCount,
            missingInLedgerCallCount: audit.missingInLedgerCallCount,
            weightMismatchCallKeyCount: audit.weightMismatchCallKeyCount,
            duplicateSsotCallKeyCount: audit.duplicateSsotCallKeyCount
        };
    }

    const rawEdges: any[] = Array.isArray(rawState?.edges)
        ? rawState.edges
        : Object.values(rawState?.edges || {});
    const seenCallKeys = new Set<string>();
    let duplicateCount = 0;
    let missingCount = 0;
    let weightMismatchCount = 0;
    let matchedCount = 0;

    for (const e of rawEdges) {
        if (e?.type !== 'CALL') continue;
        const ek = buildEdgeKey(e);
        if (seenCallKeys.has(ek)) {
            duplicateCount++;
            continue;
        }
        seenCallKeys.add(ek);
        const expectedW = projectionIndex.ssotExpectedCallWeights.get(ek);
        const actualW = typeof e?.weight === 'number' ? e.weight : 1;
        if (expectedW === undefined) {
            missingCount++;
            continue;
        }
        matchedCount++;
        if (expectedW !== actualW) {
            weightMismatchCount++;
        }
    }

    const gate2Ok = (
        missingCount === 0 &&
        seenCallKeys.size === matchedCount &&
        seenCallKeys.size === audit.expectedUniqueCallEdgeCount
    );
    const gate3Ok = duplicateCount === 0 && weightMismatchCount === 0;
    const ok = gate2Ok && gate3Ok;

    let reason: ProjectionFailureCode | null = null;
    if (!gate2Ok) {
        reason = 'POPULATION_INCLUSION_VIOLATION';
    } else if (duplicateCount > 0) {
        reason = 'DUPLICATE_SSOT_CALL_KEY';
    } else if (weightMismatchCount > 0) {
        reason = 'WEIGHT_MISMATCH';
    }

    return {
        ok,
        gate2Ok,
        gate3Ok,
        callPopulationStatus: audit.callPopulationStatus,
        gate3WeightStatus: ok ? audit.gate3WeightStatus : 'FAIL',
        reason,
        expectedUniqueCallEdgeCount: seenCallKeys.size,
        matchedUniqueCallEdgeCount: matchedCount,
        missingInLedgerCallCount: missingCount,
        weightMismatchCallKeyCount: weightMismatchCount,
        duplicateSsotCallKeyCount: duplicateCount
    };
}

export class ReportProjection {
    public static buildProjectionIndexFromRecords(params: {
        rawState: { edges?: any[] | Record<string, any> };
        ledgerRows: readonly any[];
        resolvedStaticRecords?: readonly any[];
        summaryAudit?: any;
        enableLinuxDomainPolicy?: boolean;
        streamingPruneCount?: number;
    }): ReportProjectionIndex {
        const rows = params.ledgerRows || [];
        const globalOriginRefFreq = new Map<string, number>();
        for (const r of rows) {
            if (r && r.originRefId) {
                globalOriginRefFreq.set(r.originRefId, (globalOriginRefFreq.get(r.originRefId) || 0) + 1);
            }
        }
        const staticIndex = buildStaticCompositeIndex(params.resolvedStaticRecords || []);
        const ctx: R3ClassifierContext = {
            summaryAudit: params.summaryAudit || {},
            globalOriginRefFreq,
            staticIndex
        };
        const ledgerByKey = new Map<string, LedgerEdgeAccumulator>();
        const rawCounters = createEmptyRawRowCounters();
        const options: R3ClassifierOptions = { enableLinuxDomainPolicy: params.enableLinuxDomainPolicy };
        for (const r of rows) {
            aggregateLedgerRow(ledgerByKey, r, ctx, options, rawCounters);
        }
        return finalizeProjectionIndex(params.rawState, ledgerByKey, {
            streamingPruneCount: params.streamingPruneCount,
            enableLinuxDomainPolicy: params.enableLinuxDomainPolicy,
            rawCounters
        });
    }

    public static applyProjectionToEdges<T extends Record<string, any>>(
        edges: readonly T[],
        projectionIndex: ReportProjectionIndex
    ): { projectedEdges: T[]; stats: ProjectionStats } {
        if (!projectionIndex) {
            throw new Error('ReportProjection.applyProjectionToEdges requires projectionIndex');
        }
        const inputEdges = Array.isArray(edges) ? edges : [];
        const projectedEdges: T[] = [];
        const stats: ProjectionStats = {
            policyId: projectionIndex.policyId || PROJECTION_POLICY_ID_BASE,
            inputEdgeCount: inputEdges.length,
            projectedEdgeCount: 0,
            preservedCallCount: 0,
            preservedNonCppCallCount: 0,
            preservedIncludeCount: 0,
            isolatedCallCount: 0,
            isolatedMixedCount: 0,
            isolatedAllUnverifiedCount: 0,
            isolatedInvalidCount: 0,
            isolatedMappingErrorCount: 0,
            otherTypePreservedCount: 0,
            errorRecords: []
        };

        for (const e of inputEdges) {
            if (!e) continue;
            if (e.type === 'INCLUDE') {
                projectedEdges.push(e);
                stats.preservedIncludeCount++;
                continue;
            }
            if (e.type === 'CALL') {
                const ek = buildEdgeKey(e);
                if (!projectionIndex.mappingErrorEdgeKeys.has(ek) && projectionIndex.validCallEdgeKeys.has(ek)) {
                    projectedEdges.push(e);
                    stats.preservedCallCount++;
                    if (projectionIndex.nonCppPassThroughKeys.has(ek)) {
                        stats.preservedNonCppCallCount++;
                    }
                } else {
                    stats.isolatedCallCount++;
                    const verdict = projectionIndex.callEdgeVerdictByKey.get(ek);
                    if (verdict === 'UNVERIFIED_MIXED_EDGE') {
                        stats.isolatedMixedCount++;
                    } else if (verdict === 'UNVERIFIED_ALL_EDGE') {
                        stats.isolatedAllUnverifiedCount++;
                    } else if (verdict === 'INVALID_EDGE') {
                        stats.isolatedInvalidCount++;
                    } else {
                        stats.isolatedMappingErrorCount++;
                        if (stats.errorRecords.length < 50) {
                            stats.errorRecords.push({
                                edgeKey: ek,
                                reason: verdict || 'UNMAPPED_CALL_EDGE'
                            });
                        }
                    }
                }
                continue;
            }
            projectedEdges.push(e);
            stats.otherTypePreservedCount++;
        }

        stats.projectedEdgeCount = projectedEdges.length;
        return { projectedEdges, stats };
    }
}

export function formatProjectionFailureGuidance(reasonCode: ProjectionFailureCode | string, detail?: string): string {
    const suffix = detail ? ` (${detail})` : '';
    switch (reasonCode) {
        case 'CAP_CALL_STARVATION':
            return `PROJECTION_BLOCKED [CAP_CALL_STARVATION]: SSoT lost all CALL edges due to EdgeBuilder Cap/Prune.${suffix}`;
        case 'PARTIAL_CALL_LOSS':
            return `PROJECTION_BLOCKED [PARTIAL_CALL_LOSS]: SSoT CALL population is incomplete relative to ledger.${suffix}`;
        case 'POPULATION_INCLUSION_VIOLATION':
            return `PROJECTION_BLOCKED [POPULATION_INCLUSION_VIOLATION]: SSoT CALL keys do not match ledger inclusion invariant.${suffix}`;
        case 'DUPLICATE_SSOT_CALL_KEY':
            return `PROJECTION_BLOCKED [DUPLICATE_SSOT_CALL_KEY]: Duplicate CALL keys detected in SSoT.${suffix}`;
        case 'WEIGHT_MISMATCH':
            return `PROJECTION_BLOCKED [WEIGHT_MISMATCH]: SSoT CALL edge weights do not match ledger rows.${suffix}`;
        case 'WEIGHT_MISMATCH_UPWARD':
            return `PROJECTION_BLOCKED [WEIGHT_MISMATCH_UPWARD]: SSoT CALL weight exceeds ledger row count.${suffix}`;
        case 'PRUNE_WEIGHT_INDETERMINATE':
            return `PROJECTION_BLOCKED [PRUNE_WEIGHT_INDETERMINATE]: Streaming Prune occurred without per-key eviction history; weight integrity cannot be proven.${suffix}`;
        case 'PRUNE_COUNT_UNAVAILABLE':
            return `PROJECTION_BLOCKED [PRUNE_COUNT_UNAVAILABLE]: EdgeBuilder streamingPruneCount was missing; Fail-Closed.${suffix}`;
        case 'PRUNE_COUNT_INVALID':
            return `PROJECTION_BLOCKED [PRUNE_COUNT_INVALID]: EdgeBuilder streamingPruneCount is invalid (must be non-negative integer).${suffix}`;
        case 'CONCURRENT_OVERLAP':
            return `PROJECTION_BLOCKED [CONCURRENT_OVERLAP]: Concurrent pipeline execution overlap detected. Run Bootstrap in isolation.${suffix}`;
        case 'INVALID_PROJECTION_INDEX_STRUCTURE':
            return `PROJECTION_BLOCKED [INVALID_PROJECTION_INDEX_STRUCTURE]: Projection index structure validation failed.${suffix}`;
        case 'EDGE_BUILDER_FAILED':
            return `PROJECTION_BLOCKED [EDGE_BUILDER_FAILED]: EdgeBuilder failed to produce valid edges array.${suffix}`;
        case 'INDEX_NOT_BUILT':
        default:
            return `PROJECTION_INDEX_MISSING [INDEX_NOT_BUILT]: No valid in-memory ReportProjectionIndex for workspace. Re-run Bootstrap.${suffix}`;
    }
}

export class ReportProjectionSessionStore {
    private static entries = new Map<string, SessionProjectionEntry>();
    private static failures = new Map<string, SessionProjectionFailure>();

    private static normalizeRoot(projectRoot: string): string {
        return path.resolve(projectRoot);
    }

    public static invalidate(projectRoot: string | null | undefined): void {
        if (!projectRoot) return;
        const key = ReportProjectionSessionStore.normalizeRoot(projectRoot);
        ReportProjectionSessionStore.entries.delete(key);
        ReportProjectionSessionStore.failures.delete(key);
    }

    public static register(projectRoot: string, entry: SessionProjectionEntry): void {
        if (!projectRoot) return;
        const key = ReportProjectionSessionStore.normalizeRoot(projectRoot);
        ReportProjectionSessionStore.failures.delete(key);
        ReportProjectionSessionStore.entries.set(key, entry);
    }

    public static recordFailure(projectRoot: string | null | undefined, failure: SessionProjectionFailure): void {
        if (!projectRoot) return;
        const key = ReportProjectionSessionStore.normalizeRoot(projectRoot);
        ReportProjectionSessionStore.entries.delete(key);
        ReportProjectionSessionStore.failures.set(key, failure);
    }

    public static get(projectRoot: string | null | undefined): SessionProjectionEntry | null {
        if (!projectRoot) return null;
        return ReportProjectionSessionStore.entries.get(ReportProjectionSessionStore.normalizeRoot(projectRoot)) || null;
    }

    public static getLastFailure(projectRoot: string | null | undefined): SessionProjectionFailure | null {
        if (!projectRoot) return null;
        return ReportProjectionSessionStore.failures.get(ReportProjectionSessionStore.normalizeRoot(projectRoot)) || null;
    }

    public static clearAll(): void {
        ReportProjectionSessionStore.entries.clear();
        ReportProjectionSessionStore.failures.clear();
    }
}
