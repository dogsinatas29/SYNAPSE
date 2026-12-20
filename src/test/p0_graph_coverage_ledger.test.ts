import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { EdgeBuilder } from '../core/EdgeBuilder';
import { GhostPolicy } from '../core/GhostPolicy';
import { ReferenceResolver } from '../core/ReferenceResolver';
import { GhostExpander, ExpandedReference } from '../core/GhostExpander';
import { SymbolIndex } from '../core/SymbolIndex';
import { ProjectStateSerializer } from '../core/transaction/ProjectStateSerializer';
import {
    GraphCoverageLedger,
    classifyP0TargetKind,
    makeBalanceCheck,
    verifyLedgerForSsot,
    writeGraphCoverageLedgerAtomic
} from '../core/GraphCoverageLedger';
import { RawNodeObservationInput } from '../core/analysis/AxisANodeClassificationContract';

/**
 * Uninstrumented pre-P0 EdgeBuilder reference baseline for strict Before/After
 * equivalence checks (identical Edge key, weight accumulation, sort comparator,
 * 300k->200k streaming prune, and 150k final cap).
 */
async function runBaselineEdgeBuilder(
    expandedReferences: ExpandedReference[]
): Promise<Array<{ from: string; to: string; type: string; weight: number }>> {
    const mapType = (rawType: string): string => {
        switch (rawType) {
            case 'dependency': return 'INCLUDE';
            case 'api_call': return 'CALL';
            case 'db_query': return 'DB_QUERY';
            case 'data_flow': return 'DATA_FLOW';
            case 'event': return 'EVENT';
            case 'conditional': return 'CONDITIONAL';
            case 'loop_back': return 'LOOP_BACK';
            case 'static_unidirectional': return 'STATIC';
            case 'IMPLEMENTS': return 'IMPLEMENTS';
            case 'EXTENDS': return 'EXTENDS';
            default: return 'REFERENCE';
        }
    };

    const edgeMap = new Map<string, { from: string; to: string; type: string; weight: number }>();
    for (let i = 0; i < expandedReferences.length; i++) {
        const ref = expandedReferences[i];
        const mappedType = mapType(ref.referenceType);
        const edgeKey = `${ref.sourceId}::${ref.targetId}::${mappedType}`;
        if (edgeMap.has(edgeKey)) {
            edgeMap.get(edgeKey)!.weight += 1;
            continue;
        }
        edgeMap.set(edgeKey, { from: ref.sourceId, to: ref.targetId, type: mappedType, weight: 1 });
        if (edgeMap.size >= 300000) {
            let tempEdges = Array.from(edgeMap.values());
            tempEdges.sort((a, b) => {
                if (a.type === 'INCLUDE' && b.type !== 'INCLUDE') return -1;
                if (b.type === 'INCLUDE' && a.type !== 'INCLUDE') return 1;
                return b.weight - a.weight;
            });
            tempEdges = tempEdges.slice(0, 200000);
            edgeMap.clear();
            for (let j = 0; j < tempEdges.length; j++) {
                const e = tempEdges[j];
                edgeMap.set(`${e.from}::${e.to}::${e.type}`, e);
            }
        }
    }

    let edges = Array.from(edgeMap.values());
    if (edges.length > 150000) {
        edges.sort((a, b) => {
            if (a.type === 'INCLUDE' && b.type !== 'INCLUDE') return -1;
            if (b.type === 'INCLUDE' && a.type !== 'INCLUDE') return 1;
            return b.weight - a.weight;
        });
        edges = edges.slice(0, 150000);
    }
    return edges;
}

