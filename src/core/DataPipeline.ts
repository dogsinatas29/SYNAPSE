import * as crypto from 'crypto';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { TypeScriptResolver } from './resolvers/TypeScriptResolver';
import { Logger } from '../utils/Logger';
import { FileScanner, CodeSummary } from './FileScanner';
import { CppScanner } from './CppScanner';
import { buildNodes, NodeBuildResult, normalizePath } from './NodeBuilder';
import { buildClusters, ClusterBuildResult } from './ClusterBuilder';
import { buildDirectoryTree } from './DirectoryTreeBuilder';
import { analyzeGraph, GraphAnalysis } from './GraphAnalyzer';
import { generateDiagnosticReport, DiagnosticContext } from './DiagnosticReporter';
import { generateLayoutDiagnostics } from './LayoutDiagnosticReporter';
import { generateBoundsDiagnostics } from './BoundsDiagnosticReporter';
import { applyLayout, LayoutInput, LayoutResult, ClusterWithBBox, NODE_SPACING_X, NODE_SPACING_Y } from './LayoutEngine';
import { detectCommunities } from './CommunityDetector';
import { GhostPolicy } from './GhostPolicy';
import { ReferenceResolver } from './ReferenceResolver';
import { GhostExpander } from './GhostExpander';
import { GhostClassifier } from './GhostClassifier';
import { EdgeBuilder, EdgeBuilderResult } from './EdgeBuilder';
import { phaseManager, Phase } from './PhaseManager';
import { graphModel, Node, Edge, Cluster, NodeType, EdgeType, GraphModel } from './GraphModel';
import { NodeRole } from '../types/schema';
import { canvasEngine } from './canvas-engine/CanvasEngine';
import { RuleEngine } from './RuleEngine';
import { SymbolIndex } from './SymbolIndex';
import { ProjectMetadata } from './ProjectMetadata';
import { isBuildOrPackagingAsset } from '../utils/exclusionRules';
import {
    P0GateAccounting,
    P0PipelineCoverageAccounting,
    makeBalanceCheck
} from './GraphCoverageLedger';
import { buildStaticCompositeIndex, StaticCompositeIndex } from './reporting/R3CallClassifier';
import {
    LedgerEdgeAccumulator,
    ProjectionFailureCode,
    ReportProjectionSessionStore,
    aggregateLedgerRow,
    createEmptyRawRowCounters,
    finalizeProjectionIndex,
    isReportProjectionEnabled,
    isValidProjectionIndexStructure,
    validateProjectionPopulation
} from './reporting/ReportProjection';

// [Phase 1 Debug] analyzeGraph 완전 OFF - 범인 검출용 임시 플래그
const SKIP_ANALYSIS = true;

/**
 * 🌊 SYNAPSE Data Pipeline (v0.3.30)
 * 
 * 코드 또는 CDP 데이터를 그래프 형태의 Node와 Edge로 변환한다.
 * Phase 0 (DATA) 및 Phase 1 (GRAPH) 담당.
 * 
 * [v0.3.30] SymbolIndex population integrated. Security boundary enforced via ProjectMetadata.
 */

export function expectedIsGhost(src: any): boolean {
  return Boolean(src && (src.resolutionKind === 'unresolved' || src.resolutionKind === 'resolved_external'));
}

export function expectedVirtualTargetId(src: any): string {
  if (!expectedIsGhost(src)) {
    return src.targetId;
  }
  const isDocRef = (src.targetId || '').toLowerCase().endsWith('.md');
  if (isDocRef) {
    return src.targetId;
  }
  if (src.resolutionKind === 'resolved_external') {
    const srcExt = (src.sourceId || '').toLowerCase().split('.').pop() || '';
    let ecosystem = 'pkg';
    if (srcExt === 'rs') ecosystem = 'cargo';
    else if (['ts', 'tsx', 'js', 'jsx'].includes(srcExt)) ecosystem = 'npm';
    else if (srcExt === 'py') ecosystem = 'pip';
    else if (srcExt === 'go') ecosystem = 'gomod';
    else if (['java', 'kt', 'kts'].includes(srcExt)) ecosystem = 'maven';
    else if (['c', 'cpp', 'cc', 'h', 'hpp', 'hh', 'inc', 'inl'].includes(srcExt)) ecosystem = 'sys';
    return `external://${ecosystem}/${src.targetId}`;
  }
  if (src.resolutionKind === 'unresolved') {
    const srcExt = (src.sourceId || '').toLowerCase().split('.').pop() || '';
    let lang = 'unknown';
    if (['ts', 'tsx', 'js', 'jsx'].includes(srcExt)) lang = 'javascript';
    else if (srcExt === 'rs') lang = 'rust';
    else if (srcExt === 'py') lang = 'python';
    else if (srcExt === 'go') lang = 'go';
    else if (srcExt === 'java') lang = 'java';
    else if (['kt', 'kts'].includes(srcExt)) lang = 'kotlin';
    else if (['c', 'cpp', 'cc', 'h', 'hpp', 'hh', 'inc', 'inl'].includes(srcExt)) lang = 'cpp';
    else if (srcExt === 'sh') lang = 'shell';
    return `ghost://${lang}/${src.targetId}`;
  }
  return src.targetId;
}

interface PipelineFeatureFlags {
  readonly resolverTraceDump: boolean;
  readonly rejoinBitset: boolean;
  readonly rejoinCallOnlyMeta: boolean;
  readonly scannerBypassCache: boolean;
}

function resolvePipelineFeatureFlags(): PipelineFeatureFlags {
  return Object.freeze({
    resolverTraceDump: process.env.SYNAPSE_RESOLVER_TRACE_DUMP === '1',
    rejoinBitset: process.env.SYNAPSE_REJOIN_BITSET === '1',
    rejoinCallOnlyMeta: process.env.SYNAPSE_REJOIN_CALL_ONLY_META === '1',
    scannerBypassCache: process.env.SYNAPSE_SCANNER_BYPASS_CACHE === '1'
  });
}

type DuplicateIdentityKind =
  | 'LEXICAL_AND_REALPATH_DUPLICATE'
  | 'LEXICAL_PATH_DUPLICATE'
  | 'SYMLINK_REALPATH_DUPLICATE'
  | 'REALPATH_UNAVAILABLE_LEXICAL_ONLY'
  | 'NONE';

interface PreScanResolvedEntry {
  readonly file: string;
  readonly absolutePath: string;
  readonly lexPath: string;
  readonly realPath: string | null;
}

interface PreScanClassification {
  readonly duplicateKind: DuplicateIdentityKind;
  readonly eligibleForFreshPromotion: boolean;
}

interface PreScanDuplicateResult {
  readonly resolvedEntries: readonly PreScanResolvedEntry[];
  readonly classifications: readonly PreScanClassification[];
}

function preScanDuplicateIdentities(
  scanFiles: readonly string[],
  projectRoot?: string
): PreScanDuplicateResult {
  // Pass A: Full-list counting across frozen scanFiles snapshot (zero scanFile calls, zero classification)
  const resolvedEntries: PreScanResolvedEntry[] = new Array(scanFiles.length);
  const lexCount = new Map<string, number>();
  const realCount = new Map<string, number>();

  for (let i = 0; i < scanFiles.length; i++) {
    const file = scanFiles[i];
    const absolutePath = projectRoot
      ? (path.isAbsolute(file) ? file : path.join(projectRoot, file))
      : file;
    const lexPath = path.resolve(absolutePath);
    lexCount.set(lexPath, (lexCount.get(lexPath) ?? 0) + 1);

    let realPath: string | null = null;
    try {
      realPath = fs.realpathSync(lexPath);
    } catch {
      realPath = null;
    }
    if (realPath !== null) {
      realCount.set(realPath, (realCount.get(realPath) ?? 0) + 1);
    }
    resolvedEntries[i] = { file, absolutePath, lexPath, realPath };
  }

  // Pass B: Per-index classification after Pass A finishes (positive whitelist: ONLY NONE is eligible)
  const classifications: PreScanClassification[] = new Array(resolvedEntries.length);
  for (let i = 0; i < resolvedEntries.length; i++) {
    const { lexPath, realPath } = resolvedEntries[i];
    const isLexDup = (lexCount.get(lexPath) ?? 0) >= 2;
    const isRealDup = realPath !== null && (realCount.get(realPath) ?? 0) >= 2;
    const duplicateKind: DuplicateIdentityKind =
      isLexDup && isRealDup ? 'LEXICAL_AND_REALPATH_DUPLICATE'
      : isLexDup ? 'LEXICAL_PATH_DUPLICATE'
      : isRealDup ? 'SYMLINK_REALPATH_DUPLICATE'
      : realPath === null ? 'REALPATH_UNAVAILABLE_LEXICAL_ONLY'
      : 'NONE';
    const eligibleForFreshPromotion = duplicateKind === 'NONE';
    classifications[i] = { duplicateKind, eligibleForFreshPromotion };
  }

  return { resolvedEntries, classifications };
}

function destroyStreamAndWaitClose(
  s: fs.ReadStream | fs.WriteStream | null
): Promise<{ closed: boolean; streamError: any }> {
  return new Promise((resolve) => {
    if (!s || (s as any).closed === true) {
      return resolve({ closed: true, streamError: null });
    }
    const emitter: NodeJS.EventEmitter = s;
    let streamError: any = null;
    const onError = (err: any) => {
      if (!streamError) streamError = err;
    };
    const onClose = () => {
      if (typeof emitter.off === 'function') emitter.off('error', onError);
      resolve({ closed: true, streamError });
    };
    emitter.on('error', onError);
    emitter.once('close', onClose);
    if (!(s as any).destroyed && typeof s.destroy === 'function') {
      s.destroy();
    }
  });
}

function endWritableAndWaitFinishThenClose(
  ws: fs.WriteStream | null
): Promise<{ finished: boolean; closed: boolean; streamError: any }> {
  return new Promise((resolve) => {
    if (!ws || (ws as any).closed === true) {
      return resolve({
        finished: Boolean(ws && (ws as any).writableFinished),
        closed: true,
        streamError: null
      });
    }
    let finished = false;
    let streamError: any = null;
    const onError = (err: any) => {
      if (!streamError) streamError = err;
    };
    const onFinish = () => {
      finished = true;
    };
    const onClose = () => {
      if (typeof (ws as any).off === 'function') {
        (ws as any).off('error', onError);
        (ws as any).off('finish', onFinish);
      }
      resolve({ finished, closed: true, streamError });
    };
    ws.on('error', onError);
    ws.once('finish', onFinish);
    ws.once('close', onClose);
    ws.end();
  });
}

function attachStreamErrorTracker(
  s: fs.ReadStream | fs.WriteStream
): { getError: () => any } {
  let firstError: any = null;
  const emitter: NodeJS.EventEmitter = s;
  emitter.on('error', (err: any) => {
    if (!firstError) firstError = err || new Error('STREAM_ERROR');
  });
  return { getError: () => firstError };
}

function writeChunkAndWaitDrainOrError(
  ws: fs.WriteStream,
  chunk: string,
  getError: () => any
): Promise<void> {
  const existingErr = getError();
  if (existingErr) return Promise.reject(existingErr);
  if ((ws as any).destroyed || (ws as any).closed || (ws as any).writableEnded) {
    return Promise.reject(new Error('WRITE_STREAM_CLOSED_BEFORE_WRITE'));
  }
  const canWrite = ws.write(chunk);
  if (canWrite) {
    const afterErr = getError();
    return afterErr ? Promise.reject(afterErr) : Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const emitter: NodeJS.EventEmitter = ws;
    const cleanup = () => {
      if (typeof emitter.off === 'function') {
        emitter.off('drain', onDrain);
        emitter.off('error', onError);
        emitter.off('close', onClose);
      }
    };
    const onDrain = () => {
      cleanup();
      const err = getError();
      if (err) reject(err);
      else resolve();
    };
    const onError = (err: any) => {
      cleanup();
      reject(err || getError() || new Error('WRITE_STREAM_ERROR_DURING_DRAIN'));
    };
    const onClose = () => {
      cleanup();
      reject(getError() || new Error('WRITE_STREAM_CLOSED_DURING_DRAIN'));
    };
    emitter.once('drain', onDrain);
    emitter.once('error', onError);
    emitter.once('close', onClose);
    const postErr = getError();
    if (postErr) {
      cleanup();
      reject(postErr);
    } else if ((ws as any).destroyed || (ws as any).closed) {
      cleanup();
      reject(new Error('WRITE_STREAM_CLOSED_DURING_WRITE'));
    }
  });
}

function safeUnlinkSync(filePath: string): { attempted: boolean; deleted: boolean; error: string | null } {
  if (!filePath) return { attempted: false, deleted: false, error: null };
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return { attempted: true, deleted: true, error: null };
    }
    return { attempted: false, deleted: false, error: null };
  } catch (err: any) {
    return {
      attempted: true,
      deleted: false,
      error: err && err.message ? String(err.message) : String(err)
    };
  }
}

function mapEdgeTypeFromBuilder(rawType: unknown): string {
  const fn = (EdgeBuilder as unknown as { mapEdgeType?: unknown }).mapEdgeType;
  if (typeof fn !== 'function') {
    throw new Error('EDGE_BUILDER_MAP_EDGE_TYPE_UNAVAILABLE');
  }
  const mapped = fn.call(EdgeBuilder, rawType);
  if (typeof mapped !== 'string' || mapped.length === 0) {
    throw new Error(`EDGE_BUILDER_MAP_EDGE_TYPE_INVALID_RETURN:${typeof mapped}`);
  }
  return mapped;
}

interface RejoinVerifyOptions {
  readonly useBitset: boolean;
  readonly callOnlyMetaMode: boolean;
}

export interface PipelineResult {
  nodes: Node[];
  edges: Edge[];
  clusters: Cluster[];
  metaEdges?: any[]; // [Phase 2B.13] Edge Bundle Data
  ghostBreakdown?: Record<string, number>;
  externalBreakdown?: Record<string, number>;
  resolutionStats?: {
      total: number;
      resolved: number;
      ambiguous: number;
      ghost: number;
      unresolved: number;
  };
  edgeTypeDistribution?: Record<string, number>;
  edgeStats?: {
      totalEdgesGenerated: number;
      totalEdgesStored: number;
      droppedEdges: number;
      edgeCapTriggered: boolean;
  };
  coverageAccounting?: P0PipelineCoverageAccounting;
}

export class DataPipeline {
  private scanner: FileScanner;
  private tsResolver: TypeScriptResolver;

