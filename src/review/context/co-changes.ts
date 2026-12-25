import picomatch from "picomatch";
import type { CodeSnippet } from "../../core/types.js";
import { encodeText } from "../tokens.js";
import type { BlamedLine, Commit } from "./history.js";
import { grammarFor } from "./languages.js";
import type { LineRange } from "./symbols.js";

export interface CoChangedFile {
  readonly path: string;
  readonly changedPath: string;
  readonly sharedCommits: readonly string[];
  readonly changedPathCommits: number;
}

interface CoChangeSearch {
  readonly commits: readonly Commit[];
  readonly changedPaths: ReadonlySet<string>;
  readonly repoPaths: ReadonlySet<string>;
}

const MAX_FILES_PER_COMMIT = 30;
const MIN_SHARED_COMMITS = 3;
const MIN_SHARE_OF_CHANGED_FILE = 0.5;
const MIN_SHARE_OF_OTHER_FILE = 0.3;
const MAX_CO_CHANGED_FILES = 3;

const MAX_SNIPPET_LINES = 30;
const CONTEXT_RADIUS = 3;
const MAX_TOTAL_TOKENS = 1200;

const isDataFile = picomatch(
  ["**/*.{json,jsonc,yml,yaml,toml,sql,prisma,graphql,gql,proto,css,scss,html,vue,svelte,kt,swift,ex,sh}"],
  { dot: true, nocase: true, ignore: ["**/{package-lock,npm-shrinkwrap,composer.lock}.json", "**/pnpm-lock.yaml"] },
);

function canCoChange(filePath: string): boolean {
  return grammarFor(filePath) !== undefined || isDataFile(filePath);
}

function commitsByPath(commits: readonly Commit[]): Map<string, Set<string>> {
  const byPath = new Map<string, Set<string>>();
  for (const { sha, paths } of commits) {
    if (paths.length > MAX_FILES_PER_COMMIT) {
      continue;
    }
    for (const filePath of paths) {
      byPath.set(filePath, (byPath.get(filePath) ?? new Set()).add(sha));
    }
  }
  return byPath;
}

export function findCoChangedFiles(search: CoChangeSearch): CoChangedFile[] {
  const byPath = commitsByPath(search.commits);
  const strongestByPath = new Map<string, CoChangedFile>();

  for (const changedPath of search.changedPaths) {
    const changedCommits = byPath.get(changedPath) ?? new Set<string>();
    for (const [otherPath, otherCommits] of byPath) {
      if (search.changedPaths.has(otherPath) || !search.repoPaths.has(otherPath) || !canCoChange(otherPath)) {
        continue;
      }
      const sharedCommits = [...changedCommits].filter((sha) => otherCommits.has(sha));
      const isLinked =
        sharedCommits.length >= MIN_SHARED_COMMITS &&
        sharedCommits.length / changedCommits.size >= MIN_SHARE_OF_CHANGED_FILE &&
        sharedCommits.length / otherCommits.size >= MIN_SHARE_OF_OTHER_FILE;
      const strongest = strongestByPath.get(otherPath)?.sharedCommits.length ?? 0;
      if (isLinked && sharedCommits.length > strongest) {
        strongestByPath.set(otherPath, {
          path: otherPath,
          changedPath,
          sharedCommits,
          changedPathCommits: changedCommits.size,
        });
      }
    }
  }

  return [...strongestByPath.values()]
    .toSorted(
      (left, right) => right.sharedCommits.length - left.sharedCommits.length || left.path.localeCompare(right.path),
    )
    .slice(0, MAX_CO_CHANGED_FILES);
}

function rangeOfSharedLines(lines: readonly BlamedLine[], sharedCommits: readonly string[]): LineRange | undefined {
  const newestSurviving = sharedCommits.find((sha) => lines.some((line) => line.sha === sha));
  const shared = lines.flatMap((line, index) => (line.sha === newestSurviving ? [index + 1] : []));
  const [first] = shared;
  if (first === undefined) {
    return undefined;
  }
  const startLine = Math.max(1, first - CONTEXT_RADIUS);
  const lastAllowed = Math.min(lines.length, startLine + MAX_SNIPPET_LINES - 1);
  const lastShared = shared.findLast((line) => line <= lastAllowed) ?? first;
  return { startLine, endLine: Math.min(lastAllowed, lastShared + CONTEXT_RADIUS) };
}

function overlaps(snippet: CodeSnippet, filePath: string, range: LineRange): boolean {
  const lastLine = snippet.startLine + snippet.content.split("\n").length - 1;
  return snippet.path === filePath && snippet.startLine <= range.endLine && range.startLine <= lastLine;
}

export function selectCoChangeSnippets(
  files: readonly { readonly file: CoChangedFile; readonly lines: readonly BlamedLine[] }[],
  shown: readonly CodeSnippet[],
): CodeSnippet[] {
  const selected: CodeSnippet[] = [];
  let remainingTokens = MAX_TOTAL_TOKENS;
  for (const { file, lines } of files) {
    const range = rangeOfSharedLines(lines, file.sharedCommits);
    if (range === undefined || shown.some((snippet) => overlaps(snippet, file.path, range))) {
      continue;
    }
    const content = lines
      .slice(range.startLine - 1, range.endLine)
      .map((line) => line.text)
      .join("\n");
    const tokens = encodeText(content).length;
    if (tokens > remainingTokens) {
      continue;
    }
    remainingTokens -= tokens;
    selected.push({
      path: file.path,
      startLine: range.startLine,
      content,
      reason: `Usually changes together with ${file.changedPath} (${String(file.sharedCommits.length)} of its last ${String(file.changedPathCommits)} commits), but this PR does not change it.`,
    });
  }
  return selected;
}
