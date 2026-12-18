import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import { collectDiffRightLines } from "../../core/diff.js";
import type { CodeSnippet, DiffFile } from "../../core/types.js";
import { isSecretFile } from "../agents/router.js";
import { findChangedDefinitions, selectCallerSnippets, type ChangedSymbol, type SourceFile } from "./callers.js";
import { isSupportedSourceFile, loadSymbolExtractor, type SymbolExtractor } from "./symbols.js";

interface CodebaseContextInput {
  readonly cwd: string;
  readonly files: readonly DiffFile[];
  readonly signal?: AbortSignal;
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

async function readRegularFile(cwd: string, filePath: string): Promise<string | undefined> {
  const absolutePath = path.join(cwd, filePath);
  const info = lstatSync(absolutePath, { throwIfNoEntry: false });
  if (info === undefined || !info.isFile() || info.size > MAX_SOURCE_BYTES) {
    return undefined;
  }
  return readFile(absolutePath, "utf8");
}

async function findChangedSymbols(
  cwd: string,
  files: readonly DiffFile[],
  extract: SymbolExtractor,
): Promise<ChangedSymbol[]> {
  const changed: ChangedSymbol[] = [];
  for (const file of files) {
    const source = await readRegularFile(cwd, file.path);
    const symbols = source !== undefined ? extract(file.path, source) : undefined;
    if (symbols !== undefined) {
      changed.push(
        ...findChangedDefinitions(file, symbols).map((definition) => ({ name: definition.name, path: file.path })),
      );
    }
  }
  return changed;
}

async function loadCandidates(
  cwd: string,
  paths: readonly string[],
  names: ReadonlySet<string>,
  extract: SymbolExtractor,
  signal: AbortSignal | undefined,
): Promise<SourceFile[]> {
  const candidates: SourceFile[] = [];
  for (const filePath of paths) {
    signal?.throwIfAborted();
    const source = await readRegularFile(cwd, filePath);
    if (source === undefined || ![...names].some((name) => source.includes(name))) {
      continue;
    }
    const symbols = extract(filePath, source);
    if (symbols !== undefined) {
      candidates.push({ path: filePath, source, symbols });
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

  const extract = await loadSymbolExtractor();
  const changedSymbols = await findChangedSymbols(input.cwd, changedFiles, extract);
  if (changedSymbols.length === 0) {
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

  const repoPaths = listing.stdout
    .split("\0")
    .filter((filePath) => filePath.length > 0 && isContextCandidate(filePath));
  const scannedPaths = repoPaths.slice(0, MAX_REPO_FILES);
  const names = new Set(changedSymbols.map((symbol) => symbol.name));
  const candidates = await loadCandidates(input.cwd, scannedPaths, names, extract, input.signal);
  const snippets = selectCallerSnippets({
    changedSymbols,
    candidates,
    visibleLines: collectDiffRightLines(input.files),
  });

  if (repoPaths.length > scannedPaths.length) {
    return {
      snippets,
      note: `Scanned the first ${String(MAX_REPO_FILES)} of ${String(repoPaths.length)} source files for callers.`,
    };
  }
  return { snippets };
}
