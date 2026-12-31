import { createHash, randomUUID } from 'crypto';

export type InputStatus =
    | 'VALID'
    | 'EMPTY_RAW_INPUT'
    | 'EMPTY_AFTER_FILTER'
    | 'INVALID';

export type AnalysisStatus =
    | 'NOT_STARTED'
    | 'RUNNING'
    | 'COMPLETED'
    | 'PARTIAL'
    | 'FAILED';

export type PersistenceStatus =
    | 'NOT_ATTEMPTED'
    | 'SAVED'
    | 'FAILED';

export type EvidenceTrustStatus =
    | 'CONTRACT_VALIDATED'
    | 'LEGACY_UNVERIFIED'
    | 'MISSING_OR_CORRUPT';

export type ScopeMode = 'FULL_PROJECT' | 'SELECTED_CLUSTER';

export type VerifiedSelectionSource =
    | 'TRUSTED_DOM_EVENT'
    | 'DEFAULT_FULL_PROJECT'
    | 'API_CALL';

export interface UserSelectionEvidence {
    readonly origin: 'CANVAS_CLUSTER_CLICK' | 'CANVAS_NODE_CLICK' | 'CANVAS_BOX_SELECT';
    readonly domEventType: 'click' | 'mousedown' | 'mouseup' | 'pointerdown' | 'pointerup';
    readonly isTrusted: true;
    readonly mutationId: number;
    readonly eventTimestamp: number;
    readonly boundClusterId: string | null;
    readonly boundPrimaryNodeId: string | null;
    readonly boundNodeIds: ReadonlyArray<string>;
    readonly boundTaggedKeys: ReadonlyArray<string>;
}

export interface RequestedScopeRecord {
    readonly requestedMode: ScopeMode;
    readonly selectionSource: VerifiedSelectionSource;
    readonly selectionEvidence?: UserSelectionEvidence;
    readonly requestedClusterIds: ReadonlyArray<string>;
    readonly effectiveScopeMode: ScopeMode;
}

export interface ClusterPopulationBreakdown {
    readonly totalRawClusterCount: number;
    readonly totalSelectableClusterCount: number;
    readonly systemVirtualClusterCount: number;
    readonly requestedClusterIds: ReadonlyArray<string>;
    readonly effectiveScopeClusterIds: ReadonlyArray<string>;
    readonly clustersWithEffectiveNodes: ReadonlyArray<string>;
    readonly clustersWithEffectiveNodesSelectableCount: number;
    readonly clustersWithEffectiveNodesNonSelectableCount: number;
    readonly nonSelectableRealFileCountIncluded: number;
}

export interface EdgeIdAccounting {
    readonly rawEdgeCount: number;
    readonly internalEdgeCount: number;
    readonly outOfScopeBoundaryEdgeCount: number;
    readonly policyExcludedEdgeCount: number;
    readonly classificationExcludedEdgeCount: number;
    readonly bothOutOfScopeEdgeCount: number;
    readonly accountedTotal: number;
    readonly unexplainedDropCount: number;
}

export type ClassificationExcludedNodeReason =
    | 'EXCLUDED_GHOST'
    | 'EXCLUDED_EXTERNAL_PACKAGE'
    | 'EXCLUDED_SYNTHETIC'
    | 'EXCLUDED_NON_FILE_SYMBOL'
    | 'UNVERIFIED';

export type ClassificationExcludedEdgeReason =
    | ClassificationExcludedNodeReason
    | 'MIXED_ENDPOINTS';

export type PolicyExcludedNodeReason =
    | 'buildOrPackaging'
    | 'platformHeader'
    | 'architectureHeader';

export type PolicyExcludedEdgeReason =
    | PolicyExcludedNodeReason
    | 'mixedPolicies';

export interface EmptyScopeClusterBreakdown {
    readonly excludedAllDirectMembers: number;
    readonly containerOnlyWithEffectiveDescendants: number;
    readonly emptyNoEffectiveContent: number;
    readonly otherExcludedDirectMembers?: number;
}

export interface EffectiveAnalysisPopulationRecord {
    readonly rawSsotNodeCount: number;
    readonly rawSsotEdgeCount: number;
    readonly rawSsotClusterCount: number;
    readonly classificationExcludedNodeCount: number;
    readonly policyExcludedNodeCount: number;
    readonly effectiveNodeCount: number;
    readonly effectiveEdgeCount: number;
    readonly outOfScopeBoundaryEdgeCount: number;
    readonly policyExcludedEdgeCount: number;
    readonly classificationExcludedEdgeCount: number;
    readonly bothOutOfScopeEdgeCount: number;
    readonly unexplainedEdgeDropCount?: number;
    readonly totalSelectableClusterCount: number;
    readonly effectiveScopeClusterCount: number;
    readonly clustersWithEffectiveNodesCount: number;
    readonly nonSelectableRealFileCountIncluded: number;
    readonly effectiveScopeClusterIds: ReadonlyArray<string>;
    readonly filterPoliciesApplied: ReadonlyArray<string>;
    readonly filterPolicyVersion: string;
    readonly classificationContractVersion: string;
    readonly classificationExcludedNodesByReason?: Readonly<Record<ClassificationExcludedNodeReason, number>>;
    readonly classificationExcludedEdgesByReason?: Readonly<Record<ClassificationExcludedEdgeReason, number>>;
    readonly policyExcludedNodesByPolicy?: Readonly<Record<PolicyExcludedNodeReason, number>>;
    readonly policyExcludedEdgesByPolicy?: Readonly<Record<PolicyExcludedEdgeReason, number>>;
    readonly emptyScopeClusterBreakdown?: EmptyScopeClusterBreakdown;
}

