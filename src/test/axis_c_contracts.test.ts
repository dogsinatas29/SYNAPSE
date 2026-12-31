import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import * as vscode from 'vscode';

jest.mock('fs', () => {
    const actual = jest.requireActual('fs');
    return { ...actual };
});
import {
    CurrentRunMeta,
    SavedExecutionMeta,
    appendFailureReason,
    buildAnalysisInputIdentity,
    buildIntegrityNoticeMarkdown,
    compareNullableUtf16,
    computeAnalysisGraphSha256,
    computeProjectStateSha256,
    evaluateEvidenceTrust,
    evaluateEvidenceTrustFromString,
    evaluateSnapshotWarnings,
    finalizePostFilterInputStatus,
    formatCurrentRunInputStatusLabel,
    isCurrentRunMetaUnusable,
    isValidProjectSnapshotIdentity,
    sortUniqueStringsUtf16,
    validateAndNormalizeRawInput
} from '../core/reporting/SimulationIntegrityContract';
import { ArchitectureAnalysisEngine } from '../core/analysis/ArchitectureAnalysisEngine';
import { ArchitectureAnalyzer, AnalysisContext } from '../core/analysis/types';
import { VirtualDebugger } from '../core/VirtualDebugger';
import { ReportBundleGenerator } from '../core/reporting/ReportBundleGenerator';
import { FindingReportAdapter } from '../core/reporting/FindingReportAdapter';
import { QUESTION_DICTIONARY } from '../core/reporting/ReportContract';
import { ChangeAmplifierDetector } from '../core/analysis/patterns/detectors/ChangeAmplifierDetector';
import { PatternId } from '../core/analysis/patterns/PatternId';
import { ValidationReportBuilder } from '../core/validation/ValidationReportBuilder';
import { EdgeProvenance, ProjectState } from '../types/schema';

function makeValidProjectState(): ProjectState {
    return {
        nodes: [
            { id: 'src/core/alpha.ts', filePath: 'src/core/alpha.ts', type: 'file', cluster_id: 'folder_src_core', data: {} },
            { id: 'src/core/beta.ts', filePath: 'src/core/beta.ts', type: 'file', cluster_id: 'folder_src_core', data: {} },
            { id: 'src/ui/view.ts', filePath: 'src/ui/view.ts', type: 'file', cluster_id: 'folder_src_ui', data: {} }
        ],
        edges: [
            { id: 'e1', from: 'src/core/alpha.ts', to: 'src/core/beta.ts', type: 'import', provenance: EdgeProvenance.UNKNOWN_RUNTIME },
            { id: 'e2', from: 'src/ui/view.ts', to: 'src/core/alpha.ts', type: 'import', provenance: EdgeProvenance.UNKNOWN_RUNTIME }
        ],
        clusters: [
            { id: 'folder_src_core', type: 'folder' },
            { id: 'folder_src_ui', type: 'folder' }
        ]
    };
}

function makeContractValidSimulationJson(rootDir: string, overrides?: Partial<any>) {
    const stateFile = path.join(rootDir, 'synapse_data', 'project_state.json');
    const rawBytes = fs.readFileSync(stateFile);
    const projectStateSha256 = computeProjectStateSha256(rawBytes);
    const parsedState = JSON.parse(rawBytes.toString('utf-8'));
    const analysisInputIdentity = buildAnalysisInputIdentity(parsedState, ['BUILD_OR_PACKAGING_ASSET']);

    const runId = overrides?.runId || '11111111-1111-4111-8111-111111111111';
    const analyzerCount = overrides?.analyzerCount ?? 8;
    const completedAnalyzerCount = overrides?.completedAnalyzerCount ?? 8;
    const failedAnalyzers = overrides?.failedAnalyzers ?? [];
    const analysisStatus = overrides?.analysisStatus ?? 'COMPLETED';

    const executionMeta: SavedExecutionMeta = {
        schemaVersion: 1,
        runId,
        inputStatus: 'VALID',
        analysisStatus,
        analyzerCount,
        completedAnalyzerCount,
        failedAnalyzers,
        rawInputNodeCount: parsedState.nodes.length,
        rawInputEdgeCount: parsedState.edges.length,
        rawInputClusterCount: parsedState.clusters.length,
        effectiveNodeCount: parsedState.nodes.length,
        effectiveEdgeCount: parsedState.edges.length,
        effectiveClusterCount: parsedState.clusters.length,
        postVisibilityNodeCount: parsedState.nodes.length,
        timestamp: 1700000000000,
        ...(overrides?.executionMeta || {})
    };

    const payload: any = {
        timestamp: 1700000000000,
        runId,
        executionMeta,
        projectSnapshotIdentity: {
            projectStateSha256,
            rawNodeCount: parsedState.nodes.length,
            rawEdgeCount: parsedState.edges.length,
            rawClusterCount: parsedState.clusters.length,
            ...(overrides?.projectSnapshotIdentity || {})
        },
        analysisInputIdentity,
        scopeMode: overrides?.scopeMode || 'FULL_PROJECT',
        evidenceBundle: overrides?.evidenceBundle || {
            version: 1,
            timestamp: 1700000000000,
            findings: [
                {
                    type: 'semantic',
                    evidenceType: 'BOUNDARY_NODE',
                    targetId: 'folder_src_core',
                    metadata: {
                        size: 4,
                        internalEdges: 12,
                        externalEdges: 6,
                        inboundEdges: 3,
                        members: ['src/core/alpha.ts', 'src/core/beta.ts'],
                        strength: 'Strong',
                        cohesion: 0.67
                    },
                    message: 'boundary'
                }
            ]
        },
        visibleClusterIds: overrides?.visibleClusterIds
    };

    return payload;
}

