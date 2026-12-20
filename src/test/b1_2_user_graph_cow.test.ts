import { UserGraphStorage, UserGraphData } from '../core/layout/UserGraphStorage';

function makeFixtureState() {
    return {
        version: 1,
        project_name: 'cow-test',
        nodes: [
            { id: 'n1', label: 'Node 1', status: 'confirmed', data: { file: 'a.ts', nested: { k: 1 } } },
            { id: 'n2', label: 'Node 2', status: 'confirmed', data: { file: 'b.ts', nested: { k: 2 } } },
            { id: 'n3', label: 'Node 3', status: 'confirmed', data: { file: 'c.ts', nested: { k: 3 } } },
            { id: 'n2_dup', label: 'Node 2 Dup', status: 'confirmed', data: { file: 'b2.ts' } },
            null as any,
            { label: 'Missing ID' } as any
        ],
        edges: [
            { id: 'e12', from: 'n1', to: 'n2', type: 'INCLUDE', status: 'confirmed', data: { resolutionKind: 'direct' } },
            { id: 'e23', from: 'n2', to: 'n3', type: 'INCLUDE', status: 'confirmed', data: { resolutionKind: 'direct' } },
            { id: 'e14', from: 'n1', to: 'n2_dup', type: 'CALL', status: 'confirmed', data: { resolutionKind: 'symbol_index' } },
            undefined as any,
            { from: 'n1', to: 'n2' } as any
        ],
        clusters: [
            { id: 'c1', label: 'Cluster 1', nodeIds: ['n1', 'n2', 'n3'], count: 3, data: { layer: 'ai' } },
            { id: 'c2', label: 'Cluster 2', nodeIds: ['n2_dup'], count: 99, data: { layer: 'ai' } }
        ]
    };
}

