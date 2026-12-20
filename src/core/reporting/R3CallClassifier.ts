/**
 * @fileoverview R3CallClassifier - Rev.20~20.2 + P3 CALL reliability classifier
 * @module core/reporting/R3CallClassifier
 *
 * Preserves 100% semantic equivalence with r3_classifier_rev20.js and r3_classifier_rev20_p3.js.
 */

import { evaluateDomainBoundary } from './DomainBoundaryPolicy';

const VALID_STATIC_3_BUCKETS = new Set<string>([
    'SAME_FILE_VALID',
    'DIRECT_TU_FORWARD_VALID',
    'DIRECT_TU_REVERSE_VALID'
]);

const STATIC_VIOLATION_BUCKETS = new Set<string>([
    'OUT_OF_TU',
    'SAME_TU_ORDER_VIOLATION'
]);

export type R3Bucket = 'STATIC_VALID' | 'NON_STATIC_VALID' | 'INVALID' | 'UNVERIFIED';

export interface R3ClassificationResult {
    bucket: R3Bucket;
    reason: string;
    staticCompositeKey?: string;
    domainPopGroup?: 'FORBIDDEN_3_PAIRS' | 'USR_TO_TOOLS_SEPARATE';
    domainSubReason?: string | null;
}

export interface StaticCompositeEntry {
    count: number;
    rec: any;
}

export interface StaticCompositeIndex {
    byCompositeKey: Map<string, StaticCompositeEntry>;
    malformedOrUnverifiedStaticCount: number;
    verifiedStaticRecordCount: number;
}

export interface R3ClassifierContext {
    summaryAudit: any;
    globalOriginRefFreq: Map<string, number>;
    staticIndex: StaticCompositeIndex;
}

export interface R3ClassifierOptions {
    enableLinuxDomainPolicy?: boolean;
}

/**
 * Policy activation priority:
 * 1. Explicit options.enableLinuxDomainPolicy (when boolean)
 * 2. process.env.SYNAPSE_P3_LINUX_DOMAIN_POLICY === '1'
 * 3. Default false (no auto-detection)
 */
export function resolveLinuxDomainPolicyEnabled(options?: R3ClassifierOptions): boolean {
    if (options && typeof options.enableLinuxDomainPolicy === 'boolean') {
        return options.enableLinuxDomainPolicy;
    }
    return process.env.SYNAPSE_P3_LINUX_DOMAIN_POLICY === '1';
}

export function buildStaticCompositeIndex(resolvedStaticRecords: readonly any[] | null | undefined): StaticCompositeIndex {
    const byCompositeKey = new Map<string, StaticCompositeEntry>();
    let malformedOrUnverifiedStaticCount = 0;
    let verifiedStaticRecordCount = 0;
    for (const rec of (resolvedStaticRecords || [])) {
        if (!rec || rec.edgeKeyStatus !== 'VERIFIED' || !rec.originRefId || !rec.edgeKey || !rec.candEventId) {
            malformedOrUnverifiedStaticCount++;
            continue;
        }
        verifiedStaticRecordCount++;
        const k = `${rec.originRefId}::${rec.edgeKey}::${rec.candEventId}`;
        const prev = byCompositeKey.get(k);
        if (prev) {
            prev.count++;
        } else {
            byCompositeKey.set(k, { count: 1, rec });
        }
    }
    return { byCompositeKey, malformedOrUnverifiedStaticCount, verifiedStaticRecordCount };
}

