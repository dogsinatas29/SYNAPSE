import { CanonicalAnalysisInputBuilder } from '../core/analysis/CanonicalAnalysisInputBuilder';
import { BoundaryAnalyzer } from '../core/analysis/analyzers/BoundaryAnalyzer';
import { BoundaryGraphBuilder } from '../core/analysis/analyzers/BoundaryGraphBuilder';
import { ArchitecturalChokepointDetector } from '../core/analysis/patterns/detectors/ArchitecturalChokepointDetector';
import { BoundaryPatternDetector } from '../core/analysis/patterns/detectors/BoundaryPatternDetector';
import { CrossBoundaryReferenceDetector } from '../core/analysis/patterns/detectors/CrossBoundaryReferenceDetector';
import { SystemCoreDetector } from '../core/analysis/patterns/detectors/SystemCoreDetector';
import { PatternId } from '../core/analysis/patterns/PatternId';
import { EvidenceViewerBuilder } from '../core/reporting/EvidenceViewerBuilder';
import { FindingReportAdapter } from '../core/reporting/FindingReportAdapter';
import { InsightEngine } from '../core/reporting/InsightEngine';
import { QUESTION_DICTIONARY } from '../core/reporting/ReportContract';

describe('Phase 1-C: ReportContract Single SSoT & R1~R5 Semantic Alignment Contracts', () => {
    const adapter = new FindingReportAdapter();

    function extractObservedKeys(sectionContent: string): string[] {
        const keys: string[] = [];
        const lines = sectionContent.split('\n');
        for (const line of lines) {
            const m = line.match(/^\s*-\s*Observed:\s*(.+)$/);
            if (!m) continue;
            const body = m[1];
            // Strip nested { ... } objects before splitting by comma
            const stripped = body.replace(/\{[^}]*\}/g, '{}');
            for (const part of stripped.split(',')) {
                const eqIdx = part.indexOf('=');
                if (eqIdx > 0) {
                    keys.push(part.slice(0, eqIdx).trim());
                }
            }
        }
        return keys;
    }

    test('R3 (A2): edgeTypeCounts preserves registered and unregistered edge types verbatim, uses UNSPECIFIED only when missing, and matches dependencyCount over identical population', () => {
        const makeNode = (id: string) => ({ id, filePath: id, status: 'confirmed', type: 'source', data: { file: id } });
        const nodes: any[] = [];
        const edges: any[] = [];

        // Build two strongly cohesive boundary clusters (alpha: 6 files, beta: 6 files)
        for (let i = 1; i <= 6; i++) {
            nodes.push(makeNode(`alpha/a${i}.ts`));
            nodes.push(makeNode(`beta/b${i}.ts`));
        }
        // Dense internal edges so both alpha and beta promote as boundaries
        for (let i = 1; i <= 6; i++) {
            for (let j = i + 1; j <= 6; j++) {
                edges.push({ id: `ia_${i}_${j}`, from: `alpha/a${i}.ts`, to: `alpha/a${j}.ts`, type: 'INCLUDE' });
                edges.push({ id: `ib_${i}_${j}`, from: `beta/b${i}.ts`, to: `beta/b${j}.ts`, type: 'INCLUDE' });
            }
        }
        // Cross-boundary alpha -> beta with registered, unregistered, and missing edge types
        edges.push({ id: 'x1', from: 'alpha/a1.ts', to: 'beta/b1.ts', type: 'INCLUDE' });
        edges.push({ id: 'x2', from: 'alpha/a2.ts', to: 'beta/b1.ts', type: 'INCLUDE' });
        edges.push({ id: 'x3', from: 'alpha/a3.ts', to: 'beta/b2.ts', type: 'CALL' });
        edges.push({ id: 'x4', from: 'alpha/a4.ts', to: 'beta/b2.ts', type: 'CUSTOM_RPC' }); // Unregistered new type -> preserve verbatim
        edges.push({ id: 'x5', from: 'alpha/a5.ts', to: 'beta/b3.ts' }); // Missing type -> UNSPECIFIED
        edges.push({ id: 'x6', from: 'alpha/a6.ts', to: 'beta/b3.ts', type: '   ' }); // Blank type -> UNSPECIFIED

        const builder = new BoundaryGraphBuilder();
        const built = builder.build(nodes, edges);
        const alphaToBeta = built.edges.find(e => e.from === 'alpha' && e.to === 'beta');
        expect(alphaToBeta).toBeDefined();
        expect(alphaToBeta!.dependencyCount).toBe(6);
        expect(alphaToBeta!.edgeTypeCounts).toEqual({
            INCLUDE: 2,
            CALL: 1,
            CUSTOM_RPC: 1,
            UNSPECIFIED: 2
        });
        const sumCounts = Object.values(alphaToBeta!.edgeTypeCounts!).reduce((a, b) => a + b, 0);
        expect(sumCounts).toBe(alphaToBeta!.dependencyCount);
        expect(alphaToBeta!.edgeTypeCounts).not.toHaveProperty('IMPORT');

        // Full A2 chain: BoundaryAnalyzer -> CrossBoundaryReferenceDetector -> FindingReportAdapter + EvidenceViewerBuilder
        const analyzer = new BoundaryAnalyzer();
        const analyzerRes = analyzer.analyze({ nodes, edges, clusters: [] } as any, { workspaceRoot: '/workspace' } as any);
        const a2Detector = new CrossBoundaryReferenceDetector();
        const a2Findings = a2Detector.detect({}, { evidenceBundle: { findings: analyzerRes.findings } });

        const targetFinding = a2Findings.find(f => f.targetId === 'alpha->beta');
        expect(targetFinding).toBeDefined();
        expect(targetFinding!.evidence[0].metadata?.dependencyCount).toBe(6);
        expect(targetFinding!.evidence[0].metadata?.edgeTypeCounts).toEqual({
            INCLUDE: 2,
            CALL: 1,
            CUSTOM_RPC: 1,
            UNSPECIFIED: 2
        });

        const sections = adapter.buildArchitectSections(a2Findings);
        const a2Section = sections.find(s => s.title.startsWith('A2'))!;
        expect(a2Section.content).toContain('dependencyCount=6, edgeTypeCounts={INCLUDE: 2, UNSPECIFIED: 2, CALL: 1, CUSTOM_RPC: 1}');
        expect(a2Section.content).not.toContain('[object Object]');
        expect(a2Section.content).not.toContain('call vs import');

        // Verify MD rendered keys strictly subset ReportContract.A2.allowedEvidence
        for (const key of extractObservedKeys(a2Section.content)) {
            expect(QUESTION_DICTIONARY['A2'].allowedEvidence).toContain(key);
        }

        const html = EvidenceViewerBuilder.buildHtml(a2Findings, '/workspace');
        expect(html).toContain('<strong>edgeTypeCounts:</strong>');
        expect(html).toContain('"CUSTOM_RPC":1');
        expect(html).toContain('"UNSPECIFIED":2');
    });

    test('A3: exposes inboundEdges alongside outbound-only externalEdges in MD + HTML while preserving .78 isolationRatio & High grade', () => {
        const simContext = {
            evidenceBundle: {
                findings: [
                    {
                        type: 'semantic',
                        evidenceType: 'BOUNDARY_NODE',
                        targetId: 'core',
                        metadata: {
                            members: ['core/a.ts', 'core/b.ts'],
                            size: 2,
                            internalEdges: 90,
                            externalEdges: 10, // outbound only
                            inboundEdges: 500, // heavily depended on
                            cohesion: 0.95,
                            strength: 'Strong'
                        }
                    }
                ]
            }
        };

        const detector = new BoundaryPatternDetector();
        const findings = detector.detect({}, simContext);
        expect(findings).toHaveLength(1);
        expect(findings[0].patternId).toBe(PatternId.HIGH_ISOLATION_BOUNDARY);
        expect(findings[0].evidence[0].metadata?.isolationRatio).toBe(0.9);
        expect(findings[0].evidence[0].metadata?.inboundEdges).toBe(500);

        const sections = adapter.buildArchitectSections(findings);
        const a3Section = sections.find(s => s.title.startsWith('A3'))!;
        expect(a3Section.content).toContain('isolationRatio=0.900');
        expect(a3Section.content).toContain('externalEdges=10');
        expect(a3Section.content).toContain('inboundEdges=500');
        expect(a3Section.content).toContain('outbound-only');
        expect(a3Section.content).toContain('scopeExclusions are not applied to A3');

        for (const key of extractObservedKeys(a3Section.content)) {
            expect(QUESTION_DICTIONARY['A3'].allowedEvidence).toContain(key);
        }

        const html = EvidenceViewerBuilder.buildHtml(findings, '/workspace');
        expect(html).toContain('<strong>inboundEdges:</strong> 500');
    });

    test('R2 & R4 (A5): unifies clusterScore (0 alphaScore), preserves PatternId.CONTROL_BRIDGE, keeps topNode (raw) independent from maxBetweenness (weighted), and aligns MD/HTML with ReportContract', () => {
        // Construct a graph where a UTILITY file (weight=0.5) has higher raw betweenness than a RUNTIME file (weight=1.0),
        // OR at minimum downweights the cluster so weightedBetweennessSum < rawBetweennessSum.
        const makeNode = (id: string) => ({ id, filePath: id, status: 'confirmed', type: 'source', data: { file: id } });
        const nodes = [
            makeNode('in/a1.ts'),
            makeNode('in/a2.ts'),
            makeNode('in/a3.ts'),
            makeNode('in/a4.ts'),
            makeNode('pkg/utils/bridge.ts'), // UTILITY -> weight 0.5
            makeNode('pkg/utils/run.ts'),    // UTILITY -> weight 0.5
            makeNode('out/b1.ts'),
            makeNode('out/b2.ts'),
            makeNode('out/b3.ts'),
            makeNode('out/b4.ts')
        ];
        const edges = [
            { from: 'in/a1.ts', to: 'pkg/utils/bridge.ts' },
            { from: 'in/a2.ts', to: 'pkg/utils/bridge.ts' },
            { from: 'in/a3.ts', to: 'pkg/utils/bridge.ts' },
            { from: 'in/a4.ts', to: 'pkg/utils/bridge.ts' },
            { from: 'pkg/utils/bridge.ts', to: 'out/b1.ts' },
            { from: 'pkg/utils/bridge.ts', to: 'out/b2.ts' },
            { from: 'pkg/utils/bridge.ts', to: 'out/b3.ts' },
            { from: 'pkg/utils/bridge.ts', to: 'out/b4.ts' },
            { from: 'in/a1.ts', to: 'pkg/utils/run.ts' },
            { from: 'pkg/utils/run.ts', to: 'out/b1.ts' }
        ];

        const detector = new ArchitecturalChokepointDetector();
        const findings = detector.detect({ snapshot: { nodes, edges, clusters: [] } });
        expect(findings).toHaveLength(1);
        const f = findings[0];
        expect(f.patternId).toBe(PatternId.CONTROL_BRIDGE);
        expect((f.evidence[0].predicate as any)?.metric).toBe('clusterScore');
        expect(f.evidence[0].metadata?.aggregationAlpha).toBe(0.15);
        expect(f.evidence[0].metadata?.weightedBetweennessSum).toBeLessThan(f.evidence[0].metadata?.rawBetweennessSum);
        expect(JSON.stringify(f)).not.toContain('alphaScore');

        const sections = adapter.buildArchitectSections(findings);
        const a5Section = sections.find(s => s.title.startsWith('A5'))!;
        expect(a5Section.title).toBe('A5 — Structural Bridge Chokepoints (Static Betweenness)');
        expect(a5Section.content).toContain('1 structural bridge chokepoints observed.');
        expect(a5Section.content).toContain('aggregationAlpha=0.150');
        expect(a5Section.content).toContain('by clusterScore');
        expect(a5Section.content).not.toContain('alphaScore');
        expect(a5Section.content).not.toContain('call vs import');
        expect(a5Section.content).toContain('independent metrics and may refer to different files');

        for (const key of extractObservedKeys(a5Section.content)) {
            expect(QUESTION_DICTIONARY['A5'].allowedEvidence).toContain(key);
        }

        const html = EvidenceViewerBuilder.buildHtml(findings, '/workspace');
        expect(html).toContain('<strong>clusterScore:</strong>');
        expect(html).toContain('<strong>weightedBetweennessSum:</strong>');
        expect(html).toContain('<strong>aggregationAlpha:</strong> 0.15');
        expect(html).not.toContain('alphaScore');
    });

    test('A1: displays BOUNDARY_PARTITION vs UNPROMOTED_DIR_UNIT distribution and target badge without redundant selectionBasis dump', () => {
        const makeNode = (id: string) => ({ id, filePath: id, status: 'confirmed', type: 'source', data: { file: id } });
        const nodes = [
            makeNode('core/a.ts'),
            makeNode('mod/b.ts'),
            makeNode('c1/f1.ts'),
            makeNode('c2/f2.ts'),
            makeNode('c3/f3.ts')
        ];
        const edges = [
            { from: 'c1/f1.ts', to: 'core/a.ts' },
            { from: 'c2/f2.ts', to: 'core/a.ts' },
            { from: 'c3/f3.ts', to: 'core/a.ts' },
            { from: 'c1/f1.ts', to: 'mod/b.ts' },
            { from: 'c2/f2.ts', to: 'mod/b.ts' }
        ];
        const simContext = {
            evidenceBundle: {
                findings: [
                    {
                        type: 'semantic',
                        evidenceType: 'BOUNDARY_NODE',
                        targetId: 'core',
                        metadata: { members: ['core/a.ts'] }
                    }
                ]
            }
        };

        const detector = new SystemCoreDetector();
        const findings = detector.detect({ snapshot: { nodes, edges, clusters: [] } }, simContext);
        expect(findings).toHaveLength(1);
        expect(findings[0].targetId).toBe('core');
        expect(findings[0].evidence[0].metadata?.unitOrigin).toBe('BOUNDARY_PARTITION');

        const sections = adapter.buildArchitectSections(findings);
        const a1Section = sections.find(s => s.title.startsWith('A1'))!;
        expect(a1Section.content).toContain('[BOUNDARY_PARTITION: 1, UNPROMOTED_DIR_UNIT: 0]');
        expect(a1Section.content).toContain('- **Target**: `core` (`BOUNDARY_PARTITION`)');
        expect(a1Section.content).toContain('Selection Basis: Top 10% (P90) G2 static Fan-In priority: ranked #1 of 2 candidates (unitOrigin=BOUNDARY_PARTITION)');

        for (const key of extractObservedKeys(a1Section.content)) {
            expect(QUESTION_DICTIONARY['A1'].allowedEvidence).toContain(key);
        }
    });

    test('R1 & R5: CanonicalAnalysisInputBuilder produces exact, disjoint node/edge exclusion breakdowns and mutually exclusive 3-way empty cluster breakdown without changing 5-set counts', () => {
        const rawState = {
            clusters: [
                { id: 'c_parent', label: 'parent', parent_id: null }, // Container only with effective descendant c_child
                { id: 'c_child', label: 'child', parent_id: 'c_parent' }, // Effective surviving nodes
                { id: 'c_excl_only', label: 'excl_only', parent_id: null }, // Direct raw nodes all excluded by Classification/Filter B
                { id: 'c_empty_stub', label: 'empty_stub', parent_id: null }, // Truly empty: 0 direct raw nodes & 0 descendant effective nodes
                { id: 'c_out', label: 'out_scope', parent_id: null } // Outside selected scope (for bothOutOfScopeEdgeCount test)
            ],
            nodes: [
                // Surviving nodes in c_child
                { id: 'src/child/a.ts', filePath: 'src/child/a.ts', status: 'confirmed', type: 'source', cluster_id: 'c_child', data: { file: 'src/child/a.ts' } },
                { id: 'src/child/b.ts', filePath: 'src/child/b.ts', status: 'confirmed', type: 'source', cluster_id: 'c_child', data: { file: 'src/child/b.ts' } },
                // Surviving nodes in c_out
                { id: 'src/out/o1.ts', filePath: 'src/out/o1.ts', status: 'confirmed', type: 'source', cluster_id: 'c_out', data: { file: 'src/out/o1.ts' } },
                { id: 'src/out/o2.ts', filePath: 'src/out/o2.ts', status: 'confirmed', type: 'source', cluster_id: 'c_out', data: { file: 'src/out/o2.ts' } },
                // Classification excluded nodes (inside c_excl_only)
                { id: 'ghost://missing.ts', status: 'ghost', type: 'source', cluster_id: 'c_excl_only' },
                { id: 'external://lodash', status: 'confirmed', type: 'external', cluster_id: 'c_excl_only' },
                // Filter B excluded nodes (inside c_excl_only)
                { id: 'scripts/Makefile', filePath: 'scripts/Makefile', status: 'confirmed', type: 'source', cluster_id: 'c_excl_only', data: { file: 'scripts/Makefile' } },
                { id: 'arch/x86/include/asm/io.h', filePath: 'arch/x86/include/asm/io.h', status: 'confirmed', type: 'source', cluster_id: 'c_excl_only', data: { file: 'arch/x86/include/asm/io.h' } }
            ],
            edges: [
                // Priority 3: internal edge
                { id: 'e_int', from: 'src/child/a.ts', to: 'src/child/b.ts', type: 'INCLUDE' },
                // Priority 4: outOfScopeBoundaryEdge
                { id: 'e_bnd', from: 'src/child/a.ts', to: 'src/out/o1.ts', type: 'CALL' },
                // Priority 5: bothOutOfScopeEdge (must NOT overlap with Priority 1 or 2)
                { id: 'e_out', from: 'src/out/o1.ts', to: 'src/out/o2.ts', type: 'INCLUDE' },
                // Priority 1: single classification excluded (EXCLUDED_GHOST)
                { id: 'e_cls_ghost', from: 'src/child/a.ts', to: 'ghost://missing.ts', type: 'INCLUDE' },
                // Priority 1: both classification excluded with DIFFERENT reasons -> MIXED_ENDPOINTS
                { id: 'e_cls_mixed', from: 'ghost://missing.ts', to: 'external://lodash', type: 'REFERENCE' },
                // Priority 1 takes precedence over Priority 2 when one endpoint is Classification-excluded and other is Filter-B-excluded
                { id: 'e_cls_over_pol', from: 'external://lodash', to: 'scripts/Makefile', type: 'REFERENCE' },
                // Priority 2: single Filter B excluded (buildOrPackaging)
                { id: 'e_pol_build', from: 'src/child/a.ts', to: 'scripts/Makefile', type: 'INCLUDE' },
                // Priority 2: both Filter B excluded with DIFFERENT policies -> mixedPolicies
                { id: 'e_pol_mixed', from: 'scripts/Makefile', to: 'arch/x86/include/asm/io.h', type: 'INCLUDE' }
            ]
        };

        const built = CanonicalAnalysisInputBuilder.build(rawState, {
            workspaceRoot: '/workspace',
            scopeRequest: {
                requestedMode: 'SELECTED_CLUSTER',
                requestedClusterIds: ['c_parent', 'c_excl_only', 'c_empty_stub'],
                selectionSource: 'API_CALL'
            }
        });

        expect(built.ok).toBe(true);
        const pop = built.effectiveAnalysisPopulation!;
        const acct = built.edgeIdAccounting!;

        // Existing 5-set invariant
        expect(acct.unexplainedDropCount).toBe(0);
        expect(pop.unexplainedEdgeDropCount).toBe(0);
        expect(acct.internalEdgeCount).toBe(1);
        expect(acct.outOfScopeBoundaryEdgeCount).toBe(1);
        expect(acct.bothOutOfScopeEdgeCount).toBe(1);
        expect(acct.classificationExcludedEdgeCount).toBe(3);
        expect(acct.policyExcludedEdgeCount).toBe(2);
        expect(acct.accountedTotal).toBe(8);

        // R1 Node classification breakdown sum === classificationExcludedNodeCount
        const clsNodes = pop.classificationExcludedNodesByReason!;
        expect(clsNodes.EXCLUDED_GHOST).toBe(1);
        expect(clsNodes.EXCLUDED_EXTERNAL_PACKAGE).toBe(1);
        expect(Object.values(clsNodes).reduce((a, b) => a + b, 0)).toBe(pop.classificationExcludedNodeCount);

        // R1 Edge classification breakdown sum === classificationExcludedEdgeCount (no overlap with bothOutOfScope or policy)
        const clsEdges = pop.classificationExcludedEdgesByReason!;
        expect(clsEdges.EXCLUDED_GHOST).toBe(1);
        expect(clsEdges.EXCLUDED_EXTERNAL_PACKAGE).toBe(1); // e_cls_over_pol attributed strictly to Priority 1 reason
        expect(clsEdges.MIXED_ENDPOINTS).toBe(1); // e_cls_mixed
        expect(Object.values(clsEdges).reduce((a, b) => a + b, 0)).toBe(pop.classificationExcludedEdgeCount);

        // R1 Node & Edge Filter B breakdown sum === policyExcludedNodeCount / policyExcludedEdgeCount
        const polNodes = pop.policyExcludedNodesByPolicy!;
        expect(polNodes.buildOrPackaging).toBe(1);
        expect(polNodes.architectureHeader + polNodes.platformHeader).toBe(1);
        expect(Object.values(polNodes).reduce((a, b) => a + b, 0)).toBe(pop.policyExcludedNodeCount);

        const polEdges = pop.policyExcludedEdgesByPolicy!;
        expect(polEdges.buildOrPackaging).toBe(1);
        expect(polEdges.mixedPolicies).toBe(1);
        expect(Object.values(polEdges).reduce((a, b) => a + b, 0)).toBe(pop.policyExcludedEdgeCount);

        // R5 Empty scope cluster 3-way mutually exclusive breakdown
        // effectiveScopeClusterIds = [c_child, c_empty_stub, c_excl_only, c_parent] (4 clusters); only c_child has surviving nodes -> 3 empty
        const empty = pop.emptyScopeClusterBreakdown!;
        expect(empty.excludedAllDirectMembers).toBe(1); // c_excl_only
        expect(empty.containerOnlyWithEffectiveDescendants).toBe(1); // c_parent
        expect(empty.emptyNoEffectiveContent).toBe(1); // c_empty_stub
        expect(empty.otherExcludedDirectMembers).toBeUndefined();
        const emptyTotal = empty.excludedAllDirectMembers + empty.containerOnlyWithEffectiveDescendants + empty.emptyNoEffectiveContent;
        expect(emptyTotal).toBe(pop.effectiveScopeClusterCount - built.clusterBreakdown!.clustersWithEffectiveNodesSelectableCount);

        // Verify InsightEngine Markdown header renders breakdown & unexplained drops cleanly
        const insight = new InsightEngine();
        const md = insight.renderReportToMarkdown({
            header: {
                reportType: 'ARCHITECT',
                analysisMode: 'ARCHITECTURAL_SCAN',
                scope: 'SELECTED_CLUSTERS',
                target: 'test',
                selectionSource: 'API_CALL',
                reason: 'unit-test',
                generatedBy: 'InsightEngine',
                effectiveAnalysisPopulation: pop
            } as any,
            summary: 'test summary',
            findings: [],
            evidence: [],
            appendix: []
        });
        expect(md).toContain('Unexplained edge drops: 0');
        expect(md).toContain('| **Exclusion Breakdown** |');
        expect(md).toContain('MIXED_ENDPOINTS=1');
        expect(md).toContain('mixedPolicies=1');
        expect(md).toContain('0-effective-node scope clusters (3): excludedAllDirectMembers=1, containerOnlyWithEffectiveDescendants=1, emptyNoEffectiveContent=1');
    });
});
