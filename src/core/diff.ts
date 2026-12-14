import type { DiffFile } from "./types.js";

function collectFileRightLines(file: DiffFile, addedOnly: boolean): Set<number> {
  const lines = new Set<number>();
  for (const hunk of file.hunks) {
    for (const entry of hunk.lines) {
      if (entry.newLine !== null && (!addedOnly || entry.type === "add")) {
        lines.add(entry.newLine);
      }
    }
  }
  return lines;
}

export function collectDiffRightLines(
  files: readonly DiffFile[],
  options?: { readonly addedOnly?: boolean },
): Map<string, Set<number>> {
  const addedOnly = options?.addedOnly ?? false;
  const linesByFile = new Map<string, Set<number>>();

  for (const file of files) {
    if (file.status === "deleted") {
      continue;
    }

    const lines = collectFileRightLines(file, addedOnly);
    if (lines.size > 0) {
      linesByFile.set(file.path, lines);
    }
  }

  return linesByFile;
}

export function isInDiffHunk(files: readonly DiffFile[], filePath: string, line: number): boolean {
  return collectDiffRightLines(files).get(filePath)?.has(line) ?? false;
}

export function isAddedDiffLine(files: readonly DiffFile[], filePath: string, line: number): boolean {
  return collectDiffRightLines(files, { addedOnly: true }).get(filePath)?.has(line) ?? false;
}
