/**
 * Stage 4-D Isolated Feature Integration & Boundary Verification Suite
 *
 * Scope (Rev.3 Design — Strict Isolation):
 * - R1-B: 4-specifier FS guard ('fs', 'node:fs', 'fs/promises', 'node:fs/promises'),
 *         verified-FD provenance tracking, PathLike normalization, fail-closed unaudited API trap.
 * - V-01: I-01 OPT-3 (SYNAPSE_RESOLVER_TRACE_DUMP) OFF / ON atomic redirect / Fail-Clean error injection.
 * - V-02: I-02 M2A-1 (SYNAPSE_REJOIN_BITSET) Set vs Bitset reachable parity & failure checks.
 *         NOTE: 5 structurally unreachable defensive branches ([0,2,0] non-contiguous duplicate,
 *         DUP_IDX, NON_MONOTONIC, RANGE_ERR, SET_MISMATCH) are intentionally NOT claimed as PASS
 *         and remain classified as UNVERIFIED / NOT REACHED (no production test hooks).
 * - V-03: 3-Layer contract (L1 direct 21/23-field WeakMap binding, L2 processFiles 6-combo routing
 *         & multiset-preserving graph parity, L3 ProjectionSessionStore & 35-field P2TU Ledger).
 * - V-06: I-06 M3-CA (SYNAPSE_SCANNER_BYPASS_CACHE) OFF cache hit, ON cache non-interference,
 *         Pass A/B duplicate 3 kinds, REALPATH_UNAVAILABLE_LEXICAL_ONLY fail-closed,
 *         and deterministic RunContext overlap lifecycle + intermediate vs retroactive downgrade.
 */

type FsGuardMode = 'BLOCK_ALL' | 'REDIRECT_SURGERY_ONLY';

interface RedirectedSurgeryCall {
  op: string;
  originalPath: string;
  redirectedPath: string;
}

interface BlockedProtectedAttempt {
  op: string;
  path: string;
}

interface FsGuardStats {
  mode: FsGuardMode;
  redirectSurgeryRoot: string | null;
  rawActualFsProtectedPathCalls: number;
  blockedProtectedAttempts: BlockedProtectedAttempt[];
  redirectedSurgeryCalls: RedirectedSurgeryCall[];
  verifiedOpenFdCount: number;
}

interface FsGuardController {
  setMode(mode: FsGuardMode, redirectSurgeryRoot?: string | null): void;
  setRealpathErrorMatcher(matcher: ((absPath: string) => Error | null) | null): void;
  setCreateWriteStreamErrorHook(
    hook: ((info: { originalPath: string; redirectedPath: string }) => Error | null) | null
  ): void;
  reset(): void;
  getStats(): FsGuardStats;
}

const FS_GUARD_CONTROLLER_SYMBOL = Symbol.for('synapse.phase4d.fsGuardController');

