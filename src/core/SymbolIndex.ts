/**
 * @fileoverview SymbolIndex - Project-Wide Symbol & Folder Hierarchy Registry
 * @module core/SymbolIndex
 *
 * [v0.3.30] Purpose: Resolve imports/calls across folders using folder structure and symbol catalog.
 * [Wave A] Ported from frozen Rev.20 build (P2-TU v2, L1-TU, L2-Hdr1, P1-D Weak/Alias/Cond).
 */
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../utils/Logger';
import { isBuildOrPackagingAsset } from '../utils/exclusionRules';

const SYSTEM_AND_UBIQUITOUS_SYMBOLS = new Set([
    'Release', 'AddRef', 'QueryInterface', 'Sleep', 'GetLastError', 'SetLastError',
    'CloseHandle', 'CreateFile', 'CreateFileW', 'CreateFileA', 'ReadFile', 'WriteFile',
    'VirtualAlloc', 'VirtualFree', 'LocalFree', 'GlobalFree', 'CoInitialize', 'CoUninitialize',
    'RegOpenKeyEx', 'RegOpenKeyExW', 'RegCloseKey', 'GetProcAddress', 'LoadLibrary', 'LoadLibraryW',
    'FreeLibrary', 'ExitProcess', 'TerminateProcess', 'WaitForSingleObject', 'GetCurrentProcess',
    'main', 'wmain', 'WinMain', 'wWinMain', 'DllMain',
    'init', 'Init', 'initialize', 'Initialize', 'close', 'Close', 'open', 'Open',
    'start', 'Start', 'stop', 'Stop', 'run', 'Run', 'reset', 'Reset', 'clear', 'Clear',
    'destroy', 'Destroy', 'dispose', 'Dispose', 'free', 'Free', 'clone', 'Clone',
    'default', 'Default', 'new', 'drop', 'fmt', 'from', 'into', 'try_from', 'try_into'
]);

const SYMBOL_LANG_C_CPP = new Set(['.c', '.h', '.cc', '.cpp', '.hh', '.hpp', '.hxx', '.inl', '.inc']);
const SYMBOL_LANG_JS_TS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const SYMBOL_LANG_JVM = new Set(['.java', '.kt', '.kts']);

export interface FolderTree {
    path: string;
    name: string;
    children: FolderTree[];
    fileCount: number;
}

export interface FileEntry {
    filePath: string;
    fileName: string;
    extension: string;
    size: number;
    lastModified: number;
    isSource: boolean;
    isDocumentation: boolean;
    functionCount: number;
    classCount: number;
}

export interface FunctionEntry {
    functionId: string;
    functionName: string;
    filePath: string;
    className: string | null;
    lineNumber: number;
}

export interface SymbolIndexSchema {
    projectName: string;
    projectRoot: string;
    createdAt: number;
    folderTree: FolderTree | null;
    fileRegistry: Map<string, FileEntry>;
    functionCatalog: FunctionEntry[];
    symbolCatalog: Map<string, Set<string>>;
    [key: string]: any;
}

function isImplFile(filePath: string): boolean {
    if (!filePath) return false;
    const lower = filePath.toLowerCase();
    return lower.endsWith('.c') || lower.endsWith('.cpp') || lower.endsWith('.cc');
}

function isHeaderFile(filePath: string): boolean {
    if (!filePath) return false;
    const lower = filePath.toLowerCase();
    return lower.endsWith('.h') || lower.endsWith('.hpp') || lower.endsWith('.hh') || lower.endsWith('.hxx');
}

function getLanguageFamily(filePath: string): string {
    const ext = path.extname(filePath || '').toLowerCase();
    if (SYMBOL_LANG_C_CPP.has(ext)) return 'c_cpp';
    if (ext === '.rs') return 'rust';
    if (ext === '.py') return 'python';
    if (ext === '.sh') return 'shell';
    if (SYMBOL_LANG_JS_TS.has(ext)) return 'js_ts';
    if (SYMBOL_LANG_JVM.has(ext)) return 'jvm';
    if (ext === '.go') return 'go';
    if (ext === '.sql') return 'sql';
    if (ext === '.md') return 'markdown';
    return ext || 'unknown';
}

function generateFunctionId(name: string, filePath: string, className: string | null): string {
    const base = className ? `${className}.${name}` : name;
    return `fn_${Buffer.from(`${base}@${filePath}`).toString('base64').replace(/[/+=]/g, '_')}`;
}

const DEF_TAG_BIT_NORMAL = 1;
const DEF_TAG_BIT_COMPOUND = 2;
const DEF_TAG_BIT_UNTAGGED = 4;
const DEF_TAG_BIT_OTHER = 8;
const DEF_TAG_BIT_HAS_CLASS = 16;

function decodeFunctionDefTag(mask: number): string {
    if (!mask) return 'TAG_CONFLICT_OR_ABSENT';
    if ((mask & DEF_TAG_BIT_HAS_CLASS) !== 0) return 'CLASS_MEMBER_CONFLICT';
    if (mask === DEF_TAG_BIT_NORMAL) return 'DEF_NORMAL';
    if (mask === DEF_TAG_BIT_COMPOUND) return 'DEF_COMPOUND';
    if (mask === (DEF_TAG_BIT_NORMAL | DEF_TAG_BIT_COMPOUND)) return 'DEF_MIXED_NORMAL_COMPOUND';
    if (mask === DEF_TAG_BIT_UNTAGGED) return 'UNTAGGED_NON_CPP';
    return 'TAG_CONFLICT_OR_ABSENT';
}

/**
 * Rev.6 / Rev.14 branch dominance:
 * declPath is a prefix of callPath in hierarchical preproc branch encoding ("b0:IF/b2:ELIF#1").
 * Empty string "" (top-level unconditional) dominates every path.
 */
export function branchDominates(declPath: string | null | undefined, callPath: string | null | undefined): boolean {
    const d = declPath || '';
    const c = callPath || '';
    if (d === '') return true;
    if (d === c) return true;
    return c.length > d.length && c.startsWith(d) && c.charCodeAt(d.length) === 47; // '/'
}

function createEmptyP2tuTelemetry(): any {
    return {
        g3CallSiteBuckets: {
            SAME_FILE_VALID: 0,
            DIRECT_TU_FORWARD_VALID: 0,
            DIRECT_TU_REVERSE_VALID: 0,
            UNVERIFIED_TU_CONTEXT: 0,
            SAME_TU_ORDER_VIOLATION: 0,
            OUT_OF_TU: 0
        },
        g3UnverifiedByReason: {
            MUTUAL_INCLUDE_CONFLICT: 0,
            AMBIGUOUS_SCOPE_OR_BRACE: 0,
            CONDITIONAL_PREPROC_BRANCH: 0,
            MACRO_INDIRECT: 0
        },
        g3OrderViolationByDirection: {
            SAME_FILE: 0,
            DIRECT_TU_FORWARD: 0,
            DIRECT_TU_REVERSE: 0
        },
        candidateEvaluatedTotal: 0,
        candidateBlockedTotal: 0,
        candidateBlockedPrimary: { P1: 0, P2: 0, P3: 0, P4: 0, P5: 0, P6: 0, P7: 0 },
        candidateBlockedSecondary: { P1: 0, P2: 0, P3: 0, P4: 0, P5: 0, P6: 0, P7: 0 },
        candidateIdStatusCounts: {
            VERIFIED_OFFSET_ID: 0,
            CANDIDATE_ID_UNVERIFIED: 0,
            DUPLICATE_CANDIDATE_EVENT: 0
        },
        evaluationScopeCounts: {
            SHARED_SYMBOL_EVAL: 0,
            PER_CALLSITE_EVAL: 0
        },
        mixedCallsiteConservativeDropCount: 0,
        classMemberStaticExcludedCount: 0,
        classMemberStaticExcludedSamples: [],
        mutualIncludePairsObserved: 0
    };
}