describe('Unit B1-2: UserGraphStorage.applyOverlayForRendering (Copy-on-Write)', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('preserves legacy createRenderingCopy() [P1-3] zero nested reference sharing', () => {
        const master = makeFixtureState();
        const overlay = UserGraphStorage.createEmptyUserGraph();
        const legacy = UserGraphStorage.createRenderingCopy(master, overlay);

        expect(legacy).not.toBe(master);
        expect(legacy.nodes).not.toBe(master.nodes);
        expect(legacy.edges).not.toBe(master.edges);
        expect(legacy.clusters).not.toBe(master.clusters);
        expect(legacy.nodes[0]).not.toBe(master.nodes[0]);
        expect(legacy.edges[0]).not.toBe(master.edges[0]);
        expect(legacy.clusters[0]).not.toBe(master.clusters[0]);

        legacy.nodes[0].label = 'MUTATED';
        expect(master.nodes[0]!.label).toBe('Node 1');
    });

    test('empty overlay skips deepClone, clones top-level & arrays, shares untouched refs, and matches legacy output', () => {
        const master = makeFixtureState();
        const beforeJson = JSON.stringify(master);
        const overlay = UserGraphStorage.createEmptyUserGraph();

        const deepCloneSpy = jest.spyOn(UserGraphStorage, 'deepClone');
        const cow = UserGraphStorage.applyOverlayForRendering(master, overlay);
        expect(deepCloneSpy).not.toHaveBeenCalled();

        deepCloneSpy.mockRestore();
        const legacy = UserGraphStorage.createRenderingCopy(master, overlay);

        // Top-level & array containers are newly allocated
        expect(cow).not.toBe(master);
        expect(cow.nodes).not.toBe(master.nodes);
        expect(cow.edges).not.toBe(master.edges);
        expect(cow.clusters).not.toBe(master.clusters);

        // Untouched nodes/edges/matching clusters share read-only references
        expect(cow.nodes[0]).toBe(master.nodes[0]);
        expect(cow.nodes[0].data).toBe(master.nodes[0]!.data);
        expect(cow.edges[0]).toBe(master.edges[0]);
        expect(cow.clusters[0]).toBe(master.clusters[0]);

        // Mismatched c2 count was synced in a cloned cluster without mutating master.clusters[1]
        expect(cow.clusters[1]).not.toBe(master.clusters[1]);
        expect(cow.clusters[1].count).toBe(1);
        expect(master.clusters[1].count).toBe(99);

        // Master immutable and serialized JSON identical to createRenderingCopy
        expect(JSON.stringify(master)).toBe(beforeJson);
        expect(JSON.stringify(cow)).toBe(JSON.stringify(legacy));
    });

    test('non-empty overlay CoW: clones only mutated items, protects shared clusters & masterState, equals createRenderingCopy()', () => {
        const master = makeFixtureState();
        const beforeJson = JSON.stringify(master);

        const overlay: UserGraphData = {
            version: 1,
            revision: 7,
            updatedAt: '2026-12-06T00:00:00.000Z',
            modifiedNodes: {
                n1: { label: 'N1 Custom', description: 'desc1', status: 'approved', id: 'FORBIDDEN_ID' } as any,
                n_nonexistent: { label: 'Ghost' }
            },
            modifiedEdges: {
                e14: { label: 'Call Custom', description: 'edge-desc', status: 'confirmed', from: 'FORBIDDEN_FROM' } as any
            },
            hiddenNodeIds: ['n3'],
            hiddenEdgeIds: ['e12']
        };

        const legacy = UserGraphStorage.createRenderingCopy(master, overlay);
        const deepCloneSpy = jest.spyOn(UserGraphStorage, 'deepClone');
        const cow = UserGraphStorage.applyOverlayForRendering(master, overlay);
        expect(deepCloneSpy).not.toHaveBeenCalled();

        // Master immutability preserved 100%
        expect(JSON.stringify(master)).toBe(beforeJson);

        // Exact equivalence with legacy createRenderingCopy
        expect(JSON.stringify(cow)).toBe(JSON.stringify(legacy));

        // Ordering, filtering, cascading edge hide verified
        expect(cow.nodes.map((n: any) => n.id)).toEqual(['n1', 'n2', 'n2_dup']);
        expect(cow.edges.map((e: any) => e.id)).toEqual(['e14']);

        // Patched node n1 is cloned; untouched nodes n2 and n2_dup share references
        expect(cow.nodes[0]).not.toBe(master.nodes[0]);
        expect(cow.nodes[0].id).toBe('n1');
        expect(cow.nodes[0].label).toBe('N1 Custom');
        expect(cow.nodes[0].description).toBe('desc1');
        expect(cow.nodes[0].status).toBe('approved');
        expect(cow.nodes[1]).toBe(master.nodes[1]);
        expect(cow.nodes[2]).toBe(master.nodes[3]);

        // Patched edge e14 is cloned without mutating master edge
        expect(cow.edges[0]).not.toBe(master.edges[2]);
        expect(cow.edges[0].from).toBe('n1');
        expect(cow.edges[0].label).toBe('Call Custom');
        expect((master.edges[2] as any).label).toBeUndefined();

        // Pruned cluster c1 is cloned and master.clusters[0] (which may be shared with StateManager.bufferClusters) is untouched
        expect(cow.clusters[0]).not.toBe(master.clusters[0]);
        expect(cow.clusters[0].nodeIds).toEqual(['n1', 'n2']);
        expect(cow.clusters[0].count).toBe(2);
        expect(master.clusters[0].nodeIds).toEqual(['n1', 'n2', 'n3']);
        expect(master.clusters[0].count).toBe(3);
    });

    test('enforces prototype pollution security guard identically to createRenderingCopy()', () => {
        const master = makeFixtureState();
        const maliciousPatch = JSON.parse('{"n1":{"__proto__":{"polluted":true}}}');
        const overlay: UserGraphData = {
            version: 1,
            revision: 1,
            updatedAt: '2026-12-06T00:00:00.000Z',
            modifiedNodes: maliciousPatch,
            modifiedEdges: {},
            hiddenNodeIds: [],
            hiddenEdgeIds: []
        };

        expect(() => UserGraphStorage.applyOverlayForRendering(master, overlay)).toThrow(/Forbidden key/);
    });
});
