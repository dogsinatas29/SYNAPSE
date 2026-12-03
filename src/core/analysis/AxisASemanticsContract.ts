export function compareUtf16(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

export type InputPathFormat = 'UNC' | 'WIN_DRIVE_ABS' | 'POSIX_ABS' | 'RELATIVE';

export type PathExclusionReason =
    | 'EXCLUDED_UNSUPPORTED_UNC'
    | 'EXCLUDED_UNNORMALIZABLE_ABSOLUTE'
    | 'EXCLUDED_PATH_FORMAT_MISMATCH'
    | 'EXCLUDED_OUT_OF_WORKSPACE'
    | 'EXCLUDED_INVALID_PATH';

export type PathNormalizationResult =
    | { ok: true; normalizedPath: string; pathFormat: Exclude<InputPathFormat, 'UNC'> }
    | { ok: false; reason: PathExclusionReason };

interface ParsedAbsOrRelPath {
    format: Exclude<InputPathFormat, 'UNC'>;
    drive?: string;
    segments: string[];
}

type RawParseResult =
    | { ok: true; parsed: ParsedAbsOrRelPath }
    | { ok: false; reason: PathExclusionReason };

function normalizeSegmentsRelative(parts: string[]): { ok: true; segments: string[] } | { ok: false } {
    const stack: string[] = [];
    for (const seg of parts) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') {
            if (stack.length === 0) return { ok: false };
            stack.pop();
        } else {
            stack.push(seg);
        }
    }
    return { ok: true, segments: stack };
}

function parseRawPath(rawPath: string): RawParseResult {
    if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.includes('\0')) {
        return { ok: false, reason: 'EXCLUDED_INVALID_PATH' };
    }

    // 1. UNC check BEFORE any separator substitution
    if (rawPath.startsWith('\\\\') || rawPath.startsWith('//')) {
        return { ok: false, reason: 'EXCLUDED_UNSUPPORTED_UNC' };
    }

    // 2. Windows drive absolute path: C:\... or C:/...
    if (/^[A-Za-z]:[\\/]/.test(rawPath)) {
        const drive = rawPath[0].toUpperCase();
        const rest = rawPath.slice(2).replace(/\\/g, '/');
        const norm = normalizeSegmentsRelative(rest.split('/'));
        if (!norm.ok) {
            return { ok: false, reason: 'EXCLUDED_OUT_OF_WORKSPACE' };
        }
        return {
            ok: true,
            parsed: { format: 'WIN_DRIVE_ABS', drive, segments: norm.segments }
        };
    }

    // Reject drive-relative forms such as C:src\a.ts or bare C:
    if (/^[A-Za-z]:/.test(rawPath)) {
        return { ok: false, reason: 'EXCLUDED_INVALID_PATH' };
    }

    // 3. POSIX absolute path: /...
    if (rawPath.startsWith('/')) {
        if (rawPath.includes('\\')) {
            return { ok: false, reason: 'EXCLUDED_INVALID_PATH' };
        }
        const norm = normalizeSegmentsRelative(rawPath.split('/'));
        if (!norm.ok) {
            return { ok: false, reason: 'EXCLUDED_OUT_OF_WORKSPACE' };
        }
        return {
            ok: true,
            parsed: { format: 'POSIX_ABS', segments: norm.segments }
        };
    }

    // 4. Relative path
    const slashUnified = rawPath.replace(/\\/g, '/');
    const norm = normalizeSegmentsRelative(slashUnified.split('/'));
    if (!norm.ok) {
        return { ok: false, reason: 'EXCLUDED_OUT_OF_WORKSPACE' };
    }
    if (norm.segments.length === 0) {
        return { ok: false, reason: 'EXCLUDED_INVALID_PATH' };
    }
    return {
        ok: true,
        parsed: { format: 'RELATIVE', segments: norm.segments }
    };
}

/**
 * Platform-independent Stage 2 path normalization (Phase 2 Revision 2-6 contract).
 */
