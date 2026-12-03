import * as fs from 'fs';
import * as path from 'path';
import {
    encodeDetailString,
    validateSplitLineage,
    SplitLineageAuditEntryInput
} from '../core/analysis/AxisASplitLineageContract';

describe('Axis A Phase 3 Unit 3 — SPLIT Lineage & State Transition Contracts (Revision 4)', () => {
    describe('Valid Forests, Multi-Level Splits, and U3-R6 Empty Forest', () => {
        test('CE-12 / U3-R6: Empty input [] resolves to VALID empty forest with zeroed summary', () => {
            const res = validateSplitLineage([]);
            expect(res).toEqual({
                status: 'VALID',
                violations: [],
                summary: {
                    totalAuditEntries: 0,
                    terminalOutcomes: 0,
                    splitEvents: 0,
                    rootLineageCount: 0,
                    uniqueCandidateLineages: 0,
                    totalDroppedDirectWrapperFiles: 0,
                    countsByState: {
                        PROMOTED: 0,
                        REJECT_SMALL: 0,
                        REJECT_WEAK: 0,
                        SPLIT_PASSTHROUGH: 0,
                        SPLIT_OVERSIZE: 0,
                        SPLIT_WRAPPER: 0,
                        SPLIT_UNPROMOTED_PARENT: 0
                    },
                    countsByPromotedVia: {
                        HIGH_COHESION: 0,
                        FOCUSED_EXTERNAL: 0,
                        MASSIVE_SUBSYSTEM: 0,
                        LEAF_FALLBACK: 0
                    },
                    multiReasonPromotionCount: 0
                },
                lineages: []
            });
        });

        test('Valid multi-root forest with recursive multi-level splits, SPLIT_PASSTHROUGH 1:1, REJECT_WEAK, and all 4 promotedVia kinds satisfies all invariants', () => {
            const entries: SplitLineageAuditEntryInput[] = [
                // Lineage 1 (depth 0 -> 1 -> 2 -> 3)
                {
                    auditEventId: 'ev_root_src',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'ev_root_src',
                    depth: 0,
                    auditResult: 'SPLIT_PASSTHROUGH'
                },
                {
                    auditEventId: 'ev_src_core',
                    candidateId: 'src/core',
                    parentAuditEventId: 'ev_root_src',
                    lineageRootId: 'ev_root_src',
                    depth: 1,
                    auditResult: 'SPLIT_WRAPPER',
                    promotedVia: null,
                    droppedDirectWrapperFiles: 3
                },
                {
                    auditEventId: 'ev_src_core_a',
                    candidateId: 'src/core/alpha',
                    parentAuditEventId: 'ev_src_core',
                    lineageRootId: 'ev_root_src',
                    depth: 2,
                    auditResult: 'SPLIT_OVERSIZE',
                    droppedDirectWrapperFiles: 2
                },
                {
                    auditEventId: 'ev_src_core_a1',
                    candidateId: 'src/core/alpha/sub1',
                    parentAuditEventId: 'ev_src_core_a',
                    lineageRootId: 'ev_root_src',
                    depth: 3,
                    auditResult: 'PROMOTED',
                    promotedVia: 'HIGH_COHESION'
                },
                {
                    auditEventId: 'ev_src_core_a2',
                    candidateId: 'src/core/alpha/sub2',
                    parentAuditEventId: 'ev_src_core_a',
                    lineageRootId: 'ev_root_src',
                    depth: 3,
                    auditResult: 'PROMOTED',
                    promotedVia: 'FOCUSED_EXTERNAL'
                },
                {
                    auditEventId: 'ev_src_core_b',
                    candidateId: 'src/core/beta',
                    parentAuditEventId: 'ev_src_core',
                    lineageRootId: 'ev_root_src',
                    depth: 2,
                    auditResult: 'REJECT_WEAK',
                    droppedDirectWrapperFiles: 0
                },
                // Lineage 2 (root UNPROMOTED_PARENT -> MASSIVE_SUBSYSTEM & LEAF_FALLBACK & REJECT_SMALL)
                {
                    auditEventId: 'ev_root_ext',
                    candidateId: 'extensions',
                    parentAuditEventId: null,
                    lineageRootId: 'ev_root_ext',
                    depth: 0,
                    auditResult: 'SPLIT_UNPROMOTED_PARENT',
                    droppedDirectWrapperFiles: 1
                },
                {
                    auditEventId: 'ev_ext_big',
                    candidateId: 'extensions/ts',
                    parentAuditEventId: 'ev_root_ext',
                    lineageRootId: 'ev_root_ext',
                    depth: 1,
                    auditResult: 'PROMOTED',
                    promotedVia: 'MASSIVE_SUBSYSTEM'
                },
                {
                    auditEventId: 'ev_ext_leaf',
                    candidateId: 'extensions/css',
                    parentAuditEventId: 'ev_root_ext',
                    lineageRootId: 'ev_root_ext',
                    depth: 1,
                    auditResult: 'PROMOTED',
                    promotedVia: 'LEAF_FALLBACK'
                },
                {
                    auditEventId: 'ev_ext_tiny',
                    candidateId: 'extensions/tiny',
                    parentAuditEventId: 'ev_root_ext',
                    lineageRootId: 'ev_root_ext',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                }
            ];

            const res = validateSplitLineage(entries);
            expect(res.status).toBe('VALID');
            if (res.status !== 'VALID') return;

            expect(res.summary.totalAuditEntries).toBe(10);
            expect(res.summary.splitEvents).toBe(4);
            expect(res.summary.terminalOutcomes).toBe(6);
            expect(res.summary.totalAuditEntries).toBe(
                res.summary.terminalOutcomes + res.summary.splitEvents
            );
            expect(res.summary.rootLineageCount).toBe(2);
            expect(res.summary.uniqueCandidateLineages).toBe(2);
            expect(res.summary.totalDroppedDirectWrapperFiles).toBe(6);
            expect(res.summary.countsByState).toEqual({
                PROMOTED: 4,
                REJECT_SMALL: 1,
                REJECT_WEAK: 1,
                SPLIT_PASSTHROUGH: 1,
                SPLIT_OVERSIZE: 1,
                SPLIT_WRAPPER: 1,
                SPLIT_UNPROMOTED_PARENT: 1
            });
            expect(res.summary.countsByPromotedVia).toEqual({
                HIGH_COHESION: 1,
                FOCUSED_EXTERNAL: 1,
                MASSIVE_SUBSYSTEM: 1,
                LEAF_FALLBACK: 1
            });

            expect(res.lineages.map(l => l.lineageRootId)).toEqual(['ev_root_ext', 'ev_root_src']);
            const srcLineage = res.lineages.find(l => l.lineageRootId === 'ev_root_src')!;
            expect(srcLineage.maxDepth).toBe(3);
            expect(srcLineage.droppedDirectWrapperFiles).toBe(5);
            expect(srcLineage.terminalEventIds).toEqual([
                'ev_src_core_a1',
                'ev_src_core_a2',
                'ev_src_core_b'
            ]);
            const extLineage = res.lineages.find(l => l.lineageRootId === 'ev_root_ext')!;
            expect(extLineage.terminalEventIds).toEqual([
                'ev_ext_big',
                'ev_ext_leaf',
                'ev_ext_tiny'
            ]);
            expect(extLineage.nodes[0].childAuditEventIds).toEqual([
                'ev_ext_big',
                'ev_ext_leaf',
                'ev_ext_tiny'
            ]);
        });
    });

    describe('All 23 Violation Codes, Counterexamples CE-1..CE-11, and U3-R1..U3-R7 Contracts', () => {
        test('CE-1: Legacy WRAPPER auditResult is rejected as UNKNOWN_AUDIT_RESULT (not coerced to SPLIT_WRAPPER)', () => {
            const res = validateSplitLineage([
                {
                    auditEventId: 'e1',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'e1',
                    depth: 0,
                    auditResult: 'WRAPPER'
                }
            ]);
            expect(res.status).toBe('INVALID');
            expect(res.summary).toBeNull();
            expect(res.lineages).toEqual([]);
            expect(res.violations).toEqual([
                {
                    code: 'UNKNOWN_AUDIT_RESULT',
                    auditEventId: 'e1',
                    candidateId: 'src',
                    relatedAuditEventId: null,
                    lineageRootId: 'e1',
                    detail: 'VALUE="WRAPPER"'
                }
            ]);
        });

        test('CE-2: Orphan 2-node cycle and 3-node cycle with tail detect ONLY actual cycle members via iterative 3-state traversal', () => {
            const orphanCycle: SplitLineageAuditEntryInput[] = [
                {
                    auditEventId: 'c_a',
                    candidateId: 'dir/a',
                    parentAuditEventId: 'c_b',
                    lineageRootId: 'root_x',
                    depth: 1,
                    auditResult: 'SPLIT_PASSTHROUGH'
                },
                {
                    auditEventId: 'c_b',
                    candidateId: 'dir/b',
                    parentAuditEventId: 'c_a',
                    lineageRootId: 'root_x',
                    depth: 2,
                    auditResult: 'SPLIT_PASSTHROUGH'
                },
                {
                    auditEventId: 'tail_t',
                    candidateId: 'dir/t',
                    parentAuditEventId: 'c_a',
                    lineageRootId: 'root_x',
                    depth: 2,
                    auditResult: 'REJECT_SMALL'
                }
            ];
            const res = validateSplitLineage(orphanCycle);
            expect(res.status).toBe('INVALID');
            const cycleViolations = res.violations.filter(v => v.code === 'LINEAGE_CYCLE_DETECTED');
            expect(cycleViolations).toEqual([
                {
                    code: 'LINEAGE_CYCLE_DETECTED',
                    auditEventId: 'c_a',
                    candidateId: 'dir/a',
                    relatedAuditEventId: 'c_b',
                    lineageRootId: 'root_x',
                    detail: 'CYCLE_MEMBER'
                },
                {
                    code: 'LINEAGE_CYCLE_DETECTED',
                    auditEventId: 'c_b',
                    candidateId: 'dir/b',
                    relatedAuditEventId: 'c_a',
                    lineageRootId: 'root_x',
                    detail: 'CYCLE_MEMBER'
                }
            ]);
            expect(cycleViolations.some(v => v.auditEventId === 'tail_t')).toBe(false);

            // Deep iterative chain exceeding typical call-stack recursion limit
            const deepEntries: SplitLineageAuditEntryInput[] = [];
            const N = 15000;
            for (let i = 0; i < N; i++) {
                deepEntries.push({
                    auditEventId: `deep_${String(i).padStart(5, '0')}`,
                    candidateId: `cand_${String(i).padStart(5, '0')}`,
                    parentAuditEventId: i === 0 ? null : `deep_${String(i - 1).padStart(5, '0')}`,
                    lineageRootId: 'deep_00000',
                    depth: i,
                    auditResult: i === N - 1 ? 'PROMOTED' : 'SPLIT_PASSTHROUGH',
                    ...(i === N - 1 ? { promotedVia: 'HIGH_COHESION' } : {})
                });
            }
            const deepRes = validateSplitLineage(deepEntries);
            expect(deepRes.status).toBe('VALID');
            if (deepRes.status === 'VALID') {
                expect(deepRes.lineages[0].maxDepth).toBe(N - 1);
            }
        });

        test('CE-3 & CE-4: SELF_PARENT_CYCLE without duplicate LINEAGE_CYCLE_DETECTED, and TERMINAL_NODE_HAS_CHILDREN', () => {
            const selfRes = validateSplitLineage([
                {
                    auditEventId: 'self_e',
                    candidateId: 'src',
                    parentAuditEventId: 'self_e',
                    lineageRootId: 'self_e',
                    depth: 0,
                    auditResult: 'PROMOTED',
                    promotedVia: 'HIGH_COHESION'
                }
            ]);
            expect(selfRes.status).toBe('INVALID');
            expect(selfRes.violations).toEqual([
                {
                    code: 'SELF_PARENT_CYCLE',
                    auditEventId: 'self_e',
                    candidateId: 'src',
                    relatedAuditEventId: 'self_e',
                    lineageRootId: 'self_e',
                    detail: 'PARENT_EQUALS_SELF'
                }
            ]);

            const termChildRes = validateSplitLineage([
                {
                    auditEventId: 'p_term',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'p_term',
                    depth: 0,
                    auditResult: 'PROMOTED',
                    promotedVia: 'HIGH_COHESION'
                },
                {
                    auditEventId: 'c_bad',
                    candidateId: 'src/a',
                    parentAuditEventId: 'p_term',
                    lineageRootId: 'p_term',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                }
            ]);
            expect(termChildRes.status).toBe('INVALID');
            expect(termChildRes.violations).toEqual([
                {
                    code: 'TERMINAL_NODE_HAS_CHILDREN',
                    auditEventId: 'p_term',
                    candidateId: 'src',
                    relatedAuditEventId: null,
                    lineageRootId: 'p_term',
                    detail: 'STATE=PROMOTED;CHILD_COUNT=1'
                }
            ]);
        });

        test('CE-5 & U3-R7-a: LINEAGE_ROOT_MISMATCH compares only valid strings and never co-fires with INVALID_LINEAGE_ROOT_ID', () => {
            const res = validateSplitLineage([
                {
                    auditEventId: 'R1;x=y',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'R1;x=y',
                    depth: 0,
                    auditResult: 'SPLIT_UNPROMOTED_PARENT'
                },
                {
                    auditEventId: 'child_mismatch',
                    candidateId: 'src/a',
                    parentAuditEventId: 'R1;x=y',
                    lineageRootId: 'R2;ACTUAL=R3',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                },
                {
                    auditEventId: 'child_invalid_root',
                    candidateId: 'src/b',
                    parentAuditEventId: 'R1;x=y',
                    lineageRootId: '   ',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                }
            ]);
            expect(res.status).toBe('INVALID');
            expect(res.violations).toEqual([
                {
                    code: 'INVALID_LINEAGE_ROOT_ID',
                    auditEventId: 'child_invalid_root',
                    candidateId: 'src/b',
                    relatedAuditEventId: null,
                    lineageRootId: null,
                    detail: 'WHITESPACE_STRING'
                },
                {
                    code: 'LINEAGE_ROOT_MISMATCH',
                    auditEventId: 'child_mismatch',
                    candidateId: 'src/a',
                    relatedAuditEventId: 'R1;x=y',
                    lineageRootId: 'R2;ACTUAL=R3',
                    detail: `EXPECTED=${encodeDetailString('R1;x=y')};ACTUAL=${encodeDetailString('R2;ACTUAL=R3')}`
                }
            ]);
        });

        test('CE-6 & CE-7: SPLIT_PASSTHROUGH multiple children / dropped files, and SPLIT_WITHOUT_CHILDREN', () => {
            const passthroughRes = validateSplitLineage([
                {
                    auditEventId: 'pt',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'pt',
                    depth: 0,
                    auditResult: 'SPLIT_PASSTHROUGH',
                    droppedDirectWrapperFiles: 3
                },
                {
                    auditEventId: 'c1',
                    candidateId: 'src/a',
                    parentAuditEventId: 'pt',
                    lineageRootId: 'pt',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                },
                {
                    auditEventId: 'c2',
                    candidateId: 'src/b',
                    parentAuditEventId: 'pt',
                    lineageRootId: 'pt',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                }
            ]);
            expect(passthroughRes.status).toBe('INVALID');
            expect(passthroughRes.violations).toEqual([
                {
                    code: 'PASSTHROUGH_HAS_DROPPED_FILES',
                    auditEventId: 'pt',
                    candidateId: 'src',
                    relatedAuditEventId: null,
                    lineageRootId: 'pt',
                    detail: 'COUNT=3'
                },
                {
                    code: 'PASSTHROUGH_MULTIPLE_CHILDREN',
                    auditEventId: 'pt',
                    candidateId: 'src',
                    relatedAuditEventId: null,
                    lineageRootId: 'pt',
                    detail: 'CHILD_COUNT=2'
                }
            ]);

            const noChildRes = validateSplitLineage([
                {
                    auditEventId: 'w_only',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'w_only',
                    depth: 0,
                    auditResult: 'SPLIT_WRAPPER',
                    droppedDirectWrapperFiles: 5
                }
            ]);
            expect(noChildRes.status).toBe('INVALID');
            expect(noChildRes.violations).toEqual([
                {
                    code: 'SPLIT_WITHOUT_CHILDREN',
                    auditEventId: 'w_only',
                    candidateId: 'src',
                    relatedAuditEventId: null,
                    lineageRootId: 'w_only',
                    detail: 'STATE=SPLIT_WRAPPER'
                }
            ]);
        });

        test('CE-8 & CE-9 / U3-R1: Duplicate auditEventId runs raw checks, isolates ambiguous parent refs, and suppresses false chain violations', () => {
            const res = validateSplitLineage([
                {
                    auditEventId: 'e1',
                    candidateId: 'src/a',
                    parentAuditEventId: null,
                    lineageRootId: 'e1',
                    depth: 0,
                    auditResult: 'SPLIT_WRAPPER'
                },
                {
                    auditEventId: 'e1',
                    candidateId: 'src/b',
                    parentAuditEventId: null,
                    lineageRootId: 'e1',
                    depth: 0,
                    auditResult: 'BOGUS'
                },
                {
                    auditEventId: 'e2',
                    candidateId: 'src/a/sub',
                    parentAuditEventId: 'e1',
                    lineageRootId: 'wrong_root',
                    depth: 99,
                    auditResult: 'REJECT_SMALL'
                }
            ]);
            expect(res.status).toBe('INVALID');
            expect(res.violations).toEqual([
                {
                    code: 'AMBIGUOUS_DUPLICATE_PARENT_REF',
                    auditEventId: 'e2',
                    candidateId: 'src/a/sub',
                    relatedAuditEventId: 'e1',
                    lineageRootId: 'wrong_root',
                    detail: 'DUPLICATE_PARENT_EVENT_ID'
                },
                {
                    code: 'DUPLICATE_AUDIT_EVENT_ID',
                    auditEventId: 'e1',
                    candidateId: null,
                    relatedAuditEventId: null,
                    lineageRootId: null,
                    detail: 'OCCURRENCE_COUNT=2'
                },
                {
                    code: 'UNKNOWN_AUDIT_RESULT',
                    auditEventId: 'e1',
                    candidateId: 'src/b',
                    relatedAuditEventId: null,
                    lineageRootId: 'e1',
                    detail: 'VALUE="BOGUS"'
                }
            ]);
        });

        test('CE-10 / U3-R2: candidateId uniqueness is scoped per lineageRootId', () => {
            const acrossRoots = validateSplitLineage([
                {
                    auditEventId: 'r1',
                    candidateId: 'src/shared',
                    parentAuditEventId: null,
                    lineageRootId: 'r1',
                    depth: 0,
                    auditResult: 'REJECT_SMALL'
                },
                {
                    auditEventId: 'r2',
                    candidateId: 'src/shared',
                    parentAuditEventId: null,
                    lineageRootId: 'r2',
                    depth: 0,
                    auditResult: 'REJECT_WEAK'
                }
            ]);
            expect(acrossRoots.status).toBe('VALID');

            const sameRootDup = validateSplitLineage([
                {
                    auditEventId: 'r1',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'r1',
                    depth: 0,
                    auditResult: 'SPLIT_OVERSIZE'
                },
                {
                    auditEventId: 'c1',
                    candidateId: 'src/dup',
                    parentAuditEventId: 'r1',
                    lineageRootId: 'r1',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                },
                {
                    auditEventId: 'c2',
                    candidateId: 'src/dup',
                    parentAuditEventId: 'r1',
                    lineageRootId: 'r1',
                    depth: 1,
                    auditResult: 'REJECT_WEAK'
                }
            ]);
            expect(sameRootDup.status).toBe('INVALID');
            expect(sameRootDup.violations).toEqual([
                {
                    code: 'DUPLICATE_CANDIDATE_ID',
                    auditEventId: null,
                    candidateId: 'src/dup',
                    relatedAuditEventId: null,
                    lineageRootId: 'r1',
                    detail: 'OCCURRENCE_COUNT=2'
                }
            ]);
        });

        test('CE-11 / U3-R3: Distinguishes omitted property vs explicit undefined vs explicit null on droppedDirectWrapperFiles and promotedVia', () => {
            const res = validateSplitLineage([
                {
                    auditEventId: 'e_undef_drop',
                    candidateId: 'c1',
                    parentAuditEventId: null,
                    lineageRootId: 'e_undef_drop',
                    depth: 0,
                    auditResult: 'REJECT_SMALL',
                    promotedVia: null,
                    droppedDirectWrapperFiles: undefined
                },
                {
                    auditEventId: 'e_null_drop',
                    candidateId: 'c2',
                    parentAuditEventId: null,
                    lineageRootId: 'e_null_drop',
                    depth: 0,
                    auditResult: 'REJECT_SMALL',
                    droppedDirectWrapperFiles: null
                },
                {
                    auditEventId: 'e_undef_pv',
                    candidateId: 'c3',
                    parentAuditEventId: null,
                    lineageRootId: 'e_undef_pv',
                    depth: 0,
                    auditResult: 'REJECT_WEAK',
                    promotedVia: undefined
                },
                {
                    auditEventId: 'e_str_pv',
                    candidateId: 'c4',
                    parentAuditEventId: null,
                    lineageRootId: 'e_str_pv',
                    depth: 0,
                    auditResult: 'REJECT_WEAK',
                    promotedVia: 'HIGH_COHESION'
                },
                {
                    auditEventId: 'e_drop_on_term',
                    candidateId: 'c5',
                    parentAuditEventId: null,
                    lineageRootId: 'e_drop_on_term',
                    depth: 0,
                    auditResult: 'PROMOTED',
                    promotedVia: 'HIGH_COHESION',
                    droppedDirectWrapperFiles: 2
                }
            ]);
            expect(res.status).toBe('INVALID');
            expect(res.violations).toEqual([
                {
                    code: 'DROPPED_FILES_ON_TERMINAL',
                    auditEventId: 'e_drop_on_term',
                    candidateId: 'c5',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_drop_on_term',
                    detail: 'STATE=PROMOTED;COUNT=2'
                },
                {
                    code: 'INVALID_DROPPED_FILE_COUNT',
                    auditEventId: 'e_null_drop',
                    candidateId: 'c2',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_null_drop',
                    detail: 'EXPLICIT_NULL'
                },
                {
                    code: 'INVALID_DROPPED_FILE_COUNT',
                    auditEventId: 'e_undef_drop',
                    candidateId: 'c1',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_undef_drop',
                    detail: 'EXPLICIT_UNDEFINED'
                },
                {
                    code: 'PROMOTED_VIA_ON_NON_PROMOTED',
                    auditEventId: 'e_str_pv',
                    candidateId: 'c4',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_str_pv',
                    detail: 'STATE=REJECT_WEAK;KIND=VALUE="HIGH_COHESION"'
                },
                {
                    code: 'PROMOTED_VIA_ON_NON_PROMOTED',
                    auditEventId: 'e_undef_pv',
                    candidateId: 'c3',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_undef_pv',
                    detail: 'STATE=REJECT_WEAK;KIND=EXPLICIT_UNDEFINED'
                }
            ]);
        });

        test('U3-R7-b & Remaining codes: SELF_CANDIDATE_SPLIT (valid strings only), INVALID_*, ORPHAN_PARENT_REFERENCE, DEPTH_MISMATCH, INVALID_PROMOTED_VIA', () => {
            const res = validateSplitLineage([
                {
                    auditEventId: '',
                    candidateId: 'x',
                    parentAuditEventId: 'missing_parent',
                    lineageRootId: 123,
                    depth: -1,
                    auditResult: 'PROMOTED'
                },
                {
                    auditEventId: 'root_bad_cand',
                    candidateId: '',
                    parentAuditEventId: null,
                    lineageRootId: 'root_bad_cand',
                    depth: 1,
                    auditResult: 'SPLIT_UNPROMOTED_PARENT'
                },
                {
                    auditEventId: 'child_bad_cand',
                    candidateId: null,
                    parentAuditEventId: 'root_bad_cand',
                    lineageRootId: 'root_bad_cand',
                    depth: 2,
                    auditResult: 'PROMOTED',
                    promotedVia: 'BAD;VIA=1'
                },
                {
                    auditEventId: 'root_same_cand',
                    candidateId: 'src/same',
                    parentAuditEventId: null,
                    lineageRootId: 'root_same_cand',
                    depth: 0,
                    auditResult: 'SPLIT_PASSTHROUGH'
                },
                {
                    auditEventId: 'child_same_cand',
                    candidateId: 'src/same',
                    parentAuditEventId: 'root_same_cand',
                    lineageRootId: 'root_same_cand',
                    depth: 3,
                    auditResult: 'REJECT_SMALL'
                },
                {
                    auditEventId: 'orphan_node',
                    candidateId: 'src/orphan',
                    parentAuditEventId: 'nonexistent',
                    lineageRootId: 'root_same_cand',
                    depth: 1,
                    auditResult: 'REJECT_SMALL'
                },
                {
                    auditEventId: 'bad_parent_ref',
                    candidateId: 'src/bp',
                    parentAuditEventId: '   ',
                    lineageRootId: 'bad_parent_ref',
                    depth: 0,
                    auditResult: 'REJECT_SMALL'
                }
            ]);
            expect(res.status).toBe('INVALID');
            const codes = new Set(res.violations.map(v => v.code));
            expect(codes).toEqual(
                new Set([
                    'INVALID_AUDIT_EVENT_ID',
                    'INVALID_CANDIDATE_ID',
                    'INVALID_PARENT_REF',
                    'INVALID_LINEAGE_ROOT_ID',
                    'INVALID_DEPTH',
                    'INVALID_PROMOTED_VIA',
                    'ORPHAN_PARENT_REFERENCE',
                    'DEPTH_MISMATCH',
                    'SELF_CANDIDATE_SPLIT',
                    'DUPLICATE_CANDIDATE_ID'
                ])
            );
            expect(res.violations.filter(v => v.code === 'SELF_CANDIDATE_SPLIT')).toEqual([
                {
                    code: 'SELF_CANDIDATE_SPLIT',
                    auditEventId: 'child_same_cand',
                    candidateId: 'src/same',
                    relatedAuditEventId: 'root_same_cand',
                    lineageRootId: 'root_same_cand',
                    detail: 'CANDIDATE_ID_EQUALS_PARENT'
                }
            ]);
            expect(res.violations).toContainEqual({
                code: 'INVALID_PROMOTED_VIA',
                auditEventId: 'child_bad_cand',
                candidateId: null,
                relatedAuditEventId: null,
                lineageRootId: 'root_bad_cand',
                detail: `VALUE=${encodeDetailString('BAD;VIA=1')}`
            });
            expect(res.violations).toContainEqual({
                code: 'ORPHAN_PARENT_REFERENCE',
                auditEventId: 'orphan_node',
                candidateId: 'src/orphan',
                relatedAuditEventId: 'nonexistent',
                lineageRootId: 'root_same_cand',
                detail: 'PARENT_NOT_FOUND'
            });
            expect(res.violations).toContainEqual({
                code: 'INVALID_PARENT_REF',
                auditEventId: 'bad_parent_ref',
                candidateId: 'src/bp',
                relatedAuditEventId: null,
                lineageRootId: 'bad_parent_ref',
                detail: 'WHITESPACE_STRING'
            });
        });

        test('U3-R7-c: encodeDetailString handles delimiters, quotes, and lone UTF-16 surrogates safely', () => {
            expect(encodeDetailString('a;b=c')).toBe('"a\\u003bb\\u003dc"');
            expect(() => encodeDetailString('bad;\uD800=x')).not.toThrow();
            const encoded = encodeDetailString('bad;\uD800=x');
            expect(encoded.includes(';')).toBe(false);
            expect(encoded.includes('=')).toBe(false);
        });
    });

    describe('P5-03 Multi-Reason Promotion Array Contract', () => {
        test('Preserves multi-reason arrays sorted UTF-16, sets promotedVia=null on multi-reason, preserves single-reason backward compatibility, and counts all matched reasons without mutating frozen inputs', () => {
            const frozenReasonsMulti1 = Object.freeze(['MASSIVE_SUBSYSTEM', 'HIGH_COHESION']);
            const frozenReasonsMulti2 = Object.freeze(['HIGH_COHESION', 'FOCUSED_EXTERNAL']);
            const frozenReasonsSingle = Object.freeze(['HIGH_COHESION']);

            const entries: SplitLineageAuditEntryInput[] = [
                {
                    auditEventId: 'r_root',
                    candidateId: 'src',
                    parentAuditEventId: null,
                    lineageRootId: 'r_root',
                    depth: 0,
                    auditResult: 'SPLIT_UNPROMOTED_PARENT'
                },
                {
                    auditEventId: 'c_single_arr',
                    candidateId: 'src/s1',
                    parentAuditEventId: 'r_root',
                    lineageRootId: 'r_root',
                    depth: 1,
                    auditResult: 'PROMOTED',
                    promotedVia: frozenReasonsSingle
                },
                {
                    auditEventId: 'c_single_str',
                    candidateId: 'src/s2',
                    parentAuditEventId: 'r_root',
                    lineageRootId: 'r_root',
                    depth: 1,
                    auditResult: 'PROMOTED',
                    promotedVia: 'LEAF_FALLBACK'
                },
                {
                    auditEventId: 'c_multi_hm',
                    candidateId: 'src/hm',
                    parentAuditEventId: 'r_root',
                    lineageRootId: 'r_root',
                    depth: 1,
                    auditResult: 'PROMOTED',
                    promotedVia: frozenReasonsMulti1
                },
                {
                    auditEventId: 'c_multi_hf',
                    candidateId: 'src/hf',
                    parentAuditEventId: 'r_root',
                    lineageRootId: 'r_root',
                    depth: 1,
                    auditResult: 'PROMOTED',
                    promotedVia: frozenReasonsMulti2
                }
            ];

            const res = validateSplitLineage(entries);
            expect(res.status).toBe('VALID');
            if (res.status !== 'VALID') return;

            expect(res.summary.countsByState.PROMOTED).toBe(4);
            expect(res.summary.multiReasonPromotionCount).toBe(2);
            expect(res.summary.countsByPromotedVia).toEqual({
                HIGH_COHESION: 3,
                FOCUSED_EXTERNAL: 1,
                MASSIVE_SUBSYSTEM: 1,
                LEAF_FALLBACK: 1
            });

            const nodeById = new Map(res.lineages[0].nodes.map(n => [n.auditEventId, n]));
            expect(nodeById.get('r_root')?.promotedVia).toBeNull();
            expect(nodeById.get('r_root')?.promotedReasons).toEqual([]);
            expect(nodeById.get('c_single_arr')?.promotedVia).toBe('HIGH_COHESION');
            expect(nodeById.get('c_single_arr')?.promotedReasons).toEqual(['HIGH_COHESION']);
            expect(nodeById.get('c_single_str')?.promotedVia).toBe('LEAF_FALLBACK');
            expect(nodeById.get('c_single_str')?.promotedReasons).toEqual(['LEAF_FALLBACK']);
            expect(nodeById.get('c_multi_hm')?.promotedVia).toBeNull();
            expect(nodeById.get('c_multi_hm')?.promotedReasons).toEqual([
                'HIGH_COHESION',
                'MASSIVE_SUBSYSTEM'
            ]);
            expect(nodeById.get('c_multi_hf')?.promotedVia).toBeNull();
            expect(nodeById.get('c_multi_hf')?.promotedReasons).toEqual([
                'FOCUSED_EXTERNAL',
                'HIGH_COHESION'
            ]);

            // Original frozen array order was untouched
            expect(frozenReasonsMulti1).toEqual(['MASSIVE_SUBSYSTEM', 'HIGH_COHESION']);
            expect(frozenReasonsMulti2).toEqual(['HIGH_COHESION', 'FOCUSED_EXTERNAL']);

            // Order-independence across reversed reason arrays
            const reversedRes = validateSplitLineage([
                entries[0],
                entries[1],
                entries[2],
                { ...entries[3], promotedVia: ['HIGH_COHESION', 'MASSIVE_SUBSYSTEM'] },
                { ...entries[4], promotedVia: ['FOCUSED_EXTERNAL', 'HIGH_COHESION'] }
            ]);
            expect(reversedRes).toEqual(res);
        });

        test('Rejects empty array, duplicate elements, invalid array elements, and array on non-PROMOTED state', () => {
            const res = validateSplitLineage([
                {
                    auditEventId: 'e_empty',
                    candidateId: 'c1',
                    parentAuditEventId: null,
                    lineageRootId: 'e_empty',
                    depth: 0,
                    auditResult: 'PROMOTED',
                    promotedVia: []
                },
                {
                    auditEventId: 'e_dup',
                    candidateId: 'c2',
                    parentAuditEventId: null,
                    lineageRootId: 'e_dup',
                    depth: 0,
                    auditResult: 'PROMOTED',
                    promotedVia: ['HIGH_COHESION', 'HIGH_COHESION']
                },
                {
                    auditEventId: 'e_bad_str',
                    candidateId: 'c3',
                    parentAuditEventId: null,
                    lineageRootId: 'e_bad_str',
                    depth: 0,
                    auditResult: 'PROMOTED',
                    promotedVia: ['HIGH_COHESION', 'BOGUS']
                },
                {
                    auditEventId: 'e_bad_num',
                    candidateId: 'c4',
                    parentAuditEventId: null,
                    lineageRootId: 'e_bad_num',
                    depth: 0,
                    auditResult: 'PROMOTED',
                    promotedVia: [123]
                },
                {
                    auditEventId: 'e_non_prom_arr',
                    candidateId: 'c5',
                    parentAuditEventId: null,
                    lineageRootId: 'e_non_prom_arr',
                    depth: 0,
                    auditResult: 'REJECT_SMALL',
                    promotedVia: ['HIGH_COHESION']
                },
                {
                    auditEventId: 'e_non_prom_empty_arr',
                    candidateId: 'c6',
                    parentAuditEventId: null,
                    lineageRootId: 'e_non_prom_empty_arr',
                    depth: 0,
                    auditResult: 'REJECT_WEAK',
                    promotedVia: []
                }
            ]);

            expect(res.status).toBe('INVALID');
            expect(res.violations).toEqual([
                {
                    code: 'INVALID_PROMOTED_VIA',
                    auditEventId: 'e_bad_num',
                    candidateId: 'c4',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_bad_num',
                    detail: 'INVALID_ARRAY_ELEMENT'
                },
                {
                    code: 'INVALID_PROMOTED_VIA',
                    auditEventId: 'e_bad_str',
                    candidateId: 'c3',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_bad_str',
                    detail: 'INVALID_ARRAY_ELEMENT'
                },
                {
                    code: 'INVALID_PROMOTED_VIA',
                    auditEventId: 'e_dup',
                    candidateId: 'c2',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_dup',
                    detail: 'DUPLICATE_ARRAY_ELEMENT'
                },
                {
                    code: 'INVALID_PROMOTED_VIA',
                    auditEventId: 'e_empty',
                    candidateId: 'c1',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_empty',
                    detail: 'EMPTY_ARRAY'
                },
                {
                    code: 'PROMOTED_VIA_ON_NON_PROMOTED',
                    auditEventId: 'e_non_prom_arr',
                    candidateId: 'c5',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_non_prom_arr',
                    detail: 'STATE=REJECT_SMALL;KIND=ARRAY'
                },
                {
                    code: 'PROMOTED_VIA_ON_NON_PROMOTED',
                    auditEventId: 'e_non_prom_empty_arr',
                    candidateId: 'c6',
                    relatedAuditEventId: null,
                    lineageRootId: 'e_non_prom_empty_arr',
                    detail: 'STATE=REJECT_WEAK;KIND=ARRAY'
                }
            ]);
        });
    });

    describe('Order-Independent Determinism and Zero-Import Isolation', () => {
        test('Forward, reversed, and shuffled inputs yield identical VALID and INVALID outputs', () => {
            const validBatch: SplitLineageAuditEntryInput[] = [
                {
                    auditEventId: 'r2',
                    candidateId: 'b',
                    parentAuditEventId: null,
                    lineageRootId: 'r2',
                    depth: 0,
                    auditResult: 'SPLIT_OVERSIZE',
                    droppedDirectWrapperFiles: 2
                },
                {
                    auditEventId: 'r2_c1',
                    candidateId: 'b/1',
                    parentAuditEventId: 'r2',
                    lineageRootId: 'r2',
                    depth: 1,
                    auditResult: 'PROMOTED',
                    promotedVia: 'HIGH_COHESION'
                },
                {
                    auditEventId: 'r2_c2',
                    candidateId: 'b/2',
                    parentAuditEventId: 'r2',
                    lineageRootId: 'r2',
                    depth: 1,
                    auditResult: 'REJECT_WEAK'
                },
                {
                    auditEventId: 'r1',
                    candidateId: 'a',
                    parentAuditEventId: null,
                    lineageRootId: 'r1',
                    depth: 0,
                    auditResult: 'REJECT_SMALL'
                }
            ];
            const validFwd = validateSplitLineage(validBatch);
            const validRev = validateSplitLineage([...validBatch].reverse());
            const validShuf = validateSplitLineage([
                validBatch[2],
                validBatch[0],
                validBatch[3],
                validBatch[1]
            ]);
            expect(validRev).toEqual(validFwd);
            expect(validShuf).toEqual(validFwd);

            const invalidBatch: SplitLineageAuditEntryInput[] = [
                {
                    auditEventId: 'd1',
                    candidateId: 'dup_c',
                    parentAuditEventId: null,
                    lineageRootId: 'r_invalid',
                    depth: 0,
                    auditResult: 'SPLIT_WRAPPER'
                },
                {
                    auditEventId: 'd1',
                    candidateId: 'dup_c2',
                    parentAuditEventId: null,
                    lineageRootId: 'r_invalid',
                    depth: 0,
                    auditResult: 'WRAPPER'
                },
                {
                    auditEventId: 'cyc1',
                    candidateId: 'x',
                    parentAuditEventId: 'cyc2',
                    lineageRootId: 'r_invalid',
                    depth: 1,
                    auditResult: 'SPLIT_PASSTHROUGH'
                },
                {
                    auditEventId: 'cyc2',
                    candidateId: 'y',
                    parentAuditEventId: 'cyc1',
                    lineageRootId: 'r_invalid',
                    depth: 2,
                    auditResult: 'SPLIT_PASSTHROUGH'
                },
                {
                    auditEventId: 'orphan',
                    candidateId: 'z',
                    parentAuditEventId: 'missing',
                    lineageRootId: 'wrong;x=1',
                    depth: 5,
                    auditResult: 'REJECT_SMALL'
                }
            ];
            const invFwd = validateSplitLineage(invalidBatch);
            const invRev = validateSplitLineage([...invalidBatch].reverse());
            const invShuf = validateSplitLineage([
                invalidBatch[3],
                invalidBatch[1],
                invalidBatch[4],
                invalidBatch[0],
                invalidBatch[2]
            ]);
            expect(invRev).toEqual(invFwd);
            expect(invShuf).toEqual(invFwd);
        });

        test('AxisASplitLineageContract has zero imports and stays independent of Unit 1, Unit 2, and runtime I/O', () => {
            const contractPath = path.resolve(
                __dirname,
                '../core/analysis/AxisASplitLineageContract.ts'
            );
            const source = fs.readFileSync(contractPath, 'utf-8');
            expect(source).not.toMatch(/\bimport\b/);
            expect(source).not.toMatch(/\brequire\s*\(/);
            expect(source).not.toContain('AxisASemanticsContract');
            expect(source).not.toContain('AxisANodeClassificationContract');
        });
    });
});