export interface DerivedScopeDisplay {
    readonly scopeLabel: 'FULL_PROJECT' | 'SELECTED_CLUSTER' | 'SELECTED_CLUSTERS';
    readonly targetSummary: string;
}

export type SnapshotWarningCode =
    | 'SNAPSHOT_MISMATCH'
    | 'RUN_MISMATCH'
    | 'ANALYSIS_INPUT_MISMATCH';

export interface ProjectSnapshotIdentity {
    projectStateSha256: string;
    rawNodeCount: number;
    rawEdgeCount: number;
    rawClusterCount: number;
}

export interface AnalysisInputIdentity {
    analysisGraphSha256: string;
    effectiveNodeCount: number;
    effectiveEdgeCount: number;
    effectiveClusterCount: number;
    hasAggregateNodes: boolean;
    filterPoliciesApplied: string[];
    canonicalHashVersion?: 2;
    filterPolicyVersion?: string;
    classificationContractVersion?: string;
    outOfScopeBoundaryEdgeCount?: number;
}

export interface SavedExecutionMeta {
    schemaVersion: 1 | 2;
    runId: string;
    inputStatus: 'VALID';
    analysisStatus: 'COMPLETED' | 'PARTIAL';
    analyzerCount: number;
    completedAnalyzerCount: number;
    failedAnalyzers: string[];
    rawInputNodeCount: number;
    rawInputEdgeCount: number;
    rawInputClusterCount: number;
    effectiveNodeCount: number;
    effectiveEdgeCount: number;
    effectiveClusterCount: number;
    postVisibilityNodeCount?: number;
    timestamp: number;
}

export interface CurrentRunMeta {
    runId: string;
    rawInputValidated: boolean;
    inputStatus?: InputStatus;
    analysisStatus: AnalysisStatus;
    persistenceStatus: PersistenceStatus;
    analyzerCount: number;
    completedAnalyzerCount: number;
    failedAnalyzers: string[];
    abortedByFatalError?: boolean;
    durabilityUnconfirmed?: boolean;
    failureReason?: string;
    rawInputNodeCount: number;
    rawInputEdgeCount: number;
    rawInputClusterCount: number;
    postVisibilityNodeCount?: number;
    effectiveNodeCount: number;
    effectiveEdgeCount: number;
    effectiveClusterCount: number;
    timestamp: number;
}

export interface SnapshotWarning {
    code: SnapshotWarningCode;
    message: string;
}

export interface EvidenceTrustEvaluation {
    trustStatus: EvidenceTrustStatus;
    reason?: string;
    evidenceSchemaVersion?: 1 | 2;
    canonicalContractAvailable?: boolean;
    savedExecutionMeta?: SavedExecutionMeta;
    savedProjectSnapshotIdentity?: ProjectSnapshotIdentity;
    savedAnalysisInputIdentity?: AnalysisInputIdentity;
    savedRunId?: string;
    savedScopeMode?: ScopeMode;
    savedRequestedScope?: RequestedScopeRecord;
    savedEffectiveAnalysisPopulation?: EffectiveAnalysisPopulationRecord;
    savedEdgeIdAccounting?: EdgeIdAccounting;
    savedDerivedDisplay?: DerivedScopeDisplay;
}

