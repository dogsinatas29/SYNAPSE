import {
    compareUtf16,
    G1PartitionResult,
    G2BoundaryInput,
    G2PartitionResult,
    InputPathFormat,
    normalizeWorkspaceFilePath,
    partitionFilesG1,
    partitionFilesG2,
    PathExclusionReason
} from './AxisASemanticsContract';
import {
    classifyRawNode,
    NodeClassificationSummary,
    RawNodeObservationInput,
    summarizeNodeClassifications
} from './AxisANodeClassificationContract';
import {
    PromotedViaKind,
    SplitLineageAuditEntryInput,
    SplitLineageValidationResult,
    validateSplitLineage
} from './AxisASplitLineageContract';

export interface AxisAGovernanceBoundary {
    readonly d1Status: 'UNRESOLVED';
    readonly d2Status: 'UNRESOLVED';
    readonly d3Status: 'PENDING_D3_POLICY';
    readonly d4Status: 'FORMULA_UNDECIDED';
    readonly gate4Contract: 'INVALID_ON_COLLISION';
    readonly executionMode: 'OBSERVATION_ONLY_NON_MUTATING';
    readonly inputUniverse: 'ANALYZER_STATE_NODES';
    readonly nodeSelectionBasis: 'UNIT2_OBSERVED_REAL_FILE_CANDIDATES_NON_POLICY';
}

export const AXIS_A_GOVERNANCE_BOUNDARY: Readonly<AxisAGovernanceBoundary> = Object.freeze({
    d1Status: 'UNRESOLVED',
    d2Status: 'UNRESOLVED',
    d3Status: 'PENDING_D3_POLICY',
    d4Status: 'FORMULA_UNDECIDED',
    gate4Contract: 'INVALID_ON_COLLISION',
    executionMode: 'OBSERVATION_ONLY_NON_MUTATING',
    inputUniverse: 'ANALYZER_STATE_NODES',
    nodeSelectionBasis: 'UNIT2_OBSERVED_REAL_FILE_CANDIDATES_NON_POLICY'
});

export interface AmbiguousPromotionRecord {
    auditEventId: string;
    candidateId: string;
    matchedClauses: PromotedViaKind[];
}

export interface PathNormalizationExclusionRecord {
    nodeId: string | null;
    rawPath: string;
    reason: PathExclusionReason;
}

export interface AxisAContractBridgeInput {
    nodes: readonly RawNodeObservationInput[];
    workspaceRoot?: string;
    promotedBoundaries: ReadonlyArray<{ id: string; members: readonly string[] }>;
    splitLineageEntries: readonly SplitLineageAuditEntryInput[];
    ambiguousPromotions: readonly AmbiguousPromotionRecord[];
}

export type AxisAContractEvaluator = (
    input: AxisAContractBridgeInput
) => Extract<AxisAPipelineContractObservation, { status: 'OBSERVED' }>;

export type AxisAPipelineContractObservation =
    | {
          status: 'OBSERVED';
          governance: Readonly<AxisAGovernanceBoundary>;
          nodeClassification: {
              summary: NodeClassificationSummary;
              policyFinalizedKind: 'UNVERIFIED';
              uncollectedInternalGhostCount: number;
          };
          partition: {
              workspaceRootProvided: boolean;
              realFileCandidateCount: number;
              normalizedRealFileCount: number;
              normalizedRealFiles: string[];
              pathFormatCounts: Record<Exclude<InputPathFormat, 'UNC'>, number>;
              exclusionCounts: Record<PathExclusionReason, number>;
              pathNormalizationExclusions: PathNormalizationExclusionRecord[];
              g1: G1PartitionResult;
              g2: G2PartitionResult;
          };
          splitLineage: {
              entries: SplitLineageAuditEntryInput[];
              entryCount: number;
              ambiguousPromotions: AmbiguousPromotionRecord[];
              result: SplitLineageValidationResult;
          };
      }
    | {
          status: 'OBSERVATION_FAILED';
          governance: Readonly<AxisAGovernanceBoundary>;
          errorMessage: string;
      };

/**
 * Creates a fail-safe failure observation without propagating bridge errors or exposing raw input/path error details.
 */
export function buildFailedAxisAObservation(
    error: unknown
): Extract<AxisAPipelineContractObservation, { status: 'OBSERVATION_FAILED' }> {
    let errorName = 'UNKNOWN_ERROR';
    try {
        if (
            error instanceof Error &&
            typeof error.name === 'string' &&
            /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name)
        ) {
            errorName = error.name;
        }
    } catch {
        errorName = 'UNKNOWN_ERROR';
    }
    return {
        status: 'OBSERVATION_FAILED',
        governance: AXIS_A_GOVERNANCE_BOUNDARY,
        errorMessage: `AXIS_A_CONTRACT_EVALUATION_FAILED:${errorName}`
    };
}

