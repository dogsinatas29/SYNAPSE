/**
 * SYNAPSE Analysis Graph Contract
 * =================================
 * 
 * 1. Selection Scope:
 *    - The specific nodes/clusters the user explicitly selected for analysis.
 *    - e.g., `src/platform`, `src/server`
 * 
 * 2. Analysis Graph Scope:
 *    - The expanded structural graph that the backend detectors actually observe.
 *    - Often larger than the Selection Scope (e.g., A5 Control Bridge calculates shortest paths traversing outside the selection).
 *    - Detectors MUST NOT artificially truncate this graph if the algorithm requires global context.
 * 
 * 3. Report Scope & Claims:
 *    - The report output that is presented to the user.
 *    - IMPORTANT: Report Claims MUST NOT exceed the Report Scope. 
 *    - If a detector (like A5) surfaces a node from outside the Selection Scope, the Interpretation Guide MUST explicitly explain that the finding is derived from the expanded Analysis Graph Scope, not just the user's initial selection.
 */

export type QuestionType =
    | "OBSERVATION"
    | "PATTERN_DETECTION"
    | "VALIDATION";

export type ReportId =
    | "ARCHITECT"
    | "EXECUTION"
    | "ONBOARDING"
    | "VIRTUAL_DEBUG";

export interface ReportQuestionContract {
    id: string;
    report: ReportId;
    type: QuestionType;
    analysisBasis?: string;
    question: string;
    vocabulary: string[];
    supportingPatterns: string[];
    allowedEvidence: string[];
    interpretationGuide?: string;
}