export class SymbolIndex {
    private static instance: SymbolIndex;
    private index: SymbolIndexSchema | null = null;
    private ignore: any = null;
    private _lineageFd: number | null = null;
    private _lineageBuf: string = '';
    private _lineagePath: string | null = null;

    private constructor() {}

    public static getInstance(): SymbolIndex {
        if (!SymbolIndex.instance) {
            SymbolIndex.instance = new SymbolIndex();
        }
        return SymbolIndex.instance;
    }

    public setIgnore(ignore: any): void {
        this.ignore = ignore;
    }

    public initialize(projectName: string, projectRoot: string): void {
        this.closeCandidateLineageStream();
        this.index = {
            projectName,
            projectRoot,
            createdAt: Date.now(),
            folderTree: null,
            fileRegistry: new Map(),
            functionCatalog: [],
            symbolCatalog: new Map(),
            functionSymbolCatalog: new Map(),
            typeSymbolCatalog: new Map(),
            functionDefTagByKey: new Map(),
            // [P2-TU] Rev.18 TU-local & macro & scope catalogs
            staticImplSymbolCatalog: new Map(),
            ambiguousStaticImplCatalog: new Map(),
            staticForwardDeclsByFile: new Map(),
            implIncludesByPair: new Map(),
            fileMacrosByFile: new Map(),
            hdrFuncMacroCatalog: new Map(),
            scopeCorruptedFiles: new Set(),
            fileBranchPaths: new Map(),
            weakDefByCandidateKey: new Map(),
            aliasDefByFileSym: new Map(),
            aliasDefIndexBySym: new Map(),
            weakDeclAuditByFileSym: new Map(),
            fileCondMetaByFile: new Map(),
            resolvedStaticWinningEdges: [],
            _p2tuSnapshotCounts: null,
            p2tuTelemetry: createEmptyP2tuTelemetry()
        };
    }

    public openCandidateLineageStream(filePath: string): void {
        this.closeCandidateLineageStream();
        try {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            this._lineageFd = fs.openSync(filePath, 'w');
            this._lineagePath = filePath;
            this._lineageBuf = '';
        } catch {
            this._lineageFd = null;
            this._lineagePath = null;
        }
    }

    private _writeLineageRecord(obj: any): void {
        if (this._lineageFd === null) return;
        this._lineageBuf += JSON.stringify(obj) + '\n';
        if (this._lineageBuf.length >= 65536) {
            fs.writeSync(this._lineageFd, this._lineageBuf);
            this._lineageBuf = '';
        }
    }

    public closeCandidateLineageStream(): void {
        if (this._lineageFd !== null) {
            try {
                if (this._lineageBuf.length > 0) {
                    fs.writeSync(this._lineageFd, this._lineageBuf);
                    this._lineageBuf = '';
                }
                fs.closeSync(this._lineageFd);
            } catch {}
            this._lineageFd = null;
        }
    }

    public rebuildFromFiles(files: string[]): void {
        if (!this.index) {
            throw new Error('[v0.3.30] SymbolIndex: not initialized');
        }
        const root = this.index.projectRoot;
        const fileRegistry = new Map<string, FileEntry>();
        const functionCatalog: FunctionEntry[] = [];
        const sourceExtensions = new Set(['.py', '.ts', '.js', '.rs', '.cpp', '.c', '.go', '.java', '.kt', '.kts', '.swift']);
        const docExtensions = new Set(['.md', '.mdx', '.rst', '.txt']);

        for (const file of files) {
            const ext = path.extname(file).toLowerCase();
            const relPath = path.relative(root, file).replace(/\\/g, '/');
            if (this.ignore && this.ignore.isIgnored(relPath)) continue;
            if (isBuildOrPackagingAsset(relPath)) continue;

            const fileName = path.basename(file);
            let fileSize = 0;
            let lastModified = 0;
            try {
                const stat = fs.statSync(file);
                fileSize = stat.size;
                lastModified = stat.mtimeMs;
            } catch {}

            fileRegistry.set(relPath, {
                filePath: relPath,
                fileName,
                extension: ext,
                size: fileSize,
                lastModified,
                isSource: sourceExtensions.has(ext),
                isDocumentation: docExtensions.has(ext),
                functionCount: 0,
                classCount: 0
            });
        }

        this.index.fileRegistry = fileRegistry;
        this.index.functionCatalog = functionCatalog;
        this.index.folderTree = this.buildFolderTree(Array.from(fileRegistry.keys()));
        this.index.createdAt = Date.now();
        Logger.info(`[v0.3.30] SymbolIndex rebuilt: ${fileRegistry.size} files`);

        const targets = ['FeedItem', 'feeditem', 'FEEDITEM', 'DownloadRequester', 'PlaybackService', 'Episode'];
        for (const t of targets) {
            const found = this.lookupSymbol(t) ? 'FOUND' : 'NOT FOUND';
            Logger.info(`[SYMBOL_INDEX_LOOKUP] ${t} -> ${found}`);
        }
    }

    public addFunction(
        filePath: string,
        functionName: string,
        className: string | null,
        lineNumber: number,
        defTag: string | null = null
    ): void {
        if (!this.index) return;
        if (isBuildOrPackagingAsset(filePath)) return;

        const fnId = generateFunctionId(functionName, filePath, className);
        this.index.functionCatalog.push({
            functionId: fnId,
            functionName,
            filePath,
            className,
            lineNumber
        });

        const entry = this.index.fileRegistry.get(filePath);
        if (entry) {
            if (className) entry.classCount++;
            else entry.functionCount++;
        }

        if (functionName && filePath) {
            this._addToCatalog(this.index.functionSymbolCatalog, filePath, functionName);
            this._addToCatalog(this.index.symbolCatalog, filePath, functionName);
            if (this.index.functionDefTagByKey) {
                let bit = DEF_TAG_BIT_OTHER;
                if (defTag === 'DEF_NORMAL') bit = DEF_TAG_BIT_NORMAL;
                else if (defTag === 'DEF_COMPOUND') bit = DEF_TAG_BIT_COMPOUND;
                else if (defTag === 'UNTAGGED_NON_CPP' || defTag === null || defTag === undefined) bit = DEF_TAG_BIT_UNTAGGED;
                if (className !== null && className !== undefined && className !== '') {
                    bit |= DEF_TAG_BIT_HAS_CLASS;
                }
                const k = `${filePath}::${functionName}`;
                this.index.functionDefTagByKey.set(k, (this.index.functionDefTagByKey.get(k) || 0) | bit);
            }
        }
    }

