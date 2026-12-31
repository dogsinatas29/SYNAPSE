import { createHash } from 'crypto';
import { Cluster, Edge, Node } from '../../types/schema';
import { isBuildOrPackagingAsset } from '../../utils/exclusionRules';
import { classifyRawNode } from './AxisANodeClassificationContract';
import { normalizeWorkspaceFilePath } from './AxisASemanticsContract';
import { PlatformHeaderPolicy } from './PlatformHeaderPolicy';
import { ArchitectureHeaderPolicy } from './ArchitectureHeaderPolicy';
import {
    AnalysisInputIdentity,
    ClassificationExcludedEdgeReason,
    ClassificationExcludedNodeReason,
    ClusterPopulationBreakdown,
    DerivedScopeDisplay,
    EdgeIdAccounting,
    EffectiveAnalysisPopulationRecord,
    EmptyScopeClusterBreakdown,
    PolicyExcludedEdgeReason,
    PolicyExcludedNodeReason,
    RequestedScopeRecord,
    ScopeMode,
    UserSelectionEvidence,
    VerifiedSelectionSource,
    compareUtf16CodeUnits,
    sortUniqueStringsUtf16,
    validateAndNormalizeRawInput
} from '../reporting/SimulationIntegrityContract';

export const CANONICAL_FILTER_POLICY_VERSION = 'p0-canonical-v1.0.0' as const;
export const CANONICAL_CLASSIFICATION_CONTRACT_VERSION = 'axis-a-node-v1' as const;
export const CANONICAL_HASH_VERSION = 2 as const;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    readonly [key: string]: JsonValue | undefined;
}
export type JsonArray = ReadonlyArray<JsonValue>;

export type CanonicalNodeRecord = Readonly<Node & Record<string, unknown>>;
export type CanonicalEdgeRecord = Readonly<Edge & Record<string, unknown>>;
export type CanonicalClusterRecord = Readonly<Cluster & Record<string, unknown>>;

export interface CanonicalAnalysisSnapshot {
    readonly nodes: ReadonlyArray<CanonicalNodeRecord>;
    readonly edges: ReadonlyArray<CanonicalEdgeRecord>;
    readonly clusters: ReadonlyArray<CanonicalClusterRecord>;
}

export interface ScopeSelectionRequest {
    readonly requestedMode: ScopeMode;
    readonly requestedClusterIds: ReadonlyArray<string>;
    readonly selectionSource: VerifiedSelectionSource;
    readonly selectionEvidence?: UserSelectionEvidence;
}

export type CanonicalFailureCode =
    | 'INVALID_RAW_INPUT'
    | 'EMPTY_RAW_INPUT'
    | 'INVALID_NON_JSON_VALUE'
    | 'DUPLICATE_NODE_ID'
    | 'MISSING_EDGE_ID'
    | 'DUPLICATE_EDGE_ID'
    | 'DUPLICATE_CLUSTER_ID'
    | 'DANGLING_EDGE_ENDPOINT'
    | 'NODE_PATH_FIELD_CONFLICT'
    | 'MISSING_TOP_LEVEL_FILE_PATH'
    | 'UNKNOWN_REQUESTED_CLUSTER_ID'
    | 'NON_SELECTABLE_SYSTEM_CLUSTER'
    | 'EMPTY_AFTER_FILTER'
    | 'EDGE_ACCOUNTING_RESIDUAL_NONZERO'
    | 'LOSSLESS_FIELD_PARITY_VIOLATION';

export interface CanonicalAnalysisInputOptions {
    readonly workspaceRoot: string;
    readonly scopeRequest?: ScopeSelectionRequest;
    readonly requireEdgeId?: boolean;
    readonly strictRealFileClassification?: boolean;
}

export interface CanonicalAnalysisBuildResult {
    readonly ok: boolean;
    readonly failureCode?: CanonicalFailureCode;
    readonly failureDetails?: ReadonlyArray<string>;
    readonly snapshot?: CanonicalAnalysisSnapshot;
    readonly outOfScopeBoundaryEdges?: ReadonlyArray<CanonicalEdgeRecord>;
    readonly analysisInputIdentity?: AnalysisInputIdentity;
    readonly requestedScope?: RequestedScopeRecord;
    readonly effectiveAnalysisPopulation?: EffectiveAnalysisPopulationRecord;
    readonly clusterBreakdown?: ClusterPopulationBreakdown;
    readonly edgeIdAccounting?: EdgeIdAccounting;
    readonly derivedDisplay?: DerivedScopeDisplay;
}

export type CanonicalPathResolutionResult =
    | { readonly ok: true; readonly skippedNonLocal: true; readonly normalizedPath: null }
    | { readonly ok: true; readonly skippedNonLocal: false; readonly normalizedPath: string }
    | {
          readonly ok: false;
          readonly code: 'NODE_PATH_FIELD_CONFLICT' | 'MISSING_TOP_LEVEL_FILE_PATH' | 'UNNORMALIZABLE_PATH';
          readonly detail: string;
      };

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/**
 * Single pure predicate partitioning raw clusters into selectable vs system/virtual
 * in one pass, guaranteeing selectable ∩ systemVirtual = ∅ and selectable ∪ systemVirtual = raw.
 */
export function isSystemVirtualCluster(cluster: { id?: unknown; type?: unknown } | null | undefined): boolean {
    if (!cluster || typeof cluster.id !== 'string') return true;
    const id = cluster.id;
    return (
        cluster.type === 'system' ||
        id === 'doc_shelf' ||
        id.startsWith('cluster_ghost') ||
        id.startsWith('sys_') ||
        id.startsWith('client::')
    );
}

/**
 * Validates that a value conforms strictly to the JSON data model:
 * rejects non-plain objects (Date/Map/Set/RegExp/Function/Symbol/BigInt/class instances),
 * circular references, sparse arrays, array-element undefined, and non-finite numbers.
 */
export function assertStrictJsonValue(value: unknown, pathLabel = '$', ancestors = new WeakSet<object>()): void {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
        return;
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new Error(`INVALID_NON_JSON_VALUE: non-finite number at ${pathLabel}`);
        }
        return;
    }
    if (typeof value === 'undefined') {
        throw new Error(`INVALID_NON_JSON_VALUE: undefined value at ${pathLabel}`);
    }
    if (typeof value !== 'object') {
        throw new Error(`INVALID_NON_JSON_VALUE: unsupported type ${typeof value} at ${pathLabel}`);
    }

    if (ancestors.has(value)) {
        throw new Error(`INVALID_NON_JSON_VALUE: circular reference at ${pathLabel}`);
    }
    ancestors.add(value);
    try {
        if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i++) {
                if (!(i in value)) {
                    throw new Error(`INVALID_NON_JSON_VALUE: sparse array hole at ${pathLabel}[${i}]`);
                }
                if (value[i] === undefined) {
                    throw new Error(`INVALID_NON_JSON_VALUE: undefined array element at ${pathLabel}[${i}]`);
                }
                assertStrictJsonValue(value[i], `${pathLabel}[${i}]`, ancestors);
            }
            return;
        }
        if (!isPlainObject(value)) {
            throw new Error(`INVALID_NON_JSON_VALUE: non-plain object at ${pathLabel}`);
        }
        for (const key of Object.keys(value)) {
            const propVal = value[key];
            if (propVal === undefined) {
                continue; // Object properties with undefined are omitted in JSON normalization
            }
            assertStrictJsonValue(propVal, `${pathLabel}.${key}`, ancestors);
        }
    } finally {
        ancestors.delete(value);
    }
}

/**
 * Losslessly deep-clones an entire JSON value (preserving all own enumerable fields,
 * including unenumerated/extension fields) after strict JSON validation.
 */
