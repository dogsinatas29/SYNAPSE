import * as fs from 'fs';
import * as path from 'path';
import {
    observeRawNodeAttributes,
    classifyRawNode,
    summarizeNodeClassifications,
    RawNodeObservationInput
} from '../core/analysis/AxisANodeClassificationContract';

describe('Axis A Phase 3 Unit 2 — Node Observation & Semantic Candidate Contracts', () => {
    describe('R1 & §3.1: Collision-free 8-axis attributeTupleKey & intentional tuple aggregation', () => {
        test('Distinct raw status strings with delimiters or empty/missing/non-string states never collide in attributeTupleKey', () => {
            const inputs: RawNodeObservationInput[] = [
                { id: 'src/a.ts', status: 'a|b=c', type: 'source', filePath: 'src/a.ts' },
                { id: 'src/a.ts', status: '<MISSING>', type: 'source', filePath: 'src/a.ts' },
                { id: 'src/a.ts', status: '', type: 'source', filePath: 'src/a.ts' },
                { id: 'src/a.ts', status: '   ', type: 'source', filePath: 'src/a.ts' },
                { id: 'src/a.ts', status: undefined, type: 'source', filePath: 'src/a.ts' },
                { id: 'src/a.ts', status: 123, type: 'source', filePath: 'src/a.ts' }
            ];

            const observations = inputs.map(observeRawNodeAttributes);
            const keys = observations.map(o => o.derived.attributeTupleKey);
            expect(new Set(keys).size).toBe(6);

            const summary = summarizeNodeClassifications(inputs);
            expect(summary.attributeCrossTab).toHaveLength(6);
            expect(summary.attributeCrossTab.every(entry => entry.count === 1)).toBe(true);
        });

        test('Two distinct rawIds with identical 8-axis observations intentionally aggregate under the same attributeTupleKey', () => {
            const a = observeRawNodeAttributes({
                id: 'src/a.ts',
                status: 'confirmed',
                type: 'source',
                filePath: 'src/a.ts',
                data: { file: 'src/a.ts' }
            });
            const b = observeRawNodeAttributes({
                id: 'src/b.ts',
                status: 'confirmed',
                type: 'source',
                filePath: 'src/b.ts',
                data: { file: 'src/b.ts' }
            });

            expect(a.raw.rawId).not.toBe(b.raw.rawId);
            expect(a.derived.attributeTupleKey).toBe(b.derived.attributeTupleKey);

            const summary = summarizeNodeClassifications([
                { id: 'src/a.ts', status: 'confirmed', type: 'source', filePath: 'src/a.ts', data: { file: 'src/a.ts' } },
                { id: 'src/b.ts', status: 'confirmed', type: 'source', filePath: 'src/b.ts', data: { file: 'src/b.ts' } }
            ]);
            expect(summary.attributeCrossTab).toEqual([
                { attributeTupleKey: a.derived.attributeTupleKey, count: 2 }
            ]);
        });
    });

    describe('R2 & R8: Lossless raw field and state preservation across all 9 raw fields', () => {
        test('Preserves STRING, EMPTY_STRING, MISSING, and NON_STRING without coercion across all 9 raw fields', () => {
            const emptyRes = observeRawNodeAttributes({
                id: '',
                status: '',
                type: '',
                filePath: '',
                cluster_id: '',
                data: {
                    file: '',
                    ghost_reason: '',
                    ghost_category: '',
                    ghost_classification: ''
                }
            });

            expect(emptyRes.raw).toEqual({
                rawId: '',
                idState: 'EMPTY_STRING',
                observedStatus: '',
                statusState: 'EMPTY_STRING',
                observedType: '',
                typeState: 'EMPTY_STRING',
                rawFilePath: '',
                filePathState: 'EMPTY_STRING',
                rawDataFile: '',
                dataFileState: 'EMPTY_STRING',
                observedClusterId: '',
                clusterIdState: 'EMPTY_STRING',
                rawGhostReason: '',
                ghostReasonState: 'EMPTY_STRING',
                rawGhostCategory: '',
                ghostCategoryState: 'EMPTY_STRING',
                rawGhostClassification: '',
                ghostClassificationState: 'EMPTY_STRING'
            });

            const missingRes = observeRawNodeAttributes({
                id: undefined,
                status: null,
                data: null
            });
            expect(missingRes.raw).toEqual({
                rawId: null,
                idState: 'MISSING',
                observedStatus: null,
                statusState: 'MISSING',
                observedType: null,
                typeState: 'MISSING',
                rawFilePath: null,
                filePathState: 'MISSING',
                rawDataFile: null,
                dataFileState: 'MISSING',
                observedClusterId: null,
                clusterIdState: 'MISSING',
                rawGhostReason: null,
                ghostReasonState: 'MISSING',
                rawGhostCategory: null,
                ghostCategoryState: 'MISSING',
                rawGhostClassification: null,
                ghostClassificationState: 'MISSING'
            });

            const nonStringRes = observeRawNodeAttributes({
                id: 101,
                status: false,
                type: ['source'],
                filePath: {},
                cluster_id: 0,
                data: {
                    file: 42,
                    ghost_reason: true,
                    ghost_category: {},
                    ghost_classification: 99
                }
            });
            expect(nonStringRes.raw).toEqual({
                rawId: null,
                idState: 'NON_STRING',
                observedStatus: null,
                statusState: 'NON_STRING',
                observedType: null,
                typeState: 'NON_STRING',
                rawFilePath: null,
                filePathState: 'NON_STRING',
                rawDataFile: null,
                dataFileState: 'NON_STRING',
                observedClusterId: null,
                clusterIdState: 'NON_STRING',
                rawGhostReason: null,
                ghostReasonState: 'NON_STRING',
                rawGhostCategory: null,
                ghostCategoryState: 'NON_STRING',
                rawGhostClassification: null,
                ghostClassificationState: 'NON_STRING'
            });
        });
    });

    describe('R3: REAL_FILE candidate scope, disk non-verification, and pathConsistency states', () => {
        test('Observes ALL_PRESENT_MATCH, SINGLE_PATH_ONLY, PATH_MISMATCH, and NO_PATH_PRESENT accurately', () => {
            const matchRes = classifyRawNode({
                id: 'src/a.ts',
                status: 'confirmed',
                type: 'source',
                filePath: 'src/a.ts',
                data: { file: 'src/a.ts' }
            });
            expect(matchRes.observedCandidateKind).toBe('REAL_FILE');
            expect(matchRes.signalResolution).toBe('UNAMBIGUOUS');
            expect(matchRes.filesystemExistence).toBe('NOT_CHECKED');
            expect(matchRes.observation.derived.filesystemExistence).toBe('NOT_CHECKED');
            expect(matchRes.observation.derived.pathConsistency).toBe('ALL_PRESENT_MATCH');
            expect(matchRes.observation.derived.idEqualsFilePath).toBe(true);
            expect(matchRes.observation.derived.filePathEqualsDataFile).toBe(true);
            expect(matchRes.observation.derived.idEqualsDataFile).toBe(true);
            expect(matchRes.reasons).toContain('FILESYSTEM_EXISTENCE_UNCHECKED');
            expect(matchRes.reasons).not.toContain('PATH_FIELDS_MISMATCH');

            const mismatchRes = classifyRawNode({
                id: 'src/a.ts',
                status: 'confirmed',
                type: 'source',
                filePath: 'src/b.ts',
                data: { file: 'src/c.ts' }
            });
            expect(mismatchRes.observedCandidateKind).toBe('REAL_FILE');
            expect(mismatchRes.filesystemExistence).toBe('NOT_CHECKED');
            expect(mismatchRes.observation.derived.pathConsistency).toBe('PATH_MISMATCH');
            expect(mismatchRes.observation.derived.idEqualsFilePath).toBe(false);
            expect(mismatchRes.observation.derived.filePathEqualsDataFile).toBe(false);
            expect(mismatchRes.observation.derived.idEqualsDataFile).toBe(false);
            expect(mismatchRes.reasons).toContain('FILESYSTEM_EXISTENCE_UNCHECKED');
            expect(mismatchRes.reasons).toContain('PATH_FIELDS_MISMATCH');

            const singlePathObs = observeRawNodeAttributes({
                id: 'external://pkg',
                filePath: 'node_modules/pkg/index.js'
            });
            expect(singlePathObs.derived.pathConsistency).toBe('SINGLE_PATH_ONLY');
            expect(singlePathObs.derived.idEqualsFilePath).toBeNull();

            const noPathObs = observeRawNodeAttributes({
                id: 'ghost://missing.h'
            });
            expect(noPathObs.derived.pathConsistency).toBe('NO_PATH_PRESENT');
        });
    });

    describe('R4, R5, C1: 3-case signal resolution, fixed contradictions, and D3 policy separation', () => {
        test('Case 1: 0 candidate signals or invalid/unsupported id resolves to UNVERIFIED with INSUFFICIENT_SIGNAL', () => {
            const missingStatus = classifyRawNode({
                id: 'src/a.ts',
                status: undefined,
                type: 'source',
                filePath: 'src/a.ts'
            });
            expect(missingStatus.candidateKinds).toEqual([]);
            expect(missingStatus.observedCandidateKind).toBe('UNVERIFIED');
            expect(missingStatus.signalResolution).toBe('INSUFFICIENT_SIGNAL');
            expect(missingStatus.policyDecisionStatus).toBe('PENDING_D3_POLICY');
            expect(missingStatus.policyFinalizedKind).toBe('UNVERIFIED');

            const emptyStatus = classifyRawNode({
                id: 'src/a.ts',
                status: '',
                type: 'source',
                filePath: 'src/a.ts'
            });
            expect(emptyStatus.observation.raw.observedStatus).toBe('');
            expect(emptyStatus.observation.raw.statusState).toBe('EMPTY_STRING');
            expect(emptyStatus.observedCandidateKind).toBe('UNVERIFIED');
            expect(emptyStatus.signalResolution).toBe('INSUFFICIENT_SIGNAL');

            const unsupportedScheme = classifyRawNode({
                id: 'http://example.com/spec',
                status: 'ghost',
                type: 'documentation'
            });
            expect(unsupportedScheme.observation.derived.uriPrefix).toBe('OTHER_URI_SCHEME');
            expect(unsupportedScheme.observedCandidateKind).toBe('UNVERIFIED');
            expect(unsupportedScheme.signalResolution).toBe('INSUFFICIENT_SIGNAL');
            expect(unsupportedScheme.reasons).toContain('UNSUPPORTED_URI_SCHEME');
        });

        test('Case 2 & R5: Single candidate with missing auxiliary fields is UNAMBIGUOUS observation yet PENDING_D3_POLICY', () => {
            const extOnly = classifyRawNode({
                id: 'external://lodash',
                type: 'external',
                status: undefined,
                filePath: undefined
            });
            expect(extOnly.candidateKinds).toEqual(['EXCLUDED_EXTERNAL_PACKAGE']);
            expect(extOnly.signalResolution).toBe('UNAMBIGUOUS');
            expect(extOnly.observedCandidateKind).toBe('EXCLUDED_EXTERNAL_PACKAGE');
            expect(extOnly.policyDecisionStatus).toBe('PENDING_D3_POLICY');
            expect(extOnly.policyFinalizedKind).toBe('UNVERIFIED');

            const ghostUriOnly = classifyRawNode({
                id: 'ghost://cpp/missing.h',
                status: undefined,
                type: undefined
            });
            expect(ghostUriOnly.candidateKinds).toEqual(['EXCLUDED_GHOST']);
            expect(ghostUriOnly.signalResolution).toBe('UNAMBIGUOUS');
            expect(ghostUriOnly.observedCandidateKind).toBe('EXCLUDED_GHOST');
            expect(ghostUriOnly.policyDecisionStatus).toBe('PENDING_D3_POLICY');
            expect(ghostUriOnly.policyFinalizedKind).toBe('UNVERIFIED');
        });

        test('Case 3 & C1: Multi-signal conflict (external:// + status=ghost) and 2 explicit contradictions resolve to UNVERIFIED', () => {
            const multiSignal = classifyRawNode({
                id: 'external://androidx/core',
                status: 'ghost',
                type: 'external',
                filePath: 'external://androidx/core'
            });
            expect(multiSignal.observation.derived.uriPrefix).toBe('EXTERNAL_URI');
            expect(multiSignal.observation.raw.observedStatus).toBe('ghost');
            expect(multiSignal.candidateKinds).toEqual(['EXCLUDED_EXTERNAL_PACKAGE', 'EXCLUDED_GHOST']);
            expect(multiSignal.observedCandidateKind).toBe('UNVERIFIED');
            expect(multiSignal.signalResolution).toBe('AMBIGUOUS_MULTI_SIGNAL');
            expect(multiSignal.policyDecisionStatus).toBe('PENDING_D3_POLICY');
            expect(multiSignal.policyFinalizedKind).toBe('UNVERIFIED');
            expect(multiSignal.reasons).toContain('MULTI_SIGNAL_REQUIRES_D3_POLICY');

            const contraUri = classifyRawNode({
                id: 'ghost://foo.h',
                status: 'confirmed',
                type: 'source',
                filePath: 'ghost://foo.h'
            });
            expect(contraUri.observedCandidateKind).toBe('UNVERIFIED');
            expect(contraUri.signalResolution).toBe('CONTRADICTORY_SIGNALS');
            expect(contraUri.reasons).toContain('CONTRADICTION_GHOST_URI_WITH_CONFIRMED_STATUS');

            const contraType = classifyRawNode({
                id: 'src/weird.ts',
                status: 'confirmed',
                type: 'ghost',
                filePath: 'src/weird.ts'
            });
            expect(contraType.observedCandidateKind).toBe('UNVERIFIED');
            expect(contraType.signalResolution).toBe('CONTRADICTORY_SIGNALS');
            expect(contraType.reasons).toContain('CONTRADICTION_GHOST_TYPE_WITH_CONFIRMED_STATUS');
        });
    });

    describe('R6 & R7: No symbol over-inference and whitespace-only string handling', () => {
        test('R6: Missing paths without explicit type=symbol do not infer EXCLUDED_NON_FILE_SYMBOL', () => {
            const customNoPath = classifyRawNode({
                id: 'myNode',
                type: 'custom'
            });
            expect(customNoPath.candidateKinds).toEqual([]);
            expect(customNoPath.observedCandidateKind).toBe('UNVERIFIED');
            expect(customNoPath.signalResolution).toBe('INSUFFICIENT_SIGNAL');

            const explicitSymbol = classifyRawNode({
                id: 'MyClass',
                type: 'symbol'
            });
            expect(explicitSymbol.candidateKinds).toEqual(['EXCLUDED_NON_FILE_SYMBOL']);
            expect(explicitSymbol.observedCandidateKind).toBe('EXCLUDED_NON_FILE_SYMBOL');
            expect(explicitSymbol.signalResolution).toBe('UNAMBIGUOUS');
            expect(explicitSymbol.policyDecisionStatus).toBe('PENDING_D3_POLICY');
            expect(explicitSymbol.policyFinalizedKind).toBe('UNVERIFIED');
        });

        test('R7: Whitespace-only strings are preserved raw without trimming and excluded from derived path/metadata checks', () => {
            const wsRes = classifyRawNode({
                id: 'src/a.ts',
                status: 'confirmed',
                type: 'source',
                filePath: '   ',
                data: { file: '   ', ghost_reason: '   ' }
            });
            expect(wsRes.observation.raw.rawFilePath).toBe('   ');
            expect(wsRes.observation.raw.filePathState).toBe('STRING');
            expect(wsRes.observation.raw.rawDataFile).toBe('   ');
            expect(wsRes.observation.raw.rawGhostReason).toBe('   ');
            expect(wsRes.observation.raw.ghostReasonState).toBe('STRING');
            expect(wsRes.observation.derived.hasFilePath).toBe(false);
            expect(wsRes.observation.derived.hasDataFile).toBe(false);
            expect(wsRes.observation.derived.hasGhostMetadata).toBe(false);
            expect(wsRes.observedCandidateKind).toBe('UNVERIFIED');
            expect(wsRes.signalResolution).toBe('INSUFFICIENT_SIGNAL');

            const wsIdRes = classifyRawNode({
                id: '   ',
                status: 'confirmed',
                type: 'source',
                filePath: 'src/a.ts'
            });
            expect(wsIdRes.observation.raw.rawId).toBe('   ');
            expect(wsIdRes.observation.raw.idState).toBe('STRING');
            expect(wsIdRes.observation.derived.hasValidNonWhitespaceId).toBe(false);
            expect(wsIdRes.observation.derived.uriPrefix).toBe('MISSING_OR_INVALID');
            expect(wsIdRes.observedCandidateKind).toBe('UNVERIFIED');
            expect(wsIdRes.signalResolution).toBe('INSUFFICIENT_SIGNAL');

            const leadingSpacePath = observeRawNodeAttributes({
                id: 'src/a.ts',
                filePath: ' src/a.ts'
            });
            expect(leadingSpacePath.derived.idEqualsFilePath).toBe(false);
            expect(leadingSpacePath.derived.pathConsistency).toBe('PATH_MISMATCH');
        });
    });

    describe('C2, §3.2, Track 2A axes independence, determinism, and Unit 1 isolation', () => {
        test('§3.2: hasGhostMetadata is non-decisive and does not trigger EXCLUDED_GHOST candidate on its own', () => {
            const res = classifyRawNode({
                id: 'src/a.ts',
                status: 'confirmed',
                type: 'source',
                filePath: 'src/a.ts',
                data: { ghost_reason: 'stale_diagnostic_note' }
            });
            expect(res.observation.derived.hasGhostMetadata).toBe(true);
            expect(res.candidateKinds).toEqual(['REAL_FILE']);
            expect(res.observedCandidateKind).toBe('REAL_FILE');
            expect(res.policyDecisionStatus).toBe('PENDING_D3_POLICY');
            expect(res.policyFinalizedKind).toBe('UNVERIFIED');
        });

        test('Handles Track 2A patterns independently (other_ghost_status, documentation misfiled in doc_shelf, Windows paths, synthetics)', () => {
            const otherGhost = classifyRawNode({
                id: '/…/README.md',
                status: 'ghost',
                type: 'documentation',
                filePath: '/…/README.md',
                cluster_id: 'doc_shelf',
                data: { ghost_reason: 'UNRESOLVED_DOC_REF' }
            });
            expect(otherGhost.observation.derived.uriPrefix).toBe('NONE');
            expect(otherGhost.candidateKinds).toEqual(['EXCLUDED_GHOST']);
            expect(otherGhost.observedCandidateKind).toBe('EXCLUDED_GHOST');
            expect(otherGhost.signalResolution).toBe('UNAMBIGUOUS');

            const misfiledReportTs = classifyRawNode({
                id: 'src/vs/workbench/contrib/issue/browser/issueReporterService.ts',
                status: 'confirmed',
                type: 'documentation',
                filePath: 'src/vs/workbench/contrib/issue/browser/issueReporterService.ts',
                cluster_id: 'doc_shelf'
            });
            expect(misfiledReportTs.observation.raw.observedType).toBe('documentation');
            expect(misfiledReportTs.observation.raw.observedClusterId).toBe('doc_shelf');
            expect(misfiledReportTs.candidateKinds).toEqual(['REAL_FILE']);
            expect(misfiledReportTs.observedCandidateKind).toBe('REAL_FILE');

            const winPathObs = observeRawNodeAttributes({
                id: 'C:/repo/src/main.ts',
                status: 'confirmed',
                type: 'source',
                filePath: 'C:/repo/src/main.ts'
            });
            expect(winPathObs.derived.uriPrefix).toBe('NONE');
            expect(winPathObs.derived.rawUriScheme).toBeNull();

            const synth = classifyRawNode({
                id: 'AGGREGATE_folder_src',
                type: 'aggregate'
            });
            expect(synth.candidateKinds).toEqual(['EXCLUDED_SYNTHETIC']);
            expect(synth.observedCandidateKind).toBe('EXCLUDED_SYNTHETIC');
        });

        test('summarizeNodeClassifications is order-independent and preserves PENDING_D3_POLICY', () => {
            const batch: RawNodeObservationInput[] = [
                { id: 'src/a.ts', status: 'confirmed', type: 'source', filePath: 'src/a.ts' },
                { id: 'external://lodash', status: 'ghost', type: 'external', filePath: 'external://lodash' },
                { id: 'ghost://x.h', status: 'ghost', type: 'source', filePath: 'ghost://x.h' },
                { id: 'LAYERS.md', status: 'ghost', type: 'documentation', filePath: 'LAYERS.md' },
                { id: 'builtin://core', type: 'synthetic' },
                { id: 'SymA', type: 'symbol' }
            ];

            const forward = summarizeNodeClassifications(batch);
            const reversed = summarizeNodeClassifications([...batch].reverse());
            const rotated = summarizeNodeClassifications([batch[3], batch[5], batch[0], batch[4], batch[1], batch[2]]);

            expect(forward.totalNodes).toBe(6);
            expect(forward.policyDecisionStatus).toBe('PENDING_D3_POLICY');
            expect(reversed).toEqual(forward);
            expect(rotated).toEqual(forward);
            expect(forward.countsByObservedCandidateKind).toEqual({
                REAL_FILE: 1,
                EXCLUDED_GHOST: 2,
                EXCLUDED_EXTERNAL_PACKAGE: 0,
                EXCLUDED_SYNTHETIC: 1,
                EXCLUDED_NON_FILE_SYMBOL: 1,
                UNVERIFIED: 1
            });
            expect(forward.countsBySignalResolution).toEqual({
                UNAMBIGUOUS: 5,
                AMBIGUOUS_MULTI_SIGNAL: 1,
                CONTRADICTORY_SIGNALS: 0,
                INSUFFICIENT_SIGNAL: 0
            });
        });

        test('AxisANodeClassificationContract has zero imports and stays independent of Unit 1 and runtime I/O', () => {
            const contractPath = path.resolve(__dirname, '../core/analysis/AxisANodeClassificationContract.ts');
            const source = fs.readFileSync(contractPath, 'utf-8');
            expect(source).not.toMatch(/\bimport\b/);
            expect(source).not.toMatch(/\brequire\s*\(/);
            expect(source).not.toContain('AxisASemanticsContract');
        });
    });
});
