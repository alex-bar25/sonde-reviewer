import { execa } from "execa";
import { collectDiffRightLines } from "../../core/diff.js";
import type { CodeSnippet, DiffFile } from "../../core/types.js";
import { findCalledNames, selectCalleeSnippets, type CalledName } from "./callees.js";
import { selectCallerSnippets } from "./callers.js";
import { findChangedDefinitions, type ChangedSymbol } from "./changed-symbols.js";
import { selectRelatedTestSnippets } from "./related-tests.js";
import { isContextCandidate, loadSourceFiles, parseSourceFile, readRegularFile } from "./source-files.js";
import { loadSymbolExtractor, type SymbolExtractor } from "./symbols.js";

interface CodebaseContextInput {
  readonly cwd: string;
  readonly files: readonly DiffFile[];
  readonly signal?: AbortSignal | undefined;
}

interface CodebaseContextOutcome {
  readonly snippets: readonly CodeSnippet[];
  readonly note?: string;
}

const MAX_REPO_FILES = 5000;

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
    const parsed = source !== undefined ? parseSourceFile(file.path, source, { repoPaths, extract }) : undefined;
    if (parsed !== undefined) {
      changedSymbols.push(
        ...findChangedDefinitions(file, parsed.symbols).map(({ name }) => ({ name, path: file.path })),
      );
      calledNames.push(...findCalledNames(file, parsed.symbols, parsed.imports));
    }
  }
  return { changedSymbols, calledNames };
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
  const candidates = await loadSourceFiles({
    cwd: input.cwd,
    paths: scannedPaths,
    mentioning: new Set([...changedSymbols, ...calledNames].map((symbol) => symbol.name)),
    repoPaths,
    extract,
    signal: input.signal,
  });
  const visibleLines = collectDiffRightLines(input.files);
  const snippets = [
    ...selectCallerSnippets({ changedSymbols, candidates, visibleLines }),
    ...selectCalleeSnippets({ calledNames, candidates, visibleLines }),
    ...selectRelatedTestSnippets({ changedSymbols, candidates, visibleLines }),
  ];

  if (repoPaths.size > scannedPaths.length) {
    return {
      snippets,
      note: `Scanned the first ${String(MAX_REPO_FILES)} of ${String(repoPaths.size)} source files for context.`,
    };
  }
  return { snippets };
}