    public addStaticImplFunction(filePath: string, sym: string, meta: any): void {
        if (!this.index || !filePath || !sym) return;
        if (isBuildOrPackagingAsset(filePath)) return;
        let byFile: Map<string, any[]> | undefined = this.index.staticImplSymbolCatalog.get(sym);
        if (!byFile) {
            byFile = new Map();
            this.index.staticImplSymbolCatalog.set(sym, byFile);
        }
        let arr = byFile.get(filePath);
        if (!arr) {
            arr = [];
            byFile.set(filePath, arr);
        }
        arr.push(meta);
    }

    public addAmbiguousStaticImplFunction(filePath: string, sym: string, meta: any): void {
        if (!this.index || !filePath || !sym) return;
        if (isBuildOrPackagingAsset(filePath)) return;
        let byFile: Map<string, any[]> | undefined = this.index.ambiguousStaticImplCatalog.get(sym);
        if (!byFile) {
            byFile = new Map();
            this.index.ambiguousStaticImplCatalog.set(sym, byFile);
        }
        let arr = byFile.get(filePath);
        if (!arr) {
            arr = [];
            byFile.set(filePath, arr);
        }
        arr.push(meta);
    }

    public registerStaticForwardDecl(filePath: string, sym: string, meta: any): void {
        if (!this.index || !filePath || !sym) return;
        let bySym: Map<string, any[]> | undefined = this.index.staticForwardDeclsByFile.get(filePath);
        if (!bySym) {
            bySym = new Map();
            this.index.staticForwardDeclsByFile.set(filePath, bySym);
        }
        let arr = bySym.get(sym);
        if (!arr) {
            arr = [];
            bySym.set(sym, arr);
        }
        arr.push(meta);
    }

    public registerDirectImplInclude(includerPath: string, includedPath: string, meta: any): void {
        if (!this.index || !includerPath || !includedPath) return;
        if (!isImplFile(includerPath) || !isImplFile(includedPath)) return;
        const k = `${includerPath}\t${includedPath}`;
        if (!this.index.implIncludesByPair.has(k)) {
            this.index.implIncludesByPair.set(k, meta);
        }
    }

    public registerHeaderFuncMacro(filePath: string, sym: string): void {
        if (!this.index || !filePath || !sym) return;
        if (isBuildOrPackagingAsset(filePath)) return;
        let s: Set<string> | undefined = this.index.hdrFuncMacroCatalog.get(sym);
        if (!s) {
            s = new Set();
            this.index.hdrFuncMacroCatalog.set(sym, s);
        }
        s.add(filePath);
    }

    public registerFileMacros(filePath: string, macros: Array<string | { sym: string }>): void {
        if (!this.index || !filePath || !macros || macros.length === 0) return;
        let symSet: Set<string> | undefined = this.index.fileMacrosByFile.get(filePath);
        if (!symSet) {
            symSet = new Set();
            this.index.fileMacrosByFile.set(filePath, symSet);
        }
        for (const m of macros) {
            symSet.add(typeof m === 'string' ? m : m.sym);
        }
    }

    public registerFileScopeStatus(filePath: string, scopeCorrupted: boolean, branchPaths?: string[]): void {
        if (!this.index || !filePath) return;
        if (scopeCorrupted) this.index.scopeCorruptedFiles.add(filePath);
        if (branchPaths) this.index.fileBranchPaths.set(filePath, branchPaths);
    }

    public recordClassMemberStaticExcluded(filePath: string, entries: any[]): void {
        if (!this.index || !entries || entries.length === 0) return;
        const t = this.index.p2tuTelemetry;
        t.classMemberStaticExcludedCount += entries.length;
        for (const e of entries) {
            if (t.classMemberStaticExcludedSamples.length < 200) {
                t.classMemberStaticExcludedSamples.push({ file: filePath, ...e });
            }
        }
    }

    private _addToCatalog(catalog: Map<string, Set<string>> | undefined, filePath: string, symbolName: string): void {
        if (!catalog) return;
        let candidates = catalog.get(symbolName);
        if (!candidates) {
            candidates = new Set();
            catalog.set(symbolName, candidates);
        }
        candidates.add(filePath);
    }

    public addSymbol(filePath: string, symbolName: string): void {
        if (!this.index || !symbolName || !filePath) return;
        if (isBuildOrPackagingAsset(filePath)) return;
        this._addToCatalog(this.index.typeSymbolCatalog, filePath, symbolName);
        this._addToCatalog(this.index.symbolCatalog, filePath, symbolName);
    }

    private _hasFileMacro(filePath: string, sym: string): boolean {
        if (!this.index) return false;
        const bySym = this.index.fileMacrosByFile.get(filePath);
        return Boolean(bySym && bySym.has(sym));
    }

    private _getOtherHdrMacroCollision(sym: string, targetFile: string): string | null {
        if (!this.index) return null;
        const hdrSet: Set<string> | undefined = this.index.hdrFuncMacroCatalog.get(sym);
        if (!hdrSet || hdrSet.size === 0) return null;
        for (const h of hdrSet) {
            if (h !== targetFile) return h;
        }
        return null;
    }

