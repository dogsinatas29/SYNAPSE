import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { InsightEngine } from '../core/reporting/InsightEngine';
import { OnboardingAnalyzer } from '../core/reporting/OnboardingAnalyzer';
import { DiagnosticTracer } from '../core/analysis/pipeline/DiagnosticTracer';
import { ReportBundleGenerator } from '../core/reporting/ReportBundleGenerator';
import { PatternId } from '../core/analysis/patterns/PatternId';
import { ReportScope, SelectionSource } from '../types/schema';

describe('Axis D — Track D-1: Trace Volume Reduction & Finding/Lineage Preservation', () => {
    let tempDirs: string[] = [];

    function makeTempDir(prefix = 'synapse-d1-'): string {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
        tempDirs.push(dir);
        return dir;
    }

    beforeEach(() => {
        // Ensure singleton DiagnosticTracer starts clean
        const cleanDir = makeTempDir('synapse-d1-reset-');
        DiagnosticTracer.getInstance().dump(cleanDir);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        for (const d of tempDirs) {
            if (fs.existsSync(d)) {
                fs.rmSync(d, { recursive: true, force: true });
            }
        }
        tempDirs = [];
    });

    function makeSampleProjectState() {
        return {
            nodes: [
                { id: 'entry/main.ts', filePath: 'entry/main.ts', status: 'confirmed', type: 'source', data: { file: 'entry/main.ts' } },
                { id: 'core/engine.ts', filePath: 'core/engine.ts', status: 'confirmed', type: 'source', data: { file: 'core/engine.ts' } },
                { id: 'leaf/unused.ts', filePath: 'leaf/unused.ts', status: 'confirmed', type: 'source', data: { file: 'leaf/unused.ts' } }
            ],
            edges: [
                { from: 'entry/main.ts', to: 'core/engine.ts' }
            ],
            clusters: []
        };
    }

    function makeSampleSimContext() {
        return {
            evidenceBundle: {
                version: 1,
                timestamp: 1700000000000,
                findings: [
                    {
                        type: 'semantic',
                        category: 'ARCHITECTURE',
                        evidenceType: 'BOUNDARY_NODE',
                        targetId: 'core',
                        metadata: {
                            members: ['core/engine.ts'],
                            size: 1,
                            internalEdges: 4,
                            externalEdges: 1,
                            inboundEdges: 1,
                            cohesion: 0.8,
                            strength: 'Strong'
                        }
                    },
                    { type: 'pressure', nodeId: 'mod_a/f1.ts', sourceId: 'mod_a/f1.ts', targetId: 'core/engine.ts' },
                    { type: 'pressure', nodeId: 'mod_b/f2.ts', sourceId: 'mod_b/f2.ts', targetId: 'core/engine.ts' },
                    { type: 'pressure', nodeId: 'mod_c/f3.ts', sourceId: 'mod_c/f3.ts', targetId: 'core/engine.ts' },
                    { type: 'pressure', nodeId: 'mod_d/f4.ts', sourceId: 'mod_d/f4.ts', targetId: 'core/engine.ts' }
                ]
            }
        };
    }

    test('D1-1: InsightEngine skips dead legacy RiskClassifier loop while keeping exactly 1 BoundaryPatternDetector call (Architect path only) and Axis C integrityNotice', () => {
        const snapshot = makeSampleProjectState();
        const simContext = makeSampleSimContext();
        const engine = new InsightEngine();

        const simInsight = engine.buildSimulationInsight({ snapshot } as any, simContext as any);
        const archInsight = engine.buildArchitectInsight({ snapshot } as any, simInsight, simContext as any);
        expect(Array.isArray(simInsight.patternFindings)).toBe(true);
        expect(Array.isArray(archInsight.patternFindings)).toBe(true);

        const dumpDir = makeTempDir();
        DiagnosticTracer.getInstance().dump(dumpDir);
        const traceRaw = fs.readFileSync(path.join(dumpDir, 'diagnostic_trace.json'), 'utf8');
        const events = JSON.parse(traceRaw) as Array<{ type: string; payload: any }>;

        const boundaryStarts = events.filter(
            e => e.type === 'DetectorStart' && e.payload?.detectorId === 'BoundaryPatternDetector'
        );
        // D-2: buildSimulationInsight no longer runs Boundary detector; only buildArchitectInsight does = 1 (0 from RiskClassifier)
        expect(boundaryStarts).toHaveLength(1);

        // Axis C integrityNotice block in renderReportToMarkdown preserved
        const rendered = engine.renderReportToMarkdown({
            header: {
                reportType: 'ARCHITECT',
                analysisMode: 'ARCHITECTURAL_SCAN',
                scope: ReportScope.FULL_PROJECT,
                target: 'Project Root',
                selectionSource: SelectionSource.USER_SELECTED,
                reason: 'test',
                generatedBy: 'InsightEngine'
            },
            summary: 'summary',
            findings: [],
            evidence: [],
            appendix: [],
            integrityNotice: '> [INFO] AXIS_C_NOTICE_PRESERVED'
        });
        expect(rendered).toContain('AXIS_C_NOTICE_PRESERVED');
    });

    test('D1-2: OnboardingAnalyzer excludes SafeRefactoringZoneDetector from DiagnosticTracer while preserving ZERO_IN_DEGREE_NODE findings', () => {
        const snapshot = makeSampleProjectState();
        const simContext = makeSampleSimContext();
        const analyzer = new OnboardingAnalyzer();

        const onboardingPath = analyzer.extractPath({ snapshot } as any, simContext as any);
        const zeroInFindings = (onboardingPath.findings || []).filter(
            f => f.patternId === PatternId.ZERO_IN_DEGREE_NODE
        );
        expect(zeroInFindings.length).toBeGreaterThanOrEqual(2);
        for (const f of zeroInFindings) {
            expect(typeof f.findingId).toBe('string');
            expect(f.findingId.length).toBeGreaterThan(0);
            expect(Array.isArray(f.evidence)).toBe(true);
            expect(f.evidence.length).toBeGreaterThan(0);
            expect(typeof f.evidence[0].evidenceId).toBe('string');
        }

        const dumpDir = makeTempDir();
        DiagnosticTracer.getInstance().dump(dumpDir);
        const events = JSON.parse(fs.readFileSync(path.join(dumpDir, 'diagnostic_trace.json'), 'utf8')) as Array<any>;

        const entryStarts = events.filter(
            e => e.type === 'DetectorStart' && e.payload?.detectorId === 'EntryPointDetector'
        );
        const safeZoneEvents = events.filter(
            e => e.payload?.detectorId === 'SafeRefactoringZoneDetector' || e.payload?.patternId === PatternId.ZERO_IN_DEGREE_NODE
        );
        expect(entryStarts).toHaveLength(1);
        expect(safeZoneEvents).toHaveLength(0);
    });

    test('D1-3: DiagnosticTracer.dump writes valid Compact JSON and clears buffer in finally even when write fails', () => {
        const tracer = DiagnosticTracer.getInstance();
        tracer.record('ReportConsume', { findingId: 'F-1', reportId: 'ONBOARDING_REPORT', sectionId: 'onboarding.entry_points' });

        const okDir = makeTempDir();
        tracer.dump(okDir);
        const tracePath = path.join(okDir, 'diagnostic_trace.json');
        const raw = fs.readFileSync(tracePath, 'utf8');

        expect(raw.includes('\n')).toBe(false);
        const parsed = JSON.parse(raw);
        expect(parsed).toHaveLength(1);
        expect(parsed[0].type).toBe('ReportConsume');
        expect(typeof parsed[0].timestamp).toBe('number');
        expect(parsed[0].payload).toEqual({
            findingId: 'F-1',
            reportId: 'ONBOARDING_REPORT',
            sectionId: 'onboarding.entry_points'
        });

        // Buffer cleared after success
        const emptyAfterOkDir = makeTempDir();
        tracer.dump(emptyAfterOkDir);
        expect(fs.readFileSync(path.join(emptyAfterOkDir, 'diagnostic_trace.json'), 'utf8')).toBe('[]');

        // Buffer cleared in finally even when dump throws (passing an existing regular file as dumpDir -> ENOTDIR/EEXIST on writeFileSync)
        tracer.record('DetectorStart', { detectorId: 'DummyDetector', executionId: 'EXEC-X', inputCount: 1 });
        const blockingFile = path.join(makeTempDir(), 'not_a_dir');
        fs.writeFileSync(blockingFile, 'file', 'utf8');
        expect(() => tracer.dump(blockingFile)).toThrow();

        const emptyAfterFailDir = makeTempDir();
        tracer.dump(emptyAfterFailDir);
        expect(fs.readFileSync(path.join(emptyAfterFailDir, 'diagnostic_trace.json'), 'utf8')).toBe('[]');
    });

    test('End-to-end ReportBundleGenerator preserves ZERO_IN_DEGREE_NODE in allFindings.json, ReportConsume lineage, and Boundary=2 trace', async () => {
        const ws = makeTempDir('synapse-d1-ws-');
        const surgeryDir = path.join(ws, 'synapse_report', 'surgery');
        fs.mkdirSync(surgeryDir, { recursive: true });
        fs.writeFileSync(path.join(surgeryDir, 'simulation_evidence.json'), JSON.stringify(makeSampleSimContext()), 'utf8');

        const snapshot = makeSampleProjectState();
        const outPath = await ReportBundleGenerator.generateBundle(
            { snapshot, metrics: {} },
            ws,
            { command: 'fetchOnboardingReport' }
        );
        expect(fs.existsSync(outPath)).toBe(true);

        const allFindings = JSON.parse(fs.readFileSync(path.join(surgeryDir, 'allFindings.json'), 'utf8')) as Array<any>;
        const zeroInAll = allFindings.filter(f => f.patternId === PatternId.ZERO_IN_DEGREE_NODE);
        expect(zeroInAll.length).toBeGreaterThanOrEqual(2);

        const traceRaw = fs.readFileSync(path.join(surgeryDir, 'diagnostic_trace.json'), 'utf8');
        expect(traceRaw.includes('\n')).toBe(false);
        const traceEvents = JSON.parse(traceRaw) as Array<any>;

        expect(traceEvents.filter(e => e.type === 'DetectorStart' && e.payload?.detectorId === 'BoundaryPatternDetector')).toHaveLength(1);
        expect(traceEvents.filter(e => e.payload?.detectorId === 'SafeRefactoringZoneDetector')).toHaveLength(0);
        expect(traceEvents.some(e => e.type === 'ReportConsume' && e.payload?.sectionId === 'onboarding.entry_points')).toBe(true);
    });
});
