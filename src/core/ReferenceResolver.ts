import * as path from 'path';
import { SymbolIndex } from './SymbolIndex';
import { ReferenceWithSource } from './GhostPolicy';
import { EdgeProvenance } from '../types/schema';
import { BuildMetadataAdapter } from './build/BuildMetadataAdapter';
import { JsPackageScope, PyPackageScope, pyImportToDistAliases } from './build/BuildMetadataTypes';
import { P0GateAccounting, makeBalanceCheck } from './GraphCoverageLedger';
import { EdgeBuilder } from './EdgeBuilder';
import { normalizePath } from './NodeBuilder';

export type ResolutionKind = 'direct' | 'basename' | 'symbol_index' | 'unresolved' | 'broadcast' | 'stdlib' | 'resolved_external';

const GO_STDLIB_PREFIXES = new Set([
    'archive', 'bufio', 'builtin', 'bytes', 'cmp', 'compress', 'container', 'context', 'crypto',
    'database', 'debug', 'embed', 'encoding', 'errors', 'expvar', 'flag', 'fmt', 'go', 'hash',
    'html', 'image', 'index', 'io', 'iter', 'log', 'maps', 'math', 'mime', 'net', 'os', 'path',
    'plugin', 'reflect', 'regexp', 'runtime', 'slices', 'sort', 'strconv', 'strings', 'structs',
    'sync', 'syscall', 'testing', 'text', 'time', 'unicode', 'unique', 'unsafe', 'weak'
]);

function isGoStdlib(importPath: string): boolean {
    const firstSegment = importPath.split('/')[0];
    return GO_STDLIB_PREFIXES.has(firstSegment);
}

const hasOwn = (o: any, k: string): boolean => Boolean(o && Object.prototype.hasOwnProperty.call(o, k));

export function classifyCallSiteEvidence(ref: any): {
    callSiteEvidenceStatus: string;
    csCount: number | null;
    csTupleLayoutOk: boolean;
    allCallSitesVerifiedExec: boolean | null;
    rawProvenance: any;
    sourceParseStatus: string | null;
} {
    const rawProvenance = (ref && ref.provenance) ? ref.provenance : null;
    const sourceParseStatus = (ref && typeof ref._sourceParseStatus === 'string') ? ref._sourceParseStatus : null;
    const isFuncCallProv = rawProvenance === 'FUNCTION_CALL' || rawProvenance === EdgeProvenance.FUNCTION_CALL;
    if (
        !isFuncCallProv ||
        !hasOwn(ref, '_csCount') ||
        !hasOwn(ref, '_csOff0') ||
        !hasOwn(ref, '_csBr0') ||
        !hasOwn(ref, '_csFlg0') ||
        !hasOwn(ref, '_csMore') ||
        !hasOwn(ref, '_allCallSitesVerifiedExec')
    ) {
        return {
            callSiteEvidenceStatus: 'CALLSITE_EVIDENCE_MISSING',
            csCount: null,
            csTupleLayoutOk: false,
            allCallSitesVerifiedExec: null,
            rawProvenance,
            sourceParseStatus
        };
    }

    const validCount = typeof ref._csCount === 'number' && Number.isInteger(ref._csCount) && ref._csCount >= 0;
    const validExecBool = typeof ref._allCallSitesVerifiedExec === 'boolean';
    let csTupleLayoutOk = false;
    if (validCount && validExecBool) {
        if (ref._csCount === 0) {
            csTupleLayoutOk = (
                ref._csOff0 === 0 &&
                ref._csBr0 === 0 &&
                ref._csFlg0 === 0 &&
                ref._csMore === null &&
                ref._allCallSitesVerifiedExec === false
            );
        } else if (ref._csCount === 1) {
            csTupleLayoutOk = (
                Number.isInteger(ref._csOff0) &&
                ref._csOff0 >= 0 &&
                Number.isInteger(ref._csBr0) &&
                Number.isInteger(ref._csFlg0) &&
                ref._csMore === null
            );
        } else {
            if (
                Number.isInteger(ref._csOff0) &&
                ref._csOff0 >= 0 &&
                Number.isInteger(ref._csBr0) &&
                Number.isInteger(ref._csFlg0) &&
                Array.isArray(ref._csMore) &&
                ref._csMore.length === (ref._csCount - 1) * 3
            ) {
                let prevOff = ref._csOff0;
                let ok = true;
                for (let k = 1; k < ref._csCount; k++) {
                    const base = (k - 1) * 3;
                    const off = ref._csMore[base];
                    const br = ref._csMore[base + 1];
                    const flg = ref._csMore[base + 2];
                    if (
                        !Number.isInteger(off) ||
                        off <= prevOff ||
                        !Number.isInteger(br) ||
                        !Number.isInteger(flg)
                    ) {
                        ok = false;
                        break;
                    }
                    prevOff = off;
                }
                csTupleLayoutOk = ok;
            }
        }
    }

    if (sourceParseStatus !== 'FULL' || !validCount || !validExecBool || !csTupleLayoutOk) {
        return {
            callSiteEvidenceStatus: 'CALLSITE_SCAN_INCOMPLETE',
            csCount: validCount ? ref._csCount : null,
            csTupleLayoutOk: false,
            allCallSitesVerifiedExec: validExecBool ? ref._allCallSitesVerifiedExec : null,
            rawProvenance,
            sourceParseStatus
        };
    }

    if (ref._csCount === 0) {
        return {
            callSiteEvidenceStatus: 'CALLSITE_COUNT_INVARIANT_VIOLATION_ZERO',
            csCount: 0,
            csTupleLayoutOk: true,
            allCallSitesVerifiedExec: false,
            rawProvenance,
            sourceParseStatus
        };
    }

    return {
        callSiteEvidenceStatus: 'CALLSITE_SCAN_COMPLETE_NONZERO',
        csCount: ref._csCount,
        csTupleLayoutOk: true,
        allCallSitesVerifiedExec: ref._allCallSitesVerifiedExec,
        rawProvenance,
        sourceParseStatus
    };
}