export function deepCloneJsonLossless<T>(value: T, pathLabel = '$'): T {
    assertStrictJsonValue(value, pathLabel);
    const cloneRec = (v: unknown): unknown => {
        if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
        if (typeof v === 'number') return Object.is(v, -0) ? 0 : v;
        if (Array.isArray(v)) {
            return v.map((item) => cloneRec(item));
        }
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(v as Record<string, unknown>)) {
            const prop = (v as Record<string, unknown>)[key];
            if (prop !== undefined) {
                out[key] = cloneRec(prop);
            }
        }
        return out;
    };
    return cloneRec(value) as T;
}

/**
 * Deterministic canonical JSON serializer:
 * - Sorts plain object keys lexicographically by UTF-16 code units.
 * - Omits object properties whose value is undefined.
 * - Preserves null literally.
 * - Normalizes -0 to 0 and rejects non-finite numbers / non-JSON values.
 * - Preserves original element order of all arrays (sorting is performed ONLY on
 *   explicitly declared order-insensitive top-level collections prior to serialization).
 */
export function canonicalJsonStringify(value: unknown, pathLabel = '$'): string {
    assertStrictJsonValue(value, pathLabel);
    const encode = (v: unknown): string => {
        if (v === null) return 'null';
        if (typeof v === 'boolean') return v ? 'true' : 'false';
        if (typeof v === 'number') {
            const normalized = Object.is(v, -0) ? 0 : v;
            return JSON.stringify(normalized);
        }
        if (typeof v === 'string') return JSON.stringify(v);
        if (Array.isArray(v)) {
            return '[' + v.map((el) => encode(el)).join(',') + ']';
        }
        const obj = v as Record<string, unknown>;
        const keys = Object.keys(obj)
            .filter((k) => obj[k] !== undefined)
            .sort(compareUtf16CodeUnits);
        const parts: string[] = [];
        for (const k of keys) {
            parts.push(`${JSON.stringify(k)}:${encode(obj[k])}`);
        }
        return '{' + parts.join(',') + '}';
    };
    return encode(value);
}

function deepFreezeValue<T>(value: T): T {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        if (Array.isArray(value)) {
            for (const item of value) {
                deepFreezeValue(item);
            }
        } else {
            for (const key of Object.keys(value as Record<string, unknown>)) {
                deepFreezeValue((value as Record<string, unknown>)[key]);
            }
        }
    }
    return value;
}

/**
 * Shared path resolution & conflict contract for CanonicalAnalysisInputBuilder,
 * BoundaryGraphBuilder, and SystemCoreDetector.
 *
 * Rules:
 * - Virtual URI / excluded non-local nodes (uriPrefix !== 'NONE' or excluded ghost/external/synthetic/symbol)
 *   are skipped as non-local.
 * - Local real-file candidates (uriPrefix === 'NONE' && confirmed && source|documentation, or local non-excluded file)
 *   MUST have a non-empty top-level `node.filePath` (no silent fallback to `data.file`).
 * - When both `node.filePath` and `node.data.file` exist on a local file candidate, their normalized paths
 *   MUST match exactly; mismatch returns `NODE_PATH_FIELD_CONFLICT` (never silently picks one).
 */
export function resolveCanonicalNodeFilePath(
    node: Record<string, unknown>,
    workspaceRoot?: string,
    strictRealFileClassification = true
): CanonicalPathResolutionResult {
    const cls = classifyRawNode(node as any);
    const { raw, derived } = cls.observation;

    if (
        derived.uriPrefix !== 'NONE' ||
        cls.observedCandidateKind === 'EXCLUDED_GHOST' ||
        cls.observedCandidateKind === 'EXCLUDED_EXTERNAL_PACKAGE' ||
        cls.observedCandidateKind === 'EXCLUDED_SYNTHETIC' ||
        cls.observedCandidateKind === 'EXCLUDED_NON_FILE_SYMBOL'
    ) {
        return { ok: true, skippedNonLocal: true, normalizedPath: null };
    }

    const isStrictRealCandidate =
        derived.uriPrefix === 'NONE' &&
        raw.observedStatus === 'confirmed' &&
        (raw.observedType === 'source' || raw.observedType === 'documentation');

    const isLegacyLocalFileCandidate =
        !strictRealFileClassification &&
        derived.uriPrefix === 'NONE' &&
        raw.observedStatus !== 'ghost' &&
        (raw.observedType === 'file' || raw.observedType === 'source' || raw.observedType === 'documentation');

    if (!isStrictRealCandidate && !isLegacyLocalFileCandidate) {
        return { ok: true, skippedNonLocal: true, normalizedPath: null };
    }

    if (!derived.hasFilePath || raw.rawFilePath === null) {
        return {
            ok: false,
            code: 'MISSING_TOP_LEVEL_FILE_PATH',
            detail: `node=${String(node.id ?? '')} missing top-level filePath (data.file=${String(raw.rawDataFile ?? 'null')})`
        };
    }

    const normFp = normalizeWorkspaceFilePath(raw.rawFilePath, workspaceRoot);
    if (!normFp.ok) {
        return {
            ok: false,
            code: 'UNNORMALIZABLE_PATH',
            detail: `node=${String(node.id ?? '')} unnormalizable filePath=${raw.rawFilePath}`
        };
    }

    if (derived.hasDataFile && raw.rawDataFile !== null) {
        const normDf = normalizeWorkspaceFilePath(raw.rawDataFile, workspaceRoot);
        if (!normDf.ok) {
            return {
                ok: false,
                code: 'NODE_PATH_FIELD_CONFLICT',
                detail: `node=${String(node.id ?? '')} filePath=${normFp.normalizedPath} vs unnormalizable data.file=${raw.rawDataFile}`
            };
        }
        if (normFp.normalizedPath !== normDf.normalizedPath) {
            return {
                ok: false,
                code: 'NODE_PATH_FIELD_CONFLICT',
                detail: `node=${String(node.id ?? '')} filePath=${normFp.normalizedPath} (raw=${raw.rawFilePath}) !== data.file=${normDf.normalizedPath} (raw=${raw.rawDataFile})`
            };
        }
    }

    return { ok: true, skippedNonLocal: false, normalizedPath: normFp.normalizedPath };
}

function sortNodesCanonical(nodes: ReadonlyArray<CanonicalNodeRecord>): CanonicalNodeRecord[] {
    const decorated = nodes.map((n) => ({
        item: n,
        id: String(n.id ?? ''),
        json: canonicalJsonStringify(n)
    }));
    decorated.sort((a, b) => compareUtf16CodeUnits(a.id, b.id) || compareUtf16CodeUnits(a.json, b.json));
    return decorated.map((d) => d.item);
}

function sortEdgesCanonical(edges: ReadonlyArray<CanonicalEdgeRecord>): CanonicalEdgeRecord[] {
    const decorated = edges.map((e) => ({
        item: e,
        id: typeof e.id === 'string' ? e.id : '',
        from: String(e.from ?? ''),
        to: String(e.to ?? ''),
        type: typeof e.type === 'string' ? e.type : '',
        provenance: typeof e.provenance === 'string' ? e.provenance : '',
        json: canonicalJsonStringify(e)
    }));
    decorated.sort(
        (a, b) =>
            compareUtf16CodeUnits(a.id, b.id) ||
            compareUtf16CodeUnits(a.from, b.from) ||
            compareUtf16CodeUnits(a.to, b.to) ||
            compareUtf16CodeUnits(a.type, b.type) ||
            compareUtf16CodeUnits(a.provenance, b.provenance) ||
            compareUtf16CodeUnits(a.json, b.json)
    );
    return decorated.map((d) => d.item);
}

function sortClustersCanonical(clusters: ReadonlyArray<CanonicalClusterRecord>): CanonicalClusterRecord[] {
    const decorated = clusters.map((c) => ({
        item: c,
        id: String(c.id ?? ''),
        json: canonicalJsonStringify(c)
    }));
    decorated.sort((a, b) => compareUtf16CodeUnits(a.id, b.id) || compareUtf16CodeUnits(a.json, b.json));
    return decorated.map((d) => d.item);
}