export const QUESTION_DICTIONARY: Record<string, ReportQuestionContract> = {
    "A1": {
        id: "A1",
        report: "ARCHITECT",
        type: "VALIDATION",
        question: "Where are the structurally central areas?",
        vocabulary: ["SYSTEM_CORE", "STRUCTURAL_CENTRALITY"],
        supportingPatterns: ["SYSTEM_CORE"],
        allowedEvidence: ["dependentUnitCount", "dependentFileCount", "inboundEdges", "outboundEdges", "unitOrigin"],
        interpretationGuide: "Ranked lexicographically across all G2 structural units — promoted boundaries (BOUNDARY_PARTITION) and unpromoted directory units (UNPROMOTED_DIR_UNIT) — by dependentUnitCount DESC, dependentFileCount DESC, inboundEdges DESC (top 10% P90; requires inboundEdges > 0 and dependentUnitCount >= 2). BOUNDARY_PARTITION and UNPROMOTED_DIR_UNIT represent distinct structural unit types and are explicitly distinguished by unitOrigin. Higher values indicate broader static inbound reference reach only; outboundEdges is shown for context, and static centrality does not prove runtime execution or control importance (e.g., shared header or registration directories may rank high)."
    },
    "A2": {
        id: "A2",
        report: "ARCHITECT",
        type: "OBSERVATION",
        question: "Where do structural boundaries intersect?",
        vocabulary: ["MODULE_CONTACT_POINT", "CROSS_BOUNDARY_REFERENCE"],
        supportingPatterns: ["CROSS_BOUNDARY_REFERENCE"],
        allowedEvidence: ["source", "target", "dependencyCount", "edgeTypeCounts"],
        interpretationGuide: "Contact points show directed static references (source -> target) between promoted boundaries, ordered by dependencyCount DESC. edgeTypeCounts breaks down dependencyCount over the identical edge population using recorded internal edge types (e.g., INCLUDE, CALL, REFERENCE; UNSPECIFIED only when edge.type is absent). Edge counts do not prove architectural layer legality. Declared scopeExclusions are not applied to A2 (baseline preserved)."
    },
    "A3": {
        id: "A3",
        report: "ARCHITECT",
        type: "OBSERVATION",
        question: "Where are the observable structural boundaries?",
        vocabulary: ["BOUNDARY"],
        supportingPatterns: [
            "HIGH_ISOLATION_BOUNDARY",
            "BOUNDARY_CANDIDATE",
            "LOW_ISOLATION_BOUNDARY"
        ],
        allowedEvidence: [
            "strength",
            "isolationRatio",
            "size",
            "cohesion",
            "internalEdges",
            "externalEdges",
            "inboundEdges",
            "members",
            "crossBoundaryReferences"
        ],
        interpretationGuide: "Boundaries separate modules and are ordered by total outbound-scoped edge volume (internalEdges + externalEdges DESC). externalEdges counts outbound-only (Fan-Out) edges leaving the boundary; inboundEdges (Fan-In) is reported separately and excluded from the isolationRatio denominator. Accordingly, isolationRatio = internalEdges / (internalEdges + externalEdges) measures outbound static internal-edge ratio (High >= 0.75, Moderate >= 0.45, Low < 0.45) — not bidirectional isolation or refactoring safety (heavily depended-on modules with high inboundEdges and low externalEdges can still grade High). cohesion is computed against unique structural external targets rather than raw edge volume. Declared scopeExclusions are not applied to A3 (baseline preserved)."
    },
    "A5": {
        id: "A5",
        report: "ARCHITECT",
        type: "VALIDATION",
        question: "Where are the structural bridge chokepoints in the static dependency graph?",
        vocabulary: ["STRUCTURAL_BRIDGE", "BETWEENNESS_CENTRALITY"],
        supportingPatterns: ["CONTROL_BRIDGE"],
        allowedEvidence: [
            "topNode",
            "topNodeContribution",
            "clusterScore",
            "rawBetweennessSum",
            "weightedBetweennessSum",
            "maxBetweenness",
            "aggregationMethod",
            "aggregationAlpha"
        ],
        interpretationGuide: "Structural bridge chokepoints are directory clusters derived in two stages in the expanded Analysis Graph (without distinguishing edge relation types such as INCLUDE, CALL, REFERENCE or architectural layer legality): Stage 1 computes unweighted directed (from -> to) file-level shortest-path betweenness centrality (yielding rawBetweennessSum, topNode = file with highest raw unweighted betweenness, and topNodeContribution = maxRawBetweenness / rawBetweennessSum); Stage 2 applies CategoryClassifier weights (RUNTIME=1.0, UTILITY=0.5, TEST/GENERATED/COPY=0.0) to compute weightedBetweennessSum, maxBetweenness (maximum category-weighted node betweenness), and clusterScore = maxBetweenness + aggregationAlpha * (weightedBetweennessSum - maxBetweenness) (MAX_PLUS_DIMINISHING_RETURNS, aggregationAlpha=0.15). Because topNode is selected by raw unweighted betweenness while maxBetweenness is category-weighted, they are independent metrics and may refer to different files when the top raw node is downweighted; weightedBetweennessSum === rawBetweennessSum indicates all candidate nodes in that cluster received weight 1.0 rather than an absence of weighting. Declared scopeExclusions are not applied to A5. Findings may exist outside your initial Selection Scope and do not prove runtime control ownership."
    },
    "E2": {
        id: "E2",
        report: "EXECUTION",
        type: "VALIDATION",
        analysisBasis: "STATIC_COMPLEXITY_SCAN",
        question: "Where are the highest static structural complexity and coupling candidates for change amplification?",
        vocabulary: ["CHANGE_PROPAGATION"],
        supportingPatterns: ["CHANGE_AMPLIFIER"],
        allowedEvidence: ["complexityScore", "externalEdges"],
        interpretationGuide: "Analysis Basis: STATIC_COMPLEXITY_SCAN. Higher complexityScore indicates denser static internal and external structural connections relative to component size. This metric does not perform dynamic execution tracing, does not observe actual runtime change propagation paths, and does not produce a guaranteed list of affected files or modules."
    },
    "O2": {
        id: "O2",
        report: "ONBOARDING",
        type: "OBSERVATION",
        question: "Where are the observable dependency roots?",
        vocabulary: ["DEPENDENCY_ROOT"],
        supportingPatterns: ["DEPENDENCY_ROOT"],
        allowedEvidence: ["inDegree", "outDegree"],
        interpretationGuide: "Static dependency roots are files with zero observed incoming dependency edges and at least one observed outgoing dependency edge in the analyzed graph. They can serve as architecture exploration candidates when orienting in a codebase, but do not indicate actual runtime execution entry points or an optimal reading order."
    }
};
