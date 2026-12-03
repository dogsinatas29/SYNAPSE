import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BetweennessProvider } from '../core/analysis/providers/BetweennessProvider';
import { InsightEngine } from '../core/reporting/InsightEngine';
import { DiagnosticTracer } from '../core/analysis/pipeline/DiagnosticTracer';
import { ReportBundleGenerator } from '../core/reporting/ReportBundleGenerator';
import { PatternId } from '../core/analysis/patterns/PatternId';

/** Oracle: verbatim copy of the pre-D-2 BetweennessProvider.calculate() implementation. */
function legacyBetweenness(nodeIds: string[], edges: { from: string; to: string }[]): Map<string, number> {
    const centrality = new Map<string, number>();
    const idToIdx = new Map<string, number>();
    nodeIds.forEach((id, i) => {
        idToIdx.set(id, i);
        centrality.set(id, 0);
    });
    const N = nodeIds.length;
    const outAdj: number[][] = Array.from({ length: N }, () => []);
    for (const e of edges) {
        const fi = idToIdx.get(e.from);
        const ti = idToIdx.get(e.to);
        if (fi !== undefined && ti !== undefined) {
            outAdj[fi].push(ti);
        }
    }
    const bc = new Float64Array(N);
    for (let s = 0; s < N; s++) {
        const stack: number[] = [];
        const pred: number[][] = Array.from({ length: N }, () => []);
        const sigma = new Float64Array(N);
        const dist = new Int32Array(N).fill(-1);
        sigma[s] = 1;
        dist[s] = 0;
        const queue: number[] = [s];
        let qi = 0;
        while (qi < queue.length) {
            const v = queue[qi++];
            stack.push(v);
            for (const w of outAdj[v]) {
                if (dist[w] < 0) {
                    queue.push(w);
                    dist[w] = dist[v] + 1;
                }
                if (dist[w] === dist[v] + 1) {
                    sigma[w] += sigma[v];
                    pred[w].push(v);
                }
            }
        }
        const delta = new Float64Array(N);
        while (stack.length > 0) {
            const w = stack.pop()!;
            for (const v of pred[w]) {
                delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
            }
            if (w !== s) {
                bc[w] += delta[w];
            }
        }
    }
    for (let i = 0; i < N; i++) {
        centrality.set(nodeIds[i], bc[i]);
    }
    return centrality;
}

function ids(n: number): string[] {
    return Array.from({ length: n }, (_, i) => `n${i}`);
}

function expectIdentical(nodeIds: string[], edges: { from: string; to: string }[], provider = new BetweennessProvider()) {
    const expected = legacyBetweenness(nodeIds, edges);
    const actual = provider.calculate(nodeIds, edges);
    expect(actual.size).toBe(expected.size);
    for (const id of nodeIds) {
        // strict equality, no tolerance
        expect(actual.get(id)).toBe(expected.get(id));
    }
}

function seededRandom(seed: number) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