export function classifySingleCallRow(r: any, ctx: R3ClassifierContext): R3ClassificationResult {
    const {
        summaryAudit,
        globalOriginRefFreq,
        staticIndex
    } = ctx;

    const rejoinReport = (summaryAudit && summaryAudit.rejoinReport) || {};
    const concurrentOverlapDetected = Boolean(summaryAudit && summaryAudit.concurrentOverlapDetected === true);
    const rejoinStatusOk = rejoinReport.rejoinStatus === 'GHOST_EXPANDER_REJOIN_VERIFIED';
    const weakMapMissZero = (rejoinReport.weakMapMissCount === 0);

    // Stage 1: UNVERIFIED (Provenance / Rejoin / Overlap / Dup / Schema / Scope / Missing or Incomplete Call-Site Evidence)
    // NOTE: Stage 1 MUST NOT inspect allCallSitesVerifiedExec so csCount===0 cannot mask Stage 2 INVALID.
    const originIdOk = (typeof r.originRefId === 'string' && r.originRefId.length > 0);
    const originFreq = originIdOk ? (globalOriginRefFreq.get(r.originRefId) || 0) : 0;
    const provenanceOk = Boolean(
        !concurrentOverlapDetected &&
        rejoinStatusOk &&
        weakMapMissZero &&
        r.weakMapBound === true &&
        originIdOk &&
        r.deliveryKind === 'NEWLY_GENERATED_IN_RUN' &&
        originFreq === 1 &&
        r.passedPreMapGuard === true &&
        r.passedGhostFilter === true &&
        r.passedToEdgeBuilder === true
    );
    if (!provenanceOk) {
        return { bucket: 'UNVERIFIED', reason: 'U1_PROVENANCE_REJOIN_OR_SCHEMA' };
    }

    if (r.isCppSource !== true) {
        return { bucket: 'UNVERIFIED', reason: 'U1_NON_CPP_OUT_OF_G3_SCOPE' };
    }

    if (r.callSiteEvidenceStatus === 'CALLSITE_EVIDENCE_MISSING') {
        return { bucket: 'UNVERIFIED', reason: 'U1_CALLSITE_EVIDENCE_MISSING' };
    }

    const csCountValidNonNegInt = (typeof r.csCount === 'number' && Number.isInteger(r.csCount) && r.csCount >= 0);
    if (
        r.callSiteEvidenceStatus === 'CALLSITE_SCAN_INCOMPLETE' ||
        r.csTupleLayoutOk !== true ||
        r.sourceParseStatus !== 'FULL' ||
        r.rawProvenance !== 'FUNCTION_CALL' ||
        !csCountValidNonNegInt ||
        typeof r.allCallSitesVerifiedExec !== 'boolean'
    ) {
        return { bucket: 'UNVERIFIED', reason: 'U1_CALLSITE_SCAN_INCOMPLETE' };
    }

    // Lookup matched static record (only if composite key is complete & unique)
    let matchedStaticEntry: StaticCompositeEntry | null = null;
    if (
        typeof r.originRefId === 'string' && r.originRefId.length > 0 &&
        typeof r.staticEdgeKey === 'string' && r.staticEdgeKey.length > 0 &&
        typeof r.staticCandEventId === 'string' && r.staticCandEventId.length > 0
    ) {
        matchedStaticEntry = staticIndex.byCompositeKey.get(`${r.originRefId}::${r.staticEdgeKey}::${r.staticCandEventId}`) || null;
    }

    // Stage 2: INVALID (Confirmed invariant violation zero call-sites OR confirmed Static 6-Bucket violation)
    if (r.callSiteEvidenceStatus === 'CALLSITE_COUNT_INVARIANT_VIOLATION_ZERO') {
        if (r.csCount !== 0 || r.allCallSitesVerifiedExec !== false) {
            return { bucket: 'UNVERIFIED', reason: 'U1_CALLSITE_SCAN_INCOMPLETE' };
        }
        return { bucket: 'INVALID', reason: 'I1_CALLSITE_COUNT_INVARIANT_VIOLATION' };
    }

    if (r.callSiteEvidenceStatus !== 'CALLSITE_SCAN_COMPLETE_NONZERO' || r.csCount < 1) {
        return { bucket: 'UNVERIFIED', reason: 'U1_CALLSITE_SCAN_INCOMPLETE' };
    }

    if (r.resolutionSource === 'L1_TU_STATIC_WINNER') {
        const rowBuckets: any[] = Array.isArray(r.staticValidBuckets) ? r.staticValidBuckets : [];
        const recBuckets: any[] = (matchedStaticEntry && matchedStaticEntry.rec && Array.isArray(matchedStaticEntry.rec.contributingValidBucketSet))
            ? matchedStaticEntry.rec.contributingValidBucketSet
            : [];
        const hasViolation = rowBuckets.some(b => STATIC_VIOLATION_BUCKETS.has(b)) || recBuckets.some(b => STATIC_VIOLATION_BUCKETS.has(b));
        if (hasViolation) {
            return { bucket: 'INVALID', reason: 'I2_STATIC_6BUCKET_VIOLATION' };
        }
    }

    // Stage 3: UNVERIFIED (Call-Site >= 1, but execution verification or winner proof incomplete)
    if (r.allCallSitesVerifiedExec !== true) {
        return { bucket: 'UNVERIFIED', reason: 'U2_CALLSITE_NOT_VERIFIED_EXEC' };
    }

    if (r.resolutionKind !== 'symbol_index') {
        return { bucket: 'UNVERIFIED', reason: 'U2_NON_SYMBOL_INDEX_RESOLUTION' };
    }

    if (r.resolutionSource === 'L1_TU_STATIC_WINNER') {
        const rec = (matchedStaticEntry && matchedStaticEntry.count === 1) ? matchedStaticEntry.rec : null;
        const rowBuckets: any[] | null = Array.isArray(r.staticValidBuckets) ? r.staticValidBuckets : null;
        const recBuckets: any[] | null = (rec && Array.isArray(rec.contributingValidBucketSet)) ? rec.contributingValidBucketSet : null;
        const bucketsValid = Boolean(
            rowBuckets && rowBuckets.length > 0 &&
            recBuckets && recBuckets.length === rowBuckets.length &&
            rowBuckets.every(b => VALID_STATIC_3_BUCKETS.has(b)) &&
            recBuckets.every((b, idx) => b === rowBuckets[idx])
        );
        const staticOk = Boolean(
            rec &&
            r.staticEdgeKeyStatus === 'VERIFIED' &&
            rec.edgeKeyStatus === 'VERIFIED' &&
            r.staticEdgeKey === r.observedEdgeKey &&
            rec.edgeKey === r.observedEdgeKey &&
            r.isUniqueWinner === true &&
            r.passedL2Hdr1 === true &&
            bucketsValid
        );
        if (!staticOk) {
            return { bucket: 'UNVERIFIED', reason: 'U2_STATIC_EVIDENCE_INCOMPLETE' };
        }
        // Stage 4: STATIC_VALID
        return { bucket: 'STATIC_VALID', reason: 'V1_STATIC_L1_TU_VERIFIED', staticCompositeKey: `${r.originRefId}::${r.staticEdgeKey}::${r.staticCandEventId}` };
    }

    // Non-Static Option U1 checks
    if (r.winnerUniquenessMode === 'SOLE_IMPL_OVER_HEADERS') {
        return { bucket: 'UNVERIFIED', reason: 'U2_NON_STATIC_IMPL_OVER_HDR' };
    }
    if (r.targetDefTag === 'DEF_MIXED_NORMAL_COMPOUND') {
        return { bucket: 'UNVERIFIED', reason: 'U2_NON_STATIC_DEF_TAG_MIXED' };
    }
    if (r.targetDefTag === 'CLASS_MEMBER_CONFLICT') {
        return { bucket: 'UNVERIFIED', reason: 'U2_NON_STATIC_CLASS_MEMBER' };
    }

    const nonStaticOk = Boolean(
        r.resolutionSource === 'GLOBAL_DEF_SINGLE_WINNER' &&
        r.isUniqueWinner === true &&
        r.winnerUniquenessMode === 'SOLE_CANDIDATE' &&
        r.globalCandidateCount === 1 &&
        (r.targetDefTag === 'DEF_NORMAL' || r.targetDefTag === 'DEF_COMPOUND') &&
        r.passedL2Hdr1 === true
    );
    if (!nonStaticOk) {
        return { bucket: 'UNVERIFIED', reason: 'U2_NON_STATIC_WINNER_UNVERIFIED' };
    }

    // [P1-D Rev.20.2 Stage 4] Weak/Alias candidate-attributed protection & Target Def Conditionality
    if (r.targetWeakAliasStatus === 'WEAK_DEF_ON_CHOSEN') {
        return { bucket: 'UNVERIFIED', reason: 'U2_WEAK_DEF_ON_CHOSEN' };
    }
    if (r.targetWeakAliasStatus === 'ALIAS_ALTERNATE_TARGET') {
        return { bucket: 'UNVERIFIED', reason: 'U2_ALIAS_ALTERNATE_TARGET' };
    }
    if (r.targetDefConditionality === 'COND_CONDITIONAL') {
        return { bucket: 'UNVERIFIED', reason: 'U2_CONDITIONAL_TARGET_DEF' };
    }
    if (r.targetDefConditionality === 'COND_UNKNOWN') {
        return { bucket: 'UNVERIFIED', reason: 'U2_TARGET_DEF_COMPLETENESS_UNKNOWN' };
    }

    // Stage 5: NON_STATIC_VALID
    return { bucket: 'NON_STATIC_VALID', reason: 'V2_NON_STATIC_GLOBAL_VERIFIED' };
}

export function classifySingleCallRowP3(
    r: any,
    ctx: R3ClassifierContext,
    options?: R3ClassifierOptions
): R3ClassificationResult {
    const baseRes = classifySingleCallRow(r, ctx);
    if (baseRes.bucket !== 'NON_STATIC_VALID') {
        return baseRes;
    }
    if (!resolveLinuxDomainPolicyEnabled(options)) {
        return baseRes;
    }
    const ev = evaluateDomainBoundary(r.from, r.to);
    if (ev.populationGroup === 'FORBIDDEN_3_PAIRS') {
        return {
            bucket: 'UNVERIFIED',
            reason: 'U2_DOMAIN_BOUNDARY_VIOLATION',
            domainPopGroup: 'FORBIDDEN_3_PAIRS',
            domainSubReason: ev.subReason
        };
    }
    if (ev.populationGroup === 'USR_TO_TOOLS_SEPARATE') {
        return {
            bucket: 'UNVERIFIED',
            reason: 'U2_DOMAIN_BOUNDARY_USR_TO_TOOLS',
            domainPopGroup: 'USR_TO_TOOLS_SEPARATE',
            domainSubReason: 'USR_TO_TOOLS'
        };
    }
    return baseRes;
}