export interface RawInputValidationResult {
    valid: boolean;
    inputStatus?: 'INVALID' | 'EMPTY_RAW_INPUT';
    reason?: string;
    nodes: any[];
    edges: any[];
    clusters: any[];
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isSha256Hex(value: unknown): value is string {
    return typeof value === 'string' && SHA256_HEX_RE.test(value);
}

export function compareUtf16CodeUnits(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

export function compareNullableUtf16(a: string | null, b: string | null): number {
    if (a === null && b === null) return 0;
    if (a === null) return -1;
    if (b === null) return 1;
    return compareUtf16CodeUnits(a, b);
}

export function sortUniqueStringsUtf16(items: readonly string[]): string[] {
    const unique = Array.from(new Set(items));
    unique.sort(compareUtf16CodeUnits);
    return unique;
}

export function generateRunId(): string {
    return randomUUID();
}

export function computeProjectStateSha256(fileBytes: Buffer | Uint8Array): string {
    return createHash('sha256').update(fileBytes).digest('hex');
}

function normalizeCollection(
    raw: unknown,
    fieldName: string,
    required: boolean
): { ok: true; items: any[] } | { ok: false; reason: string } {
    if (raw === undefined) {
        if (required) {
            return { ok: false, reason: `MISSING_${fieldName.toUpperCase()}` };
        }
        return { ok: true, items: [] };
    }
    if (Array.isArray(raw)) {
        return { ok: true, items: raw };
    }
    if (isPlainObject(raw)) {
        return { ok: true, items: Object.values(raw) };
    }
    return { ok: false, reason: `INVALID_${fieldName.toUpperCase()}_COLLECTION` };
}

export function validateAndNormalizeRawInput(state: unknown): RawInputValidationResult {
    if (!isPlainObject(state)) {
        return {
            valid: false,
            inputStatus: 'INVALID',
            reason: 'INVALID_STATE_OBJECT',
            nodes: [],
            edges: [],
            clusters: []
        };
    }

    const nodesRes = normalizeCollection(state.nodes, 'nodes', true);
    if (!nodesRes.ok) {
        return {
            valid: false,
            inputStatus: 'INVALID',
            reason: nodesRes.reason,
            nodes: [],
            edges: [],
            clusters: []
        };
    }

    const edgesRes = normalizeCollection(state.edges, 'edges', false);
    if (!edgesRes.ok) {
        return {
            valid: false,
            inputStatus: 'INVALID',
            reason: edgesRes.reason,
            nodes: [],
            edges: [],
            clusters: []
        };
    }

    const clustersRes = normalizeCollection(state.clusters, 'clusters', false);
    if (!clustersRes.ok) {
        return {
            valid: false,
            inputStatus: 'INVALID',
            reason: clustersRes.reason,
            nodes: [],
            edges: [],
            clusters: []
        };
    }

    for (let i = 0; i < nodesRes.items.length; i++) {
        const n = nodesRes.items[i];
        if (!isPlainObject(n) || typeof n.id !== 'string' || n.id.length === 0) {
            return {
                valid: false,
                inputStatus: 'INVALID',
                reason: `INVALID_NODE_ELEMENT_AT_${i}`,
                nodes: [],
                edges: [],
                clusters: []
            };
        }
    }

    for (let i = 0; i < edgesRes.items.length; i++) {
        const e = edgesRes.items[i];
        if (
            !isPlainObject(e) ||
            typeof e.from !== 'string' ||
            e.from.length === 0 ||
            typeof e.to !== 'string' ||
            e.to.length === 0 ||
            (e.id !== undefined && typeof e.id !== 'string')
        ) {
            return {
                valid: false,
                inputStatus: 'INVALID',
                reason: `INVALID_EDGE_ELEMENT_AT_${i}`,
                nodes: [],
                edges: [],
                clusters: []
            };
        }
    }

    for (let i = 0; i < clustersRes.items.length; i++) {
        const c = clustersRes.items[i];
        if (!isPlainObject(c) || typeof c.id !== 'string' || c.id.length === 0) {
            return {
                valid: false,
                inputStatus: 'INVALID',
                reason: `INVALID_CLUSTER_ELEMENT_AT_${i}`,
                nodes: [],
                edges: [],
                clusters: []
            };
        }
    }

    if (nodesRes.items.length === 0) {
        return {
            valid: true,
            inputStatus: 'EMPTY_RAW_INPUT',
            nodes: [],
            edges: edgesRes.items,
            clusters: clustersRes.items
        };
    }

    return {
        valid: true,
        inputStatus: undefined,
        nodes: nodesRes.items,
        edges: edgesRes.items,
        clusters: clustersRes.items
    };
}

export function finalizePostFilterInputStatus(
    rawInputNodeCount: number,
    effectiveNodeCount: number
): 'EMPTY_AFTER_FILTER' | 'VALID' {
    if (rawInputNodeCount > 0 && effectiveNodeCount === 0) {
        return 'EMPTY_AFTER_FILTER';
    }
    return effectiveNodeCount > 0 ? 'VALID' : 'EMPTY_AFTER_FILTER';
}

type NormalizedScalar = string | number | boolean | null;

function normalizeScalarForHash(value: unknown): NormalizedScalar {
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            return null;
        }
        return Object.is(value, -0) ? 0 : value;
    }
    if (typeof value === 'boolean' || typeof value === 'string') {
        return value;
    }
    return null;
}

function toSortKey(value: NormalizedScalar): string | null {
    return value === null ? null : String(value);
}

interface NormalizedNodeRecord {
    id: NormalizedScalar;
    filePath: NormalizedScalar;
    type: NormalizedScalar;
    role: NormalizedScalar;
    semanticRole: NormalizedScalar;
    layer: NormalizedScalar;
    cluster_id: NormalizedScalar;
    status: NormalizedScalar;
    clientLayer: NormalizedScalar;
}

interface NormalizedEdgeRecord {
    id: NormalizedScalar;
    from: NormalizedScalar;
    to: NormalizedScalar;
    originalFrom: NormalizedScalar;
    originalTo: NormalizedScalar;
    type: NormalizedScalar;
    semanticType: NormalizedScalar;
    provenance: NormalizedScalar;
    weight: NormalizedScalar;
    is_approved: NormalizedScalar;
    status: NormalizedScalar;
}

interface NormalizedClusterRecord {
    id: NormalizedScalar;
    type: NormalizedScalar;
    parent_id: NormalizedScalar;
    clientLayer: NormalizedScalar;
}

