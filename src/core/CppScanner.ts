import { LanguageScanner, CodeSummary, EdgeProvenance } from '../types/schema';

export interface RunContextLike {
    runId: string;
    currentCanonicalFileId: string | null;
    nextScanRefSeq: number;
    concurrentOverlapDetected?: boolean;
}

export interface FuncHeaderResult {
    sym: string;
    nameOffset: number;
    isStatic: boolean;
    paramOpen: number;
    paramClose: number;
    trailingReturnSpan: { start: number; end: number } | null;
}

export interface P2tuInfo {
    branchPaths: string[];
    stateSegments: Array<[number, number, number]>;
    p2tuStaticDefs: any[];
    p2tuStaticForwardDecls: any[];
    p2tuAmbiguousStaticDefs: any[];
    p2tuClassStaticExcluded: any[];
    p2tuImplIncludes: any[];
    p2tuFileMacros: string[];
    p2tuHdrFuncMacros: Set<string>;
    nonCallNameOffsets: Set<number>;
    localParamSpans: Map<string, Array<[number, number, number, boolean]>>;
    ambiguousParamSpans: Map<string, Array<[number, number]>>;
    p2tuWeakOrAliasRecords: any[];
    p2tuFuncDefCond: any[];
    p2tuAllFileMacros: string[];
    p2tuUnparsedTopBraceTokens: string[];
    p2tuGuardVerified: boolean;
    scopeCorruptedAtEof: boolean;
}

// Module-level shared active RunContexts across ALL DataPipeline / CppScanner instances (Rev.18)
const activeRunContexts = new Set<RunContextLike>();

export function maskNonCodePreservingOffsets(content: string): string {
    const len = content.length;
    const parts: string[] = [];
    let codeStart = 0;
    let state = 0; // 0=CODE, 1=LINE_COMMENT, 2=BLOCK_COMMENT, 3=STRING, 4=CHAR
    let i = 0;

    const flushCode = (endIdx: number) => {
        if (endIdx > codeStart) {
            parts.push(content.slice(codeStart, endIdx));
        }
    };

    while (i < len) {
        const ch = content.charCodeAt(i);
        if (state === 0) {
            if (ch === 47 && i + 1 < len) {
                const nxt = content.charCodeAt(i + 1);
                if (nxt === 47) {
                    flushCode(i);
                    parts.push('  ');
                    i += 2;
                    state = 1;
                    continue;
                }
                if (nxt === 42) {
                    flushCode(i);
                    parts.push('  ');
                    i += 2;
                    state = 2;
                    continue;
                }
            }
            if (ch === 34) {
                flushCode(i);
                parts.push(' ');
                i += 1;
                state = 3;
                continue;
            }
            if (ch === 39) {
                flushCode(i);
                parts.push(' ');
                i += 1;
                state = 4;
                continue;
            }
            i += 1;
        } else if (state === 1) {
            if (ch === 92 && i + 1 < len) {
                const n1 = content.charCodeAt(i + 1);
                if (n1 === 10) {
                    parts.push(' \n');
                    i += 2;
                    continue;
                }
                if (n1 === 13 && i + 2 < len && content.charCodeAt(i + 2) === 10) {
                    parts.push(' \r\n');
                    i += 3;
                    continue;
                }
            }
            if (ch === 10 || ch === 13) {
                parts.push(content[i]);
                i += 1;
                if (ch === 13 && i < len && content.charCodeAt(i) === 10) {
                    parts.push('\n');
                    i += 1;
                }
                codeStart = i;
                state = 0;
            } else {
                parts.push(' ');
                i += 1;
            }
        } else if (state === 2) {
            if (ch === 42 && i + 1 < len && content.charCodeAt(i + 1) === 47) {
                parts.push('  ');
                i += 2;
                codeStart = i;
                state = 0;
            } else if (ch === 10 || ch === 13) {
                parts.push(content[i]);
                i += 1;
            } else {
                parts.push(' ');
                i += 1;
            }
        } else {
            const quoteCode = state === 3 ? 34 : 39;
            if (ch === 92 && i + 1 < len) {
                const n1 = content.charCodeAt(i + 1);
                if (n1 === 10) {
                    parts.push(' \n');
                    i += 2;
                } else if (n1 === 13 && i + 2 < len && content.charCodeAt(i + 2) === 10) {
                    parts.push(' \r\n');
                    i += 3;
                } else {
                    parts.push('  ');
                    i += 2;
                }
                continue;
            }
            if (ch === quoteCode) {
                parts.push(' ');
                i += 1;
                codeStart = i;
                state = 0;
            } else if (ch === 10 || ch === 13) {
                parts.push(content[i]);
                i += 1;
                if (ch === 13 && i < len && content.charCodeAt(i) === 10) {
                    parts.push('\n');
                    i += 1;
                }
                codeStart = i;
                state = 0;
            } else {
                parts.push(' ');
                i += 1;
            }
        }
    }
    if (state === 0) {
        flushCode(len);
    }
    return parts.join('');
}

function scopeArraysEqual(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

const FUNC_DECL_FORBIDDEN_WORDS = new Set([
    'return', 'goto', 'asm', '__asm', '__asm__', 'volatile', '__volatile__',
    'sizeof', 'typeof', '__typeof__', 'alignof', '__alignof__', 'offsetof',
    'if', 'for', 'while', 'switch', 'else', 'do', 'case', 'catch', 'throw',
    'typedef', 'using', 'friend', 'operator', 'delete', 'new',
    'EXPORT_SYMBOL', 'EXPORT_SYMBOL_GPL', 'EXPORT_SYMBOL_NS', 'EXPORT_SYMBOL_NS_GPL',
    'module_init', 'module_exit', 'MODULE_LICENSE', 'MODULE_AUTHOR', 'MODULE_DESCRIPTION',
    'DEFINE_MUTEX', 'DECLARE_WAIT_QUEUE_HEAD', 'LIST_HEAD', 'DEFINE_PER_CPU'
]);

const SKIP_TRAILING_FUNC_MACROS = new Set([
    'SYSCALL_DEFINE0', 'SYSCALL_DEFINE1', 'SYSCALL_DEFINE2', 'SYSCALL_DEFINE3',
    'SYSCALL_DEFINE4', 'SYSCALL_DEFINE5', 'SYSCALL_DEFINE6',
    'COMPAT_SYSCALL_DEFINE0', 'COMPAT_SYSCALL_DEFINE1', 'COMPAT_SYSCALL_DEFINE2',
    'COMPAT_SYSCALL_DEFINE3', 'COMPAT_SYSCALL_DEFINE4', 'COMPAT_SYSCALL_DEFINE5',
    'COMPAT_SYSCALL_DEFINE6', 'TRACE_EVENT', 'DEFINE_EVENT', 'DECLARE_EVENT_CLASS'
]);

const TRAILING_BARE_SPECIFIERS = new Set([
    'const', 'volatile', 'override', 'final', 'noexcept', '&', '&&',
    '__init', '__exit', '__cold', '__hot', '__always_inline', 'noinline', 'notrace',
    '__attribute_const__', '__pure', '__must_check', '__weak', '__noreturn',
    '__no_context_analysis', '__acquires_ret',
    '__ksym', 'NO_THREAD_SAFETY_ANALYSIS'
]);

const TRAILING_PAREN_SPECIFIERS = new Set([
    '__attribute__', 'noexcept', 'throw',
    '__acquires', '__releases', '__must_hold',
    '__locks_excluded', '__returns_locked', '__acquires_shared', '__releases_shared',
    '__aligned__', '__section__', '__printf', '__scanf', '__nonnull', '__alloc_size', '__assume_aligned',
    '__context_unsafe', '__must_not_hold', '__must_hold_shared',
    '__cond_acquires', '__cond_releases', '__cond_acquires_shared',
    '__assumes_ctx_lock', '__assumes_shared_ctx_lock', '__returns_ctx_lock',
    '__alias', '__asm__', 'asm', '__asm'
]);

const PREFIX_PAREN_ATTR_ALLOWLIST = new Set([
    '__attribute__', '__aligned__', '__section__',
    '__acquires', '__releases', '__must_hold',
    '__printf', '__scanf', '__nonnull', '__alloc_size'
]);

const SIMPLE_TRAILING_RET_RE = /^(?:(?:const|volatile|struct|union|enum|class|typename|unsigned|signed|short|long)\s+)*[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*(?:<[^;{}()=]*>)?(?:\s*(?:const|volatile|\*|&|&&))*$/;

function matchBalancedParenBackward(str: string, start: number, closeIdx: number): number {
    if (closeIdx < start || str.charCodeAt(closeIdx) !== 41) return -1;
    let depth = 1;
    for (let k = closeIdx - 1; k >= start; k--) {
        const ch = str.charCodeAt(k);
        if (ch === 41) depth++;
        else if (ch === 40) {
            depth--;
            if (depth === 0) return k;
        }
    }
    return -1;
}

function matchBalancedBracketAttrBackward(str: string, start: number, closeIdx: number): number {
    if (closeIdx - 1 < start || str.charCodeAt(closeIdx) !== 93 || str.charCodeAt(closeIdx - 1) !== 93) return -1;
    let depth = 0;
    for (let k = closeIdx; k >= start; k--) {
        const ch = str.charCodeAt(k);
        if (ch === 59 || ch === 123 || ch === 125) return -1;
        if (ch === 93) depth++;
        else if (ch === 91) {
            depth--;
            if (depth === 0) {
                if (k + 1 <= closeIdx && str.charCodeAt(k + 1) === 91) return k;
                return -1;
            }
        }
    }
    return -1;
}

function readIdentBackward(str: string, start: number, beforeIdx: number): { name: string; idStart: number; idEnd: number } | null {
    let p = beforeIdx;
    while (p >= start && str.charCodeAt(p) <= 32) p--;
    if (p < start) return null;
    const end = p + 1;
    while (p >= start && /[A-Za-z0-9_]/.test(str[p])) p--;
    const idStart = p + 1;
    if (idStart >= end || !/[A-Za-z_]/.test(str[idStart])) return null;
    return { name: str.slice(idStart, end), idStart, idEnd: end };
}

function stripTrailingAllowlist(
    masked: string,
    start: number,
    initialEnd: number,
    depth = 0,
    state: { depthExceeded: boolean } | null = null
): { ok: boolean; end: number; parsedHeader: FuncHeaderResult | null } {
    let end = initialEnd;
    for (let iter = 0; iter < 16; iter++) {
        while (end > start && masked.charCodeAt(end - 1) <= 32) end--;
        if (end <= start) break;
        const lastCh = masked.charCodeAt(end - 1);

        if (lastCh === 93) {
            if (end - start >= 4 && masked.charCodeAt(end - 2) === 93) {
                const openBracket = matchBalancedBracketAttrBackward(masked, start, end - 1);
                if (openBracket === -1) return { ok: false, end, parsedHeader: null };
                end = openBracket;
                continue;
            }
            return { ok: false, end, parsedHeader: null };
        }

        if (lastCh === 41) {
            const openParen = matchBalancedParenBackward(masked, start, end - 1);
            if (openParen === -1) return { ok: false, end, parsedHeader: null };
            const id = readIdentBackward(masked, start, openParen - 1);
            if (id && TRAILING_PAREN_SPECIFIERS.has(id.name)) {
                if (/[{};]/.test(masked.slice(openParen + 1, end - 1))) {
                    return { ok: false, end, parsedHeader: null };
                }
                if (depth >= 8) {
                    if (state) state.depthExceeded = true;
                    return { ok: false, end, parsedHeader: null };
                }
                const inner = parseFuncHeader(masked, start, id.idStart, depth + 1, state);
                if (state && state.depthExceeded) {
                    return { ok: false, end, parsedHeader: null };
                }
                if (inner !== null) {
                    return { ok: true, end: id.idStart, parsedHeader: inner };
                }
                break;
            }
            break;
        }

        if (lastCh === 38) {
            if (end - 2 >= start && masked.charCodeAt(end - 2) === 38) {
                end -= 2;
                continue;
            }
            end -= 1;
            continue;
        }

        const id = readIdentBackward(masked, start, end - 1);
        if (id && id.idEnd === end && TRAILING_BARE_SPECIFIERS.has(id.name)) {
            if (id.idStart === start || /[\s)\]]/.test(masked[id.idStart - 1])) {
                end = id.idStart;
                continue;
            }
        }
        break;
    }
    while (end > start && masked.charCodeAt(end - 1) <= 32) end--;
    return { ok: true, end, parsedHeader: null };
}