jest.mock('fs', () => {
  // Strictly private inside factory closure: never exported, never exposed externally.
  const actualFs = jest.requireActual('fs') as typeof import('fs');
  const actualFsPromises = actualFs.promises;
  const pathMod = jest.requireActual('path') as typeof import('path');
  const urlMod = jest.requireActual('url') as typeof import('url');
  const controllerSymbol = Symbol.for('synapse.phase4d.fsGuardController');

  const PROTECTED_ROOT = '/tmp/synapse_report';
  const PROTECTED_SURGERY = '/tmp/synapse_report/surgery';
  const TRACE_TEMP_RE = /^05_RESOLVER_TRACE_TEMP\.[A-Za-z0-9_-]+\.ndjson$/;
  const TRACE_FINAL_TMP_RE = /^05_RESOLVER_TRACE\.ndjson\.[A-Za-z0-9_-]+\.tmp$/;
  const isAllowedSurgeryFile = (rel: string): boolean =>
    rel === '05_RESOLVER_TRACE.ndjson' ||
    TRACE_TEMP_RE.test(rel) ||
    TRACE_FINAL_TMP_RE.test(rel);

  let mode: FsGuardMode = 'BLOCK_ALL';
  let redirectSurgeryRoot: string | null = null;
  let rawActualFsProtectedPathCalls = 0;
  let blockedProtectedAttempts: BlockedProtectedAttempt[] = [];
  let redirectedSurgeryCalls: RedirectedSurgeryCall[] = [];
  let realpathErrorMatcher: ((absPath: string) => Error | null) | null = null;
  let createWriteStreamErrorHook:
    | ((info: { originalPath: string; redirectedPath: string }) => Error | null)
    | null = null;

  // Strictly private verified FD registry: ONLY guarded openSync may add FDs;
  // ONLY successful closeSync may remove FDs; zero bypass helpers exist.
  const verifiedOpenFds = new Set<number>();

  const isProtectedPath = (absPath: string): boolean =>
    absPath === PROTECTED_ROOT || absPath.startsWith(PROTECTED_ROOT + '/');

  const normalizeFsPathArg = (raw: unknown): string => {
    if (typeof raw === 'string') {
      return pathMod.resolve(raw);
    }
    if (Buffer.isBuffer(raw)) {
      return pathMod.resolve(raw.toString('utf8'));
    }
    if (raw instanceof URL) {
      if (raw.protocol !== 'file:') {
        throw new Error(`UNSUPPORTED_URL_PROTOCOL_IN_FS_GUARD:${raw.protocol}`);
      }
      return pathMod.resolve(urlMod.fileURLToPath(raw));
    }
    throw new Error(`UNSUPPORTED_PATHLIKE_IN_FS_GUARD:${typeof raw}`);
  };

  const guardPathArg = (op: string, rawPath: unknown): { resolved: string; original: string } => {
    const abs = normalizeFsPathArg(rawPath);
    if (!isProtectedPath(abs)) {
      return { resolved: abs, original: abs };
    }

    if (mode === 'BLOCK_ALL') {
      blockedProtectedAttempts.push({ op, path: abs });
      throw new Error(`FORBIDDEN_SYNAPSE_REPORT_ACCESS:${op}:${abs}`);
    }

    // REDIRECT_SURGERY_ONLY
    if (abs === PROTECTED_ROOT) {
      blockedProtectedAttempts.push({ op, path: abs });
      throw new Error(`FORBIDDEN_SYNAPSE_REPORT_ROOT_ACCESS:${op}:${abs}`);
    }

    if (!redirectSurgeryRoot || isProtectedPath(pathMod.resolve(redirectSurgeryRoot))) {
      blockedProtectedAttempts.push({ op, path: abs });
      throw new Error(`INVALID_REDIRECT_SURGERY_ROOT:${op}:${abs}`);
    }

    const safeRedirectRoot = pathMod.resolve(redirectSurgeryRoot);
    if (abs === PROTECTED_SURGERY) {
      redirectedSurgeryCalls.push({ op, originalPath: abs, redirectedPath: safeRedirectRoot });
      return { resolved: safeRedirectRoot, original: abs };
    }

    if (abs.startsWith(PROTECTED_SURGERY + '/')) {
      const rel = abs.slice(PROTECTED_SURGERY.length + 1);
      if (!isAllowedSurgeryFile(rel)) {
        blockedProtectedAttempts.push({ op, path: abs });
        throw new Error(`FORBIDDEN_SYNAPSE_REPORT_UNEXPECTED_FILE:${op}:${abs}`);
      }
      const redirected = pathMod.resolve(safeRedirectRoot, rel);
      if (!redirected.startsWith(safeRedirectRoot + '/') || isProtectedPath(redirected)) {
        blockedProtectedAttempts.push({ op, path: abs });
        throw new Error(`REDIRECT_ESCAPE_BLOCKED:${op}:${redirected}`);
      }
      redirectedSurgeryCalls.push({ op, originalPath: abs, redirectedPath: redirected });
      return { resolved: redirected, original: abs };
    }

    blockedProtectedAttempts.push({ op, path: abs });
    throw new Error(`FORBIDDEN_SYNAPSE_REPORT_ACCESS:${op}:${abs}`);
  };

  const assertBeforeActualDispatch = (op: string, finalPath: string): void => {
    if (isProtectedPath(pathMod.resolve(finalPath))) {
      rawActualFsProtectedPathCalls++;
      throw new Error(`INTERNAL_GUARD_LEAK_BLOCKED:${op}:${finalPath}`);
    }
  };

  const assertVerifiedFd = (op: string, fd: unknown): number => {
    if (typeof fd !== 'number' || !Number.isInteger(fd) || !verifiedOpenFds.has(fd)) {
      throw new Error(`UNVERIFIED_FD_IN_FS_GUARD:${op}:${String(fd)}`);
    }
    return fd;
  };

  const wrapSinglePathSync = (apiName: string, fn: (...args: any[]) => any) => {
    return (p: unknown, ...rest: any[]) => {
      const { resolved } = guardPathArg(apiName, p);
      assertBeforeActualDispatch(apiName, resolved);
      return fn.call(actualFs, resolved, ...rest);
    };
  };

  const wrapDualPathSync = (apiName: string, fn: (...args: any[]) => any) => {
    return (p1: unknown, p2: unknown, ...rest: any[]) => {
      const g1 = guardPathArg(`${apiName}:arg0`, p1);
      const g2 = guardPathArg(`${apiName}:arg1`, p2);
      assertBeforeActualDispatch(`${apiName}:arg0`, g1.resolved);
      assertBeforeActualDispatch(`${apiName}:arg1`, g2.resolved);
      return fn.call(actualFs, g1.resolved, g2.resolved, ...rest);
    };
  };

  const wrapSinglePathPromise = (apiName: string, fn: (...args: any[]) => Promise<any>) => {
    return async (p: unknown, ...rest: any[]) => {
      const { resolved } = guardPathArg(`promises.${apiName}`, p);
      assertBeforeActualDispatch(`promises.${apiName}`, resolved);
      return fn.call(actualFsPromises, resolved, ...rest);
    };
  };

  const wrapDualPathPromise = (apiName: string, fn: (...args: any[]) => Promise<any>) => {
    return async (p1: unknown, p2: unknown, ...rest: any[]) => {
      const g1 = guardPathArg(`promises.${apiName}:arg0`, p1);
      const g2 = guardPathArg(`promises.${apiName}:arg1`, p2);
      assertBeforeActualDispatch(`promises.${apiName}:arg0`, g1.resolved);
      assertBeforeActualDispatch(`promises.${apiName}:arg1`, g2.resolved);
      return fn.call(actualFsPromises, g1.resolved, g2.resolved, ...rest);
    };
  };

  const controller: FsGuardController = {
    setMode(nextMode: FsGuardMode, nextRedirectRoot?: string | null): void {
      mode = nextMode;
      redirectSurgeryRoot = nextRedirectRoot ?? null;
    },
    setRealpathErrorMatcher(matcher: ((absPath: string) => Error | null) | null): void {
      realpathErrorMatcher = matcher;
    },
    setCreateWriteStreamErrorHook(
      hook: ((info: { originalPath: string; redirectedPath: string }) => Error | null) | null
    ): void {
      createWriteStreamErrorHook = hook;
    },
    reset(): void {
      mode = 'BLOCK_ALL';
      redirectSurgeryRoot = null;
      rawActualFsProtectedPathCalls = 0;
      blockedProtectedAttempts = [];
      redirectedSurgeryCalls = [];
      realpathErrorMatcher = null;
      createWriteStreamErrorHook = null;
    },
    getStats(): FsGuardStats {
      return {
        mode,
        redirectSurgeryRoot,
        rawActualFsProtectedPathCalls,
        blockedProtectedAttempts: blockedProtectedAttempts.slice(),
        redirectedSurgeryCalls: redirectedSurgeryCalls.slice(),
        verifiedOpenFdCount: verifiedOpenFds.size
      };
    }
  };

  // Audited fs/promises surface (matches Node fs/promises export shape; unknown props fail closed)
  const promisesTarget: Record<string, any> = {
    __esModule: true,
    constants: actualFs.constants,
    access: wrapSinglePathPromise('access', actualFsPromises.access),
    appendFile: wrapSinglePathPromise('appendFile', actualFsPromises.appendFile),
    copyFile: wrapDualPathPromise('copyFile', actualFsPromises.copyFile),
    lstat: wrapSinglePathPromise('lstat', actualFsPromises.lstat),
    mkdir: wrapSinglePathPromise('mkdir', actualFsPromises.mkdir),
    open: wrapSinglePathPromise('open', actualFsPromises.open),
    readdir: wrapSinglePathPromise('readdir', actualFsPromises.readdir),
    readFile: wrapSinglePathPromise('readFile', actualFsPromises.readFile),
    readlink: wrapSinglePathPromise('readlink', actualFsPromises.readlink),
    realpath: wrapSinglePathPromise('realpath', actualFsPromises.realpath),
    rename: wrapDualPathPromise('rename', actualFsPromises.rename),
    rm: wrapSinglePathPromise('rm', actualFsPromises.rm),
    rmdir: wrapSinglePathPromise('rmdir', actualFsPromises.rmdir),
    stat: wrapSinglePathPromise('stat', actualFsPromises.stat),
    symlink: wrapDualPathPromise('symlink', actualFsPromises.symlink),
    unlink: wrapSinglePathPromise('unlink', actualFsPromises.unlink),
    writeFile: wrapSinglePathPromise('writeFile', actualFsPromises.writeFile)
  };

  const guardedFsPromises: Record<string, any> = new Proxy(promisesTarget, {
    get(target, prop, receiver) {
      if (prop === 'default') return receiver;
      if (prop === 'then' || typeof prop === 'symbol') {
        return Reflect.get(target, prop, receiver);
      }
      if (Object.prototype.hasOwnProperty.call(target, prop)) {
        return target[prop];
      }
      return (..._args: unknown[]) => {
        throw new Error(`UNAUDITED_FS_API_ACCESSED:promises.${String(prop)}`);
      };
    }
  });

  // Audited fs surface (all 16 closure APIs + test harness path APIs; unknown props fail closed)
  const fsTarget: Record<string | symbol, any> = {
    __esModule: true,
    constants: actualFs.constants,
    ReadStream: actualFs.ReadStream,
    WriteStream: actualFs.WriteStream,
    Stats: actualFs.Stats,
    Dirent: actualFs.Dirent,
    promises: guardedFsPromises,

    // 12 audited closure path APIs + test harness path APIs
    createReadStream: wrapSinglePathSync('createReadStream', actualFs.createReadStream),
    createWriteStream: (p: unknown, ...rest: any[]) => {
      const { resolved, original } = guardPathArg('createWriteStream', p);
      assertBeforeActualDispatch('createWriteStream', resolved);
      const ws = actualFs.createWriteStream(resolved, ...(rest as [any]));
      if (createWriteStreamErrorHook) {
        const injectedErr = createWriteStreamErrorHook({
          originalPath: original,
          redirectedPath: resolved
        });
        if (injectedErr) {
          const origEnd = ws.end.bind(ws);
          (ws as any).end = (..._endArgs: any[]) => {
            ws.destroy(injectedErr);
            return ws;
          };
          void origEnd;
        }
      }
      return ws;
    },
    existsSync: wrapSinglePathSync('existsSync', actualFs.existsSync),
    mkdirSync: wrapSinglePathSync('mkdirSync', actualFs.mkdirSync),
    openSync: (p: unknown, ...rest: any[]) => {
      const { resolved } = guardPathArg('openSync', p);
      assertBeforeActualDispatch('openSync', resolved);
      const fd = actualFs.openSync(resolved, ...(rest as [any, any]));
      if (typeof fd === 'number' && Number.isInteger(fd)) {
        verifiedOpenFds.add(fd);
      }
      return fd;
    },
    readdirSync: wrapSinglePathSync('readdirSync', actualFs.readdirSync),
    readFileSync: wrapSinglePathSync('readFileSync', actualFs.readFileSync),
    realpathSync: (p: unknown, ...rest: any[]) => {
      const { resolved } = guardPathArg('realpathSync', p);
      assertBeforeActualDispatch('realpathSync', resolved);
      if (realpathErrorMatcher) {
        const err = realpathErrorMatcher(resolved);
        if (err) throw err;
      }
      return actualFs.realpathSync(resolved, ...(rest as [any]));
    },
    renameSync: wrapDualPathSync('renameSync', actualFs.renameSync),
    statSync: wrapSinglePathSync('statSync', actualFs.statSync),
    lstatSync: wrapSinglePathSync('lstatSync', actualFs.lstatSync),
    unlinkSync: wrapSinglePathSync('unlinkSync', actualFs.unlinkSync),
    writeFileSync: wrapSinglePathSync('writeFileSync', actualFs.writeFileSync),
    mkdtempSync: (prefix: unknown, ...rest: any[]) => {
      const { resolved } = guardPathArg('mkdtempSync', prefix);
      assertBeforeActualDispatch('mkdtempSync', resolved);
      // Preserve trailing dash/prefix semantics without altering prefix string
      const rawPrefix = typeof prefix === 'string' ? prefix : resolved;
      assertBeforeActualDispatch('mkdtempSync:raw', rawPrefix);
      return actualFs.mkdtempSync(rawPrefix, ...(rest as [any]));
    },
    rmSync: wrapSinglePathSync('rmSync', actualFs.rmSync),
    rmdirSync: wrapSinglePathSync('rmdirSync', actualFs.rmdirSync),
    readlinkSync: wrapSinglePathSync('readlinkSync', actualFs.readlinkSync),
    accessSync: wrapSinglePathSync('accessSync', actualFs.accessSync),
    appendFileSync: wrapSinglePathSync('appendFileSync', actualFs.appendFileSync),
    copyFileSync: wrapDualPathSync('copyFileSync', actualFs.copyFileSync),
    symlinkSync: wrapDualPathSync('symlinkSync', actualFs.symlinkSync),

    // 4 audited FD-only APIs with strict openSync provenance verification
    readSync: (fd: unknown, ...rest: any[]) => {
      const vfd = assertVerifiedFd('readSync', fd);
      return (actualFs.readSync as any)(vfd, ...rest);
    },
    writeSync: (fd: unknown, ...rest: any[]) => {
      const vfd = assertVerifiedFd('writeSync', fd);
      return (actualFs.writeSync as any)(vfd, ...rest);
    },
    fsyncSync: (fd: unknown) => {
      const vfd = assertVerifiedFd('fsyncSync', fd);
      return actualFs.fsyncSync(vfd);
    },
    closeSync: (fd: unknown) => {
      const vfd = assertVerifiedFd('closeSync', fd);
      actualFs.closeSync(vfd);
      // Remove ONLY after actualFs.closeSync succeeds without throwing.
      verifiedOpenFds.delete(vfd);
    }
  };

  Object.defineProperty(fsTarget, controllerSymbol, {
    value: controller,
    enumerable: false,
    configurable: false,
    writable: false
  });

  const guardedFs = new Proxy(fsTarget, {
    get(target, prop, receiver) {
      if (prop === 'default') return receiver;
      if (prop === 'then' || prop === controllerSymbol || typeof prop === 'symbol') {
        return Reflect.get(target, prop, receiver);
      }
      if (Object.prototype.hasOwnProperty.call(target, prop)) {
        return target[prop];
      }
      return (..._args: unknown[]) => {
        throw new Error(`UNAUDITED_FS_API_ACCESSED:${String(prop)}`);
      };
    }
  });

  return guardedFs;
});

jest.mock('fs/promises', () => (jest.requireMock('fs') as { promises: unknown }).promises);

