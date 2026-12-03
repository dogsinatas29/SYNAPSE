import * as crypto from 'crypto';
import * as path from 'path';
import { CrossBoundaryReferenceDetector } from '../core/analysis/patterns/detectors/CrossBoundaryReferenceDetector';
import { BoundaryPatternDetector } from '../core/analysis/patterns/detectors/BoundaryPatternDetector';
import { ClusterAggregator } from '../core/analysis/providers/ClusterAggregator';
import { ArchitecturalChokepointDetector } from '../core/analysis/patterns/detectors/ArchitecturalChokepointDetector';
import { SystemCoreDetector } from '../core/analysis/patterns/detectors/SystemCoreDetector';
import { FindingReportAdapter } from '../core/reporting/FindingReportAdapter';
import { EvidenceViewerBuilder } from '../core/reporting/EvidenceViewerBuilder';
import { QUESTION_DICTIONARY } from '../core/reporting/ReportContract';
import { PatternId } from '../core/analysis/patterns/PatternId';
import { MetricAccessDetector } from '../core/analysis/patterns/detectors/MetricAccessDetector';
import { VocabularyViolationDetector } from '../core/analysis/patterns/detectors/VocabularyViolationDetector';

describe('Axis B — Structural Evidence Sorting, A5 topNode Propagation, & A1/A3 Contract Sync', () => {
    const adapter = new FindingReportAdapter();

    test('A2 CrossBoundaryReferenceDetector sorts by dependencyCount DESC then targetId UTF-16 ASC and preserves Top 5 across MD/HTML', () => {
        const simContext = {
            evidenceBundle: {
                findings: [
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'z/mod', to: 'a/mod', dependencyCount: 12 } },
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'b/mod', to: 'c/mod', dependencyCount: 50 } },
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'a/mod', to: 'd/mod', dependencyCount: 50 } },
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'x/mod (Unpromoted)', to: 'b/mod', dependencyCount: 999 } },
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'c/mod', to: 'e/mod', dependencyCount: 30 } },
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'd/mod', to: 'f/mod', dependencyCount: 80 } },
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'e/mod', to: 'g/mod', dependencyCount: 25 } }
                ]
            }
        };

        const detector = new CrossBoundaryReferenceDetector();
        const findings = detector.detect({}, simContext);

        expect(findings.map(f => `${f.targetId}:${f.evidence[0].metadata?.dependencyCount}`)).toEqual([
            'd/mod->f/mod:80',
            'a/mod->d/mod:50',
            'b/mod->c/mod:50',
            'c/mod->e/mod:30',
            'e/mod->g/mod:25',
            'z/mod->a/mod:12'
        ]);

        const sections = adapter.buildArchitectSections(findings);
        const a2Section = sections.find(s => s.title.startsWith('A2'))!;
        expect(a2Section.content).toContain('6 module contact points observed (top 5 by dependencyCount).');
        expect(a2Section.content).toContain('- **Target**: `d/mod->f/mod`');
        expect(a2Section.content).toContain('- ... and 1 more.');
        expect(a2Section.content).not.toContain('`z/mod->a/mod`');
        expect(a2Section.content.indexOf('a/mod->d/mod')).toBeLessThan(a2Section.content.indexOf('b/mod->c/mod'));

        const html = EvidenceViewerBuilder.buildHtml(findings, '/workspace');
        const idxTop = html.indexOf('<code>d/mod-&gt;f/mod</code>') >= 0
            ? html.indexOf('<code>d/mod-&gt;f/mod</code>')
            : html.indexOf('<code>d/mod->f/mod</code>');
        const idxTieA = html.indexOf('<code>a/mod->d/mod</code>');
        const idxTieB = html.indexOf('<code>b/mod->c/mod</code>');
        expect(idxTop).toBeGreaterThan(-1);
        expect(idxTop).toBeLessThan(idxTieA);
        expect(idxTieA).toBeLessThan(idxTieB);
    });

    test('A3 BoundaryPatternDetector sorts by Option A3-1 (totalEdges DESC -> members DESC -> isolationRatio DESC -> targetId UTF-16 ASC) and syncs isolationRatio & grade distribution', () => {
        const simContext = {
            evidenceBundle: {
                findings: [
                    // Unmeasurable (excluded by R3)
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'empty_mod', metadata: { internalEdges: 0, externalEdges: 0, members: ['empty_mod/a.ts'], size: 1, cohesion: 0, strength: 'Weak' } },
                    // Small Low edge volume (10 total)
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'aaa_small', metadata: { internalEdges: 8, externalEdges: 2, members: ['a/1.ts', 'a/2.ts'], size: 2, cohesion: 0.8, strength: 'Strong' } },
                    // Large Low isolation (500 total, ratio 0.2)
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'zzz_large', metadata: { internalEdges: 100, externalEdges: 400, members: ['z/1.ts', 'z/2.ts', 'z/3.ts'], size: 3, cohesion: 0.2, strength: 'Strong' } },
                    // Tied totalEdges=100, more members (4 vs 2)
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'tie_members_more', metadata: { internalEdges: 50, externalEdges: 50, members: ['m/1.ts', 'm/2.ts', 'm/3.ts', 'm/4.ts'], size: 4, cohesion: 0.5, strength: 'Moderate' } },
                    // Tied totalEdges=100, members=2, higher ratio (0.8 vs 0.5)
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'tie_ratio_high', metadata: { internalEdges: 80, externalEdges: 20, members: ['r/1.ts', 'r/2.ts'], size: 2, cohesion: 0.8, strength: 'Strong' } },
                    // Tied totalEdges=100, members=2, ratio=0.5 -> UTF-16 tie-break ('b_tie' vs 'a_tie')
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'b_tie', metadata: { internalEdges: 50, externalEdges: 50, members: ['b/1.ts', 'b/2.ts'], size: 2, cohesion: 0.5, strength: 'Moderate' } },
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'a_tie', metadata: { internalEdges: 50, externalEdges: 50, members: ['a/1.ts', 'a/2.ts'], size: 2, cohesion: 0.5, strength: 'Moderate' } }
                ]
            }
        };

        const detector = new BoundaryPatternDetector();
        const findings = detector.detect({}, simContext);

        expect(findings.map(f => f.targetId)).toEqual([
            'zzz_large',
            'tie_members_more',
            'tie_ratio_high',
            'a_tie',
            'b_tie',
            'aaa_small'
        ]);

        const sections = adapter.buildArchitectSections(findings);
        const a3Section = sections.find(s => s.title.startsWith('A3'))!;
        expect(a3Section.content).toContain('6 structural boundaries observed (High: 2, Moderate: 3, Low: 1; top 5 by total edge volume).');
        expect(a3Section.content).toContain('isolationRatio=0.2');
        expect(a3Section.content).toContain('isolationRatio=0.8');
        expect(a3Section.content).toContain('- ... and 1 more.');
        expect(a3Section.content).not.toContain('`aaa_small`');
        expect(a3Section.content.indexOf('`zzz_large`')).toBeLessThan(a3Section.content.indexOf('`tie_members_more`'));
        expect(a3Section.content.indexOf('`a_tie`')).toBeLessThan(a3Section.content.indexOf('`b_tie`'));

        expect(QUESTION_DICTIONARY['A3'].allowedEvidence).toContain('isolationRatio');
        const html = EvidenceViewerBuilder.buildHtml(findings, '/workspace');
        expect(html).toContain('<strong>isolationRatio:</strong> 0.2');
        expect(html).toContain('<strong>isolationRatio:</strong> 0.8');
    });

    test('A5 ClusterAggregator & ArchitecturalChokepointDetector enforce UTF-16 tie-breaks and expose raw node ID topNode in MD + HTML', () => {
        const aggregator = new ClusterAggregator();
        const agg = aggregator.aggregate(
            [
                { targetId: 'pkg/zeta.ts', rawScore: 10, category: 'RUNTIME', weight: 1.0, finalScore: 10 },
                { targetId: 'pkg/alpha.ts', rawScore: 10, category: 'RUNTIME', weight: 1.0, finalScore: 10 },
                { targetId: 'pkg/mid.ts', rawScore: 4, category: 'RUNTIME', weight: 1.0, finalScore: 4 }
            ],
            ['pkg/zeta.ts', 'pkg/alpha.ts', 'pkg/mid.ts']
        );
        expect(agg).toHaveLength(1);
        expect(agg[0].maxNodeId).toBe('pkg/alpha.ts');
        expect(agg[0].topContributors).toEqual(['pkg/alpha.ts', 'pkg/zeta.ts', 'pkg/mid.ts']);

        const snapshot = {
            nodes: [
                { id: 'src/in1.ts', status: 'confirmed', type: 'source', filePath: 'src/in1.ts' },
                { id: 'src/in2.ts', status: 'confirmed', type: 'source', filePath: 'src/in2.ts' },
                { id: 'mid/hub.ts', status: 'confirmed', type: 'source', filePath: 'mid/hub.ts' },
                { id: 'mid/leaf.ts', status: 'confirmed', type: 'source', filePath: 'mid/leaf.ts' },
                { id: 'out/sink1.ts', status: 'confirmed', type: 'source', filePath: 'out/sink1.ts' },
                { id: 'out/sink2.ts', status: 'confirmed', type: 'source', filePath: 'out/sink2.ts' }
            ],
            edges: [
                { from: 'src/in1.ts', to: 'mid/hub.ts' },
                { from: 'src/in2.ts', to: 'mid/hub.ts' },
                { from: 'mid/hub.ts', to: 'out/sink1.ts' },
                { from: 'mid/hub.ts', to: 'out/sink2.ts' },
                { from: 'mid/hub.ts', to: 'mid/leaf.ts' }
            ],
            clusters: []
        };

        const detector = new ArchitecturalChokepointDetector();
        const findings = detector.detect({ snapshot });
        expect(findings).toHaveLength(1);
        expect(findings[0].targetId).toBe('mid');
        expect(findings[0].evidence[0].metadata?.topNode).toBe('mid/hub.ts');
        expect(findings[0].evidence[0].metadata?.topNodeContribution).toBe(1);

        const sections = adapter.buildArchitectSections(findings);
        const a5Section = sections.find(s => s.title.startsWith('A5'))!;
        expect(a5Section.content).toContain('topNode=mid/hub.ts');
        expect(a5Section.content).toContain('topNodeContribution=1');

        expect(QUESTION_DICTIONARY['A5'].allowedEvidence).toContain('topNode');
        expect(QUESTION_DICTIONARY['A5'].interpretationGuide).toContain('unweighted directed (from -> to)');
        const html = EvidenceViewerBuilder.buildHtml(findings, '/workspace');
        expect(html).toContain('<strong>topNode:</strong> mid/hub.ts');
    });

    test('A1 output contract sync exposes actual D1 metrics (dependentUnitCount, dependentFileCount, inboundEdges, outboundEdges, unitOrigin) without obsolete controlScore/blastRadius', () => {
        const makeNode = (id: string) => ({ id, filePath: id, status: 'confirmed', type: 'source', data: { file: id } });
        const nodes = [
            makeNode('core/a.ts'),
            makeNode('c1/f1.ts'),
            makeNode('c2/f2.ts'),
            makeNode('c3/f3.ts')
        ];
        const edges = [
            { from: 'c1/f1.ts', to: 'core/a.ts' },
            { from: 'c2/f2.ts', to: 'core/a.ts' },
            { from: 'c3/f3.ts', to: 'core/a.ts' }
        ];

        const coreDetector = new SystemCoreDetector();
        const findings = coreDetector.detect({ snapshot: { nodes, edges, clusters: [] } }, {});
        expect(findings).toHaveLength(1);
        expect(findings[0].patternId).toBe(PatternId.SYSTEM_CORE);

        const sections = adapter.buildArchitectSections(findings);
        const a1Section = sections.find(s => s.title.startsWith('A1'))!;
        expect(a1Section.content).toContain('dependentUnitCount=3');
        expect(a1Section.content).toContain('dependentFileCount=3');
        expect(a1Section.content).toContain('inboundEdges=3');
        expect(a1Section.content).toContain('outboundEdges=0');
        expect(a1Section.content).toContain('unitOrigin=UNPROMOTED_DIR_UNIT');
        expect(a1Section.content).not.toContain('controlScore=');
        expect(a1Section.content).not.toContain('blastRadius=');

        expect(QUESTION_DICTIONARY['A1'].allowedEvidence).toEqual([
            'dependentUnitCount',
            'dependentFileCount',
            'inboundEdges',
            'outboundEdges',
            'unitOrigin'
        ]);

        const html = EvidenceViewerBuilder.buildHtml(findings, '/workspace');
        expect(html).toContain('<strong>dependentUnitCount:</strong> 3');
        expect(html).toContain('<strong>unitOrigin:</strong> UNPROMOTED_DIR_UNIT');
        expect(html).not.toContain('<strong>controlScore:</strong>');
        expect(html).not.toContain('<strong>blastRadius:</strong>');
    });

    test('Determinism & reporting-layer audit: two consecutive renders produce identical SHA-256 hashes with zero new MetricAccessDetector/VocabularyViolationDetector violations', () => {
        const snapshot = {
            nodes: [
                { id: 'c1/a.ts', status: 'confirmed', type: 'source', filePath: 'c1/a.ts' },
                { id: 'c2/b.ts', status: 'confirmed', type: 'source', filePath: 'c2/b.ts' },
                { id: 'mid/hub.ts', status: 'confirmed', type: 'source', filePath: 'mid/hub.ts' },
                { id: 'out/c.ts', status: 'confirmed', type: 'source', filePath: 'out/c.ts' }
            ],
            edges: [
                { from: 'c1/a.ts', to: 'mid/hub.ts' },
                { from: 'c2/b.ts', to: 'mid/hub.ts' },
                { from: 'mid/hub.ts', to: 'out/c.ts' }
            ],
            clusters: []
        };
        const simContext = {
            evidenceBundle: {
                findings: [
                    { type: 'semantic', evidenceType: 'CROSS_BOUNDARY_DEPENDENCY', metadata: { from: 'b1', to: 'b2', dependencyCount: 10 } },
                    { type: 'semantic', evidenceType: 'BOUNDARY_NODE', targetId: 'b1', metadata: { internalEdges: 10, externalEdges: 2, members: ['b1/a.ts'], size: 1, cohesion: 0.83, strength: 'Strong' } }
                ]
            }
        };

        const runOnce = () => {
            const findings = [
                ...new CrossBoundaryReferenceDetector().detect({ snapshot }, simContext),
                ...new BoundaryPatternDetector().detect({ snapshot }, simContext),
                ...new SystemCoreDetector().detect({ snapshot }, simContext),
                ...new ArchitecturalChokepointDetector().detect({ snapshot }, simContext)
            ];
            const md = adapter.buildArchitectSections(findings).map(s => `${s.title}\n${s.content}`).join('\n');
            const html = EvidenceViewerBuilder.buildHtml(findings, '/workspace');
            return {
                mdHash: crypto.createHash('sha256').update(md).digest('hex'),
                htmlHash: crypto.createHash('sha256').update(html).digest('hex')
            };
        };

        const r1 = runOnce();
        const r2 = runOnce();
        expect(r1.mdHash).toBe(r2.mdHash);
        expect(r1.htmlHash).toBe(r2.htmlHash);

        const repoRoot = path.resolve(__dirname, '../..');
        const auditCtx = {
            snapshot: {
                projectRoot: repoRoot,
                clusters: {
                    c1: { name: 'src/core/reporting/ReportContract.ts' },
                    c2: { name: 'src/core/reporting/FindingReportAdapter.ts' }
                }
            }
        };
        const metricFindings = new MetricAccessDetector().detect(auditCtx);
        const contractMetricViolations = metricFindings.filter(f => f.targetId === 'src/core/reporting/ReportContract.ts');
        const nonMapSizeViolations = metricFindings.filter(f => !f.evidence[0]?.description?.includes("'.size'"));
        const vocabFindings = new VocabularyViolationDetector().detect(auditCtx);

        expect(contractMetricViolations).toHaveLength(0);
        expect(nonMapSizeViolations).toHaveLength(0);
        expect(vocabFindings).toHaveLength(0);
    });
});