    private _evaluateStaticCandidate(
        sourceFilePath: string,
        sym: string,
        symbolRefId: string,
        ref: any,
        candFile: string,
        defMeta: any,
        isAmbigDef: boolean,
        seenCandEventIds: Set<string>
    ): any {
        if (!this.index) return { eligible: false };
        const t = this.index.p2tuTelemetry;
        t.candidateEvaluatedTotal++;

        let candEventId: string | null = null;
        let candIdStatus = 'CANDIDATE_ID_UNVERIFIED';
        if (defMeta && typeof defMeta.defOffset === 'number' && defMeta.defOffset >= 0) {
            const candidateKey = `${symbolRefId}::${candFile}::STATIC_IMPL_DEF::@${defMeta.defOffset}`;
            if (seenCandEventIds.has(candidateKey)) {
                candIdStatus = 'DUPLICATE_CANDIDATE_EVENT';
                candEventId = candidateKey;
            } else {
                seenCandEventIds.add(candidateKey);
                candIdStatus = 'VERIFIED_OFFSET_ID';
                candEventId = candidateKey;
            }
        }
        t.candidateIdStatusCounts[candIdStatus]++;

        const hasLegacyArr = Boolean(ref && Array.isArray(ref.callSiteOffsets));
        const csCount: number = hasLegacyArr ? ref.callSiteOffsets.length : (ref && typeof ref._csCount === 'number' ? ref._csCount : 0);
        const getCsOff = (idx: number): number => {
            if (hasLegacyArr) return ref.callSiteOffsets[idx];
            return idx === 0 ? ref._csOff0 : ref._csMore[(idx - 1) * 3];
        };
        const getCsBrId = (idx: number): number => {
            if (hasLegacyArr) return ref.callSiteBranchIds[idx] || 0;
            return idx === 0 ? ref._csBr0 : ref._csMore[(idx - 1) * 3 + 1];
        };
        const getCsFlag = (idx: number): number => {
            if (hasLegacyArr) return ref.callSiteFlags[idx] || 0;
            return idx === 0 ? ref._csFlg0 : ref._csMore[(idx - 1) * 3 + 2];
        };
        const srcBranchPaths: string[] = (ref && ref._branchPaths) || this.index.fileBranchPaths.get(sourceFilePath) || [''];

        const buildCallSiteId = (idx: number): string => `${sourceFilePath}:${getCsOff(idx)}:${sym}`;
        const evaluatedCallSiteIds = new Array<string>(csCount);
        for (let k = 0; k < csCount; k++) evaluatedCallSiteIds[k] = buildCallSiteId(k);

        const isSame = sourceFilePath === candFile;
        const fwdInc = !isSame ? this.index.implIncludesByPair.get(`${sourceFilePath}\t${candFile}`) : null;
        const revInc = !isSame ? this.index.implIncludesByPair.get(`${candFile}\t${sourceFilePath}`) : null;
        const hasFwd = Boolean(fwdInc);
        const hasRev = Boolean(revInc);

        const condP1Mutual = hasFwd && hasRev;
        const targetScopeCorrupted = this.index.scopeCorruptedFiles.has(candFile);
        const incInUnknownScope = Boolean((fwdInc && (fwdInc.inUnknownScope || fwdInc.scopeCorrupted)) || (revInc && (revInc.inUnknownScope || revInc.scopeCorrupted)));
        const condP2SharedAmbig = Boolean(isAmbigDef || candIdStatus !== 'VERIFIED_OFFSET_ID' || targetScopeCorrupted || incInUnknownScope);

        const macroInSrc = this._hasFileMacro(sourceFilePath, sym);
        const macroInTgt = (isSame || hasFwd || hasRev) ? this._hasFileMacro(candFile, sym) : false;
        const otherHdrMacro = this._getOtherHdrMacroCollision(sym, candFile);
        const condP4Macro = Boolean(macroInSrc || macroInTgt || otherHdrMacro);
        const condP5OutOfTu = !isSame && !hasFwd && !hasRev;

        const emitBlocked = (primary: string, evalScope: string, secondaries: string[], perCallSiteOutcomes: any[] | null): void => {
            t.candidateBlockedTotal++;
            t.candidateBlockedPrimary[primary]++;
            for (const sec of secondaries) {
                t.candidateBlockedSecondary[sec]++;
            }
            t.evaluationScopeCounts[evalScope]++;
            this._writeLineageRecord({
                candEventId,
                candIdStatus,
                symbolRefId,
                normTarget: candFile,
                candidateKind: 'STATIC_IMPL_DEF',
                evaluationScope: evalScope,
                outcome: 'BLOCKED',
                primaryDisposition: primary,
                secondaryDiagnostics: secondaries,
                evaluatedCallSiteIds,
                perCallSiteOutcomes
            });
        };

        if (condP1Mutual) {
            t.mutualIncludePairsObserved++;
            t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT += csCount;
            t.g3UnverifiedByReason.MUTUAL_INCLUDE_CONFLICT += csCount;
            const sec: string[] = [];
            if (condP2SharedAmbig) sec.push('P2');
            if (condP4Macro) sec.push('P4');
            emitBlocked('P1', 'SHARED_SYMBOL_EVAL', sec, null);
            return { eligible: false };
        }

        if (condP2SharedAmbig) {
            t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT += csCount;
            t.g3UnverifiedByReason.AMBIGUOUS_SCOPE_OR_BRACE += csCount;
            const sec: string[] = [];
            if (condP4Macro) sec.push('P4');
            if (condP5OutOfTu) sec.push('P5');
            emitBlocked('P2', 'SHARED_SYMBOL_EVAL', sec, null);
            return { eligible: false };
        }

        if (condP4Macro) {
            t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT += csCount;
            t.g3UnverifiedByReason.MACRO_INDIRECT += csCount;
            const sec: string[] = [];
            if (condP5OutOfTu) sec.push('P5');
            emitBlocked('P4', 'SHARED_SYMBOL_EVAL', sec, null);
            return { eligible: false };
        }

        if (condP5OutOfTu) {
            t.g3CallSiteBuckets.OUT_OF_TU += csCount;
            emitBlocked('P5', 'SHARED_SYMBOL_EVAL', [], null);
            return { eligible: false };
        }

        if (csCount === 0) {
            emitBlocked('P6', 'PER_CALLSITE_EVAL', [], []);
            return { eligible: false };
        }

        const srcFwdDecls: any[] = this.index.staticForwardDeclsByFile.get(sourceFilePath)?.get(sym) || [];
        const tgtFwdDecls: any[] = !isSame ? (this.index.staticForwardDeclsByFile.get(candFile)?.get(sym) || []) : [];

        let validCount = 0;
        let invalidCount = 0;
        let unverifiedCount = 0;
        let hasScopeUnk = false;
        let hasCondBranch = false;
        let hasOrderViol = false;
        const bucketList = new Array<string>(csCount);
        const perCallSiteOutcomes = new Array<any>(csCount);

        for (let k = 0; k < csCount; k++) {
            const csOff = getCsOff(k);
            const csBranch = srcBranchPaths[getCsBrId(k)] || '';
            const csFlag = getCsFlag(k);
            const csId = evaluatedCallSiteIds[k];

            if ((csFlag & 1) || (csFlag & 2)) {
                t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT++;
                t.g3UnverifiedByReason.AMBIGUOUS_SCOPE_OR_BRACE++;
                unverifiedCount++;
                hasScopeUnk = true;
                bucketList[k] = 'UNVERIFIED_TU_CONTEXT';
                perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'UNVERIFIED', reason: 'AMBIGUOUS_SCOPE_OR_BRACE' };
                continue;
            }

            if (isSame) {
                const validByDef = branchDominates(defMeta.branchPath, csBranch) && defMeta.defBodyOffset < csOff;
                let validByDecl = false;
                let declBranchOk = false;
                for (const d of srcFwdDecls) {
                    if (branchDominates(d.branchPath, csBranch)) {
                        declBranchOk = true;
                        if (d.priorStaticDeclOffset < csOff) { validByDecl = true; break; }
                    }
                }
                if (validByDef || validByDecl) {
                    t.g3CallSiteBuckets.SAME_FILE_VALID++;
                    validCount++;
                    bucketList[k] = 'SAME_FILE_VALID';
                    perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'VALID', reason: 'SAME_FILE_VALID' };
                } else if (!branchDominates(defMeta.branchPath, csBranch) && !declBranchOk) {
                    t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT++;
                    t.g3UnverifiedByReason.CONDITIONAL_PREPROC_BRANCH++;
                    unverifiedCount++;
                    hasCondBranch = true;
                    bucketList[k] = 'UNVERIFIED_TU_CONTEXT';
                    perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'UNVERIFIED', reason: 'CONDITIONAL_PREPROC_BRANCH' };
                } else {
                    t.g3CallSiteBuckets.SAME_TU_ORDER_VIOLATION++;
                    t.g3OrderViolationByDirection.SAME_FILE++;
                    invalidCount++;
                    hasOrderViol = true;
                    bucketList[k] = 'SAME_TU_ORDER_VIOLATION';
                    perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'INVALID_ORDER', reason: 'SAME_FILE_ORDER_VIOLATION' };
                }
            } else if (hasFwd) {
                const tgtUncond = (defMeta.branchPath || '') === '';
                if (!tgtUncond) {
                    t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT++;
                    t.g3UnverifiedByReason.CONDITIONAL_PREPROC_BRANCH++;
                    unverifiedCount++;
                    hasCondBranch = true;
                    bucketList[k] = 'UNVERIFIED_TU_CONTEXT';
                    perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'UNVERIFIED', reason: 'CONDITIONAL_PREPROC_BRANCH' };
                } else {
                    const incBranchOk = branchDominates(fwdInc.branchPath, csBranch);
                    const validByInc = incBranchOk && fwdInc.includeDirectiveOffset < csOff;
                    let validByDecl = false;
                    let declBranchOk = false;
                    for (const d of srcFwdDecls) {
                        if (branchDominates(d.branchPath, csBranch)) {
                            declBranchOk = true;
                            if (d.priorStaticDeclOffset < csOff) { validByDecl = true; break; }
                        }
                    }
                    if (validByInc || validByDecl) {
                        t.g3CallSiteBuckets.DIRECT_TU_FORWARD_VALID++;
                        validCount++;
                        bucketList[k] = 'DIRECT_TU_FORWARD_VALID';
                        perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'VALID', reason: 'DIRECT_TU_FORWARD_VALID' };
                    } else if (!incBranchOk && !declBranchOk) {
                        t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT++;
                        t.g3UnverifiedByReason.CONDITIONAL_PREPROC_BRANCH++;
                        unverifiedCount++;
                        hasCondBranch = true;
                        bucketList[k] = 'UNVERIFIED_TU_CONTEXT';
                        perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'UNVERIFIED', reason: 'CONDITIONAL_PREPROC_BRANCH' };
                    } else {
                        t.g3CallSiteBuckets.SAME_TU_ORDER_VIOLATION++;
                        t.g3OrderViolationByDirection.DIRECT_TU_FORWARD++;
                        invalidCount++;
                        hasOrderViol = true;
                        bucketList[k] = 'SAME_TU_ORDER_VIOLATION';
                        perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'INVALID_ORDER', reason: 'DIRECT_TU_FORWARD_ORDER_VIOLATION' };
                    }
                }
            } else {
                const defDomInc = branchDominates(defMeta.branchPath, revInc.branchPath);
                const validByDefBeforeInc = defDomInc && defMeta.defBodyOffset < revInc.includeDirectiveOffset;

                let validByTgtDeclBeforeInc = false;
                let tgtDeclDomInc = false;
                for (const d of tgtFwdDecls) {
                    if (branchDominates(d.branchPath, revInc.branchPath)) {
                        tgtDeclDomInc = true;
                        if (d.priorStaticDeclOffset < revInc.includeDirectiveOffset) {
                            validByTgtDeclBeforeInc = true;
                            break;
                        }
                    }
                }

                let validBySrcDecl = false;
                let srcDeclBranchOk = false;
                if (defDomInc) {
                    for (const d of srcFwdDecls) {
                        if (branchDominates(d.branchPath, csBranch)) {
                            srcDeclBranchOk = true;
                            if (d.priorStaticDeclOffset < csOff) { validBySrcDecl = true; break; }
                        }
                    }
                }

                if (validByDefBeforeInc || validByTgtDeclBeforeInc || validBySrcDecl) {
                    t.g3CallSiteBuckets.DIRECT_TU_REVERSE_VALID++;
                    validCount++;
                    bucketList[k] = 'DIRECT_TU_REVERSE_VALID';
                    perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'VALID', reason: 'DIRECT_TU_REVERSE_VALID' };
                } else if (!defDomInc && !tgtDeclDomInc && !srcDeclBranchOk) {
                    t.g3CallSiteBuckets.UNVERIFIED_TU_CONTEXT++;
                    t.g3UnverifiedByReason.CONDITIONAL_PREPROC_BRANCH++;
                    unverifiedCount++;
                    hasCondBranch = true;
                    bucketList[k] = 'UNVERIFIED_TU_CONTEXT';
                    perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'UNVERIFIED', reason: 'CONDITIONAL_PREPROC_BRANCH' };
                } else {
                    t.g3CallSiteBuckets.SAME_TU_ORDER_VIOLATION++;
                    t.g3OrderViolationByDirection.DIRECT_TU_REVERSE++;
                    invalidCount++;
                    hasOrderViol = true;
                    bucketList[k] = 'SAME_TU_ORDER_VIOLATION';
                    perCallSiteOutcomes[k] = { callSiteId: csId, outcome: 'INVALID_ORDER', reason: 'DIRECT_TU_REVERSE_ORDER_VIOLATION' };
                }
            }
        }

        if (validCount === csCount && invalidCount === 0 && unverifiedCount === 0) {
            t.evaluationScopeCounts.PER_CALLSITE_EVAL++;
            this._writeLineageRecord({
                candEventId,
                candIdStatus,
                symbolRefId,
                normTarget: candFile,
                candidateKind: 'STATIC_IMPL_DEF',
                evaluationScope: 'PER_CALLSITE_EVAL',
                outcome: 'ELIGIBLE',
                primaryDisposition: null,
                secondaryDiagnostics: [],
                evaluatedCallSiteIds,
                perCallSiteOutcomes
            });
            const uniqueValidBuckets = Array.from(new Set(bucketList));
            return {
                eligible: true,
                candEventId,
                evaluatedCallSiteIds,
                validBucketSet: uniqueValidBuckets,
                isStatic: true
            };
        }

        if (validCount > 0) {
            t.mixedCallsiteConservativeDropCount++;
        }
        const prioOrder: string[] = [];
        if (hasScopeUnk) prioOrder.push('P2');
        if (hasCondBranch) prioOrder.push('P3');
        if (hasOrderViol) prioOrder.push('P6');
        const primary = prioOrder[0] || 'P6';
        const secondaries = prioOrder.slice(1);
        emitBlocked(primary, 'PER_CALLSITE_EVAL', secondaries, perCallSiteOutcomes);
        return { eligible: false };
    }

    public lookupSymbol(symbolName: string, options?: any): string | undefined {
        const metaOut = options && options.metaOut && typeof options.metaOut === 'object' ? options.metaOut : null;
        if (metaOut) {
            metaOut.isVerifiedStaticWinner = false;
            metaOut.resolutionSource = null;
            metaOut.staticWinRecord = null;
            metaOut.targetDefTag = null;
            metaOut.globalCandidateCount = 0;
            metaOut.winnerUniquenessMode = 'NONE';
            metaOut.isUniqueWinner = false;
            metaOut.passedL2Hdr1 = false;
        }
        if (!this.index || !symbolName) return undefined;
        if (SYSTEM_AND_UBIQUITOUS_SYMBOLS.has(symbolName)) return undefined;

        const allowedKinds: string[] | null = options && Array.isArray(options.allowedKinds) && options.allowedKinds.length > 0
            ? options.allowedKinds
            : null;
        let candidates: Set<string> | undefined;
        if (!allowedKinds) {
            candidates = this.index.symbolCatalog.get(symbolName);
        } else if (allowedKinds.length === 1 && allowedKinds[0] === 'function') {
            candidates = this.index.functionSymbolCatalog.get(symbolName);
        } else if (allowedKinds.length === 1 && allowedKinds[0] === 'type') {
            candidates = this.index.typeSymbolCatalog.get(symbolName);
        } else {
            const merged = new Set<string>();
            if (allowedKinds.includes('function')) {
                const fSet: Set<string> | undefined = this.index.functionSymbolCatalog.get(symbolName);
                if (fSet) for (const p of fSet) merged.add(p);
            }
            if (allowedKinds.includes('type')) {
                const tSet: Set<string> | undefined = this.index.typeSymbolCatalog.get(symbolName);
                if (tSet) for (const p of tSet) merged.add(p);
            }
            candidates = merged;
        }

        const sourceFilePath: string | null = options && options.sourceFilePath ? options.sourceFilePath : null;
        const sourceLang: string | null = sourceFilePath ? getLanguageFamily(sourceFilePath) : null;
        const ref = options && options.ref ? options.ref : null;
        const isCppFuncLookup = Boolean(sourceFilePath && sourceLang === 'c_cpp' && allowedKinds && allowedKinds.includes('function'));

        const filtered: string[] = [];
        if (candidates) {
            for (const p of candidates) {
                if (isBuildOrPackagingAsset(p)) continue;
                if (sourceLang && getLanguageFamily(p) !== sourceLang) continue;
                filtered.push(p);
            }
        }

        const eligibleStaticByFile = new Map<string, any>();
        if (isCppFuncLookup && sourceFilePath) {
            const staticByFile: Map<string, any[]> | undefined = this.index.staticImplSymbolCatalog.get(symbolName);
            const ambigByFile: Map<string, any[]> | undefined = this.index.ambiguousStaticImplCatalog.get(symbolName);
            if ((staticByFile && staticByFile.size > 0) || (ambigByFile && ambigByFile.size > 0)) {
                const symbolRefId = `${sourceFilePath}::${symbolName}::api_call`;
                const seenCandEventIds = new Set<string>();
                if (staticByFile) {
                    for (const [candFile, defList] of staticByFile.entries()) {
                        if (isBuildOrPackagingAsset(candFile)) continue;
                        for (const defMeta of defList) {
                            const res = this._evaluateStaticCandidate(sourceFilePath, symbolName, symbolRefId, ref, candFile, defMeta, false, seenCandEventIds);
                            if (res.eligible && !eligibleStaticByFile.has(candFile)) {
                                eligibleStaticByFile.set(candFile, res);
                            }
                        }
                    }
                }
                if (ambigByFile) {
                    for (const [candFile, ambList] of ambigByFile.entries()) {
                        if (isBuildOrPackagingAsset(candFile)) continue;
                        for (const aMeta of ambList) {
                            this._evaluateStaticCandidate(sourceFilePath, symbolName, symbolRefId, ref, candFile, { defOffset: aMeta.offset, defBodyOffset: Infinity, branchPath: aMeta.branchPath }, true, seenCandEventIds);
                        }
                    }
                }
                for (const candFile of eligibleStaticByFile.keys()) {
                    if (!filtered.includes(candFile)) filtered.push(candFile);
                }
            }
        }

        if (filtered.length === 0) return undefined;

        let chosen: string | undefined;
        let winnerUniquenessMode = 'NONE';
        if (filtered.length === 1) {
            chosen = filtered[0];
            winnerUniquenessMode = 'SOLE_CANDIDATE';
        } else if (!sourceLang || sourceLang === 'c_cpp') {
            const defs: string[] = [];
            let nonHeaderNonDefCount = 0;
            for (const candidate of filtered) {
                if (isImplFile(candidate)) defs.push(candidate);
                else if (isHeaderFile(candidate)) { /* Header declaration candidate */ }
                else nonHeaderNonDefCount++;
            }
            if (defs.length === 1 && nonHeaderNonDefCount === 0) {
                chosen = defs[0];
                winnerUniquenessMode = 'SOLE_IMPL_OVER_HEADERS';
            }
        }

        if (!chosen) return undefined;

        if (isCppFuncLookup && sourceFilePath) {
            const collidingHdr = this._getOtherHdrMacroCollision(symbolName, chosen);
            if (collidingHdr) {
                const t = this.index.p2tuTelemetry;
                t.candidateEvaluatedTotal++;
                t.candidateBlockedTotal++;
                t.candidateBlockedPrimary.P7++;
                t.evaluationScopeCounts.SHARED_SYMBOL_EVAL++;
                const symbolRefId = `${sourceFilePath}::${symbolName}::api_call`;
                let p7Ids: string[];
                if (ref && Array.isArray(ref.callSiteOffsets)) {
                    p7Ids = ref.callSiteOffsets.map((o: number) => `${sourceFilePath}:${o}:${symbolName}`);
                } else if (ref && typeof ref._csCount === 'number' && ref._csCount > 0) {
                    p7Ids = [`${sourceFilePath}:${ref._csOff0}:${symbolName}`];
                    for (let k = 1; k < ref._csCount; k++) p7Ids.push(`${sourceFilePath}:${ref._csMore[(k - 1) * 3]}:${symbolName}`);
                } else {
                    p7Ids = [];
                }
                this._writeLineageRecord({
                    candEventId: `${symbolRefId}::${chosen}::L2_HDR_MACRO_TARGET`,
                    candIdStatus: 'L2_HDR1_SHARED_CHECK',
                    symbolRefId,
                    normTarget: chosen,
                    candidateKind: eligibleStaticByFile.has(chosen) ? 'STATIC_IMPL_DEF' : 'GLOBAL_OR_HDR_DEF',
                    evaluationScope: 'SHARED_SYMBOL_EVAL',
                    outcome: 'BLOCKED',
                    primaryDisposition: 'P7',
                    secondaryDiagnostics: [],
                    collidingHeader: collidingHdr,
                    evaluatedCallSiteIds: p7Ids
                });
                return undefined;
            }
        }

        const staticWin = eligibleStaticByFile.get(chosen);
        if (staticWin) {
            if (metaOut) {
                metaOut.isVerifiedStaticWinner = true;
                metaOut.resolutionSource = 'L1_TU_STATIC_WINNER';
                metaOut.staticWinRecord = {
                    sourceFilePath,
                    targetFilePath: chosen,
                    symbolName,
                    contributingValidBucketSet: staticWin.validBucketSet,
                    callSiteCount: staticWin.evaluatedCallSiteIds.length,
                    candEventId: staticWin.candEventId
                };
                metaOut.targetDefTag = null;
                metaOut.globalCandidateCount = filtered.length;
                metaOut.winnerUniquenessMode = winnerUniquenessMode;
                metaOut.isUniqueWinner = true;
                metaOut.passedL2Hdr1 = isCppFuncLookup;
                metaOut.targetWeakAliasStatus = 'NONE';
                metaOut.targetWeakAliasEvidence = null;
                metaOut.targetDefConditionality = null;
                metaOut.targetDefCondReason = null;
            }
        } else if (metaOut) {
            const tagMask = this.index.functionDefTagByKey
                ? (this.index.functionDefTagByKey.get(`${chosen}::${symbolName}`) || 0)
                : 0;
            const decodedTag = decodeFunctionDefTag(tagMask);
            const isUnique = (winnerUniquenessMode === 'SOLE_CANDIDATE' && filtered.length === 1);
            metaOut.isVerifiedStaticWinner = false;
            metaOut.staticWinRecord = null;
            metaOut.targetDefTag = decodedTag;
            metaOut.globalCandidateCount = filtered.length;
            metaOut.winnerUniquenessMode = winnerUniquenessMode;
            metaOut.isUniqueWinner = isUnique;
            metaOut.passedL2Hdr1 = isCppFuncLookup;
            metaOut.resolutionSource = (isCppFuncLookup && isUnique && (decodedTag === 'DEF_NORMAL' || decodedTag === 'DEF_COMPOUND'))
                ? 'GLOBAL_DEF_SINGLE_WINNER'
                : 'GLOBAL_OR_NON_STATIC';
            if (isCppFuncLookup) {
                const wa = this._evaluateWeakAliasForCandidate(sourceFilePath, chosen, symbolName);
                const cond = this._evaluateTargetDefConditionality(chosen, symbolName);
                metaOut.targetWeakAliasStatus = wa.status;
                metaOut.targetWeakAliasEvidence = wa.evidence;
                metaOut.targetDefConditionality = cond.state;
                metaOut.targetDefCondReason = cond.reason;
            } else {
                metaOut.targetWeakAliasStatus = 'NONE';
                metaOut.targetWeakAliasEvidence = null;
                metaOut.targetDefConditionality = null;
                metaOut.targetDefCondReason = null;
            }
        }

        return chosen;
    }

    public recordAdoptedStaticWinningEdge(record: any): void {
        if (!this.index || !record) return;
        this.index.resolvedStaticWinningEdges.push(record);
    }

    public releasePostResolutionMemory(resolvedStaticNdjsonPath?: string): void {
        if (!this.index) return;
        if (!this.index._p2tuSnapshotCounts) {
            this.index._p2tuSnapshotCounts = {
                resolvedStaticWinningEdgesCount: this.index.resolvedStaticWinningEdges.length,
                staticImplSymbolCount: this.index.staticImplSymbolCatalog.size,
                hdrFuncMacroCount: this.index.hdrFuncMacroCatalog.size,
                implIncludesPairCount: this.index.implIncludesByPair.size,
                scopeCorruptedFilesCount: this.index.scopeCorruptedFiles.size
            };
        }
        if (resolvedStaticNdjsonPath) {
            let fd: number | null = null;
            try {
                fs.mkdirSync(path.dirname(resolvedStaticNdjsonPath), { recursive: true });
                fd = fs.openSync(resolvedStaticNdjsonPath, 'w');
                let buf = '';
                for (let i = 0; i < this.index.resolvedStaticWinningEdges.length; i++) {
                    buf += JSON.stringify(this.index.resolvedStaticWinningEdges[i]) + '\n';
                    if (buf.length >= 65536) {
                        fs.writeSync(fd, buf);
                        buf = '';
                    }
                }
                if (buf.length > 0) {
                    fs.writeSync(fd, buf);
                    buf = '';
                }
            } finally {
                if (fd !== null) {
                    try { fs.closeSync(fd); } catch {}
                }
            }
        }
        this.index.resolvedStaticWinningEdges.length = 0;
        this.index.symbolCatalog.clear();
        this.index.functionSymbolCatalog.clear();
        this.index.typeSymbolCatalog.clear();
        if (this.index.functionDefTagByKey) this.index.functionDefTagByKey.clear();
        this.index.staticImplSymbolCatalog.clear();
        this.index.ambiguousStaticImplCatalog.clear();
        this.index.staticForwardDeclsByFile.clear();
        this.index.implIncludesByPair.clear();
        this.index.fileMacrosByFile.clear();
        this.index.hdrFuncMacroCatalog.clear();
        this.index.scopeCorruptedFiles.clear();
        this.index.fileBranchPaths.clear();
        this.index.weakDefByCandidateKey.clear();
        this.index.aliasDefByFileSym.clear();
        this.index.aliasDefIndexBySym.clear();
        this.index.weakDeclAuditByFileSym.clear();
        this.index.fileCondMetaByFile.clear();
        this.index.functionCatalog.length = 0;
    }

    public getP2tuTelemetry(): any {
        if (!this.index) return null;
        const snap = this.index._p2tuSnapshotCounts;
        return {
            ...this.index.p2tuTelemetry,
            resolvedStaticWinningEdgesCount: snap ? snap.resolvedStaticWinningEdgesCount : this.index.resolvedStaticWinningEdges.length,
            staticImplSymbolCount: snap ? snap.staticImplSymbolCount : this.index.staticImplSymbolCatalog.size,
            hdrFuncMacroCount: snap ? snap.hdrFuncMacroCount : this.index.hdrFuncMacroCatalog.size,
            implIncludesPairCount: snap ? snap.implIncludesPairCount : this.index.implIncludesByPair.size,
            scopeCorruptedFilesCount: snap ? snap.scopeCorruptedFilesCount : this.index.scopeCorruptedFiles.size
        };
    }

    public getResolvedStaticWinningEdges(): any[] {
        return this.index ? this.index.resolvedStaticWinningEdges : [];
    }

    public registerWeakOrAliasRecords(filePath: string, records: any[]): void {
        if (!this.index || !filePath || !Array.isArray(records) || records.length === 0) return;
        for (const rec of records) {
            if (!rec || !rec.symbolName) continue;
            const entry = {
                canonicalFilePath: filePath,
                symbolName: rec.symbolName,
                kind: rec.kind,
                aliasTarget: rec.aliasTarget ?? null,
                offset: rec.offset,
                isDefinition: Boolean(rec.isDefinition)
            };
            const key = `${filePath}::${rec.symbolName}`;
            if (rec.kind === 'WEAK_DEF') {
                let arr: any[] | undefined = this.index.weakDefByCandidateKey.get(key);
                if (!arr) { arr = []; this.index.weakDefByCandidateKey.set(key, arr); }
                arr.push(entry);
            } else if (rec.kind === 'ALIAS_DEF') {
                let arr: any[] | undefined = this.index.aliasDefByFileSym.get(key);
                if (!arr) { arr = []; this.index.aliasDefByFileSym.set(key, arr); }
                arr.push(entry);
                let bySym: any[] | undefined = this.index.aliasDefIndexBySym.get(rec.symbolName);
                if (!bySym) { bySym = []; this.index.aliasDefIndexBySym.set(rec.symbolName, bySym); }
                bySym.push(entry);
            } else if (rec.kind === 'WEAK_DECL_NON_KSYM' || rec.kind === 'WEAK_DECL_KSYM') {
                let arr: any[] | undefined = this.index.weakDeclAuditByFileSym.get(key);
                if (!arr) { arr = []; this.index.weakDeclAuditByFileSym.set(key, arr); }
                arr.push(entry);
            }
        }
    }

    public registerFuncDefConditionality(filePath: string, meta: any): void {
        if (!this.index || !filePath || !meta) return;
        const defsBySym = new Map<string, any>();
        if (Array.isArray(meta.defs)) {
            for (const d of meta.defs) {
                if (d && d.sym) {
                    defsBySym.set(d.sym, {
                        effDepthMax: d.effDepthMax,
                        hasCorrupted: Boolean(d.hasCorrupted),
                        count: d.count || 1
                    });
                }
            }
        }
        this.index.fileCondMetaByFile.set(filePath, {
            parseStatus: meta.parseStatus || 'FULL',
            scopeCorruptedAtEof: Boolean(meta.scopeCorruptedAtEof),
            defsBySym,
            allMacros: new Set(Array.isArray(meta.allMacros) ? meta.allMacros : []),
            unparsedTopBraceTokens: new Set(Array.isArray(meta.unparsedTopBraceTokens) ? meta.unparsedTopBraceTokens : [])
        });
    }

    private _evaluateWeakAliasForCandidate(sourceFilePath: string | null, chosen: string, symbolName: string): { status: string; evidence: any[] | null } {
        if (!this.index || !chosen || !symbolName) {
            return { status: 'NONE', evidence: null };
        }
        const chosenKey = `${chosen}::${symbolName}`;
        const weakDefs: any[] | undefined = this.index.weakDefByCandidateKey.get(chosenKey);
        if (weakDefs && weakDefs.length > 0) {
            return {
                status: 'WEAK_DEF_ON_CHOSEN',
                evidence: weakDefs.map(r => ({
                    role: 'WEAK_DEF_ON_CHOSEN',
                    canonicalFilePath: r.canonicalFilePath,
                    kind: r.kind,
                    aliasTarget: null,
                    offset: r.offset
                }))
            };
        }

        const aliasEv: any[] = [];
        const callerKey = sourceFilePath ? `${sourceFilePath}::${symbolName}` : null;
        const callerAliases: any[] | undefined = callerKey ? this.index.aliasDefByFileSym.get(callerKey) : undefined;
        if (callerAliases && callerAliases.length > 0) {
            for (const r of callerAliases) {
                if (r.aliasTarget) {
                    aliasEv.push({
                        role: 'ALIAS_ON_CALLER',
                        canonicalFilePath: r.canonicalFilePath,
                        kind: r.kind,
                        aliasTarget: r.aliasTarget,
                        offset: r.offset
                    });
                }
            }
        }
        const chosenAliases: any[] | undefined = this.index.aliasDefByFileSym.get(chosenKey);
        if (chosenAliases && chosenAliases.length > 0) {
            for (const r of chosenAliases) {
                if (r.aliasTarget) {
                    aliasEv.push({
                        role: 'ALIAS_ON_CHOSEN',
                        canonicalFilePath: r.canonicalFilePath,
                        kind: r.kind,
                        aliasTarget: r.aliasTarget,
                        offset: r.offset
                    });
                }
            }
        }
        const allSymAliases: any[] = this.index.aliasDefIndexBySym.get(symbolName) || [];
        for (const r of allSymAliases) {
            if (r.canonicalFilePath !== chosen && r.canonicalFilePath !== sourceFilePath && r.aliasTarget) {
                aliasEv.push({
                    role: 'ALIAS_COMPETING_OTHER',
                    canonicalFilePath: r.canonicalFilePath,
                    kind: r.kind,
                    aliasTarget: r.aliasTarget,
                    offset: r.offset
                });
            }
        }
        if (aliasEv.length > 0) {
            return { status: 'ALIAS_ALTERNATE_TARGET', evidence: aliasEv };
        }
        return { status: 'NONE', evidence: null };
    }

    private _evaluateTargetDefConditionality(chosen: string, symbolName: string): { state: string; reason: string } {
        if (!this.index || !chosen || !symbolName) {
            return { state: 'COND_UNKNOWN', reason: 'C2_NOT_PARSED_BY_P2TU' };
        }
        const meta = this.index.fileCondMetaByFile.get(chosen);
        if (!meta) {
            return { state: 'COND_UNKNOWN', reason: 'C2_NOT_PARSED_BY_P2TU' };
        }
        if (meta.parseStatus !== 'FULL') {
            return { state: 'COND_UNKNOWN', reason: 'C1_PARSE_STATUS' };
        }
        if (meta.scopeCorruptedAtEof) {
            return { state: 'COND_UNKNOWN', reason: 'C1_SCOPE_CORRUPTED' };
        }
        const ambByFile = this.index.ambiguousStaticImplCatalog.get(symbolName);
        if (ambByFile && ambByFile.has(chosen)) {
            return { state: 'COND_UNKNOWN', reason: 'C4_AMBIG_STATIC' };
        }
        const def = meta.defsBySym.get(symbolName);
        if (!def) {
            return { state: 'COND_UNKNOWN', reason: 'C2_NOT_PARSED_BY_P2TU' };
        }
        if (meta.allMacros.has(symbolName)) {
            return { state: 'COND_UNKNOWN', reason: 'C3a_FILE_MACRO' };
        }
        if (meta.unparsedTopBraceTokens.has(symbolName)) {
            return { state: 'COND_UNKNOWN', reason: 'C3b_UNPARSED_BRACE_TOKEN' };
        }
        if (def.hasCorrupted) {
            return { state: 'COND_UNKNOWN', reason: 'C1_SCOPE_CORRUPTED' };
        }
        if (def.effDepthMax > 0) {
            return { state: 'COND_CONDITIONAL', reason: 'C5_EFF_DEPTH_GT_0' };
        }
        return { state: 'COND_UNCONDITIONAL', reason: 'OK' };
    }

    public getFileRegistry(): Map<string, FileEntry> {
        if (!this.index) return new Map();
        return new Map(this.index.fileRegistry);
    }

    public getFunctionCatalog(): FunctionEntry[] {
        if (!this.index) return [];
        return [...this.index.functionCatalog];
    }

    public getFolderTree(): FolderTree | null {
        if (!this.index) return null;
        return this.index.folderTree ? JSON.parse(JSON.stringify(this.index.folderTree)) : null;
    }

    public getProjectName(): string {
        return this.index?.projectName || 'unknown';
    }

    public getProjectRoot(): string {
        return this.index?.projectRoot || '';
    }

    public resolveFile(relativePath: string): FileEntry | undefined {
        return this.index?.fileRegistry.get(relativePath);
    }

    public buildFolderTree(filePaths: string[]): FolderTree {
        const root: FolderTree = {
            path: '',
            name: this.index?.projectName || 'root',
            children: [],
            fileCount: 0
        };
        for (const fp of filePaths) {
            const parts = fp.split('/').filter(p => p);
            let current = root;
            let currentPath = '';
            for (let i = 0; i < parts.length; i++) {
                const part = parts[i];
                currentPath = currentPath ? `${currentPath}/${part}` : part;
                let child = current.children.find(c => c.name === part);
                if (!child) {
                    child = { path: currentPath, name: part, children: [], fileCount: 0 };
                    current.children.push(child);
                }
                current = child;
                if (i === parts.length - 1) current.fileCount++;
            }
        }
        const countFiles = (node: FolderTree): number => {
            for (const child of node.children) {
                node.fileCount += countFiles(child);
            }
            return node.fileCount;
        };
        countFiles(root);
        return root;
    }
}