export interface CanonicalHashPayloadInput {
    readonly nodes: ReadonlyArray<CanonicalNodeRecord>;
    readonly edges: ReadonlyArray<CanonicalEdgeRecord>;
    readonly outOfScopeBoundaryEdges: ReadonlyArray<CanonicalEdgeRecord>;
    readonly clusters: ReadonlyArray<CanonicalClusterRecord>;
    readonly filterPoliciesApplied: ReadonlyArray<string>;
    readonly filterPolicyVersion: string;
    readonly classificationContractVersion: string;
    readonly requestedScope: {
        readonly requestedMode: ScopeMode;
        readonly requestedClusterIds: ReadonlyArray<string>;
        readonly effectiveScopeMode: ScopeMode;
    };
    readonly effectiveScopeClusterIds: ReadonlyArray<string>;
}

/**
 * Computes deterministic SHA-256 over the canonical normalized JSON semantic representation
 * (`canonicalHashVersion: 2`).
 * - Order-insensitive top-level collections (nodes, edges, outOfScopeBoundaryEdges, clusters,
 *   requestedClusterIds, effectiveScopeClusterIds) are sorted with deterministic tie-breakers.
 * - Order-sensitive arrays (filterPoliciesApplied and all nested JSON arrays) preserve exact order.
 * - Different normalized semantic values produce distinct hash inputs; digest inequality relies
 *   on SHA-256 collision resistance.
 */
export function computeCanonicalAnalysisInputSha256(input: CanonicalHashPayloadInput): string {
    const canonicalPayload = {
        canonicalHashVersion: CANONICAL_HASH_VERSION,
        filterPolicyVersion: input.filterPolicyVersion,
        classificationContractVersion: input.classificationContractVersion,
        filterPoliciesApplied: [...input.filterPoliciesApplied],
        requestedScope: {
            requestedMode: input.requestedScope.requestedMode,
            requestedClusterIds: sortUniqueStringsUtf16(input.requestedScope.requestedClusterIds),
            effectiveScopeMode: input.requestedScope.effectiveScopeMode
        },
        effectiveScopeClusterIds: sortUniqueStringsUtf16(input.effectiveScopeClusterIds),
        nodes: sortNodesCanonical(input.nodes),
        edges: sortEdgesCanonical(input.edges),
        outOfScopeBoundaryEdges: sortEdgesCanonical(input.outOfScopeBoundaryEdges),
        clusters: sortClustersCanonical(input.clusters)
    };
    const serialized = canonicalJsonStringify(canonicalPayload, '$canonicalHashPayload');
    return createHash('sha256').update(Buffer.from(serialized, 'utf8')).digest('hex');
}

function evaluateNodeClassification(
    node: Record<string, unknown>,
    strictRealFileClassification: boolean
): { included: boolean; excludedReason?: ClassificationExcludedNodeReason } {
    const cls = classifyRawNode(node as any);
    const kind = cls.observedCandidateKind;
    if (strictRealFileClassification) {
        if (kind === 'REAL_FILE') return { included: true };
        return { included: false, excludedReason: kind };
    }
    if (
        kind === 'EXCLUDED_GHOST' ||
        kind === 'EXCLUDED_EXTERNAL_PACKAGE' ||
        kind === 'EXCLUDED_SYNTHETIC' ||
        kind === 'EXCLUDED_NON_FILE_SYMBOL'
    ) {
        return { included: false, excludedReason: kind };
    }
    return { included: true };
}

function evaluateFilterBPolicy(node: Record<string, unknown>): PolicyExcludedNodeReason | null {
    const rawId = (typeof node.id === 'string' && node.id) || (typeof (node.data as any)?.file === 'string' ? (node.data as any).file : '');
    if (isBuildOrPackagingAsset(rawId)) return 'buildOrPackaging';
    if (PlatformHeaderPolicy.isPlatformHeader(rawId)) return 'platformHeader';
    if (ArchitectureHeaderPolicy.isArchitectureHeader(rawId)) return 'architectureHeader';
    return null;
}

