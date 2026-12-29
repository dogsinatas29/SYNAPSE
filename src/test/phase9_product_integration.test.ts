/**
 * Phase 9 Rev.3 — Product Integration & Functional Regression Suite (v0.3.34.78)
 *
 * Strict scope & boundaries:
 * - Zero access to /tmp/synapse_report (Fail-Closed BLOCK_ALL fs guard + FD tracking).
 * - P9-I01-1..4: Phase 8-A I-01 OPT-3 (default OFF, directory priority, sequential per-run runId
 *   temp isolation, PASS 1/PASS 2 stream error Fail-Clean & sentinel byte preservation).
 *   * Same-process concurrent Promise.all([processFiles(), processFiles()]) is UNVERIFIED / NOT SUPPORTED
 *     by singleton phaseManager/SymbolIndex. Final 05_RESOLVER_TRACE.ndjson multi-process last-writer-wins
 *     is an Option B operational limitation (UNVERIFIED here).
 * - P9-I03-1..4: Phase 8-B I-03 M2A-2 (normal 5-callsite contract + P2TU override, Fail-Closed
 *   EDGE_BUILDER_MAP_EDGE_TYPE_UNAVAILABLE / INVALID_RETURN with Contract 2-A vs 2-B causal separation,
 *   PhaseManager lock, CppScanner RunContext release, and Hunk 6 fd finally cleanup).
 * - P9-I02-1: Phase 8-C I-02 Option 1 reachable parity (Set OFF vs Bitset ON under identical conditions;
 *   5 defensive branches and [0,2,0] remain UNVERIFIED / STRUCTURALLY UNREACHED).
 * - P9-I06-1: I-06 DEFER default-OFF cache & zero-realpathSync preservation.
 */

interface P9FsGuardStats {
  rawActualFsProtectedPathCalls: number;
  blockedProtectedAttempts: Array<{ op: string; path: string }>;
  createWriteStreamPaths: string[];
  openSyncPaths: string[];
  closeSyncCount: number;
  realpathSyncCalls: string[];
  verifiedOpenFdCount: number;
}

interface P9FsGuardController {
  setCreateWriteStreamErrorHook(hook: ((resolvedPath: string) => Error | null) | null): void;
  reset(): void;
  getStats(): P9FsGuardStats;
}

const P9_FS_GUARD_SYMBOL = Symbol.for('synapse.phase9.fsGuardController');

