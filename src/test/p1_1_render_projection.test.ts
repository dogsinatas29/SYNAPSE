import * as crypto from 'crypto';
import {
    RenderProjectionBuilder,
    FIXED_K_PAIR
} from '../core/projection/RenderProjectionBuilder';
import { GraphCoverageLedger } from '../core/GraphCoverageLedger';
import { Edge } from '../types/schema';

function makeNode(id: string) {
    return {
        id,
        filePath: id,
        type: 'source',
        status: 'confirmed',
        data: { file: id }
    };
}

function makeEdge(id: string, from: string, to: string, type = 'INCLUDE', weight = 1, extraData: any = {}, extraProps: any = {}): Edge {
    return {
        id,
        from,
        to,
        type: type as any,
        weight,
        status: 'confirmed',
        is_approved: true,
        data: {
            resolutionKind: 'direct',
            ...extraData
        },
        ...extraProps
    } as any;
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
    const out = arr.slice();
    let s = seed >>> 0;
    for (let i = out.length - 1; i > 0; i--) {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        const j = s % (i + 1);
        const tmp = out[i];
        out[i] = out[j];
        out[j] = tmp;
    }
    return out;
}

describe('P1-1 RenderProjectionBuilder contracts', () => {
    const dummySha = crypto.createHash('sha256').update('test-ssot').digest('hex');

    it('passes through all SSoT edges unchanged when count <= maxRenderEdges (DOOM-scale)', () => {
        const nodes = [makeNode('a/one.c'), makeNode('a/one.h'), makeNode('b/two.c'), makeNode('b/two.h')];
        const edges: Edge[] = [];
        for (let i = 0; i < 986; i++) {
            const from = i % 2 === 0 ? 'a/one.c' : 'b/two.c';
            const to = i % 2 === 0 ? 'a/one.h' : 'b/two.h';
            edges.push(makeEdge(`e_${i}`, from, to, i % 3 === 0 ? 'CALL' : 'INCLUDE', 1));
        }

        const res = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 40_000 }
        });

        expect(res.metrics.schemaVersion).toBe(3);
        expect(res.metrics.policyVersion).toBe('p1-1-coupled-coverage-v2.2');
        expect(res.metrics.budgetEnabled).toBe(true);
        expect(res.metrics.maxRenderEdges).toBe(40_000);
        expect(res.metrics.kPair).toBe(FIXED_K_PAIR);
        expect(res.metrics.passthrough).toBe(true);
        expect(res.metrics.budgetTriggered).toBe(false);
        expect(res.projectedSsotEdges.length).toBe(986);
        expect(res.metrics.ssotAccounting.ssotTotal).toBe(986);
        expect(res.metrics.ssotAccounting.ssotRenderSelected).toBe(986);
        expect(res.metrics.ssotAccounting.ssotRenderBudgetExcluded).toBe(0);
        expect(res.metrics.ssotAccounting.balanceCheck).toEqual({ status: 'BALANCED', delta: 0 });
        expect(res.metrics.userGraphAccounting.balanceCheck).toEqual({ status: 'BALANCED', delta: 0 });
        expect(res.metrics.coverageMetrics.starvedSubsystems).toEqual([]);
    });

    it('is 100% deterministic under 5 random input shuffles', () => {
        const nodes = [
            makeNode('init/main.c'),
            makeNode('kernel/sched.c'),
            makeNode('mm/mem.c'),
            makeNode('fs/open.c'),
            makeNode('drivers/d1.c'),
            makeNode('drivers/d2.c')
        ];
        const edges: Edge[] = [];
        for (let i = 0; i < 400; i++) {
            const pairs = [
                ['init/main.c', 'kernel/sched.c', 'CALL'],
                ['kernel/sched.c', 'mm/mem.c', 'INCLUDE'],
                ['mm/mem.c', 'fs/open.c', 'REFERENCE'],
                ['drivers/d1.c', 'drivers/d2.c', 'INCLUDE'],
                ['drivers/d2.c', 'fs/open.c', 'CALL']
            ];
            const [from, to, type] = pairs[i % pairs.length];
            edges.push(makeEdge(`sh_${i}`, from, to, type, (i % 5) + 1));
        }

        const baseline = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 80 }
        });
        const baselineIds = baseline.projectedSsotEdges.map(e => e.id);

        for (let seed = 1; seed <= 5; seed++) {
            const shuffled = seededShuffle(edges, seed * 7919);
            const run = RenderProjectionBuilder.build({
                nodes,
                ssotEdgeProvider: { iterate: () => shuffled },
                userGraphEdges: [],
                ssotSha256: dummySha,
                policy: { maxRenderEdges: 80 }
            });
            expect(run.projectedSsotEdges.map(e => e.id)).toEqual(baselineIds);
            expect(run.metrics).toEqual(baseline.metrics);
        }
    });

    it('enforces R2-01 D_out/D_in separation, NO_ELIGIBLE_EDGE, PARTIAL_CANDIDATE_SUPPLY, and records PARTIAL_SELECTION & ZERO_SELECTION in starvedSubsystems', () => {
        // Case 1: outOnly has OUT only (IN = NO_ELIGIBLE_EDGE), inOnly has IN only (OUT = NO_ELIGIBLE_EDGE),
        // partialSupply has only 2 OUT edges when kOut = 3 -> all 2 selected -> PARTIAL_CANDIDATE_SUPPLY (NOT starved)
        const nodes = [
            makeNode('outOnly/a.c'),
            makeNode('inOnly/b.c'),
            makeNode('partialSup/c.c')
        ];
        const edges = [
            makeEdge('e1', 'outOnly/a.c', 'inOnly/b.c', 'INCLUDE', 1),
            makeEdge('e2', 'outOnly/a.c', 'inOnly/b.c', 'CALL', 1),
            makeEdge('e3', 'outOnly/a.c', 'inOnly/b.c', 'REFERENCE', 1),
            makeEdge('e4', 'partialSup/c.c', 'inOnly/b.c', 'INCLUDE', 1),
            makeEdge('e5', 'partialSup/c.c', 'inOnly/b.c', 'CALL', 1),
            // make budget exceeded (> 4)
            makeEdge('e6', 'outOnly/a.c', 'inOnly/b.c', 'OTHER', 1)
        ];

        const res1 = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 5, coverageReserveRatio: 1.0, kOut: 3, kIn: 3 }
        });

        expect(res1.metrics.coverageMetrics.bySubsystem['outOnly'].inStatus).toBe('NO_ELIGIBLE_EDGE');
        expect(res1.metrics.coverageMetrics.bySubsystem['inOnly'].outStatus).toBe('NO_ELIGIBLE_EDGE');
        expect(res1.metrics.coverageMetrics.bySubsystem['partialSup'].outStatus).toBe('PARTIAL_CANDIDATE_SUPPLY');
        // Partial supply & no eligible must NOT appear in starvedSubsystems
        const nonStarvedHits = res1.metrics.coverageMetrics.starvedSubsystems.filter(
            s => (s.subsystem === 'outOnly' && s.direction === 'IN') ||
                 (s.subsystem === 'inOnly' && s.direction === 'OUT') ||
                 (s.subsystem === 'partialSup' && s.direction === 'OUT')
        );
        expect(nonStarvedHits).toEqual([]);

        // Case 2: Actual budget deficit causes both PARTIAL_SELECTION (k=3, eligible=10, selected=1) and ZERO_SELECTION (selected=0)
        const dNodes = [
            makeNode('subA/a.c'),
            makeNode('subB/b.c'),
            makeNode('subC/c.c'),
            makeNode('sink/z.c')
        ];
        const dEdges: Edge[] = [];
        for (let i = 0; i < 10; i++) {
            dEdges.push(makeEdge(`a_${i}`, 'subA/a.c', 'sink/z.c', 'INCLUDE', 1));
        }
        for (let i = 0; i < 6; i++) {
            dEdges.push(makeEdge(`b_${i}`, 'subB/b.c', 'sink/z.c', 'INCLUDE', 1));
        }
        for (let i = 0; i < 4; i++) {
            dEdges.push(makeEdge(`c_${i}`, 'subC/c.c', 'sink/z.c', 'INCLUDE', 1));
        }

        // Budget=4, coverageReserve=0.5 => B_cov=2 => subA gets 1, subB gets 1, subC gets 0! (plus sink IN gets 2; total=4 => wait Phase B gets 2 more!)
        // Use maxRenderEdges=2, coverageReserveRatio=1.0, kOut=3, kIn=3 => max 2 edges total: subA=1 (PARTIAL_SELECTION), subB=1 (PARTIAL_SELECTION), subC=0 (ZERO_SELECTION)
        const res2 = RenderProjectionBuilder.build({
            nodes: dNodes,
            ssotEdgeProvider: { iterate: () => dEdges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 2, coverageReserveRatio: 1.0, kOut: 3, kIn: 3 }
        });

        expect(res2.metrics.phaseBudgetSummary.a1Status).toBe('BEST_EFFORT_BUDGET_EXCEEDED');
        const starved = res2.metrics.coverageMetrics.starvedSubsystems;
        const partialA = starved.find(s => s.subsystem === 'subA' && s.direction === 'OUT');
        const zeroC = starved.find(s => s.subsystem === 'subC' && s.direction === 'OUT');
        expect(partialA).toEqual({
            subsystem: 'subA',
            direction: 'OUT',
            severity: 'PARTIAL_SELECTION',
            guaranteeFailure: true,
            eligible: 10,
            target: 3,
            selected: 1,
            deficit: 2
        });
        expect(zeroC).toEqual({
            subsystem: 'subC',
            direction: 'OUT',
            severity: 'ZERO_SELECTION',
            guaranteeFailure: true,
            eligible: 4,
            target: 3,
            selected: 0,
            deficit: 3
        });
    });

    it('detects SATISFIED_BY_OVERLAP when conservative bound is not met yet single edges satisfy both OUT and IN', () => {
        const nodes = [makeNode('d1/a.c'), makeNode('d2/b.c')];
        // d1 -> d2 and d2 -> d1 plus extra edges to exceed budget=3
        const edges = [
            makeEdge('o1', 'd1/a.c', 'd2/b.c', 'INCLUDE', 5),
            makeEdge('o2', 'd2/b.c', 'd1/a.c', 'INCLUDE', 5),
            makeEdge('o3', 'd1/a.c', 'd2/b.c', 'CALL', 1),
            makeEdge('o4', 'd2/b.c', 'd1/a.c', 'CALL', 1)
        ];
        // D_out+ = {d1,d2}, D_in+ = {d1,d2} => conservative bound = 4.
        // maxRenderEdges=3, coverageReserve=0.7 => B_cov=2 < 4, yet o1 & o2 satisfy both OUT & IN for d1 and d2!
        const res = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 3, coverageReserveRatio: 0.7, kOut: 1, kIn: 1 }
        });

        expect(res.metrics.phaseBudgetSummary.a1SufficientConditionMet).toBe(false);
        expect(res.metrics.phaseBudgetSummary.a1Status).toBe('SATISFIED_BY_OVERLAP');
        expect(res.metrics.coverageMetrics.starvedSubsystems).toEqual([]);
    });

    it('enforces R2-03 single selectedSet (1x budget charge) and prevents drivers INCLUDE starvation of init CALL & cross-subsystem pairs', () => {
        const nodes = [
            makeNode('drivers/d1.c'),
            makeNode('drivers/d2.c'),
            makeNode('init/main.c'),
            makeNode('kernel/core.c'),
            makeNode('mm/memory.c'),
            makeNode('fs/open.c')
        ];
        const edges: Edge[] = [];
        for (let i = 0; i < 1000; i++) {
            edges.push(makeEdge(`drv_${i}`, 'drivers/d1.c', 'drivers/d2.c', 'INCLUDE', 1));
        }
        for (let i = 0; i < 30; i++) {
            edges.push(makeEdge(`init_call_${i}`, 'init/main.c', 'kernel/core.c', 'CALL', 2));
        }
        edges.push(makeEdge('k_to_m', 'kernel/core.c', 'mm/memory.c', 'INCLUDE', 3));
        edges.push(makeEdge('m_to_k', 'mm/memory.c', 'kernel/core.c', 'CALL', 2));
        edges.push(makeEdge('d_to_f', 'drivers/d1.c', 'fs/open.c', 'INCLUDE', 2));

        const res = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 120, coverageReserveRatio: 0.30, kOut: 1, kIn: 1 }
        });

        const pb = res.metrics.phaseBudgetSummary;
        expect(pb.a1SelectedCount + pb.a2SelectedCount + pb.phaseBSelectedCount).toBe(pb.totalAutoSelectedCount);
        expect(pb.totalAutoSelectedCount).toBe(120);
        expect(res.projectedSsotEdges.length).toBe(120);

        // Key subsystems & CALL must survive despite 1,000 drivers INCLUDE edges
        expect(res.metrics.coverageMetrics.starvedSubsystems).toEqual([]);
        expect(res.metrics.coverageMetrics.bySubsystem['init'].renderOutSelected).toBeGreaterThan(0);
        expect(res.metrics.coverageMetrics.bySubsystem['mm'].renderInSelected).toBeGreaterThan(0);
        expect(res.metrics.coverageMetrics.bySubsystem['fs'].renderInSelected).toBeGreaterThan(0);
        expect(res.metrics.coverageMetrics.byType['CALL'].renderSelected).toBeGreaterThan(0);
        expect(res.metrics.coverageMetrics.byType['INCLUDE'].renderSelected).toBeGreaterThan(0);
        expect(res.metrics.coverageMetrics.crossSubsystemPairs.crossPairSurvivalRate).toBe(1);
    });

    it('populates ssotDegrees with CURRENT_SSOT_ONLY scope and prevents hub monopolization', () => {
        const nodes = [
            makeNode('big/hub.c'),
            ...Array.from({ length: 20 }, (_, i) => makeNode(`big/t${i}.c`)),
            makeNode('small/s1.c'),
            makeNode('small/s2.c')
        ];
        const edges: Edge[] = [];
        for (let i = 0; i < 200; i++) {
            edges.push(makeEdge(`hub_${i}`, 'big/hub.c', `big/t${i % 20}.c`, 'INCLUDE', 5));
        }
        for (let i = 0; i < 10; i++) {
            edges.push(makeEdge(`sm_${i}`, 'small/s1.c', 'small/s2.c', 'INCLUDE', 1));
        }

        const res = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 40 }
        });

        expect(res.metrics.analysisGraph.ssotDegreeScope).toBe('CURRENT_SSOT_ONLY');
        expect(res.ssotDegrees.get('big/hub.c')?.outDegree).toBe(200);
        expect(res.metrics.coverageMetrics.bySubsystem['small'].renderOutSelected).toBeGreaterThan(0);
    });

    it('separates mutually exclusive SSoT 4-way classification and User Graph accounting independently', () => {
        const nodes = [makeNode('a/1.c'), makeNode('b/2.c')];
        const ssotEdges: Edge[] = [
            // Invalid endpoint AND hidden -> MUST count ONCE as ssotInvalidEndpoint
            makeEdge('inv_and_hidden', 'a/1.c', 'missing/file.c', 'INCLUDE', 1),
            // Hidden only -> ssotUserOverlayHidden
            makeEdge('hidden_only', 'a/1.c', 'b/2.c', 'INCLUDE', 1),
            // SSoT-embedded manual edge -> exempt from budget eviction
            makeEdge('edge_node_manual_1', 'a/1.c', 'b/2.c', 'REFERENCE', 1, { layer: 'user' }, { status: 'manual' }),
            // Auto eligible edges
            makeEdge('auto_1', 'a/1.c', 'b/2.c', 'INCLUDE', 1),
            makeEdge('auto_2', 'a/1.c', 'b/2.c', 'CALL', 1),
            makeEdge('auto_3', 'b/2.c', 'a/1.c', 'INCLUDE', 1)
        ];
        const userGraphEdges: Edge[] = [
            makeEdge('user_ok', 'a/1.c', 'b/2.c', 'REFERENCE', 1, { layer: 'user' }, { status: 'pending' }),
            makeEdge('user_bad', 'a/1.c', 'missing/user.c', 'REFERENCE', 1, { layer: 'user' }, { status: 'pending' })
        ];

        const res = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => ssotEdges },
            userGraphEdges,
            ssotSha256: dummySha,
            userOverlay: {
                version: 1,
                revision: 1,
                updatedAt: '2026-12-05T00:00:00Z',
                modifiedNodes: {},
                modifiedEdges: {},
                hiddenNodeIds: [],
                hiddenEdgeIds: ['inv_and_hidden', 'hidden_only']
            },
            policy: { maxRenderEdges: 2 } // manual(1) exempt => autoBudget = 1
        });

        expect(res.metrics.ssotAccounting.ssotTotal).toBe(6);
        expect(res.metrics.ssotAccounting.ssotInvalidEndpoint).toBe(1);
        expect(res.metrics.ssotAccounting.ssotUserOverlayHidden).toBe(1);
        expect(res.metrics.ssotAccounting.ssotManualSelected).toBe(1);
        expect(res.metrics.ssotAccounting.ssotAutoSelected).toBe(1);
        expect(res.metrics.ssotAccounting.ssotRenderBudgetExcluded).toBe(2);
        expect(res.metrics.ssotAccounting.balanceCheck).toEqual({ status: 'BALANCED', delta: 0 });

        expect(res.metrics.userGraphAccounting.userGraphTotal).toBe(2);
        expect(res.metrics.userGraphAccounting.userEdgeSelected).toBe(1);
        expect(res.metrics.userGraphAccounting.userEdgeExcluded).toBe(1);
        expect(res.metrics.userGraphAccounting.balanceCheck).toEqual({ status: 'BALANCED', delta: 0 });
        expect(res.projectedSsotEdges.some(e => e.id === 'edge_node_manual_1')).toBe(true);
    });

    it('links P0 ledger strictly by SHA-256 and sets UNAVAILABLE_OR_STALE when mismatched (R2-06)', () => {
        const nodes = [makeNode('a/1.c'), makeNode('b/2.c')];
        const edges = [makeEdge('e1', 'a/1.c', 'b/2.c')];

        const fakeLedger = {
            schemaVersion: 1,
            runId: 'run-123',
            stage0_preScanner: {
                totalFilesScanned: 73602,
                truncatedFilesGt1MB: 97,
                lowConfidenceDroppedRefs: 4
            },
            stage3_to_6_edgeBuilder: {
                streamingEvictedEdgeRecords: 600000,
                streamingEvictedCumulativeWeight: 1591992,
                finalCapEvictedEdgeRecords: 55456,
                finalCapEvictedCumulativeWeight: 60086
            },
            stage8_ssotSerialization: {
                validSerializedEdgeCount: 1
            },
            ssotBinding: {
                ssotSha256: dummySha,
                ssotEdgeCount: 1
            }
        } as unknown as GraphCoverageLedger;

        const linked = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            p0Ledger: fakeLedger
        });

        expect(linked.metrics.sourceIngestion).toEqual({
            status: 'LINKED_VALID',
            ledgerRunId: 'run-123',
            totalFilesScanned: 73602,
            truncatedFilesGt1MB: 97,
            lowConfidenceDroppedRefs: 4,
            unrecordedParseStatuses: 'NOT_RECORDED_IN_P0_LEDGER',
            extractionCompletenessGuaranteed: false
        });
        expect(linked.metrics.analysisGraph.analysisCapLoss).toEqual({
            status: 'LINKED_VALID',
            ledgerRunId: 'run-123',
            streamingEvictedRecords: 600000,
            streamingEvictedCumulativeWeight: 1591992,
            finalCapEvictedRecords: 55456,
            finalCapEvictedCumulativeWeight: 60086
        });

        const stale = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: 'f'.repeat(64),
            p0Ledger: fakeLedger
        });
        expect(stale.metrics.sourceIngestion).toEqual({ status: 'UNAVAILABLE_OR_STALE' });
        expect(stale.metrics.analysisGraph.analysisCapLoss).toEqual({ status: 'UNAVAILABLE_OR_STALE' });
    });

    it('passes through >40,000 eligible SSoT edges unclipped when budget opt-in is omitted or undefined (P0)', () => {
        const nodes = [makeNode('a/one.c'), makeNode('b/two.c')];
        const edges: Edge[] = [];
        for (let i = 0; i < 45_000; i++) {
            edges.push(makeEdge(`opt_off_${i}`, 'a/one.c', 'b/two.c', i % 2 === 0 ? 'INCLUDE' : 'CALL', 1));
        }

        const omitted = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha
        });

        expect(omitted.metrics.schemaVersion).toBe(3);
        expect(omitted.metrics.policyVersion).toBe('p1-1-coupled-coverage-v2.2');
        expect(omitted.metrics.budgetEnabled).toBe(false);
        expect(omitted.metrics.maxRenderEdges).toBeNull();
        expect(omitted.metrics.kPair).toBe(FIXED_K_PAIR);
        expect(omitted.metrics.passthrough).toBe(true);
        expect(omitted.metrics.budgetTriggered).toBe(false);
        expect(omitted.metrics.phaseBudgetSummary.autoBudgetTotal).toBeNull();
        expect(omitted.metrics.phaseBudgetSummary.coverageReserveBudget).toBeNull();
        expect(omitted.projectedSsotEdges.length).toBe(45_000);
        expect(omitted.metrics.ssotAccounting.ssotRenderSelected).toBe(45_000);
        expect(omitted.metrics.ssotAccounting.ssotRenderBudgetExcluded).toBe(0);
        expect(omitted.metrics.ssotAccounting.balanceCheck).toEqual({ status: 'BALANCED', delta: 0 });
        expect(omitted.metrics.coverageMetrics.starvedSubsystems).toEqual([]);

        const explicitUndef = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: undefined }
        });
        expect(explicitUndef.metrics.budgetEnabled).toBe(false);
        expect(explicitUndef.metrics.maxRenderEdges).toBeNull();
        expect(explicitUndef.projectedSsotEdges.length).toBe(45_000);
    });

    it('evaluates a1Status strictly at Phase A1 end even when Phase B later rescues missed directories (P1)', () => {
        const nodes = [
            makeNode('subA/a.c'),
            makeNode('subB/b.c'),
            makeNode('subC/c.c'),
            makeNode('sink/z.c')
        ];
        const edges: Edge[] = [];
        for (let i = 0; i < 7; i++) edges.push(makeEdge(`a_${i}`, 'subA/a.c', 'sink/z.c', 'INCLUDE', 1));
        for (let i = 0; i < 6; i++) edges.push(makeEdge(`b_${i}`, 'subB/b.c', 'sink/z.c', 'INCLUDE', 1));
        for (let i = 0; i < 5; i++) edges.push(makeEdge(`c_${i}`, 'subC/c.c', 'sink/z.c', 'INCLUDE', 1));

        // autoBudgetTotal = 10, coverageReserveBudget = Math.floor(10 * 0.2) = 2.
        // sortedDirsByTotalDemand order: sink(18) [eOut=0], subA(7), subB(6), subC(5).
        // Phase A1 can only take 2 edges (subA, subB), leaving subC and sink-IN short at A1 end;
        // Phase B (8 remaining budget) rescues subC via Max-Min Fair Share across fromDir.
        const res = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 10, coverageReserveRatio: 0.2, kOut: 1, kIn: 1 }
        });

        expect(res.metrics.phaseBudgetSummary.a1SelectedCount).toBe(2);
        expect(res.metrics.phaseBudgetSummary.a1Status).toBe('BEST_EFFORT_BUDGET_EXCEEDED');
        expect(res.metrics.coverageMetrics.starvedSubsystems).toEqual([]);
        expect(res.metrics.coverageMetrics.bySubsystem['subC'].outStatus).toBe('GUARANTEED_SATISFIED');
        expect(res.metrics.coverageMetrics.bySubsystem['subC'].renderOutSelected).toBeGreaterThan(0);
    });

    it('enforces FIXED_K_PAIR = 1 and versioned metrics contract v3 / p1-1-coupled-coverage-v2.2 (P2)', () => {
        expect(FIXED_K_PAIR).toBe(1);

        const nodes = [makeNode('d1/a.c'), makeNode('d2/b.c'), makeNode('d3/c.c')];
        const edges: Edge[] = [
            makeEdge('e12_inc', 'd1/a.c', 'd2/b.c', 'INCLUDE', 2),
            makeEdge('e12_call', 'd1/a.c', 'd2/b.c', 'CALL', 2),
            makeEdge('e23_inc', 'd2/b.c', 'd3/c.c', 'INCLUDE', 2),
            makeEdge('e31_inc', 'd3/c.c', 'd1/a.c', 'INCLUDE', 2),
            makeEdge('extra1', 'd1/a.c', 'd2/b.c', 'INCLUDE', 1),
            makeEdge('extra2', 'd1/a.c', 'd2/b.c', 'CALL', 1)
        ];

        // tight coverageReserveBudget (maxRenderEdges=4, reserve=0.5 => B_cov=2)
        // A1 picks d1->d2 and d2->d3 (already uses 2), leaving d3->d1 and (d1->d2, CALL) uncovered for A2 -> SKIPPED_BUDGET_EXHAUSTED
        const tight = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 4, coverageReserveRatio: 0.5, kOut: 1, kIn: 1 }
        });
        expect(tight.metrics.schemaVersion).toBe(3);
        expect(tight.metrics.policyVersion).toBe('p1-1-coupled-coverage-v2.2');
        expect(tight.metrics.kPair).toBe(1);
        expect(tight.metrics.phaseBudgetSummary.a2Status).toBe('SKIPPED_BUDGET_EXHAUSTED');

        // sufficient budget for A1 + A2 (maxRenderEdges=5, reserve=1.0 => B_cov=5, enough for 3 pairs / 4 pair-types after overlap)
        const sufficient = RenderProjectionBuilder.build({
            nodes,
            ssotEdgeProvider: { iterate: () => edges },
            userGraphEdges: [],
            ssotSha256: dummySha,
            policy: { maxRenderEdges: 5, coverageReserveRatio: 1.0, kOut: 1, kIn: 1 }
        });
        expect(sufficient.metrics.kPair).toBe(1);
        expect(sufficient.metrics.coverageMetrics.crossSubsystemPairs.renderCoveredCrossPairs).toBe(3);
        expect(sufficient.metrics.coverageMetrics.crossSubsystemPairs.renderCoveredCrossPairTypes).toBe(4);
    });
});