describe('P0 Minimal Graph Coverage Ledger & Equivalence', () => {
    let tempDir: string;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-p0-ledger-'));
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    test('TargetKind exclusivity: unresolved priority + AxisA REAL_FILE contract reuse', () => {
        const realNodeMap = new Map<string, RawNodeObservationInput>([
            [
                'src/core/real.ts',
                { id: 'src/core/real.ts', status: 'confirmed', type: 'source', filePath: 'src/core/real.ts' }
            ],
            [
                'sym::MyFunc',
                { id: 'sym::MyFunc', status: 'confirmed', type: 'symbol', filePath: 'src/core/real.ts' }
            ],
            [
                'ghost_status_only.ts',
                { id: 'ghost_status_only.ts', status: 'ghost', type: 'source', filePath: 'ghost_status_only.ts' }
            ]
        ]);

        // 1. unresolved + external:// -> CONFLICT_UNRESOLVED_EXTERNAL_URI (never URI_EXTERNAL)
        expect(classifyP0TargetKind('external://pkg/anomaly.md', 'unresolved', realNodeMap))
            .toBe('CONFLICT_UNRESOLVED_EXTERNAL_URI');
        expect(classifyP0TargetKind('ghost://cpp/linux/foo.h', 'unresolved', realNodeMap))
            .toBe('URI_GHOST');

        // 2. unresolved + plain path -> UNRESOLVED_NON_URI
        expect(classifyP0TargetKind('docs/missing.md', 'unresolved', realNodeMap))
            .toBe('UNRESOLVED_NON_URI');

        // 3. URI-less target -> REAL_FILE only when AxisA classifyRawNode() === REAL_FILE
        expect(classifyP0TargetKind('src/core/real.ts', 'direct', realNodeMap)).toBe('REAL_FILE');
        expect(classifyP0TargetKind('sym::MyFunc', 'symbol_index', realNodeMap)).toBe('NON_FILE_OR_UNVERIFIED');
        expect(classifyP0TargetKind('ghost_status_only.ts', 'direct', realNodeMap)).toBe('NON_FILE_OR_UNVERIFIED');
        expect(classifyP0TargetKind('missing/unregistered.ts', 'direct', realNodeMap)).toBe('NON_FILE_OR_UNVERIFIED');

        // 4. Non-unresolved URI & stdlib targets
        expect(classifyP0TargetKind('external://npm/lodash', 'resolved_external', realNodeMap)).toBe('URI_EXTERNAL');
        expect(classifyP0TargetKind('builtin://node/fs', 'direct', realNodeMap)).toBe('URI_OTHER');
        expect(classifyP0TargetKind('fmt', 'stdlib', realNodeMap)).toBe('STDLIB_NON_URI');
    });

    test('Gate 1a, Gate 1b (broadcast 1:N fan-out), and Stage 2 accounting equations stay BALANCED', () => {
        const summaries: any[] = [
            {
                filePath: 'src/a.go',
                summary: {
                    functions: [],
                    classes: [],
                    references: [
                        { target: '', type: 'dependency' },
                        { target: 'lodash', type: 'dependency', fullPath: 'node_modules/lodash/index.js' },
                        { target: '$self', type: 'dependency' },
                        { target: 'os', type: 'dependency' },
                        { target: '../..', type: 'dependency' },
                        { target: 'pkg/sub', type: 'dependency' },
                        { target: 'src/b.ts', type: 'dependency' }
                    ]
                }
            },
            {
                filePath: 'src/b.ts',
                summary: {
                    functions: [],
                    classes: [],
                    references: [
                        { target: 'Makefile', type: 'dependency' }
                    ]
                }
            },
            {
                filePath: 'src/c.c',
                summary: {
                    functions: [],
                    classes: [],
                    references: [
                        { target: 'void', type: 'api_call', provenance: 'FUNCTION_CALL' },
                        { target: 'WARN_ON', type: 'api_call', provenance: 'FUNCTION_CALL' }
                    ]
                }
            }
        ];

        const policyOut = GhostPolicy.filter(summaries);
        expect(policyOut.accounting.inputCount).toBe(10);
        expect(policyOut.accounting.droppedByReason).toEqual({
            emptyTarget: 1,
            externalBlacklist: 1,
            grammarRef: 1,
            exactBlacklist: 1
        });
        expect(policyOut.accounting.outputCount).toBe(6);
        expect(policyOut.accounting.balanceStatus).toBe('BALANCED');
        expect(policyOut.accounting.delta).toBe(0);

        const existingNodeIds = new Set([
            'src/a.go',
            'src/b.ts',
            'src/c.c',
            'pkg/sub/f1.go',
            'pkg/sub/f2.go',
            'pkg/sub/f3.go'
        ]);
        const symbolIndex = SymbolIndex.getInstance();
        symbolIndex.initialize('p0-test', tempDir);

        const resolverOut = ReferenceResolver.resolveWithAccounting(
            policyOut.validReferences,
            existingNodeIds,
            symbolIndex
        );
        expect(resolverOut.accounting.inputCount).toBe(6);
        expect(resolverOut.accounting.droppedByReason.invalidRelativePath).toBe(1);
        expect(resolverOut.accounting.droppedByReason.garbageOrSingleChar).toBe(1);
        expect(resolverOut.accounting.droppedByReason.cMacroCall).toBe(1);
        expect(resolverOut.accounting.droppedCount).toBe(3);
        expect(resolverOut.accounting.transformedCount).toBe(3); // pkg/sub broadcast + Makefile + src/b.ts
        expect(resolverOut.accounting.createdExtraCount).toBe(2); // 3 candidates => +2 extra
        expect(resolverOut.accounting.outputCount).toBe(5);
        expect(resolverOut.accounting.balanceStatus).toBe('BALANCED');
        expect(resolverOut.accounting.delta).toBe(0);

        const realNodeMap = new Map<string, RawNodeObservationInput>(
            Array.from(existingNodeIds).map(id => [
                id,
                { id, status: 'confirmed', type: 'source', filePath: id }
            ])
        );
        const expandOut = GhostExpander.expand(
            resolverOut.resolvedReferences,
            new Set<string>(),
            existingNodeIds,
            undefined,
            realNodeMap
        );
        expect(expandOut.accounting.inputCount).toBe(5);
        expect(expandOut.accounting.droppedByReason.buildOrPackagingAsset).toBe(1); // unresolved Makefile
        expect(expandOut.accounting.outputCount).toBe(4);
        expect(expandOut.accounting.balanceStatus).toBe('BALANCED');
        expect(expandOut.accounting.delta).toBe(0);
    });

    test('EdgeBuilder accounting handles preMapRejected, dedup, and preserves exact small-scale edge equivalence', async () => {
        const realNodeMap = new Map<string, RawNodeObservationInput>([
            ['arch/x.c', { id: 'arch/x.c', status: 'confirmed', type: 'source', filePath: 'arch/x.c' }],
            ['include/y.h', { id: 'include/y.h', status: 'confirmed', type: 'source', filePath: 'include/y.h' }]
        ]);

        const validBatch: ExpandedReference[] = [
            { sourceId: 'arch/x.c', targetId: 'include/y.h', referenceType: 'dependency', isGhost: false, resolutionKind: 'direct' },
            { sourceId: 'arch/x.c', targetId: 'include/y.h', referenceType: 'dependency', isGhost: false, resolutionKind: 'direct' },
            { sourceId: 'arch/x.c', targetId: 'ghost://cpp/missing.h', referenceType: 'dependency', isGhost: true, resolutionKind: 'unresolved' },
            { sourceId: 'arch/x.c', targetId: 'include/y.h', referenceType: 'api_call', isGhost: false, resolutionKind: 'symbol_index' }
        ];

        const withInvalid: any[] = [
            null,
            { sourceId: '', targetId: 'include/y.h', referenceType: 'dependency', isGhost: false },
            { sourceId: 'arch/x.c', targetId: '', referenceType: 'dependency', isGhost: false },
            ...validBatch
        ];

        const baseline = await runBaselineEdgeBuilder(validBatch);
        const result = await EdgeBuilder.build(withInvalid, realNodeMap);

        expect(result.accounting.rawCandidates).toBe(7);
        expect(result.accounting.preMapRejectedCount).toBe(3);
        expect(result.accounting.preMapRejectedByReason).toEqual({
            nullOrUndefinedRef: 1,
            missingSourceId: 1,
            missingTargetId: 1
        });
        expect(result.accounting.mapProcessedCount).toBe(4);
        expect(result.accounting.dedupMergedEvents).toBe(1);
        expect(result.accounting.mapInsertEvents).toBe(3);
        expect(result.accounting.maxMapSizeObserved).toBe(3);
        expect(result.accounting.postLoopMapSize).toBe(3);
        expect(result.accounting.streamingPruneCount).toBe(0);
        expect(result.accounting.finalCapTriggered).toBe(false);
        expect(result.accounting.trueUniqueKeys).toBe('NOT_MEASURED_IN_P0');
        expect(result.accounting.accountingChecks.inputConsumption.status).toBe('BALANCED');
        expect(result.accounting.accountingChecks.mapProcessed.status).toBe('BALANCED');
        expect(result.accounting.accountingChecks.postLoopMap.status).toBe('BALANCED');
        expect(result.accounting.accountingChecks.finalOutput.status).toBe('BALANCED');

        // Strict Before/After Edge Equivalence
        expect(result.edges.length).toBe(baseline.length);
        for (let i = 0; i < baseline.length; i++) {
            expect(result.edges[i].from).toBe(baseline[i].from);
            expect(result.edges[i].to).toBe(baseline[i].to);
            expect(result.edges[i].type).toBe(baseline[i].type);
            expect(result.edges[i].weight).toBe(baseline[i].weight);
        }
    });

    test('EdgeBuilder streaming prune (300k->200k) + final cap (150k) accounting and Before/After equivalence', async () => {
        // 160,000 INCLUDE unique keys + 140,000 CALL unique keys = 300,000 unique keys,
        // plus 2,000 CALL duplicates (creating w=2 CALL records) and 1 INCLUDE duplicate (creating w=2 INCLUDE record).
        // Streaming prune fires at 300,000 -> 200,000 (keeps all 160k INCLUDE + top 40k CALL including w=2 CALLs,
        // evicts 100k w=1 CALLs), and then final hard cap trims 200,000 -> 150,000 (evicts remaining 40k CALLs + 10k w=1 INCLUDEs).
        const makeRefs = (): ExpandedReference[] => {
            const refs: ExpandedReference[] = [];
            for (let i = 0; i < 160000; i++) {
                refs.push({
                    sourceId: i % 2 === 0 ? `arch/f${i}.c` : `fs/f${i}.c`,
                    targetId: i % 3 === 0 ? `ghost://cpp/h${i}.h` : `include/h${i % 1000}.h`,
                    referenceType: 'dependency',
                    isGhost: i % 3 === 0,
                    resolutionKind: i % 3 === 0 ? 'unresolved' : 'direct'
                });
            }
            // Extra duplicate on 1st INCLUDE so one INCLUDE reaches weight=2
            refs.push({
                sourceId: 'arch/f0.c',
                targetId: 'ghost://cpp/h0.h',
                referenceType: 'dependency',
                isGhost: true,
                resolutionKind: 'unresolved'
            });
            // 1,000 CALL pairs inserted twice first so they have weight=2 at streaming prune time
            for (let i = 0; i < 1000; i++) {
                const callRef: ExpandedReference = {
                    sourceId: `drivers/d${i}.c`,
                    targetId: `kernel/k${i}.c`,
                    referenceType: 'api_call',
                    isGhost: false,
                    resolutionKind: 'symbol_index'
                };
                refs.push(callRef, { ...callRef });
            }
            // Remaining 139,000 unique CALL edges (weight=1) so unique map hits 300,000 on i = 138,999
            for (let i = 1000; i < 140000; i++) {
                refs.push({
                    sourceId: `kernel/k${i}.c`,
                    targetId: `mm/m${i}.c`,
                    referenceType: 'api_call',
                    isGhost: false,
                    resolutionKind: 'symbol_index'
                });
            }
            return refs;
        };

        const realNodeMap = new Map<string, RawNodeObservationInput>();
        for (let i = 0; i < 1000; i++) {
            const id = `include/h${i}.h`;
            realNodeMap.set(id, { id, status: 'confirmed', type: 'source', filePath: id });
        }

        const refsBaseline = makeRefs();
        const refsInstrumented = makeRefs();

        const baselineEdges = await runBaselineEdgeBuilder(refsBaseline);
        const res = await EdgeBuilder.build(refsInstrumented, realNodeMap);

        // Accounting checks
        const acc = res.accounting;
        expect(acc.rawCandidates).toBe(301001);
        expect(acc.preMapRejectedCount).toBe(0);
        expect(acc.dedupMergedEvents).toBe(1001);
        expect(acc.mapInsertEvents).toBe(300000);
        expect(acc.maxMapSizeObserved).toBe(300000);
        expect(acc.streamingPruneCount).toBe(1);
        expect(acc.streamingEvictedEdgeRecords).toBe(100000);
        expect(acc.streamingEvictedCumulativeWeight).toBe(100000);
        expect(acc.postLoopMapSize).toBe(200000);

        expect(acc.finalCapTriggered).toBe(true);
        expect(acc.finalCapEvictedEdgeRecords).toBe(50000);
        // 40,000 CALLs include 1,000 w=2 CALLs (so +1,000 extra weight) + 10,000 w=1 INCLUDEs = 51,000 total weight evicted
        expect(acc.finalCapEvictedCumulativeWeight).toBe(51000);
        expect(acc.finalCapEvictedCumulativeWeight).toBeGreaterThan(acc.finalCapEvictedEdgeRecords);
        expect(acc.finalCapEvictedSummary.byWeightBucket['w=2']).toEqual({
            edgeRecordCount: 1000,
            cumulativeWeight: 2000
        });

        expect(acc.edgeBuilderOutputLen).toBe(150000);
        expect(res.stats.edgeCapTriggered).toBe(true);
        expect(res.stats.droppedEdges).toBe(50000);
        expect(res.stats.totalEdgesGenerated).toBe(200000);
        expect(res.stats.totalEdgesStored).toBe(150000);

        expect(acc.accountingChecks.inputConsumption.status).toBe('BALANCED');
        expect(acc.accountingChecks.mapProcessed.status).toBe('BALANCED');
        expect(acc.accountingChecks.postLoopMap.status).toBe('BALANCED');
        expect(acc.accountingChecks.finalOutput.status).toBe('BALANCED');

        // Strict index-by-index equivalence with uninstrumented pre-P0 baseline
        expect(res.edges.length).toBe(baselineEdges.length);
        expect(res.edges.length).toBe(150000);
        for (let i = 0; i < baselineEdges.length; i++) {
            if (
                res.edges[i].from !== baselineEdges[i].from ||
                res.edges[i].to !== baselineEdges[i].to ||
                res.edges[i].type !== baselineEdges[i].type ||
                res.edges[i].weight !== baselineEdges[i].weight
            ) {
                throw new Error(`Mismatch at index ${i}: got ${JSON.stringify(res.edges[i])} expected ${JSON.stringify(baselineEdges[i])}`);
            }
        }
    }, 60000);

    test('Stage 8 serializeToFileAsync handles null fallback, exact streaming SHA-256 == disk SHA-256, and ssotEdgeCount invariant', async () => {
        const circularEdge: any = { id: 'bad-edge', from: 'a.ts', to: 'b.ts', type: 'INCLUDE' };
        circularEdge.selfLoop = circularEdge;

        const mockState = {
            version: 1,
            project_name: 'p0-test',
            gemini_md_path: '',
            current_snapshot_id: '',
            nodes: [{ id: 'a.ts', filePath: 'a.ts', type: 'source', status: 'confirmed' }],
            edges: [
                { id: 'e1', from: 'a.ts', to: 'b.ts', type: 'INCLUDE', weight: 1, status: 'confirmed', is_approved: true, data: {}, intelligence: {}, visual: { color: '#888', thickness: 1 } },
                circularEdge,
                { id: 'e2', from: 'a.ts', to: 'c.ts', type: 'CALL', weight: 3, status: 'confirmed', is_approved: true, data: {}, intelligence: {}, visual: { color: '#888', thickness: 1 } }
            ],
            clusters: []
        };

        const statePath = path.join(tempDir, 'project_state.json');
        const metrics = await ProjectStateSerializer.serializeToFileAsync(mockState, statePath);

        const diskBytes = fs.readFileSync(statePath);
        const diskSha256 = crypto.createHash('sha256').update(diskBytes).digest('hex');

        expect(metrics.preSerializeEdgesLen).toBe(3);
        expect(metrics.validSerializedEdgeCount).toBe(2);
        expect(metrics.nullFallbackCount).toBe(1);
        expect(metrics.preSerializeEdgesLen).toBe(metrics.validSerializedEdgeCount + metrics.nullFallbackCount);
        expect(metrics.totalBytesWritten).toBe(diskBytes.length);
        expect(metrics.totalBytesWritten).toBe(fs.statSync(statePath).size);
        expect(metrics.sha256).toBe(diskSha256);

        const parsed = JSON.parse(diskBytes.toString('utf8'));
        expect(parsed.edges).toHaveLength(3);
        expect(parsed.edges[1]).toBeNull();
    });

    test('Sidecar ledger uses runId filename, binds valid ssotSha256 + ssotEdgeCount, detects stale SSoT, and fails non-fatally', async () => {
        const run1 = 'run-1111';
        const stateDir = path.join(tempDir, 'synapse_data');
        fs.mkdirSync(stateDir, { recursive: true });
        const statePath = path.join(stateDir, 'project_state.json');

        const m1 = await ProjectStateSerializer.serializeToFileAsync({ nodes: [], edges: [{ id: 'e1', from: 'a', to: 'b', type: 'INCLUDE' }], clusters: [] }, statePath);
        const diskSha1 = crypto.createHash('sha256').update(fs.readFileSync(statePath)).digest('hex');

        const ledger1: GraphCoverageLedger = {
            schemaVersion: 1,
            runId: run1,
            bootstrapPath: 'liteBootstrap',
            projectRoot: tempDir,
            stage0_preScanner: { totalFilesScanned: 1, truncatedFilesGt1MB: 0, lowConfidenceDroppedRefs: 0 },
            stage1_scannerRawCount: 1,
            stage1_scannerByRawType: { dependency: 1 },
            gate1a_ghostPolicy: { gateName: 'gate1a', inputCount: 1, droppedCount: 0, droppedByReason: {}, transformedCount: 1, createdExtraCount: 0, outputCount: 1, balanceStatus: 'BALANCED', delta: 0 },
            gate1b_referenceResolver: { gateName: 'gate1b', inputCount: 1, droppedCount: 0, droppedByReason: {}, transformedCount: 1, createdExtraCount: 0, outputCount: 1, balanceStatus: 'BALANCED', delta: 0 },
            stage2_ghostExpander: { gateName: 'stage2', inputCount: 1, droppedCount: 0, droppedByReason: {}, transformedCount: 1, createdExtraCount: 0, outputCount: 1, balanceStatus: 'BALANCED', delta: 0 },
            stage2_outputByTypeAndTarget: {},
            gate2_5_validReferences: { gateName: 'gate2_5', inputCount: 1, droppedCount: 0, droppedByReason: {}, transformedCount: 1, createdExtraCount: 0, outputCount: 1, balanceStatus: 'BALANCED', delta: 0 },
            stage3_to_6_edgeBuilder: {
                rawCandidates: 1, preMapRejectedCount: 0, preMapRejectedByReason: {}, mapProcessedCount: 1,
                dedupMergedEvents: 0, mapInsertEvents: 1, maxMapSizeObserved: 1, postLoopMapSize: 1,
                streamingPruneCount: 0, streamingEvictedEdgeRecords: 0, streamingEvictedCumulativeWeight: 0, streamingPruneEvents: [],
                streamingEvictedSummary: { byTypeAndTarget: {}, byTopDir: {}, byWeightBucket: { 'w=1': { edgeRecordCount: 0, cumulativeWeight: 0 }, 'w=2': { edgeRecordCount: 0, cumulativeWeight: 0 }, 'w=3..5': { edgeRecordCount: 0, cumulativeWeight: 0 }, 'w>=6': { edgeRecordCount: 0, cumulativeWeight: 0 } } },
                finalCapTriggered: false, finalCapEvictedEdgeRecords: 0, finalCapEvictedCumulativeWeight: 0,
                finalCapEvictedSummary: { byTypeAndTarget: {}, byTopDir: {}, byWeightBucket: { 'w=1': { edgeRecordCount: 0, cumulativeWeight: 0 }, 'w=2': { edgeRecordCount: 0, cumulativeWeight: 0 }, 'w=3..5': { edgeRecordCount: 0, cumulativeWeight: 0 }, 'w>=6': { edgeRecordCount: 0, cumulativeWeight: 0 } } },
                edgeBuilderOutputLen: 1, trueUniqueKeys: 'NOT_MEASURED_IN_P0', inputByTypeAndTarget: {}, outputByTypeAndTarget: {},
                accountingChecks: {
                    inputConsumption: makeBalanceCheck(1, 1),
                    mapProcessed: makeBalanceCheck(1, 1),
                    postLoopMap: makeBalanceCheck(1, 1),
                    finalOutput: makeBalanceCheck(1, 1)
                }
            },
            stage8_ssotSerialization: {
                edgeBuilderOutputLen: 1,
                frozenGraphEdgesLen: 1,
                manualEdgesAppendedLen: 0,
                preSerializeEdgesLen: m1.preSerializeEdgesLen,
                validSerializedEdgeCount: m1.validSerializedEdgeCount,
                nullFallbackCount: m1.nullFallbackCount,
                serializationStatus: 'OK',
                preSerializeCheck: makeBalanceCheck(1, 1),
                serializationCheck: makeBalanceCheck(1, 1)
            },
            ssotBinding: {
                runId: run1,
                ssotFilePath: 'synapse_data/project_state.json',
                ssotFileBytes: m1.totalBytesWritten,
                ssotSavedAtIso: new Date().toISOString(),
                ssotEdgeCount: m1.validSerializedEdgeCount,
                ssotSha256: m1.sha256
            },
            bindingInvariantCheck: makeBalanceCheck(m1.validSerializedEdgeCount, m1.validSerializedEdgeCount)
        };

        const writeOk = writeGraphCoverageLedgerAtomic(stateDir, ledger1);
        expect(writeOk.ok).toBe(true);
        if (writeOk.ok) {
            expect(path.basename(writeOk.ledgerPath)).toBe(`graph_coverage_ledger.${run1}.json`);
            expect(fs.existsSync(writeOk.ledgerPath)).toBe(true);
        }
        expect(verifyLedgerForSsot(ledger1, diskSha1)).toBe('VALID_FOR_SSOT');

        // Run 2 updates project_state.json; Run 1's ledger must be rejected as STALE for Run 2's SSoT
        const m2 = await ProjectStateSerializer.serializeToFileAsync({ nodes: [], edges: [], clusters: [] }, statePath);
        expect(verifyLedgerForSsot(ledger1, m2.sha256)).toBe('LEDGER_MISSING_OR_STALE');

        // Unwritable dir (regular file as directory) must fail non-fatally and leave no crash
        const regularFileAsDir = path.join(tempDir, 'not-a-directory');
        fs.writeFileSync(regularFileAsDir, 'lock');
        const failRes = writeGraphCoverageLedgerAtomic(regularFileAsDir, { ...ledger1, runId: 'run-2222' });
        expect(failRes.ok).toBe(false);
        expect(fs.existsSync(statePath)).toBe(true);
    });
});