export function computeAnalysisGraphSha256(graph: {
    nodes: readonly any[];
    edges: readonly any[];
    clusters: readonly any[];
}): string {
    const normalizedNodes = (graph.nodes || []).map((n: any) => {
        const record: NormalizedNodeRecord = {
            id: normalizeScalarForHash(n?.id),
            filePath: normalizeScalarForHash(n?.filePath),
            type: normalizeScalarForHash(n?.type),
            role: normalizeScalarForHash(n?.role),
            semanticRole: normalizeScalarForHash(n?.semanticRole),
            layer: normalizeScalarForHash(n?.layer),
            cluster_id: normalizeScalarForHash(n?.cluster_id),
            status: normalizeScalarForHash(n?.status),
            clientLayer: normalizeScalarForHash(n?.clientLayer)
        };
        return {
            record,
            idKey: toSortKey(record.id),
            json: JSON.stringify(record)
        };
    });

    normalizedNodes.sort((a, b) => {
        const cmpId = compareNullableUtf16(a.idKey, b.idKey);
        if (cmpId !== 0) return cmpId;
        return compareUtf16CodeUnits(a.json, b.json);
    });

    const normalizedEdges = (graph.edges || []).map((e: any) => {
        const record: NormalizedEdgeRecord = {
            id: normalizeScalarForHash(e?.id),
            from: normalizeScalarForHash(e?.from),
            to: normalizeScalarForHash(e?.to),
            originalFrom: normalizeScalarForHash(e?.originalFrom),
            originalTo: normalizeScalarForHash(e?.originalTo),
            type: normalizeScalarForHash(e?.type),
            semanticType: normalizeScalarForHash(e?.semanticType),
            provenance: normalizeScalarForHash(e?.provenance),
            weight: normalizeScalarForHash(e?.weight),
            is_approved: normalizeScalarForHash(e?.is_approved),
            status: normalizeScalarForHash(e?.status)
        };
        return {
            record,
            fromKey: toSortKey(record.from),
            toKey: toSortKey(record.to),
            typeKey: toSortKey(record.type),
            provenanceKey: toSortKey(record.provenance),
            idKey: toSortKey(record.id),
            json: JSON.stringify(record)
        };
    });

    normalizedEdges.sort((a, b) => {
        const c1 = compareNullableUtf16(a.fromKey, b.fromKey);
        if (c1 !== 0) return c1;
        const c2 = compareNullableUtf16(a.toKey, b.toKey);
        if (c2 !== 0) return c2;
        const c3 = compareNullableUtf16(a.typeKey, b.typeKey);
        if (c3 !== 0) return c3;
        const c4 = compareNullableUtf16(a.provenanceKey, b.provenanceKey);
        if (c4 !== 0) return c4;
        const c5 = compareNullableUtf16(a.idKey, b.idKey);
        if (c5 !== 0) return c5;
        return compareUtf16CodeUnits(a.json, b.json);
    });

    const normalizedClusters = (graph.clusters || []).map((c: any) => {
        const record: NormalizedClusterRecord = {
            id: normalizeScalarForHash(c?.id),
            type: normalizeScalarForHash(c?.type),
            parent_id: normalizeScalarForHash(c?.parent_id),
            clientLayer: normalizeScalarForHash(c?.clientLayer)
        };
        return {
            record,
            idKey: toSortKey(record.id),
            json: JSON.stringify(record)
        };
    });

    normalizedClusters.sort((a, b) => {
        const cmpId = compareNullableUtf16(a.idKey, b.idKey);
        if (cmpId !== 0) return cmpId;
        return compareUtf16CodeUnits(a.json, b.json);
    });

    const canonicalPayload = {
        schemaVersion: 1,
        nodes: normalizedNodes.map((x) => x.record),
        edges: normalizedEdges.map((x) => x.record),
        clusters: normalizedClusters.map((x) => x.record)
    };

    const serialized = JSON.stringify(canonicalPayload);
    return createHash('sha256').update(Buffer.from(serialized, 'utf8')).digest('hex');
}

export function buildAnalysisInputIdentity(
    graph: { nodes: readonly any[]; edges: readonly any[]; clusters: readonly any[] },
    filterPoliciesApplied: readonly string[]
): AnalysisInputIdentity {
    const nodes = graph.nodes || [];
    const edges = graph.edges || [];
    const clusters = graph.clusters || [];
    const hasAggregateNodes = nodes.some(
        (n: any) => n?.type === 'aggregate' || (typeof n?.id === 'string' && n.id.startsWith('AGGREGATE_'))
    );
    return {
        analysisGraphSha256: computeAnalysisGraphSha256({ nodes, edges, clusters }),
        effectiveNodeCount: nodes.length,
        effectiveEdgeCount: edges.length,
        effectiveClusterCount: clusters.length,
        hasAggregateNodes,
        filterPoliciesApplied: [...filterPoliciesApplied]
    };
}

export function isValidProjectSnapshotIdentity(value: unknown): value is ProjectSnapshotIdentity {
    if (!isPlainObject(value)) return false;
    return (
        isSha256Hex(value.projectStateSha256) &&
        isNonNegativeInteger(value.rawNodeCount) &&
        isNonNegativeInteger(value.rawEdgeCount) &&
        isNonNegativeInteger(value.rawClusterCount)
    );
}

export function appendFailureReason(
    existing: string | undefined,
    additions: readonly string[]
): string | undefined {
    const tokens: string[] = [];
    const seen = new Set<string>();
    const pushToken = (raw: string | undefined) => {
        if (!raw) return;
        for (const part of raw.split('; ')) {
            const trimmed = part.trim();
            if (trimmed.length > 0 && !seen.has(trimmed)) {
                seen.add(trimmed);
                tokens.push(trimmed);
            }
        }
    };
    pushToken(existing);
    for (const add of additions) {
        pushToken(add);
    }
    return tokens.length > 0 ? tokens.join('; ') : undefined;
}

