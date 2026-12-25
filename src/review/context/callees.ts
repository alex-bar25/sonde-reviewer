import { collectDiffRightLines } from "../../core/diff.js";
import type { CodeSnippet, DiffFile } from "../../core/types.js";
import { encodeText } from "../tokens.js";
import { sliceLines } from "./call-sites.js";
import type { SourceFile } from "./source-files.js";
import type { ResolvedImport } from "./imports.js";
import type { FileSymbols, SymbolDefinition } from "./symbols.js";

export interface CalledName {
  readonly name: string;
  readonly path: string;
  readonly definedIn: string | undefined;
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

export function findCalledNames(
  file: DiffFile,
  symbols: FileSymbols,
  imports: ReadonlyMap<string, ResolvedImport>,
): CalledName[] {
  const addedLines = collectDiffRightLines([file], { addedOnly: true }).get(file.path) ?? new Set<number>();
  const names = symbols.references
    .filter((reference) => reference.kind !== "member" && addedLines.has(reference.line))
    .map((reference) => reference.name);
  const localDefinitions = new Set(symbols.definitions.map((definition) => definition.name));
  return [...new Set(names)].map((name) => {
    const imported = imports.get(name);
    if (imported !== undefined) {
      return { name: imported.name, path: file.path, definedIn: imported.path };
    }
    return { name, path: file.path, definedIn: localDefinitions.has(name) ? file.path : undefined };
  });
}

function isInsideNamesake(inner: SymbolDefinition, definitions: readonly SymbolDefinition[]): boolean {
  return definitions.some(
    (outer) => outer.name === inner.name && outer.startLine < inner.startLine && inner.endLine <= outer.endLine,
  );
}

function indexDefinitions(candidates: readonly SourceFile[]): Map<string, LocatedDefinition[]> {
  const located = candidates
    .toSorted((left, right) => left.path.localeCompare(right.path))
    .flatMap((file) => {
      const { definitions } = file.symbols;
      return definitions
        .filter((definition) => !isInsideNamesake(definition, definitions))
        .map((definition) => ({ file, definition }));
    });
  return Map.groupBy(located, ({ definition }) => definition.name);
}

function definitionsOf(
  called: CalledName,
  definitionsByName: ReadonlyMap<string, readonly LocatedDefinition[]>,
): readonly LocatedDefinition[] {
  const sameName = definitionsByName.get(called.name) ?? [];
  const imported = sameName.filter((located) => located.file.path === called.definedIn);
  return imported.length > 0 ? imported : sameName;
}

function isSelected(selected: readonly CodeSnippet[], { file, definition }: LocatedDefinition): boolean {
  return selected.some((snippet) => snippet.path === file.path && snippet.startLine === definition.startLine);
}

function definitionSnippet(located: LocatedDefinition, called: CalledName, maxLines: number): CodeSnippet {
  const { file, definition } = located;
  const definitionLines = definition.endLine - definition.startLine + 1;
  const shownLines = Math.min(definitionLines, maxLines);
  const content = sliceLines(file, { startLine: definition.startLine, endLine: definition.startLine + shownLines - 1 });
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
  const selected: CodeSnippet[] = [];
  let remainingTokens = budget.maxTotalTokens;

  for (const called of input.calledNames) {
    const definitions = definitionsOf(called, definitionsByName);
    if (definitions.length > MAX_DEFINITIONS_PER_NAME) {
      continue;
    }
    for (const located of definitions) {
      if (selected.length >= budget.maxCallees) {
        return selected;
      }
      const visible = input.visibleLines.get(located.file.path)?.has(located.definition.startLine) ?? false;
      if (visible || isSelected(selected, located)) {
        continue;
      }
      const snippet = definitionSnippet(located, called, budget.maxLinesPerDefinition);
      const tokens = encodeText(snippet.content).length;
      if (tokens > remainingTokens) {
        continue;
      }
      selected.push(snippet);
      remainingTokens -= tokens;
    }
  }

  return selected;
}
