import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import { collectDiffRightLines } from "../../core/diff.js";
import type { CodeSnippet, DiffFile } from "../../core/types.js";
import { isSecretFile } from "../agents/router.js";
import { findCalledNames, selectCalleeSnippets, type CalledName } from "./callees.js";
import { findChangedDefinitions, selectCallerSnippets, type ChangedSymbol, type SourceFile } from "./callers.js";
import { resolveImports } from "./imports.js";
import { isSupportedSourceFile, loadSymbolExtractor, type SymbolExtractor } from "./symbols.js";

interface CodebaseContextInput {
  readonly cwd: string;
  readonly files: readonly DiffFile[];
  readonly signal?: AbortSignal | undefined;
}

interface CodebaseContextOutcome {
  readonly snippets: readonly CodeSnippet[];
  readonly note?: string;
}

const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_REPO_FILES = 5000;

function isContextCandidate(filePath: string): boolean {
  return isSupportedSourceFile(filePath) && !isSecretFile(filePath);
}

async function openWithoutFollowingLinks(absolutePath: string): Promise<FileHandle | undefined> {
  try {
    return await open(absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ELOOP")) {
      return undefined;
    }
    throw error;
  }
}

async function readRegularFile(cwd: string, filePath: string): Promise<string | undefined> {
  const handle = await openWithoutFollowingLinks(path.join(cwd, filePath));
  if (handle === undefined) {
    return undefined;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_SOURCE_BYTES) {
      return undefined;
    }
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

interface ChangedCode {
  readonly changedSymbols: readonly ChangedSymbol[];
  readonly calledNames: readonly CalledName[];
}

async function analyzeChangedFiles(
  cwd: string,
  files: readonly DiffFile[],
  repoPaths: ReadonlySet<string>,
  extract: SymbolExtractor,
): Promise<ChangedCode> {
  const changedSymbols: ChangedSymbol[] = [];
  const calledNames: CalledName[] = [];
  for (const file of files) {
    const source = await readRegularFile(cwd, file.path);
    const symbols = source !== undefined ? extract(file.path, source) : undefined;
    if (symbols !== undefined) {
      changedSymbols.push(
        ...findChangedDefinitions(file, symbols).map((definition) => ({ name: definition.name, path: file.path })),
      );
      calledNames.push(...findCalledNames(file, symbols, resolveImports(file.path, symbols.imports, repoPaths)));
    }
  }
  return { changedSymbols, calledNames };
}

async function loadCandidates(
  cwd: string,
  scannedPaths: readonly string[],
  repoPaths: ReadonlySet<string>,
  names: ReadonlySet<string>,
  extract: SymbolExtractor,
  signal: AbortSignal | undefined,
): Promise<SourceFile[]> {
  const candidates: SourceFile[] = [];
  for (const filePath of scannedPaths) {
    signal?.throwIfAborted();
    const source = await readRegularFile(cwd, filePath);
    if (source === undefined || ![...names].some((name) => source.includes(name))) {
      continue;
    }
    const symbols = extract(filePath, source);
    if (symbols !== undefined) {
      candidates.push({
        path: filePath,
        source,
        symbols,
        imports: resolveImports(filePath, symbols.imports, repoPaths),
      });
    }
  }
  return candidates;
}

export async function collectCodebaseContext(input: CodebaseContextInput): Promise<CodebaseContextOutcome> {
  const changedFiles = input.files.filter(
    (file) => file.status !== "deleted" && file.hunks.length > 0 && isContextCandidate(file.path),
  );
  if (changedFiles.length === 0) {
    return { snippets: [] };
  }

  const listing = await execa("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: input.cwd,
    reject: false,
    ...(input.signal !== undefined ? { cancelSignal: input.signal } : {}),
  });
  if (listing.exitCode !== 0) {
    return { snippets: [], note: `git ls-files failed: ${listing.stderr.trim()}` };
  }

  const repoPaths = new Set(
    listing.stdout.split("\0").filter((filePath) => filePath.length > 0 && isContextCandidate(filePath)),
  );
  const extract = await loadSymbolExtractor();
  const { changedSymbols, calledNames } = await analyzeChangedFiles(input.cwd, changedFiles, repoPaths, extract);
  if (changedSymbols.length === 0 && calledNames.length === 0) {
    return { snippets: [] };
  }

  const scannedPaths = [...repoPaths].slice(0, MAX_REPO_FILES);
  const names = new Set([...changedSymbols, ...calledNames].map((symbol) => symbol.name));
  const candidates = await loadCandidates(input.cwd, scannedPaths, repoPaths, names, extract, input.signal);
  const visibleLines = collectDiffRightLines(input.files);
  const snippets = [
    ...selectCallerSnippets({ changedSymbols, candidates, visibleLines }),
    ...selectCalleeSnippets({ calledNames, candidates, visibleLines }),
  ];

  if (repoPaths.size > scannedPaths.length) {
    return {
      snippets,
      note: `Scanned the first ${String(MAX_REPO_FILES)} of ${String(repoPaths.size)} source files for context.`,
    };
  }
  return { snippets };
}
