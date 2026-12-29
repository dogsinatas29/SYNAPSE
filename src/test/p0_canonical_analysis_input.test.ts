import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
    CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
    CANONICAL_FILTER_POLICY_VERSION,
    CANONICAL_HASH_VERSION,
    CanonicalAnalysisInputBuilder,
    SelectionLedgerState,
    assertStrictJsonValue,
    buildTaggedSelectionKeys,
    canonicalJsonStringify,
    computeCanonicalAnalysisInputSha256,
    evaluateSelectionToScopeRequest,
    isSystemVirtualCluster,
    resolveCanonicalNodeFilePath
} from '../core/analysis/CanonicalAnalysisInputBuilder';
import { BoundaryGraphBuilder } from '../core/analysis/analyzers/BoundaryGraphBuilder';
import { SystemCoreDetector } from '../core/analysis/patterns/detectors/SystemCoreDetector';
import { EntryPointDetector } from '../core/analysis/patterns/detectors/EntryPointDetector';
import { VirtualDebugger } from '../core/VirtualDebugger';
import { ReportBundleGenerator } from '../core/reporting/ReportBundleGenerator';
import {
    buildAnalysisInputIdentity,
    computeProjectStateSha256,
    evaluateEvidenceTrust
} from '../core/reporting/SimulationIntegrityContract';
import { EdgeProvenance } from '../types/schema';

function makeRealNode(id: string, clusterId: string, extra: Record<string, unknown> = {}) {
    return {
        id,
        filePath: id,
        type: 'source',
        status: 'confirmed',
        cluster_id: clusterId,
        parseStatus: 'FULL',
        data: { file: id, extMeta: { orderSensitive: [3, 1, 2] } },
        customUnenumeratedField: `keep:${id}`,
        ...extra
    };
}