export class CanonicalAnalysisInputBuilder {
    public static build(
        rawState: unknown,
        options: CanonicalAnalysisInputOptions
    ): CanonicalAnalysisBuildResult {
        const requireEdgeId = options.requireEdgeId !== false;
        const strictRealFileClassification = options.strictRealFileClassification !== false;

        // Step 1: Raw validation + strict JSON validation + full lossless deep clone
        const rawValidation = validateAndNormalizeRawInput(rawState);
        if (!rawValidation.valid) {
            return {
                ok: false,
                failureCode: 'INVALID_RAW_INPUT',
                failureDetails: [rawValidation.reason || 'INVALID_RAW_INPUT']
            };
        }
        if (rawValidation.inputStatus === 'EMPTY_RAW_INPUT') {
            return {
                ok: false,
                failureCode: 'EMPTY_RAW_INPUT',
                failureDetails: ['RAW_INPUT_HAS_ZERO_NODES']
            };
        }

        let clonedNodes: Record<string, unknown>[];
        let clonedEdges: Record<string, unknown>[];
        let clonedClusters: Record<string, unknown>[];
        try {
            clonedNodes = rawValidation.nodes.map((n, i) => deepCloneJsonLossless(n, `$.nodes[${i}]`));
            clonedEdges = rawValidation.edges.map((e, i) => deepCloneJsonLossless(e, `$.edges[${i}]`));
            clonedClusters = rawValidation.clusters.map((c, i) => deepCloneJsonLossless(c, `$.clusters[${i}]`));
        } catch (err: any) {
            return {
                ok: false,
                failureCode: 'INVALID_NON_JSON_VALUE',
                failureDetails: [err?.message || String(err)]
            };
        }

        // Step 2: Strict ID uniqueness (Nodes, Edges, Clusters)
        const rawNodeById = new Map<string, Record<string, unknown>>();
        const dupNodeIds: string[] = [];
        for (const n of clonedNodes) {
            const id = n.id as string;
            if (rawNodeById.has(id)) {
                if (dupNodeIds.length < 10) dupNodeIds.push(id);
            } else {
                rawNodeById.set(id, n);
            }
        }
        if (dupNodeIds.length > 0) {
            return {
                ok: false,
                failureCode: 'DUPLICATE_NODE_ID',
                failureDetails: dupNodeIds
            };
        }

        const rawEdgeById = new Map<string, Record<string, unknown>>();
        const missingEdgeIdIndices: string[] = [];
        const dupEdgeIds: string[] = [];
        for (let i = 0; i < clonedEdges.length; i++) {
            const e = clonedEdges[i];
            const id = e.id;
            if (typeof id !== 'string' || id.length === 0) {
                if (requireEdgeId) {
                    if (missingEdgeIdIndices.length < 10) missingEdgeIdIndices.push(`index=${i}`);
                }
            } else {
                if (rawEdgeById.has(id)) {
                    if (dupEdgeIds.length < 10) dupEdgeIds.push(id);
                } else {
                    rawEdgeById.set(id, e);
                }
            }
        }
        if (missingEdgeIdIndices.length > 0) {
            return {
                ok: false,
                failureCode: 'MISSING_EDGE_ID',
                failureDetails: missingEdgeIdIndices
            };
        }
        if (dupEdgeIds.length > 0) {
            return {
                ok: false,
                failureCode: 'DUPLICATE_EDGE_ID',
                failureDetails: dupEdgeIds
            };
        }

        const rawClusterById = new Map<string, Record<string, unknown>>();
        const dupClusterIds: string[] = [];
        for (const c of clonedClusters) {
            const id = c.id as string;
            if (rawClusterById.has(id)) {
                if (dupClusterIds.length < 10) dupClusterIds.push(id);
            } else {
                rawClusterById.set(id, c);
            }
        }
        if (dupClusterIds.length > 0) {
            return {
                ok: false,
                failureCode: 'DUPLICATE_CLUSTER_ID',
                failureDetails: dupClusterIds
            };
        }

        // Step 3: filePath vs data.file contract on local non-URI file candidates
        const pathConflicts: string[] = [];
        const missingTopPaths: string[] = [];
        for (const n of clonedNodes) {
            const pRes = resolveCanonicalNodeFilePath(n, options.workspaceRoot, strictRealFileClassification);
            if (!pRes.ok) {
                if (pRes.code === 'NODE_PATH_FIELD_CONFLICT') {
                    if (pathConflicts.length < 10) pathConflicts.push(pRes.detail);
                } else if (pRes.code === 'MISSING_TOP_LEVEL_FILE_PATH') {
                    if (missingTopPaths.length < 10) missingTopPaths.push(pRes.detail);
                }
            }
        }
        if (pathConflicts.length > 0) {
            return {
                ok: false,
                failureCode: 'NODE_PATH_FIELD_CONFLICT',
                failureDetails: pathConflicts
            };
        }
        if (missingTopPaths.length > 0) {
            return {
                ok: false,
                failureCode: 'MISSING_TOP_LEVEL_FILE_PATH',
                failureDetails: missingTopPaths
            };
        }

        // Step 4: Single-pass cluster classification & Scope resolution
        const selectableClusterIds: string[] = [];
        const selectableClusterIdSet = new Set<string>();
        const systemVirtualClusterIdSet = new Set<string>();
        const childrenByParent = new Map<string, string[]>();

        for (const c of clonedClusters) {
            const cid = c.id as string;
            if (isSystemVirtualCluster(c as any)) {
                systemVirtualClusterIdSet.add(cid);
            } else {
                selectableClusterIds.push(cid);
                selectableClusterIdSet.add(cid);
                const pid = typeof c.parent_id === 'string' && c.parent_id.length > 0 ? c.parent_id : null;
                if (pid) {
                    let arr = childrenByParent.get(pid);
                    if (!arr) {
                        arr = [];
                        childrenByParent.set(pid, arr);
                    }
                    arr.push(cid);
                }
            }
        }
        const sortedSelectableClusterIds = sortUniqueStringsUtf16(selectableClusterIds);

        const scopeReq: ScopeSelectionRequest = options.scopeRequest ?? {
            requestedMode: 'FULL_PROJECT',
            requestedClusterIds: [],
            selectionSource: 'DEFAULT_FULL_PROJECT'
        };

        let normalizedRequestedRootIds: string[] = [];
        let effectiveScopeClusterIds: string[] = [];
        let effectiveScopeMode: ScopeMode = 'FULL_PROJECT';

        if (scopeReq.requestedMode === 'SELECTED_CLUSTER') {
            const uniqueReqIds = sortUniqueStringsUtf16(scopeReq.requestedClusterIds);
            if (uniqueReqIds.length === 0) {
                return {
                    ok: false,
                    failureCode: 'EMPTY_AFTER_FILTER',
                    failureDetails: ['SELECTED_CLUSTER_REQUEST_HAS_ZERO_CLUSTER_IDS']
                };
            }

            const unknownIds: string[] = [];
            const nonSelectableIds: string[] = [];
            for (const reqId of uniqueReqIds) {
                if (!rawClusterById.has(reqId)) {
                    unknownIds.push(reqId);
                } else if (systemVirtualClusterIdSet.has(reqId)) {
                    nonSelectableIds.push(reqId);
                }
            }
            if (unknownIds.length > 0) {
                return {
                    ok: false,
                    failureCode: 'UNKNOWN_REQUESTED_CLUSTER_ID',
                    failureDetails: unknownIds
                };
            }
            if (nonSelectableIds.length > 0) {
                return {
                    ok: false,
                    failureCode: 'NON_SELECTABLE_SYSTEM_CLUSTER',
                    failureDetails: nonSelectableIds
                };
            }

            // Expand descendants for each requested cluster
            const expandDescendants = (rootId: string): Set<string> => {
                const visited = new Set<string>([rootId]);
                const queue: string[] = [rootId];
                while (queue.length > 0) {
                    const cur = queue.shift()!;
                    const kids = childrenByParent.get(cur) || [];
                    for (const kid of kids) {
                        if (!visited.has(kid) && selectableClusterIdSet.has(kid)) {
                            visited.add(kid);
                            queue.push(kid);
                        }
                    }
                }
                return visited;
            };

            const closuresByReq = new Map<string, Set<string>>();
            const unionScopeSet = new Set<string>();
            for (const reqId of uniqueReqIds) {
                const closure = expandDescendants(reqId);
                closuresByReq.set(reqId, closure);
                for (const id of closure) unionScopeSet.add(id);
            }

            // Minimal root deduplication: drop any reqId strictly contained in another reqId's closure
            normalizedRequestedRootIds = uniqueReqIds.filter((reqId) => {
                for (const otherId of uniqueReqIds) {
                    if (otherId === reqId) continue;
                    const otherClosure = closuresByReq.get(otherId)!;
                    if (otherClosure.has(reqId)) {
                        return false;
                    }
                }
                return true;
            });

            effectiveScopeClusterIds = sortUniqueStringsUtf16(Array.from(unionScopeSet));

            // FULL_PROJECT determination strictly compares effectiveScopeClusterIds against allSelectableClusterIds
            const coversAllSelectable =
                sortedSelectableClusterIds.length > 0 &&
                effectiveScopeClusterIds.length === sortedSelectableClusterIds.length &&
                effectiveScopeClusterIds.every((id, idx) => id === sortedSelectableClusterIds[idx]);

            effectiveScopeMode = coversAllSelectable ? 'FULL_PROJECT' : 'SELECTED_CLUSTER';
        } else {
            normalizedRequestedRootIds = [];
            effectiveScopeClusterIds = [...sortedSelectableClusterIds];
            effectiveScopeMode = 'FULL_PROJECT';
        }

        const effectiveScopeClusterSet = new Set<string>(effectiveScopeClusterIds);
        const applyClusterFilter = effectiveScopeMode === 'SELECTED_CLUSTER';

        // Step 5: Node classification + Filter B + Scope cluster filter (no aggregate nodes, no UI heuristics)
        const classificationExcludedNodeIds = new Set<string>();
        const classificationReasonByNodeId = new Map<string, ClassificationExcludedNodeReason>();
        const classificationExcludedNodesByReason: Record<ClassificationExcludedNodeReason, number> = {
            EXCLUDED_GHOST: 0,
            EXCLUDED_EXTERNAL_PACKAGE: 0,
            EXCLUDED_SYNTHETIC: 0,
            EXCLUDED_NON_FILE_SYMBOL: 0,
            UNVERIFIED: 0
        };
        const policyExcludedNodeIds = new Set<string>();
        const policyReasonByNodeId = new Map<string, PolicyExcludedNodeReason>();
        const policyExcludedNodesByPolicy: Record<PolicyExcludedNodeReason, number> = {
            buildOrPackaging: 0,
            platformHeader: 0,
            architectureHeader: 0
        };
        const qualifiedAllScopeNodeIds = new Set<string>();
        const survivingNodes: CanonicalNodeRecord[] = [];
        const survivingNodeIds = new Set<string>();
        const outOfScopeQualifiedNodeIds = new Set<string>();
        const directRawNodeIdsByCluster = new Map<string, string[]>();

        for (const n of clonedNodes) {
            const id = n.id as string;
            const rawCid = typeof n.cluster_id === 'string' && n.cluster_id.length > 0 ? n.cluster_id : '';
            if (rawCid) {
                let arr = directRawNodeIdsByCluster.get(rawCid);
                if (!arr) {
                    arr = [];
                    directRawNodeIdsByCluster.set(rawCid, arr);
                }
                arr.push(id);
            }
            const clsEval = evaluateNodeClassification(n, strictRealFileClassification);
            if (!clsEval.included) {
                const reason = clsEval.excludedReason!;
                classificationExcludedNodeIds.add(id);
                classificationReasonByNodeId.set(id, reason);
                classificationExcludedNodesByReason[reason]++;
                continue;
            }
            const filterBPolicy = evaluateFilterBPolicy(n);
            if (filterBPolicy !== null) {
                policyExcludedNodeIds.add(id);
                policyReasonByNodeId.set(id, filterBPolicy);
                policyExcludedNodesByPolicy[filterBPolicy]++;
                continue;
            }
            qualifiedAllScopeNodeIds.add(id);

            if (!applyClusterFilter) {
                survivingNodes.push(n as CanonicalNodeRecord);
                survivingNodeIds.add(id);
            } else {
                const cid = typeof n.cluster_id === 'string' ? n.cluster_id : '';
                if (effectiveScopeClusterSet.has(cid)) {
                    survivingNodes.push(n as CanonicalNodeRecord);
                    survivingNodeIds.add(id);
                } else {
                    outOfScopeQualifiedNodeIds.add(id);
                }
            }
        }

        if (survivingNodes.length === 0) {
            return {
                ok: false,
                failureCode: 'EMPTY_AFTER_FILTER',
                failureDetails: ['ZERO_EFFECTIVE_NODES_AFTER_CANONICAL_FILTER']
            };
        }

        // Step 6: 5-set mutually-exclusive Edge ID partition (Priority 0 -> 1 -> 2 -> 3 -> 4 -> 5)
        const danglingEdges: string[] = [];
        let classificationExcludedEdgeCount = 0;
        const classificationExcludedEdgesByReason: Record<ClassificationExcludedEdgeReason, number> = {
            EXCLUDED_GHOST: 0,
            EXCLUDED_EXTERNAL_PACKAGE: 0,
            EXCLUDED_SYNTHETIC: 0,
            EXCLUDED_NON_FILE_SYMBOL: 0,
            UNVERIFIED: 0,
            MIXED_ENDPOINTS: 0
        };
        let policyExcludedEdgeCount = 0;
        const policyExcludedEdgesByPolicy: Record<PolicyExcludedEdgeReason, number> = {
            buildOrPackaging: 0,
            platformHeader: 0,
            architectureHeader: 0,
            mixedPolicies: 0
        };
        let bothOutOfScopeEdgeCount = 0;
        const internalEdges: CanonicalEdgeRecord[] = [];
        const outOfScopeBoundaryEdges: CanonicalEdgeRecord[] = [];
        const seenPartitionedEdgeIds = new Set<string>();
        let overlapDetected = false;

        for (const e of clonedEdges) {
            const from = e.from as string;
            const to = e.to as string;
            const eid = typeof e.id === 'string' ? e.id : '';

            // Priority 0: Dangling raw endpoint -> Fail-Closed
            if (!rawNodeById.has(from) || !rawNodeById.has(to)) {
                if (danglingEdges.length < 10) danglingEdges.push(`${eid || '<no-id>'}:${from}->${to}`);
                continue;
            }

            if (eid) {
                if (seenPartitionedEdgeIds.has(eid)) {
                    overlapDetected = true;
                } else {
                    seenPartitionedEdgeIds.add(eid);
                }
            }

            // Priority 1: Classification-excluded endpoint (reuses Step 5 classificationReasonByNodeId)
            if (classificationExcludedNodeIds.has(from) || classificationExcludedNodeIds.has(to)) {
                classificationExcludedEdgeCount++;
                const rFrom = classificationReasonByNodeId.get(from);
                const rTo = classificationReasonByNodeId.get(to);
                const edgeReason: ClassificationExcludedEdgeReason =
                    rFrom && rTo
                        ? (rFrom === rTo ? rFrom : 'MIXED_ENDPOINTS')
                        : (rFrom ?? rTo)!;
                classificationExcludedEdgesByReason[edgeReason]++;
                continue;
            }

            // Priority 2: Filter B policy-excluded endpoint (reuses Step 5 policyReasonByNodeId)
            if (policyExcludedNodeIds.has(from) || policyExcludedNodeIds.has(to)) {
                policyExcludedEdgeCount++;
                const pFrom = policyReasonByNodeId.get(from);
                const pTo = policyReasonByNodeId.get(to);
                const edgePolicy: PolicyExcludedEdgeReason =
                    pFrom && pTo
                        ? (pFrom === pTo ? pFrom : 'mixedPolicies')
                        : (pFrom ?? pTo)!;
                policyExcludedEdgesByPolicy[edgePolicy]++;
                continue;
            }

            const fromIn = survivingNodeIds.has(from);
            const toIn = survivingNodeIds.has(to);

            // Priority 3: Both endpoints in effective analysis population
            if (fromIn && toIn) {
                internalEdges.push(e as CanonicalEdgeRecord);
                continue;
            }

            // Priority 4: Exactly one endpoint in effective population, other in qualified out-of-scope population
            if (
                (fromIn && outOfScopeQualifiedNodeIds.has(to)) ||
                (toIn && outOfScopeQualifiedNodeIds.has(from))
            ) {
                outOfScopeBoundaryEdges.push(e as CanonicalEdgeRecord);
                continue;
            }

            // Priority 5: Both endpoints qualified but outside selected scope
            if (outOfScopeQualifiedNodeIds.has(from) && outOfScopeQualifiedNodeIds.has(to)) {
                bothOutOfScopeEdgeCount++;
                continue;
            }
        }

        if (danglingEdges.length > 0) {
            return {
                ok: false,
                failureCode: 'DANGLING_EDGE_ENDPOINT',
                failureDetails: danglingEdges
            };
        }

        const accountedTotal =
            internalEdges.length +
            outOfScopeBoundaryEdges.length +
            policyExcludedEdgeCount +
            classificationExcludedEdgeCount +
            bothOutOfScopeEdgeCount;
        const unexplainedDropCount = clonedEdges.length - accountedTotal;

        if (unexplainedDropCount !== 0 || overlapDetected) {
            return {
                ok: false,
                failureCode: 'EDGE_ACCOUNTING_RESIDUAL_NONZERO',
                failureDetails: [
                    `raw=${clonedEdges.length}, accounted=${accountedTotal}, residual=${unexplainedDropCount}, overlap=${overlapDetected}`
                ]
            };
        }

        // Lossless parity assertion: every surviving node and internal/boundary edge must match raw source deeply
        const rawSourceNodeById = new Map<string, Record<string, unknown>>();
        for (const rn of rawValidation.nodes) {
            rawSourceNodeById.set(rn.id, rn);
        }
        for (const sn of survivingNodes) {
            const orig = rawSourceNodeById.get(sn.id);
            if (!orig || canonicalJsonStringify(sn) !== canonicalJsonStringify(orig)) {
                return {
                    ok: false,
                    failureCode: 'LOSSLESS_FIELD_PARITY_VIOLATION',
                    failureDetails: [`node parity mismatch: ${sn.id}`]
                };
            }
        }
        if (requireEdgeId) {
            const rawSourceEdgeById = new Map<string, Record<string, unknown>>();
            for (const re of rawValidation.edges) {
                rawSourceEdgeById.set(re.id, re);
            }
            for (const se of [...internalEdges, ...outOfScopeBoundaryEdges]) {
                const orig = rawSourceEdgeById.get(se.id as string);
                if (
                    !orig ||
                    se.from !== orig.from ||
                    se.to !== orig.to ||
                    canonicalJsonStringify(se) !== canonicalJsonStringify(orig)
                ) {
                    return {
                        ok: false,
                        failureCode: 'LOSSLESS_FIELD_PARITY_VIOLATION',
                        failureDetails: [`edge parity mismatch: ${String(se.id)}`]
                    };
                }
            }
        }

        // Cluster breakdown metrics (strictly separating effectiveScopeClusterIds vs clustersWithEffectiveNodes)
        const clustersWithEffectiveNodesSet = new Set<string>();
        let nonSelectableRealFileCountIncluded = 0;
        for (const n of survivingNodes) {
            const cid = typeof n.cluster_id === 'string' && n.cluster_id.length > 0 ? n.cluster_id : '';
            if (cid) {
                clustersWithEffectiveNodesSet.add(cid);
                if (systemVirtualClusterIdSet.has(cid)) {
                    nonSelectableRealFileCountIncluded++;
                }
            }
        }
        const clustersWithEffectiveNodes = sortUniqueStringsUtf16(Array.from(clustersWithEffectiveNodesSet));
        let clustersWithEffectiveNodesSelectableCount = 0;
        let clustersWithEffectiveNodesNonSelectableCount = 0;
        for (const cid of clustersWithEffectiveNodes) {
            if (selectableClusterIdSet.has(cid)) {
                clustersWithEffectiveNodesSelectableCount++;
            } else {
                clustersWithEffectiveNodesNonSelectableCount++;
            }
        }

        // Preserve cluster objects matching effective scope (in FULL_PROJECT: all raw clusters; in SELECTED_CLUSTER: effectiveScopeClusterSet)
        const survivingClusters: CanonicalClusterRecord[] = applyClusterFilter
            ? (clonedClusters.filter((c) => effectiveScopeClusterSet.has(c.id as string)) as CanonicalClusterRecord[])
            : (clonedClusters as CanonicalClusterRecord[]);

        const filterPoliciesApplied: string[] = ['CANONICAL_SSOT_INPUT'];
        if (strictRealFileClassification) {
            filterPoliciesApplied.push('AXIS_A_REAL_FILE_CLASSIFICATION');
        }
        if (applyClusterFilter) {
            filterPoliciesApplied.push('SCOPE_CLUSTER_FILTER');
        }
        filterPoliciesApplied.push(
            'BUILD_OR_PACKAGING_ASSET',
            'PLATFORM_HEADER_POLICY',
            'ARCHITECTURE_HEADER_POLICY'
        );

        const requestedScope: RequestedScopeRecord = {
            requestedMode: scopeReq.requestedMode,
            selectionSource: scopeReq.selectionSource,
            ...(scopeReq.selectionEvidence ? { selectionEvidence: deepCloneJsonLossless(scopeReq.selectionEvidence) } : {}),
            requestedClusterIds: normalizedRequestedRootIds,
            effectiveScopeMode
        };

        const clusterBreakdown: ClusterPopulationBreakdown = {
            totalRawClusterCount: clonedClusters.length,
            totalSelectableClusterCount: sortedSelectableClusterIds.length,
            systemVirtualClusterCount: systemVirtualClusterIdSet.size,
            requestedClusterIds: normalizedRequestedRootIds,
            effectiveScopeClusterIds,
            clustersWithEffectiveNodes,
            clustersWithEffectiveNodesSelectableCount,
            clustersWithEffectiveNodesNonSelectableCount,
            nonSelectableRealFileCountIncluded
        };

        const edgeIdAccounting: EdgeIdAccounting = {
            rawEdgeCount: clonedEdges.length,
            internalEdgeCount: internalEdges.length,
            outOfScopeBoundaryEdgeCount: outOfScopeBoundaryEdges.length,
            policyExcludedEdgeCount,
            classificationExcludedEdgeCount,
            bothOutOfScopeEdgeCount,
            accountedTotal,
            unexplainedDropCount
        };

        // R5: Mutually-exclusive 3-way breakdown of selectable clusters in effective scope with 0 effective nodes
        const descendantEffectiveMemo = new Map<string, boolean>();
        const hasDescendantEffectiveNode = (cid: string, visiting = new Set<string>()): boolean => {
            const cached = descendantEffectiveMemo.get(cid);
            if (cached !== undefined) return cached;
            if (visiting.has(cid)) return false;
            visiting.add(cid);
            const kids = childrenByParent.get(cid) || [];
            let found = false;
            for (const kid of kids) {
                if (clustersWithEffectiveNodesSet.has(kid) || hasDescendantEffectiveNode(kid, visiting)) {
                    found = true;
                    break;
                }
            }
            visiting.delete(cid);
            descendantEffectiveMemo.set(cid, found);
            return found;
        };

        let excludedAllDirectMembers = 0;
        let containerOnlyWithEffectiveDescendants = 0;
        let emptyNoEffectiveContent = 0;
        let otherExcludedDirectMembers = 0;
        for (const cid of effectiveScopeClusterIds) {
            if (clustersWithEffectiveNodesSet.has(cid)) continue;
            const directIds = directRawNodeIdsByCluster.get(cid) || [];
            if (directIds.length > 0) {
                // Verify R5 contract: every direct raw node is accounted for by Classification or Filter B
                const allAccountedByClsOrFilterB = directIds.every(
                    (nid) => classificationExcludedNodeIds.has(nid) || policyExcludedNodeIds.has(nid)
                );
                if (allAccountedByClsOrFilterB) {
                    excludedAllDirectMembers++;
                } else {
                    otherExcludedDirectMembers++;
                }
            } else if (hasDescendantEffectiveNode(cid)) {
                containerOnlyWithEffectiveDescendants++;
            } else {
                emptyNoEffectiveContent++;
            }
        }
        const emptyScopeClusterBreakdown: EmptyScopeClusterBreakdown = {
            excludedAllDirectMembers,
            containerOnlyWithEffectiveDescendants,
            emptyNoEffectiveContent,
            ...(otherExcludedDirectMembers > 0 ? { otherExcludedDirectMembers } : {})
        };

        const effectiveAnalysisPopulation: EffectiveAnalysisPopulationRecord = {
            rawSsotNodeCount: clonedNodes.length,
            rawSsotEdgeCount: clonedEdges.length,
            rawSsotClusterCount: clonedClusters.length,
            classificationExcludedNodeCount: classificationExcludedNodeIds.size,
            policyExcludedNodeCount: policyExcludedNodeIds.size,
            effectiveNodeCount: survivingNodes.length,
            effectiveEdgeCount: internalEdges.length,
            outOfScopeBoundaryEdgeCount: outOfScopeBoundaryEdges.length,
            policyExcludedEdgeCount,
            classificationExcludedEdgeCount,
            bothOutOfScopeEdgeCount,
            unexplainedEdgeDropCount: unexplainedDropCount,
            totalSelectableClusterCount: sortedSelectableClusterIds.length,
            effectiveScopeClusterCount: effectiveScopeClusterIds.length,
            clustersWithEffectiveNodesCount: clustersWithEffectiveNodes.length,
            nonSelectableRealFileCountIncluded,
            effectiveScopeClusterIds,
            filterPoliciesApplied,
            filterPolicyVersion: CANONICAL_FILTER_POLICY_VERSION,
            classificationContractVersion: CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
            classificationExcludedNodesByReason: { ...classificationExcludedNodesByReason },
            classificationExcludedEdgesByReason: { ...classificationExcludedEdgesByReason },
            policyExcludedNodesByPolicy: { ...policyExcludedNodesByPolicy },
            policyExcludedEdgesByPolicy: { ...policyExcludedEdgesByPolicy },
            emptyScopeClusterBreakdown
        };

        // Derive display strings strictly from backend-validated execution scope (never from UI strings)
        let derivedDisplay: DerivedScopeDisplay;
        if (effectiveScopeMode === 'FULL_PROJECT') {
            derivedDisplay = {
                scopeLabel: 'FULL_PROJECT',
                targetSummary: `Project Root (${sortedSelectableClusterIds.length}/${sortedSelectableClusterIds.length} selectable clusters)`
            };
        } else {
            const labels = normalizedRequestedRootIds.map((cid) => {
                const c = rawClusterById.get(cid);
                const lbl = typeof c?.label === 'string' && c.label.trim().length > 0 ? c.label.trim() : null;
                return lbl && lbl !== cid ? `${cid} (${lbl})` : cid;
            });
            const shown = labels.slice(0, 5);
            const overflow = labels.length > 5 ? ` +${labels.length - 5} more` : '';
            derivedDisplay = {
                scopeLabel: normalizedRequestedRootIds.length === 1 ? 'SELECTED_CLUSTER' : 'SELECTED_CLUSTERS',
                targetSummary: `${shown.join(', ')}${overflow} (${effectiveScopeClusterIds.length}/${sortedSelectableClusterIds.length} selectable clusters)`
            };
        }

        // Step 7: Freeze & compute canonicalHashVersion: 2 SHA-256
        const snapshot: CanonicalAnalysisSnapshot = deepFreezeValue({
            nodes: survivingNodes,
            edges: internalEdges,
            clusters: survivingClusters
        });
        const frozenBoundaryEdges: ReadonlyArray<CanonicalEdgeRecord> = deepFreezeValue(outOfScopeBoundaryEdges);

        const analysisGraphSha256 = computeCanonicalAnalysisInputSha256({
            nodes: snapshot.nodes,
            edges: snapshot.edges,
            outOfScopeBoundaryEdges: frozenBoundaryEdges,
            clusters: snapshot.clusters,
            filterPoliciesApplied,
            filterPolicyVersion: CANONICAL_FILTER_POLICY_VERSION,
            classificationContractVersion: CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
            requestedScope: {
                requestedMode: requestedScope.requestedMode,
                requestedClusterIds: requestedScope.requestedClusterIds,
                effectiveScopeMode: requestedScope.effectiveScopeMode
            },
            effectiveScopeClusterIds
        });

        const analysisInputIdentity: AnalysisInputIdentity = {
            analysisGraphSha256,
            effectiveNodeCount: snapshot.nodes.length,
            effectiveEdgeCount: snapshot.edges.length,
            effectiveClusterCount: snapshot.clusters.length,
            hasAggregateNodes: false,
            filterPoliciesApplied: [...filterPoliciesApplied],
            canonicalHashVersion: CANONICAL_HASH_VERSION,
            filterPolicyVersion: CANONICAL_FILTER_POLICY_VERSION,
            classificationContractVersion: CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
            outOfScopeBoundaryEdgeCount: frozenBoundaryEdges.length
        };

        return {
            ok: true,
            snapshot,
            outOfScopeBoundaryEdges: frozenBoundaryEdges,
            analysisInputIdentity,
            requestedScope,
            effectiveAnalysisPopulation,
            clusterBreakdown,
            edgeIdAccounting,
            derivedDisplay
        };
    }
}

