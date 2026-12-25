import path from "node:path";
import type { CodeSnippet } from "../../core/types.js";
import { encodeText } from "../tokens.js";
import { sliceLines } from "./call-sites.js";
import type { Commit } from "./history.js";
import { shareLanguage } from "./languages.js";
import { isTestFile, type SourceFile } from "./source-files.js";

export interface MergedSample {
  readonly path: string;
  readonly changedPath: string;
}

interface MergedSampleSearch {
  readonly commits: readonly Commit[];
  readonly changedPaths: ReadonlySet<string>;
  readonly repoPaths: ReadonlySet<string>;
}

const MAX_CANDIDATES = 8;
const MAX_SAMPLES = 2;
const MIN_SAMPLE_LINES = 4;
const MAX_SAMPLE_LINES = 40;
const MAX_TOTAL_TOKENS = 800;

export function findMergedSamples(search: MergedSampleSearch): MergedSample[] {
  const recentPaths = new Set(search.commits.flatMap((commit) => commit.paths));
  const eligible = [...recentPaths].filter(
    (filePath) => search.repoPaths.has(filePath) && !search.changedPaths.has(filePath) && !isTestFile(filePath),
  );
  const samples = new Map<string, MergedSample>();
  for (const changedPath of search.changedPaths) {
    if (isTestFile(changedPath)) {
      continue;
    }
    for (const filePath of eligible) {
      const isNeighbor = path.posix.dirname(filePath) === path.posix.dirname(changedPath);
      if (isNeighbor && shareLanguage(filePath, changedPath) && !samples.has(filePath)) {
        samples.set(filePath, { path: filePath, changedPath });
      }
    }
  }
  return [...samples.values()].slice(0, MAX_CANDIDATES);
}

export function selectMergedSampleSnippets(
  samples: readonly { readonly sample: MergedSample; readonly file: SourceFile }[],
  shown: readonly CodeSnippet[],
): CodeSnippet[] {
  const selected: CodeSnippet[] = [];
  let remainingTokens = MAX_TOTAL_TOKENS;
  for (const { sample, file } of samples) {
    const [definition] = file.symbols.definitions
      .map((candidate) => ({ ...candidate, lineCount: candidate.endLine - candidate.startLine + 1 }))
      .filter(({ lineCount }) => lineCount >= MIN_SAMPLE_LINES && lineCount <= MAX_SAMPLE_LINES)
      .toSorted((left, right) => right.lineCount - left.lineCount);
    if (definition === undefined || shown.some((snippet) => snippet.path === file.path)) {
      continue;
    }
    const content = sliceLines(file, definition);
    const tokens = encodeText(content).length;
    if (tokens > remainingTokens) {
      continue;
    }
    remainingTokens -= tokens;
    selected.push({
      path: file.path,
      startLine: definition.startLine,
      content,
      reason: `Recently merged code next to ${sample.changedPath}, as an example of how this repository does things.`,
    });
  }
  return selected.slice(0, MAX_SAMPLES);
}