export function normalizeWorkspaceFilePath(rawPath: string, projectRoot?: string): PathNormalizationResult {
    const fileRes = parseRawPath(rawPath);
    if (!fileRes.ok) {
        return fileRes;
    }

    const fileParsed = fileRes.parsed;
    if (fileParsed.format === 'RELATIVE') {
        return {
            ok: true,
            normalizedPath: fileParsed.segments.join('/'),
            pathFormat: 'RELATIVE'
        };
    }

    if (typeof projectRoot !== 'string' || projectRoot.length === 0) {
        return { ok: false, reason: 'EXCLUDED_UNNORMALIZABLE_ABSOLUTE' };
    }

    const rootRes = parseRawPath(projectRoot);
    if (!rootRes.ok) {
        return {
            ok: false,
            reason: rootRes.reason === 'EXCLUDED_UNSUPPORTED_UNC'
                ? 'EXCLUDED_PATH_FORMAT_MISMATCH'
                : 'EXCLUDED_PATH_FORMAT_MISMATCH'
        };
    }

    const rootParsed = rootRes.parsed;
    if (rootParsed.format === 'RELATIVE' || rootParsed.format !== fileParsed.format) {
        return { ok: false, reason: 'EXCLUDED_PATH_FORMAT_MISMATCH' };
    }
    if (fileParsed.format === 'WIN_DRIVE_ABS' && rootParsed.drive !== fileParsed.drive) {
        return { ok: false, reason: 'EXCLUDED_PATH_FORMAT_MISMATCH' };
    }

    // Strict segment-boundary & strict UTF-16 case-sensitive equality check
    if (fileParsed.segments.length <= rootParsed.segments.length) {
        return { ok: false, reason: 'EXCLUDED_OUT_OF_WORKSPACE' };
    }
    for (let i = 0; i < rootParsed.segments.length; i++) {
        if (fileParsed.segments[i] !== rootParsed.segments[i]) {
            return { ok: false, reason: 'EXCLUDED_OUT_OF_WORKSPACE' };
        }
    }

    return {
        ok: true,
        normalizedPath: fileParsed.segments.slice(rootParsed.segments.length).join('/'),
        pathFormat: fileParsed.format
    };
}

export type CanonicalUnitKind = 'ROOT' | 'DIR';

export interface CanonicalUnitId {
    unitKind: CanonicalUnitKind;
    canonicalKey: string;
    displayId: string;
}

export type CanonicalUnitIdResult =
    | ({ ok: true } & CanonicalUnitId)
    | { ok: false; reason: 'INVALID_BOUNDARY_ID' };

/**
 * Canonicalizes a raw directory/boundary ID into 'root:' or 'dir:<relDir>' namespace.
 */
export function canonicalizeUnitId(rawDirId: string): CanonicalUnitIdResult {
    if (typeof rawDirId !== 'string' || rawDirId.includes('\0')) {
        return { ok: false, reason: 'INVALID_BOUNDARY_ID' };
    }

    if (rawDirId === '' || rawDirId === '.' || rawDirId === '/') {
        return {
            ok: true,
            unitKind: 'ROOT',
            canonicalKey: 'root:',
            displayId: '(project-root)'
        };
    }

    if (
        rawDirId.startsWith('\\\\') ||
        rawDirId.startsWith('//') ||
        /^[A-Za-z]:/.test(rawDirId) ||
        rawDirId.startsWith('/')
    ) {
        return { ok: false, reason: 'INVALID_BOUNDARY_ID' };
    }

    let s = rawDirId.replace(/\\/g, '/');
    while (s.startsWith('./')) {
        s = s.slice(2);
    }
    s = s.replace(/\/+/g, '/');
    while (s.endsWith('/')) {
        s = s.slice(0, -1);
    }

    if (s.length === 0 || s === '.' || s.startsWith('/')) {
        return { ok: false, reason: 'INVALID_BOUNDARY_ID' };
    }

    const segments = s.split('/');
    for (const seg of segments) {
        if (seg === '' || seg === '.' || seg === '..') {
            return { ok: false, reason: 'INVALID_BOUNDARY_ID' };
        }
    }

    return {
        ok: true,
        unitKind: 'DIR',
        canonicalKey: `dir:${s}`,
        displayId: s
    };
}

/**
 * Computes direct parent unit ID for a normalized relative file path.
 */
export function getDirectParentUnitId(normalizedRelFilePath: string): CanonicalUnitId {
    const lastSlash = normalizedRelFilePath.lastIndexOf('/');
    if (lastSlash <= 0) {
        return {
            unitKind: 'ROOT',
            canonicalKey: 'root:',
            displayId: '(project-root)'
        };
    }
    const dir = normalizedRelFilePath.slice(0, lastSlash);
    return {
        unitKind: 'DIR',
        canonicalKey: `dir:${dir}`,
        displayId: dir
    };
}

export type AnalysisUnitOrigin =
    | 'DIRECT_DIR_UNIT'
    | 'BOUNDARY_PARTITION'
    | 'UNPROMOTED_DIR_UNIT';

export interface AnalysisUnit {
    unitKind: CanonicalUnitKind;
    canonicalKey: string;
    displayId: string;
    unitOrigin: AnalysisUnitOrigin;
    memberPaths: string[];
}

export interface G1PartitionResult {
    status: 'VALID';
    units: AnalysisUnit[];
    fileToUnitKey: Map<string, string>;
    totalUniqueFiles: number;
    duplicateInputCount: number;
}

/**
 * G1: Disjoint partition of real workspace files by direct parent directory.
 */