// -----------------------------------------------------------------------------
// P0-D-A Selection Snapshot & Ledger Verification Contract (Pure Reference)
// -----------------------------------------------------------------------------

export interface BoundSelectionSnapshot {
    readonly clusterId: string | null;
    readonly primaryNodeId: string | null;
    readonly nodeIds: ReadonlyArray<string>;
    readonly taggedKeys: ReadonlyArray<string>;
}

export interface SelectionLedgerState {
    readonly state: 'CLEAR' | 'ACTIVE' | 'UNTRUSTED_PROGRAMMATIC' | 'INVALIDATED';
    readonly isTrusted: boolean;
    readonly origin: 'CANVAS_CLUSTER_CLICK' | 'CANVAS_NODE_CLICK' | 'CANVAS_BOX_SELECT' | 'NONE';
    readonly domEventType: 'click' | 'mousedown' | 'mouseup' | 'pointerdown' | 'pointerup' | null;
    readonly mutationId: number;
    readonly eventTimestamp: number | null;
    readonly boundSelection: BoundSelectionSnapshot | null;
}

export interface CurrentSelectionSnapshot {
    readonly clusterId: string | null;
    readonly primaryNodeId: string | null;
    readonly nodeIds: ReadonlyArray<string>;
    readonly taggedKeys: ReadonlyArray<string>;
    readonly hasInvalidClusterSelection: boolean;
    readonly hasInvalidPrimaryNodeSelection: boolean;
    readonly hasInvalidSelectedNodesContainer: boolean;
    readonly hasInvalidSelectedNodeEntry: boolean;
    readonly hasDuplicateSelectedNodeId: boolean;
    readonly hasAnySelectionCorruption: boolean;
    readonly corruptionReasons: ReadonlyArray<string>;
    readonly hasAnySelection: boolean;
}