export function parseFuncHeader(
    masked: string,
    segStart: number,
    segEnd: number,
    depth = 0,
    state: { depthExceeded: boolean } | null = null
): FuncHeaderResult | null {
    const st = state || { depthExceeded: false };
    if (depth > 8) {
        st.depthExceeded = true;
        return null;
    }
    let end = segEnd;
    while (end > segStart && masked.charCodeAt(end - 1) <= 32) end--;
    let start = segStart;
    while (start < end && masked.charCodeAt(start) <= 32) start++;
    if (start >= end) return null;

    const trailRes = stripTrailingAllowlist(masked, start, end, depth, st);
    if (!trailRes.ok || st.depthExceeded) return null;
    if (trailRes.parsedHeader) return trailRes.parsedHeader;
    const headerEnd = trailRes.end;
    if (headerEnd <= start) return null;

    const arrowIndices: number[] = [];
    {
        let pDepth = 0, bDepth = 0, aDepth = 0;
        for (let k = start; k < headerEnd; k++) {
            const c = masked.charCodeAt(k);
            if (c === 40) pDepth++;
            else if (c === 41) { if (pDepth > 0) pDepth--; else return null; }
            else if (c === 91) bDepth++;
            else if (c === 93) { if (bDepth > 0) bDepth--; else return null; }
            else if (pDepth === 0 && bDepth === 0) {
                if (c === 45 && k + 1 < headerEnd && masked.charCodeAt(k + 1) === 62 && aDepth === 0) {
                    arrowIndices.push(k);
                    k++;
                } else if (c === 60 && !(k + 1 < headerEnd && masked.charCodeAt(k + 1) === 60)) {
                    aDepth++;
                } else if (c === 62 && !(k > start && masked.charCodeAt(k - 1) === 45) && !(k + 1 < headerEnd && masked.charCodeAt(k + 1) === 62)) {
                    if (aDepth > 0) aDepth--;
                }
            }
        }
        if (pDepth !== 0 || bDepth !== 0) return null;
    }

    if (arrowIndices.length >= 2) return null;

    let trailingReturnSpan: { start: number; end: number } | null = null;
    let paramEnd = headerEnd;
    if (arrowIndices.length === 1) {
        const arrowIdx = arrowIndices[0];
        const retStart = arrowIdx + 2;
        const retEnd = headerEnd;
        const retText = masked.slice(retStart, retEnd).trim();
        if (!retText || /[()=;{}]/.test(retText) || !SIMPLE_TRAILING_RET_RE.test(retText)) {
            return null;
        }
        trailingReturnSpan = { start: retStart, end: retEnd };
        const preArrowRes = stripTrailingAllowlist(masked, start, arrowIdx, depth, st);
        if (!preArrowRes.ok || st.depthExceeded) return null;
        if (preArrowRes.parsedHeader) {
            return { ...preArrowRes.parsedHeader, trailingReturnSpan };
        }
        paramEnd = preArrowRes.end;
    }

    while (paramEnd > start && masked.charCodeAt(paramEnd - 1) <= 32) paramEnd--;
    if (paramEnd <= start || masked.charCodeAt(paramEnd - 1) !== 41) return null;
    const paramClose = paramEnd - 1;
    const paramOpen = matchBalancedParenBackward(masked, start, paramClose);
    if (paramOpen === -1) return null;

    let preOpen = paramOpen - 1;
    while (preOpen >= start && masked.charCodeAt(preOpen) <= 32) preOpen--;
    if (preOpen >= start && masked.charCodeAt(preOpen) === 41) {
        return null;
    }

    const topParens: Array<{ open: number; close: number; idStart: number; prevId: string | null }> = [];
    {
        let d = 0;
        let curOpen = -1;
        for (let k = start; k < paramOpen; k++) {
            const ch = masked.charCodeAt(k);
            if (ch === 40) {
                if (d === 0) curOpen = k;
                d++;
            } else if (ch === 41) {
                d--;
                if (d < 0) return null;
                if (d === 0 && curOpen !== -1) {
                    const prev = readIdentBackward(masked, start, curOpen - 1);
                    topParens.push({
                        open: curOpen,
                        close: k,
                        idStart: prev ? prev.idStart : curOpen,
                        prevId: prev ? prev.name : null
                    });
                    curOpen = -1;
                }
            }
        }
        if (d !== 0) return null;
    }

    let effectiveStart = start;
    const acceptedAttrSpans: Array<{ start: number; end: number }> = [];
    for (let idx = topParens.length - 1; idx >= 0; idx--) {
        const tp = topParens[idx];
        if (tp.prevId && PREFIX_PAREN_ATTR_ALLOWLIST.has(tp.prevId)) {
            acceptedAttrSpans.push({ start: tp.idStart, end: tp.close + 1 });
            continue;
        }
        const between = masked.slice(tp.close + 1, paramOpen);
        if (between.includes('\n') && tp.prevId && /^[A-Z][A-Z0-9_]{2,}$/.test(tp.prevId)) {
            let tailCheck = '';
            let cursor = tp.close + 1;
            const relevantAttrs = acceptedAttrSpans
                .filter(sp => sp.start >= tp.close + 1)
                .sort((a, b) => a.start - b.start);
            for (const sp of relevantAttrs) {
                if (sp.start > cursor) tailCheck += masked.slice(cursor, sp.start);
                cursor = sp.end;
            }
            if (cursor < paramOpen) tailCheck += masked.slice(cursor, paramOpen);
            if (!/[=;{}(#)]/.test(tailCheck)) {
                effectiveStart = tp.close + 1;
                break;
            }
        }
        return null;
    }

    let cleanedPrefix = '';
    {
        let cursor = effectiveStart;
        const relAttrs = acceptedAttrSpans
            .filter(sp => sp.start >= effectiveStart)
            .sort((a, b) => a.start - b.start);
        for (const sp of relAttrs) {
            if (sp.start > cursor) cleanedPrefix += masked.slice(cursor, sp.start);
            cleanedPrefix += ' ';
            cursor = sp.end;
        }
        if (cursor < paramOpen) cleanedPrefix += masked.slice(cursor, paramOpen);
    }
    cleanedPrefix = cleanedPrefix.replace(/\[\[[^;{}]*\]\]/g, ' ').trim();

    if (!cleanedPrefix || /[};=()\[\]#]/.test(cleanedPrefix)) return null;

    const nameMatch = cleanedPrefix.match(/([A-Za-z_~]\w*)$/);
    if (!nameMatch) return null;
    const sym = nameMatch[1];

    let nameEnd = paramOpen;
    while (nameEnd > effectiveStart && masked.charCodeAt(nameEnd - 1) <= 32) nameEnd--;
    const nameOffset = nameEnd - sym.length;
    if (nameOffset < effectiveStart) return null;
    if (masked.slice(nameOffset, nameEnd) !== sym) return null;

    const beforeName = cleanedPrefix.slice(0, cleanedPrefix.length - sym.length).trim();
    if (!beforeName && !sym.startsWith('~')) return null;

    const words = beforeName.split(/[\s*&:<>()\[\],]+/).filter(Boolean);
    for (const w of words) {
        if (FUNC_DECL_FORBIDDEN_WORDS.has(w)) return null;
    }
    if (FUNC_DECL_FORBIDDEN_WORDS.has(sym) || SKIP_TRAILING_FUNC_MACROS.has(sym) || PREFIX_PAREN_ATTR_ALLOWLIST.has(sym)) return null;

    const isStatic = words.includes('static');
    return { sym, nameOffset, isStatic, paramOpen, paramClose, trailingReturnSpan };
}

const LAYER2_ALLOWED_START_KEYWORDS = new Set([
    'static', 'extern', 'inline', '__inline', '__inline__', '__always_inline', 'noinline', 'notrace', 'asmlinkage',
    'void', 'int', 'long', 'short', 'char', 'bool', 'float', 'double', 'unsigned', 'signed', 'const', 'volatile',
    'struct', 'union', 'enum', 'auto', 'virtual', 'explicit', 'constexpr', 'friend',
    '__init', '__exit', '__cold', '__hot', '__visible', '__weak', '__used', '__maybe_unused', '__always_unused',
    '__must_check', '__noreturn', '__pure', '__const', '__flatten', '__naked', '__kprobes', '__nokprobes',
    '__printf', '__scanf', '__malloc', '__section', '__attribute__', '__user', '__iomem', '__percpu', '__rcu',
    'u8', 'u16', 'u32', 'u64', 's8', 's16', 's32', 's64', '__u8', '__u16', '__u32', '__u64', '__s32', '__s64',
    'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t',
    'size_t', 'ssize_t', 'ptrdiff_t', 'uintptr_t', 'intptr_t', 'loff_t', 'off_t', 'pid_t', 'uid_t', 'gid_t',
    'irqreturn_t', 'vm_fault_t', 'netdev_tx_t', 'blk_status_t', 'sector_t', 'gfp_t', 'fmode_t', 'umode_t',
    'phys_addr_t', 'dma_addr_t', 'resource_size_t', 'ktime_t', 'time64_t', 'clockid_t', 'sk_buff_data_t',
    '__be16', '__be32', '__be64', '__le16', '__le32', '__le64', '__wsum', 'efi_status_t', 'acpi_status',
    'bool_t', 'atomic_t', 'pgprot_t', 'pte_t', 'pmd_t', 'pud_t', 'p4d_t', 'pgd_t', 'pfn_t'
]);
const LAYER2_FORBIDDEN_START_KEYWORDS = new Set([
    'if', 'for', 'while', 'switch', 'return', 'else', 'case', 'goto',
    'sizeof', 'typeof', 'alignof', 'do', 'catch', 'typedef', 'delete', 'new', 'throw',
    'co_return', 'co_await'
]);

function parseFuncHeaderLayer2Fallback(content: string, masked: string, segStart: number, segEnd: number): { funcHeader: FuncHeaderResult; effectiveStart: number } | null {
    const slice = masked.slice(segStart, segEnd);
    const nls: number[] = [];
    for (let i = 0; i < slice.length; i++) {
        if (slice.charCodeAt(i) === 10) nls.push(segStart + i);
    }
    if (nls.length === 0) return null;

    for (let k = nls.length - 1; k >= Math.max(0, nls.length - 8); k--) {
        const cs = nls[k] + 1;
        const ple = nls[k];
        const pls = k > 0 ? nls[k - 1] + 1 : segStart;
        if (content.slice(pls, ple).trimEnd().endsWith('\\')) continue;

        let pn = masked.slice(pls, ple).trim();
        let pi = k - 1;
        while (!pn && pi >= 0) {
            const s = pi > 0 ? nls[pi - 1] + 1 : segStart;
            const e = nls[pi];
            if (content.slice(s, e).trimEnd().endsWith('\\')) {
                pn = '__BS__';
                break;
            }
            pn = masked.slice(s, e).trim();
            pi--;
        }
        if (!pn || pn === '__BS__') continue;
        if (/^(?:if|for|while|switch|else)\b/.test(pn)) continue;

        const macroClose = /\)\s*$/.test(pn) && !/[=;{}]/.test(pn.slice(pn.lastIndexOf(')')));
        const bareUpper = /^_*[A-Z][A-Z0-9_]{2,}$/.test(pn);
        if (!macroClose && !bareUpper) continue;

        const candTrim = masked.slice(cs, segEnd).trimStart();
        if (!candTrim) continue;
        const fw = candTrim.match(/^([A-Za-z_]\w*)/);
        if (!fw || !LAYER2_ALLOWED_START_KEYWORDS.has(fw[1]) || LAYER2_FORBIDDEN_START_KEYWORDS.has(fw[1])) continue;

        const fh = parseFuncHeader(masked, cs, segEnd);
        if (fh && cs >= segStart && cs < segEnd && fh.nameOffset >= cs) {
            return { funcHeader: fh, effectiveStart: cs };
        }
    }
    return null;
}

export function resolveTopLevelFuncHeader(
    content: string,
    masked: string,
    segStart: number,
    segEnd: number
): { funcHeader: FuncHeaderResult; effectiveStart: number; viaLayer2: boolean } | null {
    const direct = parseFuncHeader(masked, segStart, segEnd);
    if (direct) return { funcHeader: direct, effectiveStart: segStart, viaLayer2: false };
    const fb = parseFuncHeaderLayer2Fallback(content, masked, segStart, segEnd);
    if (fb) return { funcHeader: fb.funcHeader, effectiveStart: fb.effectiveStart, viaLayer2: true };
    return null;
}

export function classifyBraceKind(
    content: string,
    masked: string,
    segStart: number,
    braceOffset: number,
    scopeStack: string[]
): { kind: string; funcHeader: FuncHeaderResult | null; effectiveStart: number | null } {
    const topScope = scopeStack.length > 0 ? scopeStack[scopeStack.length - 1] : null;
    if (topScope === 'FUNC_OR_BLOCK') {
        return { kind: 'FUNC_OR_BLOCK', funcHeader: null, effectiveStart: null };
    }

    let s = segStart;
    while (s < braceOffset && masked.charCodeAt(s) <= 32) s++;
    let e = braceOffset;
    while (e > s && masked.charCodeAt(e - 1) <= 32) e--;
    const hdrMasked = masked.slice(s, e);
    const hdrRaw = content.slice(s, e);

    if (/^extern\s+"C(?:\+\+)?"$/.test(hdrRaw)) {
        return { kind: 'EXTERN_C_LINKAGE', funcHeader: null, effectiveStart: null };
    }

    const nsMatch = hdrMasked.match(/^(?:inline\s+)?namespace(?:\s+([A-Za-z_]\w*(?:\s*::\s*(?:inline\s+)?[A-Za-z_]\w*)*))?$/);
    if (nsMatch) {
        return { kind: nsMatch[1] ? 'NAMED_NS' : 'UNNAMED_NS', funcHeader: null, effectiveStart: null };
    }

    let pDepth = 0;
    let hasTopEq = false;
    for (let k = s; k < e; k++) {
        const ch = masked.charCodeAt(k);
        if (ch === 40) pDepth++;
        else if (ch === 41 && pDepth > 0) pDepth--;
        else if (ch === 61 && pDepth === 0) { hasTopEq = true; break; }
    }
    if (hasTopEq) {
        return { kind: 'FUNC_OR_BLOCK', funcHeader: null, effectiveStart: null };
    }

    const hdrRes = resolveTopLevelFuncHeader(content, masked, s, e);
    if (hdrRes) {
        return { kind: 'FUNC_OR_BLOCK', funcHeader: hdrRes.funcHeader, effectiveStart: hdrRes.effectiveStart };
    }

    const cleanedForType = hdrMasked
        .replace(/__attribute__\s*\((?:[^()]|\((?:[^()]|\([^)]*\))*\))*\)/g, ' ')
        .replace(/\[\[[^\]]*\]\]/g, ' ')
        .trim();
    if (/^(?:typedef\s+)?(?:class|struct|union|enum(?:\s+(?:class|struct))?)\b/.test(cleanedForType) && !/[()]/.test(cleanedForType)) {
        return { kind: 'CLASS_OR_STRUCT', funcHeader: null, effectiveStart: null };
    }
    if (/^template\s*<[^>]*>\s*(?:class|struct|union)\b/.test(cleanedForType) && !/[()]/.test(cleanedForType)) {
        return { kind: 'CLASS_OR_STRUCT', funcHeader: null, effectiveStart: null };
    }

    return { kind: 'UNKNOWN_SCOPE', funcHeader: null, effectiveStart: null };
}