function isValidAnalysisInputIdentity(value: unknown): value is AnalysisInputIdentity {
    if (!isPlainObject(value)) return false;
    return (
        isSha256Hex(value.analysisGraphSha256) &&
        isNonNegativeInteger(value.effectiveNodeCount) &&
        isNonNegativeInteger(value.effectiveEdgeCount) &&
        isNonNegativeInteger(value.effectiveClusterCount) &&
        typeof value.hasAggregateNodes === 'boolean' &&
        Array.isArray(value.filterPoliciesApplied) &&
        value.filterPoliciesApplied.every((p: unknown) => typeof p === 'string')
    );
}

export function evaluateEvidenceTrust(parsed: unknown): EvidenceTrustEvaluation {
    if (!isPlainObject(parsed)) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'ROOT_NOT_PLAIN_OBJECT' };
    }

    const evidenceBundle = parsed.evidenceBundle;
    if (!isPlainObject(evidenceBundle) || !Array.isArray(evidenceBundle.findings)) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'MISSING_OR_INVALID_EVIDENCE_BUNDLE' };
    }

    if (parsed.executionMeta === undefined) {
        return { trustStatus: 'LEGACY_UNVERIFIED', reason: 'LEGACY_MISSING_EXECUTION_META' };
    }

    const meta = parsed.executionMeta;
    if (!isPlainObject(meta)) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_EXECUTION_META_TYPE' };
    }

    if (meta.schemaVersion !== 1 && meta.schemaVersion !== 2) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_EXECUTION_META_SCHEMA_VERSION' };
    }
    const schemaVersion: 1 | 2 = meta.schemaVersion;

    if (typeof meta.runId !== 'string' || meta.runId.length === 0 || parsed.runId !== meta.runId) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'RUN_ID_MISSING_OR_MISMATCH' };
    }

    if (meta.inputStatus !== 'VALID') {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_SAVED_INPUT_STATUS' };
    }

    if (meta.analysisStatus !== 'COMPLETED' && meta.analysisStatus !== 'PARTIAL') {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_SAVED_ANALYSIS_STATUS' };
    }

    if (!isNonNegativeInteger(meta.analyzerCount) || meta.analyzerCount <= 0) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_ANALYZER_COUNT' };
    }

    if (!isNonNegativeInteger(meta.completedAnalyzerCount)) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_COMPLETED_ANALYZER_COUNT' };
    }

    if (
        !Array.isArray(meta.failedAnalyzers) ||
        !meta.failedAnalyzers.every((id: unknown) => typeof id === 'string' && id.length > 0)
    ) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_FAILED_ANALYZERS_LIST' };
    }

    const normalizedFailed = sortUniqueStringsUtf16(meta.failedAnalyzers as string[]);
    if (
        normalizedFailed.length !== meta.failedAnalyzers.length ||
        normalizedFailed.some((id, idx) => id !== (meta.failedAnalyzers as string[])[idx])
    ) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'FAILED_ANALYZERS_NOT_UNIQUE_OR_UNSORTED' };
    }

    if (meta.completedAnalyzerCount + meta.failedAnalyzers.length !== meta.analyzerCount) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'ANALYZER_SETTLEMENT_COUNT_MISMATCH' };
    }

    if (
        meta.analysisStatus === 'COMPLETED' &&
        (meta.failedAnalyzers.length !== 0 || meta.completedAnalyzerCount !== meta.analyzerCount)
    ) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'COMPLETED_STATUS_CONTRADICTION' };
    }

    if (
        meta.analysisStatus === 'PARTIAL' &&
        (meta.failedAnalyzers.length === 0 ||
            meta.failedAnalyzers.length >= meta.analyzerCount ||
            meta.completedAnalyzerCount <= 0)
    ) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'PARTIAL_STATUS_CONTRADICTION' };
    }

    if (
        !isNonNegativeInteger(meta.rawInputNodeCount) ||
        meta.rawInputNodeCount <= 0 ||
        !isNonNegativeInteger(meta.rawInputEdgeCount) ||
        !isNonNegativeInteger(meta.rawInputClusterCount) ||
        !isNonNegativeInteger(meta.effectiveNodeCount) ||
        meta.effectiveNodeCount <= 0 ||
        !isNonNegativeInteger(meta.effectiveEdgeCount) ||
        !isNonNegativeInteger(meta.effectiveClusterCount) ||
        (meta.postVisibilityNodeCount !== undefined && !isNonNegativeInteger(meta.postVisibilityNodeCount)) ||
        typeof meta.timestamp !== 'number' ||
        !Number.isFinite(meta.timestamp)
    ) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_SAVED_EXECUTION_COUNTS_OR_TIMESTAMP' };
    }

    if (parsed.scopeMode !== 'FULL_PROJECT' && parsed.scopeMode !== 'SELECTED_CLUSTER') {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_SCOPE_MODE' };
    }

    if (!isValidProjectSnapshotIdentity(parsed.projectSnapshotIdentity)) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_PROJECT_SNAPSHOT_IDENTITY' };
    }

    if (!isValidAnalysisInputIdentity(parsed.analysisInputIdentity)) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_ANALYSIS_INPUT_IDENTITY' };
    }

    const aId = parsed.analysisInputIdentity;
    if (
        aId.effectiveNodeCount !== meta.effectiveNodeCount ||
        aId.effectiveEdgeCount !== meta.effectiveEdgeCount ||
        aId.effectiveClusterCount !== meta.effectiveClusterCount
    ) {
        return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'ANALYSIS_IDENTITY_COUNT_MISMATCH' };
    }

    if (schemaVersion === 2) {
        if (
            aId.canonicalHashVersion !== 2 ||
            typeof aId.filterPolicyVersion !== 'string' ||
            aId.filterPolicyVersion.length === 0 ||
            typeof aId.classificationContractVersion !== 'string' ||
            aId.classificationContractVersion.length === 0 ||
            aId.hasAggregateNodes !== false
        ) {
            return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_V2_ANALYSIS_INPUT_IDENTITY' };
        }

        const reqScope = parsed.requestedScope;
        if (
            !isPlainObject(reqScope) ||
            (reqScope.requestedMode !== 'FULL_PROJECT' && reqScope.requestedMode !== 'SELECTED_CLUSTER') ||
            (reqScope.effectiveScopeMode !== 'FULL_PROJECT' && reqScope.effectiveScopeMode !== 'SELECTED_CLUSTER') ||
            (reqScope.selectionSource !== 'TRUSTED_DOM_EVENT' &&
                reqScope.selectionSource !== 'DEFAULT_FULL_PROJECT' &&
                reqScope.selectionSource !== 'API_CALL') ||
            !Array.isArray(reqScope.requestedClusterIds) ||
            !reqScope.requestedClusterIds.every((id: unknown) => typeof id === 'string') ||
            reqScope.effectiveScopeMode !== parsed.scopeMode
        ) {
            return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_V2_REQUESTED_SCOPE' };
        }

        const effPop = parsed.effectiveAnalysisPopulation;
        if (
            !isPlainObject(effPop) ||
            !isNonNegativeInteger(effPop.rawSsotNodeCount) ||
            !isNonNegativeInteger(effPop.rawSsotEdgeCount) ||
            !isNonNegativeInteger(effPop.rawSsotClusterCount) ||
            !isNonNegativeInteger(effPop.effectiveNodeCount) ||
            !isNonNegativeInteger(effPop.effectiveEdgeCount) ||
            !isNonNegativeInteger(effPop.outOfScopeBoundaryEdgeCount) ||
            !isNonNegativeInteger(effPop.policyExcludedNodeCount) ||
            !isNonNegativeInteger(effPop.policyExcludedEdgeCount) ||
            !isNonNegativeInteger(effPop.classificationExcludedNodeCount) ||
            !isNonNegativeInteger(effPop.classificationExcludedEdgeCount) ||
            !isNonNegativeInteger(effPop.bothOutOfScopeEdgeCount) ||
            !isNonNegativeInteger(effPop.totalSelectableClusterCount) ||
            !isNonNegativeInteger(effPop.effectiveScopeClusterCount) ||
            !isNonNegativeInteger(effPop.clustersWithEffectiveNodesCount) ||
            !Array.isArray(effPop.effectiveScopeClusterIds) ||
            !effPop.effectiveScopeClusterIds.every((id: unknown) => typeof id === 'string') ||
            !Array.isArray(effPop.filterPoliciesApplied) ||
            !effPop.filterPoliciesApplied.every((p: unknown) => typeof p === 'string') ||
            typeof effPop.filterPolicyVersion !== 'string' ||
            effPop.filterPolicyVersion !== aId.filterPolicyVersion ||
            typeof effPop.classificationContractVersion !== 'string' ||
            effPop.classificationContractVersion !== aId.classificationContractVersion ||
            effPop.effectiveNodeCount !== meta.effectiveNodeCount ||
            effPop.effectiveEdgeCount !== meta.effectiveEdgeCount
        ) {
            return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_V2_EFFECTIVE_POPULATION' };
        }

        const edgeAcct = parsed.edgeIdAccounting;
        if (
            !isPlainObject(edgeAcct) ||
            !isNonNegativeInteger(edgeAcct.rawEdgeCount) ||
            !isNonNegativeInteger(edgeAcct.internalEdgeCount) ||
            !isNonNegativeInteger(edgeAcct.outOfScopeBoundaryEdgeCount) ||
            !isNonNegativeInteger(edgeAcct.policyExcludedEdgeCount) ||
            !isNonNegativeInteger(edgeAcct.classificationExcludedEdgeCount) ||
            !isNonNegativeInteger(edgeAcct.bothOutOfScopeEdgeCount) ||
            !isNonNegativeInteger(edgeAcct.accountedTotal) ||
            !isNonNegativeInteger(edgeAcct.unexplainedDropCount) ||
            edgeAcct.unexplainedDropCount !== 0 ||
            edgeAcct.internalEdgeCount +
                edgeAcct.outOfScopeBoundaryEdgeCount +
                edgeAcct.policyExcludedEdgeCount +
                edgeAcct.classificationExcludedEdgeCount +
                edgeAcct.bothOutOfScopeEdgeCount !==
                edgeAcct.rawEdgeCount ||
            edgeAcct.accountedTotal !== edgeAcct.rawEdgeCount ||
            edgeAcct.internalEdgeCount !== meta.effectiveEdgeCount
        ) {
            return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_V2_EDGE_ID_ACCOUNTING' };
        }

        const display = parsed.derivedDisplay;
        if (
            !isPlainObject(display) ||
            (display.scopeLabel !== 'FULL_PROJECT' &&
                display.scopeLabel !== 'SELECTED_CLUSTER' &&
                display.scopeLabel !== 'SELECTED_CLUSTERS') ||
            typeof display.targetSummary !== 'string' ||
            display.targetSummary.length === 0
        ) {
            return { trustStatus: 'MISSING_OR_CORRUPT', reason: 'INVALID_V2_DERIVED_DISPLAY' };
        }

        return {
            trustStatus: 'CONTRACT_VALIDATED',
            evidenceSchemaVersion: 2,
            canonicalContractAvailable: true,
            savedExecutionMeta: meta as unknown as SavedExecutionMeta,
            savedProjectSnapshotIdentity: parsed.projectSnapshotIdentity,
            savedAnalysisInputIdentity: parsed.analysisInputIdentity,
            savedRunId: parsed.runId as string,
            savedScopeMode: parsed.scopeMode,
            savedRequestedScope: reqScope as unknown as RequestedScopeRecord,
            savedEffectiveAnalysisPopulation: effPop as unknown as EffectiveAnalysisPopulationRecord,
            savedEdgeIdAccounting: edgeAcct as unknown as EdgeIdAccounting,
            savedDerivedDisplay: display as unknown as DerivedScopeDisplay
        };
    }

    return {
        trustStatus: 'CONTRACT_VALIDATED',
        evidenceSchemaVersion: 1,
        canonicalContractAvailable: false,
        savedExecutionMeta: meta as unknown as SavedExecutionMeta,
        savedProjectSnapshotIdentity: parsed.projectSnapshotIdentity,
        savedAnalysisInputIdentity: parsed.analysisInputIdentity,
        savedRunId: parsed.runId as string,
        savedScopeMode: parsed.scopeMode
    };
}

