import * as crypto from 'crypto';
import { Edge } from '../GraphModel';

export interface ProjectStateSerializeMetrics {
    preSerializeEdgesLen: number;
    validSerializedEdgeCount: number;
    nullFallbackCount: number;
    totalBytesWritten: number;
    sha256: string;
}

export class ProjectStateSerializer {
    /**
     * Strip internal bloat and default values before saving to JSON.
     * Uses explicit key checking instead of duck typing.
     */
    public static serialize(projectState: any): string {
        // Deep clone or mutate during stringify? We use replacer for streaming efficiency.
        return JSON.stringify(projectState, function (key, value) {
            // Strip Node internals
            if (key === 'nodes' && Array.isArray(value)) {
                return value.map((node: any) => {
                    if (node && node.data && (node.data.references || node.data.classes || node.data.functions)) {
                        const { references, classes, functions, ...restData } = node.data;
                        return { ...node, data: restData };
                    }
                    return node;
                });
            }

            // Strip Edge internals
            if (key === 'edges' && Array.isArray(value)) {
                return value.map((edge: any) => {
                    const newEdge = { ...edge };
                    if (newEdge.visual && newEdge.visual.color === '#888' && newEdge.visual.thickness === 1) {
                        delete newEdge.visual;
                    }
                    if (newEdge.weight === 1) delete newEdge.weight;
                    if (newEdge.status === 'confirmed') delete newEdge.status;
                    if (newEdge.is_approved === true) delete newEdge.is_approved;
                    if (newEdge.data && Object.keys(newEdge.data).length === 0) delete newEdge.data;
                    if (newEdge.intelligence && Object.keys(newEdge.intelligence).length === 0) delete newEdge.intelligence;
                    return newEdge;
                });
            }

            return value;
        }); // Minified format without indent (saves ~10% size)
    }

    /**
     * Write project state directly to file with async yields to avoid V8 max string length OOM,
     * computing a partial-write-safe streaming SHA-256 and Stage 8 edge counters.
     */
    public static async serializeToFileAsync(projectState: any, filePath: string): Promise<ProjectStateSerializeMetrics> {
        const fs = require('fs');
        const fd = fs.openSync(filePath, 'w');
        const hash = crypto.createHash('sha256');
        let totalBytesWritten = 0;
        let preSerializeEdgesLen = Array.isArray(projectState?.edges) ? projectState.edges.length : 0;
        let validSerializedEdgeCount = 0;
        let nullFallbackCount = 0;

        const writeAllAndHash = (chunk: string) => {
            const buf = Buffer.from(chunk, 'utf8');
            let offset = 0;
            while (offset < buf.length) {
                const written = fs.writeSync(fd, buf, offset, buf.length - offset);
                if (written <= 0) {
                    throw new Error(`ProjectStateSerializer: zero bytes written to ${filePath}`);
                }
                hash.update(buf.subarray(offset, offset + written));
                totalBytesWritten += written;
                offset += written;
            }
        };
        
        const logHeap = (label: string) => {
            const used = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
            console.log(`[HEAP_TRACK] ${label}: ${used} MB`);
        };

        try {
            const writeNode = (node: any) => {
                let n = node;
                if (node && node.data && (node.data.references !== undefined || node.data.classes !== undefined || node.data.functions !== undefined)) {
                    n = { ...node, data: { ...node.data } };
                    delete n.data.references;
                    delete n.data.classes;
                    delete n.data.functions;
                }
                writeAllAndHash(JSON.stringify(n));
            };
            
            const writeEdge = (edge: any) => {
                const e = { ...edge };
                if (e.visual && e.visual.color === '#888' && e.visual.thickness === 1) {
                    delete e.visual;
                }
                if (e.weight === 1) delete e.weight;
                if (e.status === 'confirmed') delete e.status;
                if (e.is_approved === true) delete e.is_approved;
                if (e.data && Object.keys(e.data).length === 0) delete e.data;
                if (e.intelligence && Object.keys(e.intelligence).length === 0) delete e.intelligence;
                
                writeAllAndHash(JSON.stringify(e));
            };

            logHeap('Before Serialization');
            writeAllAndHash('{');
            let firstKey = true;
            for (const key of Object.keys(projectState)) {
                if (!firstKey) writeAllAndHash(',');
                firstKey = false;
                
                writeAllAndHash(JSON.stringify(key) + ':');
                
                const value = projectState[key];
                if (key === 'nodes' && Array.isArray(value)) {
                    writeAllAndHash('[');
                    for (let i = 0; i < value.length; i++) {
                        if (i > 0) writeAllAndHash(',');
                        try {
                            writeNode(value[i]);
                        } catch (e) {
                            console.error(`[SERIALIZE_ERROR] Failed to serialize node ${i}:`, e);
                            writeAllAndHash('null');
                        }
                        if (i % 5000 === 0 && i > 0) {
                            await new Promise(r => setImmediate(r));
                            logHeap(`Nodes loop ${i}`);
                        }
                    }
                    writeAllAndHash(']');
                } else if (key === 'edges' && Array.isArray(value)) {
                    preSerializeEdgesLen = value.length;
                    writeAllAndHash('[');
                    for (let i = 0; i < value.length; i++) {
                        if (i > 0) writeAllAndHash(',');
                        try {
                            writeEdge(value[i]);
                            validSerializedEdgeCount++;
                        } catch (e) {
                            console.error(`[SERIALIZE_ERROR] Failed to serialize edge ${i}:`, e);
                            writeAllAndHash('null');
                            nullFallbackCount++;
                        }
                        if (i % 10000 === 0 && i > 0) {
                            await new Promise(r => setImmediate(r));
                            logHeap(`Edges loop ${i}`);
                        }
                    }
                    writeAllAndHash(']');
                } else if (Array.isArray(value)) {
                    writeAllAndHash('[');
                    for (let i = 0; i < value.length; i++) {
                        if (i > 0) writeAllAndHash(',');
                        try {
                            writeAllAndHash(JSON.stringify(value[i]));
                        } catch (e) {
                            console.error(`[SERIALIZE_ERROR] Failed to serialize item ${i} in ${key}:`, e);
                            writeAllAndHash('null');
                        }
                    }
                    writeAllAndHash(']');
                } else {
                    try {
                        writeAllAndHash(JSON.stringify(value));
                    } catch (e) {
                        console.error(`[SERIALIZE_ERROR] Failed to serialize key ${key}:`, e);
                        writeAllAndHash('null');
                    }
                }
            }
            writeAllAndHash('}');
            logHeap('After Serialization');
            return {
                preSerializeEdgesLen,
                validSerializedEdgeCount,
                nullFallbackCount,
                totalBytesWritten,
                sha256: hash.digest('hex')
            };
        } finally {
            fs.closeSync(fd);
        }
    }

    /**
     * Restore default values after loading from JSON.
     * Prevents UI components from breaking due to missing fields.
     */
    public static restore(data: any): any {
        if (!data) return data;

        const edges = data.edges || (data.snapshot && data.snapshot.edges) || (data.graph && data.graph.edges);
        if (edges && Array.isArray(edges)) {
            for (const edge of edges) {
                if (!edge.visual) edge.visual = { color: '#888', thickness: 1 };
                if (edge.weight === undefined) edge.weight = 1;
                if (!edge.status) edge.status = 'confirmed';
                if (edge.is_approved === undefined) edge.is_approved = true;
                if (!edge.data) edge.data = {};
                if (!edge.intelligence) edge.intelligence = {};
            }
        }
        return data;
    }
}