import * as fs from 'fs';
import * as nodeFs from 'node:fs';
import * as fsPromises from 'fs/promises';
import * as nodeFsPromises from 'node:fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  DataPipeline,
  PipelineResult,
  expectedIsGhost,
  expectedVirtualTargetId
} from '../core/DataPipeline';
import { FileScanner, CodeSummary } from '../core/FileScanner';
import { CppScanner, RunContextLike } from '../core/CppScanner';
import { GhostPolicy } from '../core/GhostPolicy';
import { phaseManager } from '../core/PhaseManager';
import { ProjectMetadata } from '../core/ProjectMetadata';
import { SymbolIndex } from '../core/SymbolIndex';
import {
  ReportProjectionSessionStore,
  ReportProjectionIndex
} from '../core/reporting/ReportProjection';

function getFsGuard(): FsGuardController {
  const ctrl = (fs as unknown as Record<symbol, FsGuardController | undefined>)[
    FS_GUARD_CONTROLLER_SYMBOL
  ];
  if (!ctrl) {
    throw new Error('FS_GUARD_CONTROLLER_MISSING');
  }
  return ctrl;
}

const MANAGED_ENV_KEYS = [
  'SYNAPSE_RESOLVER_TRACE_DUMP',
  'SYNAPSE_RESOLVER_TRACE_DIR',
  'SYNAPSE_REJOIN_BITSET',
  'SYNAPSE_REJOIN_CALL_ONLY_META',
  'SYNAPSE_SCANNER_BYPASS_CACHE',
  'SYNAPSE_P2TU_AUDIT_DUMP',
  'SYNAPSE_P2TU_SURGERY_DIR',
  'SYNAPSE_REPORT_PROJECTION'
] as const;

const EXPECTED_21_META_KEYS = [
  'allCallSitesVerifiedExec',
  'callSiteEvidenceStatus',
  'csCount',
  'csTupleLayoutOk',
  'deliveryKind',
  'globalCandidateCount',
  'isUniqueWinner',
  'originRefId',
  'passedL2Hdr1',
  'rawProvenance',
  'resolutionKind',
  'resolutionSource',
  'sourceParseStatus',
  'staticCandEventId',
  'staticEdgeKey',
  'staticEdgeKeyStatus',
  'staticValidBuckets',
  'targetDefConditionality',
  'targetDefTag',
  'targetWeakAliasStatus',
  'winnerUniquenessMode'
].sort();

const EXPECTED_23_META_KEYS = [
  ...EXPECTED_21_META_KEYS,
  'targetDefCondReason',
  'targetWeakAliasEvidence'
].sort();

const EXPECTED_35_LEDGER_KEYS = [
  ...EXPECTED_23_META_KEYS,
  'from',
  'isCppSource',
  'observedEdgeKey',
  'observedMappedEdgeType',
  'originalTarget',
  'passedGhostFilter',
  'passedPreMapGuard',
  'passedToEdgeBuilder',
  'rawReferenceType',
  'runLocalRefId',
  'to',
  'weakMapBound'
].sort();

function snapshotManagedEnv(): Record<string, string | undefined> {
  const snap: Record<string, string | undefined> = {};
  for (const k of MANAGED_ENV_KEYS) {
    snap[k] = process.env[k];
  }
  return snap;
}

function clearManagedEnv(): void {
  for (const k of MANAGED_ENV_KEYS) {
    delete process.env[k];
  }
}

function restoreManagedEnv(snap: Record<string, string | undefined>): void {
  for (const k of MANAGED_ENV_KEYS) {
    if (snap[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = snap[k];
    }
  }
}

function initWorkspaceContext(tempRoot: string, projectName: string): void {
  (vscode.workspace as any).workspaceFolders = [
    { uri: { fsPath: tempRoot }, name: projectName, index: 0 }
  ];
  phaseManager.reset();
  const meta = ProjectMetadata.getInstance();
  meta.initialize(tempRoot, projectName);
  meta.loadSync();
  SymbolIndex.getInstance().initialize(projectName, tempRoot);
}

/**
 * Multiset-preserving graph normalization for L2 parity comparison.
 * Sorts arrays lexicographically WITHOUT converting edges to a Set so duplicate edges cannot be hidden.
 */
function normalizePipelineGraphMultiset(res: PipelineResult) {
  const nodeIds = res.nodes.map((n) => n.id).slice().sort();
  const edgeTuples = res.edges
    .map((e) => `${e.from}\0${e.to}\0${e.type}\0${typeof e.weight === 'number' ? e.weight : 1}`)
    .sort();
  return {
    nodeCount: res.nodes.length,
    edgeCount: res.edges.length,
    nodeIds,
    edgeTuples,
    resolutionStats: res.resolutionStats ?? null,
    edgeTypeDistribution: res.edgeTypeDistribution ?? null
  };
}

function normalizeProjectionIndex(idx: ReportProjectionIndex) {
  return {
    policyId: idx.policyId,
    preserveAllInclude: idx.preserveAllInclude,
    validCallEdgeKeys: Array.from(idx.validCallEdgeKeys).sort(),
    nonCppPassThroughKeys: Array.from(idx.nonCppPassThroughKeys).sort(),
    ssotExpectedCallWeights: Array.from(idx.ssotExpectedCallWeights.entries()).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
    ),
    callEdgeVerdictByKey: Array.from(idx.callEdgeVerdictByKey.entries()).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
    ),
    mappingErrorEdgeKeys: Array.from(idx.mappingErrorEdgeKeys).sort(),
    preFilterAudit: {
      ssotTotalEdges: idx.preFilterAudit.ssotTotalEdges,
      ssotCallEdges: idx.preFilterAudit.ssotCallEdges,
      ssotIncludeEdges: idx.preFilterAudit.ssotIncludeEdges,
      ssotOtherEdges: idx.preFilterAudit.ssotOtherEdges,
      rawCallRowCount: idx.preFilterAudit.rawCallRowCount,
      rawIncludeRowCount: idx.preFilterAudit.rawIncludeRowCount,
      rawOtherRowCount: idx.preFilterAudit.rawOtherRowCount,
      callPopulationStatus: idx.preFilterAudit.callPopulationStatus,
      gate3WeightStatus: idx.preFilterAudit.gate3WeightStatus,
      validCallEdgeCount: idx.preFilterAudit.validCallEdgeCount
    }
  };
}