export interface ResolvedReference {
    sourceId: string;
    targetId: string;
    resolutionKind: ResolutionKind;
    candidateCount?: number;
    originalTarget: string;
    referenceType: string;
    fullPath?: string;
    provenance?: any;
    [key: string]: any;
}

export class ReferenceResolver {
    public static resolve(
        validReferences: ReferenceWithSource[],
        existingNodeIds: ReadonlySet<string>,
        symbolIndex: SymbolIndex,
        projectRoot?: string
    ): ResolvedReference[] {
        return ReferenceResolver.resolveWithAccounting(validReferences, existingNodeIds, symbolIndex, projectRoot).resolvedReferences;
    }

    public static resolveWithAccounting(
        validReferences: ReferenceWithSource[],
        existingNodeIds: ReadonlySet<string>,
        symbolIndex: SymbolIndex,
        projectRoot?: string
    ): { resolvedReferences: ResolvedReference[]; accounting: P0GateAccounting } {
        const result: ResolvedReference[] = [];
        const droppedByReason: Record<string, number> = {
            invalidRelativePath: 0,
            garbageOrSingleChar: 0,
            cMacroCall: 0,
            cDslCall: 0,
            cUnresolvedCall: 0
        };
        let transformedCount = 0;
        let createdExtraCount = 0;
        console.error('[REFERENCE_RESOLVER_ENTER] validReferences=', validReferences.length);

        const inputSamples: string[] = [];
        for (let i = 0; i < Math.min(100, validReferences.length); i++) {
            const v = validReferences[i];
            inputSamples.push(`source=${v.sourceFilePath} | target=${v.ref.target} | type=${v.ref.type || (v.ref as any).provenance || 'unknown'}`);
        }
        console.error(`\n[REFERENCE_INPUT_SAMPLE] Total Inputs: ${validReferences.length}\n  ${inputSamples.join('\n  ')}\n`);

        const auditStats = {
            totalFunctionCalls: 0,
            resolvedBySymbolIndex: 0,
            macroClassified: 0,
            dslClassified: 0,
            unresolved: 0,
            dropped: 0
        };
        const resolvedSymbolsFreq = new Map<string, number>();

        type Language = 'Go' | 'C/C++' | 'Rust' | 'Other';
        const getLanguage = (p: string): Language => {
            if (p.endsWith('.go')) return 'Go';
            if (p.endsWith('.c') || p.endsWith('.h') || p.endsWith('.cpp') || p.endsWith('.hpp')) return 'C/C++';
            if (p.endsWith('.rs')) return 'Rust';
            return 'Other';
        };

        const resStats: Record<Language, Record<string, number>> = {
            'Go': { direct: 0, basename: 0, symbol_index: 0, broadcast: 0, unresolved: 0 },
            'C/C++': { direct: 0, basename: 0, symbol_index: 0, broadcast: 0, unresolved: 0 },
            'Rust': { direct: 0, basename: 0, symbol_index: 0, broadcast: 0, unresolved: 0 },
            'Other': { direct: 0, basename: 0, symbol_index: 0, broadcast: 0, unresolved: 0 }
        };

        const stemMap = new Map<string, string>();
        const packageMap = new Map<string, string[]>();

        for (const id of existingNodeIds) {
            const nodeStem = path.basename(id, path.extname(id)).toLowerCase();
            if (!stemMap.has(nodeStem)) {
                stemMap.set(nodeStem, id);
            }
            if (id.endsWith('.go')) {
                const dir = path.dirname(id).replace(/\\/g, '/');
                if (!packageMap.has(dir)) {
                    packageMap.set(dir, []);
                }
                packageMap.get(dir)!.push(id);
            }
        }

        console.error(`[TRACE-4-PACKAGEMAP-DUMP] Total packageMap keys: ${packageMap.size}`);
        for (const dir of packageMap.keys()) {
            if (dir.endsWith('schema') || dir.endsWith('runtime') || dir.endsWith('labels') || dir.endsWith('metav1') || dir.endsWith('serializer')) {
                console.error(`[TRACE-4-PACKAGEMAP-KEY] ${dir}`);
            }
        }

        const buildMetadata = BuildMetadataAdapter.collect(projectRoot, existingNodeIds);
        const { rustCrateMap, rustExternalPackages, jsLocalPackages, jsPackageScopes, pyPackageScopes } = buildMetadata;

        // [P2-TU] Pre-pass: register direct .c/.cpp/.cc -> .c/.cpp/.cc INCLUDE offsets into SymbolIndex BEFORE CALL resolution
        const isImplPath = (fp: string): boolean => {
            if (!fp) return false;
            const l = fp.toLowerCase();
            return l.endsWith('.c') || l.endsWith('.cpp') || l.endsWith('.cc');
        };
        if (symbolIndex && typeof (symbolIndex as any).registerDirectImplInclude === 'function') {
            for (const { sourceFilePath, ref } of validReferences) {
                const refAny = ref as any;
                if (!isImplPath(sourceFilePath) || ref.type !== 'dependency' || refAny.provenance !== EdgeProvenance.INCLUDE_DIRECTIVE) {
                    continue;
                }
                let tgt = ref.target || '';
                if (!tgt) continue;
                const isRel = tgt.startsWith('./') || tgt.startsWith('../') || tgt === '.' || tgt === '..';
                if (isRel) {
                    tgt = path.join(path.dirname(sourceFilePath), tgt).replace(/\\/g, '/');
                    if (tgt === '.' || tgt === '..') continue;
                }
                let directMatched: string | null = existingNodeIds.has(tgt) ? tgt : null;
                if (!directMatched && projectRoot && ref.fullPath && path.isAbsolute(ref.fullPath)) {
                    const relP = path.relative(projectRoot, ref.fullPath).replace(/\\/g, '/');
                    if (existingNodeIds.has(relP)) directMatched = relP;
                }
                if (!directMatched) {
                    if (tgt.startsWith('./')) tgt = tgt.substring(2);
                    if (isImplPath(tgt)) {
                        if (!tgt.includes('/')) {
                            const localFb = path.join(path.dirname(sourceFilePath), tgt).replace(/\\/g, '/');
                            if (existingNodeIds.has(localFb)) directMatched = localFb;
                        }
                        if (!directMatched) {
                            const suffix = '/' + tgt;
                            let candMatch: string | null = null;
                            let candCount = 0;
                            for (const exId of existingNodeIds) {
                                if (exId.endsWith(suffix) || exId === tgt) {
                                    if (!candMatch) candMatch = exId;
                                    else { candMatch = null; break; }
                                    candCount++;
                                }
                            }
                            if (candMatch && candCount === 1) directMatched = candMatch;
                        }
                    }
                }
                if (directMatched && isImplPath(directMatched) && typeof refAny._p2tuIncludeOffset === 'number') {
                    symbolIndex.registerDirectImplInclude(sourceFilePath, directMatched, {
                        includeDirectiveOffset: refAny._p2tuIncludeOffset,
                        branchPath: refAny._p2tuIncludeBranchPath || '',
                        inUnknownScope: Boolean(refAny._p2tuIncludeInUnknown),
                        scopeCorrupted: Boolean(refAny._p2tuIncludeCorrupted)
                    });
                }
            }
        }

        for (const { sourceFilePath, ref } of validReferences) {
            const refAny = ref as any;
            let lookupMeta: any = null;
            let targetNodeId = ref.target;

            const isRelativePath = targetNodeId.startsWith('./') || targetNodeId.startsWith('../') || targetNodeId === '.' || targetNodeId === '..';
            if (isRelativePath) {
                targetNodeId = path.join(path.dirname(sourceFilePath), targetNodeId).replace(/\\/g, '/');
                if (targetNodeId === '.' || targetNodeId === '..') {
                    console.warn(`[ReferenceResolver] Skipping invalid relative path resolution: ${ref.target} from ${sourceFilePath}`);
                    droppedByReason.invalidRelativePath++;
                    continue;
                }
            }

            const originalTarget = targetNodeId;
            let resolutionKind: ResolutionKind = 'direct';

            if (originalTarget.includes('nav_map_builder_2d.h') || originalTarget.includes('pcfutil.c') || originalTarget.includes('parseZipCentralDirectory') || originalTarget.includes('sanitize') || originalTarget.includes('rpc.h') || originalTarget.includes('android/api-level.h')) {
                console.error(`[TRACE-TARGET-EXTRACTED] Target: ${originalTarget} extracted from Source: ${sourceFilePath}. Type: ${ref.type}, Provenance: ${refAny.provenance}`);
            }

            if (!existingNodeIds.has(targetNodeId)) {
                const isCppTraceTarget = targetNodeId.includes('nav_map_builder_2d.h') || targetNodeId.includes('pcfutil.c') || targetNodeId.includes('parseZipCentralDirectory') || targetNodeId.includes('sanitize') || targetNodeId.includes('rpc.h') || targetNodeId.includes('android/api-level.h');
                if (isCppTraceTarget) {
                    console.error(`[TRACE-GHOST] REF: ${targetNodeId}, fullPath: ${ref.fullPath || 'undefined'}, projectRoot: ${projectRoot || 'undefined'}`);
                }

                if (projectRoot && ref.fullPath && path.isAbsolute(ref.fullPath)) {
                    const relPath = path.relative(projectRoot, ref.fullPath).replace(/\\/g, '/');
                    if (isCppTraceTarget) console.error(`[TRACE-GHOST] relPath: ${relPath}, existsInNodeIds: ${existingNodeIds.has(relPath)}`);

                    if (!relPath.startsWith('../') && relPath !== '..') {
                        targetNodeId = relPath;
                        if (existingNodeIds.has(relPath)) {
                            resolutionKind = 'direct';
                            if (isCppTraceTarget) console.error(`[TRACE-GHOST] SUCCESS: targetNodeId=${targetNodeId}`);
                        }
                    } else if (existingNodeIds.has(relPath)) {
                        targetNodeId = relPath;
                        resolutionKind = 'direct';
                    }
                }

                if (!existingNodeIds.has(targetNodeId)) {
                    if (isCppTraceTarget) console.error(`[TRACE-GHOST] Still not resolved. proceeding to alias/ext/symbol index.`);
                    if (targetNodeId.startsWith('vs/')) {
                        targetNodeId = 'src/' + targetNodeId;
                    }

                    let foundExt = false;
                    if (!existingNodeIds.has(targetNodeId)) {
                        if (refAny.isStdAngleInclude !== true) {
                            const exts = ['.ts', '.js', '/index.ts', '/index.js', '.tsx', '.jsx'];
                            for (const ext of exts) {
                                if (existingNodeIds.has(targetNodeId + ext)) {
                                    targetNodeId = targetNodeId + ext;
                                    foundExt = true;
                                    break;
                                }
                            }
                        }
                    } else {
                        foundExt = true;
                    }

                    if (!foundExt) {
                        let resolvedPath: string | undefined;
                        const isCppSource =
                            sourceFilePath.endsWith('.c') || sourceFilePath.endsWith('.h') ||
                            sourceFilePath.endsWith('.cc') || sourceFilePath.endsWith('.cpp') ||
                            sourceFilePath.endsWith('.hpp') || sourceFilePath.endsWith('.inc') ||
                            sourceFilePath.endsWith('.inl') || sourceFilePath.endsWith('.hh');
                        const isCppIncludeDirective =
                            isCppSource &&
                            ref.type === 'dependency' &&
                            refAny.provenance === EdgeProvenance.INCLUDE_DIRECTIVE;
                        const isRustIncludeImport =
                            sourceFilePath.endsWith('.rs') &&
                            ref.type === 'dependency' &&
                            (refAny.provenance === EdgeProvenance.DYNAMIC_IMPORT || !refAny.provenance);
                        const isPythonModuleImport =
                            sourceFilePath.endsWith('.py') &&
                            (ref.type === 'dependency' || ref.type === 'reference' || ref.type === 'db_query') &&
                            !refAny.provenance;
                        const isShellIncludeImport =
                            sourceFilePath.endsWith('.sh') &&
                            ref.type === 'dependency' &&
                            !refAny.provenance;
                        const isConfigIncludeImport =
                            (sourceFilePath.endsWith('.yaml') || sourceFilePath.endsWith('.yml') ||
                             sourceFilePath.endsWith('.json') || sourceFilePath.endsWith('.toml')) &&
                            ref.type === 'dependency' &&
                            !refAny.provenance;
                        const isJsTsModulePath =
                            (sourceFilePath.endsWith('.ts') || sourceFilePath.endsWith('.js') ||
                             sourceFilePath.endsWith('.tsx') || sourceFilePath.endsWith('.jsx')) &&
                            (ref.type === 'dependency' || ref.type === 'api_call' || ref.type === 'db_query');
                        const isModulePath =
                            isJsTsModulePath ||
                            isCppIncludeDirective ||
                            isRustIncludeImport ||
                            isPythonModuleImport ||
                            isShellIncludeImport ||
                            isConfigIncludeImport;

                        if (!isModulePath) {
                            const isFunctionCall = refAny.provenance === 'FUNCTION_CALL' || refAny.provenance === EdgeProvenance.FUNCTION_CALL;
                            lookupMeta = {
                                isVerifiedStaticWinner: false,
                                resolutionSource: null,
                                staticWinRecord: null,
                                targetDefTag: null,
                                globalCandidateCount: 0,
                                winnerUniquenessMode: 'NONE',
                                isUniqueWinner: false,
                                passedL2Hdr1: false,
                                targetWeakAliasStatus: 'NONE',
                                targetWeakAliasEvidence: null,
                                targetDefConditionality: null,
                                targetDefCondReason: null
                            };
                            resolvedPath = symbolIndex.lookupSymbol(
                                targetNodeId,
                                isFunctionCall
                                    ? { sourceFilePath, allowedKinds: ['function'], ref, metaOut: lookupMeta }
                                    : { sourceFilePath, ref, metaOut: lookupMeta }
                            );
                        }

                        if (resolvedPath) {
                            targetNodeId = resolvedPath;
                            resolutionKind = 'symbol_index';
                            if (refAny.provenance === 'FUNCTION_CALL' || refAny.provenance === EdgeProvenance.FUNCTION_CALL) {
                                auditStats.resolvedBySymbolIndex++;
                                resolvedSymbolsFreq.set(originalTarget, (resolvedSymbolsFreq.get(originalTarget) || 0) + 1);
                            }
                        } else {
                            if (targetNodeId.startsWith('./')) {
                                targetNodeId = targetNodeId.substring(2);
                            }
                            const isCppHeader = targetNodeId.endsWith('.h') || targetNodeId.endsWith('.hpp') || targetNodeId.endsWith('.inc') || targetNodeId.endsWith('.c') || targetNodeId.endsWith('.cpp') || targetNodeId.endsWith('.cc') || targetNodeId.endsWith('.hh') || targetNodeId.endsWith('.inl');
                            if (isCppHeader) {
                                let localMatched = false;
                                if (!targetNodeId.includes('/')) {
                                    const localFallback = path.join(path.dirname(sourceFilePath), targetNodeId).replace(/\\/g, '/');
                                    if (existingNodeIds.has(localFallback)) {
                                        targetNodeId = localFallback;
                                        resolutionKind = 'direct';
                                        localMatched = true;
                                    }
                                }

                                if (!localMatched) {
                                    const suffix = '/' + targetNodeId;
                                    let match: string | undefined;
                                    let candidates = 0;
                                    for (const existingId of existingNodeIds) {
                                        if (existingId.endsWith(suffix) || existingId === targetNodeId) {
                                            if (!match) match = existingId;
                                            else { match = undefined; break; }
                                            candidates++;
                                        }
                                    }
                                    if (match && candidates === 1) {
                                        targetNodeId = match;
                                        resolutionKind = 'direct';
                                    } else {
                                        resolutionKind = 'unresolved';
                                    }
                                }
                            } else if (sourceFilePath.endsWith('.rs')) {
                                const isModDecl = refAny.provenance === EdgeProvenance.DYNAMIC_IMPORT;
                                let resolvedDirectTarget: string | null = null;

                                if (isModDecl) {
                                    const srcDir = path.dirname(sourceFilePath).replace(/\\/g, '/');
                                    const fileStem = path.basename(sourceFilePath, '.rs');
                                    const validCandidates: string[] = [];

                                    if (fileStem === 'mod' || fileStem === 'lib' || fileStem === 'main') {
                                        const c1 = path.join(srcDir, targetNodeId + '.rs').replace(/\\/g, '/');
                                        const c2 = path.join(srcDir, targetNodeId, 'mod.rs').replace(/\\/g, '/');
                                        if (existingNodeIds.has(c1)) validCandidates.push(c1);
                                        if (existingNodeIds.has(c2)) validCandidates.push(c2);
                                    } else {
                                        const cSub1 = path.join(srcDir, fileStem, targetNodeId + '.rs').replace(/\\/g, '/');
                                        const cSub2 = path.join(srcDir, fileStem, targetNodeId, 'mod.rs').replace(/\\/g, '/');
                                        if (existingNodeIds.has(cSub1)) validCandidates.push(cSub1);
                                        if (existingNodeIds.has(cSub2)) validCandidates.push(cSub2);

                                        if (validCandidates.length === 0) {
                                            const cSib1 = path.join(srcDir, targetNodeId + '.rs').replace(/\\/g, '/');
                                            const cSib2 = path.join(srcDir, targetNodeId, 'mod.rs').replace(/\\/g, '/');
                                            if (existingNodeIds.has(cSib1)) validCandidates.push(cSib1);
                                            if (existingNodeIds.has(cSib2)) validCandidates.push(cSib2);
                                        }
                                    }

                                    if (validCandidates.length === 1) {
                                        resolvedDirectTarget = validCandidates[0];
                                    }
                                }

                                if (resolvedDirectTarget) {
                                    targetNodeId = resolvedDirectTarget;
                                    resolutionKind = 'direct';
                                } else {
                                    const entryNode = rustCrateMap.get(targetNodeId);
                                    if (entryNode && existingNodeIds.has(entryNode)) {
                                        targetNodeId = entryNode;
                                        resolutionKind = 'direct';
                                    } else if (rustExternalPackages.has(targetNodeId)) {
                                        resolutionKind = 'resolved_external';
                                    } else {
                                        resolutionKind = 'unresolved';
                                    }
                                }
                            } else if (sourceFilePath.endsWith('.ts') || sourceFilePath.endsWith('.tsx') || sourceFilePath.endsWith('.js') || sourceFilePath.endsWith('.jsx')) {
                                const localEntry = jsLocalPackages.get(targetNodeId);
                                if (localEntry && existingNodeIds.has(localEntry)) {
                                    targetNodeId = localEntry;
                                    resolutionKind = 'direct';
                                } else {
                                    const normSource = sourceFilePath.replace(/\\/g, '/');
                                    let matchedScope: JsPackageScope | null = null;
                                    for (const sc of jsPackageScopes) {
                                        if (sc.dirRel === '.' || normSource === sc.dirRel || normSource.startsWith(sc.dirRel + '/')) {
                                            matchedScope = sc;
                                            break;
                                        }
                                    }

                                    const rootPkg = targetNodeId.startsWith('@')
                                        ? targetNodeId.split('/').slice(0, 2).join('/')
                                        : targetNodeId.split('/')[0];

                                    const nodeBuiltins = new Set([
                                        'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console',
                                        'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain',
                                        'events', 'fs', 'http', 'http2', 'https', 'inspector', 'module', 'net',
                                        'os', 'path', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline',
                                        'repl', 'stream', 'string_decoder', 'timers', 'tls', 'trace_events', 'tty',
                                        'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib'
                                    ]);

                                    if (targetNodeId.startsWith('node:') || nodeBuiltins.has(rootPkg)) {
                                        resolutionKind = 'stdlib';
                                    } else if (matchedScope && (matchedScope.externalPackages.has(targetNodeId) || matchedScope.externalPackages.has(rootPkg))) {
                                        resolutionKind = 'resolved_external';
                                    } else {
                                        resolutionKind = 'unresolved';
                                    }
                                }
                            } else if (sourceFilePath.endsWith('.java') || sourceFilePath.endsWith('.kt') || sourceFilePath.endsWith('.kts')) {
                                const pkgPath = ref.fullPath || targetNodeId;
                                if (
                                    pkgPath.startsWith('java.') ||
                                    pkgPath.startsWith('javax.') ||
                                    pkgPath.startsWith('kotlin.') ||
                                    pkgPath.startsWith('kotlinx.') ||
                                    pkgPath.startsWith('android.') ||
                                    pkgPath.startsWith('dalvik.')
                                ) {
                                    resolutionKind = 'stdlib';
                                } else if (pkgPath.includes('.') && refAny.provenance !== 'FUNCTION_CALL') {
                                    targetNodeId = pkgPath.replace(/\./g, '/');
                                    resolutionKind = 'resolved_external';
                                } else {
                                    resolutionKind = 'unresolved';
                                }
                            } else if (sourceFilePath.endsWith('.py')) {
                                const srcDir = path.dirname(sourceFilePath).replace(/\\/g, '/');
                                const localCand1 = (srcDir === '.' ? targetNodeId : srcDir + '/' + targetNodeId) + '.py';
                                const localCand2 = (srcDir === '.' ? targetNodeId : srcDir + '/' + targetNodeId) + '/__init__.py';
                                const rootCand1 = targetNodeId + '.py';
                                const rootCand2 = targetNodeId + '/__init__.py';

                                if (existingNodeIds.has(localCand1)) {
                                    targetNodeId = localCand1;
                                    resolutionKind = 'direct';
                                } else if (existingNodeIds.has(localCand2)) {
                                    targetNodeId = localCand2;
                                    resolutionKind = 'direct';
                                } else if (existingNodeIds.has(rootCand1)) {
                                    targetNodeId = rootCand1;
                                    resolutionKind = 'direct';
                                } else if (existingNodeIds.has(rootCand2)) {
                                    targetNodeId = rootCand2;
                                    resolutionKind = 'direct';
                                } else {
                                    const normSource = sourceFilePath.replace(/\\/g, '/');
                                    let matchedScope: PyPackageScope | null = null;
                                    for (const sc of pyPackageScopes) {
                                        if (sc.dirRel === '.' || normSource === sc.dirRel || normSource.startsWith(sc.dirRel + '/')) {
                                            matchedScope = sc;
                                            break;
                                        }
                                    }

                                    const rawLower = targetNodeId.toLowerCase();
                                    const normalizedImport = rawLower.replace(/[-_.]+/g, '-');
                                    const mappedDistName = pyImportToDistAliases[rawLower] || normalizedImport;

                                    if (matchedScope && (matchedScope.externalPackages.has(normalizedImport) || matchedScope.externalPackages.has(mappedDistName))) {
                                        resolutionKind = 'resolved_external';
                                    } else {
                                        resolutionKind = 'unresolved';
                                    }
                                }
                            } else {
                                resolutionKind = 'unresolved';
                            }
                        }
                    }
                }
            }

            if (resolutionKind === 'symbol_index' && !existingNodeIds.has(targetNodeId)) {
                resolutionKind = 'unresolved';
            } else if (resolutionKind === 'direct' && !existingNodeIds.has(targetNodeId)) {
                resolutionKind = 'unresolved';
            }

            if (resolutionKind === 'unresolved' && !targetNodeId.includes('/')) {
                const isCppHeader = targetNodeId.endsWith('.h') || targetNodeId.endsWith('.hpp') || targetNodeId.endsWith('.inc') || targetNodeId.endsWith('.c') || targetNodeId.endsWith('.cpp') || targetNodeId.endsWith('.cc');
                if (isCppHeader) {
                    const cStdlibHeaders = new Set([
                        'assert.h', 'complex.h', 'ctype.h', 'errno.h', 'fenv.h', 'float.h',
                        'inttypes.h', 'iso646.h', 'limits.h', 'locale.h', 'math.h', 'setjmp.h',
                        'signal.h', 'stdarg.h', 'stdbool.h', 'stddef.h', 'stdint.h', 'stdio.h',
                        'stdlib.h', 'string.h', 'tgmath.h', 'time.h', 'wchar.h', 'wctype.h',
                        'malloc.h', 'memory.h', 'windows.h', 'unistd.h', 'fcntl.h', 'pthread.h',
                        'dlfcn.h', 'omp.h', 'dirent.h', 'strings.h', 'syslog.h', 'utime.h', 'alloca.h'
                    ]);
                    if (cStdlibHeaders.has(targetNodeId)) {
                        resolutionKind = 'stdlib';
                    } else {
                        targetNodeId = path.posix.join(path.dirname(sourceFilePath), targetNodeId);
                        if (targetNodeId === '.' || targetNodeId === '..') {
                            targetNodeId = originalTarget;
                        }
                    }
                }
            }

            if (refAny.isStdAngleInclude === true && resolutionKind === 'unresolved') {
                resolutionKind = 'stdlib';
            }

            if (sourceFilePath.endsWith('.go') && resolutionKind === 'unresolved') {
                if (isGoStdlib(originalTarget)) {
                    resolutionKind = 'stdlib';
                }
            }

            let broadcastCandidates: string[] = [];
            const isTraceTarget = sourceFilePath.endsWith('.go') && (
                originalTarget.includes('schema') ||
                originalTarget.includes('serializer') ||
                originalTarget.includes('runtime') ||
                originalTarget.includes('labels') ||
                originalTarget.includes('metav1') ||
                originalTarget.includes('protoimpl')
            );

            if (isTraceTarget) {
                console.error(`\n[TRACE-2-RESOLVER-IN] Source: ${sourceFilePath}`);
                console.error(`[TRACE-2-RESOLVER-IN] Target: ${originalTarget}, Type: ${ref.type || refAny.provenance}`);
            }

            if (sourceFilePath.endsWith('.go') && resolutionKind === 'unresolved') {
                const targetSuffix = '/' + targetNodeId;
                let bestPkgDir = '';

                for (const pkgDir of packageMap.keys()) {
                    if (pkgDir.endsWith(targetSuffix) || pkgDir === targetNodeId) {
                        bestPkgDir = pkgDir;
                        break;
                    }
                    if (pkgDir !== '.' && targetSuffix.endsWith('/' + pkgDir)) {
                        if (pkgDir.length > bestPkgDir.length) {
                            bestPkgDir = pkgDir;
                        }
                    }
                }

                let matchedPkgDir = '';
                if (bestPkgDir) {
                    const files = packageMap.get(bestPkgDir)!;
                    broadcastCandidates = files;
                    resolutionKind = 'broadcast';
                    matchedPkgDir = bestPkgDir;
                    if (files.length > 50) {
                        console.warn(`[Broadcast Warning] package=${bestPkgDir} files=${files.length}`);
                    }
                } else {
                    const firstSeg = originalTarget.split('/')[0];
                    if (!originalTarget.startsWith('.')) {
                        if (!firstSeg.includes('.')) {
                            resolutionKind = 'stdlib';
                        } else {
                            resolutionKind = 'resolved_external';
                        }
                    }
                }

                if (isTraceTarget) {
                    if (resolutionKind === 'broadcast') {
                        console.error(`[TRACE-3-BROADCAST] Matched Directory: ${matchedPkgDir}, File Count: ${broadcastCandidates.length}`);
                    } else {
                        console.error(`[TRACE-3-BROADCAST-FAIL] Import: ${originalTarget}`);
                        console.error(`[TRACE-3-BROADCAST-FAIL] Suffix: ${targetSuffix}`);
                        console.error(`[TRACE-3-BROADCAST-FAIL] Candidate Count: 0`);
                        const suffixStr = targetSuffix.replace('/', '');
                        const nearbyKeys = Array.from(packageMap.keys()).filter(k => k.includes(suffixStr)).slice(0, 5);
                        const randomKeys = Array.from(packageMap.keys()).slice(0, 3);
                        console.error(`[TRACE-3-BROADCAST-FAIL] Nearby Keys: ${nearbyKeys.length > 0 ? nearbyKeys.join(', ') : 'NONE'}`);
                        console.error(`[TRACE-3-BROADCAST-FAIL] Sample Keys: ${randomKeys.join(', ')}`);
                    }
                }
            }

            if (isTraceTarget) {
                console.error(`[TRACE-3-RESOLVER-OUT] Target: ${originalTarget} -> ResolutionKind: ${resolutionKind}`);
            }

            let finalProvenance = refAny.provenance;

            const isExemptVerifiedStatic =
                resolutionKind === 'symbol_index' &&
                Boolean(
                    lookupMeta &&
                    lookupMeta.isVerifiedStaticWinner === true &&
                    lookupMeta.resolutionSource === 'L1_TU_STATIC_WINNER'
                );

            if (refAny.provenance === 'FUNCTION_CALL' || refAny.provenance === EdgeProvenance.FUNCTION_CALL) {
                auditStats.totalFunctionCalls++;
                const name = originalTarget;
                const garbageKeywords = new Set([
                    'void', 'int', 'char', 'unsigned', 'long', 'short', 'struct', 'union', 'enum',
                    'const', 'volatile', 'static', 'extern', 'inline', 'bool', 'size_t', 'ssize_t',
                    'u8', 'u16', 'u32', 'u64', 's8', 's16', 's32', 's64', '__u8', '__u16', '__u32', '__u64',
                    'defined', 'Copyright', 'c', 'C', 's', 'S', 'i', 'j', 'k', 'n', 'v', 'ptr', 'p'
                ]);
                const dslKeywords = [
                    'list_for_each', 'container_of', 'guard', 'DEFINE_', 'DECLARE_',
                    'FOR_EACH', 'for_each', 'offsetof'
                ];

                if (garbageKeywords.has(name) || (!isExemptVerifiedStatic && name.length === 1)) {
                    auditStats.dropped++;
                    droppedByReason.garbageOrSingleChar++;
                    continue;
                } else if (!isExemptVerifiedStatic && name === name.toUpperCase()) {
                    finalProvenance = 'MACRO_CALL';
                    auditStats.macroClassified++;
                    if (sourceFilePath.endsWith('.c') || sourceFilePath.endsWith('.h') || sourceFilePath.endsWith('.cpp') || sourceFilePath.endsWith('.hpp') || sourceFilePath.endsWith('.cc')) {
                        auditStats.dropped++;
                        droppedByReason.cMacroCall++;
                        continue;
                    }
                } else if (!isExemptVerifiedStatic && dslKeywords.some(prefix => name.startsWith(prefix) || name.includes(prefix))) {
                    finalProvenance = 'DSL_CALL';
                    auditStats.dslClassified++;
                    if (sourceFilePath.endsWith('.c') || sourceFilePath.endsWith('.h') || sourceFilePath.endsWith('.cpp') || sourceFilePath.endsWith('.hpp') || sourceFilePath.endsWith('.cc')) {
                        auditStats.dropped++;
                        droppedByReason.cDslCall++;
                        continue;
                    }
                } else if (resolutionKind !== 'unresolved') {
                    finalProvenance = 'VERIFIED_FUNCTION_CALL';
                } else {
                    finalProvenance = 'UNRESOLVED_CALL';
                    auditStats.unresolved++;
                    if (sourceFilePath.endsWith('.c') || sourceFilePath.endsWith('.h') || sourceFilePath.endsWith('.cpp') || sourceFilePath.endsWith('.hpp') || sourceFilePath.endsWith('.cc')) {
                        auditStats.dropped++;
                        droppedByReason.cUnresolvedCall++;
                        continue;
                    }
                }
            }

            if (resolutionKind === 'unresolved') {
                // [PONTYAIL-FIX] Removed 3.2M console.log I/O bomb that caused 7-hour Linux scan
            }

            const lang = getLanguage(sourceFilePath);
            resStats[lang][resolutionKind] = (resStats[lang][resolutionKind] || 0) + 1;

            transformedCount++;
            const csEv = classifyCallSiteEvidence(ref);

            if (resolutionKind === 'broadcast' && broadcastCandidates.length > 0) {
                createdExtraCount += (broadcastCandidates.length - 1);
                for (const bTarget of broadcastCandidates) {
                    result.push({
                        sourceId: sourceFilePath,
                        targetId: bTarget,
                        resolutionKind: 'broadcast',
                        candidateCount: broadcastCandidates.length,
                        originalTarget,
                        referenceType: ref.type,
                        fullPath: ref.fullPath,
                        provenance: finalProvenance,
                        originRefId: refAny.originRefId ?? null,
                        deliveryKind: refAny._deliveryKind || 'ORIGIN_REF_ID_ABSENT',
                        callSiteEvidenceStatus: csEv.callSiteEvidenceStatus,
                        csCount: csEv.csCount,
                        csTupleLayoutOk: csEv.csTupleLayoutOk,
                        allCallSitesVerifiedExec: csEv.allCallSitesVerifiedExec,
                        rawProvenance: csEv.rawProvenance,
                        sourceParseStatus: csEv.sourceParseStatus,
                        resolutionSource: 'BROADCAST_MULTI_TARGET',
                        targetDefTag: null,
                        globalCandidateCount: broadcastCandidates.length,
                        winnerUniquenessMode: 'NONE',
                        isUniqueWinner: false,
                        passedL2Hdr1: false,
                        staticEdgeKey: null,
                        staticEdgeKeyStatus: null,
                        staticCandEventId: null,
                        staticValidBuckets: null
                    });
                }
            } else {
                const useSymMeta = Boolean(resolutionKind === 'symbol_index' && lookupMeta);
                const adoptedRef: ResolvedReference = {
                    sourceId: sourceFilePath,
                    targetId: targetNodeId,
                    resolutionKind,
                    candidateCount: 1,
                    originalTarget,
                    referenceType: ref.type,
                    fullPath: ref.fullPath,
                    provenance: finalProvenance,
                    originRefId: refAny.originRefId ?? null,
                    deliveryKind: refAny._deliveryKind || 'ORIGIN_REF_ID_ABSENT',
                    callSiteEvidenceStatus: csEv.callSiteEvidenceStatus,
                    csCount: csEv.csCount,
                    csTupleLayoutOk: csEv.csTupleLayoutOk,
                    allCallSitesVerifiedExec: csEv.allCallSitesVerifiedExec,
                    rawProvenance: csEv.rawProvenance,
                    sourceParseStatus: csEv.sourceParseStatus,
                    resolutionSource: useSymMeta ? lookupMeta.resolutionSource : null,
                    targetDefTag: useSymMeta ? lookupMeta.targetDefTag : null,
                    globalCandidateCount: useSymMeta ? (typeof lookupMeta.globalCandidateCount === 'number' ? lookupMeta.globalCandidateCount : 0) : 0,
                    winnerUniquenessMode: useSymMeta ? (lookupMeta.winnerUniquenessMode || 'NONE') : 'NONE',
                    isUniqueWinner: Boolean(useSymMeta && lookupMeta.isUniqueWinner === true),
                    passedL2Hdr1: Boolean(useSymMeta && lookupMeta.passedL2Hdr1 === true),
                    targetWeakAliasStatus: useSymMeta ? (lookupMeta.targetWeakAliasStatus || 'NONE') : 'NONE',
                    targetWeakAliasEvidence: useSymMeta ? (lookupMeta.targetWeakAliasEvidence || null) : null,
                    targetDefConditionality: useSymMeta ? (lookupMeta.targetDefConditionality || null) : null,
                    targetDefCondReason: useSymMeta ? (lookupMeta.targetDefCondReason || null) : null,
                    staticEdgeKey: null,
                    staticEdgeKeyStatus: null,
                    staticCandEventId: null,
                    staticValidBuckets: null
                };
                if (isExemptVerifiedStatic && lookupMeta && lookupMeta.staticWinRecord && symbolIndex && typeof symbolIndex.recordAdoptedStaticWinningEdge === 'function') {
                    const srcId = adoptedRef.sourceId;
                    const tgtId = adoptedRef.targetId;
                    const mappedType = (EdgeBuilder as any).mapEdgeType(adoptedRef.referenceType);
                    const hasValidNodes = Boolean(
                        srcId && tgtId &&
                        existingNodeIds.has(srcId) &&
                        existingNodeIds.has(tgtId) &&
                        normalizePath(srcId) === srcId &&
                        normalizePath(tgtId) === tgtId
                    );
                    const hasValidType = Boolean(mappedType && mappedType !== 'UNKNOWN');
                    const edgeKeyVal = (hasValidNodes && hasValidType) ? `${srcId}::${tgtId}::${mappedType}` : null;
                    const edgeKeyStatusVal = (hasValidNodes && hasValidType) ? 'VERIFIED' : 'UNVERIFIED';
                    const validBucketsCopy = Array.isArray(lookupMeta.staticWinRecord.contributingValidBucketSet)
                        ? lookupMeta.staticWinRecord.contributingValidBucketSet.slice()
                        : null;
                    adoptedRef.staticEdgeKey = edgeKeyVal;
                    adoptedRef.staticEdgeKeyStatus = edgeKeyStatusVal;
                    adoptedRef.staticCandEventId = lookupMeta.staticWinRecord.candEventId ?? null;
                    adoptedRef.staticValidBuckets = validBucketsCopy;
                    symbolIndex.recordAdoptedStaticWinningEdge({
                        ...lookupMeta.staticWinRecord,
                        edgeKey: edgeKeyVal,
                        edgeKeyStatus: edgeKeyStatusVal,
                        sourceId: (hasValidNodes && hasValidType) ? srcId : (srcId || null),
                        targetId: (hasValidNodes && hasValidType) ? tgtId : (tgtId || null),
                        mappedType: (hasValidNodes && hasValidType) ? mappedType : (mappedType || null),
                        originRefId: adoptedRef.originRefId,
                        provenance: adoptedRef.provenance,
                        resolutionKind: adoptedRef.resolutionKind
                    });
                }
                result.push(adoptedRef);
            }
        }

        const top100Resolved = Array.from(resolvedSymbolsFreq.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 100);

        const auditLog = `
================== [CALL_RESOLUTION_AUDIT] ==================
Total Function Call Candidates: ${auditStats.totalFunctionCalls}
Resolved By SymbolIndex: ${auditStats.resolvedBySymbolIndex}
Macro Classified: ${auditStats.macroClassified}
DSL Classified: ${auditStats.dslClassified}
Unresolved (No Symbol Match): ${auditStats.unresolved}
Dropped (Garbage/1-letter): ${auditStats.dropped}
-------------------------------------------------------------
Top 10 Resolved Symbols (By Event Frequency):
${top100Resolved.slice(0, 10).map((x, i) => `  ${i + 1}. ${x[0]} (${x[1]})`).join('\n')}
=============================================================
`;
        console.log(auditLog);

        console.log('\n==================================================');
        console.log(' [RESOLUTION_INSTRUMENTATION_REPORT]');
        console.log('==================================================');
        for (const lang of ['Go', 'C/C++', 'Rust', 'Other'] as Language[]) {
            const s = resStats[lang];
            const total = s.direct + s.basename + s.symbol_index + s.broadcast + s.unresolved;
            if (total > 0) {
                console.log(`\n ${lang} (Total Inputs: ${total})`);
                console.log(`  Path (direct) : ${s.direct}`);
                console.log(`  Stem (basename): ${s.basename}`);
                console.log(`  Symbol Index  : ${s.symbol_index}`);
                console.log(`  Broadcast     : ${s.broadcast}`);
                console.log(`  Unresolved    : ${s.unresolved}`);
            }
        }
        console.log('==================================================\n');

        console.error('[REFERENCE_RESOLVER_COMPLETE] output=', result.length);
        const inputCount = validReferences.length;
        const droppedCount =
            droppedByReason.invalidRelativePath +
            droppedByReason.garbageOrSingleChar +
            droppedByReason.cMacroCall +
            droppedByReason.cDslCall +
            droppedByReason.cUnresolvedCall;
        const outputCount = result.length;
        const balance = makeBalanceCheck(outputCount, (inputCount - droppedCount) + createdExtraCount);

        return {
            resolvedReferences: result,
            accounting: {
                gateName: 'gate1b_referenceResolver',
                inputCount,
                droppedCount,
                droppedByReason,
                transformedCount,
                createdExtraCount,
                outputCount,
                balanceStatus: balance.status,
                delta: balance.delta
            }
        };
    }
}
