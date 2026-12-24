import type { DiffFile } from "../../core/types.js";
import type { FileSymbols, SymbolDefinition } from "./symbols.js";

export interface ChangedSymbol {
  readonly name: string;
  readonly path: string;
}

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
