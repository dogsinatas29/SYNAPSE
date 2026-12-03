import { ProjectState, Node, Edge } from '../types/schema';
import { ArchitectureAnalysisEngine } from '../core/analysis/ArchitectureAnalysisEngine';
import { BoundaryAnalyzer } from '../core/analysis/analyzers/BoundaryAnalyzer';
import { BoundaryGraphBuilder } from '../core/analysis/analyzers/BoundaryGraphBuilder';
import { AnalysisContext, ArchitectureAnalyzer } from '../core/analysis/types';
import {
    AXIS_A_GOVERNANCE_BOUNDARY,
    buildFailedAxisAObservation,
    evaluateAxisAPipelineContracts
} from '../core/analysis/AxisAContractBridge';
import { buildDirectoryTree, isDocFile } from '../core/DirectoryTreeBuilder';
import { buildNodes } from '../core/NodeBuilder';
import { PlatformHeaderPolicy } from '../core/analysis/PlatformHeaderPolicy';
import { SystemCoreDetector } from '../core/analysis/patterns/detectors/SystemCoreDetector';
import { BoundaryPatternDetector } from '../core/analysis/patterns/detectors/BoundaryPatternDetector';
import { PatternId } from '../core/analysis/patterns/PatternId';
import { EvidenceType } from '../core/reporting/types';
import { Logger } from '../utils/Logger';
import {
    normalizeWorkspaceFilePath,
    partitionFilesG1,
    partitionFilesG2
} from '../core/analysis/AxisASemanticsContract';
import { summarizeNodeClassifications } from '../core/analysis/AxisANodeClassificationContract';
import { validateSplitLineage } from '../core/analysis/AxisASplitLineageContract';

function makeFileNode(id: string, filePath?: string, overrides: Partial<Node> = {}): Node {
    const resolvedPath = filePath ?? id;
    return {
        id,
        filePath: resolvedPath,
        status: 'confirmed',
        type: 'source',
        cluster_id: 'cluster_default',
        data: { file: resolvedPath },
        ...overrides
    };
}

function makeEdge(id: string, from: string, to: string, weight = 1): Edge {
    return { id, from, to, weight };
}

function deepFreeze<T>(obj: T): T {
    if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
        Object.freeze(obj);
        for (const key of Object.keys(obj as Record<string, unknown>)) {
            deepFreeze((obj as Record<string, unknown>)[key]);
        }
    }
    return obj;
}

