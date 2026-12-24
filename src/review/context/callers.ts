import type { CodeSnippet, DiffFile } from "../../core/types.js";
import { encodeText } from "../tokens.js";
import type { ResolvedImport } from "./imports.js";
import type { FileSymbols, SymbolDefinition, SymbolReference } from "./symbols.js";

export interface SourceFile {
  readonly path: string;
  readonly source: string;
  readonly symbols: FileSymbols;
  readonly imports: ReadonlyMap<string, ResolvedImport>;
}

export interface ChangedSymbol {
  readonly name: string;
  readonly path: string;
}

type CallMatch = "confirmed" | "possible" | "unrelated";

interface CallSite {
  readonly file: SourceFile;
  readonly reference: SymbolReference;
}

interface CallerBudget {
  readonly maxCallersPerSymbol: number;
  readonly maxTotalTokens: number;
}

interface CallerSearchInput {
  readonly changedSymbols: readonly ChangedSymbol[];
  readonly candidates: readonly SourceFile[];
  readonly visibleLines: ReadonlyMap<string, ReadonlySet<number>>;
  readonly budget?: CallerBudget;
}

const DEFAULT_CALLER_BUDGET: CallerBudget = { maxCallersPerSymbol: 3, maxTotalTokens: 3000 };
const CONTEXT_RADIUS = 3;

function changedAnchorLines(file: DiffFile): Set<number> {
  const lines = new Set<number>();
  for (const hunk of file.hunks) {
    let previousNewLine = hunk.newStart;
    for (const entry of hunk.lines) {
      if (entry.newLine === null) {
        lines.add(previousNewLine);
        continue;
      }
      previousNewLine = entry.newLine;
      if (entry.type === "add") {
        lines.add(entry.newLine);
      }
    }
  }
  return lines;
}

function span(definition: SymbolDefinition): number {
  return definition.endLine - definition.startLine;
}

export function findChangedDefinitions(file: DiffFile, symbols: FileSymbols): SymbolDefinition[] {
  const changed = new Set<SymbolDefinition>();
  for (const line of changedAnchorLines(file)) {
    const [innermost] = symbols.definitions
      .filter((definition) => definition.startLine <= line && line <= definition.endLine)
      .toSorted((left, right) => span(left) - span(right));
    if (innermost !== undefined) {
      changed.add(innermost);
    }
  }
  return symbols.definitions.filter((definition) => changed.has(definition));
}

function callSiteSnippet({ file, reference }: CallSite, symbol: ChangedSymbol): CodeSnippet {
  const { line, name } = reference;
  const alias = name === symbol.name ? "" : ` (imported as ${name})`;
  const lines = file.source.split("\n");
  const startLine = Math.max(1, line - CONTEXT_RADIUS);
  const endLine = Math.min(lines.length, line + CONTEXT_RADIUS);
  return {
    path: file.path,
    startLine,
    content: lines.slice(startLine - 1, endLine).join("\n"),
    reason: `Calls ${symbol.name}${alias}, which this PR changes in ${symbol.path}.`,
  };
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
  return [...(byMatch.get("confirmed") ?? []), ...(byMatch.get("possible") ?? [])];
}

export function selectCallerSnippets(input: CallerSearchInput): CodeSnippet[] {
  const budget = input.budget ?? DEFAULT_CALLER_BUDGET;
  const filesByPath = new Map(
    input.candidates
      .toSorted((left, right) => left.path.localeCompare(right.path))
      .map((file): [string, SourceFile] => [file.path, file]),
  );
  const selected: CodeSnippet[] = [];
  let remainingTokens = budget.maxTotalTokens;

  for (const symbol of input.changedSymbols) {
    let kept = 0;
    for (const site of callSitesOf(symbol, filesByPath, input.visibleLines)) {
      if (kept >= budget.maxCallersPerSymbol || isCovered(selected, site.file.path, site.reference.line)) {
        continue;
      }
      const snippet = callSiteSnippet(site, symbol);
      const tokens = encodeText(snippet.content).length;
      if (tokens > remainingTokens) {
        return selected;
      }
      selected.push(snippet);
      remainingTokens -= tokens;
      kept += 1;
    }
  }

  return selected;
}