const LAYER3_PARAM_NON_BINDING_KEYWORDS = new Set([
    ...FUNC_DECL_FORBIDDEN_WORDS,
    'void', 'const', 'volatile', 'restrict', '__restrict', '__restrict__',
    'signed', 'unsigned', 'short', 'long', 'int', 'char', 'bool', 'float', 'double',
    'struct', 'union', 'enum', 'class', 'typename', 'register', 'auto',
    '__user', '__iomem', '__percpu', '__rcu', '__force', '__bitwise',
    '__maybe_unused', '__always_unused', '__unused', '__must_check',
    '__counted_by', '__sized_by', '__attribute__', 'static', 'extern', 'inline'
]);

function splitTopLevelParamCommas(str: string, baseOff: number): Array<{ s: number; e: number }> {
    const segs: Array<{ s: number; e: number }> = [];
    let p = 0, b = 0, a = 0, s0 = 0;
    for (let k = 0; k <= str.length; k++) {
        const c = k < str.length ? str.charCodeAt(k) : 44;
        if (c === 40) p++;
        else if (c === 41 && p > 0) p--;
        else if (c === 91) b++;
        else if (c === 93 && b > 0) b--;
        else if (c === 60) a++;
        else if (c === 62 && a > 0) a--;
        else if (c === 44 && p === 0 && b === 0 && a === 0) {
            segs.push({ s: baseOff + s0, e: baseOff + k });
            s0 = k + 1;
        }
    }
    return segs;
}