  constructor() {
    this.scanner = new FileScanner();
    this.tsResolver = new TypeScriptResolver();
  }

  private static verifyAndBindGhostExpanderRejoin(
    resolvedReferences: any[],
    expansionResult: any,
    originMetaByExpandedRef: WeakMap<object, any>,
    rejoinReport: any,
    opts: RejoinVerifyOptions
  ): void {
    const N = resolvedReferences.length;
    const bindMeta = (src: any, dst: any) => {
      if (opts.callOnlyMetaMode && mapEdgeTypeFromBuilder(src.referenceType) !== 'CALL') {
        return;
      }
      const metaObj: any = {
        originRefId: src.originRefId ?? null,
        deliveryKind: src.deliveryKind || 'ORIGIN_REF_ID_ABSENT',
        resolutionKind: src.resolutionKind ?? null,
        callSiteEvidenceStatus: src.callSiteEvidenceStatus || 'CALLSITE_EVIDENCE_MISSING',
        csCount: (typeof src.csCount === 'number' && Number.isInteger(src.csCount)) ? src.csCount : null,
        csTupleLayoutOk: Boolean(src.csTupleLayoutOk === true),
        allCallSitesVerifiedExec: typeof src.allCallSitesVerifiedExec === 'boolean' ? src.allCallSitesVerifiedExec : null,
        rawProvenance: src.rawProvenance ?? null,
        sourceParseStatus: src.sourceParseStatus ?? null,
        resolutionSource: src.resolutionSource ?? null,
        targetDefTag: src.targetDefTag ?? null,
        globalCandidateCount: typeof src.globalCandidateCount === 'number' ? src.globalCandidateCount : 0,
        winnerUniquenessMode: src.winnerUniquenessMode || 'NONE',
        isUniqueWinner: Boolean(src.isUniqueWinner === true),
        passedL2Hdr1: Boolean(src.passedL2Hdr1 === true),
        targetWeakAliasStatus: src.targetWeakAliasStatus || 'NONE',
        targetDefConditionality: src.targetDefConditionality ?? null,
        staticEdgeKey: src.staticEdgeKey ?? null,
        staticEdgeKeyStatus: src.staticEdgeKeyStatus ?? null,
        staticCandEventId: src.staticCandEventId ?? null,
        staticValidBuckets: Array.isArray(src.staticValidBuckets) ? src.staticValidBuckets : null
      };
      if (!opts.callOnlyMetaMode) {
        metaObj.targetWeakAliasEvidence = Array.isArray(src.targetWeakAliasEvidence) ? src.targetWeakAliasEvidence : null;
        metaObj.targetDefCondReason = src.targetDefCondReason ?? null;
      }
      originMetaByExpandedRef.set(dst, metaObj);
    };

    if (opts.useBitset) {
      // [I-02 M2A-1] Uint8Array bitset verification path (documented NON_MONOTONIC vs DUP_IDX contract)
      const expectedBitsetBytes = Math.ceil(N / 8);
      const survivingBits = new Uint8Array(expectedBitsetBytes);
      let expectedSurvivingCount = 0;
      let expectedDropped = 0;
      for (let idx = 0; idx < N; idx++) {
        const r = resolvedReferences[idx];
        const isUnres = r.resolutionKind === 'unresolved' || r.resolutionKind === 'resolved_external';
        if (isUnres && isBuildOrPackagingAsset(r.targetId)) {
          expectedDropped++;
        } else {
          survivingBits[Math.floor(idx / 8)] |= (1 << (idx & 7));
          expectedSurvivingCount++;
        }
      }
      rejoinReport.expectedSurvivingCount = expectedSurvivingCount;
      rejoinReport.expectedDroppedCount = expectedDropped;

      let ok = Boolean(
        survivingBits.length === expectedBitsetBytes &&
        expansionResult.accounting &&
        expansionResult.accounting.createdExtraCount === 0 &&
        expansionResult.accounting.balanceStatus === 'BALANCED' &&
        expectedSurvivingCount === expansionResult.expandedReferences.length &&
        expectedDropped === expansionResult.accounting.droppedCount
      );
      if (!ok && !rejoinReport.firstMismatch) {
        rejoinReport.firstMismatch = 'CARDINALITY_OR_ACCOUNTING_MISMATCH';
      }

      if (ok) {
        let prevIdx = -1;
        let k = 0;
        for (let idx = 0; idx < N; idx++) {
          if ((survivingBits[Math.floor(idx / 8)] & (1 << (idx & 7))) === 0) continue;
          if (!Number.isInteger(idx) || idx < 0 || idx >= N) {
            rejoinReport.bijectionRangeOk = false;
            ok = false;
            if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `RANGE_ERR@${k}:${idx}`;
            break;
          }
          if (idx === prevIdx) {
            rejoinReport.bijectionUniqueOk = false;
            ok = false;
            if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `DUP_IDX@${k}:${idx}`;
            break;
          } else if (idx < prevIdx) {
            rejoinReport.bijectionMonotonicOk = false;
            ok = false;
            if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `NON_MONOTONIC@${k}:${idx}`;
            break;
          }
          prevIdx = idx;
          const src = resolvedReferences[idx];
          const dst = expansionResult.expandedReferences[k];
          const expGhost = expectedIsGhost(src);
          const expTarget = expectedVirtualTargetId(src);
          const match7 = Boolean(
            dst &&
            dst.sourceId === src.sourceId &&
            dst.referenceType === src.referenceType &&
            dst.originalTarget === src.originalTarget &&
            dst.resolutionKind === src.resolutionKind &&
            dst.candidateCount === src.candidateCount &&
            dst.isGhost === expGhost &&
            dst.targetId === expTarget
          );
          if (!match7) {
            rejoinReport.field7MatchOk = false;
            ok = false;
            if (!rejoinReport.firstMismatch) {
              rejoinReport.firstMismatch = { k, sIdx: idx, srcTarget: src.targetId, expTarget, dstTarget: dst?.targetId, srcGhost: expGhost, dstGhost: dst?.isGhost };
            }
            break;
          }
          k++;
        }
        if (ok && k !== expectedSurvivingCount) {
          rejoinReport.bijectionExactSetOk = false;
          ok = false;
          if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `SET_MISMATCH@${k}`;
        }
      }

      if (ok) {
        let k = 0;
        for (let idx = 0; idx < N; idx++) {
          if ((survivingBits[Math.floor(idx / 8)] & (1 << (idx & 7))) === 0) continue;
          bindMeta(resolvedReferences[idx], expansionResult.expandedReferences[k]);
          k++;
        }
        rejoinReport.rejoinStatus = 'GHOST_EXPANDER_REJOIN_VERIFIED';
      }
      return;
    }

    // Legacy Set verification path (default OFF for I-02; preserves original DUP_IDX behavior)
    const expectedSurvivingIndices: number[] = [];
    let expectedDropped = 0;
    for (let idx = 0; idx < N; idx++) {
      const r = resolvedReferences[idx];
      const isUnres = r.resolutionKind === 'unresolved' || r.resolutionKind === 'resolved_external';
      if (isUnres && isBuildOrPackagingAsset(r.targetId)) {
        expectedDropped++;
      } else {
        expectedSurvivingIndices.push(idx);
      }
    }
    const survivingIndices = expectedSurvivingIndices.slice();
    rejoinReport.expectedSurvivingCount = expectedSurvivingIndices.length;
    rejoinReport.expectedDroppedCount = expectedDropped;

    let ok = Boolean(
      expansionResult.accounting &&
      expansionResult.accounting.createdExtraCount === 0 &&
      expansionResult.accounting.balanceStatus === 'BALANCED' &&
      survivingIndices.length === expansionResult.expandedReferences.length &&
      expectedDropped === expansionResult.accounting.droppedCount
    );
    if (!ok && !rejoinReport.firstMismatch) {
      rejoinReport.firstMismatch = 'CARDINALITY_OR_ACCOUNTING_MISMATCH';
    }

    if (ok) {
      const seenIdx = new Set<number>();
      let prevIdx = -1;
      for (let k = 0; k < survivingIndices.length; k++) {
        const sIdx = survivingIndices[k];
        if (!Number.isInteger(sIdx) || sIdx < 0 || sIdx >= N) {
          rejoinReport.bijectionRangeOk = false;
          ok = false;
          if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `RANGE_ERR@${k}:${sIdx}`;
          break;
        }
        if (seenIdx.has(sIdx)) {
          rejoinReport.bijectionUniqueOk = false;
          ok = false;
          if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `DUP_IDX@${k}:${sIdx}`;
          break;
        }
        seenIdx.add(sIdx);
        if (sIdx <= prevIdx) {
          rejoinReport.bijectionMonotonicOk = false;
          ok = false;
          if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `NON_MONOTONIC@${k}:${sIdx}`;
          break;
        }
        prevIdx = sIdx;
        if (sIdx !== expectedSurvivingIndices[k]) {
          rejoinReport.bijectionExactSetOk = false;
          ok = false;
          if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `SET_MISMATCH@${k}`;
          break;
        }
        const src = resolvedReferences[sIdx];
        const dst = expansionResult.expandedReferences[k];
        const expGhost = expectedIsGhost(src);
        const expTarget = expectedVirtualTargetId(src);
        const match7 = Boolean(
          dst &&
          dst.sourceId === src.sourceId &&
          dst.referenceType === src.referenceType &&
          dst.originalTarget === src.originalTarget &&
          dst.resolutionKind === src.resolutionKind &&
          dst.candidateCount === src.candidateCount &&
          dst.isGhost === expGhost &&
          dst.targetId === expTarget
        );
        if (!match7) {
          rejoinReport.field7MatchOk = false;
          ok = false;
          if (!rejoinReport.firstMismatch) {
            rejoinReport.firstMismatch = { k, sIdx, srcTarget: src.targetId, expTarget, dstTarget: dst?.targetId, srcGhost: expGhost, dstGhost: dst?.isGhost };
          }
          break;
        }
      }
    }

    if (ok) {
      for (let k = 0; k < survivingIndices.length; k++) {
        bindMeta(resolvedReferences[survivingIndices[k]], expansionResult.expandedReferences[k]);
      }
      rejoinReport.rejoinStatus = 'GHOST_EXPANDER_REJOIN_VERIFIED';
    }
  }