export type SelectionEvaluationResult =
    | { readonly ok: true; readonly request: ScopeSelectionRequest }
    | {
          readonly ok: false;
          readonly code:
              | 'INVALID_CORRUPT_SELECTION_STATE'
              | 'CONFLICTING_CLUSTER_AND_NODE_SELECTION'
              | 'PRIMARY_NODE_NOT_IN_SELECTED_SET'
              | 'STALE_OR_UNTRUSTED_SELECTION'
              | 'UNMAPPABLE_NODE_SELECTION_TO_CLUSTER'
              | 'NON_SELECTABLE_SYSTEM_CLUSTER';
          readonly reasons: ReadonlyArray<string>;
      };

function parseClusterId3State(value: unknown): { id: string | null; invalid: boolean } {
    if (value === null || value === undefined) return { id: null, invalid: false };
    if (typeof value === 'string' && value.trim().length > 0) return { id: value, invalid: false };
    return { id: null, invalid: true };
}

function parseNodeId3State(value: unknown): { id: string | null; invalid: boolean } {
    if (value === null || value === undefined) return { id: null, invalid: false };
    if (typeof value === 'string' && value.trim().length > 0) return { id: value, invalid: false };
    if (
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof (value as any).id === 'string' &&
        (value as any).id.trim().length > 0
    ) {
        return { id: (value as any).id, invalid: false };
    }
    return { id: null, invalid: true };
}