function makeRichProjectState() {
    // 2 selectable modules (each with >= 6 files so BoundaryGraphBuilder promotes them) + 1 Filter-B-emptied cluster + doc_shelf + ghost cluster
    const nodes: any[] = [
        // Module A: mm/kasan (including report.c & report_generic.c that Canvas UI used to banish!)
        makeRealNode('mm/kasan/core.c', 'folder_mm_kasan'),
        makeRealNode('mm/kasan/common.c', 'folder_mm_kasan'),
        makeRealNode('mm/kasan/generic.c', 'folder_mm_kasan'),
        makeRealNode('mm/kasan/init.c', 'folder_mm_kasan'),
        makeRealNode('mm/kasan/report.c', 'folder_mm_kasan'),
        makeRealNode('mm/kasan/report_generic.c', 'folder_mm_kasan'),
        // Module B: arch/s390/boot (including ipl_report.c)
        makeRealNode('arch/s390/boot/head.c', 'folder_arch_s390_boot'),
        makeRealNode('arch/s390/boot/boot.c', 'folder_arch_s390_boot'),
        makeRealNode('arch/s390/boot/ipl_report.c', 'folder_arch_s390_boot'),
        makeRealNode('arch/s390/boot/mem.c', 'folder_arch_s390_boot'),
        makeRealNode('arch/s390/boot/startup.c', 'folder_arch_s390_boot'),
        makeRealNode('arch/s390/boot/verifier_div0.c', 'folder_arch_s390_boot'),
        // Module C: kernel/sched (depends on mm/kasan & arch/s390/boot so A1 has >= 2 dependent units!)
        makeRealNode('kernel/sched/core.c', 'folder_kernel_sched'),
        makeRealNode('kernel/sched/fair.c', 'folder_kernel_sched'),
        makeRealNode('kernel/sched/rt.c', 'folder_kernel_sched'),
        makeRealNode('kernel/sched/dl.c', 'folder_kernel_sched'),
        makeRealNode('kernel/sched/idle.c', 'folder_kernel_sched'),
        makeRealNode('kernel/sched/wait.c', 'folder_kernel_sched'),
        // Filter-B excluded Architecture header cluster (all nodes removed by ArchitectureHeaderPolicy -> 0 effective nodes)
        makeRealNode('arch/alpha/include/asm/io.h', 'folder_arch_alpha_include_asm'),
        // doc_shelf REAL_FILE documentation node (must survive FULL_PROJECT, non-selectable as cluster)
        {
            id: 'rust/pin-init/CONTRIBUTING.md',
            filePath: 'rust/pin-init/CONTRIBUTING.md',
            type: 'documentation',
            status: 'confirmed',
            cluster_id: 'doc_shelf',
            data: { file: 'rust/pin-init/CONTRIBUTING.md' }
        },
        // Non-REAL_FILE ghost & external URI nodes (different raw filePath vs data.file -> must NOT falsely abort)
        {
            id: 'ghost://cpp/linux/module.h',
            filePath: 'ghost://cpp/linux/module.h',
            type: 'source',
            status: 'ghost',
            cluster_id: 'cluster_ghost_unverified',
            data: { file: 'linux/module.h' }
        },
        {
            id: 'external://pip/sphinx',
            filePath: 'external://pip/sphinx',
            type: 'external',
            status: 'ghost',
            cluster_id: 'cluster_ghosts',
            data: { file: 'sphinx' }
        }
    ];

    const edges: any[] = [
        // Internal dense edges inside mm/kasan (including same-direction CALL + INCLUDE pair + self-loop)
        {
            id: 'e-kasan-1-call',
            from: 'mm/kasan/core.c',
            to: 'mm/kasan/report.c',
            type: 'CALL',
            semanticType: 'CODE',
            provenance: EdgeProvenance.FUNCTION_CALL,
            weight: 3,
            is_approved: true,
            data: { originalTarget: 'kasan_report', resolvedTarget: 'mm/kasan/report.c', resolutionKind: 'symbol_index' },
            extraEdgeTag: 'keep-call'
        },
        {
            id: 'e-kasan-1-inc',
            from: 'mm/kasan/core.c',
            to: 'mm/kasan/report.c',
            type: 'INCLUDE',
            semanticType: 'CODE',
            provenance: EdgeProvenance.INCLUDE_DIRECTIVE,
            weight: 1,
            is_approved: false,
            data: { originalTarget: 'report.c', resolvedTarget: 'mm/kasan/report.c', resolutionKind: 'direct' },
            extraEdgeTag: 'keep-include'
        },
        {
            id: 'e-kasan-2',
            from: 'mm/kasan/common.c',
            to: 'mm/kasan/core.c',
            type: 'CALL',
            provenance: EdgeProvenance.FUNCTION_CALL,
            weight: 2,
            data: { resolutionKind: 'symbol_index' }
        },
        {
            id: 'e-kasan-3',
            from: 'mm/kasan/generic.c',
            to: 'mm/kasan/common.c',
            type: 'CALL',
            provenance: EdgeProvenance.FUNCTION_CALL,
            weight: 1,
            data: { resolutionKind: 'symbol_index' }
        },
        {
            id: 'e-kasan-4',
            from: 'mm/kasan/init.c',
            to: 'mm/kasan/generic.c',
            type: 'CALL',
            provenance: EdgeProvenance.FUNCTION_CALL,
            weight: 1,
            data: { resolutionKind: 'symbol_index' }
        },
        {
            id: 'e-kasan-5',
            from: 'mm/kasan/report_generic.c',
            to: 'mm/kasan/report.c',
            type: 'CALL',
            provenance: EdgeProvenance.FUNCTION_CALL,
            weight: 1,
            data: { resolutionKind: 'symbol_index' }
        },
        {
            id: 'e-kasan-self',
            from: 'mm/kasan/core.c',
            to: 'mm/kasan/core.c',
            type: 'CALL',
            provenance: EdgeProvenance.FUNCTION_CALL,
            weight: 1,
            data: { resolutionKind: 'symbol_index' }
        },
        // Internal dense edges inside arch/s390/boot
        { id: 'e-s390-1', from: 'arch/s390/boot/head.c', to: 'arch/s390/boot/boot.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        { id: 'e-s390-2', from: 'arch/s390/boot/boot.c', to: 'arch/s390/boot/ipl_report.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        { id: 'e-s390-3', from: 'arch/s390/boot/mem.c', to: 'arch/s390/boot/startup.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        { id: 'e-s390-4', from: 'arch/s390/boot/startup.c', to: 'arch/s390/boot/verifier_div0.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        // Internal dense edges inside kernel/sched
        { id: 'e-sched-1', from: 'kernel/sched/core.c', to: 'kernel/sched/fair.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        { id: 'e-sched-2', from: 'kernel/sched/fair.c', to: 'kernel/sched/rt.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        { id: 'e-sched-3', from: 'kernel/sched/rt.c', to: 'kernel/sched/dl.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        { id: 'e-sched-4', from: 'kernel/sched/dl.c', to: 'kernel/sched/idle.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        { id: 'e-sched-5', from: 'kernel/sched/idle.c', to: 'kernel/sched/wait.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        // Cross-unit edges targeting mm/kasan (from 2 independent units -> qualifies mm/kasan as A1 System Core!)
        { id: 'e-cross-1', from: 'arch/s390/boot/ipl_report.c', to: 'mm/kasan/report.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 2, data: {} },
        { id: 'e-cross-2', from: 'kernel/sched/core.c', to: 'mm/kasan/core.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 2, data: {} },
        { id: 'e-cross-3', from: 'mm/kasan/core.c', to: 'kernel/sched/core.c', type: 'CALL', provenance: EdgeProvenance.FUNCTION_CALL, weight: 1, data: {} },
        // Priority 1: Classification-excluded edges (including overlap with Filter B endpoint!)
        { id: 'e-ghost-1', from: 'mm/kasan/core.c', to: 'ghost://cpp/linux/module.h', type: 'INCLUDE', provenance: EdgeProvenance.INCLUDE_DIRECTIVE, weight: 1, data: {} },
        { id: 'e-ghost-overlap-filterb', from: 'arch/alpha/include/asm/io.h', to: 'ghost://cpp/linux/module.h', type: 'INCLUDE', provenance: EdgeProvenance.INCLUDE_DIRECTIVE, weight: 1, data: {} },
        { id: 'e-ext-1', from: 'rust/pin-init/CONTRIBUTING.md', to: 'external://pip/sphinx', type: 'REFERENCE', provenance: EdgeProvenance.UNKNOWN_RUNTIME, weight: 1, data: {} },
        // Priority 2: Filter B policy-excluded edge (both endpoints REAL_FILE, one excluded by ArchitectureHeaderPolicy)
        { id: 'e-filterb-1', from: 'mm/kasan/core.c', to: 'arch/alpha/include/asm/io.h', type: 'INCLUDE', provenance: EdgeProvenance.INCLUDE_DIRECTIVE, weight: 1, data: {} }
    ];

    const clusters: any[] = [
        { id: 'folder_mm', label: 'mm', type: 'folder' },
        { id: 'folder_mm_kasan', label: 'mm/kasan', type: 'folder', parent_id: 'folder_mm' },
        { id: 'folder_arch_s390_boot', label: 'arch/s390/boot', type: 'folder' },
        { id: 'folder_kernel_sched', label: 'kernel/sched', type: 'folder' },
        { id: 'folder_arch_alpha_include_asm', label: 'arch/alpha/include/asm', type: 'folder' },
        { id: 'doc_shelf', label: 'Documentation Shelf', type: 'system' },
        { id: 'cluster_ghost_unverified', label: 'Unverified References', type: 'system' },
        { id: 'cluster_ghosts', label: 'External Dependencies', type: 'system' }
    ];

    return { nodes, edges, clusters };
}

describe('P0 Canonical Analysis Input & Scope Lineage Contracts (T-01 ~ T-12)', () => {
    const tmpDirs: string[] = [];
    const origGetDiagnostics = (vscode.languages as any).getDiagnostics;

    beforeEach(() => {
        // Match existing axis_c_contracts.test.ts convention on top of src/test/__mocks__/vscode.ts
        (vscode.languages as any).getDiagnostics = jest.fn(() => []);
    });

    afterEach(() => {
        (vscode.languages as any).getDiagnostics = origGetDiagnostics;
        while (tmpDirs.length > 0) {
            const d = tmpDirs.pop()!;
            fs.rmSync(d, { recursive: true, force: true });
        }
    });

    function createWorkspaceWithState(state: any): string {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-p0-canonical-'));
        tmpDirs.push(dir);
        fs.mkdirSync(path.join(dir, 'synapse_data'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'synapse_data', 'project_state.json'), JSON.stringify(state), 'utf-8');
        return dir;
    }

    it('T-01: enforces Node ID uniqueness, full lossless JSON preservation (including unenumerated fields), and rejects non-JSON values', () => {
        const state = makeRichProjectState();
        const res = CanonicalAnalysisInputBuilder.build(state, { workspaceRoot: '/ws' });
        expect(res.ok).toBe(true);
        const kasanCore = res.snapshot!.nodes.find((n) => n.id === 'mm/kasan/core.c');
        expect(kasanCore).toBeDefined();
        expect(kasanCore!.customUnenumeratedField).toBe('keep:mm/kasan/core.c');
        expect((kasanCore!.data as any).extMeta.orderSensitive).toEqual([3, 1, 2]);

        // Duplicate Node ID -> Fail-Closed
        const dupState = makeRichProjectState();
        dupState.nodes.push({ ...dupState.nodes[0] });
        const dupRes = CanonicalAnalysisInputBuilder.build(dupState, { workspaceRoot: '/ws' });
        expect(dupRes.ok).toBe(false);
        expect(dupRes.failureCode).toBe('DUPLICATE_NODE_ID');

        // Strict JSON validation: Date, circular ref, sparse array, array undefined, NaN
        expect(() => assertStrictJsonValue(new Date())).toThrow('INVALID_NON_JSON_VALUE');
        expect(() => assertStrictJsonValue(new Map())).toThrow('INVALID_NON_JSON_VALUE');
        expect(() => assertStrictJsonValue(Number.NaN)).toThrow('INVALID_NON_JSON_VALUE');
        expect(() => assertStrictJsonValue([1, undefined, 2])).toThrow('INVALID_NON_JSON_VALUE');
        // eslint-disable-next-line no-sparse-arrays
        const sparse = [1, , 3];
        expect(() => assertStrictJsonValue(sparse)).toThrow('INVALID_NON_JSON_VALUE');
        const cyclic: any = { a: 1 };
        cyclic.self = cyclic;
        expect(() => assertStrictJsonValue(cyclic)).toThrow('INVALID_NON_JSON_VALUE');
    });

    it('T-02 & T-04: preserves Edge IDs, original endpoints (0 AGGREGATE_*), CALL+INCLUDE pairs, and full metadata values', () => {
        const state = makeRichProjectState();
        const res = CanonicalAnalysisInputBuilder.build(state, { workspaceRoot: '/ws' });
        expect(res.ok).toBe(true);
        expect(res.analysisInputIdentity!.hasAggregateNodes).toBe(false);
        expect(res.snapshot!.nodes.some((n) => n.id.startsWith('AGGREGATE_'))).toBe(false);

        const callEdge = res.snapshot!.edges.find((e) => e.id === 'e-kasan-1-call');
        const incEdge = res.snapshot!.edges.find((e) => e.id === 'e-kasan-1-inc');
        expect(callEdge).toBeDefined();
        expect(incEdge).toBeDefined();
        expect(callEdge!.from).toBe('mm/kasan/core.c');
        expect(callEdge!.to).toBe('mm/kasan/report.c');
        expect(incEdge!.from).toBe('mm/kasan/core.c');
        expect(incEdge!.to).toBe('mm/kasan/report.c');
        expect(callEdge!.weight).toBe(3);
        expect(incEdge!.weight).toBe(1);
        expect(callEdge!.provenance).toBe(EdgeProvenance.FUNCTION_CALL);
        expect(callEdge!.semanticType).toBe('CODE');
        expect(callEdge!.is_approved).toBe(true);
        expect((callEdge!.data as any).resolutionKind).toBe('symbol_index');
        expect(callEdge!.extraEdgeTag).toBe('keep-call');
        expect(incEdge!.extraEdgeTag).toBe('keep-include');

        // Self-loop preserved
        expect(res.snapshot!.edges.some((e) => e.id === 'e-kasan-self')).toBe(true);

        // Missing Edge ID -> Fail-Closed
        const missingIdState = makeRichProjectState();
        delete missingIdState.edges[0].id;
        expect(CanonicalAnalysisInputBuilder.build(missingIdState, { workspaceRoot: '/ws' }).failureCode).toBe('MISSING_EDGE_ID');

        // Duplicate Edge ID -> Fail-Closed
        const dupEdgeState = makeRichProjectState();
        dupEdgeState.edges.push({ ...dupEdgeState.edges[0] });
        expect(CanonicalAnalysisInputBuilder.build(dupEdgeState, { workspaceRoot: '/ws' }).failureCode).toBe('DUPLICATE_EDGE_ID');

        // Dangling Raw Endpoint -> Fail-Closed
        const danglingState = makeRichProjectState();
        danglingState.edges.push({ id: 'e-dangling', from: 'mm/kasan/core.c', to: 'nonexistent/file.c', type: 'CALL' });
        expect(CanonicalAnalysisInputBuilder.build(danglingState, { workspaceRoot: '/ws' }).failureCode).toBe('DANGLING_EDGE_ENDPOINT');
    });

    it('T-03: verifies 5-set mutually-exclusive Edge ID partition with delta === 0 in both FULL_PROJECT and SELECTED_CLUSTER', () => {
        const state = makeRichProjectState();
        const fullRes = CanonicalAnalysisInputBuilder.build(state, { workspaceRoot: '/ws' });
        expect(fullRes.ok).toBe(true);
        const fullAcct = fullRes.edgeIdAccounting!;
        // Priority 1 > Priority 2: e-ghost-overlap-filterb is counted ONLY in classificationExcluded (3 total), e-filterb-1 in policyExcluded (1)
        expect(fullAcct.classificationExcludedEdgeCount).toBe(3);
        expect(fullAcct.policyExcludedEdgeCount).toBe(1);
        expect(fullAcct.outOfScopeBoundaryEdgeCount).toBe(0);
        expect(fullAcct.bothOutOfScopeEdgeCount).toBe(0);
        expect(fullAcct.unexplainedDropCount).toBe(0);
        expect(fullAcct.accountedTotal).toBe(state.edges.length);

        const scopedRes = CanonicalAnalysisInputBuilder.build(state, {
            workspaceRoot: '/ws',
            scopeRequest: {
                requestedMode: 'SELECTED_CLUSTER',
                requestedClusterIds: ['folder_mm_kasan'],
                selectionSource: 'TRUSTED_DOM_EVENT'
            }
        });
        expect(scopedRes.ok).toBe(true);
        const scopedAcct = scopedRes.edgeIdAccounting!;
        expect(scopedAcct.classificationExcludedEdgeCount).toBe(3);
        expect(scopedAcct.policyExcludedEdgeCount).toBe(1);
        // 3 cross edges between mm/kasan and arch/s390/boot or kernel/sched
        expect(scopedAcct.outOfScopeBoundaryEdgeCount).toBe(3);
        // 4 s390 + 5 sched internal edges are both out of scope = 9
        expect(scopedAcct.bothOutOfScopeEdgeCount).toBe(9);
        expect(scopedAcct.internalEdgeCount).toBe(7);
        expect(scopedAcct.unexplainedDropCount).toBe(0);
        expect(scopedAcct.accountedTotal).toBe(state.edges.length);

        // Zero ID overlap between internal and outOfScopeBoundaryEdges, and exact original endpoints preserved
        const internalIds = new Set(scopedRes.snapshot!.edges.map((e) => e.id));
        for (const be of scopedRes.outOfScopeBoundaryEdges!) {
            expect(internalIds.has(be.id)).toBe(false);
            expect(be.from.startsWith('AGGREGATE_')).toBe(false);
            expect(be.to.startsWith('AGGREGATE_')).toBe(false);
        }
    });

    it('T-05: enforces filePath vs data.file contract on local REAL_FILE while allowing virtual URI nodes', () => {
        // Conflict on local REAL_FILE -> NODE_PATH_FIELD_CONFLICT
        const conflictState = makeRichProjectState();
        conflictState.nodes[0].data.file = 'mm/kasan/different.c';
        const conflictRes = CanonicalAnalysisInputBuilder.build(conflictState, { workspaceRoot: '/ws' });
        expect(conflictRes.ok).toBe(false);
        expect(conflictRes.failureCode).toBe('NODE_PATH_FIELD_CONFLICT');

        // Missing top-level filePath on local REAL_FILE (even when data.file exists) -> MISSING_TOP_LEVEL_FILE_PATH
        const missingFpState = makeRichProjectState();
        delete missingFpState.nodes[0].filePath;
        const missingRes = CanonicalAnalysisInputBuilder.build(missingFpState, { workspaceRoot: '/ws' });
        expect(missingRes.ok).toBe(false);
        expect(missingRes.failureCode).toBe('MISSING_TOP_LEVEL_FILE_PATH');

        // Virtual URI nodes (ghost:// and external://) have differing filePath vs data.file and must NOT abort
        const ghostNode = makeRichProjectState().nodes.find((n) => n.id === 'ghost://cpp/linux/module.h');
        const ghostRes = resolveCanonicalNodeFilePath(ghostNode, '/ws', true);
        expect(ghostRes).toEqual({ ok: true, skippedNonLocal: true, normalizedPath: null });
    });

    it('T-06: BoundaryGraphBuilder consumes outOfScopeBoundaryEdges for external/inbound only and enforces 4 entry invariants', () => {
        const state = makeRichProjectState();
        const scopedRes = CanonicalAnalysisInputBuilder.build(state, {
            workspaceRoot: '/ws',
            scopeRequest: {
                requestedMode: 'SELECTED_CLUSTER',
                requestedClusterIds: ['folder_mm_kasan'],
                selectionSource: 'TRUSTED_DOM_EVENT'
            }
        });
        expect(scopedRes.ok).toBe(true);

        const builder = new BoundaryGraphBuilder();
        const withBoundary = builder.build(
            [...scopedRes.snapshot!.nodes] as any,
            [...scopedRes.snapshot!.edges] as any,
            {
                workspaceRoot: '/ws',
                outOfScopeBoundaryEdges: scopedRes.outOfScopeBoundaryEdges,
                strictCanonicalPathContract: true
            }
        );
        const withoutBoundary = builder.build(
            [...scopedRes.snapshot!.nodes] as any,
            [...scopedRes.snapshot!.edges] as any,
            { workspaceRoot: '/ws', strictCanonicalPathContract: true }
        );

        const kasanWith = withBoundary.nodes.find((b) => b.id === 'mm/kasan')!;
        const kasanWithout = withoutBoundary.nodes.find((b) => b.id === 'mm/kasan')!;
        expect(kasanWith).toBeDefined();
        // internalEdges & members identical (not polluted by outOfScopeBoundaryEdges)
        expect(kasanWith.internalEdges).toBe(kasanWithout.internalEdges);
        expect(kasanWith.members).toEqual(kasanWithout.members);
        // externalEdges (+1 outbound e-cross-3) and inboundEdges (+2 inbound e-cross-1, e-cross-2) reflected!
        expect(kasanWith.externalEdges).toBe(kasanWithout.externalEdges + 1);
        expect(kasanWith.inboundEdges).toBe((kasanWithout.inboundEdges || 0) + 2);

        // Invariant violation: duplicate edge ID across internal and boundary -> Fail-Closed throw
        expect(() =>
            builder.build([...scopedRes.snapshot!.nodes] as any, [...scopedRes.snapshot!.edges] as any, {
                workspaceRoot: '/ws',
                outOfScopeBoundaryEdges: [scopedRes.snapshot!.edges[0]]
            })
        ).toThrow('BOUNDARY_CONTRACT_VIOLATION');

        // Invariant violation: AGGREGATE_ node in snapshot.nodes -> Fail-Closed throw
        expect(() =>
            builder.build(
                [...scopedRes.snapshot!.nodes, { id: 'AGGREGATE_OUT_OF_SCOPE', type: 'aggregate' }] as any,
                [...scopedRes.snapshot!.edges] as any,
                { workspaceRoot: '/ws', outOfScopeBoundaryEdges: [] }
            )
        ).toThrow('BOUNDARY_CONTRACT_VIOLATION');
    });

    it('T-07: separates requestedScope vs effectiveAnalysisPopulation, separates 3 cluster fields, preserves doc_shelf in FULL_PROJECT, and blocks system clusters', () => {
        const state = makeRichProjectState();
        const res = CanonicalAnalysisInputBuilder.build(state, { workspaceRoot: '/ws' });
        expect(res.ok).toBe(true);
        const cb = res.clusterBreakdown!;
        // 5 selectable clusters (folder_mm, folder_mm_kasan, folder_arch_s390_boot, folder_kernel_sched, folder_arch_alpha_include_asm) + 3 system
        expect(cb.totalRawClusterCount).toBe(8);
        expect(cb.totalSelectableClusterCount).toBe(5);
        expect(cb.systemVirtualClusterCount).toBe(3);
        expect(cb.effectiveScopeClusterIds.length).toBe(5);
        // Only 3 selectable + 1 doc_shelf have effective nodes (folder_mm container & folder_arch_alpha_include_asm Filter-B-emptied have 0)
        expect(cb.clustersWithEffectiveNodes.length).toBe(4);
        expect(cb.clustersWithEffectiveNodesSelectableCount).toBe(3);
        expect(cb.clustersWithEffectiveNodesNonSelectableCount).toBe(1);
        expect(cb.nonSelectableRealFileCountIncluded).toBe(1);
        // FULL_PROJECT determined strictly from effectiveScopeClusterIds === totalSelectable, NOT clustersWithEffectiveNodes!
        expect(res.requestedScope!.effectiveScopeMode).toBe('FULL_PROJECT');
        expect(res.snapshot!.nodes.some((n) => n.id === 'rust/pin-init/CONTRIBUTING.md')).toBe(true);

        // Single-predicate complementarity check
        for (const c of state.clusters) {
            const isSys = isSystemVirtualCluster(c);
            expect(isSys).toBe(['doc_shelf', 'cluster_ghost_unverified', 'cluster_ghosts'].includes(c.id));
        }

        // Selecting system cluster (cluster_ghost_unverified or doc_shelf) -> NON_SELECTABLE_SYSTEM_CLUSTER Fail-Closed
        const sysReq = CanonicalAnalysisInputBuilder.build(state, {
            workspaceRoot: '/ws',
            scopeRequest: {
                requestedMode: 'SELECTED_CLUSTER',
                requestedClusterIds: ['cluster_ghost_unverified'],
                selectionSource: 'TRUSTED_DOM_EVENT'
            }
        });
        expect(sysReq.ok).toBe(false);
        expect(sysReq.failureCode).toBe('NON_SELECTABLE_SYSTEM_CLUSTER');

        // Selecting unknown cluster ID -> UNKNOWN_REQUESTED_CLUSTER_ID Fail-Closed
        const unknownReq = CanonicalAnalysisInputBuilder.build(state, {
            workspaceRoot: '/ws',
            scopeRequest: {
                requestedMode: 'SELECTED_CLUSTER',
                requestedClusterIds: ['folder_does_not_exist'],
                selectionSource: 'TRUSTED_DOM_EVENT'
            }
        });
        expect(unknownReq.ok).toBe(false);
        expect(unknownReq.failureCode).toBe('UNKNOWN_REQUESTED_CLUSTER_ID');

        // Parent + child cluster dedup: selecting folder_mm + folder_mm_kasan normalizes requestedClusterIds to ['folder_mm']
        const parentChildReq = CanonicalAnalysisInputBuilder.build(state, {
            workspaceRoot: '/ws',
            scopeRequest: {
                requestedMode: 'SELECTED_CLUSTER',
                requestedClusterIds: ['folder_mm_kasan', 'folder_mm'],
                selectionSource: 'TRUSTED_DOM_EVENT'
            }
        });
        expect(parentChildReq.ok).toBe(true);
        expect(parentChildReq.requestedScope!.requestedClusterIds).toEqual(['folder_mm']);
        expect(parentChildReq.clusterBreakdown!.effectiveScopeClusterIds).toEqual(['folder_mm', 'folder_mm_kasan']);
    });

    it('T-08: canonicalHashVersion 2 is invariant to key/collection order and -0/undefined, but distinguishes semantic/policy/nested-array changes', () => {
        const s1 = makeRichProjectState();
        const s2 = makeRichProjectState();
        s2.nodes.reverse();
        s2.edges.reverse();
        s2.clusters.reverse();
        // Object key order + -0 + undefined property omitted
        s2.nodes[0] = {
            ...s2.nodes[0],
            zeroTest: -0,
            omittedProp: undefined
        };
        s1.nodes[s1.nodes.length - 1] = {
            ...s1.nodes[s1.nodes.length - 1],
            zeroTest: 0
        };

        const r1 = CanonicalAnalysisInputBuilder.build(s1, { workspaceRoot: '/ws' });
        const r2 = CanonicalAnalysisInputBuilder.build(s2, { workspaceRoot: '/ws' });
        expect(r1.ok && r2.ok).toBe(true);
        expect(r1.analysisInputIdentity!.canonicalHashVersion).toBe(CANONICAL_HASH_VERSION);
        expect(r1.analysisInputIdentity!.analysisGraphSha256).toBe(r2.analysisInputIdentity!.analysisGraphSha256);

        // Nested array order MUST be preserved (order-sensitive!) -> different hash input
        const s3 = makeRichProjectState();
        (s3.nodes[0].data as any).extMeta.orderSensitive = [1, 2, 3]; // was [3, 1, 2]
        const r3 = CanonicalAnalysisInputBuilder.build(s3, { workspaceRoot: '/ws' });
        expect(r3.analysisInputIdentity!.analysisGraphSha256).not.toBe(r1.analysisInputIdentity!.analysisGraphSha256);

        // edge.data change -> different hash
        const s4 = makeRichProjectState();
        s4.edges[0].data.resolutionKind = 'heuristic';
        const r4 = CanonicalAnalysisInputBuilder.build(s4, { workspaceRoot: '/ws' });
        expect(r4.analysisInputIdentity!.analysisGraphSha256).not.toBe(r1.analysisInputIdentity!.analysisGraphSha256);

        // filterPoliciesApplied order change -> different hash
        const hOrder1 = computeCanonicalAnalysisInputSha256({
            nodes: r1.snapshot!.nodes,
            edges: r1.snapshot!.edges,
            outOfScopeBoundaryEdges: [],
            clusters: r1.snapshot!.clusters,
            filterPoliciesApplied: ['A', 'B'],
            filterPolicyVersion: CANONICAL_FILTER_POLICY_VERSION,
            classificationContractVersion: CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
            requestedScope: { requestedMode: 'FULL_PROJECT', requestedClusterIds: [], effectiveScopeMode: 'FULL_PROJECT' },
            effectiveScopeClusterIds: ['folder_mm']
        });
        const hOrder2 = computeCanonicalAnalysisInputSha256({
            nodes: r1.snapshot!.nodes,
            edges: r1.snapshot!.edges,
            outOfScopeBoundaryEdges: [],
            clusters: r1.snapshot!.clusters,
            filterPoliciesApplied: ['B', 'A'],
            filterPolicyVersion: CANONICAL_FILTER_POLICY_VERSION,
            classificationContractVersion: CANONICAL_CLASSIFICATION_CONTRACT_VERSION,
            requestedScope: { requestedMode: 'FULL_PROJECT', requestedClusterIds: [], effectiveScopeMode: 'FULL_PROJECT' },
            effectiveScopeClusterIds: ['folder_mm']
        });
        expect(hOrder1).not.toBe(hOrder2);
        expect(canonicalJsonStringify({ b: 1, a: -0, c: undefined })).toBe('{"a":0,"b":1}');
    });

    it('T-09: supports schemaVersion 1 legacy reads and strictly validates schemaVersion 2 canonical payloads', () => {
        const state = makeRichProjectState();
        const sha = computeProjectStateSha256(Buffer.from(JSON.stringify(state), 'utf-8'));
        const v1Identity = buildAnalysisInputIdentity(state, ['BUILD_OR_PACKAGING_ASSET']);
        const v1Payload = {
            runId: 'run-v1',
            scopeMode: 'FULL_PROJECT',
            executionMeta: {
                schemaVersion: 1,
                runId: 'run-v1',
                inputStatus: 'VALID',
                analysisStatus: 'COMPLETED',
                analyzerCount: 8,
                completedAnalyzerCount: 8,
                failedAnalyzers: [],
                rawInputNodeCount: state.nodes.length,
                rawInputEdgeCount: state.edges.length,
                rawInputClusterCount: state.clusters.length,
                effectiveNodeCount: state.nodes.length,
                effectiveEdgeCount: state.edges.length,
                effectiveClusterCount: state.clusters.length,
                timestamp: 1700000000000
            },
            projectSnapshotIdentity: {
                projectStateSha256: sha,
                rawNodeCount: state.nodes.length,
                rawEdgeCount: state.edges.length,
                rawClusterCount: state.clusters.length
            },
            analysisInputIdentity: v1Identity,
            evidenceBundle: { version: 1, timestamp: 1700000000000, findings: [] }
        };
        const evalV1 = evaluateEvidenceTrust(v1Payload);
        expect(evalV1.trustStatus).toBe('CONTRACT_VALIDATED');
        expect(evalV1.evidenceSchemaVersion).toBe(1);
        expect(evalV1.canonicalContractAvailable).toBe(false);

        // Corrupt v2 (unexplainedDropCount !== 0) -> MISSING_OR_CORRUPT
        const built = CanonicalAnalysisInputBuilder.build(state, { workspaceRoot: '/ws' });
        const corruptV2: any = {
            runId: 'run-v2',
            scopeMode: 'FULL_PROJECT',
            executionMeta: {
                ...v1Payload.executionMeta,
                schemaVersion: 2,
                runId: 'run-v2',
                effectiveNodeCount: built.snapshot!.nodes.length,
                effectiveEdgeCount: built.snapshot!.edges.length,
                effectiveClusterCount: built.snapshot!.clusters.length
            },
            projectSnapshotIdentity: v1Payload.projectSnapshotIdentity,
            analysisInputIdentity: built.analysisInputIdentity,
            requestedScope: built.requestedScope,
            effectiveAnalysisPopulation: built.effectiveAnalysisPopulation,
            edgeIdAccounting: { ...built.edgeIdAccounting, unexplainedDropCount: 1 },
            derivedDisplay: built.derivedDisplay,
            evidenceBundle: { version: 1, timestamp: 1700000000000, findings: [] }
        };
        expect(evaluateEvidenceTrust(corruptV2).trustStatus).toBe('MISSING_OR_CORRUPT');
    });

    it('T-11: enforces P0-D-A-2 3-state selection corruption Fail-Closed (never maps corrupt values to DEFAULT_FULL_PROJECT)', () => {
        const clearLedger: SelectionLedgerState = {
            state: 'CLEAR',
            isTrusted: false,
            origin: 'NONE',
            domEventType: null,
            mutationId: 0,
            eventTimestamp: null,
            boundSelection: null
        };

        // Auditor mandatory case: selectedClusterId=123, selectedNode={unexpected:true}, selectedNodes=new Set(), ledger=CLEAR
        const corruptRes = evaluateSelectionToScopeRequest({
            selectionState: {
                selectedClusterId: 123,
                selectedNode: { unexpected: true },
                selectedNodes: new Set()
            },
            ledger: clearLedger,
            currentMutationSeq: 0
        });
        expect(corruptRes.ok).toBe(false);
        if (!corruptRes.ok) {
            expect(corruptRes.code).toBe('INVALID_CORRUPT_SELECTION_STATE');
            expect(corruptRes.reasons).toContain('INVALID_CLUSTER_SELECTION');
            expect(corruptRes.reasons).toContain('INVALID_PRIMARY_NODE_SELECTION');
        }

        // Non-Set selectedNodes container -> INVALID_CORRUPT_SELECTION_STATE
        const badContainer = evaluateSelectionToScopeRequest({
            selectionState: { selectedClusterId: null, selectedNode: null, selectedNodes: ['a'] },
            ledger: clearLedger,
            currentMutationSeq: 0
        });
        expect(badContainer.ok).toBe(false);
        if (!badContainer.ok) expect(badContainer.code).toBe('INVALID_CORRUPT_SELECTION_STATE');

        // Duplicate Node ID across distinct Node objects -> INVALID_CORRUPT_SELECTION_STATE
        const dupObjRes = evaluateSelectionToScopeRequest({
            selectionState: {
                selectedClusterId: null,
                selectedNode: null,
                selectedNodes: new Set([{ id: 'mm/kasan/core.c' }, { id: 'mm/kasan/core.c' }])
            },
            ledger: clearLedger,
            currentMutationSeq: 0
        });
        expect(dupObjRes.ok).toBe(false);
        if (!dupObjRes.ok) expect(dupObjRes.reasons).toContain('DUPLICATE_SELECTED_NODE_ID');

        // Truly empty selection + CLEAR ledger -> DEFAULT_FULL_PROJECT
        const emptyOk = evaluateSelectionToScopeRequest({
            selectionState: { selectedClusterId: null, selectedNode: null, selectedNodes: new Set() },
            ledger: clearLedger,
            currentMutationSeq: 0
        });
        expect(emptyOk.ok).toBe(true);
        if (emptyOk.ok) {
            expect(emptyOk.request.requestedMode).toBe('FULL_PROJECT');
            expect(emptyOk.request.selectionSource).toBe('DEFAULT_FULL_PROJECT');
        }

        // Empty selection + ACTIVE ledger (untracked wipe) -> STALE_OR_UNTRUSTED_SELECTION
        const activeOnEmpty = evaluateSelectionToScopeRequest({
            selectionState: { selectedClusterId: null, selectedNode: null, selectedNodes: new Set() },
            ledger: { ...clearLedger, state: 'ACTIVE', isTrusted: true, mutationId: 1 },
            currentMutationSeq: 1
        });
        expect(activeOnEmpty.ok).toBe(false);
        if (!activeOnEmpty.ok) expect(activeOnEmpty.code).toBe('STALE_OR_UNTRUSTED_SELECTION');

        // Simultaneous cluster + node selection -> CONFLICTING_CLUSTER_AND_NODE_SELECTION
        const conflictComb = evaluateSelectionToScopeRequest({
            selectionState: {
                selectedClusterId: 'folder_mm_kasan',
                selectedNode: { id: 'mm/kasan/core.c' },
                selectedNodes: new Set([{ id: 'mm/kasan/core.c' }])
            },
            ledger: clearLedger,
            currentMutationSeq: 0
        });
        expect(conflictComb.ok).toBe(false);
        if (!conflictComb.ok) expect(conflictComb.code).toBe('CONFLICTING_CLUSTER_AND_NODE_SELECTION');

        // Orphan selectedNode -> PRIMARY_NODE_NOT_IN_SELECTED_SET
        const orphanPrimary = evaluateSelectionToScopeRequest({
            selectionState: {
                selectedClusterId: null,
                selectedNode: { id: 'mm/kasan/core.c' },
                selectedNodes: new Set([{ id: 'mm/kasan/init.c' }])
            },
            ledger: clearLedger,
            currentMutationSeq: 0
        });
        expect(orphanPrimary.ok).toBe(false);
        if (!orphanPrimary.ok) expect(orphanPrimary.code).toBe('PRIMARY_NODE_NOT_IN_SELECTED_SET');

        // Valid trusted multi-node selection -> TRUSTED_DOM_EVENT + derived requestedClusterIds
        const n1 = { id: 'mm/kasan/core.c', cluster_id: 'folder_mm_kasan' };
        const n2 = { id: 'arch/s390/boot/ipl_report.c', cluster_id: 'folder_arch_s390_boot' };
        const nodeIds = ['arch/s390/boot/ipl_report.c', 'mm/kasan/core.c'];
        const taggedKeys = buildTaggedSelectionKeys(null, null, nodeIds);
        const trustedMulti = evaluateSelectionToScopeRequest({
            selectionState: { selectedClusterId: null, selectedNode: null, selectedNodes: new Set([n1, n2]) },
            ledger: {
                state: 'ACTIVE',
                isTrusted: true,
                origin: 'CANVAS_BOX_SELECT',
                domEventType: 'mouseup',
                mutationId: 7,
                eventTimestamp: 1700000000123,
                boundSelection: { clusterId: null, primaryNodeId: null, nodeIds, taggedKeys }
            },
            currentMutationSeq: 7,
            nodesById: new Map([
                [n1.id, n1],
                [n2.id, n2]
            ]),
            clustersById: new Map([
                ['folder_mm_kasan', { id: 'folder_mm_kasan', type: 'folder' }],
                ['folder_arch_s390_boot', { id: 'folder_arch_s390_boot', type: 'folder' }]
            ])
        });
        expect(trustedMulti.ok).toBe(true);
        if (trustedMulti.ok) {
            expect(trustedMulti.request.selectionSource).toBe('TRUSTED_DOM_EVENT');
            expect(trustedMulti.request.requestedClusterIds).toEqual(['folder_arch_s390_boot', 'folder_mm_kasan']);
        }
    });

    it('T-10 & T-12: end-to-end VirtualDebugger (v2) -> ReportBundleGenerator (cacheless deterministic rebuild) -> A1 Gate 4 PASS & Lineage verified', async () => {
        const state = makeRichProjectState();
        const ws = createWorkspaceWithState(state);
        const ssotSha = computeProjectStateSha256(fs.readFileSync(path.join(ws, 'synapse_data', 'project_state.json')));

        const vd = new VirtualDebugger();
        const vdRes = await vd.performVirtualDebug(
            state as any,
            ws,
            undefined,
            undefined,
            undefined,
            'DEFAULT_FULL_PROJECT',
            undefined,
            {
                scopeRequest: {
                    requestedMode: 'FULL_PROJECT',
                    requestedClusterIds: [],
                    selectionSource: 'DEFAULT_FULL_PROJECT'
                },
                requireEdgeId: true,
                strictRealFileClassification: true
            }
        );

        expect(vdRes.persistenceStatus).toBe('SAVED');
        expect(Object.isFrozen(vdRes.analysisSnapshot)).toBe(true);
        expect(Object.isFrozen(vdRes.analysisSnapshot!.nodes[0])).toBe(true);
        expect(vdRes.analysisInputIdentity!.canonicalHashVersion).toBe(2);
        expect(vdRes.analysisInputIdentity!.hasAggregateNodes).toBe(false);
        expect(vdRes.requestedScope!.effectiveScopeMode).toBe('FULL_PROJECT');

        // Verify saved simulation_evidence.json passes v2 trust contract
        const simEvPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
        const simEvParsed = JSON.parse(fs.readFileSync(simEvPath, 'utf-8'));
        const trust = evaluateEvidenceTrust(simEvParsed);
        expect(trust.trustStatus).toBe('CONTRACT_VALIDATED');
        expect(trust.evidenceSchemaVersion).toBe(2);
        expect(trust.savedScopeMode).toBe('FULL_PROJECT');
        expect(trust.savedEdgeIdAccounting!.unexplainedDropCount).toBe(0);

        // Generate ARCHITECT_REPORT WITHOUT cachedVirtualDebugSession (tests deterministic SSoT rebuild + SHA verification!)
        // Deliberately pass a forged UI target string to prove display strings are NEVER trusted!
        const archPath = await ReportBundleGenerator.generateBundle(
            {
                snapshot: state,
                projectSnapshot: state,
                projectSnapshotIdentity: {
                    projectStateSha256: ssotSha,
                    rawNodeCount: state.nodes.length,
                    rawEdgeCount: state.edges.length,
                    rawClusterCount: state.clusters.length
                },
                workspaceRoot: ws,
                metrics: { topImpactFiles: [], systemAssemblyPoints: [] }
            },
            ws,
            {
                command: 'fetchArchitectureReport',
                scope: 'SELECTED_CLUSTER',
                target: 'FORGED_UI_TARGET_MUST_BE_IGNORED',
                selectionSource: 'USER_SELECTED'
            }
        );

        const archMd = fs.readFileSync(archPath, 'utf-8');
        // Forged UI target must NOT appear; verified FULL_PROJECT & DEFAULT_FULL_PROJECT + Lineage IDs MUST appear
        expect(archMd).not.toContain('FORGED_UI_TARGET_MUST_BE_IGNORED');
        expect(archMd).toContain('| **Scope** | FULL_PROJECT |');
        expect(archMd).toContain('| **Selection Source** | DEFAULT_FULL_PROJECT |');
        expect(archMd).toContain('| **Effective Analysis Population** |');
        expect(archMd).toContain(`| **Run ID** | \`${vdRes.runId}\` |`);
        expect(archMd).toContain(`| **Project SSoT SHA-256** | \`${ssotSha}\` |`);
        expect(archMd).toContain(`| **Analysis Snapshot SHA-256** | \`${vdRes.analysisInputIdentity!.analysisGraphSha256}\` |`);

        // A1 SystemCoreDetector MUST have passed unrelaxed Gate 4 and detected mm/kasan (even though mm/kasan/report.c & report_generic.c exist!)
        expect(archMd).toContain('mm/kasan');
        expect(archMd).not.toContain('Architectural structural scan observed 0 system cores');

        // Verify SystemCoreDetector fails closed on filterPolicyVersion mismatch
        const mismatchedSimContext = {
            ...simEvParsed,
            analysisInputIdentity: { ...simEvParsed.analysisInputIdentity, filterPolicyVersion: 'wrong-version' }
        };
        const a1Mismatch = new SystemCoreDetector().detect(
            { snapshot: vdRes.analysisSnapshot, workspaceRoot: ws },
            mismatchedSimContext
        );
        expect(a1Mismatch).toEqual([]);
    });

    it('P0-11: EntryPointDetector preserves Snapshot immutability on mutable and deeply frozen snapshots', () => {
        const rawState = makeRichProjectState();
        // Add an explicit test-role root and a secondary dependency root with distinct outDegree
        rawState.nodes.push(
            makeRealNode('src/entry_top.ts', 'folder_mm_kasan'),
            makeRealNode('src/entry_mid.ts', 'folder_mm_kasan'),
            makeRealNode('src/entry_test.ts', 'folder_mm_kasan', { role: 'TEST' })
        );
        rawState.edges.push(
            { id: 'e_ep_1', from: 'src/entry_top.ts', to: 'mm/kasan/report.c', type: 'reference', data: { kind: 'ref' } },
            { id: 'e_ep_2', from: 'src/entry_top.ts', to: 'mm/kasan/report_generic.c', type: 'reference', data: { kind: 'ref' } },
            { id: 'e_ep_3', from: 'src/entry_top.ts', to: 'mm/kasan/common.c', type: 'reference', data: { kind: 'ref' } },
            { id: 'e_ep_4', from: 'src/entry_mid.ts', to: 'mm/kasan/common.c', type: 'reference', data: { kind: 'ref' } },
            { id: 'e_ep_5', from: 'src/entry_test.ts', to: 'mm/kasan/common.c', type: 'reference', data: { kind: 'ref' } }
        );

        const beforeJson = canonicalJsonStringify(rawState);
        const beforeCanon = CanonicalAnalysisInputBuilder.build(rawState, {
            workspaceRoot: '/tmp/ep-immutability',
            scopeRequest: { requestedMode: 'FULL_PROJECT', requestedClusterIds: [], selectionSource: 'DEFAULT_FULL_PROJECT' },
            requireEdgeId: true,
            strictRealFileClassification: true
        });
        expect(beforeCanon.ok).toBe(true);
        const beforeSha = beforeCanon.analysisInputIdentity!.analysisGraphSha256;

        for (const n of rawState.nodes) {
            expect('fanIn' in n).toBe(false);
            expect('fanOut' in n).toBe(false);
        }

        const detector = new EntryPointDetector();
        const mutableFindings = detector.detect({ snapshot: rawState, workspaceRoot: '' });

        // 1. Mutable snapshot must remain completely untouched
        expect(canonicalJsonStringify(rawState)).toBe(beforeJson);
        for (const n of rawState.nodes) {
            expect('fanIn' in n).toBe(false);
            expect('fanOut' in n).toBe(false);
        }
        const afterCanon = CanonicalAnalysisInputBuilder.build(rawState, {
            workspaceRoot: '/tmp/ep-immutability',
            scopeRequest: { requestedMode: 'FULL_PROJECT', requestedClusterIds: [], selectionSource: 'DEFAULT_FULL_PROJECT' },
            requireEdgeId: true,
            strictRealFileClassification: true
        });
        expect(afterCanon.ok).toBe(true);
        expect(afterCanon.analysisInputIdentity!.analysisGraphSha256).toBe(beforeSha);

        // 2. Deeply frozen snapshot must execute without throwing and produce identical findings/ordering/metadata
        const deepFreeze = <T>(v: T): T => {
            if (v && typeof v === 'object' && !Object.isFrozen(v)) {
                Object.freeze(v);
                if (Array.isArray(v)) v.forEach(deepFreeze);
                else Object.values(v as Record<string, unknown>).forEach(deepFreeze);
            }
            return v;
        };
        const frozenState = deepFreeze(JSON.parse(JSON.stringify(rawState)));
        const frozenFindings = detector.detect({ snapshot: frozenState, workspaceRoot: '' });

        expect(mutableFindings.length).toBeGreaterThan(0);
        expect(mutableFindings[0].targetId).toBe('src/entry_top.ts');
        expect(mutableFindings.some((f) => f.targetId === 'src/entry_test.ts')).toBe(false);
        expect(frozenFindings.map((f) => ({
            patternId: f.patternId,
            targetScope: f.targetScope,
            targetId: f.targetId,
            confidence: f.confidence,
            desc: f.evidence[0].description,
            meta: f.evidence[0].metadata,
            pred: f.evidence[0].predicate,
            basis: f.evidence[0].selectionBasis
        }))).toEqual(mutableFindings.map((f) => ({
            patternId: f.patternId,
            targetScope: f.targetScope,
            targetId: f.targetId,
            confidence: f.confidence,
            desc: f.evidence[0].description,
            meta: f.evidence[0].metadata,
            pred: f.evidence[0].predicate,
            basis: f.evidence[0].selectionBasis
        })));
    });

    it('P0-12: ReportBundleGenerator Cacheless B4->B5->B6 reusing identical projectSnapshot preserves hash with zero ANALYSIS_INPUT_MISMATCH', async () => {
        const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-p0-cacheless-reuse-'));
        tmpDirs.push(ws);
        const state = makeRichProjectState();
        fs.mkdirSync(path.join(ws, 'synapse_data'), { recursive: true });
        const ssotPath = path.join(ws, 'synapse_data', 'project_state.json');
        const ssotRaw = JSON.stringify(state);
        fs.writeFileSync(ssotPath, ssotRaw, 'utf-8');
        const ssotSha = computeProjectStateSha256(Buffer.from(ssotRaw, 'utf-8'));

        const scopeReq = {
            requestedMode: 'SELECTED_CLUSTER' as const,
            requestedClusterIds: ['folder_mm_kasan'],
            selectionSource: 'API_CALL' as const
        };
        const vd = new VirtualDebugger();
        const vdRes = await vd.performVirtualDebug(
            state as any,
            ws,
            undefined,
            undefined,
            undefined,
            scopeReq.selectionSource,
            undefined,
            { scopeRequest: scopeReq, requireEdgeId: true, strictRealFileClassification: true }
        );
        expect(vdRes.persistenceStatus).toBe('SAVED');
        const expectedGraphSha = vdRes.analysisInputIdentity!.analysisGraphSha256;

        // Reuse the EXACT same projectSnapshot object across 3 consecutive Cacheless generateBundle calls
        const sharedProjectSnapshot = JSON.parse(ssotRaw);
        const beforeSnapJson = canonicalJsonStringify(sharedProjectSnapshot);
        const commands = ['fetchArchitectureReport', 'fetchOnboardingReport', 'fetchSimulationDebug'] as const;

        for (const cmd of commands) {
            const mdPath = await ReportBundleGenerator.generateBundle(
                {
                    snapshot: sharedProjectSnapshot,
                    projectSnapshot: sharedProjectSnapshot,
                    projectSnapshotIdentity: {
                        projectStateSha256: ssotSha,
                        rawNodeCount: sharedProjectSnapshot.nodes.length,
                        rawEdgeCount: sharedProjectSnapshot.edges.length,
                        rawClusterCount: sharedProjectSnapshot.clusters.length
                    },
                    cachedVirtualDebugSession: undefined,
                    workspaceRoot: ws,
                    metrics: { topImpactFiles: [], systemAssemblyPoints: [] }
                },
                ws,
                { command: cmd }
            );
            const md = fs.readFileSync(mdPath, 'utf-8');
            expect(md).not.toContain('ANALYSIS_INPUT_MISMATCH');
            expect(md).toContain('| **Scope** | SELECTED_CLUSTER |');
            expect(md).toContain('| **Selection Source** | API_CALL |');
            expect(md).toContain(`| **Analysis Snapshot SHA-256** | \`${expectedGraphSha}\` |`);

            // Snapshot must remain unmutated after every single call
            expect(canonicalJsonStringify(sharedProjectSnapshot)).toBe(beforeSnapJson);
            for (const n of sharedProjectSnapshot.nodes) {
                expect('fanIn' in n).toBe(false);
                expect('fanOut' in n).toBe(false);
            }
            const rebuildCheck = CanonicalAnalysisInputBuilder.build(sharedProjectSnapshot, {
                workspaceRoot: ws,
                scopeRequest: scopeReq,
                requireEdgeId: false,
                strictRealFileClassification: true
            });
            expect(rebuildCheck.ok).toBe(true);
            expect(rebuildCheck.analysisInputIdentity!.analysisGraphSha256).toBe(expectedGraphSha);
        }
    });
});