  /**
   * 전체적인 데이터 처리 흐름 실행 (v0.3.11: dispatch 제거, 순수 데이터 반환)
   * @param files 분석할 파일 목록
   */
  public async processFiles(files: string[], projectRoot?: string, onProgress?: (msg: string, percent: number) => void): Promise<PipelineResult> {
    const featureFlags = resolvePipelineFeatureFlags();
    const runContext: {
      runId: string;
      nextScanRefSeq: number;
      concurrentOverlapDetected: boolean;
      currentCanonicalFileId: string | null;
      canonicalMismatchCount?: number;
    } = {
      runId: crypto.randomUUID(),
      nextScanRefSeq: 0,
      concurrentOverlapDetected: false,
      currentCanonicalFileId: null
    };
    const seqBitPages: Uint32Array[] = [];
    const markAndCheckRunSeq = (originRefId: string, canonicalNodeId: string): boolean => {
      const expectedPrefix = `${runContext.runId}::${canonicalNodeId}::scanRef#`;
      if (!originRefId.startsWith(expectedPrefix)) return false;
      const seqStr = originRefId.slice(expectedPrefix.length);
      const seq = Number(seqStr);
      if (!Number.isInteger(seq) || seq < 0 || seq >= runContext.nextScanRefSeq || String(seq) !== seqStr) return false;
      const pageIdx = seq >>> 20;
      let page = seqBitPages[pageIdx];
      if (!page) {
        page = new Uint32Array(32768);
        seqBitPages[pageIdx] = page;
      }
      const bitOff = seq & 0xfffff;
      const word = bitOff >>> 5;
      const mask = 1 << (bitOff & 31);
      if ((page[word] & mask) !== 0) return false;
      page[word] |= mask;
      return true;
    };
    if (projectRoot) {
      ReportProjectionSessionStore.invalidate(projectRoot);
    }
    CppScanner.beginRunContext(runContext);
    try {
      // [v0.3.30] Security: validate all files are within project boundary
      // [v0.3.34.74 P3-1] Ingestion Boundary: Exclude build system & packaging assets ($V_{build} \cap V_{app} = \emptyset$)
      const validFiles: string[] = [];
      let excludedBuildCount = 0;
      const meta = projectRoot ? ProjectMetadata.getInstance() : null;
      for (const file of files) {
        const absPath = projectRoot ? (path.isAbsolute(file) ? file : path.join(projectRoot, file)) : file;
        const relPath = projectRoot ? path.relative(projectRoot, absPath).replace(/\\/g, '/') : file.replace(/\\/g, '/');
        if (meta && !meta.validatePath(absPath)) {
          console.warn(`[v0.3.30] Security: File outside project boundary skipped: ${file}`);
          continue;
        }
        if (isBuildOrPackagingAsset(relPath)) {
          excludedBuildCount++;
          continue;
        }
        validFiles.push(file);
      }
      if (excludedBuildCount > 0) {
        Logger.info(`[v0.3.34.74] Ingestion Boundary: Excluded ${excludedBuildCount} build/packaging assets from pipeline.`);
      }
      files = validFiles;

      // 1. DATA 수집 시작 (Phase 0)
      phaseManager.assertPhase(Phase.DATA);
      console.log(`[SYNAPSE] Processing ${files.length} files... Root: ${projectRoot || 'CWD'}`);

      const summaries: { filePath: string; summary: CodeSummary }[] = [];
      const preScan = featureFlags.scannerBypassCache
        ? preScanDuplicateIdentities(Object.freeze(files.slice()), projectRoot)
        : null;
      const totalFiles = preScan ? preScan.resolvedEntries.length : files.length;
      const canonicalMismatchCount = 0;
      for (let i = 0; i < totalFiles; i++) {
        const file = preScan ? preScan.resolvedEntries[i].file : files[i];
        const canonicalNodeId = normalizePath(file);
        const absolutePath = preScan
          ? preScan.resolvedEntries[i].absolutePath
          : (projectRoot ? (path.isAbsolute(file) ? file : path.join(projectRoot, file)) : file);
        runContext.currentCanonicalFileId = canonicalNodeId;
        let summary: CodeSummary;
        try {
          // Step C-1: File scanning (decoupled from provenance promotion)
          summary = featureFlags.scannerBypassCache
            ? this.scanner.scanFile(absolutePath, { bypassCache: true })
            : this.scanner.scanFile(absolutePath);
        } finally {
          runContext.currentCanonicalFileId = null;
        }
        if (summary) {
          const sumAny = summary as any;
          sumAny.canonicalFileId = canonicalNodeId;
          const scanFailedOrSkipped = summary.parseStatus === 'ERROR' || summary.parseStatus === 'SKIPPED';
          const canPromoteFresh = preScan
            ? Boolean(preScan.classifications[i].eligibleForFreshPromotion && !scanFailedOrSkipped)
            : true;
          if (Array.isArray(summary.references)) {
            const implIncByTarget = new Map<string, any>();
            if (Array.isArray(sumAny.p2tuImplIncludes)) {
              for (const inc of sumAny.p2tuImplIncludes) {
                if (!implIncByTarget.has(inc.target)) implIncByTarget.set(inc.target, inc);
              }
            }
            for (const ref of summary.references as any[]) {
              ref._sourceParseStatus = (typeof summary.parseStatus === 'string') ? summary.parseStatus : null;
              ref._sourceParseReason = summary.parseReason || null;
              if (sumAny.p2tuBranchPaths && sumAny.p2tuBranchPaths.length > 1) ref._branchPaths = sumAny.p2tuBranchPaths;
              if (ref.type === 'dependency' && implIncByTarget.has(ref.target)) {
                const m = implIncByTarget.get(ref.target);
                ref._p2tuIncludeOffset = m.includeDirectiveOffset;
                ref._p2tuIncludeBranchPath = m.branchPath;
                ref._p2tuIncludeInUnknown = m.inUnknownScope;
                ref._p2tuIncludeCorrupted = m.scopeCorrupted;
              }
              // Step C-2: Provenance promotion gate (existing 4-value _deliveryKind enum preserved)
              if (runContext.concurrentOverlapDetected) {
                ref._deliveryKind = 'CONCURRENT_RUN_OVERLAP';
              } else if (preScan && !canPromoteFresh) {
                ref._deliveryKind = 'CACHE_OR_REPLAY_REDELIVERED';
              } else if (ref.originRefId && markAndCheckRunSeq(ref.originRefId, canonicalNodeId)) {
                ref._deliveryKind = 'NEWLY_GENERATED_IN_RUN';
              } else if (ref.originRefId) {
                ref._deliveryKind = 'CACHE_OR_REPLAY_REDELIVERED';
              } else {
                ref._deliveryKind = 'ORIGIN_REF_ID_ABSENT';
              }
            }
          }
        }
        
        // [v0.3.34.5] Resolver Upgrade for TypeScript/JavaScript
        if (summary && ['.ts', '.tsx', '.js', '.jsx'].includes(path.extname(absolutePath).toLowerCase())) {
            const fileContent = require('fs').readFileSync(absolutePath, 'utf8');
            this.tsResolver.resolve(absolutePath, fileContent, summary);
        }
        
        summaries.push({ filePath: canonicalNodeId, summary });
        
        if (onProgress && (i % 5 === 0 || i === totalFiles - 1)) {
            const percent = Math.floor(((i + 1) / totalFiles) * 100);
            onProgress(`Analyzing ${i + 1} / ${totalFiles} files...`, percent);
        }

      // [v0.3.33.1] Prevent Extension Host freezing by yielding to the event loop
        if (i % 100 === 0) {
            await new Promise(resolve => setImmediate(resolve));
        }
      }
      // Retroactive overlap sweep: if concurrent overlap occurred during Pass C awaits,
      // downgrade all earlier summaries before Phase 0 hands summaries downstream.
      if (featureFlags.scannerBypassCache && runContext.concurrentOverlapDetected) {
        for (let idx = 0; idx < summaries.length; idx++) {
          const refs = summaries[idx].summary && summaries[idx].summary.references;
          if (Array.isArray(refs)) {
            for (const ref of refs as any[]) {
              if (ref) ref._deliveryKind = 'CONCURRENT_RUN_OVERLAP';
            }
          }
        }
      }
      runContext.canonicalMismatchCount = canonicalMismatchCount;

      // --- HARVEST COVERAGE REPORT (P-2) ---
      let totalParsedBytes = 0;
      let totalSourceBytes = 0;
      let fullCount = 0;
      let truncatedCount = 0;
      let skippedCount = 0;
      let errorCount = 0;
      const evidenceTotals = { functions: 0, calls: 0, imports: 0, includes: 0, types: 0 };

      for (const s of summaries) {
          const c = s.summary.parseCoverage;
          if (c) {
              totalParsedBytes += c.bytesRead;
              totalSourceBytes += c.totalBytes;
              evidenceTotals.functions += c.evidenceCounts.functions;
              evidenceTotals.calls += c.evidenceCounts.calls;
              evidenceTotals.imports += c.evidenceCounts.imports;
              evidenceTotals.includes += c.evidenceCounts.includes;
              evidenceTotals.types += c.evidenceCounts.types;
          }
          const status = s.summary.parseStatus;
          if (status === 'FULL') fullCount++;
          else if (status === 'TRUNCATED') truncatedCount++;
          else if (status === 'SKIPPED') skippedCount++;
          else if (status === 'ERROR') errorCount++;
      }

      const coveragePercent = totalSourceBytes > 0 ? ((totalParsedBytes / totalSourceBytes) * 100).toFixed(1) : '100.0';
      const evidenceSum = evidenceTotals.functions + evidenceTotals.calls + evidenceTotals.imports + evidenceTotals.includes + evidenceTotals.types;
      const observationConfidence = evidenceSum > 100000 ? 'HIGH' : evidenceSum > 10000 ? 'MEDIUM' : 'LOW';

      console.log(`\n==================================================`);
      console.log(`📊 HARVEST COVERAGE REPORT`);
      console.log(`==================================================`);
      console.log(`[Files] Total: ${totalFiles}`);
      console.log(`  FULL:      ${fullCount.toLocaleString()}`);
      console.log(`  TRUNCATED: ${truncatedCount.toLocaleString()}`);
      console.log(`  SKIPPED:   ${skippedCount.toLocaleString()}`);
      console.log(`  ERROR:     ${errorCount.toLocaleString()}`);
      console.log(`\n[Bytes]`);
      console.log(`  Total Source:  ${(totalSourceBytes / 1024 / 1024).toFixed(2)} MB`);
      console.log(`  Parsed Source: ${(totalParsedBytes / 1024 / 1024).toFixed(2)} MB`);
      console.log(`  Coverage:      ${coveragePercent}%`);
      console.log(`\n[Evidence]`);
      console.log(`  Functions: ${evidenceTotals.functions.toLocaleString()}`);
      console.log(`  Calls:     ${evidenceTotals.calls.toLocaleString()}`);
      console.log(`  Imports:   ${evidenceTotals.imports.toLocaleString()}`);
      console.log(`  Includes:  ${evidenceTotals.includes.toLocaleString()}`);
      console.log(`  Types:     ${evidenceTotals.types.toLocaleString()}`);
      console.log(`\nObservation Confidence: ${observationConfidence}`);
      console.log(`==================================================\n`);

      // --- PROVENANCE AUDIT: SCANNER ---
      const scannerProvStats: Record<string, number> = {};
      const stage1ByRawType: Record<string, number> = {};
      let stage1RawCount = 0;
      let lowConfidenceDroppedRefs = 0;
      summaries.forEach(s => {
          lowConfidenceDroppedRefs += (s.summary.lowConfidenceDroppedCount || 0);
          s.summary.references.forEach(r => {
              const p = r.provenance || 'UNDEFINED';
              scannerProvStats[p] = (scannerProvStats[p] || 0) + 1;
              const rawType = r.type || 'unknown';
              stage1ByRawType[rawType] = (stage1ByRawType[rawType] || 0) + 1;
              stage1RawCount++;
          });
      });
      Logger.info(`[PROVENANCE_AUDIT] [SCANNER] Total References: ${summaries.reduce((acc, s) => acc + s.summary.references.length, 0)} | Stats: ${JSON.stringify(scannerProvStats)}`);

      // [v0.3.34.16 DIAGNOSTIC] UNDEFINED Reference Sampling (P1 investigation)
      const undefinedSamples: any[] = [];
      for (const s of summaries) {
        for (const r of s.summary.references) {
          if (!r.provenance && undefinedSamples.length < 20) {
            undefinedSamples.push({
              source: s.filePath,
              raw: r.target,
              type: r.type,
              hasFullPath: !!(r as any).fullPath
            });
          }
        }
      }
      if (undefinedSamples.length > 0) {
        Logger.info(`[UNDEFINED_SAMPLE] count=${undefinedSamples.length} samples=${JSON.stringify(undefinedSamples)}`);
      }
      // ---------------------------------

      // [v0.3.30] Populate SymbolIndex
      if (projectRoot) {
        const symbolIndex = SymbolIndex.getInstance();
        try { symbolIndex.initialize(path.basename(projectRoot), projectRoot); } catch {}
        const absoluteFiles = files.map(f => projectRoot ? (path.isAbsolute(f) ? f : path.join(projectRoot, f)) : f);
        symbolIndex.rebuildFromFiles(absoluteFiles);
        // [P-3.7A.4] Suspicious Categorization Audit V3 (Def vs Dcl)
        const funcFreq = new Map<string, { count: number, def: number, dcl: number }>();
        const suspiciousFreq = new Map<string, { count: number, def: number, dcl: number }>();
        
        let catFunction = 0;
        let catMacro = 0;
        let catKeyword = 0;
        let catAttribute = 0;
        let catDsl = 0;

        let totalDef = 0, defNormal = 0, defPrep = 0, defCompound = 0, defPtr = 0, defComment = 0, defAssign = 0, defCtrl = 0, defStor = 0, defType = 0;
        let totalDcl = 0, dclNormal = 0, dclPrep = 0, dclCompound = 0, dclPtr = 0, dclComment = 0, dclAssign = 0, dclCtrl = 0, dclStor = 0, dclType = 0;
        
        const defNormalFreq = new Map<string, { count: number }>();
        const defCompoundFreq = new Map<string, { count: number }>();

        const keywords = new Set(['sizeof', 'typeof', 'alignof', 'offsetof', 'return', 'volatile', 'asm', 'new', 'delete']);
        const attributes = new Set(['__aligned', '__packed', '__counted_by', '__must_check', '__init', '__exit', '__weak', '__always_inline', 'EXPORT_SYMBOL', 'EXPORT_SYMBOL_GPL']);
        const macros = new Set(['container_of', 'min', 'max', 'clamp', 'min_t', 'max_t', 'BUG_ON', 'WARN_ON', 'likely', 'unlikely', 'IS_ERR', 'PTR_ERR']);
        const dsls = new Set(['list_for_each_entry', 'list_for_each_entry_safe', 'hlist_for_each_entry']);
        const r1aSymAudit: any = {
          allowedCppTags: ['DEF_NORMAL', 'DEF_COMPOUND'],
          registeredByTag: { DEF_NORMAL: 0, DEF_COMPOUND: 0, UNTAGGED_NON_CPP: 0 },
          excludedByTag: {},
          totalCandidateEntries: 0,
          totalRegisteredEntries: 0,
          totalExcludedEntries: 0,
          excludedTopSymbols: []
        };
        const excludedSymbolFreq = new Map<string, number>();

        for (const item of summaries) {
          const sumAny = item.summary as any;
          const canonFp = sumAny.canonicalFileId || normalizePath(item.filePath);
          const lowerFp = canonFp.toLowerCase();
          const isImpl = lowerFp.endsWith('.c') || lowerFp.endsWith('.cpp') || lowerFp.endsWith('.cc');
          const isHdr = lowerFp.endsWith('.h') || lowerFp.endsWith('.hpp') || lowerFp.endsWith('.hh') || lowerFp.endsWith('.hxx');

          const staticDefBySym = new Map<string, any[]>();
          if (Array.isArray(sumAny.p2tuStaticDefs)) {
            for (const sd of sumAny.p2tuStaticDefs) {
              if (!staticDefBySym.has(sd.sym)) staticDefBySym.set(sd.sym, []);
              staticDefBySym.get(sd.sym)!.push(sd);
            }
          }
          const ambigStaticBySym = new Map<string, any[]>();
          if (Array.isArray(sumAny.p2tuAmbiguousStaticDefs)) {
            for (const ad of sumAny.p2tuAmbiguousStaticDefs) {
              if (!ambigStaticBySym.has(ad.sym)) ambigStaticBySym.set(ad.sym, []);
              ambigStaticBySym.get(ad.sym)!.push(ad);
            }
          }
          const clsStaticSyms = new Set<string>(Array.isArray(sumAny.p2tuClassStaticExcluded) ? sumAny.p2tuClassStaticExcluded.map((x: any) => x.symbol) : []);

          if (typeof symbolIndex.registerFileScopeStatus === 'function') {
            symbolIndex.registerFileScopeStatus(canonFp, Boolean(sumAny.p2tuScopeCorruptedAtEof), sumAny.p2tuBranchPaths || ['']);
          }
          if (typeof symbolIndex.recordClassMemberStaticExcluded === 'function' && Array.isArray(sumAny.p2tuClassStaticExcluded)) {
            symbolIndex.recordClassMemberStaticExcluded(canonFp, sumAny.p2tuClassStaticExcluded);
          }
          if (typeof symbolIndex.registerStaticForwardDecl === 'function' && Array.isArray(sumAny.p2tuStaticForwardDecls)) {
            for (const fd of sumAny.p2tuStaticForwardDecls) {
              symbolIndex.registerStaticForwardDecl(canonFp, fd.sym, fd);
            }
          }
          if (typeof symbolIndex.registerFileMacros === 'function' && Array.isArray(sumAny.p2tuFileMacros)) {
            symbolIndex.registerFileMacros(canonFp, sumAny.p2tuFileMacros);
          }
          if (isHdr && typeof symbolIndex.registerHeaderFuncMacro === 'function' && sumAny.p2tuHdrFuncMacros) {
            for (const mSym of sumAny.p2tuHdrFuncMacros) {
              symbolIndex.registerHeaderFuncMacro(canonFp, mSym);
            }
          }
          if (isImpl && typeof symbolIndex.addStaticImplFunction === 'function') {
            for (const sd of (sumAny.p2tuStaticDefs || [])) {
              symbolIndex.addStaticImplFunction(canonFp, sd.sym, sd);
            }
          }
          if (isImpl && typeof symbolIndex.addAmbiguousStaticImplFunction === 'function') {
            for (const ad of (sumAny.p2tuAmbiguousStaticDefs || [])) {
              symbolIndex.addAmbiguousStaticImplFunction(canonFp, ad.sym, ad);
            }
          }
          if (typeof symbolIndex.registerWeakOrAliasRecords === 'function' && Array.isArray(sumAny.p2tuWeakOrAliasRecords)) {
            symbolIndex.registerWeakOrAliasRecords(canonFp, sumAny.p2tuWeakOrAliasRecords);
          }
          if (typeof symbolIndex.registerFuncDefConditionality === 'function') {
            symbolIndex.registerFuncDefConditionality(canonFp, {
              parseStatus: item.summary.parseStatus || 'FULL',
              scopeCorruptedAtEof: Boolean(sumAny.p2tuScopeCorruptedAtEof),
              defs: sumAny.p2tuFuncDefCond || [],
              allMacros: sumAny.p2tuAllFileMacros || [],
              unparsedTopBraceTokens: sumAny.p2tuUnparsedTopBraceTokens || []
            });
          }
          sumAny.p2tuStaticDefs = undefined;
          sumAny.p2tuStaticForwardDecls = undefined;
          sumAny.p2tuAmbiguousStaticDefs = undefined;
          sumAny.p2tuClassStaticExcluded = undefined;
          sumAny.p2tuImplIncludes = undefined;
          sumAny.p2tuFileMacros = undefined;
          sumAny.p2tuHdrFuncMacros = undefined;
          sumAny.p2tuBranchPaths = undefined;
          sumAny.p2tuWeakOrAliasRecords = undefined;
          sumAny.p2tuFuncDefCond = undefined;
          sumAny.p2tuAllFileMacros = undefined;
          sumAny.p2tuUnparsedTopBraceTokens = undefined;

          for (let fn of item.summary.functions) {
            let fnName = typeof fn === 'string' ? fn : (fn as any).name || '';
            const clsName = typeof fn === 'string' ? null : ((fn as any).className || null);
            const line = typeof fn === 'string' ? 0 : ((fn as any).line || 0);

            if (fnName) {
                r1aSymAudit.totalCandidateEntries++;
                let isDef = false;
                let isDcl = false;
                let fullTag: string | null = null;
                
                if (fnName.includes('|DEF_')) {
                    isDef = true;
                    totalDef++;
                    fullTag = fnName.slice(fnName.indexOf('|') + 1);
                    if (fnName.endsWith('_PREP')) defPrep++;
                    else if (fnName.endsWith('_COMPOUND')) {
                        defCompound++;
                        const cleanName = fnName.split('|')[0];
                        if (!defCompoundFreq.has(cleanName)) defCompoundFreq.set(cleanName, { count: 0 });
                        defCompoundFreq.get(cleanName)!.count++;
                    }
                    else if (fnName.endsWith('_PTR')) defPtr++;
                    else if (fnName.endsWith('_COMMENT')) defComment++;
                    else if (fnName.endsWith('_ASSIGN')) defAssign++;
                    else if (fnName.endsWith('_CTRL')) defCtrl++;
                    else if (fnName.endsWith('_STOR')) defStor++;
                    else if (fnName.endsWith('_TYPE')) defType++;
                    else {
                        defNormal++;
                        const cleanName = fnName.split('|')[0];
                        if (!defNormalFreq.has(cleanName)) defNormalFreq.set(cleanName, { count: 0 });
                        defNormalFreq.get(cleanName)!.count++;
                    }
                    fnName = fnName.split('|')[0];
                } else if (fnName.includes('|DCL_')) {
                    isDcl = true;
                    totalDcl++;
                    fullTag = fnName.slice(fnName.indexOf('|') + 1);
                    if (fnName.endsWith('_PREP')) dclPrep++;
                    else if (fnName.endsWith('_COMPOUND')) dclCompound++;
                    else if (fnName.endsWith('_PTR')) dclPtr++;
                    else if (fnName.endsWith('_COMMENT')) dclComment++;
                    else if (fnName.endsWith('_ASSIGN')) dclAssign++;
                    else if (fnName.endsWith('_CTRL')) dclCtrl++;
                    else if (fnName.endsWith('_STOR')) dclStor++;
                    else if (fnName.endsWith('_TYPE')) dclType++;
                    else dclNormal++;
                    fnName = fnName.split('|')[0];
                }

                const isClassStaticExcluded = clsStaticSyms.has(fnName);
                const isImplStaticOrAmbig = isImpl && (staticDefBySym.has(fnName) || ambigStaticBySym.has(fnName));
                const shouldRegisterGlobal = (!fullTag || fullTag === 'DEF_NORMAL' || fullTag === 'DEF_COMPOUND') && !isClassStaticExcluded && !isImplStaticOrAmbig;
                if (shouldRegisterGlobal) {
                    symbolIndex.addFunction(canonFp, fnName, clsName, line, fullTag || 'UNTAGGED_NON_CPP');
                    r1aSymAudit.totalRegisteredEntries++;
                    if (!fullTag) {
                        r1aSymAudit.registeredByTag.UNTAGGED_NON_CPP++;
                    } else {
                        r1aSymAudit.registeredByTag[fullTag] = (r1aSymAudit.registeredByTag[fullTag] || 0) + 1;
                    }
                } else {
                    r1aSymAudit.totalExcludedEntries++;
                    const exTag = isClassStaticExcluded ? `${fullTag || 'DEF'}|CLASS_STATIC_EXCLUDED` : (isImplStaticOrAmbig ? `${fullTag || 'DEF'}|P2TU_STATIC_TU_LOCAL` : fullTag);
                    r1aSymAudit.excludedByTag[exTag!] = (r1aSymAudit.excludedByTag[exTag!] || 0) + 1;
                    const exKey = `${fnName}|${exTag}`;
                    excludedSymbolFreq.set(exKey, (excludedSymbolFreq.get(exKey) || 0) + 1);
                }
                
                let isSuspicious = false;
                if (keywords.has(fnName)) {
                    catKeyword++;
                    isSuspicious = true;
                } else if (attributes.has(fnName) || fnName.startsWith('__')) {
                    catAttribute++;
                    isSuspicious = true;
                } else if (macros.has(fnName) || fnName === fnName.toUpperCase()) {
                    catMacro++;
                    isSuspicious = true;
                } else if (dsls.has(fnName) || fnName.startsWith('list_for_each')) {
                    catDsl++;
                    isSuspicious = true;
                } else {
                    catFunction++;
                }

                const targetMap = isSuspicious ? suspiciousFreq : funcFreq;
                const stats = targetMap.get(fnName) || { count: 0, def: 0, dcl: 0 };
                stats.count++;
                if (isDef) stats.def++;
                if (isDcl) stats.dcl++;
                targetMap.set(fnName, stats);
            }
          }
          for (const cls of item.summary.classes) {
            if (cls) symbolIndex.addSymbol(item.filePath, cls);
          }
        }
        r1aSymAudit.excludedTopSymbols = Array.from(excludedSymbolFreq.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 30)
          .map(([k, count]) => ({ symbolAndTag: k, count }));
        if (process.env.SYNAPSE_P2TU_AUDIT_DUMP === '1') {
          (global as any).__SYNAPSE_R1A_SYM_AUDIT__ = r1aSymAudit;
          const captureSet = (global as any).__SYNAPSE_R1A_CAPTURE_CANDIDATES__;
          if (captureSet instanceof Set) {
            const captured: Record<string, any> = {};
            const idxCatalog = (symbolIndex as any)?.index?.symbolCatalog;
            for (const sym of captureSet) {
              const rawSet = idxCatalog ? idxCatalog.get(sym) : null;
              captured[sym] = {
                candidates: rawSet ? Array.from(rawSet).sort() : [],
                lookupTarget: symbolIndex.lookupSymbol(sym) || null
              };
            }
            (global as any).__SYNAPSE_R1A_CAPTURED_CANDIDATES__ = captured;
          }
        }

        // Output Audit Logs
        const top100Funcs = Array.from(funcFreq.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 100);
        const top100Suspicious = Array.from(suspiciousFreq.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 100);

        const auditLogMessage = `
================== [SCANNER_AUDIT_SUMMARY_V5] ==================
Total Extracted 'Functions': ${catFunction + catMacro + catKeyword + catAttribute + catDsl}
Unique Names: ${funcFreq.size + suspiciousFreq.size}
----------------------------------------------------------------
DEF_TOTAL: ${totalDef}
  DEF_NORMAL:    ${defNormal}
  DEF_COMPOUND:  ${defCompound}
  DEF_CTRL:      ${defCtrl}
  DEF_STOR:      ${defStor}
  DEF_TYPE:      ${defType}
  DEF_PREP:      ${defPrep}
  DEF_PTR:       ${defPtr}
  DEF_COMMENT:   ${defComment}
  DEF_ASSIGN:    ${defAssign}
----------------------------------------------------------------
DCL_TOTAL: ${totalDcl}
  DCL_NORMAL:    ${dclNormal}
  DCL_COMPOUND:  ${dclCompound}
  DCL_CTRL:      ${dclCtrl}
  DCL_STOR:      ${dclStor}
  DCL_TYPE:      ${dclType}
  DCL_PREP:      ${dclPrep}
  DCL_PTR:       ${dclPtr}
  DCL_COMMENT:   ${dclComment}
  DCL_ASSIGN:    ${dclAssign}
================================================================

================== [CPP_SCANNER_AUDIT_TOP_100_FUNCTIONS] ==================
${top100Funcs.map((f, i) => `  ${i + 1}. ${f[0]} (Total: ${f[1].count} | DEF: ${f[1].def} | DCL: ${f[1].dcl})`).join('\n')}
===========================================================================

================== [CPP_SCANNER_AUDIT_TOP_100_DEF_NORMAL] =================
${Array.from(defNormalFreq.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 100).map((f, i) => `  ${i + 1}. ${f[0]} (Count: ${f[1].count})`).join('\n')}
===========================================================================

================== [CPP_SCANNER_AUDIT_TOP_100_DEF_COMPOUND] ===============
${Array.from(defCompoundFreq.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 100).map((f, i) => `  ${i + 1}. ${f[0]} (Count: ${f[1].count})`).join('\n')}
===========================================================================

================== [CPP_SCANNER_AUDIT_TOP_100_SUSPICIOUS] =================
${top100Suspicious.slice(0, 100).map((x, i) => `  ${i+1}. ${x[0]} (Total: ${x[1].count} | DEF: ${x[1].def} | DCL: ${x[1].dcl})`).join('\n')}
===========================================================================
`;
        console.log(auditLogMessage);

      }

      // DATA 수집 완료 -> Phase 전이
      phaseManager.advancePhase(Phase.GRAPH);

      // 2. GRAPH 데이터 추출 (Phase 1)
      phaseManager.assertPhase(Phase.GRAPH);
      
      const result = await this.extractGraphElements(summaries, projectRoot, runContext, featureFlags);
      if (result.coverageAccounting) {
          result.coverageAccounting.stage0_preScanner = {
              totalFilesScanned: totalFiles,
              truncatedFilesGt1MB: truncatedCount,
              lowConfidenceDroppedRefs
          };
          result.coverageAccounting.stage1_scannerRawCount = stage1RawCount;
          result.coverageAccounting.stage1_scannerByRawType = stage1ByRawType;
      }

      return result;
    } catch (e: any) {
      if (projectRoot) {
        ReportProjectionSessionStore.invalidate(projectRoot);
      }
      phaseManager.lockSystem(`DATA_PIPELINE FAILURE: ${e.message}`);
      throw e;
    } finally {
      CppScanner.endRunContext(runContext);
    }
  }

