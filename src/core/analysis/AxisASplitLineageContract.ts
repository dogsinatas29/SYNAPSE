function compareUtf16(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

function compareNullableUtf16(a: string | null, b: string | null): number {
    if (a === b) return 0;
    if (a === null) return -1;
    if (b === null) return 1;
    return compareUtf16(a, b);
}

/**
 * Bijective, exception-safe encoder preventing collision with ';' and '=' detail delimiters.
 */
export function encodeDetailString(raw: string): string {
    return JSON.stringify(raw)
        .replace(/;/g, '\\u003b')
        .replace(/=/g, '\\u003d');
}

export interface SplitLineageAuditEntryInput {
    auditEventId?: unknown;
    candidateId?: unknown;
    parentAuditEventId?: unknown;
    lineageRootId?: unknown;
    depth?: unknown;
    auditResult?: unknown;
    promotedVia?: unknown;
    droppedDirectWrapperFiles?: unknown;
}

export type SplitTransitionState =
    | 'SPLIT_PASSTHROUGH'
    | 'SPLIT_OVERSIZE'
    | 'SPLIT_WRAPPER'
    | 'SPLIT_UNPROMOTED_PARENT';

export type ActiveTerminalAuditState =
    | 'PROMOTED'
    | 'REJECT_SMALL';

export type ConditionalTerminalAuditState = 'REJECT_WEAK';

export type TerminalAuditState =
    | ActiveTerminalAuditState
    | ConditionalTerminalAuditState;

export type SplitAuditState =
    | SplitTransitionState
    | TerminalAuditState;

export type PromotedViaKind =
    | 'HIGH_COHESION'
    | 'FOCUSED_EXTERNAL'
    | 'MASSIVE_SUBSYSTEM'
    | 'LEAF_FALLBACK';

export type SplitLineageViolationCode =
    | 'INVALID_AUDIT_EVENT_ID'
    | 'INVALID_CANDIDATE_ID'
    | 'INVALID_PARENT_REF'
    | 'INVALID_LINEAGE_ROOT_ID'
    | 'INVALID_DEPTH'
    | 'INVALID_DROPPED_FILE_COUNT'
    | 'UNKNOWN_AUDIT_RESULT'
    | 'ORPHAN_PARENT_REFERENCE'
    | 'SPLIT_WITHOUT_CHILDREN'
    | 'DUPLICATE_AUDIT_EVENT_ID'
    | 'DUPLICATE_CANDIDATE_ID'
    | 'AMBIGUOUS_DUPLICATE_PARENT_REF'
    | 'SELF_PARENT_CYCLE'
    | 'LINEAGE_CYCLE_DETECTED'
    | 'TERMINAL_NODE_HAS_CHILDREN'
    | 'DEPTH_MISMATCH'
    | 'LINEAGE_ROOT_MISMATCH'
    | 'SELF_CANDIDATE_SPLIT'
    | 'INVALID_PROMOTED_VIA'
    | 'PROMOTED_VIA_ON_NON_PROMOTED'
    | 'DROPPED_FILES_ON_TERMINAL'
    | 'PASSTHROUGH_MULTIPLE_CHILDREN'
    | 'PASSTHROUGH_HAS_DROPPED_FILES';

export interface SplitLineageViolation {
    code: SplitLineageViolationCode;
    auditEventId: string | null;
    candidateId: string | null;
    relatedAuditEventId: string | null;
    lineageRootId: string | null;
    detail: string | null;
}

export interface SplitLineageNode {
    auditEventId: string;
    candidateId: string;
    parentAuditEventId: string | null;
    lineageRootId: string;
    depth: number;
    auditResult: SplitAuditState;
    promotedVia: PromotedViaKind | null;
    promotedReasons: PromotedViaKind[];
    droppedDirectWrapperFiles: number;
    childAuditEventIds: string[];
}

export interface SplitLineageTreeSummary {
    lineageRootId: string;
    rootCandidateId: string;
    eventCount: number;
    maxDepth: number;
    splitEventCount: number;
    terminalEventCount: number;
    droppedDirectWrapperFiles: number;
    /** Terminal event IDs belonging strictly to this lineageRootId (UTF-16 sorted). */
    terminalEventIds: string[];
    nodes: SplitLineageNode[];
}

export interface SplitLineageGlobalSummary {
    totalAuditEntries: number;
    terminalOutcomes: number;
    splitEvents: number;
    rootLineageCount: number;
    /** Phase 2 §5.2 naming compatibility (always equal to rootLineageCount). */
    uniqueCandidateLineages: number;
    totalDroppedDirectWrapperFiles: number;
    countsByState: Record<SplitAuditState, number>;
    countsByPromotedVia: Record<PromotedViaKind, number>;
    multiReasonPromotionCount: number;
}

export type SplitLineageValidationResult =
    | {
          status: 'VALID';
          violations: [];
          summary: SplitLineageGlobalSummary;
          lineages: SplitLineageTreeSummary[];
      }
    | {
          status: 'INVALID';
          violations: SplitLineageViolation[];
          summary: null;
          lineages: [];
      };

const SPLIT_TRANSITION_STATES = new Set<string>([
    'SPLIT_PASSTHROUGH',
    'SPLIT_OVERSIZE',
    'SPLIT_WRAPPER',
    'SPLIT_UNPROMOTED_PARENT'
]);

const TERMINAL_STATES = new Set<string>([
    'PROMOTED',
    'REJECT_SMALL',
    'REJECT_WEAK'
]);

const PROMOTED_VIA_KINDS = new Set<string>([
    'HIGH_COHESION',
    'FOCUSED_EXTERNAL',
    'MASSIVE_SUBSYSTEM',
    'LEAF_FALLBACK'
]);

function hasOwn(obj: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function validNonWhitespaceString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function classifyRawDetailKind(hasOwnProp: boolean, value: unknown): string {
    if (!hasOwnProp) return 'MISSING_PROPERTY';
    if (value === undefined) return 'EXPLICIT_UNDEFINED';
    if (value === null) return 'EXPLICIT_NULL';
    if (value === '') return 'EMPTY_STRING';
    if (typeof value === 'string') {
        if (value.trim().length === 0) return 'WHITESPACE_STRING';
        return `VALUE=${encodeDetailString(value)}`;
    }
    return 'NON_STRING';
}

function classifyIntDetailKind(hasOwnProp: boolean, value: unknown): string {
    if (!hasOwnProp) return 'MISSING_PROPERTY';
    if (value === undefined) return 'EXPLICIT_UNDEFINED';
    if (value === null) return 'EXPLICIT_NULL';
    return 'INVALID_NON_NEGATIVE_SAFE_INTEGER';
}

interface ParsedAuditEntry {
    validAuditEventId: string | null;
    validCandidateId: string | null;
    isRoot: boolean;
    validParentId: string | null;
    validLineageRootId: string | null;
    validDepth: number | null;
    validAuditResult: SplitAuditState | null;
    validPromotedReasons: PromotedViaKind[];
    effectiveDropped: number | null;
    isSelfParent: boolean;
}

function compareViolations(a: SplitLineageViolation, b: SplitLineageViolation): number {
    return (
        compareUtf16(a.code, b.code) ||
        compareNullableUtf16(a.auditEventId, b.auditEventId) ||
        compareNullableUtf16(a.candidateId, b.candidateId) ||
        compareNullableUtf16(a.relatedAuditEventId, b.relatedAuditEventId) ||
        compareNullableUtf16(a.lineageRootId, b.lineageRootId) ||
        compareNullableUtf16(a.detail, b.detail)
    );
}

/**
 * Validates and summarizes a SPLIT lineage audit log without pre-deciding D1~D4 or mutating input.
 */
export function validateSplitLineage(
    entries: readonly SplitLineageAuditEntryInput[]
): SplitLineageValidationResult {
    const violations: SplitLineageViolation[] = [];
    const parsedEntries: ParsedAuditEntry[] = [];
    const auditIdCounts = new Map<string, number>();

    // Step 1: Raw field validation across ALL entries (including duplicate auditEventId entries)
    for (const rawEntry of entries) {
        const entryObj: Record<string, unknown> =
            rawEntry && typeof rawEntry === 'object'
                ? (rawEntry as unknown as Record<string, unknown>)
                : {};

        const hasAuditEventId = hasOwn(entryObj, 'auditEventId');
        const hasCandidateId = hasOwn(entryObj, 'candidateId');
        const hasParentRef = hasOwn(entryObj, 'parentAuditEventId');
        const hasLineageRootId = hasOwn(entryObj, 'lineageRootId');
        const hasDepth = hasOwn(entryObj, 'depth');
        const hasAuditResult = hasOwn(entryObj, 'auditResult');
        const hasPromotedVia = hasOwn(entryObj, 'promotedVia');
        const hasDropped = hasOwn(entryObj, 'droppedDirectWrapperFiles');

        const rawAuditEventId = entryObj.auditEventId;
        const rawCandidateId = entryObj.candidateId;
        const rawParentRef = entryObj.parentAuditEventId;
        const rawLineageRootId = entryObj.lineageRootId;
        const rawDepth = entryObj.depth;
        const rawAuditResult = entryObj.auditResult;
        const rawPromotedVia = entryObj.promotedVia;
        const rawDropped = entryObj.droppedDirectWrapperFiles;

        const validAuditEventId = hasAuditEventId ? validNonWhitespaceString(rawAuditEventId) : null;
        const validCandidateId = hasCandidateId ? validNonWhitespaceString(rawCandidateId) : null;
        const validLineageRootId = hasLineageRootId ? validNonWhitespaceString(rawLineageRootId) : null;

        let isRoot = false;
        let validParentId: string | null = null;
        let parentRefValid = false;
        if (hasParentRef) {
            if (rawParentRef === null) {
                isRoot = true;
                parentRefValid = true;
            } else {
                const pStr = validNonWhitespaceString(rawParentRef);
                if (pStr !== null) {
                    validParentId = pStr;
                    parentRefValid = true;
                }
            }
        }

        const validDepth =
            hasDepth && typeof rawDepth === 'number' && Number.isSafeInteger(rawDepth) && rawDepth >= 0
                ? rawDepth
                : null;

        let effectiveDropped: number | null = null;
        if (!hasDropped) {
            effectiveDropped = 0;
        } else if (
            typeof rawDropped === 'number' &&
            Number.isSafeInteger(rawDropped) &&
            rawDropped >= 0
        ) {
            effectiveDropped = rawDropped;
        }

        const validAuditResult: SplitAuditState | null =
            hasAuditResult &&
            typeof rawAuditResult === 'string' &&
            (SPLIT_TRANSITION_STATES.has(rawAuditResult) || TERMINAL_STATES.has(rawAuditResult))
                ? (rawAuditResult as SplitAuditState)
                : null;

        if (validAuditEventId === null) {
            violations.push({
                code: 'INVALID_AUDIT_EVENT_ID',
                auditEventId: null,
                candidateId: validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: validLineageRootId,
                detail: classifyRawDetailKind(hasAuditEventId, rawAuditEventId)
            });
        } else {
            auditIdCounts.set(validAuditEventId, (auditIdCounts.get(validAuditEventId) || 0) + 1);
        }

        if (validCandidateId === null) {
            violations.push({
                code: 'INVALID_CANDIDATE_ID',
                auditEventId: validAuditEventId,
                candidateId: null,
                relatedAuditEventId: null,
                lineageRootId: validLineageRootId,
                detail: classifyRawDetailKind(hasCandidateId, rawCandidateId)
            });
        }

        if (!parentRefValid) {
            violations.push({
                code: 'INVALID_PARENT_REF',
                auditEventId: validAuditEventId,
                candidateId: validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: validLineageRootId,
                detail: classifyRawDetailKind(hasParentRef, rawParentRef)
            });
        }

        if (validLineageRootId === null) {
            violations.push({
                code: 'INVALID_LINEAGE_ROOT_ID',
                auditEventId: validAuditEventId,
                candidateId: validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: null,
                detail: classifyRawDetailKind(hasLineageRootId, rawLineageRootId)
            });
        }

        if (validDepth === null) {
            violations.push({
                code: 'INVALID_DEPTH',
                auditEventId: validAuditEventId,
                candidateId: validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: validLineageRootId,
                detail: classifyIntDetailKind(hasDepth, rawDepth)
            });
        }

        if (effectiveDropped === null) {
            violations.push({
                code: 'INVALID_DROPPED_FILE_COUNT',
                auditEventId: validAuditEventId,
                candidateId: validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: validLineageRootId,
                detail: classifyIntDetailKind(true, rawDropped)
            });
        }

        if (validAuditResult === null) {
            violations.push({
                code: 'UNKNOWN_AUDIT_RESULT',
                auditEventId: validAuditEventId,
                candidateId: validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: validLineageRootId,
                detail: classifyRawDetailKind(hasAuditResult, rawAuditResult)
            });
        }

        let validPromotedReasons: PromotedViaKind[] = [];
        if (validAuditResult !== null) {
            if (validAuditResult === 'PROMOTED') {
                if (hasPromotedVia && typeof rawPromotedVia === 'string' && PROMOTED_VIA_KINDS.has(rawPromotedVia)) {
                    validPromotedReasons = [rawPromotedVia as PromotedViaKind];
                } else if (hasPromotedVia && Array.isArray(rawPromotedVia)) {
                    if (rawPromotedVia.length === 0) {
                        violations.push({
                            code: 'INVALID_PROMOTED_VIA',
                            auditEventId: validAuditEventId,
                            candidateId: validCandidateId,
                            relatedAuditEventId: null,
                            lineageRootId: validLineageRootId,
                            detail: 'EMPTY_ARRAY'
                        });
                    } else if (!rawPromotedVia.every(item => typeof item === 'string' && PROMOTED_VIA_KINDS.has(item))) {
                        violations.push({
                            code: 'INVALID_PROMOTED_VIA',
                            auditEventId: validAuditEventId,
                            candidateId: validCandidateId,
                            relatedAuditEventId: null,
                            lineageRootId: validLineageRootId,
                            detail: 'INVALID_ARRAY_ELEMENT'
                        });
                    } else if (new Set(rawPromotedVia).size !== rawPromotedVia.length) {
                        violations.push({
                            code: 'INVALID_PROMOTED_VIA',
                            auditEventId: validAuditEventId,
                            candidateId: validCandidateId,
                            relatedAuditEventId: null,
                            lineageRootId: validLineageRootId,
                            detail: 'DUPLICATE_ARRAY_ELEMENT'
                        });
                    } else {
                        validPromotedReasons = (rawPromotedVia as PromotedViaKind[]).slice().sort(compareUtf16);
                    }
                } else {
                    violations.push({
                        code: 'INVALID_PROMOTED_VIA',
                        auditEventId: validAuditEventId,
                        candidateId: validCandidateId,
                        relatedAuditEventId: null,
                        lineageRootId: validLineageRootId,
                        detail: classifyRawDetailKind(hasPromotedVia, rawPromotedVia)
                    });
                }
            } else if (hasPromotedVia && rawPromotedVia !== null) {
                violations.push({
                    code: 'PROMOTED_VIA_ON_NON_PROMOTED',
                    auditEventId: validAuditEventId,
                    candidateId: validCandidateId,
                    relatedAuditEventId: null,
                    lineageRootId: validLineageRootId,
                    detail: `STATE=${validAuditResult};KIND=${Array.isArray(rawPromotedVia) ? 'ARRAY' : classifyRawDetailKind(true, rawPromotedVia)}`
                });
            }

            if (effectiveDropped !== null && effectiveDropped > 0) {
                if (TERMINAL_STATES.has(validAuditResult)) {
                    violations.push({
                        code: 'DROPPED_FILES_ON_TERMINAL',
                        auditEventId: validAuditEventId,
                        candidateId: validCandidateId,
                        relatedAuditEventId: null,
                        lineageRootId: validLineageRootId,
                        detail: `STATE=${validAuditResult};COUNT=${String(effectiveDropped)}`
                    });
                } else if (validAuditResult === 'SPLIT_PASSTHROUGH') {
                    violations.push({
                        code: 'PASSTHROUGH_HAS_DROPPED_FILES',
                        auditEventId: validAuditEventId,
                        candidateId: validCandidateId,
                        relatedAuditEventId: null,
                        lineageRootId: validLineageRootId,
                        detail: `COUNT=${String(effectiveDropped)}`
                    });
                }
            }
        }

        const isSelfParent =
            validAuditEventId !== null &&
            validParentId !== null &&
            validParentId === validAuditEventId;
        if (isSelfParent) {
            violations.push({
                code: 'SELF_PARENT_CYCLE',
                auditEventId: validAuditEventId,
                candidateId: validCandidateId,
                relatedAuditEventId: validAuditEventId,
                lineageRootId: validLineageRootId,
                detail: 'PARENT_EQUALS_SELF'
            });
        }

        parsedEntries.push({
            validAuditEventId,
            validCandidateId,
            isRoot,
            validParentId,
            validLineageRootId,
            validDepth,
            validAuditResult,
            validPromotedReasons,
            effectiveDropped,
            isSelfParent
        });
    }

    // Step 2: Identify duplicate auditEventIds
    const duplicateEventIds = new Set<string>();
    for (const [id, count] of auditIdCounts.entries()) {
        if (count >= 2) {
            duplicateEventIds.add(id);
            violations.push({
                code: 'DUPLICATE_AUDIT_EVENT_ID',
                auditEventId: id,
                candidateId: null,
                relatedAuditEventId: null,
                lineageRootId: null,
                detail: `OCCURRENCE_COUNT=${String(count)}`
            });
        }
    }

    // Step 3: Register unique auditEventIds and check per-lineageRootId candidateId uniqueness (U3-R2 Option B)
    const uniqueEventMap = new Map<string, ParsedAuditEntry>();
    const candidateOccurrencesByRoot = new Map<string, { lineageRootId: string; candidateId: string; count: number }>();

    for (const pe of parsedEntries) {
        if (pe.validAuditEventId !== null && !duplicateEventIds.has(pe.validAuditEventId)) {
            uniqueEventMap.set(pe.validAuditEventId, pe);
            if (pe.validLineageRootId !== null && pe.validCandidateId !== null) {
                const pairKey = JSON.stringify([pe.validLineageRootId, pe.validCandidateId]);
                const existing = candidateOccurrencesByRoot.get(pairKey);
                if (existing) {
                    existing.count++;
                } else {
                    candidateOccurrencesByRoot.set(pairKey, {
                        lineageRootId: pe.validLineageRootId,
                        candidateId: pe.validCandidateId,
                        count: 1
                    });
                }
            }
        }
    }

    for (const occ of candidateOccurrencesByRoot.values()) {
        if (occ.count >= 2) {
            violations.push({
                code: 'DUPLICATE_CANDIDATE_ID',
                auditEventId: null,
                candidateId: occ.candidateId,
                relatedAuditEventId: null,
                lineageRootId: occ.lineageRootId,
                detail: `OCCURRENCE_COUNT=${String(occ.count)}`
            });
        }
    }

    // Step 4: Link unambiguous parent references over uniqueEventMap (U3-R1)
    const childrenByParentId = new Map<string, ParsedAuditEntry[]>();
    const unambiguousLinks: Array<{ parent: ParsedAuditEntry; child: ParsedAuditEntry }> = [];

    for (const node of uniqueEventMap.values()) {
        if (node.isRoot || node.validParentId === null || node.isSelfParent) {
            continue;
        }
        if (duplicateEventIds.has(node.validParentId)) {
            violations.push({
                code: 'AMBIGUOUS_DUPLICATE_PARENT_REF',
                auditEventId: node.validAuditEventId,
                candidateId: node.validCandidateId,
                relatedAuditEventId: node.validParentId,
                lineageRootId: node.validLineageRootId,
                detail: 'DUPLICATE_PARENT_EVENT_ID'
            });
            continue;
        }
        const parent = uniqueEventMap.get(node.validParentId);
        if (!parent) {
            violations.push({
                code: 'ORPHAN_PARENT_REFERENCE',
                auditEventId: node.validAuditEventId,
                candidateId: node.validCandidateId,
                relatedAuditEventId: node.validParentId,
                lineageRootId: node.validLineageRootId,
                detail: 'PARENT_NOT_FOUND'
            });
            continue;
        }
        let childList = childrenByParentId.get(parent.validAuditEventId!);
        if (!childList) {
            childList = [];
            childrenByParentId.set(parent.validAuditEventId!, childList);
        }
        childList.push(node);
        unambiguousLinks.push({ parent, child: node });
    }

    // Step 5: Parent-child & state-specific child count checks on uniqueEventMap
    for (const node of uniqueEventMap.values()) {
        const nodeId = node.validAuditEventId!;
        const children = childrenByParentId.get(nodeId) || [];
        const childCount = children.length;

        if (node.validAuditResult !== null) {
            if (TERMINAL_STATES.has(node.validAuditResult)) {
                if (childCount > 0) {
                    violations.push({
                        code: 'TERMINAL_NODE_HAS_CHILDREN',
                        auditEventId: nodeId,
                        candidateId: node.validCandidateId,
                        relatedAuditEventId: null,
                        lineageRootId: node.validLineageRootId,
                        detail: `STATE=${node.validAuditResult};CHILD_COUNT=${String(childCount)}`
                    });
                }
            } else if (node.validAuditResult === 'SPLIT_PASSTHROUGH') {
                if (childCount === 0) {
                    violations.push({
                        code: 'SPLIT_WITHOUT_CHILDREN',
                        auditEventId: nodeId,
                        candidateId: node.validCandidateId,
                        relatedAuditEventId: null,
                        lineageRootId: node.validLineageRootId,
                        detail: 'STATE=SPLIT_PASSTHROUGH'
                    });
                } else if (childCount > 1) {
                    violations.push({
                        code: 'PASSTHROUGH_MULTIPLE_CHILDREN',
                        auditEventId: nodeId,
                        candidateId: node.validCandidateId,
                        relatedAuditEventId: null,
                        lineageRootId: node.validLineageRootId,
                        detail: `CHILD_COUNT=${String(childCount)}`
                    });
                }
            } else if (childCount === 0) {
                violations.push({
                    code: 'SPLIT_WITHOUT_CHILDREN',
                    auditEventId: nodeId,
                    candidateId: node.validCandidateId,
                    relatedAuditEventId: null,
                    lineageRootId: node.validLineageRootId,
                    detail: `STATE=${node.validAuditResult}`
                });
            }
        }
    }

    // SELF_CANDIDATE_SPLIT (U3-R7-b: only when both parent & child candidateIds are valid)
    for (const { parent, child } of unambiguousLinks) {
        if (
            parent.validCandidateId !== null &&
            child.validCandidateId !== null &&
            child.validCandidateId === parent.validCandidateId
        ) {
            violations.push({
                code: 'SELF_CANDIDATE_SPLIT',
                auditEventId: child.validAuditEventId,
                candidateId: child.validCandidateId,
                relatedAuditEventId: parent.validAuditEventId,
                lineageRootId: child.validLineageRootId,
                detail: 'CANDIDATE_ID_EQUALS_PARENT'
            });
        }
    }

    // Step 6: Iterative 3-state cycle detection over unambiguous parent pointers (independent of depth/lineageRootId)
    const visitState = new Map<string, 0 | 1 | 2>();
    const cycleNodeIds = new Set<string>();
    const sortedUniqueIds = Array.from(uniqueEventMap.keys()).sort(compareUtf16);

    for (const startId of sortedUniqueIds) {
        if ((visitState.get(startId) ?? 0) !== 0) continue;

        const path: string[] = [];
        const pathIndex = new Map<string, number>();
        let currentId: string | null = startId;

        while (currentId !== null) {
            const st = visitState.get(currentId) ?? 0;
            if (st === 2) {
                break;
            }
            if (st === 1) {
                const cycleStartIdx = pathIndex.get(currentId);
                if (cycleStartIdx !== undefined) {
                    for (let i = cycleStartIdx; i < path.length; i++) {
                        cycleNodeIds.add(path[i]);
                    }
                }
                break;
            }

            visitState.set(currentId, 1);
            pathIndex.set(currentId, path.length);
            path.push(currentId);

            const curNode = uniqueEventMap.get(currentId);
            const nextParentId =
                curNode &&
                !curNode.isRoot &&
                !curNode.isSelfParent &&
                curNode.validParentId !== null &&
                uniqueEventMap.has(curNode.validParentId)
                    ? curNode.validParentId
                    : null;
            currentId = nextParentId;
        }

        for (const id of path) {
            visitState.set(id, 2);
        }
    }

    for (const cycleId of cycleNodeIds) {
        const cycleNode = uniqueEventMap.get(cycleId)!;
        violations.push({
            code: 'LINEAGE_CYCLE_DETECTED',
            auditEventId: cycleNode.validAuditEventId,
            candidateId: cycleNode.validCandidateId,
            relatedAuditEventId: cycleNode.validParentId,
            lineageRootId: cycleNode.validLineageRootId,
            detail: 'CYCLE_MEMBER'
        });
    }

    // Step 7: Depth & lineageRootId consistency checks (independent of Step 6, U3-R7-a)
    for (const node of uniqueEventMap.values()) {
        if (!node.isRoot) continue;

        if (node.validDepth !== null && node.validDepth !== 0) {
            violations.push({
                code: 'DEPTH_MISMATCH',
                auditEventId: node.validAuditEventId,
                candidateId: node.validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: node.validLineageRootId,
                detail: `EXPECTED=0;ACTUAL=${String(node.validDepth)}`
            });
        }
        if (node.validLineageRootId !== null && node.validLineageRootId !== node.validAuditEventId) {
            violations.push({
                code: 'LINEAGE_ROOT_MISMATCH',
                auditEventId: node.validAuditEventId,
                candidateId: node.validCandidateId,
                relatedAuditEventId: null,
                lineageRootId: node.validLineageRootId,
                detail: `EXPECTED=${encodeDetailString(node.validAuditEventId!)};ACTUAL=${encodeDetailString(node.validLineageRootId)}`
            });
        }
    }

    for (const { parent, child } of unambiguousLinks) {
        if (parent.validDepth !== null && child.validDepth !== null && child.validDepth !== parent.validDepth + 1) {
            violations.push({
                code: 'DEPTH_MISMATCH',
                auditEventId: child.validAuditEventId,
                candidateId: child.validCandidateId,
                relatedAuditEventId: parent.validAuditEventId,
                lineageRootId: child.validLineageRootId,
                detail: `EXPECTED=${String(parent.validDepth + 1)};ACTUAL=${String(child.validDepth)}`
            });
        }
        if (
            parent.validLineageRootId !== null &&
            child.validLineageRootId !== null &&
            child.validLineageRootId !== parent.validLineageRootId
        ) {
            violations.push({
                code: 'LINEAGE_ROOT_MISMATCH',
                auditEventId: child.validAuditEventId,
                candidateId: child.validCandidateId,
                relatedAuditEventId: parent.validAuditEventId,
                lineageRootId: child.validLineageRootId,
                detail: `EXPECTED=${encodeDetailString(parent.validLineageRootId)};ACTUAL=${encodeDetailString(child.validLineageRootId)}`
            });
        }
    }

    // Step 8: Deterministic 6-tuple UTF-16 violation sorting
    violations.sort(compareViolations);

    // Step 9: VALID / INVALID discriminated return (empty input naturally falls through as VALID)
    if (violations.length > 0) {
        return {
            status: 'INVALID',
            violations,
            summary: null,
            lineages: []
        };
    }

    const countsByState: Record<SplitAuditState, number> = {
        PROMOTED: 0,
        REJECT_SMALL: 0,
        REJECT_WEAK: 0,
        SPLIT_PASSTHROUGH: 0,
        SPLIT_OVERSIZE: 0,
        SPLIT_WRAPPER: 0,
        SPLIT_UNPROMOTED_PARENT: 0
    };

    const countsByPromotedVia: Record<PromotedViaKind, number> = {
        HIGH_COHESION: 0,
        FOCUSED_EXTERNAL: 0,
        MASSIVE_SUBSYSTEM: 0,
        LEAF_FALLBACK: 0
    };

    let terminalOutcomes = 0;
    let splitEvents = 0;
    let totalDroppedDirectWrapperFiles = 0;
    let multiReasonPromotionCount = 0;

    const nodesByRoot = new Map<string, SplitLineageNode[]>();
    const rootCandidateByRoot = new Map<string, string>();

    for (const entry of uniqueEventMap.values()) {
        const auditEventId = entry.validAuditEventId!;
        const candidateId = entry.validCandidateId!;
        const lineageRootId = entry.validLineageRootId!;
        const depth = entry.validDepth!;
        const auditResult = entry.validAuditResult!;
        const droppedDirectWrapperFiles = entry.effectiveDropped!;
        const childAuditEventIds = (childrenByParentId.get(auditEventId) || [])
            .map(c => c.validAuditEventId!)
            .sort(compareUtf16);

        countsByState[auditResult]++;
        if (TERMINAL_STATES.has(auditResult)) {
            terminalOutcomes++;
        } else {
            splitEvents++;
        }
        for (const reason of entry.validPromotedReasons) {
            countsByPromotedVia[reason]++;
        }
        if (entry.validPromotedReasons.length >= 2) {
            multiReasonPromotionCount++;
        }
        totalDroppedDirectWrapperFiles += droppedDirectWrapperFiles;

        if (entry.isRoot) {
            rootCandidateByRoot.set(lineageRootId, candidateId);
        }

        const node: SplitLineageNode = {
            auditEventId,
            candidateId,
            parentAuditEventId: entry.isRoot ? null : entry.validParentId!,
            lineageRootId,
            depth,
            auditResult,
            promotedVia: entry.validPromotedReasons.length === 1 ? entry.validPromotedReasons[0] : null,
            promotedReasons: [...entry.validPromotedReasons],
            droppedDirectWrapperFiles,
            childAuditEventIds
        };

        let list = nodesByRoot.get(lineageRootId);
        if (!list) {
            list = [];
            nodesByRoot.set(lineageRootId, list);
        }
        list.push(node);
    }

    const lineages: SplitLineageTreeSummary[] = Array.from(nodesByRoot.keys())
        .sort(compareUtf16)
        .map(lineageRootId => {
            const nodes = nodesByRoot.get(lineageRootId)!.slice().sort(
                (a, b) => a.depth - b.depth || compareUtf16(a.auditEventId, b.auditEventId)
            );
            let maxDepth = 0;
            let splitEventCount = 0;
            let terminalEventCount = 0;
            let droppedSum = 0;
            const terminalEventIds: string[] = [];

            for (const n of nodes) {
                if (n.depth > maxDepth) maxDepth = n.depth;
                if (TERMINAL_STATES.has(n.auditResult)) {
                    terminalEventCount++;
                    terminalEventIds.push(n.auditEventId);
                } else {
                    splitEventCount++;
                }
                droppedSum += n.droppedDirectWrapperFiles;
            }
            terminalEventIds.sort(compareUtf16);

            return {
                lineageRootId,
                rootCandidateId: rootCandidateByRoot.get(lineageRootId)!,
                eventCount: nodes.length,
                maxDepth,
                splitEventCount,
                terminalEventCount,
                droppedDirectWrapperFiles: droppedSum,
                terminalEventIds,
                nodes
            };
        });

    const summary: SplitLineageGlobalSummary = {
        totalAuditEntries: uniqueEventMap.size,
        terminalOutcomes,
        splitEvents,
        rootLineageCount: lineages.length,
        uniqueCandidateLineages: lineages.length,
        totalDroppedDirectWrapperFiles,
        countsByState,
        countsByPromotedVia,
        multiReasonPromotionCount
    };

    return {
        status: 'VALID',
        violations: [],
        summary,
        lineages
    };
}