export function parseParamListLayer3(
    masked: string,
    paramOpen: number,
    paramClose: number
): {
    funcParamDeclOffsets: Array<{ sym: string; declOffset: number }>;
    boundParams: Array<{ sym: string; declOffset: number; kind: string }>;
    ambiguousSyms: string[];
} {
    const funcParamDeclOffsets: Array<{ sym: string; declOffset: number }> = [];
    const boundParams: Array<{ sym: string; declOffset: number; kind: string }> = [];
    const ambiguousSyms: string[] = [];
    if (typeof paramOpen !== 'number' || typeof paramClose !== 'number' || paramClose <= paramOpen + 1) {
        return { funcParamDeclOffsets, boundParams, ambiguousSyms };
    }
    const inner = masked.slice(paramOpen + 1, paramClose);
    const trimmed = inner.trim();
    if (!trimmed || trimmed === 'void') {
        return { funcParamDeclOffsets, boundParams, ambiguousSyms };
    }
    const segs = splitTopLevelParamCommas(inner, paramOpen + 1);
    const addAmbiguousFromSeg = (segStart: number, segEnd: number) => {
        const segText = masked.slice(segStart, segEnd);
        for (const m of segText.matchAll(/\b([A-Za-z_]\w*)\b/g)) {
            if (!LAYER3_PARAM_NON_BINDING_KEYWORDS.has(m[1])) {
                ambiguousSyms.push(m[1]);
            }
        }
    };

    for (const seg of segs) {
        let s = seg.s, e = seg.e;
        while (s < e && masked.charCodeAt(s) <= 32) s++;
        while (e > s && masked.charCodeAt(e - 1) <= 32) e--;
        if (s >= e) continue;
        const rawSeg = masked.slice(s, e);
        if (rawSeg === '...' || rawSeg === 'void') continue;

        let eqPos = -1, pd = 0;
        for (let k = s; k < e; k++) {
            const ch = masked.charCodeAt(k);
            if (ch === 40) pd++;
            else if (ch === 41 && pd > 0) pd--;
            else if (ch === 61 && pd === 0) { eqPos = k; break; }
        }
        if (eqPos !== -1) {
            e = eqPos;
            while (e > s && masked.charCodeAt(e - 1) <= 32) e--;
            if (s >= e) continue;
        }

        if (masked.charCodeAt(e - 1) === 41) {
            const openP = matchBalancedParenBackward(masked, s, e - 1);
            if (openP === -1) {
                addAmbiguousFromSeg(s, e);
                continue;
            }
            let pre = openP - 1;
            while (pre >= s && masked.charCodeAt(pre) <= 32) pre--;
            if (pre >= s && masked.charCodeAt(pre) === 41) {
                const ptrOpen = matchBalancedParenBackward(masked, s, pre);
                if (ptrOpen !== -1) {
                    const ptrInner = masked.slice(ptrOpen + 1, pre);
                    if (/^\s*\*+\s*$/.test(ptrInner)) {
                        continue;
                    }
                    const m = ptrInner.match(/^\s*\*+\s*(?:const|volatile|restrict|\s)*([A-Za-z_]\w*)\s*(?:\[[^\]]*\])*\s*$/);
                    if (m && !LAYER3_PARAM_NON_BINDING_KEYWORDS.has(m[1])) {
                        const off = ptrOpen + 1 + ptrInner.indexOf(m[1]);
                        boundParams.push({ sym: m[1], declOffset: off, kind: 'FUNC_PTR' });
                        continue;
                    }
                }
                addAmbiguousFromSeg(s, e);
                continue;
            }

            const id = readIdentBackward(masked, s, pre);
            if (id && !LAYER3_PARAM_NON_BINDING_KEYWORDS.has(id.name)) {
                const beforeId = masked.slice(s, id.idStart).trim();
                if (beforeId.length > 0 && /^[A-Za-z_]/.test(beforeId) && !/[=?;{}()+\-/?:&|!]/.test(beforeId)) {
                    funcParamDeclOffsets.push({ sym: id.name, declOffset: id.idStart });
                    boundParams.push({ sym: id.name, declOffset: id.idStart, kind: 'FUNC_TYPE' });
                    continue;
                }
            }

            const attrCleaned = masked.slice(s, e)
                .replace(/__attribute__\s*\((?:[^()]|\((?:[^()]|\([^)]*\))*\))*\)/g, ' ')
                .trim();
            if (attrCleaned && !/[()]/.test(attrCleaned)) {
                const m = attrCleaned.match(/([A-Za-z_]\w*)\s*(?:\[[^\]]*\])*$/);
                if (m && !LAYER3_PARAM_NON_BINDING_KEYWORDS.has(m[1]) && attrCleaned.slice(0, attrCleaned.lastIndexOf(m[1])).trim().length > 0) {
                    const off = s + masked.slice(s, e).lastIndexOf(m[1]);
                    boundParams.push({ sym: m[1], declOffset: off, kind: 'PLAIN' });
                    continue;
                }
            }
            addAmbiguousFromSeg(s, e);
            continue;
        }

        let endNoArr = e;
        while (endNoArr > s && masked.charCodeAt(endNoArr - 1) === 93) {
            let b = 1, k = endNoArr - 2;
            while (k >= s && b > 0) {
                if (masked.charCodeAt(k) === 93) b++;
                else if (masked.charCodeAt(k) === 91) b--;
                k--;
            }
            if (b !== 0) break;
            endNoArr = k + 1;
            while (endNoArr > s && masked.charCodeAt(endNoArr - 1) <= 32) endNoArr--;
        }
        const id = readIdentBackward(masked, s, endNoArr - 1);
        if (id && !LAYER3_PARAM_NON_BINDING_KEYWORDS.has(id.name)) {
            const beforeId = masked.slice(s, id.idStart).trim();
            if (beforeId.length > 0) {
                boundParams.push({ sym: id.name, declOffset: id.idStart, kind: 'PLAIN' });
            }
        }
    }
    return { funcParamDeclOffsets, boundParams, ambiguousSyms };
}