describe('Axis A Phase 3 — Unit 1~3 Pipeline Wiring Integration', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('Unit 2 & Unit 1 parity + D1~D4 UNRESOLVED + normalization exclusions across real node mix', () => {
        const nodes: Node[] = [
            makeFileNode('/workspace/proj/src/a0.ts'),
            makeFileNode('/workspace/proj/src/a1.ts'),
            makeFileNode('/workspace/proj/src/a2.ts'),
            makeFileNode('/workspace/proj/src/a3.ts'),
            makeFileNode('/workspace/proj/src/a4.ts'),
            makeFileNode('/workspace/proj/docs/readme.md', '/workspace/proj/docs/readme.md', {
                type: 'documentation'
            }),
            makeFileNode('/outside/other/leak.ts'),
            makeFileNode('\\\\server\\share\\unc.ts'),
            makeFileNode('ghost://src/missing.ts', 'ghost://src/missing.ts', {
                status: 'ghost',
                type: 'source'
            }),
            makeFileNode('external://react', 'external://react', {
                status: 'ghost',
                type: 'external'
            }),
            makeFileNode('AGGREGATE_cluster_1', 'AGGREGATE_cluster_1', {
                status: 'confirmed',
                type: 'aggregate'
            }),
            {
                id: 'sym_foo',
                status: 'confirmed',
                type: 'symbol'
            } as Node,
            {
                id: '   ',
                status: 'unknown',
                type: 'other'
            } as Node
        ];
        const edges: Edge[] = [
            makeEdge('e1', '/workspace/proj/src/a0.ts', '/workspace/proj/src/a1.ts'),
            makeEdge('e2', '/workspace/proj/src/a1.ts', '/workspace/proj/src/a2.ts'),
            makeEdge('e3', '/workspace/proj/src/a2.ts', '/workspace/proj/src/a3.ts'),
            makeEdge('e4', '/workspace/proj/src/a3.ts', '/workspace/proj/src/a4.ts')
        ];

        const engine = new ArchitectureAnalysisEngine();
        engine.registerAnalyzer(new BoundaryAnalyzer());
        const outcome = engine.runWithSummary({ nodes, edges, clusters: [] }, [], '/workspace/proj');

        expect(outcome.axisAContractObservation).toBeDefined();
        const obs = outcome.axisAContractObservation!;
        expect(obs.status).toBe('OBSERVED');
        if (obs.status !== 'OBSERVED') throw new Error('Expected OBSERVED');

        // Governance boundaries frozen
        expect(obs.governance).toEqual(AXIS_A_GOVERNANCE_BOUNDARY);
        expect(obs.governance.d1Status).toBe('UNRESOLVED');
        expect(obs.governance.d2Status).toBe('UNRESOLVED');
        expect(obs.governance.d3Status).toBe('PENDING_D3_POLICY');
        expect(obs.governance.d4Status).toBe('FORMULA_UNDECIDED');
        expect(obs.governance.gate4Contract).toBe('INVALID_ON_COLLISION');

        // Unit 2 exact parity with standalone contract
        expect(obs.nodeClassification.policyFinalizedKind).toBe('UNVERIFIED');
        expect(obs.nodeClassification.summary).toEqual(summarizeNodeClassifications(nodes));
        expect(obs.nodeClassification.summary.policyDecisionStatus).toBe('PENDING_D3_POLICY');

        // Unit 1 exact parity with standalone contract
        const expectedRealFiles = [
            'src/a0.ts',
            'src/a1.ts',
            'src/a2.ts',
            'src/a3.ts',
            'src/a4.ts',
            'docs/readme.md'
        ];
        expect(obs.partition.workspaceRootProvided).toBe(true);
        expect(obs.partition.realFileCandidateCount).toBe(8);
        expect(obs.partition.normalizedRealFileCount).toBe(6);
        expect(obs.partition.normalizedRealFiles).toEqual(expectedRealFiles);
        expect(obs.partition.pathFormatCounts).toEqual({
            WIN_DRIVE_ABS: 0,
            POSIX_ABS: 6,
            RELATIVE: 0
        });
        expect(obs.partition.exclusionCounts.EXCLUDED_OUT_OF_WORKSPACE).toBe(1);
        expect(obs.partition.exclusionCounts.EXCLUDED_UNSUPPORTED_UNC).toBe(1);
        expect(obs.partition.pathNormalizationExclusions).toEqual([
            {
                nodeId: '/outside/other/leak.ts',
                rawPath: '/outside/other/leak.ts',
                reason: 'EXCLUDED_OUT_OF_WORKSPACE'
            },
            {
                nodeId: '\\\\server\\share\\unc.ts',
                rawPath: '\\\\server\\share\\unc.ts',
                reason: 'EXCLUDED_UNSUPPORTED_UNC'
            }
        ]);

        const expectedG1 = partitionFilesG1(expectedRealFiles);
        expect(obs.partition.g1).toEqual(expectedG1);
        // P5-01 & P5-04a: Virtual URIs, out-of-workspace/UNC paths, and synthetics are filtered;
        // workspace-relative normalization yields VALID boundaryId 'src' and VALID G2 parity!
        const directBuilderRes = new BoundaryGraphBuilder().build(nodes, edges, {
            workspaceRoot: '/workspace/proj'
        });
        expect(directBuilderRes.nodes.map(b => b.id)).toEqual(['src']);
        expect(obs.partition.g2).toEqual(
            partitionFilesG2(
                expectedRealFiles,
                directBuilderRes.nodes.map(b => ({ id: b.id, members: b.members })),
                '/workspace/proj'
            )
        );
        expect(obs.partition.g2.status).toBe('VALID');
        expect(obs.partition.g2.units).toHaveLength(2);
        expect(obs.splitLineage.entries.some(e => String(e.candidateId).startsWith('ghost://'))).toBe(false);
        expect(obs.splitLineage.entries.some(e => String(e.candidateId).startsWith('external://'))).toBe(false);
        expect(obs.splitLineage.entries.some(e => e.candidateId === '')).toBe(false);
        expect(normalizeWorkspaceFilePath('/workspace/proj/src/a0.ts', '/workspace/proj')).toEqual({
            ok: true,
            normalizedPath: 'src/a0.ts',
            pathFormat: 'POSIX_ABS'
        });
    });

    test('P5-02 & P5-04a: excludes status=ghost & leading-slash paths from BoundaryGraphBuilder while preserving uncollectedInternalGhostCount & Unit 1 Gate 2/4 INVALID contract', () => {
        // P5-02 & P5-04a: status='ghost' (both external & resolvableInternal) and leading-slash '/b.md'
        // are excluded by BoundaryGraphBuilder -> promoted boundary 'alpha' contains ONLY REAL_FILE members -> g2 VALID
        const mixedNodes: Node[] = [
            makeFileNode('alpha/f0.ts'),
            makeFileNode('alpha/f1.ts'),
            makeFileNode('alpha/f2.ts'),
            makeFileNode('alpha/f3.ts'),
            makeFileNode('alpha/f4.ts'),
            makeFileNode('alpha/ghost_member.ts', 'alpha/ghost_member.ts', {
                status: 'ghost',
                type: 'documentation',
                data: {
                    file: 'alpha/ghost_member.ts',
                    ghost_classification: 'resolvableInternal'
                }
            }),
            makeFileNode('/b.md', '/b.md', {
                status: 'ghost',
                type: 'documentation',
                data: {
                    file: '/b.md',
                    ghost_classification: 'validExternal'
                }
            })
        ];
        const mixedEdges: Edge[] = [
            makeEdge('ge1', 'alpha/f0.ts', 'alpha/f1.ts'),
            makeEdge('ge2', 'alpha/f1.ts', 'alpha/f2.ts'),
            makeEdge('ge3', 'alpha/f2.ts', 'alpha/f3.ts'),
            makeEdge('ge4', 'alpha/f3.ts', 'alpha/f4.ts')
        ];

        const builder = new BoundaryGraphBuilder();
        const builderRes = builder.build(mixedNodes, mixedEdges);
        expect(builderRes.nodes.map(n => n.id)).toEqual(['alpha']);
        expect(builderRes.nodes[0].members).toHaveLength(5);
        expect(builderRes.axisAContractObservation?.status).toBe('OBSERVED');
        if (builderRes.axisAContractObservation?.status === 'OBSERVED') {
            expect(builderRes.axisAContractObservation.partition.g2.status).toBe('VALID');
            expect(builderRes.axisAContractObservation.nodeClassification.uncollectedInternalGhostCount).toBe(1);
            expect(
                builderRes.axisAContractObservation.splitLineage.entries.some(e => e.candidateId === '')
            ).toBe(false);
        }

        // Preserve proof that Unit 1 contract STILL rejects Gate 2 & Gate 4 collisions as INVALID
        const gate2Obs = evaluateAxisAPipelineContracts({
            nodes: mixedNodes,
            promotedBoundaries: [{ id: 'alpha', members: [...builderRes.nodes[0].members, 'alpha/ghost_member.ts'] }],
            splitLineageEntries: [],
            ambiguousPromotions: []
        });
        expect(gate2Obs.partition.g2.status).toBe('INVALID');
        expect(gate2Obs.partition.g2.violations).toContainEqual(
            expect.objectContaining({
                code: 'BOUNDARY_MEMBER_INVALID',
                detail: 'MEMBER_NOT_IN_REAL_FILES',
                memberPath: 'alpha/ghost_member.ts'
            })
        );

        const gate4Obs = evaluateAxisAPipelineContracts({
            nodes: [
                makeFileNode('pkg/sub/a0.ts'),
                makeFileNode('pkg/sub/a1.ts'),
                makeFileNode('pkg/sub/orphan.ts')
            ],
            promotedBoundaries: [{ id: 'pkg/sub', members: ['pkg/sub/a0.ts', 'pkg/sub/a1.ts'] }],
            splitLineageEntries: [],
            ambiguousPromotions: []
        });
        expect(gate4Obs.partition.g2.status).toBe('INVALID');
        expect(gate4Obs.partition.g2.violations).toContainEqual(
            expect.objectContaining({
                code: 'PARTITION_ID_COLLISION',
                canonicalKey: 'dir:pkg/sub',
                memberPath: 'pkg/sub/orphan.ts'
            })
        );
    });

    test('Unit 3 P5-03: preserves single and multi-clause PromotedViaKind arrays (UTF-16 sorted, no priority collapse) -> VALID lineage', () => {
        const nodes: Node[] = [];
        const edges: Edge[] = [];
        let edgeSeq = 0;

        for (let i = 0; i < 1300; i++) {
            nodes.push(makeFileNode(`ext_sink_${i % 20}/t_${i}.ts`));
        }

        // 1. HIGH_COHESION only
        for (let i = 0; i < 5; i++) nodes.push(makeFileNode(`p_cohesion/f${i}.ts`));
        for (let i = 0; i < 4; i++) {
            edges.push(makeEdge(`e${++edgeSeq}`, `p_cohesion/f${i}.ts`, `p_cohesion/f${i + 1}.ts`));
        }
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_cohesion/f0.ts', 'ext_sink_0/t_0.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_cohesion/f1.ts', 'ext_sink_1/t_1.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_cohesion/f2.ts', 'ext_sink_2/t_2.ts'));

        // 2. FOCUSED_EXTERNAL only
        for (let i = 0; i < 5; i++) nodes.push(makeFileNode(`p_focused/f${i}.ts`));
        for (let i = 0; i < 3; i++) {
            edges.push(makeEdge(`e${++edgeSeq}`, `p_focused/f${i}.ts`, `p_focused/f${i + 1}.ts`));
        }
        for (let k = 0; k < 5; k++) {
            edges.push(makeEdge(`e${++edgeSeq}`, `p_focused/f${k}.ts`, 'ext_sink_10/t_10.ts'));
        }
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_focused/f0.ts', 'ext_sink_11/t_11.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_focused/f1.ts', 'ext_sink_12/t_12.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_focused/f2.ts', 'ext_sink_13/t_13.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_focused/f3.ts', 'ext_sink_14/t_14.ts'));

        // 3. MASSIVE_SUBSYSTEM only
        for (let i = 0; i < 100; i++) nodes.push(makeFileNode(`p_massive/f${i}.ts`));
        for (let i = 0; i < 100; i++) {
            for (let step = 1; step <= 10; step++) {
                edges.push(
                    makeEdge(
                        `e${++edgeSeq}`,
                        `p_massive/f${i}.ts`,
                        `p_massive/f${(i + step) % 100}.ts`
                    )
                );
            }
        }
        for (let i = 0; i < 1300; i++) {
            edges.push(
                makeEdge(
                    `e${++edgeSeq}`,
                    `p_massive/f${i % 100}.ts`,
                    `ext_sink_${i % 20}/t_${i}.ts`
                )
            );
        }

        // 4. LEAF_FALLBACK
        for (let i = 0; i < 5; i++) nodes.push(makeFileNode(`p_leaf/f${i}.ts`));
        for (let i = 0; i < 3; i++) {
            edges.push(makeEdge(`e${++edgeSeq}`, `p_leaf/f${i}.ts`, `p_leaf/f${i + 1}.ts`));
        }
        for (let i = 0; i < 13; i++) {
            edges.push(makeEdge(`e${++edgeSeq}`, `p_leaf/f${i % 5}.ts`, `ext_sink_${i % 20}/t_${i}.ts`));
        }

        // 5. Overlap HIGH_COHESION + FOCUSED_EXTERNAL -> priority resolves to HIGH_COHESION
        for (let i = 0; i < 5; i++) nodes.push(makeFileNode(`p_ambig_hf/f${i}.ts`));
        for (let i = 0; i < 4; i++) {
            edges.push(makeEdge(`e${++edgeSeq}`, `p_ambig_hf/f${i}.ts`, `p_ambig_hf/f${i + 1}.ts`));
        }
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_ambig_hf/f0.ts', 'ext_sink_0/t_20.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_ambig_hf/f1.ts', 'ext_sink_0/t_20.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_ambig_hf/f2.ts', 'ext_sink_0/t_20.ts'));
        edges.push(makeEdge(`e${++edgeSeq}`, 'p_ambig_hf/f3.ts', 'ext_sink_1/t_21.ts'));

        // 6. Overlap HIGH_COHESION + MASSIVE_SUBSYSTEM -> priority resolves to MASSIVE_SUBSYSTEM
        for (let i = 0; i < 100; i++) nodes.push(makeFileNode(`p_ambig_hm/f${i}.ts`));
        for (let i = 0; i < 100; i++) {
            for (let step = 1; step <= 10; step++) {
                edges.push(
                    makeEdge(
                        `e${++edgeSeq}`,
                        `p_ambig_hm/f${i}.ts`,
                        `p_ambig_hm/f${(i + step) % 100}.ts`
                    )
                );
            }
        }

        const res = new BoundaryGraphBuilder().build(nodes, edges);
        expect(res.axisAContractObservation?.status).toBe('OBSERVED');
        if (res.axisAContractObservation?.status !== 'OBSERVED') throw new Error('Expected OBSERVED');

        const { entries, ambiguousPromotions, result } = res.axisAContractObservation.splitLineage;
        const entryByCandidate = new Map(entries.map(e => [e.candidateId, e]));

        expect(entryByCandidate.get('p_cohesion')?.promotedVia).toEqual(['HIGH_COHESION']);
        expect(entryByCandidate.get('p_focused')?.promotedVia).toEqual(['FOCUSED_EXTERNAL']);
        expect(entryByCandidate.get('p_massive')?.promotedVia).toEqual(['MASSIVE_SUBSYSTEM']);
        expect(entryByCandidate.get('p_leaf')?.promotedVia).toEqual(['LEAF_FALLBACK']);
        expect(entryByCandidate.get('p_ambig_hf')?.promotedVia).toEqual([
            'FOCUSED_EXTERNAL',
            'HIGH_COHESION'
        ]);
        expect(entryByCandidate.get('p_ambig_hm')?.promotedVia).toEqual([
            'HIGH_COHESION',
            'MASSIVE_SUBSYSTEM'
        ]);

        // Multi-clause matches remain transparently observable in ambiguousPromotions (UTF-16 sorted)
        expect(ambiguousPromotions).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    candidateId: 'p_ambig_hf',
                    matchedClauses: ['FOCUSED_EXTERNAL', 'HIGH_COHESION']
                }),
                expect.objectContaining({
                    candidateId: 'p_ambig_hm',
                    matchedClauses: ['HIGH_COHESION', 'MASSIVE_SUBSYSTEM']
                })
            ])
        );
        expect(result.status).toBe('VALID');
        if (result.status !== 'VALID') throw new Error('Expected VALID lineage');
        expect(result).toEqual(validateSplitLineage(entries));

        const nodeByCandidate = new Map(
            result.lineages.flatMap(l => l.nodes).map(n => [n.candidateId, n])
        );
        expect(nodeByCandidate.get('p_cohesion')?.promotedVia).toBe('HIGH_COHESION');
        expect(nodeByCandidate.get('p_cohesion')?.promotedReasons).toEqual(['HIGH_COHESION']);
        expect(nodeByCandidate.get('p_focused')?.promotedVia).toBe('FOCUSED_EXTERNAL');
        expect(nodeByCandidate.get('p_focused')?.promotedReasons).toEqual(['FOCUSED_EXTERNAL']);
        expect(nodeByCandidate.get('p_massive')?.promotedVia).toBe('MASSIVE_SUBSYSTEM');
        expect(nodeByCandidate.get('p_massive')?.promotedReasons).toEqual(['MASSIVE_SUBSYSTEM']);
        expect(nodeByCandidate.get('p_leaf')?.promotedVia).toBe('LEAF_FALLBACK');
        expect(nodeByCandidate.get('p_leaf')?.promotedReasons).toEqual(['LEAF_FALLBACK']);
        expect(nodeByCandidate.get('p_ambig_hf')?.promotedVia).toBeNull();
        expect(nodeByCandidate.get('p_ambig_hf')?.promotedReasons).toEqual([
            'FOCUSED_EXTERNAL',
            'HIGH_COHESION'
        ]);
        expect(nodeByCandidate.get('p_ambig_hm')?.promotedVia).toBeNull();
        expect(nodeByCandidate.get('p_ambig_hm')?.promotedReasons).toEqual([
            'HIGH_COHESION',
            'MASSIVE_SUBSYSTEM'
        ]);
        expect(result.summary.multiReasonPromotionCount).toBe(2);
        expect(result.summary.countsByState.PROMOTED).toBe(6);
        expect(result.summary.countsByPromotedVia).toEqual({
            HIGH_COHESION: 3,
            FOCUSED_EXTERNAL: 2,
            MASSIVE_SUBSYSTEM: 2,
            LEAF_FALLBACK: 1
        });
    });

    test('Unit 3 R3: all SPLIT transition states, wrapper file drops, VALID lineage summary, and completeness identities', () => {
        const nodes: Node[] = [];
        const edges: Edge[] = [];
        let edgeSeq = 0;

        // Provide >3000 total structural nodes so only intended wrapper exceeds 50%
        // Use 1502 nodes under 'oversize_pkg' broken into 2 subfolders -> SPLIT_OVERSIZE
        for (let i = 0; i < 751; i++) nodes.push(makeFileNode(`oversize_pkg/a/f${i}.ts`));
        for (let i = 0; i < 751; i++) nodes.push(makeFileNode(`oversize_pkg/b/f${i}.ts`));

        // Pass-through: 'pass_pkg/inner/f0..f4.ts' (1 subfolder, 0 direct files) -> SPLIT_PASSTHROUGH -> inner PROMOTED
        for (let i = 0; i < 5; i++) nodes.push(makeFileNode(`pass_pkg/inner/f${i}.ts`));
        for (let i = 0; i < 4; i++) {
            edges.push(makeEdge(`pe${++edgeSeq}`, `pass_pkg/inner/f${i}.ts`, `pass_pkg/inner/f${i + 1}.ts`));
        }

        // Structural wrapper: size >= 50 (52 nodes), !leaf, !passThrough, coupling < 0.20, with 2 direct files -> SPLIT_WRAPPER (droppedDirectWrapperFiles=2)
        nodes.push(makeFileNode('struct_wrap/direct0.ts'));
        nodes.push(makeFileNode('struct_wrap/direct1.ts'));
        for (let i = 0; i < 25; i++) nodes.push(makeFileNode(`struct_wrap/subA/f${i}.ts`));
        for (let i = 0; i < 25; i++) nodes.push(makeFileNode(`struct_wrap/subB/f${i}.ts`));
        for (let i = 0; i < 24; i++) {
            edges.push(makeEdge(`we${++edgeSeq}`, `struct_wrap/subA/f${i}.ts`, `struct_wrap/subA/f${i + 1}.ts`));
            edges.push(makeEdge(`we${++edgeSeq}`, `struct_wrap/subB/f${i}.ts`, `struct_wrap/subB/f${i + 1}.ts`));
        }

        // SPLIT_UNPROMOTED_PARENT: !passThrough, !leaf, size=8 (<50 & <50%), internalEdges=3 (>=3), externalUnique=20 -> cohesion=3/23<0.2 -> SPLIT_UNPROMOTED_PARENT
        // Include 2 direct files -> droppedDirectWrapperFiles = 2
        nodes.push(makeFileNode('unprom_parent/top0.ts'));
        nodes.push(makeFileNode('unprom_parent/top1.ts'));
        for (let i = 0; i < 3; i++) nodes.push(makeFileNode(`unprom_parent/c1/f${i}.ts`));
        for (let i = 0; i < 3; i++) nodes.push(makeFileNode(`unprom_parent/c2/f${i}.ts`));
        edges.push(makeEdge(`ue${++edgeSeq}`, 'unprom_parent/c1/f0.ts', 'unprom_parent/c1/f1.ts'));
        edges.push(makeEdge(`ue${++edgeSeq}`, 'unprom_parent/c1/f1.ts', 'unprom_parent/c1/f2.ts'));
        edges.push(makeEdge(`ue${++edgeSeq}`, 'unprom_parent/c2/f0.ts', 'unprom_parent/c2/f1.ts'));
        for (let i = 0; i < 20; i++) {
            edges.push(makeEdge(`ue${++edgeSeq}`, `unprom_parent/c1/f${i % 3}.ts`, `oversize_pkg/a/f${i}.ts`));
        }

        const res = new BoundaryGraphBuilder().build(nodes, edges);
        expect(res.axisAContractObservation?.status).toBe('OBSERVED');
        if (res.axisAContractObservation?.status !== 'OBSERVED') throw new Error('Expected OBSERVED');

        const { entries, result } = res.axisAContractObservation.splitLineage;
        // Completeness identities (R3)
        expect(entries.length).toBe(res.auditLog?.length);
        const promotedCount = entries.filter(e => e.auditResult === 'PROMOTED').length;
        const splitCount = entries.filter(e => String(e.auditResult).startsWith('SPLIT_')).length;
        expect(promotedCount).toBe(res.nodes.length);
        expect(splitCount).toBe(res.splitWrappers?.length);

        const byCandidate = new Map(entries.map(e => [e.candidateId, e]));
        expect(byCandidate.get('oversize_pkg')?.auditResult).toBe('SPLIT_OVERSIZE');
        expect(byCandidate.get('pass_pkg')?.auditResult).toBe('SPLIT_PASSTHROUGH');
        expect(byCandidate.get('pass_pkg/inner')?.auditResult).toBe('PROMOTED');
        expect(byCandidate.get('pass_pkg/inner')?.parentAuditEventId).toBe(
            byCandidate.get('pass_pkg')?.auditEventId
        );
        expect(byCandidate.get('pass_pkg/inner')?.lineageRootId).toBe(
            byCandidate.get('pass_pkg')?.auditEventId
        );
        expect(byCandidate.get('struct_wrap')?.auditResult).toBe('SPLIT_WRAPPER');
        expect(byCandidate.get('struct_wrap')?.droppedDirectWrapperFiles).toBe(2);
        expect(byCandidate.get('unprom_parent')?.auditResult).toBe('SPLIT_UNPROMOTED_PARENT');
        expect(byCandidate.get('unprom_parent')?.droppedDirectWrapperFiles).toBe(2);
        expect(byCandidate.get('unprom_parent/c1')?.auditResult).toBe('REJECT_SMALL');

        expect(result).toEqual(validateSplitLineage(entries));
        expect(result.status).toBe('VALID');
        if (result.status === 'VALID') {
            expect(result.summary.totalAuditEntries).toBe(entries.length);
            expect(result.summary.totalDroppedDirectWrapperFiles).toBe(4);
            expect(result.summary.countsByState.SPLIT_PASSTHROUGH).toBeGreaterThanOrEqual(1);
            expect(result.summary.countsByState.SPLIT_OVERSIZE).toBe(1);
            expect(result.summary.countsByState.SPLIT_WRAPPER).toBe(1);
            expect(result.summary.countsByState.SPLIT_UNPROMOTED_PARENT).toBeGreaterThanOrEqual(1);
            expect(result.summary.countsByState.REJECT_SMALL).toBeGreaterThanOrEqual(1);
            expect(result.summary.countsByState.PROMOTED).toBe(res.nodes.length);
        }
    });

    test('P5-04b: dotted intermediate directory (e.g. dotted_pkg/v1.0) splits cleanly into promoted child without dropping files', () => {
        const nodes: Node[] = Array.from({ length: 5 }, (_, i) =>
            makeFileNode(`dotted_pkg/v1.0/f${i}.ts`)
        );
        const edges: Edge[] = [
            makeEdge('d1', 'dotted_pkg/v1.0/f0.ts', 'dotted_pkg/v1.0/f1.ts'),
            makeEdge('d2', 'dotted_pkg/v1.0/f1.ts', 'dotted_pkg/v1.0/f2.ts'),
            makeEdge('d3', 'dotted_pkg/v1.0/f2.ts', 'dotted_pkg/v1.0/f3.ts')
        ];

        const res = new BoundaryGraphBuilder().build(nodes, edges);
        expect(res.nodes.map(n => n.id)).toEqual(['dotted_pkg/v1.0']);
        expect(res.axisAContractObservation?.status).toBe('OBSERVED');
        if (res.axisAContractObservation?.status !== 'OBSERVED') throw new Error('Expected OBSERVED');

        const { entries, result } = res.axisAContractObservation.splitLineage;
        expect(entries).toHaveLength(2);
        expect(entries[0]).toEqual(
            expect.objectContaining({
                candidateId: 'dotted_pkg',
                auditResult: 'SPLIT_PASSTHROUGH',
                droppedDirectWrapperFiles: 0
            })
        );
        expect(entries[1]).toEqual(
            expect.objectContaining({
                candidateId: 'dotted_pkg/v1.0',
                parentAuditEventId: entries[0].auditEventId,
                auditResult: 'PROMOTED',
                promotedVia: ['HIGH_COHESION'],
                droppedDirectWrapperFiles: 0
            })
        );
        expect(result.status).toBe('VALID');
        if (result.status !== 'VALID') throw new Error('Expected VALID lineage');
        const dottedNode = result.lineages
            .flatMap(l => l.nodes)
            .find(n => n.candidateId === 'dotted_pkg/v1.0');
        expect(dottedNode?.promotedVia).toBe('HIGH_COHESION');
        expect(dottedNode?.promotedReasons).toEqual(['HIGH_COHESION']);
    });

    test('P5-05: DirectoryTreeBuilder classifies doc extensions accurately without misclassifying report source files', () => {
        expect(isDocFile('docs/architecture.md')).toBe(true);
        expect(isDocFile('README.MD')).toBe(true);
        expect(isDocFile('.synapse_contexts/ctx.json')).toBe(true);
        expect(isDocFile('reports/quarterly_report.txt')).toBe(true);

        // Source files with 'report' in basename MUST NOT be classified as documentation
        const sourceReportFiles = [
            'src/vs/workbench/contrib/issue/browser/issueReporterService.ts',
            'system/src/main/java/de/danoeh/antennapod/system/CrashReportWriter.java',
            'mm/kasan/report.c',
            'arch/s390/pci/pci_report.h',
            'thirdparty/jolt_physics/Jolt/Core/IssueReporting.cpp',
            'src/pl/plpython/sql/plpython_ereport.sql',
            'scripts/report_helper.sh',
            'config/report_schema.json'
        ];
        for (const f of sourceReportFiles) {
            expect(isDocFile(f)).toBe(false);
        }

        const dirTree = buildDirectoryTree([
            { filePath: 'src/report/issueReporterService.ts', summary: {} as any },
            { filePath: 'docs/guide.md', summary: {} as any }
        ]);
        expect(dirTree.children.get('report')?.files).toBe(1);
        expect(dirTree.children.has('docs')).toBe(false);
    });

    test('P5-05: DirectoryTreeBuilder & NodeBuilder stay consistent for .synapse_contexts, milestone/release_note, and session_* extensions', () => {
        const summaries = [
            { filePath: '.synapse_contexts/ctx.json', summary: {} as any },
            { filePath: '.synapse_contexts/note.md', summary: {} as any },
            { filePath: 'session_123.json', summary: {} as any },
            { filePath: 'session_123.txt', summary: {} as any },
            { filePath: 'session_123.md', summary: {} as any },
            { filePath: 'mile_stone/v0.3.34.77.md', summary: {} as any },
            { filePath: 'release_note/v0.3.34.77_release_notes.md', summary: {} as any },
            { filePath: 'release_note/notes.json', summary: {} as any },
            { filePath: 'src/only_session/session_manager.ts', summary: {} as any },
            { filePath: 'src/net/session_handler.c', summary: {} as any },
            { filePath: 'src/net/session_state.h', summary: {} as any },
            { filePath: 'src/auth/session_service.java', summary: {} as any },
            { filePath: 'src/api/session_store.py', summary: {} as any }
        ];

        const tree = buildDirectoryTree(summaries);
        const built = buildNodes(summaries, tree);
        const nodeByPath = new Map(built.nodes.map(n => [n.filePath, n]));

        // Excluded from both tree and nodes
        for (const p of ['.synapse_contexts/ctx.json', '.synapse_contexts/note.md', 'session_123.json', 'session_123.txt']) {
            expect(nodeByPath.has(p)).toBe(false);
        }
        expect(tree.children.has('.synapse_contexts')).toBe(false);

        // Documentation files preserved in doc_shelf
        for (const p of ['session_123.md', 'mile_stone/v0.3.34.77.md', 'release_note/v0.3.34.77_release_notes.md']) {
            expect(isDocFile(p)).toBe(true);
            expect(nodeByPath.get(p)?.type).toBe('documentation');
            expect(nodeByPath.get(p)?.cluster_id).toBe('doc_shelf');
        }
        expect(tree.children.has('mile_stone')).toBe(false);

        // release_note/notes.json stays non-doc source
        expect(isDocFile('release_note/notes.json')).toBe(false);
        expect(nodeByPath.get('release_note/notes.json')?.type).toBe('source');
        expect(nodeByPath.get('release_note/notes.json')?.cluster_id).toBe('folder_release_note');
        expect(tree.children.get('release_note')?.files).toBe(1);

        // Non-doc session_* source files stay in both directoryTree and buildNodes
        expect(tree.children.get('only_session')?.files).toBe(1);
        expect(tree.children.get('net')?.files).toBe(2);
        expect(tree.children.get('auth')?.files).toBe(1);
        expect(tree.children.get('api')?.files).toBe(1);
        for (const p of [
            'src/only_session/session_manager.ts',
            'src/net/session_handler.c',
            'src/net/session_state.h',
            'src/auth/session_service.java',
            'src/api/session_store.py'
        ]) {
            expect(isDocFile(p)).toBe(false);
            expect(nodeByPath.get(p)?.type).toBe('source');
            expect(nodeByPath.get(p)?.cluster_id).not.toBe('doc_shelf');
        }
    });

    test('Filter B PlatformHeaderPolicy: preserves project internal headers (e.g. PostgreSQL string.h) while filtering stdlib/kernel headers', () => {
        // Must NOT false-positive on project headers sharing stdlib names
        expect(PlatformHeaderPolicy.isPlatformHeader('src/include/common/string.h')).toBe(false);
        expect(PlatformHeaderPolicy.isPlatformHeader('src/include/string.h')).toBe(false);
        expect(PlatformHeaderPolicy.isPlatformHeader('ghost://cpp/core/string/string.h')).toBe(false);
        expect(PlatformHeaderPolicy.isPlatformHeader('myusr/include/string.h')).toBe(false);
        expect(PlatformHeaderPolicy.isPlatformHeader('arch/alpha/include/asm/string.h')).toBe(false);

        // Standard C library bare names, system include paths, explicit stdlib virtual URIs
        expect(PlatformHeaderPolicy.isPlatformHeader('string.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('stdint.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('errno.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('/usr/include/string.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('usr/include/string.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('/usr/local/include/stdint.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('ghost://cpp/string.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('external://c/errno.h')).toBe(true);

        // Kernel runtime headers preserved
        expect(PlatformHeaderPolicy.isPlatformHeader('include/linux/types.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('include/linux/string.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('include/uapi/linux/types.h')).toBe(true);
        expect(PlatformHeaderPolicy.isPlatformHeader('arch/x86/include/asm/types.h')).toBe(true);
    });

    test('Empty input forest produces clean VALID Unit 1~3 observation without errors', () => {
        const res = new BoundaryGraphBuilder().build([], []);
        expect(res.nodes).toEqual([]);
        expect(res.edges).toEqual([]);
        expect(res.axisAContractObservation?.status).toBe('OBSERVED');
        if (res.axisAContractObservation?.status === 'OBSERVED') {
            expect(res.axisAContractObservation.nodeClassification.summary.totalNodes).toBe(0);
            expect(res.axisAContractObservation.partition.g1.status).toBe('VALID');
            expect(res.axisAContractObservation.partition.g2.status).toBe('VALID');
            expect(res.axisAContractObservation.splitLineage.result.status).toBe('VALID');
            if (res.axisAContractObservation.splitLineage.result.status === 'VALID') {
                expect(res.axisAContractObservation.splitLineage.result.summary.totalAuditEntries).toBe(0);
            }
        }
    });

    test('R2: ArchitectureAnalysisEngine isolates observation per execution (zero cross-run reuse)', () => {
        const stateA: ProjectState = {
            nodes: Array.from({ length: 5 }, (_, i) => makeFileNode(`alpha/f${i}.ts`)),
            edges: [
                makeEdge('a1', 'alpha/f0.ts', 'alpha/f1.ts'),
                makeEdge('a2', 'alpha/f1.ts', 'alpha/f2.ts'),
                makeEdge('a3', 'alpha/f2.ts', 'alpha/f3.ts'),
                makeEdge('a4', 'alpha/f3.ts', 'alpha/f4.ts')
            ],
            clusters: []
        };
        const stateB: ProjectState = {
            nodes: Array.from({ length: 5 }, (_, i) => makeFileNode(`beta/f${i}.ts`)),
            edges: [
                makeEdge('b1', 'beta/f0.ts', 'beta/f1.ts'),
                makeEdge('b2', 'beta/f1.ts', 'beta/f2.ts'),
                makeEdge('b3', 'beta/f2.ts', 'beta/f3.ts')
            ],
            clusters: []
        };

        // Engine with 0 analyzers -> undefined
        const emptyEngine = new ArchitectureAnalysisEngine();
        expect(emptyEngine.runWithSummary(stateA).axisAContractObservation).toBeUndefined();

        // Engine without BoundaryAnalyzer -> undefined
        const nonBoundaryEngine = new ArchitectureAnalysisEngine();
        const noopAnalyzer: ArchitectureAnalyzer = {
            id: 'NoopAnalyzer',
            analyze: (_state, _ctx: AnalysisContext) => ({ findings: [] })
        };
        nonBoundaryEngine.registerAnalyzer(noopAnalyzer);
        expect(nonBoundaryEngine.runWithSummary(stateA).axisAContractObservation).toBeUndefined();

        // Shared engine instance across multiple runs
        const sharedEngine = new ArchitectureAnalysisEngine();
        sharedEngine.registerAnalyzer(new BoundaryAnalyzer());

        const run1 = sharedEngine.runWithSummary(stateA);
        expect(run1.axisAContractObservation?.status).toBe('OBSERVED');
        if (run1.axisAContractObservation?.status === 'OBSERVED') {
            expect(run1.axisAContractObservation.partition.g1.units.map(u => u.displayId)).toEqual([
                'alpha'
            ]);
        }

        const run2 = sharedEngine.runWithSummary(stateB);
        expect(run2.axisAContractObservation?.status).toBe('OBSERVED');
        if (run2.axisAContractObservation?.status === 'OBSERVED') {
            expect(run2.axisAContractObservation.partition.g1.units.map(u => u.displayId)).toEqual([
                'beta'
            ]);
        }
        // Run 1 result remains untouched
        if (run1.axisAContractObservation?.status === 'OBSERVED') {
            expect(run1.axisAContractObservation.partition.g1.units.map(u => u.displayId)).toEqual([
                'alpha'
            ]);
        }

        // Run 3: Prep failure on same sharedEngine MUST yield undefined, NEVER reuse run 2's observation
        const poisonedState = {
            get nodes(): Node[] {
                throw new Error('prep boom');
            },
            edges: [],
            clusters: []
        } as unknown as ProjectState;
        const run3 = sharedEngine.runWithSummary(poisonedState);
        expect(run3.executionSummary.analysisStatus).toBe('FAILED');
        expect(run3.executionSummary.abortedByFatalError).toBe(true);
        expect(run3.axisAContractObservation).toBeUndefined();
    });

    test('R4: Frozen input non-mutation, zero EvidenceBundle/auditLog leakage, and bridge failure isolation', () => {
        const frozenState = deepFreeze<ProjectState>({
            nodes: [
                makeFileNode('core/f0.ts'),
                makeFileNode('core/f1.ts'),
                makeFileNode('core/f2.ts'),
                makeFileNode('core/f3.ts'),
                makeFileNode('core/f4.ts')
            ],
            edges: [
                makeEdge('e1', 'core/f0.ts', 'core/f1.ts'),
                makeEdge('e2', 'core/f1.ts', 'core/f2.ts'),
                makeEdge('e3', 'core/f2.ts', 'core/f3.ts'),
                makeEdge('e4', 'core/f3.ts', 'core/f4.ts')
            ],
            clusters: []
        });

        // Baseline run without failure
        const engineOk = new ArchitectureAnalysisEngine();
        engineOk.registerAnalyzer(new BoundaryAnalyzer());
        const okBuilderRes = new BoundaryGraphBuilder().build(
            frozenState.nodes as Node[],
            frozenState.edges as Edge[]
        );
        const okEngineRes = engineOk.runWithSummary(frozenState);

        // EvidenceBundle schema invariants
        expect(Object.keys(okEngineRes.evidenceBundle).sort()).toEqual([
            'findings',
            'timestamp',
            'version'
        ]);
        expect(okEngineRes.executionSummary.analysisStatus).toBe('COMPLETED');
        expect(okEngineRes.executionSummary.failedAnalyzers).toEqual([]);
        expect(okBuilderRes.auditLog).toEqual([
            expect.objectContaining({
                id: 'core',
                result: 'PROMOTED',
                depth: 1
            })
        ]);

        // A1 & A4: Local DI failure injection (no module-global hook), sensitive path/input masking,
        // hostile error sanitization, and Logger exception isolation
        const sensitiveThrowingEvaluator = () => {
            throw new TypeError('Bridge failed on /secret/workspace/private.ts payload={"token":"secret"}');
        };

        const failBuilderRes = new BoundaryGraphBuilder().build(
            frozenState.nodes as Node[],
            frozenState.edges as Edge[],
            { contractEvaluator: sensitiveThrowingEvaluator }
        );
        expect(failBuilderRes.nodes).toEqual(okBuilderRes.nodes);
        expect(failBuilderRes.edges).toEqual(okBuilderRes.edges);
        expect(failBuilderRes.splitWrappers).toEqual(okBuilderRes.splitWrappers);
        expect(failBuilderRes.auditLog).toEqual(okBuilderRes.auditLog);
        expect(failBuilderRes.axisAContractObservation).toEqual({
            status: 'OBSERVATION_FAILED',
            governance: AXIS_A_GOVERNANCE_BOUNDARY,
            errorMessage: 'AXIS_A_CONTRACT_EVALUATION_FAILED:TypeError'
        });

        // Hostile error whose .name getter throws is also sanitized safely
        const hostileErr = new Error('raw path /secret');
        Object.defineProperty(hostileErr, 'name', {
            get() {
                throw new Error('name getter boom');
            }
        });
        expect(buildFailedAxisAObservation(hostileErr)).toEqual({
            status: 'OBSERVATION_FAILED',
            governance: AXIS_A_GOVERNANCE_BOUNDARY,
            errorMessage: 'AXIS_A_CONTRACT_EVALUATION_FAILED:UNKNOWN_ERROR'
        });

        // Logger.warn throwing on observation warning must NEVER disrupt host analysis
        const warnSpy = jest.spyOn(Logger, 'warn').mockImplementation(msg => {
            if (msg.includes('[AXIS_A_OBSERVATION')) {
                throw new Error('logger warn boom');
            }
        });

        const engineFailObs = new ArchitectureAnalysisEngine();
        engineFailObs.registerAnalyzer(
            new BoundaryAnalyzer({ contractEvaluator: sensitiveThrowingEvaluator })
        );
        const failEngineRes = engineFailObs.runWithSummary(frozenState);

        expect(warnSpy).toHaveBeenCalled();
        expect(failEngineRes.executionSummary.analysisStatus).toBe('COMPLETED');
        expect(failEngineRes.executionSummary.failedAnalyzers).toEqual([]);
        expect(failEngineRes.evidenceBundle.findings).toEqual(okEngineRes.evidenceBundle.findings);
        expect(failEngineRes.axisAContractObservation).toEqual({
            status: 'OBSERVATION_FAILED',
            governance: AXIS_A_GOVERNANCE_BOUNDARY,
            errorMessage: 'AXIS_A_CONTRACT_EVALUATION_FAILED:TypeError'
        });

        // Logger.info throwing on [AXIS_A_OBSERVATION] during normal OBSERVED run must also be isolated,
        // and separate default BoundaryAnalyzer remains completely unaffected by injected failure above
        const infoSpy = jest.spyOn(Logger, 'info').mockImplementation(msg => {
            if (msg.includes('[AXIS_A_OBSERVATION]')) {
                throw new Error('logger info boom');
            }
        });
        const cleanEngine = new ArchitectureAnalysisEngine();
        cleanEngine.registerAnalyzer(new BoundaryAnalyzer());
        const cleanEngineRes = cleanEngine.runWithSummary(frozenState);
        expect(infoSpy).toHaveBeenCalled();
        expect(cleanEngineRes.executionSummary.analysisStatus).toBe('COMPLETED');
        expect(cleanEngineRes.executionSummary.failedAnalyzers).toEqual([]);
        expect(cleanEngineRes.evidenceBundle.findings).toEqual(okEngineRes.evidenceBundle.findings);
        expect(cleanEngineRes.axisAContractObservation?.status).toBe('OBSERVED');
    });

    test('Axis A Problem 1 (D1/R1/R2): SystemCoreDetector uses G2 units, applies Option 2 lexicographic Fan-In priority, excludes Large Consumers, and never falls back on missing snapshot or G2 INVALID', () => {
        // Construct G2 graph with:
        // - 'core_base' (UNPROMOTED_DIR_UNIT, 1 file, dependentUnitCount=4, dependentFileCount=4, inbound=4, outbound=0)
        // - 'sub_mod' (BOUNDARY_PARTITION, 2 files, dependentUnitCount=3, dependentFileCount=5, inbound=6, outbound=2)
        // - 'mid_mod' (UNPROMOTED_DIR_UNIT, 1 file, dependentUnitCount=3, dependentFileCount=3, inbound=10, outbound=0) -> loses tie-break vs sub_mod on dependentFileCount
        // - 'consumer_adc' (BOUNDARY_PARTITION, 2 files, inbound=0, outbound=6) -> MUST be excluded (Large Consumer)
        // - 'local_helper' (UNPROMOTED_DIR_UNIT, dependentUnitCount=1, inbound=5) -> MUST be excluded (< 2 external units)
        // - extra unpromoted units so eligible >= 11 => P90 = ceil(0.1 * >= 3?) -> keep <= 10 eligible so P90=1 or >=11 for top 2
        const nodes: Node[] = [
            makeFileNode('core_base/types.ts'),
            makeFileNode('sub_mod/a.ts'),
            makeFileNode('sub_mod/b.ts'),
            makeFileNode('mid_mod/m.ts'),
            makeFileNode('consumer_adc/c0.ts'),
            makeFileNode('consumer_adc/c1.ts'),
            makeFileNode('local_helper/h.ts'),
            makeFileNode('caller1/f1.ts'),
            makeFileNode('caller1/f2.ts'),
            makeFileNode('caller2/f1.ts'),
            makeFileNode('caller2/f2.ts'),
            makeFileNode('caller3/f1.ts'),
            makeFileNode('caller4/f1.ts'),
            makeFileNode('tie_alpha/t.ts'),
            makeFileNode('tie_beta/t.ts'),
            makeFileNode('tie_gamma/t.ts'),
            makeFileNode('tie_delta/t.ts'),
            makeFileNode('tie_epsilon/t.ts'),
            makeFileNode('tie_zeta/t.ts'),
            makeFileNode('tie_eta/t.ts'),
            // Ghost + PlatformHeader excluded via Filter B / D3
            makeFileNode('string.h'),
            makeFileNode('core_base/ghost.ts', 'core_base/ghost.ts', { status: 'ghost' })
        ];

        const edges: Edge[] = [
            // 4 units, 4 files -> core_base/types.ts
            makeEdge('d1', 'caller1/f1.ts', 'core_base/types.ts'),
            makeEdge('d2', 'caller2/f1.ts', 'core_base/types.ts'),
            makeEdge('d3', 'caller3/f1.ts', 'core_base/types.ts'),
            makeEdge('d4', 'caller4/f1.ts', 'core_base/types.ts'),

            // 3 units (caller1, caller2, consumer_adc), 5 files -> sub_mod
            makeEdge('d5', 'caller1/f1.ts', 'sub_mod/a.ts'),
            makeEdge('d6', 'caller1/f2.ts', 'sub_mod/a.ts'),
            makeEdge('d7', 'caller2/f1.ts', 'sub_mod/b.ts'),
            makeEdge('d8', 'caller2/f2.ts', 'sub_mod/b.ts'),
            makeEdge('d9', 'consumer_adc/c0.ts', 'sub_mod/a.ts'),
            makeEdge('d10', 'consumer_adc/c0.ts', 'sub_mod/b.ts'),

            // 3 units (caller1, caller2, caller3), 3 files, higher raw inbound=10 -> mid_mod (ranks BELOW sub_mod due to dependentFileCount 5 > 3)
            makeEdge('d11', 'caller1/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d12', 'caller1/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d13', 'caller1/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d14', 'caller1/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d15', 'caller2/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d16', 'caller2/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d17', 'caller2/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d18', 'caller3/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d19', 'caller3/f1.ts', 'mid_mod/m.ts'),
            makeEdge('d20', 'caller3/f1.ts', 'mid_mod/m.ts'),

            // Large Consumer outbound edges (consumer_adc inbound=0)
            makeEdge('d21', 'consumer_adc/c0.ts', 'core_base/types.ts'),
            makeEdge('d22', 'consumer_adc/c1.ts', 'sub_mod/a.ts'),

            // local_helper only referenced by 1 unit (caller1) -> excluded
            makeEdge('d23', 'caller1/f1.ts', 'local_helper/h.ts'),
            makeEdge('d24', 'caller1/f2.ts', 'local_helper/h.ts'),

            // Additional units with dependentUnitCount=2 so eligibleCandidates >= 11 -> P90 selects top 2
            makeEdge('d25', 'caller1/f1.ts', 'tie_alpha/t.ts'),
            makeEdge('d26', 'caller2/f1.ts', 'tie_alpha/t.ts'),
            makeEdge('d27', 'caller1/f1.ts', 'tie_beta/t.ts'),
            makeEdge('d28', 'caller2/f1.ts', 'tie_beta/t.ts'),
            makeEdge('d29', 'caller1/f1.ts', 'tie_gamma/t.ts'),
            makeEdge('d30', 'caller2/f1.ts', 'tie_gamma/t.ts'),
            makeEdge('d31', 'caller1/f1.ts', 'tie_delta/t.ts'),
            makeEdge('d32', 'caller2/f1.ts', 'tie_delta/t.ts'),
            makeEdge('d33', 'caller1/f1.ts', 'tie_epsilon/t.ts'),
            makeEdge('d34', 'caller2/f1.ts', 'tie_epsilon/t.ts'),
            makeEdge('d35', 'caller1/f1.ts', 'tie_zeta/t.ts'),
            makeEdge('d36', 'caller2/f1.ts', 'tie_zeta/t.ts'),
            makeEdge('d37', 'caller1/f1.ts', 'tie_eta/t.ts'),
            makeEdge('d38', 'caller2/f1.ts', 'tie_eta/t.ts'),
            makeEdge('d39', 'caller1/f1.ts', 'caller3/f1.ts'),
            makeEdge('d40', 'caller2/f1.ts', 'caller3/f1.ts')
        ];

        const simContext = {
            evidenceBundle: {
                findings: [
                    {
                        type: 'semantic',
                        evidenceType: EvidenceType.BOUNDARY_NODE,
                        targetId: 'sub_mod',
                        metadata: { members: ['sub_mod/a.ts', 'sub_mod/b.ts'], size: 2, internalEdges: 0, externalEdges: 0, inboundEdges: 6 }
                    },
                    {
                        type: 'semantic',
                        evidenceType: EvidenceType.BOUNDARY_NODE,
                        targetId: 'consumer_adc',
                        metadata: { members: ['consumer_adc/c0.ts', 'consumer_adc/c1.ts'], size: 2, internalEdges: 0, externalEdges: 6, inboundEdges: 0 }
                    }
                ]
            }
        };

        const detector = new SystemCoreDetector();
        const findings = detector.detect({ snapshot: { nodes, edges, clusters: [] } }, simContext);

        // eligible = core_base, sub_mod, mid_mod, caller3, tie_alpha..tie_eta = 11 -> P90 = ceil(1.1) = 2
        expect(findings).toHaveLength(2);
        expect(findings.map(f => f.targetId)).toEqual(['core_base', 'sub_mod']);

        const topMeta = findings[0].evidence[0].metadata as any;
        expect(topMeta.unitOrigin).toBe('UNPROMOTED_DIR_UNIT');
        expect(topMeta.dependentUnitCount).toBe(5); // caller1, caller2, caller3, caller4, consumer_adc
        expect(topMeta.blastRadius).toBeUndefined();
        expect(topMeta.controlScore).toBeUndefined();

        const secondMeta = findings[1].evidence[0].metadata as any;
        expect(secondMeta.unitOrigin).toBe('BOUNDARY_PARTITION');
        expect(secondMeta.dependentUnitCount).toBe(3); // caller1, caller2, consumer_adc
        expect(secondMeta.dependentFileCount).toBe(6); // caller1/f1, caller1/f2, caller2/f1, caller2/f2, consumer_adc/c0, consumer_adc/c1

        // Consumer never emitted even with 1-element fallback attempt
        expect(findings.some(f => f.targetId === 'consumer_adc')).toBe(false);
        expect(findings.some(f => f.targetId === 'local_helper')).toBe(false);

        // R2: Missing snapshot -> [] (never falls back to BOUNDARY_NODE)
        const warnSpy = jest.spyOn(Logger, 'warn').mockImplementation(() => {});
        expect(detector.detect({}, simContext)).toEqual([]);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('context.snapshot unavailable'));

        // R2: G2 INVALID (Gate 4 collision: boundary missing caller1/f2.ts) -> [] (never falls back to G1)
        const invalidG2SimContext = {
            evidenceBundle: {
                findings: [
                    {
                        type: 'semantic',
                        evidenceType: EvidenceType.BOUNDARY_NODE,
                        targetId: 'caller1',
                        metadata: { members: ['caller1/f1.ts'], inboundEdges: 5 }
                    }
                ]
            }
        };
        expect(detector.detect({ snapshot: { nodes, edges, clusters: [] } }, invalidG2SimContext)).toEqual([]);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('G2 partition INVALID'));
    });

    test('Axis A Problem 3 (D4/R3): BoundaryPatternDetector classifies purely by isolationRatio (0.75/0.45), removes Strong bypass, and omits denom=0 UNMEASURABLE without mutating input', () => {
        const simCtx = deepFreeze({
            evidenceBundle: {
                findings: [
                    // PostgreSQL src/backend case: Strong promoted via massive/cohesion, actual isolationRatio = 1929 / (1929 + 21419) = 0.0826 -> LOW
                    {
                        type: 'semantic',
                        evidenceType: EvidenceType.BOUNDARY_NODE,
                        targetId: 'src/backend',
                        metadata: {
                            strength: 'Strong',
                            cohesion: 0.789,
                            size: 914,
                            internalEdges: 1929,
                            externalEdges: 21419,
                            inboundEdges: 432,
                            members: ['src/backend/a.c', 'src/backend/b.c']
                        }
                    },
                    // Exact 0.75 boundary -> HIGH_ISOLATION_BOUNDARY
                    {
                        type: 'semantic',
                        evidenceType: EvidenceType.BOUNDARY_NODE,
                        targetId: 'mod_high',
                        metadata: {
                            strength: 'Moderate',
                            cohesion: 0.75,
                            size: 10,
                            internalEdges: 75,
                            externalEdges: 25,
                            inboundEdges: 0,
                            members: ['mod_high/a.ts']
                        }
                    },
                    // Exact 0.45 boundary -> BOUNDARY_CANDIDATE (Moderate)
                    {
                        type: 'semantic',
                        evidenceType: EvidenceType.BOUNDARY_NODE,
                        targetId: 'mod_mod',
                        metadata: {
                            strength: 'Strong',
                            cohesion: 0.8,
                            size: 10,
                            internalEdges: 45,
                            externalEdges: 55,
                            inboundEdges: 150,
                            members: ['mod_mod/a.ts']
                        }
                    },
                    // R3 UNMEASURABLE (denom === 0) -> no finding emitted
                    {
                        type: 'semantic',
                        evidenceType: EvidenceType.BOUNDARY_NODE,
                        targetId: 'mod_unmeasurable',
                        metadata: {
                            strength: 'Weak',
                            cohesion: 0,
                            size: 5,
                            internalEdges: 0,
                            externalEdges: 0,
                            inboundEdges: 10,
                            members: ['mod_unmeasurable/a.ts']
                        }
                    }
                ]
            }
        });

        const findings = new BoundaryPatternDetector().detect({}, simCtx as any);
        expect(findings).toHaveLength(3);

        const byTarget = new Map(findings.map(f => [f.targetId, f]));
        expect(byTarget.get('src/backend')?.patternId).toBe(PatternId.LOW_ISOLATION_BOUNDARY);
        expect((byTarget.get('src/backend')?.evidence[0].metadata as any).isolationGrade).toBe('Low');
        expect((byTarget.get('src/backend')?.evidence[0].metadata as any).strength).toBe('Low');
        expect((byTarget.get('src/backend')?.evidence[0].metadata as any).promotionStrength).toBe('Strong');
        expect((byTarget.get('src/backend')?.evidence[0].metadata as any).isMassive).toBe(true);
        expect((byTarget.get('src/backend')?.evidence[0].metadata as any).inboundEdges).toBe(432);
        expect((byTarget.get('src/backend')?.evidence[0].metadata as any).isolationRatio).toBeCloseTo(0.0826, 4);

        expect(byTarget.get('mod_high')?.patternId).toBe(PatternId.HIGH_ISOLATION_BOUNDARY);
        expect((byTarget.get('mod_high')?.evidence[0].metadata as any).isolationGrade).toBe('High');

        expect(byTarget.get('mod_mod')?.patternId).toBe(PatternId.BOUNDARY_CANDIDATE);
        expect((byTarget.get('mod_mod')?.evidence[0].metadata as any).isolationGrade).toBe('Moderate');

        expect(byTarget.has('mod_unmeasurable')).toBe(false);
    });
});
