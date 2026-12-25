import type { CodeSnippet } from "../../core/types.js";
import { encodeText } from "../tokens.js";
import type { ChangedSymbol } from "./changed-symbols.js";
import type { SourceFile } from "./source-files.js";
import type { LineRange, SymbolReference } from "./symbols.js";

type CallMatch = "confirmed" | "possible" | "unrelated";

export interface CallSite {
  readonly file: SourceFile;
  readonly reference: SymbolReference;
}

export interface CallSiteBudget {
  readonly maxPerSymbol: number;
  readonly maxTotalTokens: number;
}

export interface CallSiteSearch {
  readonly changedSymbols: readonly ChangedSymbol[];
  readonly candidates: readonly SourceFile[];
  readonly visibleLines: ReadonlyMap<string, ReadonlySet<number>>;
}

interface CallSiteSelection extends CallSiteSearch {
  readonly budget: CallSiteBudget;
  readonly accepts: (site: CallSite, symbol: ChangedSymbol) => boolean;
  readonly toSnippet: (site: CallSite, symbol: ChangedSymbol) => CodeSnippet;
}

const CONTEXT_RADIUS = 3;

const MAX_BLOCK_LINES = 40;

function lineCount({ startLine, endLine }: LineRange): number {
  return endLine - startLine + 1;
}

export function blockAround({ reference }: CallSite, blocks: readonly LineRange[]): LineRange | undefined {
  const [innermost] = blocks
    .filter((block) => block.startLine <= reference.line && reference.line <= block.endLine)
    .toSorted((left, right) => lineCount(left) - lineCount(right));
  return innermost !== undefined && lineCount(innermost) <= MAX_BLOCK_LINES ? innermost : undefined;
}

export function linesAround({ file, reference }: CallSite): LineRange {
  return {
    startLine: Math.max(1, reference.line - CONTEXT_RADIUS),
    endLine: Math.min(file.source.split("\n").length, reference.line + CONTEXT_RADIUS),
  };
}

export function sliceLines(file: SourceFile, { startLine, endLine }: LineRange): string {
  return file.source
    .split("\n")
    .slice(startLine - 1, endLine)
    .join("\n");
}

export function describeCalledSymbol({ reference }: CallSite, symbol: ChangedSymbol): string {
  const alias = reference.name === symbol.name ? "" : ` (imported as ${reference.name})`;
  return `${symbol.name}${alias}, which this PR changes in ${symbol.path}`;
}

function isCovered(snippets: readonly CodeSnippet[], path: string, line: number): boolean {
  return snippets.some(
    (snippet) =>
      snippet.path === path &&
      snippet.startLine <= line &&
      line < snippet.startLine + snippet.content.split("\n").length,
  );
}

function definesName(file: SourceFile | undefined, name: string): boolean {
  return file?.symbols.definitions.some((definition) => definition.name === name) ?? false;
}

function matchCall(
  { file, reference }: CallSite,
  symbol: ChangedSymbol,
  filesByPath: ReadonlyMap<string, SourceFile>,
): CallMatch {
  const imported = reference.kind === "member" ? undefined : file.imports.get(reference.name);
  if ((imported?.name ?? reference.name) !== symbol.name) {
    return "unrelated";
  }
  if (reference.kind === "member") {
    return "possible";
  }
  const definedIn = imported !== undefined ? imported.path : file.path;
  if (definedIn === symbol.path) {
    return "confirmed";
  }
  const definingFile = definedIn !== undefined ? filesByPath.get(definedIn) : undefined;
  return definesName(definingFile, symbol.name) ? "unrelated" : "possible";
}

function callSitesOf(
  symbol: ChangedSymbol,
  filesByPath: ReadonlyMap<string, SourceFile>,
  visibleLines: ReadonlyMap<string, ReadonlySet<number>>,
): CallSite[] {
  const sites = [...filesByPath.values()].flatMap((file) =>
    file.symbols.references
      .filter((reference) => !(visibleLines.get(file.path)?.has(reference.line) ?? false))
      .map((reference) => ({ file, reference })),
  );
  const byMatch = Map.groupBy(sites, (site) => matchCall(site, symbol, filesByPath));
  const matches = [...(byMatch.get("confirmed") ?? []), ...(byMatch.get("possible") ?? [])];
  const onePerLine = new Map(matches.map((site) => [`${site.file.path}:${String(site.reference.line)}`, site]));
  return [...onePerLine.values()];
}

export function selectCallSiteSnippets(selection: CallSiteSelection): CodeSnippet[] {
  const { budget } = selection;
  const filesByPath = new Map(
    selection.candidates
      .toSorted((left, right) => left.path.localeCompare(right.path))
      .map((file): [string, SourceFile] => [file.path, file]),
  );
  const selected: CodeSnippet[] = [];
  let remainingTokens = budget.maxTotalTokens;

  for (const symbol of selection.changedSymbols) {
    const sites = callSitesOf(symbol, filesByPath, selection.visibleLines).filter((site) =>
      selection.accepts(site, symbol),
    );
    let kept = 0;
    for (const site of sites) {
      if (kept >= budget.maxPerSymbol || isCovered(selected, site.file.path, site.reference.line)) {
        continue;
      }
      const snippet = selection.toSnippet(site, symbol);
      const tokens = encodeText(snippet.content).length;
      if (tokens > remainingTokens) {
        continue;
      }
      selected.push(snippet);
      remainingTokens -= tokens;
      kept += 1;
    }
  }

  return selected;
}
