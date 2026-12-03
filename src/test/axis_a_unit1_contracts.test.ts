import {
    normalizeWorkspaceFilePath,
    canonicalizeUnitId,
    getDirectParentUnitId,
    partitionFilesG1,
    partitionFilesG2
} from '../core/analysis/AxisASemanticsContract';

describe('Axis A Phase 3 Unit 1 — Pure Semantics & Path Partition Contracts', () => {
    describe('Stage 2 Platform-Independent Path Normalization', () => {
        test('UNC paths (\\\\, //, \\\\?\\, \\\\.\\) are rejected before separator substitution', () => {
            expect(normalizeWorkspaceFilePath('\\\\server\\share\\repo\\src\\main.ts', 'C:\\repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_UNSUPPORTED_UNC'
            });
            expect(normalizeWorkspaceFilePath('//server/share/repo/src/main.ts', '/repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_UNSUPPORTED_UNC'
            });
            expect(normalizeWorkspaceFilePath('\\\\?\\C:\\repo\\src\\main.ts', 'C:\\repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_UNSUPPORTED_UNC'
            });
            expect(normalizeWorkspaceFilePath('\\\\.\\pipe\\test', '/repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_UNSUPPORTED_UNC'
            });
        });

        test('Windows drive paths: upper-cases drive letter only and compares segments case-sensitively', () => {
            expect(normalizeWorkspaceFilePath('c:\\repo\\src\\main.ts', 'C:\\repo')).toEqual({
                ok: true,
                normalizedPath: 'src/main.ts',
                pathFormat: 'WIN_DRIVE_ABS'
            });
            // Strict segment case comparison: Repo !== repo
            expect(normalizeWorkspaceFilePath('C:\\Repo\\src\\a.ts', 'C:\\repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_OUT_OF_WORKSPACE'
            });
            // Drive mismatch: D: vs C:
            expect(normalizeWorkspaceFilePath('D:\\repo\\src\\a.ts', 'C:\\repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_PATH_FORMAT_MISMATCH'
            });
            // Drive-relative C:src\a.ts rejected
            expect(normalizeWorkspaceFilePath('C:src\\a.ts', 'C:\\repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_INVALID_PATH'
            });
            // Segment escape above drive root
            expect(normalizeWorkspaceFilePath('C:\\..\\a.ts', 'C:\\repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_OUT_OF_WORKSPACE'
            });
        });

        test('POSIX absolute paths: enforces segment boundaries, missing root, format mismatch, and invalid slashes', () => {
            expect(normalizeWorkspaceFilePath('/home/user/repo/src/a.ts', '/home/user/repo')).toEqual({
                ok: true,
                normalizedPath: 'src/a.ts',
                pathFormat: 'POSIX_ABS'
            });
            // /repo2 must NOT match /repo
            expect(normalizeWorkspaceFilePath('/home/user/repo2/a.ts', '/home/user/repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_OUT_OF_WORKSPACE'
            });
            // Exact projectRoot path is not a file inside projectRoot
            expect(normalizeWorkspaceFilePath('/home/user/repo', '/home/user/repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_OUT_OF_WORKSPACE'
            });
            // Missing projectRoot
            expect(normalizeWorkspaceFilePath('/home/user/repo/src/a.ts')).toEqual({
                ok: false,
                reason: 'EXCLUDED_UNNORMALIZABLE_ABSOLUTE'
            });
            // Mixed format POSIX file vs Win projectRoot
            expect(normalizeWorkspaceFilePath('/home/user/repo/src/a.ts', 'C:\\repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_PATH_FORMAT_MISMATCH'
            });
            // Backslash inside POSIX absolute path
            expect(normalizeWorkspaceFilePath('/home/user\\repo/a.ts', '/home/user/repo')).toEqual({
                ok: false,
                reason: 'EXCLUDED_INVALID_PATH'
            });
        });

        test('Relative paths: ./ is normalized rather than excluded, and ../ escape is rejected', () => {
            expect(normalizeWorkspaceFilePath('./src/foo.ts')).toEqual({
                ok: true,
                normalizedPath: 'src/foo.ts',
                pathFormat: 'RELATIVE'
            });
            expect(normalizeWorkspaceFilePath('src\\a\\..\\b.ts')).toEqual({
                ok: true,
                normalizedPath: 'src/b.ts',
                pathFormat: 'RELATIVE'
            });
            expect(normalizeWorkspaceFilePath('../escape.ts')).toEqual({
                ok: false,
                reason: 'EXCLUDED_OUT_OF_WORKSPACE'
            });
            expect(normalizeWorkspaceFilePath('')).toEqual({ ok: false, reason: 'EXCLUDED_INVALID_PATH' });
            expect(normalizeWorkspaceFilePath('.')).toEqual({ ok: false, reason: 'EXCLUDED_INVALID_PATH' });
            expect(normalizeWorkspaceFilePath('./')).toEqual({ ok: false, reason: 'EXCLUDED_INVALID_PATH' });
        });
    });

    describe('Canonical Unit ID (root: vs dir: namespace)', () => {
        test('Maps root tokens to root: and normalizes equivalent relative directory strings', () => {
            expect(canonicalizeUnitId('')).toEqual({
                ok: true,
                unitKind: 'ROOT',
                canonicalKey: 'root:',
                displayId: '(project-root)'
            });
            expect(canonicalizeUnitId('.')).toEqual({
                ok: true,
                unitKind: 'ROOT',
                canonicalKey: 'root:',
                displayId: '(project-root)'
            });
            expect(canonicalizeUnitId('/')).toEqual({
                ok: true,
                unitKind: 'ROOT',
                canonicalKey: 'root:',
                displayId: '(project-root)'
            });

            const expectedFoo = {
                ok: true,
                unitKind: 'DIR',
                canonicalKey: 'dir:src/foo',
                displayId: 'src/foo'
            };
            expect(canonicalizeUnitId('src/foo')).toEqual(expectedFoo);
            expect(canonicalizeUnitId('src/foo/')).toEqual(expectedFoo);
            expect(canonicalizeUnitId('./src//foo/')).toEqual(expectedFoo);
            expect(canonicalizeUnitId('src\\foo\\')).toEqual(expectedFoo);
        });

        test('Prevents collision between project root and literal "(project-root)" folder', () => {
            const rootId = canonicalizeUnitId('');
            const literalFolder = canonicalizeUnitId('(project-root)');
            expect(rootId).toEqual({
                ok: true,
                unitKind: 'ROOT',
                canonicalKey: 'root:',
                displayId: '(project-root)'
            });
            expect(literalFolder).toEqual({
                ok: true,
                unitKind: 'DIR',
                canonicalKey: 'dir:(project-root)',
                displayId: '(project-root)'
            });
            if (rootId.ok && literalFolder.ok) {
                expect(rootId.canonicalKey).not.toBe(literalFolder.canonicalKey);
            }
        });

        test('Rejects non-canonical, escaping, absolute, or UNC boundary IDs', () => {
            for (const bad of ['../escape', 'src/../a', '/abs/path', 'C:\\repo', '\\\\server\\share', '//server/share', './']) {
                expect(canonicalizeUnitId(bad)).toEqual({
                    ok: false,
                    reason: 'INVALID_BOUNDARY_ID'
                });
            }
        });

        test('getDirectParentUnitId assigns root files and nested files cleanly', () => {
            expect(getDirectParentUnitId('Makefile').canonicalKey).toBe('root:');
            expect(getDirectParentUnitId('include/linux/iio/adc.h')).toEqual({
                unitKind: 'DIR',
                canonicalKey: 'dir:include/linux/iio',
                displayId: 'include/linux/iio'
            });
            expect(getDirectParentUnitId('(project-root)/entry.ts')).toEqual({
                unitKind: 'DIR',
                canonicalKey: 'dir:(project-root)',
                displayId: '(project-root)'
            });
        });
    });

    describe('G1 Disjoint File Partition', () => {
        test('Assigns every unique file to exactly one direct-parent unit in deterministic UTF-16 order', () => {
            const files = [
                'include/linux/iio/b.h',
                'Makefile',
                '(project-root)/local.ts',
                'include/linux/iio/a.h',
                'Makefile' // duplicate input
            ];
            const res = partitionFilesG1(files);
            expect(res.status).toBe('VALID');
            expect(res.totalUniqueFiles).toBe(4);
            expect(res.duplicateInputCount).toBe(1);
            expect(res.fileToUnitKey.size).toBe(4);
            expect(res.units.map(u => [u.canonicalKey, u.unitOrigin, u.memberPaths])).toEqual([
                ['dir:(project-root)', 'DIRECT_DIR_UNIT', ['(project-root)/local.ts']],
                ['dir:include/linux/iio', 'DIRECT_DIR_UNIT', ['include/linux/iio/a.h', 'include/linux/iio/b.h']],
                ['root:', 'DIRECT_DIR_UNIT', ['Makefile']]
            ]);
        });
    });

    describe('G2 4-Gate Integrity Validation & Disjoint Partition', () => {
        test('Produces valid disjoint partition when all 4 gates pass, including normalizing raw/absolute boundary members', () => {
            const realFiles = [
                'Makefile',
                'src/core/a.ts',
                'src/core/sub/b.ts',
                'include/linux/iio/adc.h',
                'Makefile' // duplicate normalizedRelFiles count = 1
            ];
            const res = partitionFilesG2(
                realFiles,
                [
                    {
                        id: 'src/core/', // trailing slash normalized
                        members: ['./src/core/a.ts', '/repo/src/core/sub/b.ts']
                    }
                ],
                '/repo'
            );

            expect(res.status).toBe('VALID');
            expect(res.violations).toEqual([]);
            expect(res.totalUniqueFiles).toBe(4);
            expect(res.duplicateInputCount).toBe(1);
            expect(res.fileToUnitKey.size).toBe(4);
            expect(res.units.map(u => [u.canonicalKey, u.unitOrigin, u.memberPaths])).toEqual([
                ['dir:include/linux/iio', 'UNPROMOTED_DIR_UNIT', ['include/linux/iio/adc.h']],
                ['dir:src/core', 'BOUNDARY_PARTITION', ['src/core/a.ts', 'src/core/sub/b.ts']],
                ['root:', 'UNPROMOTED_DIR_UNIT', ['Makefile']]
            ]);
        });

        test('Records invalid raw boundary ID under official BOUNDARY_MEMBER_INVALID with INVALID_BOUNDARY_ID detail and blocks partition', () => {
            const res = partitionFilesG2(
                ['src/a.ts'],
                [{ id: '../escape', members: ['src/a.ts'] }]
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.violations).toContainEqual({
                code: 'BOUNDARY_MEMBER_INVALID',
                detail: 'INVALID_BOUNDARY_ID',
                boundaryId: '../escape'
            });
        });

        test('Detects BOUNDARY_ID_DUPLICATE across equivalent forms (src/foo vs src/foo/)', () => {
            const res = partitionFilesG2(
                ['src/foo/a.ts', 'src/foo/b.ts'],
                [
                    { id: 'src/foo', members: ['src/foo/a.ts'] },
                    { id: 'src/foo/', members: ['src/foo/b.ts'] }
                ]
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.violations).toContainEqual({
                code: 'BOUNDARY_ID_DUPLICATE',
                boundaryId: 'src/foo/',
                canonicalKey: 'dir:src/foo'
            });
        });

        test('Detects BOUNDARY_MEMBER_INVALID for missing real file, UNC member, and out-of-workspace member', () => {
            const res = partitionFilesG2(
                ['src/a.ts'],
                [
                    {
                        id: 'src',
                        members: ['src/a.ts', 'ghost://cpp/missing.h', '\\\\server\\share\\x.ts', '/other/repo/y.ts']
                    }
                ],
                '/repo'
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.violations.map(v => [v.code, v.detail])).toEqual([
                ['BOUNDARY_MEMBER_INVALID', 'MEMBER_NOT_IN_REAL_FILES'],
                ['BOUNDARY_MEMBER_INVALID', 'EXCLUDED_UNSUPPORTED_UNC'],
                ['BOUNDARY_MEMBER_INVALID', 'EXCLUDED_OUT_OF_WORKSPACE']
            ]);
        });

        test('Detects both INTRA_BOUNDARY and CROSS_BOUNDARY BOUNDARY_MEMBER_OVERLAP without incrementing duplicateInputCount', () => {
            const res = partitionFilesG2(
                ['src/a.ts', 'src/b.ts'],
                [
                    { id: 'b1', members: ['src/a.ts', './src/a.ts'] }, // intra overlap after Stage 2 normalization
                    { id: 'b2', members: ['src/a.ts', 'src/b.ts'] }    // cross overlap
                ]
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.duplicateInputCount).toBe(0);
            expect(res.violations).toContainEqual(
                expect.objectContaining({
                    code: 'BOUNDARY_MEMBER_OVERLAP',
                    overlapScope: 'INTRA_BOUNDARY',
                    canonicalKey: 'dir:b1',
                    normalizedMemberPath: 'src/a.ts'
                })
            );
            expect(res.violations).toContainEqual(
                expect.objectContaining({
                    code: 'BOUNDARY_MEMBER_OVERLAP',
                    overlapScope: 'CROSS_BOUNDARY',
                    canonicalKey: 'dir:b2',
                    conflictingBoundaryKey: 'dir:b1',
                    normalizedMemberPath: 'src/a.ts'
                })
            );
        });

        test('Detects PARTITION_ID_COLLISION when remaining file direct parent matches a promoted boundary ID', () => {
            const res = partitionFilesG2(
                ['src/foo/a.ts', 'src/foo/b.ts'],
                [{ id: 'src/foo', members: ['src/foo/a.ts'] }] // src/foo/b.ts remains in V_rem with dir:src/foo
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.violations).toEqual([
                {
                    code: 'PARTITION_ID_COLLISION',
                    canonicalKey: 'dir:src/foo',
                    memberPath: 'src/foo/b.ts'
                }
            ]);
        });

        test('Duplicate boundary ID runs Gate 2/3, suppresses same-canonical-ID CROSS_BOUNDARY, and catches 3rd-boundary CROSS_BOUNDARY (A -> A\' -> B)', () => {
            const res = partitionFilesG2(
                ['src/foo/a.ts', 'src/foo/b.ts', 'src/foo/c.ts'],
                [
                    { id: 'src/foo', members: ['src/foo/a.ts'] },
                    { id: 'src/foo/', members: ['src/foo/a.ts', 'src/foo/b.ts', 'ghost://missing.h', './src/foo/b.ts'] },
                    { id: 'src/bar', members: ['src/foo/b.ts'] }
                ]
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.violations).toContainEqual({
                code: 'BOUNDARY_ID_DUPLICATE',
                boundaryId: 'src/foo/',
                canonicalKey: 'dir:src/foo'
            });
            expect(res.violations).toContainEqual(
                expect.objectContaining({
                    code: 'BOUNDARY_MEMBER_INVALID',
                    detail: 'MEMBER_NOT_IN_REAL_FILES',
                    boundaryId: 'src/foo/',
                    memberPath: 'ghost://missing.h'
                })
            );
            expect(res.violations).toContainEqual(
                expect.objectContaining({
                    code: 'BOUNDARY_MEMBER_OVERLAP',
                    overlapScope: 'INTRA_BOUNDARY',
                    boundaryId: 'src/foo/',
                    normalizedMemberPath: 'src/foo/b.ts'
                })
            );
            expect(res.violations).toContainEqual(
                expect.objectContaining({
                    code: 'BOUNDARY_MEMBER_OVERLAP',
                    overlapScope: 'CROSS_BOUNDARY',
                    boundaryId: 'src/bar',
                    canonicalKey: 'dir:src/bar',
                    conflictingBoundaryKey: 'dir:src/foo',
                    normalizedMemberPath: 'src/foo/b.ts'
                })
            );
            expect(res.violations.filter(v => v.code === 'PARTITION_ID_COLLISION')).toEqual([
                {
                    code: 'PARTITION_ID_COLLISION',
                    canonicalKey: 'dir:src/foo',
                    memberPath: 'src/foo/c.ts'
                }
            ]);
            expect(
                res.violations.filter(
                    v =>
                        v.code === 'BOUNDARY_MEMBER_OVERLAP' &&
                        v.overlapScope === 'CROSS_BOUNDARY' &&
                        v.canonicalKey === 'dir:src/foo' &&
                        v.conflictingBoundaryKey === 'dir:src/foo'
                )
            ).toEqual([]);
        });

        test('Reverse order (B -> A -> A\') catches CROSS_BOUNDARY on duplicate boundary entry A\'', () => {
            const res = partitionFilesG2(
                ['src/foo/a.ts', 'src/foo/b.ts'],
                [
                    { id: 'src/bar', members: ['src/foo/b.ts'] },
                    { id: 'src/foo', members: ['src/foo/a.ts'] },
                    { id: 'src/foo/', members: ['src/foo/b.ts'] }
                ]
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.violations).toContainEqual({
                code: 'BOUNDARY_ID_DUPLICATE',
                boundaryId: 'src/foo/',
                canonicalKey: 'dir:src/foo'
            });
            expect(res.violations).toContainEqual(
                expect.objectContaining({
                    code: 'BOUNDARY_MEMBER_OVERLAP',
                    overlapScope: 'CROSS_BOUNDARY',
                    boundaryId: 'src/foo/',
                    canonicalKey: 'dir:src/foo',
                    conflictingBoundaryKey: 'dir:src/bar',
                    normalizedMemberPath: 'src/foo/b.ts'
                })
            );
        });

        test('Duplicate boundary ID claiming remaining files does not emit spurious Gate 4 PARTITION_ID_COLLISION', () => {
            const res = partitionFilesG2(
                ['src/foo/a.ts', 'src/foo/b.ts'],
                [
                    { id: 'src/foo', members: ['src/foo/a.ts'] },
                    { id: 'src/foo/', members: ['src/foo/b.ts'] }
                ]
            );
            expect(res.status).toBe('INVALID');
            expect(res.units).toEqual([]);
            expect(res.violations).toEqual([
                {
                    code: 'BOUNDARY_ID_DUPLICATE',
                    boundaryId: 'src/foo/',
                    canonicalKey: 'dir:src/foo'
                }
            ]);
        });
    });
});