jest.mock('fs', () => {
  const actualFs = jest.requireActual('fs') as typeof import('fs');
  const actualFsPromises = actualFs.promises;
  const pathMod = jest.requireActual('path') as typeof import('path');
  const urlMod = jest.requireActual('url') as typeof import('url');
  const controllerSymbol = Symbol.for('synapse.phase9.fsGuardController');

  const PROTECTED_ROOT = '/tmp/synapse_report';
  let rawActualFsProtectedPathCalls = 0;
  let blockedProtectedAttempts: Array<{ op: string; path: string }> = [];
  let createWriteStreamPaths: string[] = [];
  let openSyncPaths: string[] = [];
  let closeSyncCount = 0;
  let realpathSyncCalls: string[] = [];
  let createWriteStreamErrorHook: ((resolvedPath: string) => Error | null) | null = null;
  const verifiedOpenFds = new Set<number>();

  const isProtectedPath = (absPath: string): boolean =>
    absPath === PROTECTED_ROOT || absPath.startsWith(PROTECTED_ROOT + '/');

  const normalizeFsPathArg = (raw: unknown): string => {
    if (typeof raw === 'string') return pathMod.resolve(raw);
    if (Buffer.isBuffer(raw)) return pathMod.resolve(raw.toString('utf8'));
    if (raw instanceof URL) {
      if (raw.protocol !== 'file:') {
        throw new Error(`UNSUPPORTED_URL_PROTOCOL_IN_P9_GUARD:${raw.protocol}`);
      }
      return pathMod.resolve(urlMod.fileURLToPath(raw));
    }
    throw new Error(`UNSUPPORTED_PATHLIKE_IN_P9_GUARD:${typeof raw}`);
  };

  const guardPath = (op: string, rawPath: unknown): string => {
    const abs = normalizeFsPathArg(rawPath);
    if (isProtectedPath(abs)) {
      blockedProtectedAttempts.push({ op, path: abs });
      rawActualFsProtectedPathCalls++;
      throw new Error(`FORBIDDEN_SYNAPSE_REPORT_ACCESS:${op}:${abs}`);
    }
    return abs;
  };

  const wrapSingle = (apiName: string, fn: (...args: any[]) => any) => {
    return (p: unknown, ...rest: any[]) => {
      const resolved = guardPath(apiName, p);
      return fn(resolved, ...rest);
    };
  };

  const wrapDual = (apiName: string, fn: (...args: any[]) => any) => {
    return (p1: unknown, p2: unknown, ...rest: any[]) => {
      const r1 = guardPath(`${apiName}:src`, p1);
      const r2 = guardPath(`${apiName}:dst`, p2);
      return fn(r1, r2, ...rest);
    };
  };

  const promisesTarget: Record<string | symbol, any> = {
    readFile: (p: unknown, ...rest: any[]) => actualFsPromises.readFile(guardPath('promises.readFile', p), ...(rest as [any])),
    writeFile: (p: unknown, ...rest: any[]) => actualFsPromises.writeFile(guardPath('promises.writeFile', p), ...(rest as [any])),
    stat: (p: unknown, ...rest: any[]) => actualFsPromises.stat(guardPath('promises.stat', p), ...(rest as [any])),
    lstat: (p: unknown, ...rest: any[]) => actualFsPromises.lstat(guardPath('promises.lstat', p), ...(rest as [any])),
    mkdir: (p: unknown, ...rest: any[]) => actualFsPromises.mkdir(guardPath('promises.mkdir', p), ...(rest as [any])),
    readdir: (p: unknown, ...rest: any[]) => actualFsPromises.readdir(guardPath('promises.readdir', p), ...(rest as [any])),
    unlink: (p: unknown) => actualFsPromises.unlink(guardPath('promises.unlink', p)),
    rename: (p1: unknown, p2: unknown) => actualFsPromises.rename(guardPath('promises.rename:src', p1), guardPath('promises.rename:dst', p2)),
    rm: (p: unknown, ...rest: any[]) => actualFsPromises.rm(guardPath('promises.rm', p), ...(rest as [any])),
    realpath: (p: unknown, ...rest: any[]) => actualFsPromises.realpath(guardPath('promises.realpath', p), ...(rest as [any]))
  };

  const guardedPromises = new Proxy(promisesTarget, {
    get(target, prop, receiver) {
      if (prop === 'then' || typeof prop === 'symbol') return Reflect.get(target, prop, receiver);
      if (Object.prototype.hasOwnProperty.call(target, prop)) return target[prop];
      return () => {
        throw new Error(`UNAUDITED_FS_API_ACCESSED:promises.${String(prop)}`);
      };
    }
  });

  const controller: P9FsGuardController = {
    setCreateWriteStreamErrorHook(hook) {
      createWriteStreamErrorHook = hook;
    },
    reset() {
      rawActualFsProtectedPathCalls = 0;
      blockedProtectedAttempts = [];
      createWriteStreamPaths = [];
      openSyncPaths = [];
      closeSyncCount = 0;
      realpathSyncCalls = [];
      createWriteStreamErrorHook = null;
      verifiedOpenFds.clear();
    },
    getStats() {
      return {
        rawActualFsProtectedPathCalls,
        blockedProtectedAttempts: blockedProtectedAttempts.slice(),
        createWriteStreamPaths: createWriteStreamPaths.slice(),
        openSyncPaths: openSyncPaths.slice(),
        closeSyncCount,
        realpathSyncCalls: realpathSyncCalls.slice(),
        verifiedOpenFdCount: verifiedOpenFds.size
      };
    }
  };

  const fsTarget: Record<string | symbol, any> = {
    __esModule: true,
    constants: actualFs.constants,
    ReadStream: actualFs.ReadStream,
    WriteStream: actualFs.WriteStream,
    Stats: actualFs.Stats,
    Dirent: actualFs.Dirent,
    promises: guardedPromises,
    createReadStream: wrapSingle('createReadStream', actualFs.createReadStream),
    createWriteStream: (p: unknown, ...rest: any[]) => {
      const resolved = guardPath('createWriteStream', p);
      createWriteStreamPaths.push(resolved);
      const ws = actualFs.createWriteStream(resolved, ...(rest as [any]));
      if (createWriteStreamErrorHook) {
        const injectedErr = createWriteStreamErrorHook(resolved);
        if (injectedErr) {
          (ws as any).end = () => {
            ws.destroy(injectedErr);
            return ws;
          };
        }
      }
      return ws;
    },
    existsSync: wrapSingle('existsSync', actualFs.existsSync),
    mkdirSync: wrapSingle('mkdirSync', actualFs.mkdirSync),
    openSync: (p: unknown, ...rest: any[]) => {
      const resolved = guardPath('openSync', p);
      openSyncPaths.push(resolved);
      const fd = actualFs.openSync(resolved, ...(rest as [any, any]));
      if (typeof fd === 'number' && Number.isInteger(fd)) {
        verifiedOpenFds.add(fd);
      }
      return fd;
    },
    readdirSync: wrapSingle('readdirSync', actualFs.readdirSync),
    readFileSync: wrapSingle('readFileSync', actualFs.readFileSync),
    realpathSync: (p: unknown, ...rest: any[]) => {
      const resolved = guardPath('realpathSync', p);
      realpathSyncCalls.push(resolved);
      return actualFs.realpathSync(resolved, ...(rest as [any]));
    },
    renameSync: wrapDual('renameSync', actualFs.renameSync),
    statSync: wrapSingle('statSync', actualFs.statSync),
    lstatSync: wrapSingle('lstatSync', actualFs.lstatSync),
    unlinkSync: wrapSingle('unlinkSync', actualFs.unlinkSync),
    writeFileSync: wrapSingle('writeFileSync', actualFs.writeFileSync),
    mkdtempSync: (prefix: unknown, ...rest: any[]) => {
      const resolved = guardPath('mkdtempSync', prefix);
      const rawPrefix = typeof prefix === 'string' ? prefix : resolved;
      return actualFs.mkdtempSync(rawPrefix, ...(rest as [any]));
    },
    rmSync: wrapSingle('rmSync', actualFs.rmSync),
    rmdirSync: wrapSingle('rmdirSync', actualFs.rmdirSync),
    readlinkSync: wrapSingle('readlinkSync', actualFs.readlinkSync),
    accessSync: wrapSingle('accessSync', actualFs.accessSync),
    appendFileSync: wrapSingle('appendFileSync', actualFs.appendFileSync),
    copyFileSync: wrapDual('copyFileSync', actualFs.copyFileSync),
    symlinkSync: wrapDual('symlinkSync', actualFs.symlinkSync),
    readSync: (fd: unknown, ...rest: any[]) => {
      if (typeof fd !== 'number' || !verifiedOpenFds.has(fd)) {
        throw new Error(`UNVERIFIED_FD_IN_P9_GUARD:readSync:${String(fd)}`);
      }
      return (actualFs.readSync as any)(fd, ...rest);
    },
    writeSync: (fd: unknown, ...rest: any[]) => {
      if (typeof fd !== 'number' || !verifiedOpenFds.has(fd)) {
        throw new Error(`UNVERIFIED_FD_IN_P9_GUARD:writeSync:${String(fd)}`);
      }
      return (actualFs.writeSync as any)(fd, ...rest);
    },
    fsyncSync: (fd: unknown) => {
      if (typeof fd !== 'number' || !verifiedOpenFds.has(fd)) {
        throw new Error(`UNVERIFIED_FD_IN_P9_GUARD:fsyncSync:${String(fd)}`);
      }
      return actualFs.fsyncSync(fd);
    },
    closeSync: (fd: unknown) => {
      if (typeof fd !== 'number' || !verifiedOpenFds.has(fd)) {
        throw new Error(`UNVERIFIED_FD_IN_P9_GUARD:closeSync:${String(fd)}`);
      }
      actualFs.closeSync(fd);
      verifiedOpenFds.delete(fd);
      closeSyncCount++;
    },
    [controllerSymbol]: controller
  };

  return new Proxy(fsTarget, {
    get(target, prop, receiver) {
      if (prop === 'default') return receiver;
      if (prop === 'then' || prop === controllerSymbol || typeof prop === 'symbol') {
        return Reflect.get(target, prop, receiver);
      }
      if (Object.prototype.hasOwnProperty.call(target, prop)) {
        return target[prop];
      }
      return () => {
        throw new Error(`UNAUDITED_FS_API_ACCESSED:${String(prop)}`);
      };
    }
  });
});

