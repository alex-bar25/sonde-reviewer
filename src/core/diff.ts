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

export function readRightLines(
  files: readonly DiffFile[],
  path: string,
  startLine: number,
  endLine: number,
): string[] | undefined {
  const hunks = files.find((file) => file.path === path && file.status !== "deleted")?.hunks ?? [];
  for (const hunk of hunks) {
    const lines = hunk.lines.filter(({ newLine }) => newLine !== null && newLine >= startLine && newLine <= endLine);
    if (lines.length > 0 && lines.length === endLine - startLine + 1) {
      return lines.map((line) => line.content);
    }
  }
  return undefined;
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