describe('Axis C — Simulation Integrity, Trust, Dual Snapshot, & E2 Contracts (U6)', () => {
    let tempDirs: string[] = [];

    function createTempWorkspace(projectState?: ProjectState): string {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-axis-c-'));
        tempDirs.push(dir);
        fs.mkdirSync(path.join(dir, 'synapse_data'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'synapse_report', 'surgery'), { recursive: true });
        if (projectState) {
            fs.writeFileSync(
                path.join(dir, 'synapse_data', 'project_state.json'),
                JSON.stringify(projectState),
                'utf-8'
            );
        }
        return dir;
    }

    beforeEach(() => {
        (vscode.languages as any).getDiagnostics = jest.fn(() => []);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        for (const dir of tempDirs) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
        tempDirs = [];
    });

    describe('1. C-1 / P1-8-A / P1-8-B: Input Validation, Plain-Object Guards & Stage Lifecycle', () => {
        class CustomHolder {
            id = 'custom.ts';
        }

        it('rejects non-plain objects (Date, Buffer, Map, Set, class instances, Array, null) as INVALID', () => {
            expect(validateAndNormalizeRawInput(null).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput([]).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput(new Date()).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput(Buffer.from('x')).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput(new Map()).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput(new Set()).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput(new CustomHolder()).inputStatus).toBe('INVALID');

            for (const badCollection of [new Date(), Buffer.from('x'), new Map(), new Set(), new CustomHolder(), 42]) {
                expect(validateAndNormalizeRawInput({ nodes: badCollection }).inputStatus).toBe('INVALID');
                expect(validateAndNormalizeRawInput({ nodes: [], edges: badCollection }).inputStatus).toBe('INVALID');
                expect(validateAndNormalizeRawInput({ nodes: [], clusters: badCollection }).inputStatus).toBe('INVALID');
            }

            expect(validateAndNormalizeRawInput({ nodes: [new CustomHolder()] }).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput({ nodes: [{ id: 'a.ts' }], edges: [new Date()] }).inputStatus).toBe('INVALID');
            expect(validateAndNormalizeRawInput({ nodes: [{ id: 'a.ts' }], clusters: [new Map()] }).inputStatus).toBe('INVALID');
        });

        it('accepts Array and plain-object / Object.create(null) legacy map collections', () => {
            const nullProtoNodes = Object.create(null);
            nullProtoNodes['n1'] = { id: 'a.ts' };
            const res = validateAndNormalizeRawInput({
                nodes: nullProtoNodes,
                edges: { e1: { from: 'a.ts', to: 'b.ts' } },
                clusters: Object.assign(Object.create(null), { c1: { id: 'folder_src' } })
            });
            expect(res.valid).toBe(true);
            expect(res.inputStatus).toBeUndefined();
            expect(res.nodes).toHaveLength(1);
            expect(res.edges).toHaveLength(1);
            expect(res.clusters).toHaveLength(1);

            const emptyRes = validateAndNormalizeRawInput({ nodes: [] });
            expect(emptyRes.valid).toBe(true);
            expect(emptyRes.inputStatus).toBe('EMPTY_RAW_INPUT');
            expect(finalizePostFilterInputStatus(5, 0)).toBe('EMPTY_AFTER_FILTER');
            expect(finalizePostFilterInputStatus(5, 2)).toBe('VALID');
        });

        it('preserves existing simulation_evidence.json and blocks reuse on EMPTY_RAW_INPUT & EMPTY_AFTER_FILTER', async () => {
            const ws = createTempWorkspace(makeValidProjectState());
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
            const sentinel = JSON.stringify(makeContractValidSimulationJson(ws));
            fs.writeFileSync(simPath, sentinel, 'utf-8');
            const sentinelSha = computeProjectStateSha256(fs.readFileSync(simPath));

            const vd = new VirtualDebugger();
            const resRawEmpty = await vd.performVirtualDebug({ nodes: [], edges: [], clusters: [] }, ws);
            expect(resRawEmpty.analyzedNodeCount).toBe(0);
            expect(computeProjectStateSha256(fs.readFileSync(simPath))).toBe(sentinelSha);

            const debugMd1 = fs.readFileSync(path.join(ws, 'synapse_report', 'surgery', 'SIMULATION_DEBUG.md'), 'utf-8');
            expect(debugMd1).toContain('[INTEGRITY_NOTICE]');
            expect(debugMd1).toContain('EMPTY_RAW_INPUT');
            expect(debugMd1).toContain('NOT_STARTED');
            expect(debugMd1).toContain('NOT_ATTEMPTED');
            expect(debugMd1).not.toContain('folder_src_core');

            const resAfterFilterEmpty = await vd.performVirtualDebug(makeValidProjectState(), ws, []);
            expect(resAfterFilterEmpty.analyzedNodeCount).toBe(0);
            expect(computeProjectStateSha256(fs.readFileSync(simPath))).toBe(sentinelSha);

            const debugMd2 = fs.readFileSync(path.join(ws, 'synapse_report', 'surgery', 'SIMULATION_DEBUG.md'), 'utf-8');
            expect(debugMd2).toContain('EMPTY_AFTER_FILTER');
            expect(debugMd2).toContain('NOT_STARTED');
            expect(debugMd2).not.toContain('folder_src_core');
        });

        it('P1-8-A: Stage 2 filter exception leaves inputStatus undefined, rawInputValidated=true, FAILED, and never saves or reuses evidence', async () => {
            const ws = createTempWorkspace(makeValidProjectState());
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
            const sentinel = JSON.stringify(makeContractValidSimulationJson(ws));
            fs.writeFileSync(simPath, sentinel, 'utf-8');
            const sentinelSha = computeProjectStateSha256(fs.readFileSync(simPath));

            const throwingState: any = makeValidProjectState();
            throwingState.nodes = [
                {
                    id: 'src/core/alpha.ts',
                    get cluster_id() {
                        throw new Error('BOOM_FILTER_GETTER');
                    }
                }
            ];

            const vd = new VirtualDebugger();
            const res = await vd.performVirtualDebug(throwingState, ws, ['folder_src_core']);
            expect(res.analyzedNodeCount).toBe(0);
            expect(computeProjectStateSha256(fs.readFileSync(simPath))).toBe(sentinelSha);

            const debugMd = fs.readFileSync(path.join(ws, 'synapse_report', 'surgery', 'SIMULATION_DEBUG.md'), 'utf-8');
            expect(debugMd).toContain('not finalized (aborted in filter stage after raw input validation)');
            expect(debugMd).toContain('**Raw Input Validated**: `true`');
            expect(debugMd).toContain('**Analysis Status**: `FAILED`');
            expect(debugMd).toContain('INPUT_FILTER_STAGE_FAILED');
            expect(debugMd).toContain('**Persistence Status**: `NOT_ATTEMPTED`');
            expect(debugMd).not.toContain('EMPTY_AFTER_FILTER');
        });
    });

    describe('2. C-1 / U2: ArchitectureAnalysisEngine Settlement & Legacy Compatibility', () => {
        it('returns FAILED/NO_ANALYZERS_SELECTED when 0 analyzers are registered', () => {
            const engine = new ArchitectureAnalysisEngine();
            const { evidenceBundle, executionSummary } = engine.runWithSummary(makeValidProjectState());
            expect(evidenceBundle).toEqual({ version: 1, timestamp: expect.any(Number), findings: [] });
            expect(executionSummary).toEqual({
                analysisStatus: 'FAILED',
                analyzerCount: 0,
                completedAnalyzerCount: 0,
                failedAnalyzers: [],
                abortedByFatalError: false,
                failureReason: 'NO_ANALYZERS_SELECTED'
            });
        });

        it('computes PARTIAL when settled analyzers include both successes and failures, sorted by UTF-16 code unit', () => {
            const engine = new ArchitectureAnalysisEngine();
            const passAnalyzer: ArchitectureAnalyzer = {
                id: 'pass-one',
                analyze: () => ({ findings: [{ type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 't1', metadata: {}, message: 'ok' }] })
            };
            const failUpper: ArchitectureAnalyzer = {
                id: 'B_fail',
                analyze: () => { throw new Error('boom B'); }
            };
            const failLower: ArchitectureAnalyzer = {
                id: 'a_fail',
                analyze: () => ({ findings: null as any }) // malformed
            };
            engine.registerAnalyzer(failLower);
            engine.registerAnalyzer(passAnalyzer);
            engine.registerAnalyzer(failUpper);

            const { evidenceBundle, executionSummary } = engine.runWithSummary(makeValidProjectState());
            expect(executionSummary.analysisStatus).toBe('PARTIAL');
            expect(executionSummary.analyzerCount).toBe(3);
            expect(executionSummary.completedAnalyzerCount).toBe(1);
            expect(executionSummary.failedAnalyzers).toEqual(['B_fail', 'a_fail']); // UTF-16: 'B'(66) < 'a'(97)
            expect(executionSummary.completedAnalyzerCount + executionSummary.failedAnalyzers.length).toBe(executionSummary.analyzerCount);
            expect(evidenceBundle.findings).toHaveLength(1);

            // Legacy run() compatibility preserved
            const legacy = engine.run(makeValidProjectState());
            expect(Object.keys(legacy).sort()).toEqual(['findings', 'timestamp', 'version']);
            expect(legacy.version).toBe(1);
        });

        it('computes FAILED / ALL_ANALYZERS_FAILED when every analyzer fails', () => {
            const engine = new ArchitectureAnalysisEngine();
            engine.registerAnalyzer({ id: 'z', analyze: () => { throw new Error('err'); } });
            const { executionSummary } = engine.runWithSummary(makeValidProjectState());
            expect(executionSummary.analysisStatus).toBe('FAILED');
            expect(executionSummary.failureReason).toBe('ALL_ANALYZERS_FAILED');
            expect(executionSummary.completedAnalyzerCount).toBe(0);
            expect(executionSummary.failedAnalyzers).toEqual(['z']);
        });
    });

    describe('3. P1-1 / P1-1-R1 / P1-1-R2: Byte Re-Verification, Atomic Save Boundaries & Reason Separation', () => {
        it('records only WORKSPACE_ROOT_UNAVAILABLE when workspaceRoot is missing (no duplicate snapshot unavailable)', async () => {
            const { Logger } = require('../utils/Logger');
            const warnSpy = jest.spyOn(Logger, 'warn');
            const vd = new VirtualDebugger();
            const res = await vd.performVirtualDebug(makeValidProjectState(), '');
            expect(res.analyzedNodeCount).toBe(3);

            const skipLogs = warnSpy.mock.calls
                .map((args) => String(args[0] ?? ''))
                .filter((msg) => msg.includes('Skipping simulation_evidence.json overwrite'));
            expect(skipLogs.length).toBe(1);
            expect(skipLogs[0]).toContain('reason=WORKSPACE_ROOT_UNAVAILABLE');
            expect(skipLogs[0]).not.toContain('PROJECT_STATE_SNAPSHOT_UNAVAILABLE');

            // Verify reason deduplication & non-overwrite helper directly as well
            expect(appendFailureReason('EXISTING_ERR', ['NEW_ERR', 'EXISTING_ERR'])).toBe('EXISTING_ERR; NEW_ERR');
        });

        it('blocks persistence without fake hash when project_state.json is missing on disk', async () => {
            const ws = createTempWorkspace(undefined); // no project_state.json
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
            const sentinel = JSON.stringify({ legacy: true });
            fs.writeFileSync(simPath, sentinel, 'utf-8');

            const vd = new VirtualDebugger();
            await vd.performVirtualDebug(makeValidProjectState(), ws);

            expect(fs.readFileSync(simPath, 'utf-8')).toBe(sentinel);
            const debugMd = fs.readFileSync(path.join(ws, 'synapse_report', 'surgery', 'SIMULATION_DEBUG.md'), 'utf-8');
            expect(debugMd).toContain('PROJECT_STATE_SNAPSHOT_UNAVAILABLE');
            expect(debugMd).toContain('**Persistence Status**: `NOT_ATTEMPTED`');
            expect(debugMd).toContain('[WARN] PROJECT_SNAPSHOT_UNAVAILABLE');
        });

        it('P1-1 Pre-Commit entry guard rejects drift/invalid identity before creating temp file', () => {
            const ws = createTempWorkspace(makeValidProjectState());
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
            const statePath = path.join(ws, 'synapse_data', 'project_state.json');
            const validPayload = makeContractValidSimulationJson(ws);

            fs.writeFileSync(simPath, '{"sentinel":true}', 'utf-8');
            // Mutate project_state.json on disk after payload identity was computed -> drift!
            fs.writeFileSync(statePath, JSON.stringify({ ...makeValidProjectState(), mutated: true }), 'utf-8');

            expect(() =>
                (VirtualDebugger as any).writeSimulationEvidenceAtomicallySync(simPath, validPayload, statePath)
            ).toThrow('PROJECT_STATE_SNAPSHOT_DRIFT');
            expect(fs.readFileSync(simPath, 'utf-8')).toBe('{"sentinel":true}');
            expect(fs.readdirSync(path.dirname(simPath)).filter((f) => f.includes('.tmp.'))).toHaveLength(0);

            const badIdentityPayload = {
                ...validPayload,
                projectSnapshotIdentity: { ...validPayload.projectSnapshotIdentity, projectStateSha256: 'not-hex' }
            };
            expect(() =>
                (VirtualDebugger as any).writeSimulationEvidenceAtomicallySync(simPath, badIdentityPayload, statePath)
            ).toThrow('PROJECT_STATE_IDENTITY_INVALID');
            expect(fs.readFileSync(simPath, 'utf-8')).toBe('{"sentinel":true}');
        });

        it('R1: separates Pre-Commit renameSync failure (FAILED + preserve old bytes) from Post-Commit dir fsync failure (SAVED + durabilityUnconfirmed)', async () => {
            const ws = createTempWorkspace(makeValidProjectState());
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
            const statePath = path.join(ws, 'synapse_data', 'project_state.json');
            const payload = makeContractValidSimulationJson(ws);

            fs.writeFileSync(simPath, '{"original":"bytes"}', 'utf-8');

            const nodeFs = require('fs');
            // Case A: Pre-Commit renameSync fails
            const renameSpy = jest.spyOn(nodeFs, 'renameSync').mockImplementation(() => {
                throw new Error('SIMULATED_RENAME_ERROR');
            });
            expect(() =>
                (VirtualDebugger as any).writeSimulationEvidenceAtomicallySync(simPath, payload, statePath)
            ).toThrow('SIMULATED_RENAME_ERROR');
            expect(fs.readFileSync(simPath, 'utf-8')).toBe('{"original":"bytes"}');
            expect(fs.readdirSync(path.dirname(simPath)).filter((f) => f.includes('.tmp.'))).toHaveLength(0);
            renameSpy.mockRestore();

            // Case B: Post-Commit dir fsync fails -> must return committed: true, directoryFsyncConfirmed: false without throwing
            const origFsync = fs.fsyncSync.bind(fs);
            let fsyncCalls = 0;
            jest.spyOn(nodeFs, 'fsyncSync').mockImplementation((...args: any[]) => {
                const fd = args[0] as number;
                fsyncCalls++;
                if (fsyncCalls === 1) {
                    return origFsync(fd); // temp file fsync succeeds
                }
                throw new Error('EINVAL_DIR_FSYNC'); // parent dir fsync fails
            });

            const res = (VirtualDebugger as any).writeSimulationEvidenceAtomicallySync(simPath, payload, statePath);
            expect(res.committed).toBe(true);
            expect(res.directoryFsyncConfirmed).toBe(false);
            expect(res.durabilityWarning).toContain('EINVAL_DIR_FSYNC');
            expect(JSON.parse(fs.readFileSync(simPath, 'utf-8')).runId).toBe(payload.runId);
        });
    });

    describe('4. C-2 / P2-2: Evidence Trust Evaluation & ReportBundleGenerator Policies', () => {
        it('rejects FAILED or mismatched-count disk evidence as MISSING_OR_CORRUPT and aborts ReportBundleGenerator', async () => {
            const ws = createTempWorkspace(makeValidProjectState());
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');

            const failedSaved = makeContractValidSimulationJson(ws, {
                analysisStatus: 'FAILED',
                completedAnalyzerCount: 0,
                failedAnalyzers: ['a1']
            });
            expect(evaluateEvidenceTrust(failedSaved).trustStatus).toBe('MISSING_OR_CORRUPT');

            const mismatchedPartial = makeContractValidSimulationJson(ws, {
                analysisStatus: 'PARTIAL',
                analyzerCount: 8,
                completedAnalyzerCount: 5,
                failedAnalyzers: ['a1'] // 5 + 1 != 8
            });
            expect(evaluateEvidenceTrust(mismatchedPartial).trustStatus).toBe('MISSING_OR_CORRUPT');

            fs.writeFileSync(simPath, JSON.stringify(mismatchedPartial), 'utf-8');
            const rawBytes = fs.readFileSync(path.join(ws, 'synapse_data', 'project_state.json'));
            await expect(
                ReportBundleGenerator.generateBundle(
                    {
                        snapshot: makeValidProjectState(),
                        projectSnapshot: makeValidProjectState(),
                        projectSnapshotIdentity: {
                            projectStateSha256: computeProjectStateSha256(rawBytes),
                            rawNodeCount: 3,
                            rawEdgeCount: 2,
                            rawClusterCount: 2
                        },
                        metrics: {}
                    },
                    ws,
                    { command: 'fetchArchitectureReport' }
                )
            ).rejects.toThrow('Simulation Evidence Corrupt or Contract Invalid');

            // Missing file preserves original error
            fs.unlinkSync(simPath);
            await expect(
                ReportBundleGenerator.generateBundle({ snapshot: makeValidProjectState(), metrics: {} }, ws, {
                    command: 'fetchArchitectureReport'
                })
            ).rejects.toThrow('Simulation Evidence Not Found. Please run Virtual Debug first.');
        });

        it('handles CONTRACT_VALIDATED (COMPLETED vs PARTIAL) and LEGACY_UNVERIFIED (non-empty vs empty)', async () => {
            const ws = createTempWorkspace(makeValidProjectState());
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
            const stateBytes = fs.readFileSync(path.join(ws, 'synapse_data', 'project_state.json'));
            const psi = {
                projectStateSha256: computeProjectStateSha256(stateBytes),
                rawNodeCount: 3,
                rawEdgeCount: 2,
                rawClusterCount: 2
            };

            // 1. CONTRACT_VALIDATED COMPLETED (no banner)
            fs.writeFileSync(simPath, JSON.stringify(makeContractValidSimulationJson(ws)), 'utf-8');
            const outClean = await ReportBundleGenerator.generateBundle(
                { snapshot: makeValidProjectState(), projectSnapshot: makeValidProjectState(), projectSnapshotIdentity: psi, metrics: {} },
                ws,
                { command: 'fetchArchitectureReport' }
            );
            const cleanMd = fs.readFileSync(outClean, 'utf-8');
            expect(cleanMd).not.toContain('[INTEGRITY_NOTICE]');
            expect(cleanMd).not.toContain('[INCOMPLETE_ANALYSIS');
            expect(cleanMd).not.toContain('[WARN]');

            // 2. CONTRACT_VALIDATED PARTIAL
            fs.writeFileSync(
                simPath,
                JSON.stringify(
                    makeContractValidSimulationJson(ws, {
                        analysisStatus: 'PARTIAL',
                        analyzerCount: 8,
                        completedAnalyzerCount: 7,
                        failedAnalyzers: ['CycleAnalyzer']
                    })
                ),
                'utf-8'
            );
            const outPartial = await ReportBundleGenerator.generateBundle(
                { snapshot: makeValidProjectState(), projectSnapshot: makeValidProjectState(), projectSnapshotIdentity: psi, metrics: {} },
                ws,
                { command: 'fetchArchitectureReport' }
            );
            expect(fs.readFileSync(outPartial, 'utf-8')).toContain('[INCOMPLETE_ANALYSIS: PARTIAL]');

            // 3. LEGACY_UNVERIFIED empty vs non-empty
            const legacyEmpty = { timestamp: 1700000000000, evidenceBundle: { version: 1, timestamp: 1700000000000, findings: [] } };
            expect(evaluateEvidenceTrustFromString(JSON.stringify(legacyEmpty)).evaluation.trustStatus).toBe('LEGACY_UNVERIFIED');
            fs.writeFileSync(simPath, JSON.stringify(legacyEmpty), 'utf-8');
            const outLegacyEmpty = await ReportBundleGenerator.generateBundle(
                { snapshot: makeValidProjectState(), projectSnapshot: makeValidProjectState(), projectSnapshotIdentity: psi, metrics: {} },
                ws,
                { command: 'fetchArchitectureReport' }
            );
            expect(fs.readFileSync(outLegacyEmpty, 'utf-8')).toContain('[UNVERIFIED_LEGACY_EMPTY]');
        });
    });

    describe('5. C-3: Deterministic Normalized Graph SHA-256 & 3 Warning Contracts', () => {
        it('produces permutation-invariant SHA-256 while respecting normalization equivalences and duplicate preservation', () => {
            const g1 = {
                nodes: [
                    { id: 'b.ts', position: { x: 1, y: 2 }, label: 'B', degree: 10 },
                    { id: 'a.ts', filePath: 'a.ts', cluster_id: undefined, status: 'OK' }
                ],
                edges: [
                    { id: 'e2', from: 'b.ts', to: 'a.ts', weight: -0 },
                    { id: 'e1', from: 'a.ts', to: 'b.ts', weight: Number.NaN, is_approved: false }
                ],
                clusters: [{ id: 'c2' }, { id: 'c1', parent_id: undefined }]
            };
            const g2 = {
                nodes: [
                    { id: 'a.ts', filePath: 'a.ts', cluster_id: null, status: 'OK', visual: { color: 'red' } },
                    { id: 'b.ts', position: { x: 99, y: 99 }, label: 'Changed', degree: 999 }
                ],
                edges: [
                    { id: 'e1', from: 'a.ts', to: 'b.ts', weight: Infinity, is_approved: false },
                    { id: 'e2', from: 'b.ts', to: 'a.ts', weight: 0 }
                ],
                clusters: [{ id: 'c1', parent_id: null }, { id: 'c2' }]
            };
            const h1 = computeAnalysisGraphSha256(g1);
            const h2 = computeAnalysisGraphSha256(g2);
            expect(h1).toMatch(/^[0-9a-f]{64}$/);
            expect(h1).toBe(h2);

            // Duplicate entry count change alters SHA-256
            const gDup = {
                ...g2,
                edges: [...g2.edges, { id: 'e1', from: 'a.ts', to: 'b.ts', weight: null, is_approved: false }]
            };
            expect(computeAnalysisGraphSha256(gDup)).not.toBe(h1);

            // UTF-16 code unit ordering: null < '' and 'Z' < 'a'
            expect(compareNullableUtf16(null, '')).toBeLessThan(0);
            expect(sortUniqueStringsUtf16(['a', 'Z', 'a'])).toEqual(['Z', 'a']);
        });

        it('emits SNAPSHOT_MISMATCH, RUN_MISMATCH, ANALYSIS_INPUT_MISMATCH only when comparable pairs differ (never project vs analysis)', () => {
            const basePsi = { projectStateSha256: 'a'.repeat(64), rawNodeCount: 1, rawEdgeCount: 0, rawClusterCount: 0 };
            const baseAii = {
                analysisGraphSha256: 'b'.repeat(64), // intentionally different from projectStateSha256
                effectiveNodeCount: 1,
                effectiveEdgeCount: 0,
                effectiveClusterCount: 0,
                hasAggregateNodes: false,
                filterPoliciesApplied: []
            };
            expect(
                evaluateSnapshotWarnings({
                    savedProjectSnapshotIdentity: basePsi,
                    currentProjectSnapshotIdentity: basePsi,
                    savedRunId: 'r1',
                    expectedRunId: 'r1',
                    savedAnalysisInputIdentity: baseAii,
                    expectedAnalysisInputIdentity: baseAii
                })
            ).toEqual([]);

            const warnings = evaluateSnapshotWarnings({
                savedProjectSnapshotIdentity: basePsi,
                currentProjectSnapshotIdentity: { ...basePsi, projectStateSha256: 'c'.repeat(64) },
                savedRunId: 'r1',
                expectedRunId: 'r2',
                savedAnalysisInputIdentity: baseAii,
                expectedAnalysisInputIdentity: { ...baseAii, analysisGraphSha256: 'd'.repeat(64) }
            });
            expect(warnings.map((w) => w.code)).toEqual([
                'SNAPSHOT_MISMATCH',
                'RUN_MISMATCH',
                'ANALYSIS_INPUT_MISMATCH'
            ]);
        });
    });

    describe('6. P1-2 / P1-3 / E2 Contracts: Missing Raw Snapshot O2/A5 Invalidation & GRAPH_SIMULATION Mode', () => {
        it('P1-2: invalidates O2/A5 at common data boundary, skips Scope matching, omits viewer links, and preserves other findings', async () => {
            const ws = createTempWorkspace(makeValidProjectState());
            const simPath = path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json');
            fs.writeFileSync(simPath, JSON.stringify(makeContractValidSimulationJson(ws)), 'utf-8');
            fs.writeFileSync(
                path.join(ws, 'synapse_report', 'surgery', 'synapse.config.json'),
                '{}',
                'utf-8'
            );

            // Simulate VirtualDebugger flow with usable saved evidence but missing raw projectSnapshot
            const filteredSnapshot = makeValidProjectState();
            const currentRunMeta: CurrentRunMeta = {
                runId: '11111111-1111-4111-8111-111111111111',
                rawInputValidated: true,
                inputStatus: 'VALID',
                analysisStatus: 'COMPLETED',
                persistenceStatus: 'SAVED',
                analyzerCount: 8,
                completedAnalyzerCount: 8,
                failedAnalyzers: [],
                rawInputNodeCount: 3,
                rawInputEdgeCount: 2,
                rawInputClusterCount: 2,
                effectiveNodeCount: 3,
                effectiveEdgeCount: 2,
                effectiveClusterCount: 2,
                timestamp: 1700000000000
            };

            const mockScopeResolver = {
                hasExclusions: () => true,
                getPatterns: () => ['test/**'],
                matchPattern: () => false,
                matches: () => false
            };

            const archOut = await ReportBundleGenerator.generateBundle(
                {
                    snapshot: filteredSnapshot,
                    projectSnapshot: undefined,
                    currentRunMeta,
                    scopeResolver: mockScopeResolver,
                    metrics: {}
                },
                ws,
                { command: 'fetchArchitectureReport' }
            );
            const archMd = fs.readFileSync(archOut, 'utf-8');
            expect(archMd).toContain('[WARN] PROJECT_SNAPSHOT_UNAVAILABLE');
            expect(archMd).toContain('Scope Exclusion Matching**: Skipped');
            expect(archMd).toContain('structural bridges unavailable (raw project_state.json missing)');
            expect(archMd).toContain('Analysis unavailable: Raw project_state.json snapshot could not be loaded. Structural A5 analysis was skipped');
            expect(archMd).not.toContain('EVIDENCE_VIEWER.html#A5');
            // Non-A5 section heading A1 still rendered; non-snapshot findings (A3/E2) preserved while A1 emits empty on empty structural snapshot (R2)
            expect(archMd).toContain('A1 — System Core Validation');

            const allFindingsJson = JSON.parse(fs.readFileSync(path.join(ws, 'synapse_report', 'surgery', 'allFindings.json'), 'utf-8'));
            expect(allFindingsJson.some((f: any) => f.patternId === PatternId.DEPENDENCY_ROOT)).toBe(false);
            expect(allFindingsJson.some((f: any) => f.patternId === PatternId.CONTROL_BRIDGE)).toBe(false);
            expect(allFindingsJson.some((f: any) => f.patternId === PatternId.SYSTEM_CORE)).toBe(false);
            expect(allFindingsJson.some((f: any) => f.patternId === PatternId.BOUNDARY_CANDIDATE)).toBe(true);
            expect(allFindingsJson.some((f: any) => f.patternId === PatternId.CHANGE_AMPLIFIER)).toBe(true);

            // Adapter directly also omits links even if passed non-empty O2/A5 array when projectSnapshotUnavailable=true
            const adapter = new FindingReportAdapter();
            const o2Sections = adapter.buildOnboardingSections(
                [{ findingId: 'f1', patternId: PatternId.DEPENDENCY_ROOT, targetScope: 'NODE', targetId: 'src/a.ts', confidence: 1, evidence: [] }],
                { projectSnapshotUnavailable: true }
            );
            expect(o2Sections[0].content).toContain('Analysis unavailable');
            expect(o2Sections[0].content).not.toContain('EVIDENCE_VIEWER.html#O2');
            expect(o2Sections[0].content).not.toContain('src/a.ts');
        });

        it('E2 & Analysis Mode: preserves ChangeAmplifierDetector algorithm and aligns UI/CLI headers to GRAPH_SIMULATION + STATIC_COMPLEXITY_SCAN', async () => {
            expect(QUESTION_DICTIONARY['E2'].analysisBasis).toBe('STATIC_COMPLEXITY_SCAN');

            const detector = new ChangeAmplifierDetector();
            const e2Findings = detector.detect(
                {},
                {
                    evidenceBundle: {
                        findings: [
                            {
                                type: 'semantic',
                                evidenceType: 'BOUNDARY_NODE',
                                targetId: 'folder_src_core',
                                metadata: { size: 4, internalEdges: 12, externalEdges: 6, members: [] }
                            }
                        ]
                    }
                }
            );
            expect(e2Findings).toHaveLength(1);
            expect(e2Findings[0].patternId).toBe(PatternId.CHANGE_AMPLIFIER);
            expect(e2Findings[0].evidence[0].type).toBe('COMPLEXITY_METRICS');
            // floor(4 * (12/4)^2 * (6/4)) = floor(4 * 9 * 1.5) = 54
            expect(e2Findings[0].evidence[0].metadata.complexityScore).toBe(54);
            const pred = e2Findings[0].evidence[0].predicate;
            expect(typeof pred === 'object' && pred !== null ? pred.condition : undefined).toBe('P90_CUTOFF');

            const ws = createTempWorkspace(makeValidProjectState());
            fs.writeFileSync(
                path.join(ws, 'synapse_report', 'surgery', 'simulation_evidence.json'),
                JSON.stringify(makeContractValidSimulationJson(ws)),
                'utf-8'
            );
            const rawBytes = fs.readFileSync(path.join(ws, 'synapse_data', 'project_state.json'));
            const simMdPath = await ReportBundleGenerator.generateBundle(
                {
                    snapshot: makeValidProjectState(),
                    projectSnapshot: makeValidProjectState(),
                    projectSnapshotIdentity: {
                        projectStateSha256: computeProjectStateSha256(rawBytes),
                        rawNodeCount: 3,
                        rawEdgeCount: 2,
                        rawClusterCount: 2
                    },
                    metrics: {}
                },
                ws,
                { command: 'fetchSimulationDebug' }
            );
            const simMd = fs.readFileSync(simMdPath, 'utf-8');
            expect(simMd).toContain('| **Analysis Mode** | GRAPH_SIMULATION |');
            expect(simMd).toContain('Analysis Basis:\nSTATIC_COMPLEXITY_SCAN');
            expect(simMd).toContain('does not perform dynamic execution tracing');

            const validState = makeValidProjectState();
            ValidationReportBuilder.generateReports(
                {
                    snapshot: {
                        nodes: validState.nodes || [],
                        edges: validState.edges || [],
                        clusters: validState.clusters || []
                    },
                    workspaceRoot: ws,
                    metrics: { topImpactFiles: [], systemAssemblyPoints: [] }
                },
                'ev-test'
            );
            const cliMd = fs.readFileSync(path.join(ws, 'synapse_report', 'surgery', '03_SIMULATION_DEBUG.md'), 'utf-8');
            expect(cliMd).toContain('| **Analysis Mode** | GRAPH_SIMULATION |');
            expect(cliMd).toContain('Analysis Basis: STATIC_COMPLEXITY_SCAN');
            expect(cliMd).toContain('does not perform runtime execution tracing');
        });
    });
});