interface P9OsGuardController {
  setTmpdirOverride(dir: string | null): void;
}

const P9_OS_GUARD_SYMBOL = Symbol.for('synapse.phase9.osGuardController');

jest.mock('os', () => {
  const actualOs = jest.requireActual('os') as typeof import('os');
  const controllerSymbol = Symbol.for('synapse.phase9.osGuardController');
  let tmpdirOverride: string | null = null;
  const controller: P9OsGuardController = {
    setTmpdirOverride(dir: string | null) {
      tmpdirOverride = dir;
    }
  };
  return {
    __esModule: true,
    ...actualOs,
    tmpdir: () => (tmpdirOverride !== null ? tmpdirOverride : actualOs.tmpdir()),
    [controllerSymbol]: controller
  };
});

jest.mock('fs/promises', () => (jest.requireMock('fs') as { promises: unknown }).promises);

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { DataPipeline, PipelineResult } from '../core/DataPipeline';
import { EdgeBuilder } from '../core/EdgeBuilder';
import { FileScanner } from '../core/FileScanner';
import { CppScanner } from '../core/CppScanner';
import { phaseManager } from '../core/PhaseManager';
import { ProjectMetadata } from '../core/ProjectMetadata';
import { SymbolIndex } from '../core/SymbolIndex';
import {
  ReportProjectionIndex,
  ReportProjectionSessionStore
} from '../core/reporting/ReportProjection';

function getP9FsGuard(): P9FsGuardController {
  const ctrl = (fs as unknown as Record<symbol, P9FsGuardController | undefined>)[
    P9_FS_GUARD_SYMBOL
  ];
  if (!ctrl) {
    throw new Error('P9_FS_GUARD_CONTROLLER_MISSING');
  }
  return ctrl;
}

