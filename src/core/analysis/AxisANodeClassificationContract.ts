function compareUtf16(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

export interface RawNodeObservationInput {
    id?: unknown;
    status?: unknown;
    type?: unknown;
    filePath?: unknown;
    cluster_id?: unknown;
    data?: {
        file?: unknown;
        ghost_reason?: unknown;
        ghost_category?: unknown;
        ghost_classification?: unknown;
        [key: string]: unknown;
    } | null;
}

export type ObservedFieldState =
    | 'STRING'
    | 'EMPTY_STRING'
    | 'MISSING'
    | 'NON_STRING';

export type ObservedUriPrefix =
    | 'NONE'
    | 'GHOST_URI'
    | 'EXTERNAL_URI'
    | 'BUILTIN_URI'
    | 'OTHER_URI_SCHEME'
    | 'MISSING_OR_INVALID';

export type PathConsistencyState =
    | 'ALL_PRESENT_MATCH'
    | 'SINGLE_PATH_ONLY'
    | 'PATH_MISMATCH'
    | 'NO_PATH_PRESENT';

/**
 * Raw attributes extracted losslessly without trimming or case conversion.
 */
export interface RawNodeFieldObservations {
    rawId: string | null;
    idState: ObservedFieldState;
    observedStatus: string | null;
    statusState: ObservedFieldState;
    observedType: string | null;
    typeState: ObservedFieldState;
    rawFilePath: string | null;
    filePathState: ObservedFieldState;
    rawDataFile: string | null;
    dataFileState: ObservedFieldState;
    observedClusterId: string | null;
    clusterIdState: ObservedFieldState;
    rawGhostReason: string | null;
    ghostReasonState: ObservedFieldState;
    rawGhostCategory: string | null;
    ghostCategoryState: ObservedFieldState;
    rawGhostClassification: string | null;
    ghostClassificationState: ObservedFieldState;
}

/**
 * Deterministic observations derived strictly from raw node fields (non-policy).
 */
export interface DerivedNodeObservations {
    hasValidNonWhitespaceId: boolean;
    uriPrefix: ObservedUriPrefix;
    rawUriScheme: string | null;
    hasFilePath: boolean;
    hasDataFile: boolean;
    hasPathDelimiterOrDot: boolean;
    hasGhostMetadata: boolean;
    pathConsistency: PathConsistencyState;
    idEqualsFilePath: boolean | null;
    filePathEqualsDataFile: boolean | null;
    idEqualsDataFile: boolean | null;
    filesystemExistence: 'NOT_CHECKED';
    attributeTupleKey: string;
}

export interface RawNodeObservation {
    raw: RawNodeFieldObservations;
    derived: DerivedNodeObservations;
}

function observeStringField(value: unknown): { state: ObservedFieldState; value: string | null } {
    if (typeof value === 'string') {
        if (value.length === 0) {
            return { state: 'EMPTY_STRING', value: '' };
        }
        return { state: 'STRING', value };
    }
    if (value === undefined || value === null) {
        return { state: 'MISSING', value: null };
    }
    return { state: 'NON_STRING', value: null };
}

function isNonWhitespaceString(value: string | null, state: ObservedFieldState): boolean {
    return state === 'STRING' && value !== null && value.trim().length > 0;
}

function detectUriPrefix(
    idValue: string | null,
    hasValidNonWhitespaceId: boolean
): { uriPrefix: ObservedUriPrefix; rawUriScheme: string | null } {
    if (!hasValidNonWhitespaceId || idValue === null) {
        return { uriPrefix: 'MISSING_OR_INVALID', rawUriScheme: null };
    }
    if (idValue.startsWith('ghost://')) {
        return { uriPrefix: 'GHOST_URI', rawUriScheme: 'ghost://' };
    }
    if (idValue.startsWith('external://')) {
        return { uriPrefix: 'EXTERNAL_URI', rawUriScheme: 'external://' };
    }
    if (idValue.startsWith('builtin://')) {
        return { uriPrefix: 'BUILTIN_URI', rawUriScheme: 'builtin://' };
    }
    const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)/.exec(idValue);
    if (schemeMatch) {
        return { uriPrefix: 'OTHER_URI_SCHEME', rawUriScheme: schemeMatch[1] };
    }
    return { uriPrefix: 'NONE', rawUriScheme: null };
}

/**
 * Layer 1: Observes raw node attributes losslessly and computes derived non-policy fields.
 */
