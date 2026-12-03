export class BetweennessProvider {
    public calculate(nodeIds: string[], edges: {from: string, to: string}[]): Map<string, number> {
        const centrality = new Map<string, number>();
        const idToIdx = new Map<string, number>();
        nodeIds.forEach((id, i) => {
            idToIdx.set(id, i);
            centrality.set(id, 0);
        });
        const N = nodeIds.length;
        
        const outAdj: number[][] = Array.from({length: N}, () => []);
        
        for (const e of edges) {
            const f = e.from;
            const t = e.to;
            const fi = idToIdx.get(f);
            const ti = idToIdx.get(t);
            if (fi !== undefined && ti !== undefined) {
                outAdj[fi].push(ti);
            }
        }
        
        const bc = new Float64Array(N);

        // Pre-allocated once; only nodes visited by a source are reset after that source.
        const pred: number[][] = Array.from({length: N}, () => []);
        const sigma = new Float64Array(N);
        const dist = new Int32Array(N).fill(-1);
        const delta = new Float64Array(N);
        // BFS visit order; popped from the end to reproduce the former stack order.
        const queue = new Int32Array(N);
        
        for (let s = 0; s < N; s++) {
            // A source without outgoing edges reaches only itself, so it adds nothing to bc.
            if (outAdj[s].length === 0) continue;

            sigma[s] = 1;
            dist[s] = 0;
            
            let qHead = 0;
            let qTail = 0;
            queue[qTail++] = s;
            
            while (qHead < qTail) {
                const v = queue[qHead++];
                
                for (const w of outAdj[v]) {
                    if (dist[w] < 0) {
                        queue[qTail++] = w;
                        dist[w] = dist[v] + 1;
                    }
                    if (dist[w] === dist[v] + 1) {
                        sigma[w] += sigma[v];
                        pred[w].push(v);
                    }
                }
            }
            
            for (let i = qTail - 1; i >= 0; i--) {
                const w = queue[i];
                for (const v of pred[w]) {
                    delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
                }
                if (w !== s) {
                    bc[w] += delta[w];
                }
            }

            for (let i = 0; i < qTail; i++) {
                const u = queue[i];
                dist[u] = -1;
                sigma[u] = 0;
                delta[u] = 0;
                pred[u].length = 0;
            }
        }
        
        for (let i = 0; i < N; i++) {
            centrality.set(nodeIds[i], bc[i]);
        }
        
        return centrality;
    }
}