function getP9OsGuard(): P9OsGuardController {
  const ctrl = (os as unknown as Record<symbol, P9OsGuardController | undefined>)[
    P9_OS_GUARD_SYMBOL
  ];
  if (!ctrl) {
    throw new Error('P9_OS_GUARD_CONTROLLER_MISSING');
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

function snapshotEnv(): Record<string, string | undefined> {
  const snap: Record<string, string | undefined> = {};
  for (const k of MANAGED_ENV_KEYS) snap[k] = process.env[k];
  return snap;
}

function clearEnv(): void {
  for (const k of MANAGED_ENV_KEYS) delete process.env[k];
}

function restoreEnv(snap: Record<string, string | undefined>): void {
  for (const k of MANAGED_ENV_KEYS) {
    if (snap[k] === undefined) delete process.env[k];
    else process.env[k] = snap[k];
  }
}

function initWorkspace(tempRoot: string, projectName: string): void {
  (vscode.workspace as any).workspaceFolders = [
    { uri: { fsPath: tempRoot }, name: projectName, index: 0 }
  ];
  phaseManager.reset();
  const meta = ProjectMetadata.getInstance();
  meta.initialize(tempRoot, projectName);
  meta.loadSync();
  SymbolIndex.getInstance().initialize(projectName, tempRoot);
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

function normalizeGraphForComparison(res: PipelineResult) {
  return {
    nodeCount: res.nodes.length,
    nodeIds: res.nodes.map((n) => n.id).slice().sort(),
    edgeCount: res.edges.length,
    edgeMultiset: res.edges
      .map((e) => `${e.from}\0${e.to}\0${e.type}\0${e.provenance ?? ''}`)
      .sort(),
    edgeStats: res.edgeStats ?? null,
    resolutionStats: res.resolutionStats ?? null
  };
}

function normalizeProjectionForComparison(idx: ReportProjectionIndex) {
  return {
    policyId: idx.policyId,
    preserveAllInclude: idx.preserveAllInclude,
    validCallEdgeKeys: Array.from(idx.validCallEdgeKeys).sort(),
    nonCppPassThroughKeys: Array.from(idx.nonCppPassThroughKeys).sort(),
    mappingErrorEdgeKeys: Array.from(idx.mappingErrorEdgeKeys).sort(),
    callEdgeVerdictByKey: Array.from(idx.callEdgeVerdictByKey.entries()).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
    ),
    preFilterAudit: { ...idx.preFilterAudit }
  };
}

const TRACE_TEMP_CAPTURE_RE = /05_RESOLVER_TRACE_TEMP\.([A-Za-z0-9_-]+)\.ndjson$/;
const TRACE_FINAL_TMP_CAPTURE_RE = /05_RESOLVER_TRACE\.ndjson\.([A-Za-z0-9_-]+)\.tmp$/;

describe('Phase 9 Rev.3 — Product Integration & Functional Regression Suite', () => {
  let savedEnv: Record<string, string | undefined>;
  let tempRoot: string;

  beforeEach(() => {
    savedEnv = snapshotEnv();
    clearEnv();
    getP9OsGuard().setTmpdirOverride(null);
    getP9FsGuard().reset();
    ReportProjectionSessionStore.clearAll();
    phaseManager.reset();
    ((FileScanner as any).cache as Map<string, any>).clear();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-phase9-'));
  });

  afterEach(() => {
    getP9OsGuard().setTmpdirOverride(null);
    jest.restoreAllMocks();
    const statsBeforeCleanup = getP9FsGuard().getStats();
    expect(statsBeforeCleanup.rawActualFsProtectedPathCalls).toBe(0);
    expect(statsBeforeCleanup.blockedProtectedAttempts.length).toBe(0);
    expect(statsBeforeCleanup.verifiedOpenFdCount).toBe(0);
    restoreEnv(savedEnv);
    getP9FsGuard().reset();
    ReportProjectionSessionStore.clearAll();
    phaseManager.reset();
    ((FileScanner as any).cache as Map<string, any>).clear();
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // I-01 OPT-3 Resolver Trace (Phase 8-A)
  // =========================================================================
  it('P9-I01-1: Default OFF (unset, "0", "true") creates zero files even when SYNAPSE_RESOLVER_TRACE_DIR is set', async () => {
    const files = createCppFixture(tempRoot);
    const traceDir = path.join(tempRoot, 'trace_should_not_exist');
    process.env.SYNAPSE_RESOLVER_TRACE_DIR = traceDir;

    for (const val of [undefined, '0', 'true']) {
      if (val === undefined) delete process.env.SYNAPSE_RESOLVER_TRACE_DUMP;
      else process.env.SYNAPSE_RESOLVER_TRACE_DUMP = val;

      getP9FsGuard().reset();
      initWorkspace(tempRoot, 'p9-i01-off');
      const res = await new DataPipeline().processFiles(files, tempRoot);
      expect(res.nodes.length).toBeGreaterThan(0);
      expect(fs.existsSync(traceDir)).toBe(false);
      expect(getP9FsGuard().getStats().createWriteStreamPaths.length).toBe(0);
    }
  });

  it('P9-I01-2: Trace directory priority (SYNAPSE_RESOLVER_TRACE_DIR > SYNAPSE_P2TU_SURGERY_DIR > os.tmpdir())', async () => {
    const files = createCppFixture(tempRoot);
    const dir1 = path.join(tempRoot, 'prio_trace_dir');
    const dir2 = path.join(tempRoot, 'prio_p2tu_dir');
    const isoOsTmp = path.join(tempRoot, 'prio_os_tmp');
    fs.mkdirSync(isoOsTmp, { recursive: true });

    // Priority 1: SYNAPSE_RESOLVER_TRACE_DIR beats SYNAPSE_P2TU_SURGERY_DIR
    process.env.SYNAPSE_RESOLVER_TRACE_DUMP = '1';
    process.env.SYNAPSE_RESOLVER_TRACE_DIR = dir1;
    process.env.SYNAPSE_P2TU_SURGERY_DIR = dir2;
    initWorkspace(tempRoot, 'p9-i01-prio1');
    await new DataPipeline().processFiles(files, tempRoot);
    expect(fs.existsSync(path.join(dir1, '05_RESOLVER_TRACE.ndjson'))).toBe(true);
    expect(fs.existsSync(dir2)).toBe(false);

    // Priority 2: SYNAPSE_P2TU_SURGERY_DIR when SYNAPSE_RESOLVER_TRACE_DIR is unset
    delete process.env.SYNAPSE_RESOLVER_TRACE_DIR;
    process.env.SYNAPSE_P2TU_SURGERY_DIR = dir2;
    initWorkspace(tempRoot, 'p9-i01-prio2');
    await new DataPipeline().processFiles(files, tempRoot);
    expect(fs.existsSync(path.join(dir2, '05_RESOLVER_TRACE.ndjson'))).toBe(true);

    // Priority 3: os.tmpdir()/synapse_report/surgery fallback (isolated via jest.mock('os'); zero /tmp/synapse_report access)
    delete process.env.SYNAPSE_P2TU_SURGERY_DIR;
    getP9OsGuard().setTmpdirOverride(isoOsTmp);
    try {
      expect(os.tmpdir()).toBe(isoOsTmp);
      initWorkspace(tempRoot, 'p9-i01-prio3');
      await new DataPipeline().processFiles(files, tempRoot);
    } finally {
      getP9OsGuard().setTmpdirOverride(null);
    }
    expect(fs.existsSync(path.join(isoOsTmp, 'synapse_report', 'surgery', '05_RESOLVER_TRACE.ndjson'))).toBe(true);
  });

  it('P9-I01-3: Sequential 2-run execution generates distinct per-run runId temp filenames with zero leftovers (concurrent same-process calls UNVERIFIED)', async () => {
    const files = createCppFixture(tempRoot);
    const traceDir = path.join(tempRoot, 'trace_seq_runids');
    process.env.SYNAPSE_RESOLVER_TRACE_DUMP = '1';
    process.env.SYNAPSE_RESOLVER_TRACE_DIR = traceDir;

    // Run 1
    getP9FsGuard().reset();
    initWorkspace(tempRoot, 'p9-i01-seq-1');
    await new DataPipeline().processFiles(files, tempRoot);
    const paths1 = getP9FsGuard().getStats().createWriteStreamPaths;
    const p1TempMatch = paths1.map((p) => p.match(TRACE_TEMP_CAPTURE_RE)).find(Boolean);
    const p1TmpMatch = paths1.map((p) => p.match(TRACE_FINAL_TMP_CAPTURE_RE)).find(Boolean);
    expect(p1TempMatch).toBeDefined();
    expect(p1TmpMatch).toBeDefined();
    const runId1 = p1TempMatch![1];
    expect(p1TmpMatch![1]).toBe(runId1);
    expect(fs.readdirSync(traceDir).sort()).toEqual(['05_RESOLVER_TRACE.ndjson']);

    // Run 2 (sequential after phaseManager.reset() via initWorkspace)
    getP9FsGuard().reset();
    initWorkspace(tempRoot, 'p9-i01-seq-2');
    await new DataPipeline().processFiles(files, tempRoot);
    const paths2 = getP9FsGuard().getStats().createWriteStreamPaths;
    const p2TempMatch = paths2.map((p) => p.match(TRACE_TEMP_CAPTURE_RE)).find(Boolean);
    const p2TmpMatch = paths2.map((p) => p.match(TRACE_FINAL_TMP_CAPTURE_RE)).find(Boolean);
    expect(p2TempMatch).toBeDefined();
    expect(p2TmpMatch).toBeDefined();
    const runId2 = p2TempMatch![1];
    expect(p2TmpMatch![1]).toBe(runId2);
    expect(runId2).not.toBe(runId1);
    expect(fs.readdirSync(traceDir).sort()).toEqual(['05_RESOLVER_TRACE.ndjson']);

    const lines = fs
      .readFileSync(path.join(traceDir, '05_RESOLVER_TRACE.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines.length).toBeGreaterThanOrEqual(1);
    expect(lines[lines.length - 1]._metadata).toBeDefined();
  });

  it('P9-I01-4: PASS 1 and PASS 2 createWriteStream error injection Fail-Clean, preserve sentinel bytes, and PASS 1 error blocks PASS 2 entry', async () => {
    const files = createCppFixture(tempRoot);
    const traceDir = path.join(tempRoot, 'trace_fail_clean');
    fs.mkdirSync(traceDir, { recursive: true });
    const sentinelPath = path.join(traceDir, '05_RESOLVER_TRACE.ndjson');
    const sentinelBuf = Buffer.from('{"_sentinel":"P9_KEEP_EXACT_BYTES"}\n', 'utf8');
    fs.writeFileSync(sentinelPath, sentinelBuf);

    process.env.SYNAPSE_RESOLVER_TRACE_DUMP = '1';
    process.env.SYNAPSE_RESOLVER_TRACE_DIR = traceDir;

    // Case A: PASS 1 stream error (ws.end -> ws.destroy(err)); PASS 1 catch absorbs error -> pipeline resolves, PASS 2 never entered
    getP9FsGuard().reset();
    getP9FsGuard().setCreateWriteStreamErrorHook((resolved) =>
      TRACE_TEMP_CAPTURE_RE.test(resolved) ? new Error('P9_INJECTED_PASS1_ERR') : null
    );
    initWorkspace(tempRoot, 'p9-i01-fail-p1');
    const resP1 = await new DataPipeline().processFiles(files, tempRoot);
    expect(resP1.nodes.length).toBeGreaterThan(0);
    const pass2AttemptsInCaseA = getP9FsGuard()
      .getStats()
      .createWriteStreamPaths.filter((p) => TRACE_FINAL_TMP_CAPTURE_RE.test(p));
    expect(pass2AttemptsInCaseA.length).toBe(0);
    expect(fs.readdirSync(traceDir).sort()).toEqual(['05_RESOLVER_TRACE.ndjson']);
    expect(Buffer.compare(fs.readFileSync(sentinelPath), sentinelBuf)).toBe(0);

    // Case B: PASS 2 stream error (ws.end -> ws.destroy(err)); PASS 2 catch absorbs error -> pipeline resolves, both temp files cleaned
    getP9FsGuard().reset();
    getP9FsGuard().setCreateWriteStreamErrorHook((resolved) =>
      TRACE_FINAL_TMP_CAPTURE_RE.test(resolved) ? new Error('P9_INJECTED_PASS2_ERR') : null
    );
    initWorkspace(tempRoot, 'p9-i01-fail-p2');
    const resP2 = await new DataPipeline().processFiles(files, tempRoot);
    expect(resP2.nodes.length).toBeGreaterThan(0);
    expect(fs.readdirSync(traceDir).sort()).toEqual(['05_RESOLVER_TRACE.ndjson']);
    expect(Buffer.compare(fs.readFileSync(sentinelPath), sentinelBuf)).toBe(0);
  });

  it('P9-I01-5: Async open errors (regular-file ENOTDIR and read-only dir EACCES) Fail-Clean without unhandled error or drain deadlock', async () => {
    const files = createCppFixture(tempRoot);
    process.env.SYNAPSE_RESOLVER_TRACE_DUMP = '1';

    // Case A: SYNAPSE_RESOLVER_TRACE_DIR points to an existing regular file (ENOTDIR)
    const collisionFile = path.join(tempRoot, 'trace_dir_is_regular_file');
    const sentinel = Buffer.from('DO_NOT_OVERWRITE_SENTINEL\n', 'utf8');
    fs.writeFileSync(collisionFile, sentinel);
    process.env.SYNAPSE_RESOLVER_TRACE_DIR = collisionFile;
    initWorkspace(tempRoot, 'p9-i01-5-enotdir');

    const resA = await new DataPipeline().processFiles(files, tempRoot);
    expect(resA.nodes.length).toBeGreaterThan(0);
    expect(Buffer.compare(fs.readFileSync(collisionFile), sentinel)).toBe(0);

    // Case B: Real read-only directory (statSync.isDirectory()=true -> async EACCES on createWriteStream open during PASS 1 loop)
    const rawFsForChmod = jest.requireActual<typeof import('fs')>('fs');
    const roDir = path.join(tempRoot, 'trace_dir_readonly');
    fs.mkdirSync(roDir, { recursive: true });
    rawFsForChmod.chmodSync(roDir, 0o555);
    try {
      ((FileScanner as any).cache as Map<string, any>).clear();
      process.env.SYNAPSE_RESOLVER_TRACE_DIR = roDir;
      initWorkspace(tempRoot, 'p9-i01-5-eacces');

      const resB = await new DataPipeline().processFiles(files, tempRoot);
      expect(resB.nodes.length).toBeGreaterThan(0);
      expect(fs.readdirSync(roDir)).toEqual([]);
    } finally {
      rawFsForChmod.chmodSync(roDir, 0o755);
    }
  });

  // =========================================================================
  // I-03 M2A-2 CALL-only Meta & Fail-Closed Wrapper (Phase 8-B)
  // =========================================================================
  it('P9-I03-1: Normal 5-callsite wrapper preserves CALL-only Projection parity and P2TU_AUDIT_DUMP=1 forced override', async () => {
    const files = createCppFixture(tempRoot);
    const p2tuDir = path.join(tempRoot, 'p9_i03_p2tu');

    // Run A: Projection=1, CALL_ONLY=0
    process.env.SYNAPSE_REPORT_PROJECTION = '1';
    initWorkspace(tempRoot, 'p9-i03-base');
    await new DataPipeline().processFiles(files, tempRoot);
    const baseProj = ReportProjectionSessionStore.get(tempRoot);
    expect(baseProj).not.toBeNull();
    const baseNorm = normalizeProjectionForComparison(baseProj!.projectionIndex);

    // Run B: Projection=1, CALL_ONLY=1 (P2TU=0)
    ((FileScanner as any).cache as Map<string, any>).clear();
    process.env.SYNAPSE_REJOIN_CALL_ONLY_META = '1';
    initWorkspace(tempRoot, 'p9-i03-callonly');
    await new DataPipeline().processFiles(files, tempRoot);
    const callOnlyProj = ReportProjectionSessionStore.get(tempRoot);
    expect(callOnlyProj).not.toBeNull();
    expect(normalizeProjectionForComparison(callOnlyProj!.projectionIndex)).toEqual(baseNorm);

    // Run C: Projection=1, CALL_ONLY=1, P2TU=1 -> forced override preserves non-CALL & full 35-field ledger
    process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';
    process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;
    initWorkspace(tempRoot, 'p9-i03-p2tu-override');
    await new DataPipeline().processFiles(files, tempRoot);
    const ledgerPath = path.join(p2tuDir, 'VALID_REFS_LEDGER.ndjson');
    expect(fs.existsSync(ledgerPath)).toBe(true);
    const rows = fs
      .readFileSync(ledgerPath, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(rows.some((r) => r.observedMappedEdgeType === 'CALL')).toBe(true);
    expect(rows.some((r) => r.observedMappedEdgeType !== 'CALL')).toBe(true);
    expect(rows.every((r) => Object.keys(r).length === 35)).toBe(true);
  });

  it('P9-I03-2: Fail-Closed when EdgeBuilder.mapEdgeType is undefined — separates Contract 2-A (entry invalidation) vs Contract 2-B (catch invalidate order), PhaseManager lock, and CppScanner release', async () => {
    // Causal order verified:
    // 1. Seed session -> phaseManager.reset() -> verify seed still exists (P0-1)
    // 2. Inject mapEdgeType=undefined -> processFiles() entry invalidates seed first (Contract 2-A)
    // 3. mapEdgeTypeFromBuilder looks up undefined and throws -> catch invokes invalidate() then lockSystem() (Contract 2-B)
    // 4. finally releases CppScanner RunContext
    const files = createCppFixture(tempRoot);
    process.env.SYNAPSE_REPORT_PROJECTION = '1';
    process.env.SYNAPSE_REJOIN_CALL_ONLY_META = '1';

    // Step 1: Seed valid projection session
    initWorkspace(tempRoot, 'p9-i03-2-seed');
    await new DataPipeline().processFiles(files, tempRoot);
    expect(ReportProjectionSessionStore.get(tempRoot)).not.toBeNull();

    // Step 2: Reset phaseManager independently and confirm seed persists
    phaseManager.reset();
    expect(phaseManager.isLocked()).toBe(false);
    expect(ReportProjectionSessionStore.get(tempRoot)).not.toBeNull();

    const events: string[] = [];
    const invalidateArgs: Array<string | null | undefined> = [];
    const origInvalidate = ReportProjectionSessionStore.invalidate.bind(ReportProjectionSessionStore);
    const origLockSystem = phaseManager.lockSystem.bind(phaseManager);
    let invalidateCallNo = 0;

    jest.spyOn(ReportProjectionSessionStore, 'invalidate').mockImplementation((root) => {
      invalidateCallNo++;
      invalidateArgs.push(root);
      events.push(invalidateCallNo === 1 ? 'invalidate:entry' : 'invalidate:catch');
      return origInvalidate(root);
    });
    jest.spyOn(phaseManager, 'lockSystem').mockImplementation((reason: string) => {
      events.push('lockSystem');
      return origLockSystem(reason);
    });

    const origDesc = Object.getOwnPropertyDescriptor(EdgeBuilder, 'mapEdgeType');
    expect(origDesc).toBeDefined();
    let caughtErr: Error | null = null;
    try {
      Object.defineProperty(EdgeBuilder, 'mapEdgeType', {
        configurable: true,
        enumerable: origDesc!.enumerable,
        get() {
          events.push('mapEdgeType:lookup_undefined');
          return undefined;
        }
      });

      try {
        await new DataPipeline().processFiles(files, tempRoot);
      } catch (err) {
        caughtErr = err as Error;
      }
    } finally {
      Object.defineProperty(EdgeBuilder, 'mapEdgeType', origDesc!);
    }

    // Descriptor & function reference restoration check
    expect((EdgeBuilder as any).mapEdgeType).toBe(origDesc!.value);
    expect(Object.getOwnPropertyDescriptor(EdgeBuilder, 'mapEdgeType')).toEqual(origDesc);

    // Error contract
    expect(caughtErr).not.toBeNull();
    expect(caughtErr!.message).toBe('EDGE_BUILDER_MAP_EDGE_TYPE_UNAVAILABLE');
    expect(caughtErr!.stack || '').toContain('mapEdgeTypeFromBuilder');

    // Contract 2-A: entry invalidation & no stale session remaining post-error
    expect(ReportProjectionSessionStore.get(tempRoot)).toBeNull();

    // Contract 2-B: catch invalidate call path & exact causal order
    expect(invalidateArgs).toEqual([tempRoot, tempRoot]);
    expect(events).toEqual([
      'invalidate:entry',
      'mapEdgeType:lookup_undefined',
      'invalidate:catch',
      'lockSystem'
    ]);

    // PhaseManager contract
    expect(phaseManager.isLocked()).toBe(true);
    expect(phaseManager.getLockReason() || '').toContain(
      'DATA_PIPELINE FAILURE: EDGE_BUILDER_MAP_EDGE_TYPE_UNAVAILABLE'
    );

    // CppScanner contract
    expect(CppScanner.getActiveRunContextCount()).toBe(0);
    expect(CppScanner.getSafeActiveRunContext()).toBeNull();
  });

  it('P9-I03-3: Fail-Closed when EdgeBuilder.mapEdgeType returns invalid values ("", null, 123) — independent runs with Contract 2-A/2-B separation', async () => {
    const files = createCppFixture(tempRoot);
    const cases: Array<{ label: string; badVal: unknown; expectedMsg: string }> = [
      { label: 'empty-string', badVal: '', expectedMsg: 'EDGE_BUILDER_MAP_EDGE_TYPE_INVALID_RETURN:string' },
      { label: 'null', badVal: null, expectedMsg: 'EDGE_BUILDER_MAP_EDGE_TYPE_INVALID_RETURN:object' },
      { label: 'number', badVal: 123, expectedMsg: 'EDGE_BUILDER_MAP_EDGE_TYPE_INVALID_RETURN:number' }
    ];

    const origDesc = Object.getOwnPropertyDescriptor(EdgeBuilder, 'mapEdgeType');
    expect(origDesc).toBeDefined();

    for (const tc of cases) {
      jest.restoreAllMocks();
      ReportProjectionSessionStore.clearAll();
      phaseManager.reset();
      process.env.SYNAPSE_REPORT_PROJECTION = '1';
      process.env.SYNAPSE_REJOIN_CALL_ONLY_META = '1';

      // Step 1: Seed valid projection session
      initWorkspace(tempRoot, `p9-i03-3-seed-${tc.label}`);
      await new DataPipeline().processFiles(files, tempRoot);
      expect(ReportProjectionSessionStore.get(tempRoot)).not.toBeNull();

      // Step 2: Reset phaseManager independently and verify seed persists
      phaseManager.reset();
      expect(phaseManager.isLocked()).toBe(false);
      expect(ReportProjectionSessionStore.get(tempRoot)).not.toBeNull();

      const events: string[] = [];
      const invalidateArgs: Array<string | null | undefined> = [];
      const origInvalidate = ReportProjectionSessionStore.invalidate.bind(ReportProjectionSessionStore);
      const origLockSystem = phaseManager.lockSystem.bind(phaseManager);
      let invalidateCallNo = 0;

      jest.spyOn(ReportProjectionSessionStore, 'invalidate').mockImplementation((root) => {
        invalidateCallNo++;
        invalidateArgs.push(root);
        events.push(invalidateCallNo === 1 ? 'invalidate:entry' : 'invalidate:catch');
        return origInvalidate(root);
      });
      jest.spyOn(phaseManager, 'lockSystem').mockImplementation((reason: string) => {
        events.push('lockSystem');
        return origLockSystem(reason);
      });

      let caughtErr: Error | null = null;
      try {
        Object.defineProperty(EdgeBuilder, 'mapEdgeType', {
          ...origDesc!,
          value: () => {
            events.push('mapEdgeType:call_invalid_return');
            return tc.badVal;
          }
        });

        try {
          await new DataPipeline().processFiles(files, tempRoot);
        } catch (err) {
          caughtErr = err as Error;
        }
      } finally {
        Object.defineProperty(EdgeBuilder, 'mapEdgeType', origDesc!);
      }

      // Descriptor & function reference restoration check
      expect((EdgeBuilder as any).mapEdgeType).toBe(origDesc!.value);
      expect(Object.getOwnPropertyDescriptor(EdgeBuilder, 'mapEdgeType')).toEqual(origDesc);

      // Error contract
      expect(caughtErr).not.toBeNull();
      expect(caughtErr!.message).toBe(tc.expectedMsg);
      expect(caughtErr!.stack || '').toContain('mapEdgeTypeFromBuilder');

      // Contract 2-A
      expect(ReportProjectionSessionStore.get(tempRoot)).toBeNull();

      // Contract 2-B: actual injected function call observed between entry and catch invalidations
      expect(invalidateArgs).toEqual([tempRoot, tempRoot]);
      expect(events).toEqual([
        'invalidate:entry',
        'mapEdgeType:call_invalid_return',
        'invalidate:catch',
        'lockSystem'
      ]);

      // PhaseManager contract
      expect(phaseManager.isLocked()).toBe(true);
      expect(phaseManager.getLockReason() || '').toContain(`DATA_PIPELINE FAILURE: ${tc.expectedMsg}`);

      // CppScanner contract
      expect(CppScanner.getActiveRunContextCount()).toBe(0);
      expect(CppScanner.getSafeActiveRunContext()).toBeNull();
    }
  });

  it('P9-I03-4: Hunk 6 closes ledger fd in finally block when mapEdgeType fails closed during SYNAPSE_P2TU_AUDIT_DUMP=1', async () => {
    const files = createCppFixture(tempRoot);
    const p2tuDir = path.join(tempRoot, 'p9_i03_4_p2tu');
    process.env.SYNAPSE_P2TU_AUDIT_DUMP = '1';
    process.env.SYNAPSE_P2TU_SURGERY_DIR = p2tuDir;
    delete process.env.SYNAPSE_REPORT_PROJECTION;
    delete process.env.SYNAPSE_REJOIN_CALL_ONLY_META;

    initWorkspace(tempRoot, 'p9-i03-4-fd');
    getP9FsGuard().reset();

    const origDesc = Object.getOwnPropertyDescriptor(EdgeBuilder, 'mapEdgeType');
    expect(origDesc).toBeDefined();
    let caughtErr: Error | null = null;
    try {
      Object.defineProperty(EdgeBuilder, 'mapEdgeType', {
        ...origDesc!,
        value: undefined
      });
      try {
        await new DataPipeline().processFiles(files, tempRoot);
      } catch (err) {
        caughtErr = err as Error;
      }
    } finally {
      Object.defineProperty(EdgeBuilder, 'mapEdgeType', origDesc!);
    }

    expect((EdgeBuilder as any).mapEdgeType).toBe(origDesc!.value);
    expect(caughtErr).not.toBeNull();
    expect(caughtErr!.message).toBe('EDGE_BUILDER_MAP_EDGE_TYPE_UNAVAILABLE');

    const stats = getP9FsGuard().getStats();
    const ledgerOpens = stats.openSyncPaths.filter((p) => p.endsWith('VALID_REFS_LEDGER.ndjson'));
    expect(ledgerOpens.length).toBe(1);
    expect(stats.closeSyncCount).toBe(stats.openSyncPaths.length);
    expect(stats.verifiedOpenFdCount).toBe(0);
  });

  // =========================================================================
  // I-02 M2A-1 Rejoin Bitset — Option 1 Reachable Parity (Phase 8-C)
  // 5 defensive branches & [0,2,0] remain UNVERIFIED / STRUCTURALLY UNREACHED.
  // =========================================================================
  it('P9-I02-1: Legacy Set (OFF) vs Bitset (ON) produce identical graph and projection under identical Projection=1 / P2TU=0 conditions', async () => {
    const files = createCppFixture(tempRoot);
    process.env.SYNAPSE_REPORT_PROJECTION = '1';
    process.env.SYNAPSE_P2TU_AUDIT_DUMP = '0';
    delete process.env.SYNAPSE_REJOIN_CALL_ONLY_META;
    delete process.env.SYNAPSE_RESOLVER_TRACE_DUMP;
    delete process.env.SYNAPSE_SCANNER_BYPASS_CACHE;

    // Run A: Bitset OFF (Legacy Set)
    process.env.SYNAPSE_REJOIN_BITSET = '0';
    ReportProjectionSessionStore.clearAll();
    initWorkspace(tempRoot, 'p9-i02-set');
    const resSet = await new DataPipeline().processFiles(files, tempRoot);
    const projSet = ReportProjectionSessionStore.get(tempRoot);
    expect(projSet).not.toBeNull();

    // Run B: Bitset ON (identical fixture & env except SYNAPSE_REJOIN_BITSET=1)
    ((FileScanner as any).cache as Map<string, any>).clear();
    process.env.SYNAPSE_REJOIN_BITSET = '1';
    ReportProjectionSessionStore.clearAll();
    initWorkspace(tempRoot, 'p9-i02-bitset');
    const resBitset = await new DataPipeline().processFiles(files, tempRoot);
    const projBitset = ReportProjectionSessionStore.get(tempRoot);
    expect(projBitset).not.toBeNull();

    expect(normalizeGraphForComparison(resBitset)).toEqual(normalizeGraphForComparison(resSet));
    expect(normalizeProjectionForComparison(projBitset!.projectionIndex)).toEqual(
      normalizeProjectionForComparison(projSet!.projectionIndex)
    );
  });

  // =========================================================================
  // I-06 M3-CA Scanner Cache Bypass — DEFER Default-OFF Regression
  // =========================================================================
  it('P9-I06-1: Default OFF preserves FileScanner.cache hit behavior and makes zero realpathSync calls', async () => {
    const files = createCppFixture(tempRoot);
    delete process.env.SYNAPSE_SCANNER_BYPASS_CACHE;

    getP9FsGuard().reset();
    initWorkspace(tempRoot, 'p9-i06-off');
    const res = await new DataPipeline().processFiles(files, tempRoot);
    expect(res.nodes.length).toBeGreaterThan(0);
    expect(getP9FsGuard().getStats().realpathSyncCalls.length).toBe(0);

    const mainAbs = path.join(tempRoot, 'src/main.c');
    const cacheMap = (FileScanner as any).cache as Map<string, { summary: unknown; mtime: number }>;
    expect(cacheMap.has(mainAbs)).toBe(true);
    const cachedSummary = cacheMap.get(mainAbs)!.summary;
    const secondSummary = new FileScanner().scanFile(mainAbs);
    expect(secondSummary).toBe(cachedSummary);
  });
});