describe('Axis D — Track D-2: Brandes pre-allocation oracle & Simulation duplicate detector removal', () => {
    let tempDirs: string[] = [];
    const makeTemp = (p = 'synapse-d2-') => {
        const d = fs.mkdtempSync(path.join(os.tmpdir(), p));
        tempDirs.push(d);
        return d;
    };

    beforeEach(() => {
        DiagnosticTracer.getInstance().dump(makeTemp('synapse-d2-reset-'));
    });
    afterEach(() => {
        for (const d of tempDirs) {
            if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
        }
        tempDirs = [];
    });

    describe('D2-2 BetweennessProvider equals legacy oracle (strict ===)', () => {
        test('empty graph, single node, no edges', () => {
            expectIdentical([], []);
            expectIdentical(['a'], []);
            expectIdentical(['a', 'b', 'c'], []);
        });

        test('chain (sink source, middle nodes), star, and isolated nodes', () => {
            const e = [
                { from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }
            ];
            expectIdentical(ids(6), e); // n4, n5 isolated; n3 is sink
            const star = ids(6).slice(1).map(id => ({ from: 'n0', to: id }));
            expectIdentical(ids(6), star);
            const inStar = ids(6).slice(1).map(id => ({ from: id, to: 'n0' }));
            expectIdentical(ids(6), inStar);
        });

        test('cycles, self loops, duplicate edges, multiple components, unreachable nodes', () => {
            const e = [
                { from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n2', to: 'n0' }, // cycle
                { from: 'n2', to: 'n2' },                                                      // self loop
                { from: 'n1', to: 'n3' }, { from: 'n1', to: 'n3' },                            // duplicate edge
                { from: 'n4', to: 'n5' }, { from: 'n5', to: 'n6' },                            // separate component
                { from: 'n6', to: 'n4' },
                { from: 'n7', to: 'n3' },                                                      // unreachable from cycle
                { from: 'ghost', to: 'n0' }                                                    // edge to unknown node ignored
            ];
            expectIdentical(ids(9), e);
        });

        test('diamond graphs with multiple shortest paths', () => {
            const e = [
                { from: 'n0', to: 'n1' }, { from: 'n0', to: 'n2' }, { from: 'n1', to: 'n3' },
                { from: 'n2', to: 'n3' }, { from: 'n3', to: 'n4' }, { from: 'n3', to: 'n5' },
                { from: 'n4', to: 'n6' }, { from: 'n5', to: 'n6' }
            ];
            expectIdentical(ids(7), e);
        });

        test('seeded random graphs (varied density) and consecutive calls on the same instance show no state leakage', () => {
            const provider = new BetweennessProvider();
            const graphs: Array<{ n: number; edges: { from: string; to: string }[] }> = [];
            for (const [seed, n, m] of [[1, 30, 60], [2, 50, 400], [3, 80, 120], [4, 25, 300], [5, 60, 59]] as number[][]) {
                const rnd = seededRandom(seed);
                const edges: { from: string; to: string }[] = [];
                for (let i = 0; i < m; i++) {
                    edges.push({ from: `n${Math.floor(rnd() * n)}`, to: `n${Math.floor(rnd() * n)}` });
                }
                graphs.push({ n, edges });
            }
            // interleave sizes on one instance (also run each twice) to detect leftover pred/sigma/dist/delta state
            for (const order of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [1, 1, 0, 0, 3, 3]]) {
                for (const gi of order) {
                    expectIdentical(ids(graphs[gi].n), graphs[gi].edges, provider);
                }
            }
        });
    });

    describe('D2-1 buildSimulationInsight no longer runs duplicate Boundary / Chokepoint detectors', () => {
        const snapshot = {
            nodes: [
                { id: 'entry/main.ts', filePath: 'entry/main.ts', status: 'confirmed', type: 'source' },
                { id: 'core/engine.ts', filePath: 'core/engine.ts', status: 'confirmed', type: 'source' },
                { id: 'core/util.ts', filePath: 'core/util.ts', status: 'confirmed', type: 'source' },
                { id: 'leaf/unused.ts', filePath: 'leaf/unused.ts', status: 'confirmed', type: 'source' }
            ],
            edges: [
                { from: 'entry/main.ts', to: 'core/engine.ts' },
                { from: 'core/engine.ts', to: 'core/util.ts' }
            ],
            clusters: []
        };
        const simContext = {
            evidenceBundle: {
                version: 1,
                timestamp: 1700000000000,
                findings: [
                    {
                        type: 'semantic', category: 'ARCHITECTURE', evidenceType: 'BOUNDARY_NODE', targetId: 'core',
                        metadata: { members: ['core/engine.ts', 'core/util.ts'], size: 2, internalEdges: 4, externalEdges: 1, inboundEdges: 1, cohesion: 0.8, strength: 'Strong' }
                    },
                    { type: 'pressure', nodeId: 'core/engine.ts', sourceId: 'core/engine.ts', targetId: 'core/util.ts' }
                ]
            }
        };

        test('Simulation insight keeps ChangeAmplifier only; Architect insight keeps Boundary + Chokepoint; trace counts are 1/1/1', () => {
            const engine = new InsightEngine();
            const sim = engine.buildSimulationInsight({ snapshot } as any, simContext as any);
            const arch = engine.buildArchitectInsight({ snapshot } as any, sim, simContext as any);

            const simPatterns = new Set(sim.patternFindings!.map((f: any) => f.patternId));
            expect(simPatterns.has(PatternId.CHANGE_AMPLIFIER)).toBe(true);
            expect(simPatterns.has(PatternId.CONTROL_BRIDGE)).toBe(false);
            expect(simPatterns.has(PatternId.HIGH_ISOLATION_BOUNDARY)).toBe(false);
            expect(simPatterns.has(PatternId.BOUNDARY_CANDIDATE)).toBe(false);
            expect(simPatterns.has(PatternId.LOW_ISOLATION_BOUNDARY)).toBe(false);

            const archPatterns = arch.patternFindings!.map((f: any) => f.patternId);
            expect(archPatterns).toContain(PatternId.HIGH_ISOLATION_BOUNDARY);
            expect(archPatterns).toContain(PatternId.CONTROL_BRIDGE);

            const dir = makeTemp();
            DiagnosticTracer.getInstance().dump(dir);
            const events = JSON.parse(fs.readFileSync(path.join(dir, 'diagnostic_trace.json'), 'utf8')) as any[];
            const starts = (id: string) => events.filter(e => e.type === 'DetectorStart' && e.payload?.detectorId === id).length;
            expect(starts('BoundaryPatternDetector')).toBe(1);
            expect(starts('ArchitecturalChokepointDetector')).toBe(1);
            expect(starts('ChangeAmplifierDetector')).toBe(1);
        });

        test('generateBundle(fetchSimulationDebug): allFindings keeps Architect-path Boundary/ControlBridge exactly once and E2 section is rendered', async () => {
            const ws = makeTemp('synapse-d2-ws-');
            const surgery = path.join(ws, 'synapse_report', 'surgery');
            fs.mkdirSync(surgery, { recursive: true });
            fs.writeFileSync(path.join(surgery, 'simulation_evidence.json'), JSON.stringify(simContext), 'utf8');

            const out = await ReportBundleGenerator.generateBundle({ snapshot, metrics: {} }, ws, { command: 'fetchSimulationDebug' });
            const md = fs.readFileSync(out, 'utf8');
            expect(md).toContain('E2 — Change Amplification Candidates');

            const all = JSON.parse(fs.readFileSync(path.join(surgery, 'allFindings.json'), 'utf8')) as any[];
            const count = (pid: string) => all.filter(f => f.patternId === pid).length;
            expect(count(PatternId.HIGH_ISOLATION_BOUNDARY)).toBe(1);
            expect(count(PatternId.CHANGE_AMPLIFIER)).toBeGreaterThanOrEqual(1);
            expect(count(PatternId.CONTROL_BRIDGE)).toBeGreaterThanOrEqual(1);

            const trace = JSON.parse(fs.readFileSync(path.join(surgery, 'diagnostic_trace.json'), 'utf8')) as any[];
            const starts = (id: string) => trace.filter(e => e.type === 'DetectorStart' && e.payload?.detectorId === id).length;
            expect(starts('BoundaryPatternDetector')).toBe(1);
            expect(starts('ArchitecturalChokepointDetector')).toBe(1);
        });
    });
});