  private async extractGraphElements(
    summaries: { filePath: string; summary: CodeSummary }[],
    projectRoot?: string,
    runContext?: any,
    featureFlags?: PipelineFeatureFlags
  ): Promise<PipelineResult> {
    const flags = featureFlags ?? resolvePipelineFeatureFlags();
    console.time('[PIPELINE] TOTAL');
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const clusters: Cluster[] = [];
    const clusterIds = new Set<string>();
    let diagnosticOutput = '';

    // [v0.3.32.4] NodeBuilder: Build nodes first (cluster_id computed internally)
    const directoryTree = buildDirectoryTree(summaries);
    const nodeResult = buildNodes(summaries, directoryTree);
    for (const node of nodeResult.nodes) nodes.push(node);
    const nodeIds = nodeResult.nodeIds;
    const realNodeMap = new Map<string, Node>(nodeResult.nodes.map(n => [n.id, n]));
    const internalNamespace = nodeResult.internalNamespace;

    // [v0.3.32.4] ClusterBuilder: Build clusters from nodes
    console.time('[PIPELINE] buildClusters');
    const clusterResult = buildClusters(nodeResult.nodes);
    console.timeEnd('[PIPELINE] buildClusters');
    for (const cluster of clusterResult.clusters) clusters.push(cluster);
    clusterResult.clusterIds.forEach(id => clusterIds.add(id));


    // 2. Analyze references and create edges + ghosts
    let symbolResolvedCount = 0;
    let unresolvedCount = 0;
    let totalReferencesFound = 0;
    let fallbackMatchedCount = 0;
    const edgeTypeCount = new Map<string, number>();

      console.error('[PIPELINE] Starting GhostPolicy.filter, summaries=', summaries.length);
      // [v0.3.32.2] GhostRule System: Early Pruning (Extracted to GhostPolicy)
      const policyResult = GhostPolicy.filter(summaries);
      
      // [MEMORY OPTIMIZATION] Free 386,000 CodeSummary objects (~1-2GB heap)
      // They are no longer needed after extracting validReferences!
      summaries.length = 0;

      const enableP2tuAuditDump = process.env.SYNAPSE_P2TU_AUDIT_DUMP === '1';
      const enableProjection = isReportProjectionEnabled();
      const p2tuReportDir = process.env.SYNAPSE_P2TU_SURGERY_DIR || '/tmp/synapse_report/surgery';
      const symIdx = SymbolIndex.getInstance();
      if (enableP2tuAuditDump) {
        if (!fs.existsSync(p2tuReportDir)) fs.mkdirSync(p2tuReportDir, { recursive: true });
        if (typeof symIdx.openCandidateLineageStream === 'function') {
          symIdx.openCandidateLineageStream(path.join(p2tuReportDir, 'P2TU_CANDIDATE_LINEAGE.ndjson'));
        }
      }
      // [v0.3.32.3] Reference Resolution (Extracted to ReferenceResolver)
      const resolverOutput = ReferenceResolver.resolveWithAccounting(policyResult.validReferences, nodeIds, symIdx, projectRoot);
      if (enableP2tuAuditDump && typeof symIdx.closeCandidateLineageStream === 'function') {
        symIdx.closeCandidateLineageStream();
      }
      // [Wave B Point 1] Capture static composite index BEFORE releasePostResolutionMemory() clears resolvedStaticWinningEdges
      const capturedStaticIndex: StaticCompositeIndex | null = enableProjection
        ? buildStaticCompositeIndex(typeof symIdx.getResolvedStaticWinningEdges === 'function' ? symIdx.getResolvedStaticWinningEdges() : [])
        : null;
      const resolvedStaticNdjsonPath = enableP2tuAuditDump ? path.join(p2tuReportDir, 'P2TU_RESOLVED_STATIC_EDGES.ndjson') : undefined;
      if (typeof symIdx.releasePostResolutionMemory === 'function') {
        symIdx.releasePostResolutionMemory(resolvedStaticNdjsonPath);
      }
      const resolvedReferences = resolverOutput.resolvedReferences;
      const gate1bAccounting = resolverOutput.accounting;
      
      // [MEMORY OPTIMIZATION] Free policyResult references (~200MB)
      policyResult.validReferences.length = 0;
      
      const resolutionStats = {
          total: resolvedReferences.length,
          resolved: 0,
          ambiguous: 0,
          ghost: 0,
          unresolved: 0
      };

      for (const r of resolvedReferences) {
        totalReferencesFound++;
        if (r.resolutionKind === 'symbol_index') { symbolResolvedCount++; resolutionStats.resolved++; }
        else if (r.resolutionKind === 'direct') { resolutionStats.resolved++; }
        else if (r.resolutionKind === 'basename') { fallbackMatchedCount++; resolutionStats.ambiguous++; }
        else if (r.resolutionKind === 'unresolved') { unresolvedCount++; resolutionStats.unresolved++; }
        else if (r.resolutionKind === 'resolved_external') { resolutionStats.resolved++; }
        
        if (r.targetId.startsWith('ghost://') || r.targetId.startsWith('external://')) {
            resolutionStats.ghost++;
        }
      }

      // [v0.3.32.4] Ghost Expansion (Extracted to GhostExpander)
      console.error('[GHOST] resolvedReferences=', resolvedReferences.length, 'clusterIds=', clusterIds.size, 'nodeIds=', nodeIds.size);
      const expansionResult = GhostExpander.expand(resolvedReferences, clusterIds, nodeIds, internalNamespace, realNodeMap);

      const originMetaByExpandedRef = new WeakMap<object, any>();
      const rejoinReport: any = {
        rejoinStatus: 'GHOST_EXPANDER_REJOIN_UNVERIFIED',
        resolvedRefsCount: resolvedReferences.length,
        expandedRefsCount: expansionResult.expandedReferences.length,
        expectedSurvivingCount: 0,
        expectedDroppedCount: 0,
        accountingDroppedCount: expansionResult.accounting ? expansionResult.accounting.droppedCount : -1,
        createdExtraCount: expansionResult.accounting ? expansionResult.accounting.createdExtraCount : -1,
        balanceStatus: expansionResult.accounting ? expansionResult.accounting.balanceStatus : 'MISSING',
        bijectionRangeOk: true,
        bijectionUniqueOk: true,
        bijectionMonotonicOk: true,
        bijectionExactSetOk: true,
        field7MatchOk: true,
        firstMismatch: null
      };
      const runRejoinBlock = Boolean(enableP2tuAuditDump || enableProjection);
      const effectiveCallOnlyMeta = Boolean(flags.rejoinCallOnlyMeta && enableProjection && !enableP2tuAuditDump);
      if (runRejoinBlock) {
        DataPipeline.verifyAndBindGhostExpanderRejoin(
          resolvedReferences,
          expansionResult,
          originMetaByExpandedRef,
          rejoinReport,
          {
            useBitset: flags.rejoinBitset,
            callOnlyMetaMode: effectiveCallOnlyMeta
          }
        );
      }
      Logger.info(`[GHOST_CLASSIFIER_ENTRY] ghostNodes=${expansionResult.ghostNodes.length} resolvedRefs=${resolvedReferences.length}`);

      console.time('ghost-classification');
      const ghostReport = GhostClassifier.inspect({
        ghostNodes: expansionResult.ghostNodes,
        resolvedReferences,
        projectRoot,
        existingNodeIds: nodeIds
      });
      console.timeEnd('ghost-classification');
      
      // [MEMORY OPTIMIZATION] Free resolvedReferences (~300MB)
      // No longer needed after ghost classification!
      resolvedReferences.length = 0;

      Logger.info(`[GHOST_CLASSIFIER_EXIT] total=${ghostReport.total} unknown=${ghostReport.v2Gate.unknownCount} readyForV2B=${ghostReport.v2Gate.readyForV2B}`);
      diagnosticOutput += `\n[GHOST_CLASSIFICATION_SUMMARY] total=${ghostReport.total} unknown=${ghostReport.v2Gate.unknownCount} unknownRatio=${ghostReport.v2Gate.unknownRatio} readyForV2B=${ghostReport.v2Gate.readyForV2B}\n`;
      const externalLayerMode = ghostReport.v2Gate.readyForV2B ? 'DECOMPOSE_READY' : 'SINGLE_EXTERNAL_LAYER';
      diagnosticOutput += `[EXTERNAL_LAYER_MODE] mode=${externalLayerMode} unknownRatio=${ghostReport.v2Gate.unknownRatio} threshold=${ghostReport.v2Gate.thresholdUnknownRatio}\n`;
      
      // Inject Mutated States (DataPipeline's responsibility)
      const parserArtifactGhostIds = new Set<string>();
      const validGhostNodes = expansionResult.ghostNodes.filter(n => {
          if ((n.data as any)?.ghost_classification === 'parserArtifact') {
              parserArtifactGhostIds.add(n.id);
              return false;
          }
          return true;
      });
      
      const validGhostNodeIds = new Set(validGhostNodes.map(n => n.id));
      const validReferences: typeof expansionResult.expandedReferences = [];
      const gate25DroppedByReason: Record<string, number> = {
          parserArtifactTarget: 0,
          callNodeSkipped: 0,
          relativeRootSkipped: 0,
          dirOrExistingNodeSkipped: 0,
          unmatchedTarget: 0
      };
      for (const ref of expansionResult.expandedReferences) {
          if (nodeIds.has(ref.targetId) || validGhostNodeIds.has(ref.targetId)) {
              validReferences.push(ref);
          } else if (parserArtifactGhostIds.has(ref.targetId)) {
              gate25DroppedByReason.parserArtifactTarget++;
          } else {
              const skipReason = expansionResult.skippedGhostTargetReasons.get(ref.targetId);
              if (skipReason === 'callNodeSkipped') gate25DroppedByReason.callNodeSkipped++;
              else if (skipReason === 'relativeRootSkipped') gate25DroppedByReason.relativeRootSkipped++;
              else if (skipReason === 'dirOrExistingNodeSkipped') gate25DroppedByReason.dirOrExistingNodeSkipped++;
              else gate25DroppedByReason.unmatchedTarget++;
          }
      }
      const gate25InputCount = expansionResult.expandedReferences.length;
      const gate25DroppedCount =
          gate25DroppedByReason.parserArtifactTarget +
          gate25DroppedByReason.callNodeSkipped +
          gate25DroppedByReason.relativeRootSkipped +
          gate25DroppedByReason.dirOrExistingNodeSkipped +
          gate25DroppedByReason.unmatchedTarget;
      const gate25Balance = makeBalanceCheck(validReferences.length, gate25InputCount - gate25DroppedCount);
      const gate25Accounting: P0GateAccounting = {
          gateName: 'gate2_5_validReferences',
          inputCount: gate25InputCount,
          droppedCount: gate25DroppedCount,
          droppedByReason: gate25DroppedByReason,
          transformedCount: validReferences.length,
          createdExtraCount: 0,
          outputCount: validReferences.length,
          balanceStatus: gate25Balance.status,
          delta: gate25Balance.delta
      };

      // >>> [P1 RESOLVER TRACE INSTRUMENTATION v4 (Two-pass NDJSON stream, I-01 OPT-3 strict opt-in)] <<<
      const enableResolverTraceDump = flags.resolverTraceDump;
      let totalAttempted = 0;
      let resolverTracePass1Ok = false;
      let traceTempPath = '';
      let traceFinalPath = '';
      let traceFinalTmpPath = '';

      if (enableResolverTraceDump) {
          const envTraceDir =
              (process.env.SYNAPSE_RESOLVER_TRACE_DIR && process.env.SYNAPSE_RESOLVER_TRACE_DIR.trim()) ||
              (process.env.SYNAPSE_P2TU_SURGERY_DIR && process.env.SYNAPSE_P2TU_SURGERY_DIR.trim());
          const reportDir = envTraceDir || path.join(os.tmpdir(), 'synapse_report', 'surgery');
          const rawTraceRunId =
              (runContext && typeof runContext.runId === 'string' && runContext.runId.length > 0)
                  ? runContext.runId
                  : (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'));
          const safeTraceRunId = rawTraceRunId.replace(/[^a-zA-Z0-9_-]/g, '_');
          traceTempPath = path.join(reportDir, `05_RESOLVER_TRACE_TEMP.${safeTraceRunId}.ndjson`);
          traceFinalPath = path.join(reportDir, '05_RESOLVER_TRACE.ndjson');
          traceFinalTmpPath = path.join(reportDir, `05_RESOLVER_TRACE.ndjson.${safeTraceRunId}.tmp`);
          let tempStream: fs.WriteStream | null = null;
          const fsCache = new Map<string, boolean>();

          try {
              if (!fs.existsSync(reportDir)) {
                  fs.mkdirSync(reportDir, { recursive: true });
              } else if (!fs.statSync(reportDir).isDirectory()) {
                  throw Object.assign(new Error(`ENOTDIR: not a directory, open '${reportDir}'`), { code: 'ENOTDIR' });
              }
              tempStream = fs.createWriteStream(traceTempPath, { flags: 'w' });
              const tempErr = attachStreamErrorTracker(tempStream);

              for (let i = 0; i < expansionResult.expandedReferences.length; i++) {
                  const ref = expansionResult.expandedReferences[i];
                  totalAttempted++;

                  const isVirtual = ref.targetId.startsWith('ghost://') || ref.targetId.startsWith('external://') || ref.targetId.startsWith('stdlib://');
                  let targetPathExists = false;
                  if (!isVirtual) {
                      if (fsCache.has(ref.targetId)) {
                          targetPathExists = fsCache.get(ref.targetId)!;
                      } else {
                          try {
                              targetPathExists = fs.existsSync(path.join(projectRoot || process.cwd(), ref.targetId));
                          } catch (e) {}
                          fsCache.set(ref.targetId, targetPathExists);
                      }
                  }

                  const outObj = {
                      source: ref.sourceId,
                      rawTarget: ref.originalTarget,
                      normalizedTarget: ref.targetId,
                      resolutionKind: ref.resolutionKind,
                      isGhost: ref.isGhost,
                      targetPathExists,
                      targetNodeExists: nodeIds.has(ref.targetId),
                      resolverMatched: ref.resolutionKind !== 'unresolved'
                  };

                  await writeChunkAndWaitDrainOrError(tempStream, JSON.stringify(outObj) + '\n', tempErr.getError);
                  if (i % 10000 === 0) {
                      await new Promise(resolve => setTimeout(resolve, 0));
                  }
              }

              if (tempErr.getError()) {
                  throw tempErr.getError();
              }
              const wr1 = await endWritableAndWaitFinishThenClose(tempStream);
              if (!wr1.finished || !wr1.closed || wr1.streamError || tempErr.getError()) {
                  throw wr1.streamError || tempErr.getError() || new Error('PASS1_WRITE_STREAM_INCOMPLETE');
              }
              resolverTracePass1Ok = true;
          } catch (e) {
              resolverTracePass1Ok = false;
              const closeRes = await destroyStreamAndWaitClose(tempStream);
              const unlinkRes = safeUnlinkSync(traceTempPath);
              console.error('[RESOLVER_TRACE_TEMP_ERROR]', e, { closeRes, unlinkRes });
          } finally {
              fsCache.clear();
          }
      }
      // >>> [END PASS 1] <<<

      expansionResult.expandedReferences = []; // Free the original huge array to allow GC

      for (const node of validGhostNodes) nodes.push(node);
      for (const n of validGhostNodes) nodeIds.add(n.id);
      
      const usedClusterIds = new Set<string>();
      for (const n of validGhostNodes) {
          if (n.cluster_id) usedClusterIds.add(n.cluster_id);
      }
      usedClusterIds.add('cluster_ghosts');
      usedClusterIds.add('sys_cluster_reserved');
      usedClusterIds.add('doc_shelf');
      
      const validGhostClusters = expansionResult.ghostClusters.filter(c => usedClusterIds.has(c.id));
      for (const cluster of validGhostClusters) clusters.push(cluster);
      for (const c of validGhostClusters) clusterIds.add(c.id);

      console.log('[AFTER_GHOST_FILTER]', {
        ghostNodes: validGhostNodes.length,
        references: validReferences.length,
        ghostClusters: validGhostClusters.length
      });

      console.log('[BEFORE_CLUSTER_BUILD]', {
        nodeCount: nodes.length,
        ghostCount: validGhostNodes.length,
        clusterCount: clusters.length
      });

      // [P2-TU Rev.18] Record VALID_REFS_LEDGER.ndjson right BEFORE EdgeBuilder.build(validReferences) (Opt-in via SYNAPSE_P2TU_AUDIT_DUMP=1)
      const ledgerCountByEdgeKey = new Map<string, number>();
      const validRefsInputCount = validReferences.length;
      let ledgerRowCount = 0;
      let failedPreMapGuardCount = 0;
      let weakMapMissCount = 0;
      const effectiveRunId = (runContext && runContext.runId) || 'NO_RUN_CONTEXT';
      const effectiveOverlap = Boolean(runContext && runContext.concurrentOverlapDetected);
      const ledgerPath = path.join(p2tuReportDir, 'VALID_REFS_LEDGER.ndjson');
      let weakMapOkForProj = rejoinReport.rejoinStatus === 'GHOST_EXPANDER_REJOIN_VERIFIED';
      if (enableProjection && !enableP2tuAuditDump && weakMapOkForProj) {
        for (let i = 0; i < validReferences.length; i++) {
          if (effectiveCallOnlyMeta && mapEdgeTypeFromBuilder(validReferences[i].referenceType) !== 'CALL') {
            continue;
          }
          if (!originMetaByExpandedRef.has(validReferences[i])) {
            weakMapMissCount++;
            weakMapOkForProj = false;
            rejoinReport.rejoinStatus = 'GHOST_EXPANDER_REJOIN_UNVERIFIED';
            if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `WEAKMAP_MISS@${i}`;
          }
        }
      }
      // [Wave B Point 2] In-memory 2-Pass R3 classification BEFORE EdgeBuilder.build() destroys validReferences
      let projLedgerByKey: Map<string, LedgerEdgeAccumulator> | null = null;
      const projRawCounters = enableProjection ? createEmptyRawRowCounters() : null;
      let edgeBuilderResult!: EdgeBuilderResult;
      let projectionIndex: ReturnType<typeof finalizeProjectionIndex> | null = null;
      try {
      if (enableProjection && capturedStaticIndex && projRawCounters) {
        const projOriginFreq = new Map<string, number>();
        projLedgerByKey = new Map<string, LedgerEdgeAccumulator>();
        try {
          for (let i = 0; i < validReferences.length; i++) {
            const ref: any = validReferences[i];
            if (!ref || !ref.sourceId || !ref.targetId) continue;
            if (effectiveCallOnlyMeta && mapEdgeTypeFromBuilder(ref.referenceType) !== 'CALL') continue;
            const hasBound = originMetaByExpandedRef.has(ref);
            const boundAndSafe = Boolean(weakMapOkForProj && !effectiveOverlap && hasBound);
            const meta = boundAndSafe ? originMetaByExpandedRef.get(ref) : null;
            if (boundAndSafe && meta && meta.deliveryKind === 'NEWLY_GENERATED_IN_RUN' && typeof meta.originRefId === 'string' && meta.originRefId.length > 0) {
              projOriginFreq.set(meta.originRefId, (projOriginFreq.get(meta.originRefId) || 0) + 1);
            }
          }
          const projCtx = {
            summaryAudit: {
              concurrentOverlapDetected: effectiveOverlap,
              rejoinReport: { ...rejoinReport, weakMapMissCount }
            },
            globalOriginRefFreq: projOriginFreq,
            staticIndex: capturedStaticIndex
          };
          for (let i = 0; i < validReferences.length; i++) {
            const ref: any = validReferences[i];
            if (!ref || !ref.sourceId || !ref.targetId) continue;
            const mappedType = mapEdgeTypeFromBuilder(ref.referenceType);
            if (effectiveCallOnlyMeta && mappedType !== 'CALL') {
              if (mappedType) {
                if (mappedType === 'INCLUDE') projRawCounters.rawIncludeRowCount++;
                else projRawCounters.rawOtherRowCount++;
              }
              continue;
            }
            const edgeKey = `${ref.sourceId}::${ref.targetId}::${mappedType}`;
            const isCppSource = /\.(c|h|cpp|hpp|cc|cxx|hh|hxx|inl|inc)$/i.test(ref.sourceId || '');
            const hasBound = originMetaByExpandedRef.has(ref);
            const boundAndSafe = Boolean(weakMapOkForProj && !effectiveOverlap && hasBound);
            const meta = boundAndSafe ? originMetaByExpandedRef.get(ref) : null;
            const deliveryKind = meta ? meta.deliveryKind : 'ORIGIN_REF_ID_ABSENT';
            const emittedOriginId = (boundAndSafe && deliveryKind === 'NEWLY_GENERATED_IN_RUN' && meta && meta.originRefId)
              ? meta.originRefId
              : null;
            const row = {
              from: ref.sourceId,
              to: ref.targetId,
              observedMappedEdgeType: mappedType,
              observedEdgeKey: edgeKey,
              passedPreMapGuard: true,
              passedGhostFilter: true,
              passedToEdgeBuilder: true,
              originRefId: emittedOriginId,
              deliveryKind,
              isCppSource,
              weakMapBound: boundAndSafe,
              resolutionKind: meta ? meta.resolutionKind : (ref.resolutionKind ?? null),
              callSiteEvidenceStatus: meta ? meta.callSiteEvidenceStatus : 'CALLSITE_EVIDENCE_MISSING',
              csCount: meta ? meta.csCount : null,
              csTupleLayoutOk: meta ? meta.csTupleLayoutOk : false,
              allCallSitesVerifiedExec: meta ? meta.allCallSitesVerifiedExec : null,
              rawProvenance: meta ? meta.rawProvenance : null,
              sourceParseStatus: meta ? meta.sourceParseStatus : null,
              resolutionSource: meta ? meta.resolutionSource : null,
              targetDefTag: meta ? meta.targetDefTag : null,
              globalCandidateCount: meta ? meta.globalCandidateCount : 0,
              winnerUniquenessMode: meta ? meta.winnerUniquenessMode : 'NONE',
              isUniqueWinner: meta ? meta.isUniqueWinner : false,
              passedL2Hdr1: meta ? meta.passedL2Hdr1 : false,
              targetWeakAliasStatus: meta ? meta.targetWeakAliasStatus : 'NONE',
              targetWeakAliasEvidence: meta ? (meta.targetWeakAliasEvidence ?? null) : null,
              targetDefConditionality: meta ? meta.targetDefConditionality : null,
              targetDefCondReason: meta ? (meta.targetDefCondReason ?? null) : null,
              staticEdgeKey: meta ? meta.staticEdgeKey : null,
              staticEdgeKeyStatus: meta ? meta.staticEdgeKeyStatus : null,
              staticCandEventId: meta ? meta.staticCandEventId : null,
              staticValidBuckets: meta ? meta.staticValidBuckets : null
            };
            aggregateLedgerRow(projLedgerByKey, row, projCtx, undefined, projRawCounters);
          }
        } finally {
          projOriginFreq.clear();
          capturedStaticIndex.byCompositeKey.clear();
        }
      }
      if (enableP2tuAuditDump) {
        let weakMapOkSoFar = rejoinReport.rejoinStatus === 'GHOST_EXPANDER_REJOIN_VERIFIED';
        if (weakMapOkSoFar) {
          for (let i = 0; i < validReferences.length; i++) {
            if (!originMetaByExpandedRef.has(validReferences[i])) {
              weakMapMissCount++;
              weakMapOkSoFar = false;
              rejoinReport.rejoinStatus = 'GHOST_EXPANDER_REJOIN_UNVERIFIED';
              if (!rejoinReport.firstMismatch) rejoinReport.firstMismatch = `WEAKMAP_MISS@${i}`;
            }
          }
        }
        const fd = fs.openSync(ledgerPath, 'w');
        try {
        let chunk = '';
        const flushChunk = () => {
          if (chunk.length > 0) {
            fs.writeSync(fd, chunk);
            chunk = '';
          }
        };
        for (let i = 0; i < validReferences.length; i++) {
          const ref: any = validReferences[i];
          const mappedType = mapEdgeTypeFromBuilder(ref.referenceType);
          const edgeKey = `${ref.sourceId}::${ref.targetId}::${mappedType}`;
          const preMapOk = Boolean(ref && ref.sourceId && ref.targetId);
          if (!preMapOk) failedPreMapGuardCount++;

          const isCppSource = /\.(c|h|cpp|hpp|cc|cxx|hh|hxx|inl|inc)$/i.test(ref.sourceId || '');
          const hasBound = originMetaByExpandedRef.has(ref);
          const boundAndSafe = Boolean(weakMapOkSoFar && !effectiveOverlap && hasBound);
          const meta = boundAndSafe ? originMetaByExpandedRef.get(ref) : null;

          const deliveryKind = meta ? meta.deliveryKind : 'ORIGIN_REF_ID_ABSENT';
          const emittedOriginId = (boundAndSafe && deliveryKind === 'NEWLY_GENERATED_IN_RUN' && meta && meta.originRefId)
            ? meta.originRefId
            : null;

          ledgerCountByEdgeKey.set(edgeKey, (ledgerCountByEdgeKey.get(edgeKey) || 0) + 1);
          ledgerRowCount++;
          chunk += JSON.stringify({
            runLocalRefId: `${effectiveRunId}::validRef#${i}`,
            rawReferenceType: ref.referenceType,
            observedMappedEdgeType: mappedType,
            from: ref.sourceId,
            to: ref.targetId,
            originalTarget: ref.originalTarget,
            observedEdgeKey: edgeKey,
            passedPreMapGuard: preMapOk,
            passedGhostFilter: true,
            passedToEdgeBuilder: true,
            originRefId: emittedOriginId,
            deliveryKind,
            isCppSource,
            weakMapBound: boundAndSafe,
            resolutionKind: meta ? meta.resolutionKind : (ref.resolutionKind ?? null),
            callSiteEvidenceStatus: meta ? meta.callSiteEvidenceStatus : 'CALLSITE_EVIDENCE_MISSING',
            csCount: meta ? meta.csCount : null,
            csTupleLayoutOk: meta ? meta.csTupleLayoutOk : false,
            allCallSitesVerifiedExec: meta ? meta.allCallSitesVerifiedExec : null,
            rawProvenance: meta ? meta.rawProvenance : null,
            sourceParseStatus: meta ? meta.sourceParseStatus : null,
            resolutionSource: meta ? meta.resolutionSource : null,
            targetDefTag: meta ? meta.targetDefTag : null,
            globalCandidateCount: meta ? meta.globalCandidateCount : 0,
            winnerUniquenessMode: meta ? meta.winnerUniquenessMode : 'NONE',
            isUniqueWinner: meta ? meta.isUniqueWinner : false,
            passedL2Hdr1: meta ? meta.passedL2Hdr1 : false,
            targetWeakAliasStatus: meta ? meta.targetWeakAliasStatus : 'NONE',
            targetWeakAliasEvidence: meta ? meta.targetWeakAliasEvidence : null,
            targetDefConditionality: meta ? meta.targetDefConditionality : null,
            targetDefCondReason: meta ? meta.targetDefCondReason : null,
            staticEdgeKey: meta ? meta.staticEdgeKey : null,
            staticEdgeKeyStatus: meta ? meta.staticEdgeKeyStatus : null,
            staticCandEventId: meta ? meta.staticCandEventId : null,
            staticValidBuckets: meta ? meta.staticValidBuckets : null
          }) + '\n';
          if (chunk.length >= 65536) flushChunk();
        }
        flushChunk();
        } finally {
          fs.closeSync(fd);
        }
      }

      // [v0.3.32.5] Edge Materialization (Extracted to EdgeBuilder)
      console.time('[PIPELINE] edgeBuilder');
      edgeBuilderResult = await EdgeBuilder.build(validReferences, realNodeMap);
      console.timeEnd('[PIPELINE] edgeBuilder');

      // [Wave B Point 3] Finalize Projection Index and enforce all 5 session registration gates
      if (enableProjection && projLedgerByKey && projRawCounters) {
        const streamingPruneCount = (edgeBuilderResult as any)?.accounting?.streamingPruneCount;
        projectionIndex = finalizeProjectionIndex(
          { edges: edgeBuilderResult.edges },
          projLedgerByKey,
          { streamingPruneCount, rawCounters: projRawCounters }
        );
      }
      } finally {
        if (projLedgerByKey) {
          projLedgerByKey.clear();
        }
      }
      if (enableProjection && projectionIndex) {
        const popCheck = validateProjectionPopulation({ edges: edgeBuilderResult.edges }, projectionIndex);
        const gate1_ebOk = Array.isArray(edgeBuilderResult.edges);
        const gate2_popOk = popCheck.gate2Ok === true;
        const gate3_weightOk = (
          popCheck.gate3Ok === true &&
          projectionIndex.preFilterAudit.gate3WeightStatus === 'PASS'
        );
        const gate4_noOverlap = !effectiveOverlap;
        const gate5_structOk = isValidProjectionIndexStructure(projectionIndex);
        if (projectRoot && gate1_ebOk && gate2_popOk && gate3_weightOk && gate4_noOverlap && gate5_structOk) {
          ReportProjectionSessionStore.register(projectRoot, {
            pipelineRunId: effectiveRunId,
            projectRoot: path.resolve(projectRoot),
            projectionIndex,
            createdAt: Date.now()
          });
        } else if (projectRoot) {
          let reasonCode: ProjectionFailureCode = 'INDEX_NOT_BUILT';
          if (!gate1_ebOk) {
            reasonCode = 'EDGE_BUILDER_FAILED';
          } else if (!gate4_noOverlap) {
            reasonCode = 'CONCURRENT_OVERLAP';
          } else if (!gate5_structOk) {
            reasonCode = 'INVALID_PROJECTION_INDEX_STRUCTURE';
          } else if (!gate2_popOk || !gate3_weightOk) {
            reasonCode = (popCheck.reason as ProjectionFailureCode) || projectionIndex.preFilterAudit.gate3ReasonCode || 'POPULATION_INCLUSION_VIOLATION';
          }
          ReportProjectionSessionStore.recordFailure(projectRoot, {
            reasonCode,
            detail: `gate1=${gate1_ebOk},gate2=${gate2_popOk},gate3=${gate3_weightOk},gate4=${gate4_noOverlap},gate5=${gate5_structOk}`,
            pipelineRunId: effectiveRunId,
            recordedAt: Date.now()
          });
        }
      }

      if (enableP2tuAuditDump) {
        const runtimeWeightByEdgeKey = new Map<string, number>();
        for (const e of edgeBuilderResult.edges) {
          runtimeWeightByEdgeKey.set(`${e.from}::${e.to}::${e.type}`, typeof e.weight === 'number' ? e.weight : 1);
        }
        const ebAcc: any = edgeBuilderResult.accounting || {};
        const check1_countEq = (ledgerRowCount === validRefsInputCount && validRefsInputCount === ebAcc.rawCandidates);
        const check2_preMapZero = (ebAcc.preMapRejectedCount === 0 && failedPreMapGuardCount === 0);
        const check3_processedEq = (ebAcc.mapProcessedCount === validRefsInputCount && ((ebAcc.mapInsertEvents || 0) + (ebAcc.dedupMergedEvents || 0)) === validRefsInputCount);
        const check4_noEvict = (ebAcc.streamingEvictedEdgeRecords === 0 && ebAcc.finalCapEvictedEdgeRecords === 0);
        let check5_keyAndWeightEq = (ledgerCountByEdgeKey.size === runtimeWeightByEdgeKey.size);
        let keyWeightMismatches = 0;
        const mismatchSamples: any[] = [];
        const byType: Record<string, any> = Object.create(null);
        const ensureTypeBucket = (t: string) => {
          if (!byType[t]) {
            byType[t] = {
              ledgerUniqueKeys: 0,
              ledgerTotalWeight: 0,
              runtimeUniqueKeys: 0,
              runtimeTotalWeight: 0,
              missingInRuntime: 0,
              missingInLedger: 0,
              weightMismatches: 0,
              evictedEdgeRecords: 0,
              check4_noEvict: true,
              check5_keyAndWeightEq: true,
              status: 'CONSERVATION_VERIFIED'
            };
          }
          return byType[t];
        };
        for (const t of ['CALL', 'INCLUDE', 'REFERENCE', 'DB_QUERY']) ensureTypeBucket(t);
        const sumEvictByType = (summary: any, edgeType: string): number => {
          const byTarget = summary?.byTypeAndTarget?.[edgeType];
          if (!byTarget) return 0;
          let total = 0;
          for (const rec of Object.values(byTarget) as any[]) {
            total += (rec && typeof rec.edgeRecordCount === 'number') ? rec.edgeRecordCount : 0;
          }
          return total;
        };
        for (const [ek, cnt] of ledgerCountByEdgeKey.entries()) {
          const sep = ek.lastIndexOf('::');
          const et = sep >= 0 ? ek.slice(sep + 2) : 'OTHER';
          const tb = ensureTypeBucket(et);
          tb.ledgerUniqueKeys++;
          tb.ledgerTotalWeight += cnt;
          const rw = runtimeWeightByEdgeKey.get(ek);
          if (rw !== cnt) {
            check5_keyAndWeightEq = false;
            keyWeightMismatches++;
            if (rw === undefined) tb.missingInRuntime++;
            else tb.weightMismatches++;
            if (mismatchSamples.length < 10) mismatchSamples.push({ edgeKey: ek, edgeType: et, ledgerCount: cnt, runtimeWeight: rw });
          }
        }
        for (const [ek, rw] of runtimeWeightByEdgeKey.entries()) {
          const sep = ek.lastIndexOf('::');
          const et = sep >= 0 ? ek.slice(sep + 2) : 'OTHER';
          const tb = ensureTypeBucket(et);
          tb.runtimeUniqueKeys++;
          tb.runtimeTotalWeight += rw;
          if (!ledgerCountByEdgeKey.has(ek)) {
            check5_keyAndWeightEq = false;
            keyWeightMismatches++;
            tb.missingInLedger++;
            if (mismatchSamples.length < 10) mismatchSamples.push({ edgeKey: ek, edgeType: et, ledgerCount: 0, runtimeWeight: rw });
          }
        }
        for (const et of Object.keys(byType)) {
          const tb = byType[et];
          tb.evictedEdgeRecords = sumEvictByType(ebAcc.streamingEvictedSummary, et) + sumEvictByType(ebAcc.finalCapEvictedSummary, et);
          tb.check4_noEvict = (tb.evictedEdgeRecords === 0);
          tb.check5_keyAndWeightEq = (tb.missingInRuntime === 0 && tb.missingInLedger === 0 && tb.weightMismatches === 0 && tb.ledgerUniqueKeys === tb.runtimeUniqueKeys);
          tb.status = (check1_countEq && check2_preMapZero && check3_processedEq && tb.check4_noEvict && tb.check5_keyAndWeightEq)
            ? 'CONSERVATION_VERIFIED'
            : 'EDGEBUILDER_PER_RECORD_UNVERIFIED';
        }
        const conservationVerified = Boolean(check1_countEq && check2_preMapZero && check3_processedEq && check4_noEvict && check5_keyAndWeightEq);

        const runtimeWeightsNdjsonPath = path.join(p2tuReportDir, 'P2TU_RUNTIME_WEIGHTS.ndjson');
        const p2tuTelemetrySnap = typeof symIdx.getP2tuTelemetry === 'function' ? symIdx.getP2tuTelemetry() : null;
        const p2tuRuntimeAudit = {
          runId: effectiveRunId,
          concurrentOverlapDetected: effectiveOverlap,
          canonicalMismatchCount: runContext ? (runContext.canonicalMismatchCount || 0) : null,
          rejoinReport: { ...rejoinReport, weakMapMissCount },
          validRefsLedger: {
            path: ledgerPath,
            ledgerRowCount,
            validRefsInputCount,
            uniqueEdgeKeys: ledgerCountByEdgeKey.size,
            failedPreMapGuardCount
          },
          runtimeWeightsNdjsonPath,
          resolvedStaticNdjsonPath: path.join(p2tuReportDir, 'P2TU_RESOLVED_STATIC_EDGES.ndjson'),
          conservationChecks: {
            status: conservationVerified ? 'CONSERVATION_VERIFIED' : 'EDGEBUILDER_PER_RECORD_UNVERIFIED',
            check1_countEq,
            check2_preMapZero,
            check3_processedEq,
            check4_noEvict,
            check5_keyAndWeightEq,
            keyWeightMismatches,
            mismatchSamples,
            byEdgeType: byType
          },
          symbolIndexP2tuTelemetry: p2tuTelemetrySnap,
          resolvedStaticWinningEdgesCount: p2tuTelemetrySnap ? (p2tuTelemetrySnap.resolvedStaticWinningEdgesCount || 0) : 0
        };
        try {
          fs.writeFileSync(path.join(p2tuReportDir, 'P2TU_REJOIN_AND_LEDGER_SUMMARY.json'), JSON.stringify(p2tuRuntimeAudit, null, 2));
          let wFd: number | null = null;
          try {
            fs.mkdirSync(path.dirname(runtimeWeightsNdjsonPath), { recursive: true });
            wFd = fs.openSync(runtimeWeightsNdjsonPath, 'w');
            let wBuf = '';
            for (const [ek, rw] of runtimeWeightByEdgeKey.entries()) {
              wBuf += JSON.stringify({ edgeKey: ek, runtimeWeight: rw }) + '\n';
              if (wBuf.length >= 65536) {
                fs.writeSync(wFd, wBuf);
                wBuf = '';
              }
            }
            if (wBuf.length > 0) {
              fs.writeSync(wFd, wBuf);
              wBuf = '';
            }
          } finally {
            if (wFd !== null) {
              try { fs.closeSync(wFd); } catch {}
            }
          }
        } catch (err) {
          console.error('[P2TU_AUDIT_WRITE_ERR]', err);
        }
        ledgerCountByEdgeKey.clear();
        runtimeWeightByEdgeKey.clear();
        (global as any).__SYNAPSE_P2TU_AUDIT__ = p2tuRuntimeAudit;
      }
      for (const edge of edgeBuilderResult.edges) edges.push(edge);
      
      // --- PROVENANCE AUDIT: EDGE_BUILDER ---
      const edgeProvStats: Record<string, number> = {};
      edgeBuilderResult.edges.forEach(e => {
          const p = e.provenance || 'UNDEFINED';
          edgeProvStats[p] = (edgeProvStats[p] || 0) + 1;
      });
      Logger.info(`[PROVENANCE_AUDIT] [EDGE_BUILDER] Total Edges: ${edgeBuilderResult.edges.length} | Stats: ${JSON.stringify(edgeProvStats)}`);
      // --------------------------------------

      // >>> [PASS 2: Add edgeCreated and write final NDJSON (I-01 OPT-3 strict opt-in + fail-clean)] <<<
      if (enableResolverTraceDump && resolverTracePass1Ok && fs.existsSync(traceTempPath)) {
          const actualEdgeSet = new Set<string>();
          let readStream: fs.ReadStream | null = null;
          let rl: any = null;
          let finalStream: fs.WriteStream | null = null;
          try {
              for (const edge of edgeBuilderResult.edges) {
                  actualEdgeSet.add(`${edge.from}::${edge.to}`); // Note: EdgeBuilder uses `from` and `to`
              }

              finalStream = fs.createWriteStream(traceFinalTmpPath, { flags: 'w' });
              const finalErr = attachStreamErrorTracker(finalStream);
              const readline = require('readline');
              readStream = fs.createReadStream(traceTempPath);
              const readErr = attachStreamErrorTracker(readStream);
              rl = readline.createInterface({
                  input: readStream,
                  crlfDelay: Infinity
              });

              let traceCount = 0;
              let skippedCount = 0;
              const maxTraces = 2000000; // Increased cap for Chromium

              for await (const line of rl) {
                  if (!line.trim()) continue;
                  if (traceCount >= maxTraces) {
                      skippedCount++;
                      continue;
                  }

                  const item = JSON.parse(line);
                  // EdgeBuilder uses from and to for edges, so we match source::target
                  const edgeCreated = actualEdgeSet.has(`${item.source}::${item.normalizedTarget}`);
                  item.edgeCreated = edgeCreated;

                  await writeChunkAndWaitDrainOrError(finalStream, JSON.stringify(item) + '\n', finalErr.getError);
                  traceCount++;
              }

              await writeChunkAndWaitDrainOrError(
                  finalStream,
                  JSON.stringify({
                      _metadata: {
                          totalAttempted,
                          totalRecorded: traceCount,
                          totalSkipped: skippedCount,
                          capReached: skippedCount > 0,
                          limitations: "edgeCreated is based on final surviving edges from EdgeBuilder."
                      }
                  }) + '\n',
                  finalErr.getError
              );

              if (finalErr.getError()) {
                  throw finalErr.getError();
              }
              if (readErr.getError()) {
                  throw readErr.getError();
              }
              const wr2 = await endWritableAndWaitFinishThenClose(finalStream);
              rl.close();
              const rdClose = await destroyStreamAndWaitClose(readStream);
              if (!wr2.finished || !wr2.closed || wr2.streamError || finalErr.getError()) {
                  throw wr2.streamError || finalErr.getError() || new Error('PASS2_WRITE_STREAM_INCOMPLETE');
              }
              if (!rdClose.closed || rdClose.streamError || readErr.getError()) {
                  throw rdClose.streamError || readErr.getError() || new Error('PASS2_READ_STREAM_INCOMPLETE');
              }

              fs.renameSync(traceFinalTmpPath, traceFinalPath);
              safeUnlinkSync(traceTempPath);
          } catch (e) {
              if (rl) {
                  try { rl.close(); } catch {}
              }
              const rdClose = await destroyStreamAndWaitClose(readStream);
              const wrClose = await destroyStreamAndWaitClose(finalStream);
              actualEdgeSet.clear();
              const unlinkTmp = safeUnlinkSync(traceFinalTmpPath);
              const unlinkTemp = safeUnlinkSync(traceTempPath);
              console.error('[RESOLVER_TRACE_FINAL_ERROR]', e, { rdClose, wrClose, unlinkTmp, unlinkTemp });
          } finally {
              actualEdgeSet.clear();
          }
      }
      // >>> [END INSTRUMENTATION] <<<

      // Update pipeline diagnostics
      for (const [mappedType, count] of edgeBuilderResult.edgeTypeCount.entries()) {
        edgeTypeCount.set(mappedType, (edgeTypeCount.get(mappedType) || 0) + count);
      }
      console.log('[EDGE_TYPE_BREAKDOWN]', Object.fromEntries(edgeTypeCount));
    let analysis: GraphAnalysis;
    if (SKIP_ANALYSIS) {
      console.log('[BOOTSTRAP] Analysis disabled - skip analyzeGraph()');
      analysis = {
        degreeMap: new Map(),
        clusterTraffic: new Map(),
        interClusterTraffic: new Map(),
        ghostImpactTraffic: new Map(),
        directionalClusterTraffic: new Map(),
        continentTraffic: new Map(),
        interContinentTraffic: new Map(),
        clusterSizes: {},
        continentInfo: new Map(),
        stats: { internalEdges: 0, externalEdges: 0, ghostNodes: 0, ghostEdges: 0, ghostRatio: 0 },
        assemblyAudit: []
      };
    } else {
      console.time('[PIPELINE] graphAnalyzer');
      analysis = analyzeGraph({ nodes, edges, clusterIds, nodeIds });
      console.timeEnd('[PIPELINE] graphAnalyzer');
    }
    
    // [P0 진단] DataPipeline 첫 번째 analyzeGraph 결과 확인
    console.log('[PIPELINE_ASSEMBLY_AUDIT]', {
        assemblyAuditLength: analysis.assemblyAudit?.length ?? -1
    });
    
    const nodeMap = new Map<string, Node>(nodes.map(n => [n.id, n]));

    const context: DiagnosticContext = {
        nodeCount: nodes.length,
        edgeCount: edges.length,
        edgeTypeCount,
        nodeMap
    };

    diagnosticOutput += generateDiagnosticReport(analysis, context);

    const layoutInput: LayoutInput = { nodes, clusters, analysis };
    
    // ==========================================
    // [USER PROBE #1: ORPHAN NODES]
    // ==========================================
    const clusterIdSet = new Set(clusters.map(c => c.id));
    const orphanNodes = nodes.filter(node =>
        !node.cluster_id || !clusterIdSet.has(node.cluster_id)
    );
    console.log('[ORPHAN_NODES]', {
        count: orphanNodes.length,
        sample: orphanNodes.slice(0,20).map(n => ({
            id: n.id,
            cluster_id: n.cluster_id
        }))
    });

    // ==========================================
    // [USER PROBE #2: EMPTY_CLUSTER_VERIFY]
    // ==========================================
    const nodeCountByCluster = new Map<string, number>();
    for (const n of nodes) {
        const cid = n.cluster_id || n.data?.cluster_id;
        if (cid) nodeCountByCluster.set(cid, (nodeCountByCluster.get(cid) || 0) + 1);
    }
    const emptyClustersCount = clusters.filter(c =>
        (nodeCountByCluster.get(c.id) || 0) === 0
    );
    
    const suspiciousClusters = emptyClustersCount.slice(0, 20);
    for (const cluster of suspiciousClusters) {
        console.log('[EMPTY_CLUSTER_VERIFY]', {
            cluster: cluster.id,
            actualNodes: nodeCountByCluster.get(cluster.id) || 0,
            childClusterCount: clusters.filter(c => c.parent_id === cluster.id).length
        });
    }
    
    console.log('[LAYOUT_INPUT]', {
        clusterCount: clusters.length,
        emptyClusters: emptyClustersCount.length
    });

    /* [USER PROBE #3: GHOST_SAMPLE] — removed for performance */

    // ==========================================


    // ==========================================
    // [SINGLE NODE CLUSTER COLLAPSE]
    // ==========================================

    // [v0.3.34.15 P0.1] Pre-Normalize: Collapse 전에 nodeCount를 미리 계산
    // Promotion 판단 로직이 undefined를 보지 않도록 함
    {
        const preCountMap = new Map<string, number>();
        for (const n of nodes) {
            if (n.cluster_id) {
                preCountMap.set(n.cluster_id, (preCountMap.get(n.cluster_id) || 0) + 1);
            }
        }
        for (const c of clusters) {
            c.nodeCount = preCountMap.get(c.id) || 0;
        }
    }

    let collapseCount = 0;
    let chainCount = 0;
    let collapseChanged = true;
    console.time('[PIPELINE] clusterCollapse');
    
    // O(1) Lookups for collapse loop
    const clusterMap = new Map<string, Cluster>();
    for (const c of clusters) clusterMap.set(c.id, c);
    
    const myNodesMap = new Map<string, Node[]>();
    for (const n of nodes) {
        const cid = n.cluster_id || (n.data && n.data.cluster_id);
        if (cid) {
            if (!myNodesMap.has(cid)) myNodesMap.set(cid, []);
            myNodesMap.get(cid)!.push(n);
        }
    }

    while(collapseChanged) {
        collapseChanged = false;
        
        const parentToChildren = new Map<string, Cluster[]>();
        for (const child of clusters) {
            if (child.parent_id) {
                if (!parentToChildren.has(child.parent_id)) parentToChildren.set(child.parent_id, []);
                parentToChildren.get(child.parent_id)!.push(child);
            }
        }
        
        for (let i = clusters.length - 1; i >= 0; i--) {
            const c = clusters[i];
            if (c.id === 'cluster_ghosts' || c.id === 'sys_cluster_reserved' || c.id === 'folder_root') continue;
            
            const childClusters = parentToChildren.get(c.id) || [];
            const myNodes = myNodesMap.get(c.id) || [];
            
            // Calculate cluster depth
            let depth = 1;
            let currentForDepth = c;
            while (currentForDepth.parent_id) {
                depth++;
                const parent = clusterMap.get(currentForDepth.parent_id);
                if (!parent) break;
                currentForDepth = parent;
            }
            
            // 0. Force Compression (Depth > 5)
            if (depth > 5) {
                const parentId = c.parent_id;
                if (parentId) {
                    if (!myNodesMap.has(parentId)) myNodesMap.set(parentId, []);
                    const parentNodes = myNodesMap.get(parentId)!;
                    
                    myNodes.forEach(n => {
                        n.cluster_id = parentId;
                        if (n.data) n.data.cluster_id = parentId;
                        parentNodes.push(n);
                    });
                    myNodesMap.set(c.id, []);
                    
                    childClusters.forEach(child => {
                        child.parent_id = parentId;
                        if (!parentToChildren.has(parentId)) parentToChildren.set(parentId, []);
                        parentToChildren.get(parentId)!.push(child);
                    });
                    parentToChildren.set(c.id, []);
                    // Remove deleted cluster from parent's children list
                    const parentSiblings = parentToChildren.get(parentId);
                    if (parentSiblings) {
                        const idx2 = parentSiblings.indexOf(c);
                        if (idx2 !== -1) parentSiblings.splice(idx2, 1);
                    }
                    
                    clusters.splice(i, 1);
                    clusterMap.delete(c.id);
                    collapseCount++;
                    collapseChanged = true;
                    continue;
                }
            }
            
            // 1. Aggressive Branch Promotion (nodeCount <= 2)
            if (myNodes.length <= 2) {
                const parentId = c.parent_id;
                if (parentId) {
                    if (!myNodesMap.has(parentId)) myNodesMap.set(parentId, []);
                    const parentNodes = myNodesMap.get(parentId)!;
                    
                    myNodes.forEach(n => {
                        n.cluster_id = parentId;
                        if (n.data) n.data.cluster_id = parentId;
                        parentNodes.push(n);
                    });
                    myNodesMap.set(c.id, []);
                    
                    childClusters.forEach(child => {
                        child.parent_id = parentId;
                        const myName = c.label.replace('📂 ', '').replace(/\[.*\]\s*/, '');
                        if (!child.label.includes(myName + '/')) {
                            child.label = child.label.replace('📂 ', `📂 ${myName}/`);
                        }
                        if (!parentToChildren.has(parentId)) parentToChildren.set(parentId, []);
                        parentToChildren.get(parentId)!.push(child);
                    });
                    parentToChildren.set(c.id, []);
                    // Remove deleted cluster from parent's children list
                    const parentSiblings = parentToChildren.get(parentId);
                    if (parentSiblings) {
                        const idx2 = parentSiblings.indexOf(c);
                        if (idx2 !== -1) parentSiblings.splice(idx2, 1);
                    }
                    
                    clusters.splice(i, 1);
                    clusterMap.delete(c.id);
                    collapseCount++;
                    collapseChanged = true;
                    continue;
                }
            }

            // [v0.3.34.15] Promotion Lifecycle Invariant Check (노이즈 억제: collapse 중 nodeCount는 의도적으로 stale)
            // console.error 제거 - 수백 건 spam이 발생하여 성능 저하 유발
            
            // 2. Chain Compression (childClusterCount === 1)
            if (childClusters.length === 1) {
                if (myNodes.length <= 5) {
                    const child = childClusters[0];
                    const parentId = c.parent_id;
                    
                    if (!myNodesMap.has(child.id)) myNodesMap.set(child.id, []);
                    const childNodes = myNodesMap.get(child.id)!;
                    
                    myNodes.forEach(n => {
                        n.cluster_id = child.id;
                        if (n.data) n.data.cluster_id = child.id;
                        childNodes.push(n);
                    });
                    myNodesMap.set(c.id, []);
                    
                    child.parent_id = parentId;
                    if (parentId) {
                        if (!parentToChildren.has(parentId)) parentToChildren.set(parentId, []);
                        parentToChildren.get(parentId)!.push(child);
                        // Remove deleted cluster from parent's children list
                        const parentSiblings = parentToChildren.get(parentId);
                        if (parentSiblings) {
                            const idx2 = parentSiblings.indexOf(c);
                            if (idx2 !== -1) parentSiblings.splice(idx2, 1);
                        }
                    }
                    parentToChildren.set(c.id, []);
                    
                    const myName = c.label.replace('📂 ', '').replace(/\[.*\]\s*/, '');
                    if (!child.label.includes(myName + '/')) {
                        child.label = child.label.replace('📂 ', `📂 ${myName}/`);
                    }
                    
                    clusters.splice(i, 1);
                    clusterMap.delete(c.id);
                    chainCount++;
                    collapseChanged = true;
                    continue;
                }
            }
        }
    }
    console.timeEnd('[PIPELINE] clusterCollapse');
    console.log(`[CLUSTER_COLLAPSE] Aggressively Absorbed ${collapseCount} clusters, Compressed ${chainCount} chains`);

    // [v0.3.34.15 P0] Cluster Single Source of Truth Normalization
    // O(n)으로 clusterNodeMap을 한 번만 구축한 뒤 재사용
    const clusterNodeMap = new Map<string, Node[]>();
    for (const n of nodes) {
        const cid = n.cluster_id;
        if (!cid) continue;
        if (!clusterNodeMap.has(cid)) clusterNodeMap.set(cid, []);
        clusterNodeMap.get(cid)!.push(n);
    }

    let normalizeCount = 0;
    for (const c of clusters) {
        const actualNodes = clusterNodeMap.get(c.id) || [];
        const computed = actualNodes.length;

        if (c.nodeCount !== computed) {
            console.log(`[CLUSTER_NORMALIZE] ${c.id} ${c.nodeCount} -> ${computed}`);
            normalizeCount++;
        }

        c.nodeCount = computed;
        if (Array.isArray(c.nodes)) {
            c.nodes = actualNodes.map(n => n.id);
        }
    }
    if (normalizeCount > 0) {
        console.log(`[CLUSTER_NORMALIZE_SUMMARY] fixed=${normalizeCount}`);
    }

    console.time('[PIPELINE] layout');
    const nonEmpty = clusters.filter(c => (c.nodes?.length || 0) > 0 || (c.children?.length || 0) > 0);
    console.log('[LAYOUT_PRE]', { total: clusters.length, nonEmpty: nonEmpty.length, sample: nonEmpty.slice(0,5).map(c => c.id) });
    const layoutResult = applyLayout(layoutInput);
    console.timeEnd('[PIPELINE] layout');

    const activeClusters = layoutResult.activeClusters;

    // [v0.3.33 Phase B] Backend coordinate provenance
    { let mnY=Infinity,mxY=-Infinity; for(const n of nodes){const y=n.position?.y;if(typeof y==='number'&&Number.isFinite(y)){if(y<mnY)mnY=y;if(y>mxY)mxY=y}} const maxY=mxY; Logger.info(`[BACKEND_LAYOUT] nodeCount=${nodes.length} minY=${mnY} maxY=${maxY}`); if(maxY>100000){const offenders=[];for(const n of nodes){if(n.position&&typeof n.position.y==='number'&&n.position.y>100000){offenders.push({id:n.id?.substring(0,40),label:n.data?.label,y:Math.round(n.position.y)});if(offenders.length>=20)break}} Logger.info(`[BACKEND_LAYOUT_OFFENDERS] ${JSON.stringify(offenders)}`)} }
    
    Logger.info(`[FLOW_DEBUG] symbol resolved ${symbolResolvedCount} unresolved ${unresolvedCount}`);
    Logger.info(`[FLOW_DEBUG] pipeline exit nodes ${nodes.length} edges ${edges.length}`);


    // 6. Layout Diagnostics
    diagnosticOutput += generateLayoutDiagnostics(layoutResult);

    // Filter `clusters` to only active ones
    clusters.splice(0, clusters.length, ...activeClusters);

    // === [v0.3.33] Phase 4: Label Propagation Algorithm (Community Detection) ===
    Logger.info(`[FLOW_DEBUG] Running Label Propagation Community Detection...`);
    const communityResult = detectCommunities(nodes, edges);

    const communitySizes = Array.from(communityResult.communitySizes.entries())
      .sort((a, b) => b[1] - a[1]);
    const communityCount = communityResult.communityCount;
    const communityNodeTotal = communitySizes.reduce((sum, [, size]) => sum + size, 0);
    const largestCommunity = communitySizes[0]?.[1] || 0;
    const avgCommunitySize = communityCount > 0 ? communityNodeTotal / communityCount : 0;
    Logger.info(`[COMMUNITY_STATS] count=${communityCount} total=${communityNodeTotal} avg=${avgCommunitySize.toFixed(2)} largest=${largestCommunity}`);
    Logger.info(`[COMMUNITY_STATS_TOP10] ${JSON.stringify(communitySizes.slice(0, 10).map(([id, size]) => ({ id, size })))}`);
    
    // Inject community labels into node.data
    for (const node of nodes) {
        const label = communityResult.nodeCommunityMap.get(node.id);
        if (label) {
            if (!node.data) node.data = {};
            node.data.community_label = label;
        }
    }
    
    Logger.info(`[FLOW_DEBUG] Generated ${communityResult.communityCount} functional communities via LPA (Saved as community_label)`);

    // [v0.3.32.2] Diagnostic: Cluster Bounds & Overlaps
    diagnosticOutput += generateBoundsDiagnostics(layoutResult, nodes, clusters);
    Logger.info(diagnosticOutput);
    const shouldWriteDiagnosticLog =
        process.env.SYNAPSE_WRITE_DIAGNOSTIC_LOG === '1';
    if (shouldWriteDiagnosticLog) {
        try {
            const fs = require('fs');
            const path = require('path');
            const vscode = require('vscode');
            if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0) {
                const rootPath = vscode.workspace.workspaceFolders[0].uri.fsPath;
                const reportDir = path.join(rootPath, 'synapse_report');
                if (!fs.existsSync(reportDir)) fs.mkdirSync(reportDir, { recursive: true });
                fs.writeFileSync(path.join(reportDir, 'diagnostic_log.txt'), diagnosticOutput, 'utf8');
            }
        } catch (e) {
            Logger.warn('Failed to write diagnostic_log.txt: ' + e);
        }
    }

    // [Phase 2B.13] Generate Meta Edges
    const metaEdges: any[] = [];
    if (!SKIP_ANALYSIS) {
      for (const [key, traffic] of Array.from(analysis.directionalClusterTraffic.entries())) {
          const [source, target] = key.split(' -> ');
          metaEdges.push({ source, target, weight: traffic });
      }
    } else {
      console.log('[BOOTSTRAP] MetaEdges disabled');
    }

    console.timeEnd('[PIPELINE] TOTAL');
    const rootClusterCount = clusters.filter(c => !c.parent_id).length;
    console.log('[SNAPSHOT_AUDIT] DataPipeline finished:', {
        NODE_COUNT: nodes.length,
        EDGE_COUNT: edges.length,
        CLUSTER_COUNT: clusters.length,
        ROOT_CLUSTER_COUNT: rootClusterCount
    });

    // [v0.3.34.40] SNAPSHOT_COMPOSITION - ghost/external/real breakdown
    {
        let ghostCount = 0, externalCount = 0, realCount = 0;
        for (const n of nodes) {
            const s = (n as any).status;
            const r = (n as any).role;
            const t = (n as any).type;
            if (s === 'ghost' || r === 'ghost' || t === 'SYMBOL' && s === 'ghost') ghostCount++;
            else if (t === 'EXTERNAL' || r === 'external' || (n as any).layer === 'external') externalCount++;
            else realCount++;
        }
        console.log('[SNAPSHOT_COMPOSITION]', { totalNodes: nodes.length, ghostNodes: ghostCount, externalNodes: externalCount, realNodes: realCount, totalEdges: edges.length });
    }

    
    const edgeTypeDistribution: Record<string, number> = {};
    for (const [k, v] of edgeTypeCount.entries()) edgeTypeDistribution[k] = v;

    return { 
        nodes, 
        edges, 
        clusters, 
        metaEdges, 
        ghostBreakdown: policyResult.ghostBreakdown, 
        externalBreakdown: policyResult.externalBreakdown,
        resolutionStats,
        edgeTypeDistribution,
        edgeStats: edgeBuilderResult.stats,
        coverageAccounting: {
            stage0_preScanner: {
                totalFilesScanned: 0,
                truncatedFilesGt1MB: 0,
                lowConfidenceDroppedRefs: 0
            },
            stage1_scannerRawCount: 0,
            stage1_scannerByRawType: {},
            gate1a_ghostPolicy: policyResult.accounting,
            gate1b_referenceResolver: gate1bAccounting,
            stage2_ghostExpander: expansionResult.accounting,
            stage2_outputByTypeAndTarget: expansionResult.outputByTypeAndTarget,
            gate2_5_validReferences: gate25Accounting,
            stage3_to_6_edgeBuilder: edgeBuilderResult.accounting
        }
    };
  }


}

export const dataPipeline = new DataPipeline();