export function buildTaggedSelectionKeys(
    clusterId: string | null,
    primaryNodeId: string | null,
    nodeIds: ReadonlyArray<string>
): string[] {
    const keys: string[] = [];
    if (clusterId !== null) keys.push(`cluster:${clusterId}`);
    if (primaryNodeId !== null) keys.push(`primary_node:${primaryNodeId}`);
    for (const nid of nodeIds) {
        keys.push(`node:${nid}`);
    }
    return sortUniqueStringsUtf16(keys);
}

export function captureCurrentSelectionSnapshot(state: {
    selectedClusterId?: unknown;
    selectedNode?: unknown;
    selectedNodes?: unknown;
}): CurrentSelectionSnapshot {
    const clusterRes = parseClusterId3State(state.selectedClusterId);
    const primaryRes = parseNodeId3State(state.selectedNode);

    let hasInvalidSelectedNodesContainer = false;
    let hasInvalidSelectedNodeEntry = false;
    let hasDuplicateSelectedNodeId = false;
    const seenNodeIds = new Set<string>();
    const rawNodeIds: string[] = [];

    if (state.selectedNodes !== null && state.selectedNodes !== undefined) {
        if (!(state.selectedNodes instanceof Set)) {
            hasInvalidSelectedNodesContainer = true;
        } else {
            for (const entry of state.selectedNodes) {
                if (entry === null || entry === undefined) {
                    hasInvalidSelectedNodeEntry = true;
                    continue;
                }
                const parsed = parseNodeId3State(entry);
                if (parsed.invalid || parsed.id === null) {
                    hasInvalidSelectedNodeEntry = true;
                    continue;
                }
                if (seenNodeIds.has(parsed.id)) {
                    hasDuplicateSelectedNodeId = true;
                    continue;
                }
                seenNodeIds.add(parsed.id);
                rawNodeIds.push(parsed.id);
            }
        }
    }

    const nodeIds = sortUniqueStringsUtf16(rawNodeIds);
    const taggedKeys = buildTaggedSelectionKeys(clusterRes.id, primaryRes.id, nodeIds);
    const corruptionReasons: string[] = [];
    if (clusterRes.invalid) corruptionReasons.push('INVALID_CLUSTER_SELECTION');
    if (primaryRes.invalid) corruptionReasons.push('INVALID_PRIMARY_NODE_SELECTION');
    if (hasInvalidSelectedNodesContainer) corruptionReasons.push('INVALID_SELECTED_NODES_CONTAINER');
    if (hasInvalidSelectedNodeEntry) corruptionReasons.push('INVALID_SELECTED_NODE_ENTRY');
    if (hasDuplicateSelectedNodeId) corruptionReasons.push('DUPLICATE_SELECTED_NODE_ID');

    const hasAnySelectionCorruption = corruptionReasons.length > 0;
    const hasAnySelection = clusterRes.id !== null || primaryRes.id !== null || nodeIds.length > 0;

    return {
        clusterId: clusterRes.id,
        primaryNodeId: primaryRes.id,
        nodeIds,
        taggedKeys,
        hasInvalidClusterSelection: clusterRes.invalid,
        hasInvalidPrimaryNodeSelection: primaryRes.invalid,
        hasInvalidSelectedNodesContainer,
        hasInvalidSelectedNodeEntry,
        hasDuplicateSelectedNodeId,
        hasAnySelectionCorruption,
        corruptionReasons,
        hasAnySelection
    };
}