export function partitionFilesG1(normalizedRelFiles: string[]): G1PartitionResult {
    const uniqueFiles = new Set<string>();
    let duplicateInputCount = 0;
    for (const filePath of normalizedRelFiles) {
        if (uniqueFiles.has(filePath)) {
            duplicateInputCount++;
        } else {
            uniqueFiles.add(filePath);
        }
    }

    const unitMap = new Map<string, AnalysisUnit>();
    const fileToUnitKey = new Map<string, string>();

    for (const filePath of uniqueFiles) {
        const unitId = getDirectParentUnitId(filePath);
        let unit = unitMap.get(unitId.canonicalKey);
        if (!unit) {
            unit = {
                unitKind: unitId.unitKind,
                canonicalKey: unitId.canonicalKey,
                displayId: unitId.displayId,
                unitOrigin: 'DIRECT_DIR_UNIT',
                memberPaths: []
            };
            unitMap.set(unitId.canonicalKey, unit);
        }
        unit.memberPaths.push(filePath);
        fileToUnitKey.set(filePath, unitId.canonicalKey);
    }

    const units = Array.from(unitMap.values()).sort((a, b) => compareUtf16(a.canonicalKey, b.canonicalKey));
    for (const unit of units) {
        unit.memberPaths.sort(compareUtf16);
    }

    return {
        status: 'VALID',
        units,
        fileToUnitKey,
        totalUniqueFiles: uniqueFiles.size,
        duplicateInputCount
    };
}

export interface G2BoundaryInput {
    id: string;
    members: string[];
}

export type G2ViolationCode =
    | 'BOUNDARY_ID_DUPLICATE'
    | 'BOUNDARY_MEMBER_INVALID'
    | 'BOUNDARY_MEMBER_OVERLAP'
    | 'PARTITION_ID_COLLISION';

export interface G2Violation {
    code: G2ViolationCode;
    detail?: string;
    overlapScope?: 'INTRA_BOUNDARY' | 'CROSS_BOUNDARY';
    boundaryId?: string;
    canonicalKey?: string;
    conflictingBoundaryKey?: string;
    memberPath?: string;
    normalizedMemberPath?: string;
}

export interface G2PartitionResult {
    status: 'VALID' | 'INVALID';
    violations: G2Violation[];
    units: AnalysisUnit[];
    fileToUnitKey: Map<string, string>;
    totalUniqueFiles: number;
    duplicateInputCount: number;
}

/**
 * G2: 4-Gate integrity validation and disjoint partition combining promoted boundaries + remaining direct-parent units.
 */
