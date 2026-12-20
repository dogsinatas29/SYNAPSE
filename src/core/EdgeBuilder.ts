import * as crypto from 'crypto';
import { Edge, EdgeType } from './GraphModel';
import { EdgeProvenance } from '../types/schema';
import { ExpandedReference } from './GhostExpander';
import { RawNodeObservationInput } from './analysis/AxisANodeClassificationContract';
import {
    P0EdgeBuilderAccounting,
    P0LossCountPair,
    P0StreamingPruneEvent,
    classifyP0TargetKind,
    createEmptyEvictionSummary,
    incrementTypeTargetCount,
    incrementTypeTargetPair,
    makeBalanceCheck,
    mergeEvictionSummary,
    normalizeP0EdgeType,
    recordEvictedEdge
} from './GraphCoverageLedger';

export interface EdgeBuilderResult {
    edges: Edge[];
    edgeTypeCount: Map<string, number>;
    stats: {
        totalEdgesGenerated: number;
        totalEdgesStored: number;
        droppedEdges: number;
        edgeCapTriggered: boolean;
    };
    accounting: P0EdgeBuilderAccounting;
}

export class EdgeBuilder {
    public static async build(
        expandedReferences: ExpandedReference[],
        realNodeMap?: ReadonlyMap<string, RawNodeObservationInput>
    ): Promise<EdgeBuilderResult> {
        console.log('[EDGE_BUILDER_ENTER]');
        console.error(
            '[EDGE_BUILDER_INPUT]',
            expandedReferences.reduce((acc: any, r) => {
                const key = r && r.referenceType ? r.referenceType : 'INVALID_OR_NULL';
                acc[key] = (acc[key] || 0) + 1;
                return acc;
            }, {})
        );
        const edgeMap = new Map<string, Edge>();
        const edgeTypeCount = new Map<string, number>();

        console.error("[EDGE_STAGE] START");
        const rawCandidates = expandedReferences.length;
        const preMapRejectedByReason: Record<string, number> = {
            nullOrUndefinedRef: 0,
            missingSourceId: 0,
            missingTargetId: 0
        };
        let preMapRejectedCount = 0;
        let mapProcessedCount = 0;
        let dedupMergedEvents = 0;
        let mapInsertEvents = 0;
        let maxMapSizeObserved = 0;
        let streamingPruneCount = 0;
        let streamingEvictedEdgeRecords = 0;
        let streamingEvictedCumulativeWeight = 0;
        const streamingPruneEvents: P0StreamingPruneEvent[] = [];
        const streamingEvictedSummary = createEmptyEvictionSummary();
        const inputByTypeAndTarget: Record<string, Record<string, number>> = {};

        let processedEdges = 0;
        for (let i = 0; i < expandedReferences.length; i++) {
            const ref = expandedReferences[i];
            expandedReferences[i] = null as any; // Free memory immediately
            
            processedEdges++;
            if (processedEdges % 100000 === 0) {
                const heapUsedMB = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
                console.error(`[EDGE_STAGE] ${processedEdges} heap=${heapUsedMB}MB edgeMap=${edgeMap.size}`);
                // Chunking: Yield to event loop to allow V8 GC to clean up temporary strings and prevent OOM
                await new Promise(resolve => setImmediate(resolve));
            }
            if (!ref) {
                preMapRejectedByReason.nullOrUndefinedRef++;
                preMapRejectedCount++;
                continue;
            }
            if (!ref.sourceId) {
                preMapRejectedByReason.missingSourceId++;
                preMapRejectedCount++;
                continue;
            }
            if (!ref.targetId) {
                preMapRejectedByReason.missingTargetId++;
                preMapRejectedCount++;
                continue;
            }
            mapProcessedCount++;

            const mappedType = EdgeBuilder.mapEdgeType(ref.referenceType);
            const edgeKey = `${ref.sourceId}::${ref.targetId}::${mappedType}`;
            incrementTypeTargetCount(
                inputByTypeAndTarget,
                normalizeP0EdgeType(String(mappedType)),
                classifyP0TargetKind(ref.targetId, ref.resolutionKind, realNodeMap)
            );

            if (edgeMap.has(edgeKey)) {
                edgeMap.get(edgeKey)!.weight += 1;
                dedupMergedEvents++;
                continue;
            }
            
            const newEdge: Edge = {
                id: crypto.randomUUID(),
                from: ref.sourceId,
                to: ref.targetId,
                type: mappedType,
                weight: 1,
                status: 'confirmed',
                is_approved: true,
                data: {
                    originalTarget: ref.originalTarget,
                    resolvedTarget: ref.targetId,
                    resolutionKind: ref.resolutionKind,
                    candidateCount: ref.candidateCount
                },
                intelligence: {},
                visual: { color: '#888', thickness: 1 },
                provenance: ref.provenance ?? 'UNKNOWN_RUNTIME'
            };

            if (!mappedType || mappedType === 'UNKNOWN') {
                console.error('[UNKNOWN_EDGE]', { from: ref.sourceId, to: ref.targetId, rawType: ref.referenceType });
            }
            
            edgeTypeCount.set(
               mappedType,
               (edgeTypeCount.get(mappedType) || 0) + 1
            );
            edgeMap.set(edgeKey, newEdge);
            mapInsertEvents++;
            if (edgeMap.size > maxMapSizeObserved) {
                maxMapSizeObserved = edgeMap.size;
            }

            // Streaming Prune: If the map grows too large, sort and keep top 200k
            if (edgeMap.size >= 300000) {
                const beforeSize = edgeMap.size;
                console.warn(`[EDGE_LIMIT] Pruning edgeMap at ${beforeSize} to prevent OOM...`);
                let tempEdges = Array.from(edgeMap.values());
                tempEdges.sort((a, b) => {
                    if (a.type === 'INCLUDE' && b.type !== 'INCLUDE') return -1;
                    if (b.type === 'INCLUDE' && a.type !== 'INCLUDE') return 1;
                    return b.weight - a.weight;
                });
                const pruneSummary = createEmptyEvictionSummary();
                let pruneWeight = 0;
                const evictedCount = tempEdges.length - 200000;
                for (let k = 200000; k < tempEdges.length; k++) {
                    const ev = tempEdges[k];
                    const w = typeof ev.weight === 'number' && ev.weight > 0 ? ev.weight : 1;
                    pruneWeight += w;
                    recordEvictedEdge(
                        pruneSummary,
                        normalizeP0EdgeType(String(ev.type)),
                        classifyP0TargetKind(ev.to, ev.data?.resolutionKind, realNodeMap),
                        ev.from,
                        w
                    );
                }
                streamingPruneCount++;
                streamingEvictedEdgeRecords += evictedCount;
                streamingEvictedCumulativeWeight += pruneWeight;
                mergeEvictionSummary(streamingEvictedSummary, pruneSummary);
                streamingPruneEvents.push({
                    pruneIndex: streamingPruneCount,
                    beforeSize,
                    afterSize: 200000,
                    evictedEdgeRecords: evictedCount,
                    evictedCumulativeWeight: pruneWeight,
                    summary: pruneSummary
                });
                tempEdges = tempEdges.slice(0, 200000);
                edgeMap.clear();
                for (let j = 0; j < tempEdges.length; j++) {
                    const e = tempEdges[j];
                    edgeMap.set(`${e.from}::${e.to}::${e.type}`, e);
                }
                await new Promise(resolve => setImmediate(resolve));
            }
        }
        
        console.error("[EDGE_STAGE] COMPLETE", edgeMap.size);
        const postLoopMapSize = edgeMap.size;

        let edges = Array.from(edgeMap.values());

        console.log(
            '[EDGE_DEDUP]',
            'raw=', rawCandidates,
            'unique=', edges.length
        );

        // [P-2 Observation Integrity] Audit Edge Distribution Before Cap
        const preCapCounts = new Map<string, number>();
        const preCapProvenance = new Map<string, number>();
        const verifiedCallsFreq = new Map<string, number>();
        const macroCallsFreq = new Map<string, number>();
        const dslCallsFreq = new Map<string, number>();

        for (const e of edges) {
            preCapCounts.set(e.type, (preCapCounts.get(e.type) || 0) + 1);
            const prov = e.provenance || 'UNKNOWN_RUNTIME';
            preCapProvenance.set(prov as string, (preCapProvenance.get(prov as string) || 0) + 1);

            if (e.data?.originalTarget) {
                if (prov === 'VERIFIED_FUNCTION_CALL') {
                    verifiedCallsFreq.set(e.data.originalTarget, (verifiedCallsFreq.get(e.data.originalTarget) || 0) + e.weight);
                } else if (prov === 'MACRO_CALL') {
                    macroCallsFreq.set(e.data.originalTarget, (macroCallsFreq.get(e.data.originalTarget) || 0) + e.weight);
                } else if (prov === 'DSL_CALL') {
                    dslCallsFreq.set(e.data.originalTarget, (dslCallsFreq.get(e.data.originalTarget) || 0) + e.weight);
                }
            }
        }
        
        console.log('[EDGE_AUDIT_BEFORE_CAP]', Object.fromEntries(preCapCounts));
        console.log('[EDGE_AUDIT_AFTER_CLASSIFICATION]', Object.fromEntries(preCapProvenance));

        // [P-4.0] Ponytail Data Shape Measurement
        const sortedVerified = Array.from(verifiedCallsFreq.entries()).sort((a, b) => b[1] - a[1]);
        const uniqueTargets = sortedVerified.length;
        
        let totalVerifiedCalls = 0;
        for (const [_, freq] of sortedVerified) totalVerifiedCalls += freq;
        
        const getSum = (n: number) => sortedVerified.slice(0, n).reduce((sum, [_, freq]) => sum + freq, 0);
        
        const top10Sum = getSum(10);
        const top50Sum = getSum(50);
        const top100Sum = getSum(100);
        const top500Sum = getSum(500);
        const top1000Sum = getSum(1000);
        
        const formatPct = (sum: number) => totalVerifiedCalls > 0 ? ((sum / totalVerifiedCalls) * 100).toFixed(2) : '0.00';

        const uniqueVerifiedEdges = edges.filter(e => e.provenance === 'VERIFIED_FUNCTION_CALL' || e.provenance === EdgeProvenance.FUNCTION_CALL).length;
        
        const logMessage = `
================== [P-4.0 DATA SHAPE MEASUREMENT] ==================
Total VERIFIED_FUNCTION_CALL raw events (Sum of Weights): ${totalVerifiedCalls}
Unique VERIFIED_FUNCTION_CALL edges (Caller -> Callee): ${uniqueVerifiedEdges}
Unique Target Count (Callees): ${uniqueTargets}
Top 10 Coverage (Events): ${formatPct(top10Sum)}% (${top10Sum})
Top 50 Coverage (Events): ${formatPct(top50Sum)}% (${top50Sum})
Top 100 Coverage (Events): ${formatPct(top100Sum)}% (${top100Sum})
Top 500 Coverage (Events): ${formatPct(top500Sum)}% (${top500Sum})
Top 1000 Coverage (Events): ${formatPct(top1000Sum)}% (${top1000Sum})
Remaining event calls after removing Top 1000: ${totalVerifiedCalls - top1000Sum}
====================================================================
`;
        console.log(logMessage);
        
        // [v0.3.34.40] Ponytail Solution: Cap edges to prevent JSON/WebGL OOM
        const stats = {
            totalEdgesGenerated: postLoopMapSize,
            totalEdgesStored: edges.length,
            droppedEdges: 0,
            edgeCapTriggered: false
        };

        let finalCapTriggered = false;
        let finalCapEvictedEdgeRecords = 0;
        let finalCapEvictedCumulativeWeight = 0;
        const finalCapEvictedSummary = createEmptyEvictionSummary();

        // Architecture primarily needs INCLUDE, and the most frequent CALLs.
        if (edges.length > 150000) {
            edges.sort((a, b) => {
                if (a.type === 'INCLUDE' && b.type !== 'INCLUDE') return -1;
                if (b.type === 'INCLUDE' && a.type !== 'INCLUDE') return 1;
                return b.weight - a.weight;
            });
            console.warn(`[EDGE_LIMIT] Capping edges from ${edges.length} to 150000 to prevent OOM`);
            finalCapTriggered = true;
            finalCapEvictedEdgeRecords = edges.length - 150000;
            for (let k = 150000; k < edges.length; k++) {
                const ev = edges[k];
                const w = typeof ev.weight === 'number' && ev.weight > 0 ? ev.weight : 1;
                finalCapEvictedCumulativeWeight += w;
                recordEvictedEdge(
                    finalCapEvictedSummary,
                    normalizeP0EdgeType(String(ev.type)),
                    classifyP0TargetKind(ev.to, ev.data?.resolutionKind, realNodeMap),
                    ev.from,
                    w
                );
            }
            edges = edges.slice(0, 150000);
            stats.totalEdgesStored = edges.length;
            stats.droppedEdges = finalCapEvictedEdgeRecords;
            stats.edgeCapTriggered = true;
        }

        const outputByTypeAndTarget: Record<string, Record<string, P0LossCountPair>> = {};
        for (const e of edges) {
            incrementTypeTargetPair(
                outputByTypeAndTarget,
                normalizeP0EdgeType(String(e.type)),
                classifyP0TargetKind(e.to, e.data?.resolutionKind, realNodeMap),
                typeof e.weight === 'number' && e.weight > 0 ? e.weight : 1
            );
        }

        const edgeBuilderOutputLen = edges.length;
        const accounting: P0EdgeBuilderAccounting = {
            rawCandidates,
            preMapRejectedCount,
            preMapRejectedByReason,
            mapProcessedCount,
            dedupMergedEvents,
            mapInsertEvents,
            maxMapSizeObserved,
            postLoopMapSize,
            streamingPruneCount,
            streamingEvictedEdgeRecords,
            streamingEvictedCumulativeWeight,
            streamingPruneEvents,
            streamingEvictedSummary,
            finalCapTriggered,
            finalCapEvictedEdgeRecords,
            finalCapEvictedCumulativeWeight,
            finalCapEvictedSummary,
            edgeBuilderOutputLen,
            trueUniqueKeys: 'NOT_MEASURED_IN_P0',
            inputByTypeAndTarget,
            outputByTypeAndTarget,
            accountingChecks: {
                inputConsumption: makeBalanceCheck(rawCandidates, preMapRejectedCount + mapInsertEvents + dedupMergedEvents),
                mapProcessed: makeBalanceCheck(mapProcessedCount, mapInsertEvents + dedupMergedEvents),
                postLoopMap: makeBalanceCheck(postLoopMapSize, mapInsertEvents - streamingEvictedEdgeRecords),
                finalOutput: makeBalanceCheck(edgeBuilderOutputLen, postLoopMapSize - finalCapEvictedEdgeRecords)
            }
        };

        console.error(
            '[EDGE_BUILDER_OUTPUT]',
            Object.fromEntries(edgeTypeCount)
        );
        return { edges, edgeTypeCount, stats, accounting };
    }

    private static mapEdgeType(rawType: string): any {
        switch (rawType) {
            case 'dependency': return 'INCLUDE' as any;
            case 'api_call': return 'CALL' as any;
            case 'db_query': return 'DB_QUERY' as any;
            case 'data_flow': return 'DATA_FLOW' as any;
            case 'event': return 'EVENT' as any;
            case 'conditional': return 'CONDITIONAL' as any;
            case 'loop_back': return 'LOOP_BACK' as any;
            case 'static_unidirectional': return 'STATIC' as any;
            case 'IMPLEMENTS': return 'IMPLEMENTS' as any;
            case 'EXTENDS': return 'EXTENDS' as any;
            default: return 'REFERENCE' as any;
        }
    }
}