export function observeRawNodeAttributes(input: RawNodeObservationInput): RawNodeObservation {
    const safeInput = input && typeof input === 'object' ? input : {};
    const dataObj =
        safeInput.data && typeof safeInput.data === 'object' ? safeInput.data : null;

    const idObs = observeStringField(safeInput.id);
    const statusObs = observeStringField(safeInput.status);
    const typeObs = observeStringField(safeInput.type);
    const fpObs = observeStringField(safeInput.filePath);
    const dfObs = observeStringField(dataObj ? dataObj.file : undefined);
    const cidObs = observeStringField(safeInput.cluster_id);
    const grObs = observeStringField(dataObj ? dataObj.ghost_reason : undefined);
    const gcObs = observeStringField(dataObj ? dataObj.ghost_category : undefined);
    const gclObs = observeStringField(dataObj ? dataObj.ghost_classification : undefined);

    const hasValidNonWhitespaceId = isNonWhitespaceString(idObs.value, idObs.state);
    const { uriPrefix, rawUriScheme } = detectUriPrefix(idObs.value, hasValidNonWhitespaceId);

    const hasFilePath = isNonWhitespaceString(fpObs.value, fpObs.state);
    const hasDataFile = isNonWhitespaceString(dfObs.value, dfObs.state);
    const hasPathDelimiterOrDot =
        hasValidNonWhitespaceId &&
        idObs.value !== null &&
        (idObs.value.includes('/') || idObs.value.includes('\\') || idObs.value.includes('.'));

    const hasGhostMetadata =
        isNonWhitespaceString(grObs.value, grObs.state) ||
        isNonWhitespaceString(gcObs.value, gcObs.state) ||
        isNonWhitespaceString(gclObs.value, gclObs.state);

    const idPath = uriPrefix === 'NONE' && hasValidNonWhitespaceId ? idObs.value : null;
    const fpPath = hasFilePath ? fpObs.value : null;
    const dfPath = hasDataFile ? dfObs.value : null;

    const idEqualsFilePath = idPath !== null && fpPath !== null ? idPath === fpPath : null;
    const filePathEqualsDataFile = fpPath !== null && dfPath !== null ? fpPath === dfPath : null;
    const idEqualsDataFile = idPath !== null && dfPath !== null ? idPath === dfPath : null;

    const presentPaths: string[] = [];
    if (idPath !== null) presentPaths.push(idPath);
    if (fpPath !== null) presentPaths.push(fpPath);
    if (dfPath !== null) presentPaths.push(dfPath);

    let pathConsistency: PathConsistencyState;
    if (presentPaths.length === 0) {
        pathConsistency = 'NO_PATH_PRESENT';
    } else if (presentPaths.length === 1) {
        pathConsistency = 'SINGLE_PATH_ONLY';
    } else if (presentPaths.every(p => p === presentPaths[0])) {
        pathConsistency = 'ALL_PRESENT_MATCH';
    } else {
        pathConsistency = 'PATH_MISMATCH';
    }

    // Collision-free serialization of the 8 defined observation axes (not a unique identifier of full RawNodeObservation)
    const attributeTupleKey = JSON.stringify([
        uriPrefix,
        statusObs.state,
        statusObs.value,
        typeObs.state,
        typeObs.value,
        hasFilePath,
        hasDataFile,
        hasPathDelimiterOrDot
    ]);

    return {
        raw: {
            rawId: idObs.value,
            idState: idObs.state,
            observedStatus: statusObs.value,
            statusState: statusObs.state,
            observedType: typeObs.value,
            typeState: typeObs.state,
            rawFilePath: fpObs.value,
            filePathState: fpObs.state,
            rawDataFile: dfObs.value,
            dataFileState: dfObs.state,
            observedClusterId: cidObs.value,
            clusterIdState: cidObs.state,
            rawGhostReason: grObs.value,
            ghostReasonState: grObs.state,
            rawGhostCategory: gcObs.value,
            ghostCategoryState: gcObs.state,
            rawGhostClassification: gclObs.value,
            ghostClassificationState: gclObs.state
        },
        derived: {
            hasValidNonWhitespaceId,
            uriPrefix,
            rawUriScheme,
            hasFilePath,
            hasDataFile,
            hasPathDelimiterOrDot,
            hasGhostMetadata,
            pathConsistency,
            idEqualsFilePath,
            filePathEqualsDataFile,
            idEqualsDataFile,
            filesystemExistence: 'NOT_CHECKED',
            attributeTupleKey
        }
    };
}

export type NodeSemanticKind =
    | 'REAL_FILE'
    | 'EXCLUDED_GHOST'
    | 'EXCLUDED_EXTERNAL_PACKAGE'
    | 'EXCLUDED_SYNTHETIC'
    | 'EXCLUDED_NON_FILE_SYMBOL'
    | 'UNVERIFIED';

