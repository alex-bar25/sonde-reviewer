import { encode } from "gpt-tokenizer";
import { collectDiffRightLines } from "../../core/diff.js";
import type { CodeSnippet, DiffFile } from "../../core/types.js";
import type { SourceFile } from "./callers.js";
import type { FileSymbols, SymbolDefinition } from "./symbols.js";

export interface CalledName {
  readonly name: string;
  readonly path: string;
}

interface CalleeBudget {
  readonly maxCallees: number;
  readonly maxLinesPerDefinition: number;
  readonly maxTotalTokens: number;
}

interface CalleeSearchInput {
  readonly calledNames: readonly CalledName[];
  readonly candidates: readonly SourceFile[];
  readonly visibleLines: ReadonlyMap<string, ReadonlySet<number>>;
  readonly budget?: CalleeBudget;
}

interface LocatedDefinition {
  readonly file: SourceFile;
  readonly definition: SymbolDefinition;
}

const DEFAULT_CALLEE_BUDGET: CalleeBudget = { maxCallees: 5, maxLinesPerDefinition: 40, maxTotalTokens: 1500 };
const MAX_DEFINITIONS_PER_NAME = 2;

export function findCalledNames(file: DiffFile, symbols: FileSymbols): CalledName[] {
  const addedLines = collectDiffRightLines([file], { addedOnly: true }).get(file.path) ?? new Set<number>();
  const names = symbols.references
    .filter((reference) => reference.kind !== "member" && addedLines.has(reference.line))
    .map((reference) => reference.name);
  return [...new Set(names)].map((name) => ({ name, path: file.path }));
}

function indexDefinitions(candidates: readonly SourceFile[]): Map<string, LocatedDefinition[]> {
  const byName = new Map<string, LocatedDefinition[]>();
  const sorted = candidates.toSorted((left, right) => left.path.localeCompare(right.path));
  for (const file of sorted) {
    for (const definition of file.symbols.definitions) {
      byName.set(definition.name, [...(byName.get(definition.name) ?? []), { file, definition }]);
    }
  }
  return byName;
}

function definitionSnippet(located: LocatedDefinition, called: CalledName, maxLines: number): CodeSnippet {
  const { file, definition } = located;
  const definitionLines = definition.endLine - definition.startLine + 1;
  const shownLines = Math.min(definitionLines, maxLines);
  const content = file.source
    .split("\n")
    .slice(definition.startLine - 1, definition.startLine - 1 + shownLines)
    .join("\n");
  const suffix = shownLines < definitionLines ? ` (first ${String(shownLines)} lines)` : "";
  return {
    path: file.path,
    startLine: definition.startLine,
    content,
    reason: `Defines ${called.name}, which changed code in ${called.path} calls${suffix}.`,
  };
}

export function selectCalleeSnippets(input: CalleeSearchInput): CodeSnippet[] {
  const budget = input.budget ?? DEFAULT_CALLEE_BUDGET;
  const definitionsByName = indexDefinitions(input.candidates);
  const seenNames = new Set<string>();
  const selected: CodeSnippet[] = [];
  let remainingTokens = budget.maxTotalTokens;

  for (const called of input.calledNames) {
    const definitions = definitionsByName.get(called.name) ?? [];
    if (seenNames.has(called.name) || definitions.length > MAX_DEFINITIONS_PER_NAME) {
      continue;
    }
    seenNames.add(called.name);
    for (const located of definitions) {
      const visible = input.visibleLines.get(located.file.path)?.has(located.definition.startLine) ?? false;
      if (visible) {
        continue;
      }
      const snippet = definitionSnippet(located, called, budget.maxLinesPerDefinition);
      const tokens = encode(snippet.content).length;
      if (selected.length >= budget.maxCallees || tokens > remainingTokens) {
        return selected;
      }
      selected.push(snippet);
      remainingTokens -= tokens;
    }
  }

  return selected;
}