function createCppFixture(tempRoot: string): string[] {
  const srcDir = path.join(tempRoot, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(
    path.join(srcDir, 'helper.h'),
    '#pragma once\nint compute_value(int x);\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(srcDir, 'helper.c'),
    '#include "helper.h"\nint compute_value(int x) { return x + 1; }\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(srcDir, 'main.c'),
    '#include "helper.h"\nint run_entry(void) { return compute_value(41); }\n',
    'utf8'
  );
  return ['src/helper.h', 'src/helper.c', 'src/main.c'];
}

function makeFreshRejoinReport(resolvedLen: number, expandedLen: number, accounting: any) {
  return {
    rejoinStatus: 'GHOST_EXPANDER_REJOIN_UNVERIFIED',
    resolvedRefsCount: resolvedLen,
    expandedRefsCount: expandedLen,
    expectedSurvivingCount: 0,
    expectedDroppedCount: 0,
    accountingDroppedCount: accounting ? accounting.droppedCount : -1,
    createdExtraCount: accounting ? accounting.createdExtraCount : -1,
    balanceStatus: accounting ? accounting.balanceStatus : 'MISSING',
    bijectionRangeOk: true,
    bijectionUniqueOk: true,
    bijectionMonotonicOk: true,
    bijectionExactSetOk: true,
    field7MatchOk: true,
    firstMismatch: null as any
  };
}

function buildSyntheticResolvedAndExpanded(count: number, includeDroppedBuildAsset: boolean) {
  const resolved: any[] = [];
  const expanded: any[] = [];
  let dropped = 0;

  for (let i = 0; i < count; i++) {
    const isDropItem = includeDroppedBuildAsset && i === Math.floor(count / 2);
    const refType = i % 3 === 0 ? 'api_call' : i % 3 === 1 ? 'dependency' : 'import';
    const srcRef: any = {
      sourceId: `src/mod_${i}.c`,
      targetId: isDropItem ? 'Makefile' : `src/target_${i}.c`,
      referenceType: refType,
      originalTarget: isDropItem ? 'Makefile' : `target_${i}`,
      resolutionKind: isDropItem ? 'unresolved' : 'direct',
      candidateCount: 1,
      originRefId: `run-synth::src/mod_${i}.c::scanRef#${i}`,
      deliveryKind: 'NEWLY_GENERATED_IN_RUN',
      callSiteEvidenceStatus: 'VERIFIED_EXEC',
      csCount: 1,
      csTupleLayoutOk: true,
      allCallSitesVerifiedExec: true,
      rawProvenance: 'SYNTH',
      sourceParseStatus: 'FULL',
      resolutionSource: 'DIRECT',
      targetDefTag: 'DEF',
      globalCandidateCount: 1,
      winnerUniquenessMode: 'UNIQUE',
      isUniqueWinner: true,
      passedL2Hdr1: true,
      targetWeakAliasStatus: 'NONE',
      targetWeakAliasEvidence: ['ev_1'],
      targetDefConditionality: 'UNCONDITIONAL',
      targetDefCondReason: 'NONE_REASON',
      staticEdgeKey: `src/mod_${i}.c::src/target_${i}.c::CALL`,
      staticEdgeKeyStatus: 'EXACT',
      staticCandEventId: `evt#${i}`,
      staticValidBuckets: ['B1']
    };
    resolved.push(srcRef);

    if (isDropItem) {
      dropped++;
    } else {
      expanded.push({
        sourceId: srcRef.sourceId,
        referenceType: srcRef.referenceType,
        originalTarget: srcRef.originalTarget,
        resolutionKind: srcRef.resolutionKind,
        candidateCount: srcRef.candidateCount,
        isGhost: expectedIsGhost(srcRef),
        targetId: expectedVirtualTargetId(srcRef)
      });
    }
  }

  return {
    resolved,
    expansionResult: {
      expandedReferences: expanded,
      accounting: {
        createdExtraCount: 0,
        balanceStatus: 'BALANCED',
        droppedCount: dropped
      }
    }
  };
}

describe('Stage 4-D — Isolated Phase 3 Feature Integration & Boundary Verification', () => {
  let tempRoot: string;
  let envBefore: Record<string, string | undefined>;
  let origWorkspaceFolders: typeof vscode.workspace.workspaceFolders;

  beforeEach(() => {
    envBefore = snapshotManagedEnv();
    clearManagedEnv();
    origWorkspaceFolders = vscode.workspace.workspaceFolders;

    getFsGuard().reset();
    (FileScanner as any).cache.clear();
    ReportProjectionSessionStore.clearAll();
    phaseManager.reset();

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-phase4d-'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    restoreManagedEnv(envBefore);
    (vscode.workspace as any).workspaceFolders = origWorkspaceFolders;
    (FileScanner as any).cache.clear();
    ReportProjectionSessionStore.clearAll();
    phaseManager.reset();

    const statsBeforeCleanup = getFsGuard().getStats();
    expect(statsBeforeCleanup.rawActualFsProtectedPathCalls).toBe(0);
    expect(statsBeforeCleanup.verifiedOpenFdCount).toBe(0);
    expect(CppScanner.getActiveRunContextCount()).toBe(0);

    // Verify all 7 managed env vars were restored identically
    for (const k of MANAGED_ENV_KEYS) {
      expect(process.env[k]).toBe(envBefore[k]);
    }
    expect((FileScanner as any).cache.size).toBe(0);
    expect(ReportProjectionSessionStore.get(tempRoot)).toBeNull();

    getFsGuard().reset();
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
    expect(fs.existsSync(tempRoot)).toBe(false);
    expect(getFsGuard().getStats().rawActualFsProtectedPathCalls).toBe(0);
  });

  // =========================================================================
  // R1-B: FS Guard Self-Verification (4 specifiers, PathLike, FD provenance)
  // =========================================================================
  describe('R1-B — FS Guard Integrity & Fail-Closed Self-Verification', () => {
    it('R1-B-1: All 4 specifiers share guarded proxies and fail closed on unaudited APIs', async () => {
      // Same guarded proxy across 'fs' and 'node:fs'
      expect(fs).toBe(nodeFs);
      // Same guarded promises proxy across 'fs/promises', 'node:fs/promises', and fs.promises
      expect(fsPromises).toBe(nodeFsPromises);
      expect(fsPromises).toBe(fs.promises);
      expect(nodeFsPromises).toBe(nodeFs.promises);

      // Unaudited APIs on both fs and fs/promises fail closed
      expect(() => (fs as any).chmodSync(tempRoot, 0o600)).toThrow(/UNAUDITED_FS_API_ACCESSED:chmodSync/);
      expect(() => (nodeFs as any).utimesSync(tempRoot, new Date(), new Date())).toThrow(
        /UNAUDITED_FS_API_ACCESSED:utimesSync/
      );
      expect(() => (fsPromises as any).chmod(tempRoot, 0o600)).toThrow(
        /UNAUDITED_FS_API_ACCESSED:promises\.chmod/
      );
      expect(() => (nodeFsPromises as any).chown(tempRoot, 0, 0)).toThrow(
        /UNAUDITED_FS_API_ACCESSED:promises\.chown/
      );

      // Protected paths blocked through fs/promises and node:fs/promises as well
      await expect(
        fsPromises.readFile('/tmp/synapse_report/surgery/05_RESOLVER_TRACE.ndjson', 'utf8')
      ).rejects.toThrow(/FORBIDDEN_SYNAPSE_REPORT_ACCESS/);
      await expect(
        nodeFsPromises.stat('/tmp/synapse_report')
      ).rejects.toThrow(/FORBIDDEN_SYNAPSE_REPORT_ACCESS/);

      expect(getFsGuard().getStats().rawActualFsProtectedPathCalls).toBe(0);
    });

    it('R1-B-2: PathLike normalization (string, Buffer, URL), dual-path renameSync, and REDIRECT_SURGERY_ONLY boundaries', () => {
      const targetStr = '/tmp/synapse_report/surgery/05_RESOLVER_TRACE.ndjson';
      const targetBuf = Buffer.from(targetStr, 'utf8');
      const targetUrl = new URL(`file://${targetStr}`);

      // BLOCK_ALL rejects string, Buffer, URL, and unsupported PathLike
      expect(() => fs.existsSync(targetStr)).toThrow(/FORBIDDEN_SYNAPSE_REPORT_ACCESS/);
      expect(() => fs.existsSync(targetBuf)).toThrow(/FORBIDDEN_SYNAPSE_REPORT_ACCESS/);
      expect(() => fs.existsSync(targetUrl)).toThrow(/FORBIDDEN_SYNAPSE_REPORT_ACCESS/);
      expect(() => (fs as any).existsSync({ toString: () => targetStr })).toThrow(
        /UNSUPPORTED_PATHLIKE_IN_FS_GUARD/
      );

      // Dual-path renameSync blocks when EITHER oldPath or newPath hits protected path
      const safeFile = path.join(tempRoot, 'safe.txt');
      fs.writeFileSync(safeFile, 'ok', 'utf8');
      expect(() => fs.renameSync(safeFile, targetStr)).toThrow(/FORBIDDEN_SYNAPSE_REPORT_ACCESS/);
      expect(() => fs.renameSync(targetStr, safeFile)).toThrow(/FORBIDDEN_SYNAPSE_REPORT_ACCESS/);

      // REDIRECT_SURGERY_ONLY still blocks root /tmp/synapse_report and unexpected surgery filenames
      const isoSurgery = path.join(tempRoot, 'isolated_synapse_report', 'surgery');
      getFsGuard().setMode('REDIRECT_SURGERY_ONLY', isoSurgery);

      expect(() => fs.existsSync('/tmp/synapse_report')).toThrow(/FORBIDDEN_SYNAPSE_REPORT_ROOT_ACCESS/);
      expect(() => fs.existsSync('/tmp/synapse_report/other/file.json')).toThrow(
        /FORBIDDEN_SYNAPSE_REPORT_ACCESS/
      );
      expect(() => fs.existsSync('/tmp/synapse_report/surgery/unexpected.ndjson')).toThrow(
        /FORBIDDEN_SYNAPSE_REPORT_UNEXPECTED_FILE/
      );

      expect(getFsGuard().getStats().rawActualFsProtectedPathCalls).toBe(0);
    });

    it('R1-B-3: Verified-FD provenance tracks openSync -> read/write/fsync -> closeSync strictly', () => {
      // Unverified FD is rejected across all 4 FD APIs
      expect(() => fs.readSync(999999, Buffer.alloc(4), 0, 4, 0)).toThrow(/UNVERIFIED_FD_IN_FS_GUARD/);
      expect(() => fs.writeSync(999999, 'x')).toThrow(/UNVERIFIED_FD_IN_FS_GUARD/);
      expect(() => fs.fsyncSync(999999)).toThrow(/UNVERIFIED_FD_IN_FS_GUARD/);
      expect(() => fs.closeSync(999999)).toThrow(/UNVERIFIED_FD_IN_FS_GUARD/);

      // openSync registers FD, allows write/fsync/close, then removes FD on successful closeSync
      const fpath = path.join(tempRoot, 'fd_test.txt');
      const fd = fs.openSync(fpath, 'w+');
      expect(getFsGuard().getStats().verifiedOpenFdCount).toBeGreaterThanOrEqual(1);
      fs.writeSync(fd, 'hello');
      fs.fsyncSync(fd);
      const readBuf = Buffer.alloc(5);
      const bytesRead = fs.readSync(fd, readBuf, 0, 5, 0);
      expect(bytesRead).toBe(5);
      expect(readBuf.toString('utf8')).toBe('hello');
      fs.closeSync(fd);

      // Reusing closed FD fails closed immediately
      expect(() => fs.writeSync(fd, 'again')).toThrow(/UNVERIFIED_FD_IN_FS_GUARD/);
      expect(() => fs.closeSync(fd)).toThrow(/UNVERIFIED_FD_IN_FS_GUARD/);
    });
  });

  // =========================================================================
  // V-01: I-01 OPT-3 (SYNAPSE_RESOLVER_TRACE_DUMP)
  // =========================================================================
  describe('V-01 — I-01 OPT-3 (SYNAPSE_RESOLVER_TRACE_DUMP)', () => {
    it('V-01-1: Default OFF (unset, "0", "true") makes zero /tmp/synapse_report accesses', async () => {
      const files = createCppFixture(tempRoot);

      for (const val of [undefined, '0', 'true']) {
        if (val === undefined) delete process.env.SYNAPSE_RESOLVER_TRACE_DUMP;
        else process.env.SYNAPSE_RESOLVER_TRACE_DUMP = val;

        getFsGuard().reset();
        getFsGuard().setMode('BLOCK_ALL');
        initWorkspaceContext(tempRoot, 'v01-off');

        const res = await new DataPipeline().processFiles(files, tempRoot);
        expect(res.nodes.length).toBeGreaterThan(0);

        const stats = getFsGuard().getStats();
        expect(stats.blockedProtectedAttempts.length).toBe(0);
        expect(stats.redirectedSurgeryCalls.length).toBe(0);
        expect(stats.rawActualFsProtectedPathCalls).toBe(0);
      }
    });

    it('V-01-2: Opt-in ON ("1") writes atomic 05_RESOLVER_TRACE.ndjson in isolated surgery dir with zero temp leftovers', async () => {
      const files = createCppFixture(tempRoot);
      const isoSurgery = path.join(tempRoot, 'isolated_synapse_report', 'surgery');

      process.env.SYNAPSE_RESOLVER_TRACE_DUMP = '1';
      getFsGuard().setMode('REDIRECT_SURGERY_ONLY', isoSurgery);
      initWorkspaceContext(tempRoot, 'v01-on');

      const res = await new DataPipeline().processFiles(files, tempRoot);
      expect(res.nodes.length).toBeGreaterThan(0);

      const finalTracePath = path.join(isoSurgery, '05_RESOLVER_TRACE.ndjson');

      expect(fs.existsSync(finalTracePath)).toBe(true);
      expect(fs.readdirSync(isoSurgery).sort()).toEqual(['05_RESOLVER_TRACE.ndjson']);

      const lines = fs
        .readFileSync(finalTracePath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      expect(lines.length).toBeGreaterThanOrEqual(1);
      const footer = lines[lines.length - 1];
      expect(footer._metadata).toBeDefined();
      expect(footer._metadata.totalRecorded).toBe(lines.length - 1);
      expect(typeof footer._metadata.totalAttempted).toBe('number');

      const stats = getFsGuard().getStats();
      expect(stats.redirectedSurgeryCalls.length).toBeGreaterThan(0);
      expect(stats.blockedProtectedAttempts.length).toBe(0);
      expect(stats.rawActualFsProtectedPathCalls).toBe(0);
    });

    it('V-01-3: PASS 1 and PASS 2 stream errors Fail-Clean without deleting pre-existing sentinel trace file', async () => {
      const files = createCppFixture(tempRoot);
      const isoSurgery = path.join(tempRoot, 'isolated_synapse_report', 'surgery');
      fs.mkdirSync(isoSurgery, { recursive: true });
      const sentinelPath = path.join(isoSurgery, '05_RESOLVER_TRACE.ndjson');
      const sentinelPayload = '{"_sentinel":"PREVIOUS_GOOD_TRACE"}\n';
      fs.writeFileSync(sentinelPath, sentinelPayload, 'utf8');

      // Case A: PASS 1 stream error
      process.env.SYNAPSE_RESOLVER_TRACE_DUMP = '1';
      getFsGuard().setMode('REDIRECT_SURGERY_ONLY', isoSurgery);
      getFsGuard().setCreateWriteStreamErrorHook(({ originalPath }) =>
        /05_RESOLVER_TRACE_TEMP\.[A-Za-z0-9_-]+\.ndjson$/.test(originalPath)
          ? new Error('INJECTED_PASS1_STREAM_ERR')
          : null
      );
      initWorkspaceContext(tempRoot, 'v01-fail-p1');
      const resP1 = await new DataPipeline().processFiles(files, tempRoot);
      expect(resP1.nodes.length).toBeGreaterThan(0);
      expect(fs.readdirSync(isoSurgery).sort()).toEqual(['05_RESOLVER_TRACE.ndjson']);
      expect(fs.readFileSync(sentinelPath, 'utf8')).toBe(sentinelPayload);

      // Case B: PASS 2 stream error
      getFsGuard().setCreateWriteStreamErrorHook(({ originalPath }) =>
        /05_RESOLVER_TRACE\.ndjson\.[A-Za-z0-9_-]+\.tmp$/.test(originalPath)
          ? new Error('INJECTED_PASS2_STREAM_ERR')
          : null
      );
      initWorkspaceContext(tempRoot, 'v01-fail-p2');
      const resP2 = await new DataPipeline().processFiles(files, tempRoot);
      expect(resP2.nodes.length).toBeGreaterThan(0);
      expect(fs.readdirSync(isoSurgery).sort()).toEqual(['05_RESOLVER_TRACE.ndjson']);
      expect(fs.readFileSync(sentinelPath, 'utf8')).toBe(sentinelPayload);
      expect(getFsGuard().getStats().rawActualFsProtectedPathCalls).toBe(0);
    });
  });

  // =========================================================================
  // V-02: I-02 M2A-1 (Rejoin Bitset vs Legacy Set)
  // Unreachable 5 branches ([0,2,0], DUP_IDX, NON_MONOTONIC, RANGE_ERR, SET_MISMATCH)
  // are NOT tested here and remain explicitly UNVERIFIED / NOT REACHED.
  // =========================================================================
  describe('V-02 — I-02 M2A-1 (Rejoin Bitset vs Legacy Set Reachable Parity)', () => {
    const verifyRejoin = (DataPipeline as any).verifyAndBindGhostExpanderRejoin as (
      resolvedReferences: any[],
      expansionResult: any,
      originMetaByExpandedRef: WeakMap<object, any>,
      rejoinReport: any,
      opts: { useBitset: boolean; callOnlyMetaMode: boolean }
    ) => void;

    it('V-02-1: Set and Bitset produce identical verified results across byte boundaries N ∈ {0,1,7,8,9,16,65}', () => {
      for (const n of [0, 1, 7, 8, 9, 16, 65]) {
        for (const withDrop of [false, true]) {
          if (n === 0 && withDrop) continue;
          const { resolved, expansionResult } = buildSyntheticResolvedAndExpanded(n, withDrop);
          const wmSet = new WeakMap<object, any>();
          const wmBit = new WeakMap<object, any>();
          const repSet = makeFreshRejoinReport(
            resolved.length,
            expansionResult.expandedReferences.length,
            expansionResult.accounting
          );
          const repBit = makeFreshRejoinReport(
            resolved.length,
            expansionResult.expandedReferences.length,
            expansionResult.accounting
          );

          verifyRejoin(resolved, expansionResult, wmSet, repSet, {
            useBitset: false,
            callOnlyMetaMode: false
          });
          verifyRejoin(resolved, expansionResult, wmBit, repBit, {
            useBitset: true,
            callOnlyMetaMode: false
          });

          expect(repSet.rejoinStatus).toBe('GHOST_EXPANDER_REJOIN_VERIFIED');
          expect(repBit).toEqual(repSet);
          for (const expRef of expansionResult.expandedReferences) {
            expect(wmBit.get(expRef)).toEqual(wmSet.get(expRef));
          }
        }
      }
    });

    it('V-02-2: Accounting/cardinality mismatch fails closed with zero WeakMap bindings on both paths', () => {
      const variants = [
        (er: any) => {
          er.accounting.createdExtraCount = 1;
        },
        (er: any) => {
          er.accounting.balanceStatus = 'UNBALANCED';
        },
        (er: any) => {
          er.expandedReferences.pop();
        },
        (er: any) => {
          er.accounting.droppedCount += 1;
        }
      ];

      for (const mutate of variants) {
        const { resolved, expansionResult } = buildSyntheticResolvedAndExpanded(9, true);
        mutate(expansionResult);
        for (const useBitset of [false, true]) {
          const wm = new WeakMap<object, any>();
          const rep = makeFreshRejoinReport(
            resolved.length,
            expansionResult.expandedReferences.length,
            expansionResult.accounting
          );
          verifyRejoin(resolved, expansionResult, wm, rep, {
            useBitset,
            callOnlyMetaMode: false
          });
          expect(rep.rejoinStatus).toBe('GHOST_EXPANDER_REJOIN_UNVERIFIED');
          expect(rep.firstMismatch).toBe('CARDINALITY_OR_ACCOUNTING_MISMATCH');
          for (const expRef of expansionResult.expandedReferences) {
            expect(wm.has(expRef)).toBe(false);
          }
        }
      }
    });

    it('V-02-3: 7-field mismatch sets field7MatchOk=false and performs zero WeakMap bindings on both paths', () => {
      const { resolved, expansionResult } = buildSyntheticResolvedAndExpanded(8, false);
      expansionResult.expandedReferences[3].targetId = 'src/tampered.c';

      for (const useBitset of [false, true]) {
        const wm = new WeakMap<object, any>();
        const rep = makeFreshRejoinReport(
          resolved.length,
          expansionResult.expandedReferences.length,
          expansionResult.accounting
        );
        verifyRejoin(resolved, expansionResult, wm, rep, {
          useBitset,
          callOnlyMetaMode: false
        });
        expect(rep.rejoinStatus).toBe('GHOST_EXPANDER_REJOIN_UNVERIFIED');
        expect(rep.field7MatchOk).toBe(false);
        for (const expRef of expansionResult.expandedReferences) {
          expect(wm.has(expRef)).toBe(false);
        }
      }
    });
  });

  // =========================================================================
  // V-03: 3-Layer Contract (L1 direct 21/23-field, L2 processFiles 6-combo, L3 Projection & 35-field Ledger)
  // =========================================================================
  describe('V-03 — P2TU x Projection x I-02 x I-03 (3-Layer Verification)', () => {
    it('V-03-L1: Direct verifyAndBindGhostExpanderRejoin enforces exact 23-field vs CALL-only 21-field contract', () => {
      const verifyRejoin = (DataPipeline as any).verifyAndBindGhostExpanderRejoin as (
        resolvedReferences: any[],
        expansionResult: any,
        originMetaByExpandedRef: WeakMap<object, any>,
        rejoinReport: any,
        opts: { useBitset: boolean; callOnlyMetaMode: boolean }
      ) => void;

      const { resolved, expansionResult } = buildSyntheticResolvedAndExpanded(6, false);

      // Mode 1: callOnlyMetaMode = false -> all reference types bound with exact 23 keys
      const wm23 = new WeakMap<object, any>();
      const rep23 = makeFreshRejoinReport(
        resolved.length,
        expansionResult.expandedReferences.length,
        expansionResult.accounting
      );
      verifyRejoin(resolved, expansionResult, wm23, rep23, {
        useBitset: true,
        callOnlyMetaMode: false
      });
      expect(rep23.rejoinStatus).toBe('GHOST_EXPANDER_REJOIN_VERIFIED');
      for (const expRef of expansionResult.expandedReferences) {
        expect(wm23.has(expRef)).toBe(true);
        const meta = wm23.get(expRef);
        expect(Object.keys(meta).sort()).toEqual(EXPECTED_23_META_KEYS);
      }

      // Mode 2: callOnlyMetaMode = true -> ONLY CALL refs bound with exact 21 keys (no 2 extra keys)
      const wm21 = new WeakMap<object, any>();
      const rep21 = makeFreshRejoinReport(
        resolved.length,
        expansionResult.expandedReferences.length,
        expansionResult.accounting
      );
      verifyRejoin(resolved, expansionResult, wm21, rep21, {
        useBitset: true,
        callOnlyMetaMode: true
      });
      expect(rep21.rejoinStatus).toBe('GHOST_EXPANDER_REJOIN_VERIFIED');
      let boundCallCount = 0;
      let skippedNonCallCount = 0;
      for (const expRef of expansionResult.expandedReferences) {
        if (expRef.referenceType === 'api_call') {
          boundCallCount++;
          expect(wm21.has(expRef)).toBe(true);
          const meta = wm21.get(expRef);
          expect(Object.keys(meta).sort()).toEqual(EXPECTED_21_META_KEYS);
          expect(Object.prototype.hasOwnProperty.call(meta, 'targetWeakAliasEvidence')).toBe(false);
          expect(Object.prototype.hasOwnProperty.call(meta, 'targetDefCondReason')).toBe(false);
        } else {
          skippedNonCallCount++;
          expect(wm21.has(expRef)).toBe(false);
        }
      }
      expect(boundCallCount).toBeGreaterThan(0);
      expect(skippedNonCallCount).toBeGreaterThan(0);
    });

    it('V-03-L2 & L3 (V-03-1..V-03-6): 6 env combinations verify routing, multiset graph parity, Projection store, and 35-field P2TU Ledger', async () => {
      const files = createCppFixture(tempRoot);

      interface ComboSpec {
        id: string;
        p2tuDump: boolean;
        projection: boolean;
        rejoinBitset: boolean;
        callOnlyMeta: boolean;
        expectedOpts: { useBitset: boolean; callOnlyMetaMode: boolean };
      }

      const combos: ComboSpec[] = [
        {
          id: 'V-03-1',
          p2tuDump: false,
          projection: true,
          rejoinBitset: false,
          callOnlyMeta: false,
          expectedOpts: { useBitset: false, callOnlyMetaMode: false }
        },
        {
          id: 'V-03-2',
          p2tuDump: false,
          projection: true,
          rejoinBitset: true,
          callOnlyMeta: false,
          expectedOpts: { useBitset: true, callOnlyMetaMode: false }
        },
        {
          id: 'V-03-3',
          p2tuDump: false,
          projection: true,
          rejoinBitset: false,
          callOnlyMeta: true,
          expectedOpts: { useBitset: false, callOnlyMetaMode: true }
        },
        {
          id: 'V-03-4',
          p2tuDump: false,
          projection: true,
          rejoinBitset: true,
          callOnlyMeta: true,
          expectedOpts: { useBitset: true, callOnlyMetaMode: true }
        },
        {
          id: 'V-03-5',
          p2tuDump: true,
          projection: true,
          rejoinBitset: true,
          callOnlyMeta: true,
          expectedOpts: { useBitset: true, callOnlyMetaMode: false }
        },
        {
          id: 'V-03-6',
          p2tuDump: true,
          projection: false,
          rejoinBitset: true,
          callOnlyMeta: true,
          expectedOpts: { useBitset: true, callOnlyMetaMode: false }
        }
      ];

      let baselineGraph: ReturnType<typeof normalizePipelineGraphMultiset> | null = null;
      let baselineProjection: ReturnType<typeof normalizeProjectionIndex> | null = null;

      for (const c of combos) {
        clearManagedEnv();
        const p2tuDir = path.join(tempRoot, `p2tu_${c.id}`);
        if (c.p2tuDump) {
          process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';
          process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;
        }
        if (c.projection) process.env.SYNAPSE_REPORT_PROJECTION = '1';
        if (c.rejoinBitset) process.env.SYNAPSE_REJOIN_BITSET = '1';
        if (c.callOnlyMeta) process.env.SYNAPSE_REJOIN_CALL_ONLY_META = '1';

        getFsGuard().setMode('BLOCK_ALL');
        ReportProjectionSessionStore.clearAll();
        (FileScanner as any).cache.clear();
        initWorkspaceContext(tempRoot, c.id);

        const observedOpts: Array<{ useBitset: boolean; callOnlyMetaMode: boolean }> = [];
        const origVerify = (DataPipeline as any).verifyAndBindGhostExpanderRejoin;
        const cleanSpy = jest
          .spyOn(DataPipeline as any, 'verifyAndBindGhostExpanderRejoin')
          .mockImplementation((...args: any[]) => {
            observedOpts.push({
              useBitset: Boolean(args[4]?.useBitset),
              callOnlyMetaMode: Boolean(args[4]?.callOnlyMetaMode)
            });
            return origVerify.apply(DataPipeline, args);
          });

        const res = await new DataPipeline().processFiles(files, tempRoot);
        cleanSpy.mockRestore();

        // Layer 2: Verify exact flag routing & multiset-preserving graph parity
        expect(observedOpts).toEqual([c.expectedOpts]);
        const normGraph = normalizePipelineGraphMultiset(res);
        if (!baselineGraph) {
          baselineGraph = normGraph;
          expect(baselineGraph.edgeCount).toBeGreaterThanOrEqual(2);
        } else {
          expect(normGraph).toEqual(baselineGraph);
        }

        // Layer 3A: Projection Session Store
        const sessionEntry = ReportProjectionSessionStore.get(tempRoot);
        if (c.projection) {
          expect(sessionEntry).not.toBeNull();
          const normProj = normalizeProjectionIndex(sessionEntry!.projectionIndex);
          expect(normProj.preFilterAudit.gate3WeightStatus).toBe('PASS');
          expect(normProj.preFilterAudit.rawCallRowCount).toBeGreaterThanOrEqual(1);
          expect(normProj.preFilterAudit.rawIncludeRowCount).toBeGreaterThanOrEqual(1);
          if (!baselineProjection) {
            baselineProjection = normProj;
          } else {
            expect(normProj).toEqual(baselineProjection);
          }
        } else {
          expect(sessionEntry).toBeNull();
        }

        // Layer 3B: P2TU Ledger 35-field schema & emitted weakMapBound (ONLY on P2TU_DUMP=1 cases)
        if (c.p2tuDump) {
          const summaryPath = path.join(p2tuDir, 'P2TU_REJOIN_AND_LEDGER_SUMMARY.json');
          const ledgerPath = path.join(p2tuDir, 'VALID_REFS_LEDGER.ndjson');
          expect(fs.existsSync(summaryPath)).toBe(true);
          expect(fs.existsSync(ledgerPath)).toBe(true);

          const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
          expect(summary.rejoinReport.rejoinStatus).toBe('GHOST_EXPANDER_REJOIN_VERIFIED');
          expect(summary.rejoinReport.weakMapMissCount).toBe(0);
          expect(summary.conservationChecks.status).toBe('CONSERVATION_VERIFIED');

          const rows = fs
            .readFileSync(ledgerPath, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
          expect(rows.length).toBeGreaterThanOrEqual(2);

          let sawCall = false;
          let sawNonCall = false;
          for (const row of rows) {
            expect(Object.keys(row).sort()).toEqual(EXPECTED_35_LEDGER_KEYS);
            // Actual emitted Ledger field (not recomputed by test)
            expect(row.weakMapBound).toBe(true);
            if (row.observedMappedEdgeType === 'CALL') sawCall = true;
            else sawNonCall = true;
          }
          expect(sawCall).toBe(true);
          expect(sawNonCall).toBe(true);
        }

        expect(getFsGuard().getStats().rawActualFsProtectedPathCalls).toBe(0);
      }
    });
  });

  // =========================================================================
  // V-06: I-06 M3-CA (SYNAPSE_SCANNER_BYPASS_CACHE & RunContext Lifecycle)
  // =========================================================================
  describe('V-06 — I-06 M3-CA (Scanner Cache Bypass, Duplicate Fail-Closed & Overlap Lifecycle)', () => {
    it('V-06-1: Default OFF preserves FileScanner.cache population and cache hit reuse', async () => {
      const files = createCppFixture(tempRoot);
      initWorkspaceContext(tempRoot, 'v06-off');

      const cacheMap: Map<string, { summary: CodeSummary; mtime: number }> = (FileScanner as any).cache;
      expect(cacheMap.size).toBe(0);

      await new DataPipeline().processFiles(files, tempRoot);
      expect(cacheMap.size).toBe(files.length);

      const mainAbs = path.join(tempRoot, 'src/main.c');
      const cachedSummaryBefore = cacheMap.get(mainAbs)?.summary;
      expect(cachedSummaryBefore).toBeDefined();

      // Second run with OFF reuses exact cached summary object
      const scanner = new FileScanner();
      const second = scanner.scanFile(mainAbs);
      expect(second).toBe(cachedSummaryBefore);
    });

    it('V-06-2: ON non-duplicate files bypass cache without polluting pre-existing entries and promote NEWLY_GENERATED_IN_RUN', async () => {
      const files = createCppFixture(tempRoot);
      const p2tuDir1 = path.join(tempRoot, 'p2tu_v06_2_run1');
      const p2tuDir2 = path.join(tempRoot, 'p2tu_v06_2_run2');

      const cacheMap: Map<string, { summary: CodeSummary; mtime: number }> = (FileScanner as any).cache;
      const sentinelSummary: CodeSummary = { classes: ['SENTINEL'], functions: [], references: [] };
      const sentinelKey = path.join(tempRoot, 'external_sentinel.c');
      cacheMap.set(sentinelKey, { summary: sentinelSummary, mtime: 123456 });

      process.env.SYNAPSE_SCANNER_BYPASS_CACHE = '1';
      process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';

      for (const p2tuDir of [p2tuDir1, p2tuDir2]) {
        process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;
        initWorkspaceContext(tempRoot, 'v06-on-clean');
        await new DataPipeline().processFiles(files, tempRoot);

        // Pre-existing cache untouched, zero new entries added
        expect(cacheMap.size).toBe(1);
        expect(cacheMap.get(sentinelKey)?.summary).toBe(sentinelSummary);

        const rows = fs
          .readFileSync(path.join(p2tuDir, 'VALID_REFS_LEDGER.ndjson'), 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l));
        const cppRows = rows.filter((r) => r.isCppSource);
        expect(cppRows.length).toBeGreaterThan(0);
        for (const r of cppRows) {
          expect(r.deliveryKind).toBe('NEWLY_GENERATED_IN_RUN');
          expect(typeof r.originRefId).toBe('string');
        }
      }
    });

    it('V-06-3: ON duplicates (lexical+realpath, symlink realpath, lexical-only) demote BOTH first and subsequent occurrences while keeping scanFile decoupled', async () => {
      createCppFixture(tempRoot);
      const srcDir = path.join(tempRoot, 'src');
      const symlinkPath = path.join(srcDir, 'main_link.c');
      fs.symlinkSync(path.join(srcDir, 'main.c'), symlinkPath);

      const cases: Array<{
        name: string;
        inputFiles: string[];
        failRealpathFor?: string;
      }> = [
        {
          name: 'LEXICAL_AND_REALPATH_DUPLICATE',
          inputFiles: ['src/helper.h', 'src/main.c', 'src/main.c']
        },
        {
          name: 'SYMLINK_REALPATH_DUPLICATE',
          inputFiles: ['src/helper.h', 'src/main.c', 'src/main_link.c']
        },
        {
          name: 'LEXICAL_PATH_DUPLICATE',
          inputFiles: ['src/helper.h', 'src/main.c', 'src/main.c'],
          failRealpathFor: path.join(srcDir, 'main.c')
        }
      ];

      process.env.SYNAPSE_SCANNER_BYPASS_CACHE = '1';
      process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';

      for (const tc of cases) {
        const p2tuDir = path.join(tempRoot, `p2tu_v06_3_${tc.name}`);
        process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;
        getFsGuard().setRealpathErrorMatcher(
          tc.failRealpathFor
            ? (absPath) => (absPath === tc.failRealpathFor ? new Error('EACCES_SIMULATED') : null)
            : null
        );
        initWorkspaceContext(tempRoot, `v06-3-${tc.name}`);

        const scanSpy = jest.spyOn(FileScanner.prototype, 'scanFile');
        let capturedSummaries: Array<{ filePath: string; summary: CodeSummary }> = [];
        const origFilter = GhostPolicy.filter;
        const filterSpy = jest.spyOn(GhostPolicy, 'filter').mockImplementation((summaries: any) => {
          capturedSummaries = summaries.map((s: any) => ({
            filePath: s.filePath,
            summary: {
              ...s.summary,
              references: Array.isArray(s.summary?.references)
                ? s.summary.references.map((r: any) => ({ ...r }))
                : []
            }
          }));
          return origFilter.call(GhostPolicy, summaries);
        });

        await new DataPipeline().processFiles(tc.inputFiles, tempRoot);
        filterSpy.mockRestore();

        // scanFile ran for every entry (decoupled from provenance promotion)
        expect(scanSpy).toHaveBeenCalledTimes(tc.inputFiles.length);
        scanSpy.mockRestore();

        // Both occurrence index 1 (first) and index 2 (second) demoted to CACHE_OR_REPLAY_REDELIVERED
        const dupEntries = capturedSummaries.slice(1);
        expect(dupEntries.length).toBe(2);
        let checkedDupRefs = 0;
        for (const entry of dupEntries) {
          for (const ref of entry.summary.references as any[]) {
            checkedDupRefs++;
            expect(ref._deliveryKind).toBe('CACHE_OR_REPLAY_REDELIVERED');
          }
        }
        expect(checkedDupRefs).toBeGreaterThanOrEqual(2);
        getFsGuard().setRealpathErrorMatcher(null);
      }
    });

    it('V-06-4: ON REALPATH_UNAVAILABLE_LEXICAL_ONLY blocks fresh promotion via positive whitelist while scanning continues', async () => {
      const files = createCppFixture(tempRoot);
      const mainAbs = path.join(tempRoot, 'src/main.c');
      const p2tuDir = path.join(tempRoot, 'p2tu_v06_4');

      process.env.SYNAPSE_SCANNER_BYPASS_CACHE = '1';
      process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';
      process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;

      getFsGuard().setRealpathErrorMatcher((absPath) =>
        absPath === mainAbs ? new Error('ENOENT_SIMULATED_REALPATH') : null
      );
      initWorkspaceContext(tempRoot, 'v06-4');

      const scanSpy = jest.spyOn(FileScanner.prototype, 'scanFile');
      await new DataPipeline().processFiles(files, tempRoot);
      expect(scanSpy).toHaveBeenCalledTimes(files.length);
      scanSpy.mockRestore();

      const rows = fs
        .readFileSync(path.join(p2tuDir, 'VALID_REFS_LEDGER.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      const mainRows = rows.filter((r) => r.from === 'src/main.c');
      expect(mainRows.length).toBeGreaterThan(0);
      for (const r of mainRows) {
        expect(r.deliveryKind).toBe('CACHE_OR_REPLAY_REDELIVERED');
        expect(r.originRefId).toBeNull();
      }
    });

    it('V-06-5a: Deterministic RunContext overlap on [a.c, b.c, a.c] verifies T0..T4 lifecycle and intermediate CACHE_OR_REPLAY_REDELIVERED -> final CONCURRENT_RUN_OVERLAP', async () => {
      const srcDir = path.join(tempRoot, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.writeFileSync(
        path.join(srcDir, 'a.c'),
        'int b_fn(void);\nint a_fn(void) { return b_fn(); }\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(srcDir, 'b.c'),
        'int a_fn(void);\nint b_fn(void) { return a_fn(); }\n',
        'utf8'
      );

      const p2tuDir = path.join(tempRoot, 'p2tu_v06_5a');
      process.env.SYNAPSE_SCANNER_BYPASS_CACHE = '1';
      process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';
      process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;
      process.env.SYNAPSE_REPORT_PROJECTION = '1';
      initWorkspaceContext(tempRoot, 'v06-5a');

      expect(CppScanner.getActiveRunContextCount()).toBe(0); // T0

      const origBegin = CppScanner.beginRunContext.bind(CppScanner);
      const origEnd = CppScanner.endRunContext.bind(CppScanner);
      let pipelineCtx: RunContextLike | null = null;
      const lifecycleEvents: string[] = [];

      jest.spyOn(CppScanner, 'beginRunContext').mockImplementation((ctx) => {
        origBegin(ctx);
        if (!pipelineCtx && ctx) {
          pipelineCtx = ctx;
          lifecycleEvents.push(`T1:begin:${ctx.runId}:count=${CppScanner.getActiveRunContextCount()}`);
        }
      });
      jest.spyOn(CppScanner, 'endRunContext').mockImplementation((ctx) => {
        origEnd(ctx);
        if (ctx) {
          lifecycleEvents.push(`end:${ctx.runId}:count=${CppScanner.getActiveRunContextCount()}`);
        }
      });

      const overlapCtx: RunContextLike = {
        runId: 'SYNTHETIC_OVERLAP_CTX_5A',
        currentCanonicalFileId: null,
        nextScanRefSeq: 0,
        concurrentOverlapDetected: false
      };

      const origScanFile = FileScanner.prototype.scanFile;
      let scanCallIdx = 0;
      let firstSummaryRef: CodeSummary | null = null;
      let intermediateFirstDeliveryKinds: string[] = [];
      let overlapEndedBeforeReturn = false;

      jest.spyOn(FileScanner.prototype, 'scanFile').mockImplementation(function (
        this: FileScanner,
        filePath: string,
        options?: any
      ) {
        const myIdx = scanCallIdx++;
        if (myIdx === 1) {
          // Read-only intermediate snapshot of i=0 (a.c) BEFORE injecting overlap
          expect(firstSummaryRef).not.toBeNull();
          intermediateFirstDeliveryKinds = (firstSummaryRef!.references as any[]).map(
            (r) => r._deliveryKind
          );
          expect(pipelineCtx).not.toBeNull();
          expect(pipelineCtx).not.toBe(overlapCtx);
          expect(pipelineCtx!.concurrentOverlapDetected).toBe(false);
          expect(CppScanner.getActiveRunContextCount()).toBe(1);

          // T2: Deterministic synchronous overlap injection (zero timers)
          CppScanner.beginRunContext(overlapCtx);
          expect(CppScanner.getActiveRunContextCount()).toBe(2);
          expect(pipelineCtx!.concurrentOverlapDetected).toBe(true);
          expect(overlapCtx.concurrentOverlapDetected).toBe(true);
          expect(CppScanner.getSafeActiveRunContext()).toBeNull();

          // T3: End ONLY overlapCtx; pipelineCtx MUST remain active with overlap=true
          CppScanner.endRunContext(overlapCtx);
          overlapEndedBeforeReturn = true;
          expect(CppScanner.getActiveRunContextCount()).toBe(1);
          expect(pipelineCtx!.concurrentOverlapDetected).toBe(true);
          expect(CppScanner.getSafeActiveRunContext()).toBeNull();
        }
        const out = origScanFile.call(this, filePath, options);
        if (myIdx === 0) {
          firstSummaryRef = out;
        }
        return out;
      });

      let postSweepSummaries: Array<{ filePath: string; deliveryKinds: string[] }> = [];
      const origFilter5a = GhostPolicy.filter;
      const filterSpy5a = jest.spyOn(GhostPolicy, 'filter').mockImplementation((summaries: any) => {
        postSweepSummaries = summaries.map((s: any) => ({
          filePath: s.filePath,
          deliveryKinds: Array.isArray(s.summary?.references)
            ? s.summary.references.map((r: any) => r._deliveryKind)
            : []
        }));
        return origFilter5a.call(GhostPolicy, summaries);
      });

      try {
        await new DataPipeline().processFiles(['src/a.c', 'src/b.c', 'src/a.c'], tempRoot);
      } finally {
        filterSpy5a.mockRestore();
        if (!overlapEndedBeforeReturn) {
          CppScanner.endRunContext(overlapCtx);
        }
      }

      // T4: Pipeline context cleaned up
      expect(CppScanner.getActiveRunContextCount()).toBe(0);
      expect(lifecycleEvents.some((e) => e.startsWith('T1:begin:'))).toBe(true);

      // Intermediate state of leading duplicate a.c BEFORE overlap was CACHE_OR_REPLAY_REDELIVERED
      expect(intermediateFirstDeliveryKinds.length).toBeGreaterThan(0);
      for (const dk of intermediateFirstDeliveryKinds) {
        expect(dk).toBe('CACHE_OR_REPLAY_REDELIVERED');
      }

      // Boundary A (Retroactive sweep at GhostPolicy.filter input): ALL summaries including i=0 became CONCURRENT_RUN_OVERLAP
      expect(postSweepSummaries.length).toBe(3);
      expect(postSweepSummaries[0].deliveryKinds.length).toBeGreaterThan(0);
      let checkedSweepRefs5a = 0;
      for (const entry of postSweepSummaries) {
        for (const dk of entry.deliveryKinds) {
          checkedSweepRefs5a++;
          expect(dk).toBe('CONCURRENT_RUN_OVERLAP');
        }
      }
      expect(checkedSweepRefs5a).toBeGreaterThanOrEqual(3);

      // Boundary B (Ledger Fail-Closed on effectiveOverlap === true per DataPipeline.ts:1543-1546)
      const ledgerRows = fs
        .readFileSync(path.join(p2tuDir, 'VALID_REFS_LEDGER.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      expect(ledgerRows.length).toBeGreaterThan(0);
      for (const row of ledgerRows) {
        expect(row.weakMapBound).toBe(false);
        expect(row.deliveryKind).toBe('ORIGIN_REF_ID_ABSENT');
        expect(row.originRefId).toBeNull();
      }

      const summary = JSON.parse(
        fs.readFileSync(path.join(p2tuDir, 'P2TU_REJOIN_AND_LEDGER_SUMMARY.json'), 'utf8')
      );
      expect(summary.concurrentOverlapDetected).toBe(true);

      expect(ReportProjectionSessionStore.get(tempRoot)).toBeNull();
      expect(ReportProjectionSessionStore.getLastFailure(tempRoot)?.reasonCode).toBe(
        'CONCURRENT_OVERLAP'
      );
    });

    it('V-06-5b: Deterministic RunContext overlap on [b.c, a.c, a.c] verifies intermediate NEWLY_GENERATED_IN_RUN -> final CONCURRENT_RUN_OVERLAP', async () => {
      const srcDir = path.join(tempRoot, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.writeFileSync(
        path.join(srcDir, 'a.c'),
        'int b_fn(void);\nint a_fn(void) { return b_fn(); }\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(srcDir, 'b.c'),
        'int a_fn(void);\nint b_fn(void) { return a_fn(); }\n',
        'utf8'
      );

      const p2tuDir = path.join(tempRoot, 'p2tu_v06_5b');
      process.env.SYNAPSE_SCANNER_BYPASS_CACHE = '1';
      process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';
      process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;
      process.env.SYNAPSE_REPORT_PROJECTION = '1';
      initWorkspaceContext(tempRoot, 'v06-5b');

      const overlapCtx: RunContextLike = {
        runId: 'SYNTHETIC_OVERLAP_CTX_5B',
        currentCanonicalFileId: null,
        nextScanRefSeq: 0,
        concurrentOverlapDetected: false
      };

      const origScanFile = FileScanner.prototype.scanFile;
      let scanCallIdx = 0;
      let firstSummaryRef: CodeSummary | null = null;
      let intermediateFirstDeliveryKinds: string[] = [];

      jest.spyOn(FileScanner.prototype, 'scanFile').mockImplementation(function (
        this: FileScanner,
        filePath: string,
        options?: any
      ) {
        const myIdx = scanCallIdx++;
        if (myIdx === 1) {
          // Read-only intermediate snapshot of leading non-duplicate b.c BEFORE overlap
          intermediateFirstDeliveryKinds = (firstSummaryRef!.references as any[]).map(
            (r) => r._deliveryKind
          );
          CppScanner.beginRunContext(overlapCtx);
          CppScanner.endRunContext(overlapCtx);
        }
        const out = origScanFile.call(this, filePath, options);
        if (myIdx === 0) {
          firstSummaryRef = out;
        }
        return out;
      });

      let postSweepSummaries5b: Array<{ filePath: string; deliveryKinds: string[] }> = [];
      const origFilter5b = GhostPolicy.filter;
      const filterSpy5b = jest.spyOn(GhostPolicy, 'filter').mockImplementation((summaries: any) => {
        postSweepSummaries5b = summaries.map((s: any) => ({
          filePath: s.filePath,
          deliveryKinds: Array.isArray(s.summary?.references)
            ? s.summary.references.map((r: any) => r._deliveryKind)
            : []
        }));
        return origFilter5b.call(GhostPolicy, summaries);
      });

      try {
        await new DataPipeline().processFiles(['src/b.c', 'src/a.c', 'src/a.c'], tempRoot);
      } finally {
        filterSpy5b.mockRestore();
      }

      expect(CppScanner.getActiveRunContextCount()).toBe(0);
      expect(intermediateFirstDeliveryKinds.length).toBeGreaterThan(0);
      for (const dk of intermediateFirstDeliveryKinds) {
        expect(dk).toBe('NEWLY_GENERATED_IN_RUN');
      }

      // Boundary A (Retroactive sweep at GhostPolicy.filter input): ALL summaries including i=0 became CONCURRENT_RUN_OVERLAP
      expect(postSweepSummaries5b.length).toBe(3);
      expect(postSweepSummaries5b[0].deliveryKinds.length).toBeGreaterThan(0);
      let checkedSweepRefs5b = 0;
      for (const entry of postSweepSummaries5b) {
        for (const dk of entry.deliveryKinds) {
          checkedSweepRefs5b++;
          expect(dk).toBe('CONCURRENT_RUN_OVERLAP');
        }
      }
      expect(checkedSweepRefs5b).toBeGreaterThanOrEqual(3);

      // Boundary B (Ledger Fail-Closed on effectiveOverlap === true per DataPipeline.ts:1543-1546)
      const ledgerRows = fs
        .readFileSync(path.join(p2tuDir, 'VALID_REFS_LEDGER.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      expect(ledgerRows.length).toBeGreaterThan(0);
      for (const row of ledgerRows) {
        expect(row.weakMapBound).toBe(false);
        expect(row.deliveryKind).toBe('ORIGIN_REF_ID_ABSENT');
        expect(row.originRefId).toBeNull();
      }
      const summary5b = JSON.parse(
        fs.readFileSync(path.join(p2tuDir, 'P2TU_REJOIN_AND_LEDGER_SUMMARY.json'), 'utf8')
      );
      expect(summary5b.concurrentOverlapDetected).toBe(true);
      expect(ReportProjectionSessionStore.get(tempRoot)).toBeNull();
      expect(ReportProjectionSessionStore.getLastFailure(tempRoot)?.reasonCode).toBe(
        'CONCURRENT_OVERLAP'
      );
    });

    it('V-06-5c: Exception during injected overlap cleans up BOTH overlapCtx and pipelineCtx with zero context leak', async () => {
      const files = createCppFixture(tempRoot);
      process.env.SYNAPSE_SCANNER_BYPASS_CACHE = '1';
      process.env.SYNAPSE_REPORT_PROJECTION = '1';
      initWorkspaceContext(tempRoot, 'v06-5c');

      const overlapCtx: RunContextLike = {
        runId: 'SYNTHETIC_OVERLAP_CTX_5C',
        currentCanonicalFileId: null,
        nextScanRefSeq: 0,
        concurrentOverlapDetected: false
      };

      const origScanFile = FileScanner.prototype.scanFile;
      let scanCallIdx = 0;

      jest.spyOn(FileScanner.prototype, 'scanFile').mockImplementation(function (
        this: FileScanner,
        filePath: string,
        options?: any
      ) {
        const myIdx = scanCallIdx++;
        if (myIdx === 1) {
          CppScanner.beginRunContext(overlapCtx);
          try {
            throw new Error('INJECTED_SCAN_FAILURE_DURING_OVERLAP');
          } finally {
            CppScanner.endRunContext(overlapCtx);
          }
        }
        return origScanFile.call(this, filePath, options);
      });

      await expect(new DataPipeline().processFiles(files, tempRoot)).rejects.toThrow(
        'INJECTED_SCAN_FAILURE_DURING_OVERLAP'
      );

      expect(CppScanner.getActiveRunContextCount()).toBe(0);
      expect(ReportProjectionSessionStore.get(tempRoot)).toBeNull();
    });
  });
});