export type ConcreteSemanticKind = Exclude<NodeSemanticKind, 'UNVERIFIED'>;

export type SignalResolutionStatus =
    | 'UNAMBIGUOUS'
    | 'AMBIGUOUS_MULTI_SIGNAL'
    | 'CONTRADICTORY_SIGNALS'
    | 'INSUFFICIENT_SIGNAL';

export type PolicyDecisionStatus = 'PENDING_D3_POLICY';

export interface NodeSemanticClassificationResult {
    observation: RawNodeObservation;
    observedCandidateKind: NodeSemanticKind;
    signalResolution: SignalResolutionStatus;
    policyDecisionStatus: PolicyDecisionStatus;
    policyFinalizedKind: 'UNVERIFIED';
    candidateKinds: ConcreteSemanticKind[];
    reasons: string[];
    filesystemExistence: 'NOT_CHECKED';
}

/**
 * Layer 2: Independently evaluates non-exclusive semantic candidate signals without pre-deciding D3 policy.
 */
export function evaluateSemanticClassification(
    observation: RawNodeObservation
): NodeSemanticClassificationResult {
    const { raw, derived } = observation;
    const candidateSet = new Set<ConcreteSemanticKind>();
    const reasonSet = new Set<string>();

    // 1. EXCLUDED_EXTERNAL_PACKAGE (independent of ghost://)
    if (derived.uriPrefix === 'EXTERNAL_URI') {
        candidateSet.add('EXCLUDED_EXTERNAL_PACKAGE');
        reasonSet.add('SIGNAL_EXTERNAL_URI');
    }
    if (raw.observedType === 'external') {
        candidateSet.add('EXCLUDED_EXTERNAL_PACKAGE');
        reasonSet.add('SIGNAL_TYPE_EXTERNAL');
    }

    // 2. EXCLUDED_GHOST (independent of URI prefix; derived.hasGhostMetadata is NEVER used)
    if (derived.uriPrefix === 'GHOST_URI') {
        candidateSet.add('EXCLUDED_GHOST');
        reasonSet.add('SIGNAL_GHOST_URI');
    }
    if (raw.observedStatus === 'ghost') {
        candidateSet.add('EXCLUDED_GHOST');
        reasonSet.add('SIGNAL_STATUS_GHOST');
    }
    if (raw.observedType === 'ghost') {
        candidateSet.add('EXCLUDED_GHOST');
        reasonSet.add('SIGNAL_TYPE_GHOST');
    }

    // 3. EXCLUDED_SYNTHETIC
    if (derived.uriPrefix === 'BUILTIN_URI') {
        candidateSet.add('EXCLUDED_SYNTHETIC');
        reasonSet.add('SIGNAL_BUILTIN_URI');
    }
    if (raw.observedType === 'aggregate') {
        candidateSet.add('EXCLUDED_SYNTHETIC');
        reasonSet.add('SIGNAL_TYPE_AGGREGATE');
    }
    if (raw.observedType === 'synthetic') {
        candidateSet.add('EXCLUDED_SYNTHETIC');
        reasonSet.add('SIGNAL_TYPE_SYNTHETIC');
    }
    if (
        derived.hasValidNonWhitespaceId &&
        raw.rawId !== null &&
        (raw.rawId.startsWith('AGGREGATE_') || raw.rawId.startsWith('client::'))
    ) {
        candidateSet.add('EXCLUDED_SYNTHETIC');
        reasonSet.add('SIGNAL_SYNTHETIC_ID_PREFIX');
    }

    // 4. EXCLUDED_NON_FILE_SYMBOL (explicit type === 'symbol' only; missing path alone never infers symbol)
    if (raw.observedType === 'symbol') {
        candidateSet.add('EXCLUDED_NON_FILE_SYMBOL');
        reasonSet.add('SIGNAL_TYPE_SYMBOL');
    }

    // 5. REAL_FILE (attribute-based candidate; disk existence unchecked; documentation type kept independent)
    if (
        derived.uriPrefix === 'NONE' &&
        raw.observedStatus === 'confirmed' &&
        derived.hasFilePath &&
        (raw.observedType === 'source' || raw.observedType === 'documentation')
    ) {
        candidateSet.add('REAL_FILE');
        reasonSet.add('SIGNAL_CONFIRMED_LOCAL_FILE_CANDIDATE');
    }

    // Fixed C1 explicit contradictions
    const contradictions: string[] = [];
    if (derived.uriPrefix === 'GHOST_URI' && raw.observedStatus === 'confirmed') {
        contradictions.push('CONTRADICTION_GHOST_URI_WITH_CONFIRMED_STATUS');
    }
    if (raw.observedType === 'ghost' && raw.observedStatus === 'confirmed') {
        contradictions.push('CONTRADICTION_GHOST_TYPE_WITH_CONFIRMED_STATUS');
    }

    const candidateKinds = Array.from(candidateSet).sort(compareUtf16);
    let observedCandidateKind: NodeSemanticKind = 'UNVERIFIED';
    let signalResolution: SignalResolutionStatus;

    if (!derived.hasValidNonWhitespaceId) {
        signalResolution = 'INSUFFICIENT_SIGNAL';
        reasonSet.add('INVALID_OR_MISSING_ID');
    } else if (derived.uriPrefix === 'OTHER_URI_SCHEME') {
        signalResolution = 'INSUFFICIENT_SIGNAL';
        reasonSet.add('UNSUPPORTED_URI_SCHEME');
    } else if (contradictions.length > 0) {
        signalResolution = 'CONTRADICTORY_SIGNALS';
        for (const c of contradictions) {
            reasonSet.add(c);
        }
    } else if (candidateKinds.length > 1) {
        signalResolution = 'AMBIGUOUS_MULTI_SIGNAL';
        reasonSet.add('MULTI_SIGNAL_REQUIRES_D3_POLICY');
    } else if (candidateKinds.length === 0) {
        signalResolution = 'INSUFFICIENT_SIGNAL';
        reasonSet.add('NO_MATCHING_SEMANTIC_SIGNAL');
    } else {
        observedCandidateKind = candidateKinds[0];
        signalResolution = 'UNAMBIGUOUS';
    }

    if (observedCandidateKind === 'REAL_FILE') {
        reasonSet.add('FILESYSTEM_EXISTENCE_UNCHECKED');
        if (derived.pathConsistency === 'PATH_MISMATCH') {
            reasonSet.add('PATH_FIELDS_MISMATCH');
        }
    }

    const reasons = Array.from(reasonSet).sort(compareUtf16);

    return {
        observation,
        observedCandidateKind,
        signalResolution,
        policyDecisionStatus: 'PENDING_D3_POLICY',
        policyFinalizedKind: 'UNVERIFIED',
        candidateKinds,
        reasons,
        filesystemExistence: 'NOT_CHECKED'
    };
}

