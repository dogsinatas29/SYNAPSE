import * as path from 'path';
import { CodeSummary } from './FileScanner';

export interface DirNode {
    name: string;
    path: string;
    children: Map<string, DirNode>;
    files: number;
    semanticPath: string[];
}

const BOILERPLATE = new Set(['src', 'main', 'test', 'java', 'kotlin', 'androidTest', 'resources', 'assets']);

const DOC_EXTENSIONS = new Set(['.md', '.mdx', '.rst', '.adoc', '.txt']);

function isContextVault(filePath: string, fileName: string): boolean {
    const lowerPath = filePath.toLowerCase();
    return lowerPath.includes('.synapse_contexts') ||
        (fileName.toLowerCase().startsWith('session_') && (lowerPath.endsWith('.json') || lowerPath.endsWith('.txt')));
}

function isDoc(filePath: string, fileName: string): boolean {
    const lowerPath = filePath.toLowerCase();
    const ext = path.extname(lowerPath);
    const fName = fileName.toLowerCase();
    if (lowerPath.endsWith('.md')) return true;
    if (lowerPath.includes('.synapse_contexts')) return true;
    if (!DOC_EXTENSIONS.has(ext)) return false;
    return fName.includes('report') ||
        fName.startsWith('session_') ||
        lowerPath.includes('mile_stone') ||
        lowerPath.includes('release_note') ||
        lowerPath.includes('milestone');
}

export function buildDirectoryTree(summaries: { filePath: string; summary: CodeSummary }[]): DirNode {
    const rootDir: DirNode = { name: 'root', path: '', children: new Map(), files: 0, semanticPath: [] };

    for (const item of summaries) {
        const fileName = path.basename(item.filePath, path.extname(item.filePath));
        if (isContextVault(item.filePath, fileName)) continue;
        if (isDoc(item.filePath, fileName)) continue;

        const relPath = path.dirname(item.filePath);
        if (relPath && relPath !== '.' && relPath !== '/' && !path.isAbsolute(relPath)) {
            const rawParts = relPath.split(/[\\/]/).filter(p => p && p !== '.' && p !== '..');
            const parts = rawParts.filter(p => !BOILERPLATE.has(p));

            let curr = rootDir;
            for (const p of parts) {
                if (!curr.children.has(p)) {
                    curr.children.set(p, { name: p, path: curr.path ? `${curr.path}/${p}` : p, children: new Map(), files: 0, semanticPath: [] });
                }
                curr = curr.children.get(p)!;
            }
            curr.files++;
        }
    }

    computeSemanticPaths(rootDir, []);
    return rootDir;
}

export function computeSemanticPaths(node: DirNode, currentPath: string[]): void {
    const isPassthrough = node.children.size === 1 && node.files === 0 && node.name !== 'root';
    let nextPath = [...currentPath];

    if (!isPassthrough && node.name !== 'root') {
        nextPath.push(node.name);
    }

    node.semanticPath = nextPath;

    for (const child of node.children.values()) {
        computeSemanticPaths(child, nextPath);
    }
}

export function isDocFile(filePath: string): boolean {
    const fileName = path.basename(filePath, path.extname(filePath));
    return isDoc(filePath, fileName);
}
