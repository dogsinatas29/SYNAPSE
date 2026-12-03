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
        interpretationGuide: "Ranked lexicographically across all G2 structural units (promoted boundaries and unpromoted directory units) by dependentUnitCount DESC, dependentFileCount DESC, inboundEdges DESC (top 10% P90; requires inboundEdges > 0 and dependentUnitCount >= 2). Higher values indicate broader static inbound dependency reach across independent units; outboundEdges is shown for context and does not prove runtime control ownership."
    },
    "A2": {
        id: "A2",
        report: "ARCHITECT",
        type: "OBSERVATION",
        question: "Where do structural boundaries intersect?",
        vocabulary: ["MODULE_CONTACT_POINT", "CROSS_BOUNDARY_REFERENCE"],
        supportingPatterns: ["CROSS_BOUNDARY_REFERENCE"],
        allowedEvidence: ["source", "target", "dependencyCount"],
        interpretationGuide: "Contact points show directed static references (source -> target) between promoted boundaries, ordered by dependencyCount DESC. Edge counts do not distinguish call vs import relation types or architectural layer legality."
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
            "members",
            "crossBoundaryReferences"
        ],
        interpretationGuide: "Boundaries separate modules and are ordered by total edge volume (internalEdges + externalEdges DESC). isolationRatio = internalEdges / (internalEdges + externalEdges) determines isolation grade (High >= 0.75, Moderate >= 0.45, Low < 0.45). Static edge ratio only; does not guarantee safe refactoring."
    },
    "A5": {
        id: "A5",
        report: "ARCHITECT",
        type: "VALIDATION",
        question: "Where are the structural control chokepoints?",
        vocabulary: ["CONTROL_BRIDGE"],
        supportingPatterns: ["CONTROL_BRIDGE"],
        allowedEvidence: ["topNode", "topNodeContribution", "clusterScore", "rawBetweennessSum"],
        interpretationGuide: "Chokepoints are directory clusters aggregated from unweighted directed (from -> to) file-level shortest-path betweenness centrality in the expanded Analysis Graph, without distinguishing edge relation type (call vs import) or architectural layer legality. topNode is the node ID with the highest raw directed betweenness in the cluster (the numerator of topNodeContribution). They may exist outside your initial Selection Scope."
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