/**
 * Convenience composition of Layer 1 observation and Layer 2 candidate evaluation.
 */
export function classifyRawNode(input: RawNodeObservationInput): NodeSemanticClassificationResult {
    return evaluateSemanticClassification(observeRawNodeAttributes(input));
}

export interface NodeClassificationSummary {
    totalNodes: number;
    policyDecisionStatus: PolicyDecisionStatus;
    countsByObservedCandidateKind: Record<NodeSemanticKind, number>;
    countsBySignalResolution: Record<SignalResolutionStatus, number>;
    attributeCrossTab: Array<{ attributeTupleKey: string; count: number }>;
}

/**
 * Produces deterministic, order-independent summary counts and 8-axis attribute cross-tabulation.
 */
export function summarizeNodeClassifications(
    inputs: RawNodeObservationInput[]
): NodeClassificationSummary {
    const countsByObservedCandidateKind: Record<NodeSemanticKind, number> = {
        REAL_FILE: 0,
        EXCLUDED_GHOST: 0,
        EXCLUDED_EXTERNAL_PACKAGE: 0,
        EXCLUDED_SYNTHETIC: 0,
        EXCLUDED_NON_FILE_SYMBOL: 0,
        UNVERIFIED: 0
    };

    const countsBySignalResolution: Record<SignalResolutionStatus, number> = {
        UNAMBIGUOUS: 0,
        AMBIGUOUS_MULTI_SIGNAL: 0,
        CONTRADICTORY_SIGNALS: 0,
        INSUFFICIENT_SIGNAL: 0
    };

    const crossTabMap = new Map<string, number>();

    for (const input of inputs) {
        const res = classifyRawNode(input);
        countsByObservedCandidateKind[res.observedCandidateKind]++;
        countsBySignalResolution[res.signalResolution]++;
        const key = res.observation.derived.attributeTupleKey;
        crossTabMap.set(key, (crossTabMap.get(key) || 0) + 1);
    }

    const attributeCrossTab = Array.from(crossTabMap.entries())
        .map(([attributeTupleKey, count]) => ({ attributeTupleKey, count }))
        .sort((a, b) => compareUtf16(a.attributeTupleKey, b.attributeTupleKey));

    return {
        totalNodes: inputs.length,
        policyDecisionStatus: 'PENDING_D3_POLICY',
        countsByObservedCandidateKind,
        countsBySignalResolution,
        attributeCrossTab
    };
}
