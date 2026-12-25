import { collectDiffRightLines } from "../../core/diff.js";
import type { CodeSnippet, DiffFile } from "../../core/types.js";
import { runGit } from "../git.js";
import { comesFromSecretFile, isSecretFile } from "../secret-files.js";
import { findCalledNames, selectCalleeSnippets, type CalledName } from "./callees.js";
import { selectCallerSnippets } from "./callers.js";
import { findChangedDefinitions, type ChangedSymbol } from "./changed-symbols.js";
import { findCoChangedFiles, selectCoChangeSnippets } from "./co-changes.js";
import { blameFile, readMergedFile, readRecentCommits, type Commit } from "./history.js";
import { shareLanguage } from "./languages.js";
import { findMergedSamples, selectMergedSampleSnippets } from "./merged-samples.js";
import { selectRelatedTestSnippets } from "./related-tests.js";
import { canBeShown, isContextCandidate, loadSourceFiles, parseSourceFile, readContextFile } from "./source-files.js";
import { loadSymbolExtractor, type SymbolExtractor } from "./symbols.js";

interface CodebaseContextInput {
  readonly cwd: string;
  readonly files: readonly DiffFile[];
  readonly baseRef?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

interface CodebaseContextOutcome {
  readonly snippets: readonly CodeSnippet[];
  readonly notes: readonly string[];
}

const MAX_REPO_FILES = 5000;

interface ChangedCode {
  readonly changedSymbols: readonly ChangedSymbol[];
  readonly calledNames: readonly CalledName[];
}

interface RepoView {
  readonly cwd: string;
  readonly files: readonly DiffFile[];
  readonly signal: AbortSignal | undefined;
  readonly repoPaths: ReadonlySet<string>;
  readonly sourcePaths: ReadonlySet<string>;
  readonly extract: SymbolExtractor;
}

interface RepoHistory {
  readonly ref: string;
  readonly commits: readonly Commit[];
  readonly changedPaths: ReadonlySet<string>;
}

async function analyzeChangedFiles(view: RepoView, changedSources: readonly DiffFile[]): Promise<ChangedCode> {
  const changedSymbols: ChangedSymbol[] = [];
  const calledNames: CalledName[] = [];
  const options = { repoPaths: view.sourcePaths, extract: view.extract };
  for (const file of changedSources) {
    const source = await readContextFile(view.cwd, file.path);
    const parsed = source !== undefined ? parseSourceFile(file.path, source, options) : undefined;
    if (parsed !== undefined) {
      changedSymbols.push(
        ...findChangedDefinitions(file, parsed.symbols).map(({ name }) => ({ name, path: file.path })),
      );
      calledNames.push(...findCalledNames(file, parsed.symbols, parsed.imports));
    }
  }
  return { changedSymbols, calledNames };
}

async function collectSymbolSnippets(view: RepoView, changedSources: readonly DiffFile[]): Promise<CodeSnippet[]> {
  const { changedSymbols, calledNames } = await analyzeChangedFiles(view, changedSources);
  if (changedSymbols.length === 0 && calledNames.length === 0) {
    return [];
  }
  const candidates = await loadSourceFiles({
    cwd: view.cwd,
    paths: [...view.sourcePaths].slice(0, MAX_REPO_FILES),
    mentioning: new Set([...changedSymbols, ...calledNames].map((symbol) => symbol.name)),
    repoPaths: view.sourcePaths,
    extract: view.extract,
    signal: view.signal,
  });
  const visibleLines = collectDiffRightLines(view.files);
  return [
    ...selectCallerSnippets({ changedSymbols, candidates, visibleLines }),
    ...selectCalleeSnippets({ calledNames, candidates, visibleLines }),
    ...selectRelatedTestSnippets({ changedSymbols, candidates, visibleLines }),
  ];
}

async function collectCoChangeSnippets(
  view: RepoView,
  history: RepoHistory,
  shown: readonly CodeSnippet[],
): Promise<CodeSnippet[]> {
  const { cwd, signal, repoPaths } = view;
  const blamed = await Promise.all(
    findCoChangedFiles({ ...history, repoPaths }).map(async (file) => {
      const isReadable = (await readContextFile(cwd, file.path)) !== undefined;
      return { file, lines: isReadable ? await blameFile({ cwd, ref: history.ref, signal }, file.path) : [] };
    }),
  );
  return selectCoChangeSnippets(blamed, shown);
}

async function collectMergedSampleSnippets(
  view: RepoView,
  history: RepoHistory,
  shown: readonly CodeSnippet[],
): Promise<CodeSnippet[]> {
  const options = { repoPaths: view.sourcePaths, extract: view.extract };
  const loaded = await Promise.all(
    findMergedSamples({ ...history, repoPaths: view.sourcePaths }).map(async (sample) => {
      const source = await readMergedFile({ cwd: view.cwd, ref: history.ref, signal: view.signal }, sample.path);
      const file =
        source !== undefined && canBeShown(source) ? parseSourceFile(sample.path, source, options) : undefined;
      return file !== undefined ? [{ sample, file }] : [];
    }),
  );
  return selectMergedSampleSnippets(loaded.flat(), shown);
}

export async function collectCodebaseContext(input: CodebaseContextInput): Promise<CodebaseContextOutcome> {
  const { cwd, files, signal } = input;
  const changedFiles = files.filter(
    (file) => file.status !== "deleted" && file.hunks.length > 0 && !comesFromSecretFile(file),
  );
  if (changedFiles.length === 0) {
    return { snippets: [], notes: [] };
  }

  const listing = await runGit(input, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (!listing.ok) {
    return { snippets: [], notes: [`git ls-files failed: ${listing.problem}`] };
  }

  const changedSources = changedFiles.filter((file) => isContextCandidate(file.path));
  const secretPaths = new Set(files.filter(comesFromSecretFile).map((file) => file.path));
  const repoPaths = new Set(
    listing.stdout
      .split("\0")
      .filter((filePath) => filePath.length > 0 && !isSecretFile(filePath) && !secretPaths.has(filePath)),
  );
  const sourcePaths = new Set(
    [...repoPaths].filter((filePath) => changedSources.some((file) => shareLanguage(file.path, filePath))),
  );
  const notes: string[] = [];
  const extract = await loadSymbolExtractor(sourcePaths, (problem) => notes.push(problem));
  const view: RepoView = { cwd, files, signal, repoPaths, sourcePaths, extract };

  const ref = input.baseRef ?? "HEAD";
  const [symbolSnippets, commits] = await Promise.all([
    collectSymbolSnippets(view, changedSources),
    readRecentCommits({ cwd, ref, signal }),
  ]);
  const changedPaths = new Set(files.flatMap((file) => [file.path, file.previousPath ?? file.path]));
  const history: RepoHistory = { ref, commits, changedPaths };
  const shown = [...symbolSnippets, ...(await collectCoChangeSnippets(view, history, symbolSnippets))];
  const samples = await collectMergedSampleSnippets(view, history, shown);

  if (sourcePaths.size > MAX_REPO_FILES) {
    notes.push(`Scanned the first ${String(MAX_REPO_FILES)} of ${String(sourcePaths.size)} source files for context.`);
  }
  if (commits.length === 0) {
    notes.push("No Git history found, so files that usually change together and merged samples were left out.");
  }
  return { snippets: [...shown, ...samples], notes };
}