/**
 * Evaluates Unit 1~3 pure Axis A contracts in observation-only mode without mutating inputs or resolving D1~D4.
 */
export function evaluateAxisAPipelineContracts(
    input: AxisAContractBridgeInput
): Extract<AxisAPipelineContractObservation, { status: 'OBSERVED' }> {
    const rawNodes = [...input.nodes];

    // Unit 2: Lossless raw node observation + non-policy semantic candidate summary
    const nodeSummary = summarizeNodeClassifications(rawNodes);

    // Unit 1: Stage 2 path normalization + G1/G2 partition integrity evaluation
    const pathFormatCounts: Record<Exclude<InputPathFormat, 'UNC'>, number> = {
        WIN_DRIVE_ABS: 0,
        POSIX_ABS: 0,
        RELATIVE: 0
    };
    const exclusionCounts: Record<PathExclusionReason, number> = {
        EXCLUDED_UNSUPPORTED_UNC: 0,
        EXCLUDED_UNNORMALIZABLE_ABSOLUTE: 0,
        EXCLUDED_PATH_FORMAT_MISMATCH: 0,
        EXCLUDED_OUT_OF_WORKSPACE: 0,
        EXCLUDED_INVALID_PATH: 0
    };

    const normalizedRealFiles: string[] = [];
    const pathNormalizationExclusions: PathNormalizationExclusionRecord[] = [];
    let realFileCandidateCount = 0;
    let uncollectedInternalGhostCount = 0;

    for (const node of rawNodes) {
        const cls = classifyRawNode(node);
        if (
            cls.observation.raw.observedStatus === 'ghost' &&
            cls.observation.raw.rawGhostClassification === 'resolvableInternal'
        ) {
            uncollectedInternalGhostCount++;
        }
        if (cls.observedCandidateKind !== 'REAL_FILE') {
            continue;
        }
        realFileCandidateCount++;

        const rawPath = cls.observation.raw.rawFilePath;
        if (typeof rawPath !== 'string') {
            exclusionCounts.EXCLUDED_INVALID_PATH++;
            pathNormalizationExclusions.push({
                nodeId: cls.observation.raw.rawId,
                rawPath: '',
                reason: 'EXCLUDED_INVALID_PATH'
            });
            continue;
        }

        const norm = normalizeWorkspaceFilePath(rawPath, input.workspaceRoot);
        if (norm.ok) {
            normalizedRealFiles.push(norm.normalizedPath);
            pathFormatCounts[norm.pathFormat]++;
        } else {
            exclusionCounts[norm.reason]++;
            pathNormalizationExclusions.push({
                nodeId: cls.observation.raw.rawId,
                rawPath,
                reason: norm.reason
            });
        }
    }

    pathNormalizationExclusions.sort(
        (a, b) =>
            compareUtf16(a.nodeId ?? '', b.nodeId ?? '') ||
            compareUtf16(a.rawPath, b.rawPath) ||
            compareUtf16(a.reason, b.reason)
    );

    const g1 = partitionFilesG1(normalizedRealFiles);
    const boundaryInputs: G2BoundaryInput[] = input.promotedBoundaries.map(b => ({
        id: b.id,
        members: [...b.members]
    }));
    const g2 = partitionFilesG2(normalizedRealFiles, boundaryInputs, input.workspaceRoot);

    // Unit 3: Full SPLIT lineage & 23-violation contract validation
    const entries: SplitLineageAuditEntryInput[] = input.splitLineageEntries.map(e => ({
        ...e,
        ...(Array.isArray(e.promotedVia) ? { promotedVia: [...e.promotedVia] } : {})
    }));
    const ambiguousPromotions: AmbiguousPromotionRecord[] = input.ambiguousPromotions.map(a => ({
        auditEventId: a.auditEventId,
        candidateId: a.candidateId,
        matchedClauses: [...a.matchedClauses]
    }));
    const splitResult = validateSplitLineage(entries);

    return {
        status: 'OBSERVED',
        governance: AXIS_A_GOVERNANCE_BOUNDARY,
        nodeClassification: {
            summary: nodeSummary,
            policyFinalizedKind: 'UNVERIFIED',
            uncollectedInternalGhostCount
        },
        partition: {
            workspaceRootProvided:
                typeof input.workspaceRoot === 'string' && input.workspaceRoot.length > 0,
            realFileCandidateCount,
            normalizedRealFileCount: normalizedRealFiles.length,
            normalizedRealFiles,
            pathFormatCounts,
            exclusionCounts,
            pathNormalizationExclusions,
            g1,
            g2
        },
        splitLineage: {
            entries,
            entryCount: entries.length,
            ambiguousPromotions,
            result: splitResult
        }
    };
}