export function analyzeP2tu(content: string, masked: string, isImplFile: boolean, isHeaderFile: boolean): P2tuInfo {
    const len = masked.length;
    const branchPaths: string[] = [''];
    const branchPathMap = new Map<string, number>([['', 0]]);
    const getBranchId = (bp: string): number => {
        let id = branchPathMap.get(bp);
        if (id === undefined) {
            id = branchPaths.length;
            branchPaths.push(bp);
            branchPathMap.set(bp, id);
        }
        return id;
    };

    interface BranchBlock {
        seq: number;
        tag: string;
        elifCount: number;
        hasElse: boolean;
        isCandGuard: boolean;
        entryStack: string[];
        entryCorrupted: boolean;
        branchEndStacks: Array<{ stack: string[]; corrupted: boolean; tag?: string }>;
    }

    const branchStack: BranchBlock[] = [];
    let nextIfSeq = 0;
    let curBranchPath = '';
    let curBranchId = 0;
    const recomputeBranchPath = () => {
        curBranchPath = branchStack.map(b => `b${b.seq}:${b.tag}`).join('/');
        curBranchId = getBranchId(curBranchPath);
    };

    const scopeStack: string[] = [];
    let scopeCorrupted = false;

    const stateSegments: Array<[number, number, number]> = [[0, 0, 0]];
    let lastInUnknown = false;
    let lastCorrupted = false;
    let lastInFunc = false;
    let lastBranchId = 0;
    const pushSegment = (offset: number) => {
        const inUnk = scopeStack.includes('UNKNOWN_SCOPE');
        const cor = scopeCorrupted;
        const inFunc = scopeStack.includes('FUNC_OR_BLOCK');
        if (curBranchId !== lastBranchId || inUnk !== lastInUnknown || cor !== lastCorrupted || inFunc !== lastInFunc) {
            const flags = (inUnk ? 1 : 0) | (cor ? 2 : 0) | (inFunc ? 4 : 0);
            const lastSeg = stateSegments[stateSegments.length - 1];
            if (lastSeg && lastSeg[0] === offset) {
                lastSeg[1] = curBranchId;
                lastSeg[2] = flags;
            } else {
                stateSegments.push([offset, curBranchId, flags]);
            }
            lastBranchId = curBranchId;
            lastInUnknown = inUnk;
            lastCorrupted = cor;
            lastInFunc = inFunc;
        }
    };

    const p2tuStaticDefs: any[] = [];
    const p2tuStaticForwardDecls: any[] = [];
    const p2tuAmbiguousStaticDefs: any[] = [];
    const p2tuClassStaticExcluded: any[] = [];
    const p2tuImplIncludes: any[] = [];
    const p2tuFileMacros: string[] = [];
    const p2tuHdrFuncMacros = new Set<string>();
    const nonCallNameOffsets = new Set<number>();
    const p2tuWeakOrAliasRecords: any[] = [];
    const p2tuFuncDefRawCond: Array<{ sym: string; rawBranchDepth: number; underGuard: boolean; corrupted: boolean }> = [];
    const p2tuAllFileMacrosSet = new Set<string>();
    const p2tuUnparsedTopBraceTokensSet = new Set<string>();
    let seenNonWsBeforeGuard = false;
    let guardState = isHeaderFile ? 'WAITING_IFNDEF' : 'NONE';
    let guardId: string | null = null;
    let guardStackRef: BranchBlock | null = null;
    let codeAfterGuardEndif = false;

    const extractWeakAlias = (rawSlice: string, maskedSlice: string, fh: FuncHeaderResult, isDef: boolean) => {
        const aliasM = rawSlice.match(/(?:\b__alias|\balias)\s*\(\s*"?([A-Za-z_]\w*)"?\s*\)/);
        const hasWeak = /\b__weak\b|__attribute__\s*\(\([^)]*\bweak\b/.test(maskedSlice);
        const hasKsym = /\b__ksym\b/.test(maskedSlice);
        if (aliasM) {
            p2tuWeakOrAliasRecords.push({
                symbolName: fh.sym,
                kind: 'ALIAS_DEF',
                aliasTarget: aliasM[1],
                offset: fh.nameOffset,
                isDefinition: true
            });
        } else if (hasWeak) {
            p2tuWeakOrAliasRecords.push({
                symbolName: fh.sym,
                kind: isDef ? 'WEAK_DEF' : (hasKsym ? 'WEAK_DECL_KSYM' : 'WEAK_DECL_NON_KSYM'),
                aliasTarget: null,
                offset: fh.nameOffset,
                isDefinition: isDef
            });
        }
    };

    const localParamSpans = new Map<string, Array<[number, number, number, boolean]>>();
    const ambiguousParamSpans = new Map<string, Array<[number, number]>>();
    const funcBodyFrameStack: Array<{
        scopeDepth: number;
        bodyStart: number;
        boundParams: Array<{ sym: string; declOffset: number; kind: string }>;
        ambiguousSyms: string[];
        enteredCorrupted: boolean;
    }> = [];

    const finalizeFuncBodyFrame = (
        frame: {
            scopeDepth: number;
            bodyStart: number;
            boundParams: Array<{ sym: string; declOffset: number; kind: string }>;
            ambiguousSyms: string[];
            enteredCorrupted: boolean;
        },
        bodyEnd: number,
        forceCorrupted: boolean
    ) => {
        const corrupted = Boolean(forceCorrupted || frame.enteredCorrupted || scopeCorrupted);
        for (const bp of frame.boundParams) {
            let arr = localParamSpans.get(bp.sym);
            if (!arr) { arr = []; localParamSpans.set(bp.sym, arr); }
            arr.push([frame.bodyStart, bodyEnd, bp.declOffset, corrupted]);
        }
        for (const sym of frame.ambiguousSyms) {
            let arr = ambiguousParamSpans.get(sym);
            if (!arr) { arr = []; ambiguousParamSpans.set(sym, arr); }
            arr.push([frame.bodyStart, bodyEnd]);
        }
    };

    const popRestoredFuncFrames = (bodyEnd: number) => {
        while (funcBodyFrameStack.length > 0 && funcBodyFrameStack[funcBodyFrameStack.length - 1].scopeDepth >= scopeStack.length) {
            finalizeFuncBodyFrame(funcBodyFrameStack.pop()!, bodyEnd, true);
        }
    };

    let stmtStart = 0;
    let parenDepth = 0;
    let lineNum = 1;
    let i = 0;

    const findLogicalDirectiveEnd = (lineStart: number): number => {
        let pos = lineStart;
        let lastLineEnd = lineStart;
        while (pos < len) {
            let nl = masked.indexOf('\n', pos);
            if (nl === -1) nl = len;
            let check = nl - 1;
            if (check >= pos && masked.charCodeAt(check) === 13) check--;
            lastLineEnd = nl;
            if (check >= pos && masked.charCodeAt(check) === 92 && nl < len) {
                lineNum++;
                pos = nl + 1;
                continue;
            }
            break;
        }
        return lastLineEnd;
    };

    const hasScope = (kind: string) => scopeStack.includes(kind);

    while (i < len) {
        const ch = masked.charCodeAt(i);
        if (ch > 32 && guardState === 'CLOSED') {
            codeAfterGuardEndif = true;
        }
        if (ch === 10) {
            lineNum++;
            i++;
            continue;
        }

        if (i === 0 || masked.charCodeAt(i - 1) === 10) {
            let p = i;
            while (p < len && (masked.charCodeAt(p) === 32 || masked.charCodeAt(p) === 9)) p++;
            if (p < len && masked.charCodeAt(p) === 35) {
                const dirEnd = findLogicalDirectiveEnd(p);
                const dirMasked = masked.slice(p, dirEnd).replace(/\\\r?\n/g, ' ');
                const dirRaw = content.slice(p, dirEnd).replace(/\\\r?\n/g, ' ');
                const dm = dirMasked.match(/^#\s*([a-zA-Z_]\w*)(.*)$/s);
                if (dm) {
                    const kw = dm[1];
                    const rest = (dm[2] || '').trim();
                    if (guardState === 'CLOSED') codeAfterGuardEndif = true;
                    if (kw === 'if' || kw === 'ifdef' || kw === 'ifndef') {
                        let isCandGuard = false;
                        if (guardState === 'WAITING_IFNDEF' && !seenNonWsBeforeGuard && branchStack.length === 0) {
                            let gm: RegExpMatchArray | null = null;
                            if (kw === 'ifndef') gm = rest.match(/^([A-Za-z_]\w*)$/);
                            else if (kw === 'if') gm = rest.match(/^!\s*defined\s*\(\s*([A-Za-z_]\w*)\s*\)$|^!\s*defined\s+([A-Za-z_]\w*)$/);
                            if (gm) {
                                guardId = gm[1] || gm[2];
                                guardState = 'WAITING_DEFINE';
                                isCandGuard = true;
                            } else {
                                guardState = 'INVALID';
                            }
                        } else if (guardState === 'WAITING_DEFINE') {
                            guardState = 'INVALID';
                        }
                        const blk: BranchBlock = {
                            seq: nextIfSeq++,
                            tag: 'IF',
                            elifCount: 0,
                            hasElse: false,
                            isCandGuard,
                            entryStack: scopeStack.slice(),
                            entryCorrupted: scopeCorrupted,
                            branchEndStacks: []
                        };
                        if (isCandGuard) guardStackRef = blk;
                        branchStack.push(blk);
                        recomputeBranchPath();
                        pushSegment(dirEnd < len ? dirEnd + 1 : dirEnd);
                    } else if (kw === 'elif') {
                        if (guardState === 'WAITING_DEFINE') guardState = 'INVALID';
                        if (branchStack.length === 0) {
                            scopeCorrupted = true;
                        } else {
                            const blk = branchStack[branchStack.length - 1];
                            if (blk === guardStackRef) { blk.isCandGuard = false; guardState = 'INVALID'; }
                            blk.branchEndStacks.push({ stack: scopeStack.slice(), corrupted: scopeCorrupted });
                            blk.elifCount++;
                            blk.tag = `ELIF#${blk.elifCount}`;
                            scopeStack.length = 0;
                            for (const sk of blk.entryStack) scopeStack.push(sk);
                            popRestoredFuncFrames(dirEnd < len ? dirEnd + 1 : dirEnd);
                            scopeCorrupted = scopeCorrupted || blk.entryCorrupted;
                        }
                        recomputeBranchPath();
                        pushSegment(dirEnd < len ? dirEnd + 1 : dirEnd);
                    } else if (kw === 'else') {
                        if (guardState === 'WAITING_DEFINE') guardState = 'INVALID';
                        if (branchStack.length === 0) {
                            scopeCorrupted = true;
                        } else {
                            const blk = branchStack[branchStack.length - 1];
                            if (blk === guardStackRef) { blk.isCandGuard = false; guardState = 'INVALID'; }
                            blk.branchEndStacks.push({ stack: scopeStack.slice(), corrupted: scopeCorrupted });
                            blk.hasElse = true;
                            blk.tag = 'ELSE';
                            scopeStack.length = 0;
                            for (const sk of blk.entryStack) scopeStack.push(sk);
                            popRestoredFuncFrames(dirEnd < len ? dirEnd + 1 : dirEnd);
                            scopeCorrupted = scopeCorrupted || blk.entryCorrupted;
                        }
                        recomputeBranchPath();
                        pushSegment(dirEnd < len ? dirEnd + 1 : dirEnd);
                    } else if (kw === 'endif') {
                        if (guardState === 'WAITING_DEFINE') guardState = 'INVALID';
                        if (branchStack.length === 0) {
                            scopeCorrupted = true;
                        } else {
                            const blk = branchStack.pop()!;
                            if (blk === guardStackRef) {
                                guardState = (guardState === 'ACTIVE' && blk.isCandGuard) ? 'CLOSED' : 'INVALID';
                            }
                            blk.branchEndStacks.push({ stack: scopeStack.slice(), corrupted: scopeCorrupted });
                            if (!blk.hasElse) {
                                blk.branchEndStacks.push({
                                    stack: blk.entryStack.slice(),
                                    corrupted: blk.entryCorrupted,
                                    tag: `b${blk.seq}:IMPLICIT_FALSE`
                                });
                            }
                            const first = blk.branchEndStacks[0];
                            let allMatch = !first.corrupted;
                            for (let bIdx = 1; bIdx < blk.branchEndStacks.length && allMatch; bIdx++) {
                                const cur = blk.branchEndStacks[bIdx];
                                if (cur.corrupted || !scopeArraysEqual(first.stack, cur.stack)) {
                                    allMatch = false;
                                }
                            }
                            if (!allMatch) {
                                scopeCorrupted = true;
                            } else {
                                scopeStack.length = 0;
                                for (const sk of first.stack) scopeStack.push(sk);
                                popRestoredFuncFrames(dirEnd < len ? dirEnd + 1 : dirEnd);
                            }
                        }
                        recomputeBranchPath();
                        pushSegment(dirEnd < len ? dirEnd + 1 : dirEnd);
                    } else if (kw === 'define') {
                        const defM = dirMasked.match(/^#\s*define\s+([A-Za-z_]\w*)(\()?/);
                        if (defM) {
                            const mSym = defM[1];
                            p2tuAllFileMacrosSet.add(mSym);
                            if (guardState === 'WAITING_DEFINE') {
                                if (mSym === guardId && !defM[2]) guardState = 'ACTIVE';
                                else guardState = 'INVALID';
                            }
                            const mKind = defM[2] === '(' ? 'FUNCTION_LIKE' : 'OBJECT_LIKE';
                            const symPosInMasked = masked.indexOf(mSym, p + 1);
                            if (symPosInMasked !== -1 && symPosInMasked < dirEnd && mKind === 'FUNCTION_LIKE') {
                                nonCallNameOffsets.add(symPosInMasked);
                            }
                            if (isHeaderFile && mKind === 'FUNCTION_LIKE') {
                                p2tuHdrFuncMacros.add(mSym);
                            }
                            if (isImplFile) {
                                p2tuFileMacros.push(mSym);
                            }
                        } else if (guardState === 'WAITING_DEFINE') {
                            guardState = 'INVALID';
                        }
                    } else if (kw === 'include') {
                        if (guardState === 'WAITING_IFNDEF' || guardState === 'WAITING_DEFINE') {
                            guardState = 'INVALID';
                        }
                        if (isImplFile) {
                            const incM = dirRaw.match(/^#\s*include\s+(["<])([^">]+)([">])/);
                            if (incM && incM[2]) {
                                p2tuImplIncludes.push({
                                    target: incM[2],
                                    includeDirectiveOffset: dirEnd,
                                    branchPath: curBranchPath,
                                    inUnknownScope: hasScope('UNKNOWN_SCOPE'),
                                    scopeCorrupted
                                });
                            }
                        }
                    } else {
                        if (guardState === 'WAITING_IFNDEF' || guardState === 'WAITING_DEFINE') {
                            guardState = 'INVALID';
                        }
                    }
                }
                i = dirEnd < len ? dirEnd + 1 : dirEnd;
                if (dirEnd < len && masked.charCodeAt(dirEnd) === 10) lineNum++;
                stmtStart = i;
                parenDepth = 0;
                continue;
            }
        }

        if (ch > 32) {
            if (guardState === 'WAITING_IFNDEF' || guardState === 'WAITING_DEFINE') {
                guardState = 'INVALID';
            }
            seenNonWsBeforeGuard = true;
        }

        if (ch === 40) {
            parenDepth++;
        } else if (ch === 41) {
            if (parenDepth > 0) parenDepth--;
        } else if (ch === 59 && parenDepth === 0) {
            const inFuncOrBlock = hasScope('FUNC_OR_BLOCK');
            if (!inFuncOrBlock) {
                const hdrRes = resolveTopLevelFuncHeader(content, masked, stmtStart, i);
                const fh = hdrRes ? hdrRes.funcHeader : null;
                if (fh) {
                    nonCallNameOffsets.add(fh.nameOffset);
                    if (!hasScope('CLASS_OR_STRUCT')) {
                        const effS = hdrRes!.effectiveStart != null ? hdrRes!.effectiveStart : stmtStart;
                        extractWeakAlias(content.slice(effS, i), masked.slice(effS, i), fh, false);
                    }
                    const p3 = parseParamListLayer3(masked, fh.paramOpen, fh.paramClose);
                    for (const fpDecl of p3.funcParamDeclOffsets) {
                        nonCallNameOffsets.add(fpDecl.declOffset);
                    }
                    const inUnk = hasScope('UNKNOWN_SCOPE');
                    const inCls = hasScope('CLASS_OR_STRUCT');
                    const inUnnamedNs = hasScope('UNNAMED_NS');
                    if ((fh.isStatic || inUnnamedNs) && !inCls) {
                        if (scopeCorrupted || inUnk) {
                            p2tuAmbiguousStaticDefs.push({
                                sym: fh.sym,
                                offset: fh.nameOffset,
                                branchPath: curBranchPath,
                                kind: 'DECL_IN_AMBIGUOUS_SCOPE'
                            });
                        } else {
                            p2tuStaticForwardDecls.push({
                                sym: fh.sym,
                                priorStaticDeclOffset: i + 1,
                                branchPath: curBranchPath
                            });
                        }
                    } else if (fh.isStatic && inCls) {
                        p2tuClassStaticExcluded.push({
                            line: lineNum,
                            offset: i + 1,
                            symbol: fh.sym,
                            enclosingTypeKind: 'CLASS_OR_STRUCT',
                            kind: 'DECL'
                        });
                    }
                }
            }
            stmtStart = i + 1;
        } else if (ch === 123) {
            const clsRes = classifyBraceKind(content, masked, stmtStart, i, scopeStack);
            const prePushInFuncOrBlock = hasScope('FUNC_OR_BLOCK');
            if (clsRes.funcHeader) {
                const fh = clsRes.funcHeader;
                nonCallNameOffsets.add(fh.nameOffset);
                const p3 = parseParamListLayer3(masked, fh.paramOpen, fh.paramClose);
                for (const fpDecl of p3.funcParamDeclOffsets) {
                    nonCallNameOffsets.add(fpDecl.declOffset);
                }
                if (!prePushInFuncOrBlock && !hasScope('CLASS_OR_STRUCT')) {
                    const effS = clsRes.effectiveStart != null ? clsRes.effectiveStart : stmtStart;
                    extractWeakAlias(content.slice(effS, i), masked.slice(effS, i), fh, true);
                    p2tuFuncDefRawCond.push({
                        sym: fh.sym,
                        rawBranchDepth: branchStack.length,
                        underGuard: Boolean(guardStackRef && branchStack.includes(guardStackRef)),
                        corrupted: scopeCorrupted || hasScope('UNKNOWN_SCOPE')
                    });
                }
                if (!prePushInFuncOrBlock && (p3.boundParams.length > 0 || p3.ambiguousSyms.length > 0)) {
                    funcBodyFrameStack.push({
                        scopeDepth: scopeStack.length,
                        bodyStart: i + 1,
                        boundParams: p3.boundParams,
                        ambiguousSyms: p3.ambiguousSyms,
                        enteredCorrupted: scopeCorrupted
                    });
                }
                const inUnk = hasScope('UNKNOWN_SCOPE');
                const inCls = hasScope('CLASS_OR_STRUCT');
                const inFuncOrBlock = hasScope('FUNC_OR_BLOCK');
                const inUnnamedNs = hasScope('UNNAMED_NS');
                if (!inFuncOrBlock && (fh.isStatic || inUnnamedNs)) {
                    if (inCls) {
                        p2tuClassStaticExcluded.push({
                            line: lineNum,
                            offset: i + 1,
                            symbol: fh.sym,
                            enclosingTypeKind: 'CLASS_OR_STRUCT',
                            kind: 'DEF'
                        });
                    } else if (scopeCorrupted || inUnk) {
                        p2tuAmbiguousStaticDefs.push({
                            sym: fh.sym,
                            offset: fh.nameOffset,
                            branchPath: curBranchPath,
                            kind: 'DEF_IN_AMBIGUOUS_SCOPE'
                        });
                    } else {
                        p2tuStaticDefs.push({
                            sym: fh.sym,
                            defOffset: fh.nameOffset,
                            defBodyOffset: i + 1,
                            branchPath: curBranchPath,
                            isUnnamedNs: inUnnamedNs,
                            isStatic: fh.isStatic
                        });
                    }
                }
            } else if (!prePushInFuncOrBlock && !hasScope('CLASS_OR_STRUCT') && !hasScope('UNKNOWN_SCOPE') && clsRes.kind === 'UNKNOWN_SCOPE') {
                for (const tm of masked.slice(stmtStart, i).matchAll(/\b([A-Za-z_]\w*)\b/g)) {
                    p2tuUnparsedTopBraceTokensSet.add(tm[1]);
                }
            }
            scopeStack.push(clsRes.kind);
            pushSegment(i + 1);
            stmtStart = i + 1;
            parenDepth = 0;
        } else if (ch === 125) {
            if (scopeStack.length === 0) {
                scopeCorrupted = true;
            } else {
                scopeStack.pop();
                if (funcBodyFrameStack.length > 0 && funcBodyFrameStack[funcBodyFrameStack.length - 1].scopeDepth === scopeStack.length) {
                    finalizeFuncBodyFrame(funcBodyFrameStack.pop()!, i, false);
                }
            }
            pushSegment(i);
            stmtStart = i + 1;
            parenDepth = 0;
        }
        i++;
    }

    if (branchStack.length > 0 || scopeStack.length > 0) {
        scopeCorrupted = true;
        pushSegment(len);
    }
    while (funcBodyFrameStack.length > 0) {
        finalizeFuncBodyFrame(funcBodyFrameStack.pop()!, len, true);
    }
    const p2tuGuardVerified = Boolean(guardState === 'CLOSED' && !codeAfterGuardEndif && !scopeCorrupted);
    const p2tuFuncDefCondMap = new Map<string, { sym: string; effDepthMax: number; hasCorrupted: boolean; count: number }>();
    for (const d of p2tuFuncDefRawCond) {
        const effDepth = d.rawBranchDepth - (p2tuGuardVerified && d.underGuard ? 1 : 0);
        let cur = p2tuFuncDefCondMap.get(d.sym);
        if (!cur) {
            cur = { sym: d.sym, effDepthMax: effDepth, hasCorrupted: d.corrupted, count: 1 };
            p2tuFuncDefCondMap.set(d.sym, cur);
        } else {
            if (effDepth > cur.effDepthMax) cur.effDepthMax = effDepth;
            if (d.corrupted) cur.hasCorrupted = true;
            cur.count++;
        }
    }

    return {
        branchPaths,
        stateSegments,
        p2tuStaticDefs,
        p2tuStaticForwardDecls,
        p2tuAmbiguousStaticDefs,
        p2tuClassStaticExcluded,
        p2tuImplIncludes,
        p2tuFileMacros,
        p2tuHdrFuncMacros,
        nonCallNameOffsets,
        localParamSpans,
        ambiguousParamSpans,
        p2tuWeakOrAliasRecords,
        p2tuFuncDefCond: Array.from(p2tuFuncDefCondMap.values()),
        p2tuAllFileMacros: Array.from(p2tuAllFileMacrosSet),
        p2tuUnparsedTopBraceTokens: Array.from(p2tuUnparsedTopBraceTokensSet),
        p2tuGuardVerified,
        scopeCorruptedAtEof: scopeCorrupted
    };
}

export function findStateSegment(stateSegments: Array<[number, number, number]>, offset: number): [number, number, number] | null {
    if (!Array.isArray(stateSegments) || stateSegments.length === 0) return null;
    if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < stateSegments[0][0]) return null;
    let lo = 0;
    let hi = stateSegments.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        if (stateSegments[mid][0] <= offset) lo = mid;
        else hi = mid - 1;
    }
    return stateSegments[lo];
}

export function verifyAllCallSitesForRef(refObj: any, content: string, maskedForFunc: string, p2tuInfo: P2tuInfo): boolean {
    if (!refObj || typeof refObj._csCount !== 'number' || refObj._csCount < 1 || !Number.isInteger(refObj._csCount)) {
        return false;
    }
    if (!p2tuInfo || !Array.isArray(p2tuInfo.stateSegments) || p2tuInfo.stateSegments.length === 0) {
        return false;
    }
    const sym = refObj.target;
    if (!sym || typeof sym !== 'string') return false;
    const more = refObj._csMore;
    if (more !== null && more !== undefined) {
        if (!Array.isArray(more) || more.length % 3 !== 0) return false;
        if (1 + (more.length / 3) !== refObj._csCount) return false;
    } else if (refObj._csCount !== 1) {
        return false;
    }

    let prevOff = -1;
    for (let k = 0; k < refObj._csCount; k++) {
        const off = k === 0 ? refObj._csOff0 : more[(k - 1) * 3];
        const br = k === 0 ? refObj._csBr0 : more[(k - 1) * 3 + 1];
        const flg = k === 0 ? refObj._csFlg0 : more[(k - 1) * 3 + 2];

        if (typeof off !== 'number' || !Number.isInteger(off) || off < 0 || off + sym.length > content.length) {
            return false;
        }
        if (off <= prevOff) return false;
        prevOff = off;

        if (maskedForFunc.slice(off, off + sym.length) !== sym || content.slice(off, off + sym.length) !== sym) {
            return false;
        }
        if (p2tuInfo.nonCallNameOffsets && p2tuInfo.nonCallNameOffsets.has(off)) {
            return false;
        }
        if ((flg & 8) !== 0) return false;
        const seg = findStateSegment(p2tuInfo.stateSegments, off);
        if (!seg || seg[1] !== br || seg[2] !== (flg & 7)) return false;
        if ((seg[2] & 4) === 0) return false;
        if ((seg[2] & 1) !== 0) return false;
        if ((seg[2] & 2) !== 0) return false;
    }
    return true;
}

export class CppScanner implements LanguageScanner {
    static beginRunContext(ctx: RunContextLike | null | undefined): void {
        if (!ctx) return;
        if (activeRunContexts.size > 0) {
            ctx.concurrentOverlapDetected = true;
            for (const existing of activeRunContexts) {
                existing.concurrentOverlapDetected = true;
            }
        }
        activeRunContexts.add(ctx);
    }

    static endRunContext(ctx: RunContextLike | null | undefined): void {
        if (!ctx) return;
        activeRunContexts.delete(ctx);
    }

    static getActiveRunContextCount(): number {
        return activeRunContexts.size;
    }

    static getSafeActiveRunContext(): RunContextLike | null {
        if (activeRunContexts.size !== 1) return null;
        const first = activeRunContexts.values().next().value;
        if (!first || first.concurrentOverlapDetected) return null;
        return first;
    }

    static _stampOrigin<T extends Record<string, any>>(ref: T): T {
        const safeCtx = CppScanner.getSafeActiveRunContext();
        if (safeCtx && safeCtx.currentCanonicalFileId) {
            (ref as any).originRefId = `${safeCtx.runId}::${safeCtx.currentCanonicalFileId}::scanRef#${safeCtx.nextScanRefSeq++}`;
        } else {
            (ref as any).originRefId = null;
        }
        return ref;
    }

    supportsExtension(ext: string): boolean {
        return ['.cpp', '.h', '.c', '.hpp', '.cc', '.inc', '.inl', '.hh'].includes(ext);
    }

    parse(content: string, summary: CodeSummary, filePath?: string): void {
        const lowerFp = (filePath || '').toLowerCase();
        const isImplFile = lowerFp.endsWith('.c') || lowerFp.endsWith('.cpp') || lowerFp.endsWith('.cc');
        const isHeaderFile = lowerFp.endsWith('.h') || lowerFp.endsWith('.hpp') || lowerFp.endsWith('.hh') || lowerFp.endsWith('.hxx');

        // C++ 클래스 및 구조체
        const classRegex = /(?:class|struct)\s+([a-zA-Z0-9_:]+)[\s{:]/gm;
        let match: RegExpExecArray | null;
        while ((match = classRegex.exec(content)) !== null) {
            const className = match[1];
            if (className && !summary.classes.includes(className)) {
                summary.classes.push(className);
            }
        }

        // C/C++ 함수 ([C1] 오프셋·줄바꿈 보존 마스킹된 코드에서만 선언/정의 탐색 + 공백줄 역추적 차단 가드)
        const maskedForFunc = maskNonCodePreservingOffsets(content);
        const funcRegex = /^[ \t]*(?=[^\s\n])([^()={};\n]+?)\s*\([^)]*\)\s*(?:const)?\s*({|;)/gm;
        const suspiciousLogCount = new Map<string, number>();

        while ((match = funcRegex.exec(maskedForFunc)) !== null) {
            const prefix = match[1].trim();
            const suffix = match[2];
            const isSingleWord = /^[a-zA-Z_]\w*$/.test(prefix);
            if (isSingleWord) {
                continue;
            }
            const prefixWords = prefix.split(/[\s*&~:]+/).filter(w => w.length > 0);
            const forbiddenWords = new Set(['return', 'goto', 'asm', 'volatile', 'sizeof', 'typeof', 'alignof', 'offsetof', 'min', 'max', 'likely', 'unlikely', 'container_of', 'EXPORT_SYMBOL', 'EXPORT_SYMBOL_GPL']);
            if (prefixWords.some(w => forbiddenWords.has(w)) || prefix.includes('}')) {
                continue;
            }
            const nameMatch = prefix.match(/([a-zA-Z_~]\w*)$/);
            if (nameMatch) {
                const funcName = nameMatch[1];
                const sampleTargets = new Set(['callback', 'invoke', 'from', 'name', 'func', 'f', 'drop', 'parse', 'deref', 'BPF_PROG', 'EM', 'CHAN2G', 'IS_ENABLED']);
                if (suffix === '{' && sampleTargets.has(funcName)) {
                    const count = suspiciousLogCount.get(funcName) || 0;
                    if (count < 5) {
                        suspiciousLogCount.set(funcName, count + 1);
                        console.log(`\n[DEF_SAMPLE]\nName: ${funcName}\nPrefix:\n${prefix}\nRaw:\n${match[0]}\nFile: ${filePath}\n`);
                    }
                }
                const ctrlKeys = new Set(['if', 'for', 'while', 'switch', 'do', 'return', 'sizeof', 'typeof', 'case', 'goto']);
                const storKeys = new Set(['static', 'extern', 'inline']);
                const typeKeys = new Set(['int', 'void', 'char', 'struct', 'union', 'enum', 'long', 'short', 'unsigned', 'signed', 'float', 'double']);
                let cat = 'NORMAL';
                const fullMatch = match[0];
                if (ctrlKeys.has(funcName)) {
                    cat = 'CTRL';
                } else if (storKeys.has(funcName)) {
                    cat = 'STOR';
                } else if (typeKeys.has(funcName)) {
                    cat = 'TYPE';
                } else if (prefix.includes('#')) {
                    cat = 'PREP';
                } else if (fullMatch.includes('(struct ') || fullMatch.includes('(union ') || fullMatch.includes('){')) {
                    cat = 'COMPOUND';
                } else if (prefix.includes('/*') || prefix.includes('//') || prefix.trim().startsWith('*')) {
                    cat = 'COMMENT';
                } else if (prefix.includes('=')) {
                    cat = 'ASSIGN';
                } else if (prefix.includes('->') || prefix.includes('.')) {
                    cat = 'PTR';
                }
                const tag = `|${suffix === '{' ? 'DEF' : 'DCL'}_${cat}`;
                const taggedName = funcName + tag;
                if (!summary.functions.includes(taggedName)) {
                    summary.functions.push(taggedName);
                }
            }
        }

        // [P2-TU] Scope, preprocBranchPath, macro, static, and direct impl-include metadata pass
        const p2tuInfo = analyzeP2tu(content, maskedForFunc, isImplFile, isHeaderFile);
        const sAny = summary as any;
        sAny.p2tuBranchPaths = p2tuInfo.branchPaths;
        sAny.p2tuStaticDefs = p2tuInfo.p2tuStaticDefs;
        sAny.p2tuStaticForwardDecls = p2tuInfo.p2tuStaticForwardDecls;
        sAny.p2tuAmbiguousStaticDefs = p2tuInfo.p2tuAmbiguousStaticDefs;
        sAny.p2tuClassStaticExcluded = p2tuInfo.p2tuClassStaticExcluded;
        sAny.p2tuImplIncludes = p2tuInfo.p2tuImplIncludes;
        sAny.p2tuFileMacros = p2tuInfo.p2tuFileMacros;
        sAny.p2tuHdrFuncMacros = p2tuInfo.p2tuHdrFuncMacros;
        sAny.p2tuScopeCorruptedAtEof = p2tuInfo.scopeCorruptedAtEof;
        sAny.p2tuWeakOrAliasRecords = p2tuInfo.p2tuWeakOrAliasRecords;
        sAny.p2tuFuncDefCond = p2tuInfo.p2tuFuncDefCond;
        sAny.p2tuAllFileMacros = p2tuInfo.p2tuAllFileMacros;
        sAny.p2tuUnparsedTopBraceTokens = p2tuInfo.p2tuUnparsedTopBraceTokens;
        sAny.p2tuGuardVerified = p2tuInfo.p2tuGuardVerified;
        sAny.p2tuLocalParamShadowSuppressed = [];

        // C/C++ 인클루드
        const lines = content.split('\n');
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const isCommented = trimmed.startsWith('//') || trimmed.startsWith('/*');
            const isPendingOrDeleted = /\[SYNAPSE_(?:PENDING|DELETED)/.test(line);
            if (isCommented && !isPendingOrDeleted) continue;

            const includeMatch = trimmed.match(/(?:#\s*include|#include)\s+(["<])([^">]+)([">])/);
            if (includeMatch) {
                summary.hasImportSignature = true;
                const quoteType = includeMatch[1];
                const ref = includeMatch[2];
                const cleanRef = ref;
                if (quoteType === '"') {
                    if (cleanRef && !summary.references.some(r => r.target === cleanRef)) {
                        const type = 'dependency';
                        const idMatch = line.match(/\[SYNAPSE(?:_PENDING|_DELETED)?:([^\]]+)\]/);
                        const nodeId = idMatch ? idMatch[1] : undefined;
                        summary.references.push(CppScanner._stampOrigin({ target: cleanRef, type, nodeId, isApproved: !isPendingOrDeleted, provenance: EdgeProvenance.INCLUDE_DIRECTIVE }));
                    }
                } else if (quoteType === '<') {
                    const systemLib = ref.split('/')[0];
                    const standardLibs = ['iostream', 'vector', 'string', 'map', 'set', 'algorithm', 'stdio.h', 'stdlib.h', 'stdint.h', 'stdbool.h', 'cmath', 'cstdio', 'memory', 'thread', 'mutex', 'future', 'chrono'];
                    if (!standardLibs.includes(systemLib)) {
                        if (cleanRef && !summary.references.some(r => r.target === cleanRef)) {
                            summary.references.push(CppScanner._stampOrigin({ target: cleanRef, type: 'dependency', provenance: EdgeProvenance.INCLUDE_DIRECTIVE }));
                        }
                    } else {
                        if (!summary.references.some(r => r.target === systemLib)) {
                            summary.references.push(CppScanner._stampOrigin({ target: systemLib, type: 'dependency', provenance: EdgeProvenance.INCLUDE_DIRECTIVE, isStdAngleInclude: true } as any));
                        }
                    }
                }
            }
        }

        // [v0.3.34.40] Phase 3-1: C/C++ 함수 호출 (CALL 추출)
        const probe = content.length > 2048 ? content.slice(0, 2048) : content;
        const defineCount = (probe.match(/#define\s/g) || []).length;
        const lineCount = (probe.match(/\n/g) || []).length || 1;
        let isDefineHeavy = false;
        if (filePath && (filePath.endsWith('.h') || filePath.endsWith('.hpp'))) {
            isDefineHeavy = (defineCount / lineCount) > 0.5;
        }
        if (!isDefineHeavy) {
            const callRegex = /\b([a-zA-Z_]\w*)\s*\(/g;
            const kernelMacroIgnoreSet = new Set([
                'if', 'for', 'while', 'switch', 'return', 'sizeof', 'typeof', 'alignof',
                'catch', 'static_cast', 'reinterpret_cast', 'const_cast', 'dynamic_cast',
                'template', 'using', 'static', 'explicit',
                '__attribute__', '__always_inline', '__maybe_unused', '__init', '__exit',
                '__cold', '__visible', '__latent_entropy', '__printf', '__scanf',
                'likely', 'unlikely',
                'WARN', 'WARN_ON', 'WARN_ON_ONCE', 'BUG', 'BUG_ON', 'VM_WARN_ON', 'lockdep_assert_held',
                'IS_ENABLED', 'IS_BUILTIN', 'IS_MODULE', 'IS_ERR', 'IS_ERR_OR_NULL', 'PTR_ERR', 'ERR_PTR',
                'BUILD_BUG_ON', 'BUILD_BUG_ON_MSG', 'static_assert',
                'container_of', 'container_of_const', 'offsetof',
                'module_init', 'module_exit',
                'subsys_initcall', 'device_initcall', 'late_initcall', 'core_initcall',
                'min', 'max', 'clamp', 'roundup', 'rounddown', 'ARRAY_SIZE'
            ]);
            const segs = p2tuInfo.stateSegments;
            let segIdx = 0;
            const apiCallRefByTarget = new Map<string, any>();
            for (const existingRef of summary.references) {
                if (existingRef.type === 'api_call') {
                    apiCallRefByTarget.set(existingRef.target, existingRef);
                }
            }
            while ((match = callRegex.exec(maskedForFunc)) !== null) {
                const funcName = match[1];
                if (kernelMacroIgnoreSet.has(funcName)) continue;
                const callOffset = match.index;
                const isCallSite = !p2tuInfo.nonCallNameOffsets.has(callOffset);
                if (!isCallSite) continue;
                while (segIdx + 1 < segs.length && segs[segIdx + 1][0] <= callOffset) {
                    segIdx++;
                }
                const curSeg = segs[segIdx];
                let csFlg = curSeg[2];
                let prevChIdx = callOffset - 1;
                while (prevChIdx >= 0 && maskedForFunc.charCodeAt(prevChIdx) <= 32) prevChIdx--;
                const isMemberOrScopedAccess = prevChIdx >= 0 && (
                    maskedForFunc.charCodeAt(prevChIdx) === 46 ||
                    (prevChIdx >= 1 && maskedForFunc.charCodeAt(prevChIdx) === 62 && maskedForFunc.charCodeAt(prevChIdx - 1) === 45) ||
                    (prevChIdx >= 1 && maskedForFunc.charCodeAt(prevChIdx) === 58 && maskedForFunc.charCodeAt(prevChIdx - 1) === 58)
                );
                if (!isMemberOrScopedAccess) {
                    const ambSpans = p2tuInfo.ambiguousParamSpans.get(funcName);
                    const isAmbHit = Boolean(ambSpans && ambSpans.some(sp => callOffset >= sp[0] && callOffset < sp[1]));
                    const paramSpans = p2tuInfo.localParamSpans.get(funcName);
                    const matchedParamSpan = paramSpans ? paramSpans.find(sp => callOffset >= sp[0] && callOffset < sp[1]) : null;
                    if (isAmbHit || (matchedParamSpan && matchedParamSpan[3])) {
                        csFlg = csFlg | 8;
                    } else if (matchedParamSpan) {
                        sAny.p2tuLocalParamShadowSuppressed.push({
                            symbolName: funcName,
                            callOffset,
                            paramDeclOffset: matchedParamSpan[2],
                            bodyStart: matchedParamSpan[0],
                            bodyEnd: matchedParamSpan[1]
                        });
                        continue;
                    }
                }
                let refObj = apiCallRefByTarget.get(funcName);
                if (!refObj) {
                    refObj = CppScanner._stampOrigin({
                        target: funcName,
                        type: 'api_call',
                        provenance: EdgeProvenance.FUNCTION_CALL,
                        _csCount: 0,
                        _csOff0: 0,
                        _csBr0: 0,
                        _csFlg0: 0,
                        _csMore: null,
                        _allCallSitesVerifiedExec: false
                    });
                    apiCallRefByTarget.set(funcName, refObj);
                    summary.references.push(refObj);
                }
                if (refObj._csCount === 0) {
                    refObj._csOff0 = callOffset;
                    refObj._csBr0 = curSeg[1];
                    refObj._csFlg0 = csFlg;
                } else {
                    if (!refObj._csMore) refObj._csMore = [];
                    refObj._csMore.push(callOffset, curSeg[1], csFlg);
                }
                refObj._csCount++;
            }
            for (const refObj of apiCallRefByTarget.values()) {
                if (refObj.provenance === EdgeProvenance.FUNCTION_CALL) {
                    refObj._allCallSitesVerifiedExec = verifyAllCallSitesForRef(refObj, content, maskedForFunc, p2tuInfo);
                }
            }
        } else {
            sAny.parseStatus = 'SKIPPED';
            sAny.parseReason = 'DEFINE_HEAVY';
        }
    }
}
