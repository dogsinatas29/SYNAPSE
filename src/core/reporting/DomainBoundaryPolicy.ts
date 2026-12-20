/**
 * @fileoverview Linux Domain Boundary Policy (P3-Mode 1 / Policy 3-Strict-UM)
 * @module core/reporting/DomainBoundaryPolicy
 *
 * - 7-tier top-level directory classification
 * - Strict-UM: arch/<subarch>/um/* normalized to arch = 'um'
 * - Two strictly separated violation populations:
 *   1. FORBIDDEN_3_PAIRS: MAIN_TREE->TOOLS, ARCH->TOOLS, ARCH_A->ARCH_B (A !== B)
 *   2. USR_TO_TOOLS_SEPARATE: USR->TOOLS
 */

export type DomainName =
    | 'TOOLS'
    | 'SAMPLES'
    | 'SCRIPTS'
    | 'USR'
    | 'DOCS'
    | 'ARCH_SPECIFIC'
    | 'MAIN_TREE'
    | 'UNKNOWN';

export interface DomainClassification {
    domain: DomainName;
    arch: string | null;
    rawArch: string | null;
}

export type DomainPopulationGroup = 'FORBIDDEN_3_PAIRS' | 'USR_TO_TOOLS_SEPARATE' | 'NONE';

export type DomainSubReason =
    | 'MAIN_TREE_TO_TOOLS'
    | 'ARCH_TO_TOOLS'
    | 'ARCH_A_TO_ARCH_B'
    | 'USR_TO_TOOLS'
    | null;

export interface DomainBoundaryVerdict {
    violated: boolean;
    populationGroup: DomainPopulationGroup;
    subReason: DomainSubReason;
    fromDomain: DomainClassification;
    toDomain: DomainClassification;
}

export function classifyDomain(relPath: string | null | undefined): DomainClassification {
    if (!relPath || typeof relPath !== 'string') {
        return { domain: 'UNKNOWN', arch: null, rawArch: null };
    }
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = norm.split('/');
    const top = parts[0];
    if (top === 'tools') return { domain: 'TOOLS', arch: null, rawArch: null };
    if (top === 'samples') return { domain: 'SAMPLES', arch: null, rawArch: null };
    if (top === 'scripts') return { domain: 'SCRIPTS', arch: null, rawArch: null };
    if (top === 'usr') return { domain: 'USR', arch: null, rawArch: null };
    if (top === 'Documentation') return { domain: 'DOCS', arch: null, rawArch: null };
    if (top === 'arch' && parts.length >= 2) {
        const rawArch = parts[1];
        const arch = (parts[2] === 'um') ? 'um' : rawArch;
        return { domain: 'ARCH_SPECIFIC', arch, rawArch };
    }
    return { domain: 'MAIN_TREE', arch: null, rawArch: null };
}

export function evaluateDomainBoundary(fromPath: string | null | undefined, toPath: string | null | undefined): DomainBoundaryVerdict {
    const f = classifyDomain(fromPath);
    const t = classifyDomain(toPath);

    if (f.domain === 'MAIN_TREE' && t.domain === 'TOOLS') {
        return { violated: true, populationGroup: 'FORBIDDEN_3_PAIRS', subReason: 'MAIN_TREE_TO_TOOLS', fromDomain: f, toDomain: t };
    }
    if (f.domain === 'ARCH_SPECIFIC' && t.domain === 'TOOLS') {
        return { violated: true, populationGroup: 'FORBIDDEN_3_PAIRS', subReason: 'ARCH_TO_TOOLS', fromDomain: f, toDomain: t };
    }
    if (f.domain === 'ARCH_SPECIFIC' && t.domain === 'ARCH_SPECIFIC' && f.arch !== t.arch) {
        return { violated: true, populationGroup: 'FORBIDDEN_3_PAIRS', subReason: 'ARCH_A_TO_ARCH_B', fromDomain: f, toDomain: t };
    }
    if (f.domain === 'USR' && t.domain === 'TOOLS') {
        return { violated: true, populationGroup: 'USR_TO_TOOLS_SEPARATE', subReason: 'USR_TO_TOOLS', fromDomain: f, toDomain: t };
    }
    return { violated: false, populationGroup: 'NONE', subReason: null, fromDomain: f, toDomain: t };
}