export function partitionFilesG2(
    normalizedRelFiles: string[],
    boundaryInputs: G2BoundaryInput[],
    projectRoot?: string
): G2PartitionResult {
    const realFileSet = new Set<string>();
    let duplicateInputCount = 0;
    for (const filePath of normalizedRelFiles) {
        if (realFileSet.has(filePath)) {
            duplicateInputCount++;
        } else {
            realFileSet.add(filePath);
        }
    }

    const violations: G2Violation[] = [];
    const seenBoundaryMap = new Map<string, CanonicalUnitId>();
    const canonicalBoundaries: Array<{ input: G2BoundaryInput; cid: CanonicalUnitId; isDuplicateId: boolean }> = [];

    // Gate 1: Canonicalize raw boundary ID & check BOUNDARY_ID_DUPLICATE
    for (const b of boundaryInputs) {
        const cid = canonicalizeUnitId(b.id);
        if (!cid.ok) {
            violations.push({
                code: 'BOUNDARY_MEMBER_INVALID',
                detail: 'INVALID_BOUNDARY_ID',
                boundaryId: b.id
            });
            continue;
        }
        if (seenBoundaryMap.has(cid.canonicalKey)) {
            violations.push({
                code: 'BOUNDARY_ID_DUPLICATE',
                boundaryId: b.id,
                canonicalKey: cid.canonicalKey
            });
            canonicalBoundaries.push({ input: b, cid, isDuplicateId: true });
            continue;
        }
        seenBoundaryMap.set(cid.canonicalKey, cid);
        canonicalBoundaries.push({ input: b, cid, isDuplicateId: false });
    }

    // Gate 2 & 3: Validate member paths against Stage 2 & P_real, then detect intra/cross overlap
    const globalMemberOwner = new Map<string, string>();
    const boundaryMembersByKey = new Map<string, string[]>();

    for (const { input: b, cid, isDuplicateId } of canonicalBoundaries) {
        const members = Array.isArray(b.members) ? b.members : [];
        const localSeen = new Set<string>();
        const cleanMembers: string[] = [];

        for (const rawMember of members) {
            const norm = normalizeWorkspaceFilePath(rawMember, projectRoot);
            if (!norm.ok) {
                violations.push({
                    code: 'BOUNDARY_MEMBER_INVALID',
                    detail: norm.reason,
                    boundaryId: b.id,
                    canonicalKey: cid.canonicalKey,
                    memberPath: rawMember
                });
                continue;
            }
            if (!realFileSet.has(norm.normalizedPath)) {
                violations.push({
                    code: 'BOUNDARY_MEMBER_INVALID',
                    detail: 'MEMBER_NOT_IN_REAL_FILES',
                    boundaryId: b.id,
                    canonicalKey: cid.canonicalKey,
                    memberPath: rawMember,
                    normalizedMemberPath: norm.normalizedPath
                });
                continue;
            }
            if (localSeen.has(norm.normalizedPath)) {
                violations.push({
                    code: 'BOUNDARY_MEMBER_OVERLAP',
                    overlapScope: 'INTRA_BOUNDARY',
                    boundaryId: b.id,
                    canonicalKey: cid.canonicalKey,
                    memberPath: rawMember,
                    normalizedMemberPath: norm.normalizedPath
                });
                continue;
            }
            localSeen.add(norm.normalizedPath);

            const prevOwner = globalMemberOwner.get(norm.normalizedPath);
            if (prevOwner !== undefined) {
                if (prevOwner !== cid.canonicalKey) {
                    violations.push({
                        code: 'BOUNDARY_MEMBER_OVERLAP',
                        overlapScope: 'CROSS_BOUNDARY',
                        boundaryId: b.id,
                        canonicalKey: cid.canonicalKey,
                        conflictingBoundaryKey: prevOwner,
                        memberPath: rawMember,
                        normalizedMemberPath: norm.normalizedPath
                    });
                }
                continue;
            }

            globalMemberOwner.set(norm.normalizedPath, cid.canonicalKey);
            if (!isDuplicateId) {
                cleanMembers.push(norm.normalizedPath);
            }
        }

        if (!isDuplicateId) {
            boundaryMembersByKey.set(cid.canonicalKey, cleanMembers);
        }
    }

    // Gate 4: PARTITION_ID_COLLISION between remaining direct-parent directories and promoted boundaries
    const collidedKeys = new Set<string>();
    for (const filePath of realFileSet) {
        if (globalMemberOwner.has(filePath)) continue;
        const parentUnit = getDirectParentUnitId(filePath);
        if (seenBoundaryMap.has(parentUnit.canonicalKey) && !collidedKeys.has(parentUnit.canonicalKey)) {
            collidedKeys.add(parentUnit.canonicalKey);
            violations.push({
                code: 'PARTITION_ID_COLLISION',
                canonicalKey: parentUnit.canonicalKey,
                memberPath: filePath
            });
        }
    }

    if (violations.length > 0) {
        return {
            status: 'INVALID',
            violations,
            units: [],
            fileToUnitKey: new Map(),
            totalUniqueFiles: realFileSet.size,
            duplicateInputCount
        };
    }

    const unitMap = new Map<string, AnalysisUnit>();
    const fileToUnitKey = new Map<string, string>();

    for (const { cid, isDuplicateId } of canonicalBoundaries) {
        if (isDuplicateId) continue;
        const cleanMembers = boundaryMembersByKey.get(cid.canonicalKey) || [];
        unitMap.set(cid.canonicalKey, {
            unitKind: cid.unitKind,
            canonicalKey: cid.canonicalKey,
            displayId: cid.displayId,
            unitOrigin: 'BOUNDARY_PARTITION',
            memberPaths: [...cleanMembers]
        });
        for (const m of cleanMembers) {
            fileToUnitKey.set(m, cid.canonicalKey);
        }
    }

    for (const filePath of realFileSet) {
        if (globalMemberOwner.has(filePath)) continue;
        const parentUnit = getDirectParentUnitId(filePath);
        let unit = unitMap.get(parentUnit.canonicalKey);
        if (!unit) {
            unit = {
                unitKind: parentUnit.unitKind,
                canonicalKey: parentUnit.canonicalKey,
                displayId: parentUnit.displayId,
                unitOrigin: 'UNPROMOTED_DIR_UNIT',
                memberPaths: []
            };
            unitMap.set(parentUnit.canonicalKey, unit);
        }
        unit.memberPaths.push(filePath);
        fileToUnitKey.set(filePath, parentUnit.canonicalKey);
    }

    const units = Array.from(unitMap.values()).sort((a, b) => compareUtf16(a.canonicalKey, b.canonicalKey));
    for (const unit of units) {
        unit.memberPaths.sort(compareUtf16);
    }

    return {
        status: 'VALID',
        violations: [],
        units,
        fileToUnitKey,
        totalUniqueFiles: realFileSet.size,
        duplicateInputCount
    };
}