export function evaluateEvidenceTrustFromString(
    rawJsonStr: string | null | undefined
): { evaluation: EvidenceTrustEvaluation; parsed?: any } {
    if (typeof rawJsonStr !== 'string' || rawJsonStr.trim().length === 0) {
        return {
            evaluation: { trustStatus: 'MISSING_OR_CORRUPT', reason: 'EMPTY_OR_MISSING_CONTENT' }
        };
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(rawJsonStr);
    } catch {
        return {
            evaluation: { trustStatus: 'MISSING_OR_CORRUPT', reason: 'JSON_PARSE_FAILED' }
        };
    }

    const evaluation = evaluateEvidenceTrust(parsed);
    return { evaluation, parsed };
}

export function evaluateSnapshotWarnings(params: {
    savedProjectSnapshotIdentity?: ProjectSnapshotIdentity;
    currentProjectSnapshotIdentity?: ProjectSnapshotIdentity;
    savedRunId?: string;
    expectedRunId?: string;
    savedAnalysisInputIdentity?: AnalysisInputIdentity;
    expectedAnalysisInputIdentity?: AnalysisInputIdentity;
}): SnapshotWarning[] {
    const warnings: SnapshotWarning[] = [];

    if (
        params.savedProjectSnapshotIdentity?.projectStateSha256 &&
        params.currentProjectSnapshotIdentity?.projectStateSha256 &&
        params.savedProjectSnapshotIdentity.projectStateSha256 !==
            params.currentProjectSnapshotIdentity.projectStateSha256
    ) {
        warnings.push({
            code: 'SNAPSHOT_MISMATCH',
            message:
                `Saved evidence projectStateSha256 (${params.savedProjectSnapshotIdentity.projectStateSha256.slice(0, 12)}) ` +
                `differs from current project_state.json (${params.currentProjectSnapshotIdentity.projectStateSha256.slice(0, 12)}). ` +
                `O2/A5/Scope matching uses the current project_state.json, while A1/A2/A3/E2 metrics reflect the saved simulation evidence.`
        });
    }

    if (params.expectedRunId && params.savedRunId && params.expectedRunId !== params.savedRunId) {
        warnings.push({
            code: 'RUN_MISMATCH',
            message: `Expected runId (${params.expectedRunId}) differs from saved evidence runId (${params.savedRunId}).`
        });
    }

    if (
        params.savedAnalysisInputIdentity?.analysisGraphSha256 &&
        params.expectedAnalysisInputIdentity?.analysisGraphSha256 &&
        params.savedAnalysisInputIdentity.analysisGraphSha256 !==
            params.expectedAnalysisInputIdentity.analysisGraphSha256
    ) {
        warnings.push({
            code: 'ANALYSIS_INPUT_MISMATCH',
            message:
                `Expected analysisGraphSha256 (${params.expectedAnalysisInputIdentity.analysisGraphSha256.slice(0, 12)}) ` +
                `differs from saved evidence analysisGraphSha256 (${params.savedAnalysisInputIdentity.analysisGraphSha256.slice(0, 12)}).`
        });
    }

    return warnings;
}