function arraysEqualUtf16(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

export function evaluateSelectionToScopeRequest(params: {
    selectionState: { selectedClusterId?: unknown; selectedNode?: unknown; selectedNodes?: unknown };
    ledger: SelectionLedgerState;
    currentMutationSeq: number;
    nodesById?: ReadonlyMap<string, { id: string; cluster_id?: unknown }>;
    clustersById?: ReadonlyMap<string, { id: string; type?: unknown }>;
}): SelectionEvaluationResult {
    const snap = captureCurrentSelectionSnapshot(params.selectionState);

    // Step 0: Unconditional corruption Fail-Closed (independent of hasAnySelection and ledger.state)
    if (snap.hasAnySelectionCorruption) {
        return {
            ok: false,
            code: 'INVALID_CORRUPT_SELECTION_STATE',
            reasons: snap.corruptionReasons
        };
    }

    // Step 1: Strictly empty selection -> DEFAULT_FULL_PROJECT only when ledger.state === 'CLEAR'
    if (!snap.hasAnySelection) {
        if (params.ledger.state !== 'CLEAR') {
            return {
                ok: false,
                code: 'STALE_OR_UNTRUSTED_SELECTION',
                reasons: [`LEDGER_NOT_CLEARED_ON_EMPTY_SELECTION:${params.ledger.state}`]
            };
        }
        return {
            ok: true,
            request: {
                requestedMode: 'FULL_PROJECT',
                requestedClusterIds: [],
                selectionSource: 'DEFAULT_FULL_PROJECT'
            }
        };
    }

    // Step 2A: Forbidden state combinations (§2.1)
    if (snap.clusterId !== null && (snap.primaryNodeId !== null || snap.nodeIds.length > 0)) {
        return {
            ok: false,
            code: 'CONFLICTING_CLUSTER_AND_NODE_SELECTION',
            reasons: ['SIMULTANEOUS_CLUSTER_AND_NODE_SELECTION']
        };
    }
    if (snap.primaryNodeId !== null && !snap.nodeIds.includes(snap.primaryNodeId)) {
        return {
            ok: false,
            code: 'PRIMARY_NODE_NOT_IN_SELECTED_SET',
            reasons: [`PRIMARY_NODE_ORPHAN:${snap.primaryNodeId}`]
        };
    }

    // Step 2B: 7-step strict Ledger comparison (P0-D-A)
    const l = params.ledger;
    if (l.state !== 'ACTIVE') {
        return { ok: false, code: 'STALE_OR_UNTRUSTED_SELECTION', reasons: [`LEDGER_STATE_${l.state}`] };
    }
    if (l.isTrusted !== true) {
        return { ok: false, code: 'STALE_OR_UNTRUSTED_SELECTION', reasons: ['DOM_EVENT_NOT_TRUSTED'] };
    }
    if (l.mutationId !== params.currentMutationSeq) {
        return {
            ok: false,
            code: 'STALE_OR_UNTRUSTED_SELECTION',
            reasons: [`MUTATION_SEQ_MISMATCH:${l.mutationId}!=${params.currentMutationSeq}`]
        };
    }
    if (!l.boundSelection) {
        return { ok: false, code: 'STALE_OR_UNTRUSTED_SELECTION', reasons: ['LEDGER_BOUND_SELECTION_MISSING'] };
    }
    if (snap.clusterId !== l.boundSelection.clusterId) {
        return { ok: false, code: 'STALE_OR_UNTRUSTED_SELECTION', reasons: ['BOUND_CLUSTER_MISMATCH'] };
    }
    if (snap.primaryNodeId !== l.boundSelection.primaryNodeId) {
        return { ok: false, code: 'STALE_OR_UNTRUSTED_SELECTION', reasons: ['BOUND_PRIMARY_NODE_MISMATCH'] };
    }
    if (!arraysEqualUtf16(snap.nodeIds, l.boundSelection.nodeIds)) {
        return { ok: false, code: 'STALE_OR_UNTRUSTED_SELECTION', reasons: ['BOUND_NODE_IDS_MISMATCH'] };
    }
    if (!arraysEqualUtf16(snap.taggedKeys, l.boundSelection.taggedKeys)) {
        return { ok: false, code: 'STALE_OR_UNTRUSTED_SELECTION', reasons: ['BOUND_TAGGED_KEYS_MISMATCH'] };
    }

    // Step 3: Scope conversion (§2.2)
    let requestedClusterIds: string[];
    if (snap.clusterId !== null) {
        const cMeta = params.clustersById?.get(snap.clusterId);
        if (cMeta ? isSystemVirtualCluster(cMeta) : isSystemVirtualCluster({ id: snap.clusterId })) {
            return {
                ok: false,
                code: 'NON_SELECTABLE_SYSTEM_CLUSTER',
                reasons: [`SYSTEM_CLUSTER_SELECTED:${snap.clusterId}`]
            };
        }
        requestedClusterIds = [snap.clusterId];
    } else {
        const derivedClusters: string[] = [];
        for (const nid of snap.nodeIds) {
            const nodeMeta = params.nodesById?.get(nid);
            const cid =
                nodeMeta && typeof nodeMeta.cluster_id === 'string' && nodeMeta.cluster_id.trim().length > 0
                    ? nodeMeta.cluster_id
                    : null;
            if (!cid) {
                return {
                    ok: false,
                    code: 'UNMAPPABLE_NODE_SELECTION_TO_CLUSTER',
                    reasons: [`NODE_HAS_NO_CLUSTER:${nid}`]
                };
            }
            const cMeta = params.clustersById?.get(cid);
            if (cMeta ? isSystemVirtualCluster(cMeta) : isSystemVirtualCluster({ id: cid })) {
                return {
                    ok: false,
                    code: 'NON_SELECTABLE_SYSTEM_CLUSTER',
                    reasons: [`NODE_IN_SYSTEM_CLUSTER:${nid}->${cid}`]
                };
            }
            derivedClusters.push(cid);
        }
        requestedClusterIds = sortUniqueStringsUtf16(derivedClusters);
    }

    return {
        ok: true,
        request: {
            requestedMode: 'SELECTED_CLUSTER',
            requestedClusterIds,
            selectionSource: 'TRUSTED_DOM_EVENT',
            selectionEvidence: {
                origin: l.origin === 'NONE' ? 'CANVAS_NODE_CLICK' : l.origin,
                domEventType: l.domEventType || 'click',
                isTrusted: true,
                mutationId: l.mutationId,
                eventTimestamp: l.eventTimestamp ?? 0,
                boundClusterId: snap.clusterId,
                boundPrimaryNodeId: snap.primaryNodeId,
                boundNodeIds: [...snap.nodeIds],
                boundTaggedKeys: [...snap.taggedKeys]
            }
        }
    };
}