export function isCurrentRunMetaUnusable(meta?: CurrentRunMeta): boolean {
    if (!meta) return false;
    if (meta.inputStatus !== 'VALID') return true;
    if (
        meta.analysisStatus === 'NOT_STARTED' ||
        meta.analysisStatus === 'FAILED' ||
        meta.analysisStatus === 'RUNNING'
    ) {
        return true;
    }
    if (meta.persistenceStatus !== 'SAVED') return true;
    return false;
}

export function formatCurrentRunInputStatusLabel(meta: CurrentRunMeta): string {
    if (meta.inputStatus === undefined) {
        return 'not finalized (aborted in filter stage after raw input validation)';
    }
    return meta.inputStatus;
}

export function buildIntegrityNoticeMarkdown(params: {
    currentRunMeta?: CurrentRunMeta;
    trustEvaluation?: EvidenceTrustEvaluation;
    warnings?: SnapshotWarning[];
    findingsCount?: number;
    projectSnapshotUnavailable?: boolean;
}): string | undefined {
    const lines: string[] = [];
    const {
        currentRunMeta,
        trustEvaluation,
        warnings = [],
        findingsCount = 0,
        projectSnapshotUnavailable = false
    } = params;

    if (currentRunMeta && isCurrentRunMetaUnusable(currentRunMeta)) {
        lines.push(`> **[INTEGRITY_NOTICE] Current Run Did Not Produce Usable Simulation Evidence**`);
        lines.push(`> - **Run ID**: \`${currentRunMeta.runId}\``);
        lines.push(`> - **Raw Input Validated**: \`${currentRunMeta.rawInputValidated}\``);
        lines.push(`> - **Input Status**: \`${formatCurrentRunInputStatusLabel(currentRunMeta)}\``);
        lines.push(`> - **Analysis Status**: \`${currentRunMeta.analysisStatus}\``);
        lines.push(`> - **Persistence Status**: \`${currentRunMeta.persistenceStatus}\``);
        if (currentRunMeta.failureReason) {
            lines.push(`> - **Failure Reason**: \`${currentRunMeta.failureReason}\``);
        }
        lines.push(
            `> - **Evidence Isolation**: Previously persisted \`simulation_evidence.json\` (if any) was preserved untouched on disk and was NOT reused for this report.`
        );
        if (projectSnapshotUnavailable) {
            lines.push(
                `> **[WARN] PROJECT_SNAPSHOT_UNAVAILABLE**: Raw \`project_state.json\` could not be loaded; ` +
                    `\`O2\`/\`A5\` structural analysis and Scope exclusion file matching were skipped rather than substituting the filtered analysis graph.`
            );
        }
        return lines.join('\n');
    }

    if (currentRunMeta?.durabilityUnconfirmed) {
        lines.push(
            `> **[INFO] COMMITTED_DURABILITY_UNCONFIRMED**: Evidence file replacement completed (\`SAVED\`), ` +
                `but parent directory \`fsync\` could not be confirmed.`
        );
    }

    if (projectSnapshotUnavailable) {
        lines.push(
            `> **[WARN] PROJECT_SNAPSHOT_UNAVAILABLE**: Raw \`project_state.json\` could not be loaded; ` +
                `\`O2\`/\`A5\` structural analysis and Scope exclusion file matching were skipped rather than substituting the filtered analysis graph.`
        );
    }

    if (trustEvaluation?.trustStatus === 'CONTRACT_VALIDATED' && trustEvaluation.savedExecutionMeta) {
        const meta = trustEvaluation.savedExecutionMeta;
        if (meta.analysisStatus === 'PARTIAL') {
            lines.push(
                `> **[INCOMPLETE_ANALYSIS: PARTIAL]** Simulation analysis finished with partial analyzer failures ` +
                    `(${meta.completedAnalyzerCount}/${meta.analyzerCount} analyzers completed; failed: ${meta.failedAnalyzers.join(', ')}).`
            );
        }
    } else if (trustEvaluation?.trustStatus === 'LEGACY_UNVERIFIED') {
        if (findingsCount === 0) {
            lines.push(
                `> **[UNVERIFIED_LEGACY_EMPTY]** Loaded legacy \`simulation_evidence.json\` without \`executionMeta\` and \`findings.length === 0\`. ` +
                    `Cannot distinguish a verified empty result from an empty-input or failed legacy run.`
            );
        } else {
            lines.push(
                `> **[LEGACY_UNVERIFIED]** Loaded legacy \`simulation_evidence.json\` without \`executionMeta\`; execution contract verification could not be performed.`
            );
        }
    }

    for (const w of warnings) {
        lines.push(`> **[WARN] ${w.code}**: ${w.message}`);
    }

    if (trustEvaluation?.savedScopeMode === 'SELECTED_CLUSTER') {
        lines.push(
            `> **[INFO] Scope Mode: \`SELECTED_CLUSTER\`** — Structural detectors \`O2\`/\`A5\`/Scope matching evaluate the raw \`project_state.json\`, ` +
                `while \`A1\`/\`A2\`/\`A3\`/\`E2\` reflect the selected-cluster filtered analysis graph (normal scope distinction).`
        );
    }

    return lines.length > 0 ? lines.join('\n') : undefined;
}
