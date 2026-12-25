import { collectDiffRightLines } from "../core/diff.js";
import type { DiffFile, ReviewedFinding } from "../core/types.js";

export interface CommentAnchor {
  readonly path: string;
  readonly line: number;
  readonly side: "RIGHT";
  readonly start_line?: number;
  readonly start_side?: "RIGHT";
}

export interface AnchoredFinding<T> {
  readonly anchor: CommentAnchor;
  readonly finding: T;
}

type Anchorable = Pick<ReviewedFinding, "file" | "line" | "endLine" | "title">;

function anchorOf({ file, line, endLine }: Anchorable): CommentAnchor {
  if (endLine === null) {
    return { path: file, line, side: "RIGHT" };
  }
  return { path: file, start_line: line, start_side: "RIGHT", line: endLine, side: "RIGHT" };
}

export function anchorFindings<T extends Anchorable>(
  files: readonly DiffFile[],
  findings: readonly T[],
): AnchoredFinding<T>[] {
  const validByFile = collectDiffRightLines(files);
  const seen = new Set<string>();
  const anchored: AnchoredFinding<T>[] = [];

  for (const finding of findings) {
    const validLines = validByFile.get(finding.file);
    const isInDiff = validLines?.has(finding.line) === true && validLines.has(finding.endLine ?? finding.line);
    const dedupeKey = `${finding.file}:${String(finding.line)}:${finding.title.toLowerCase()}`;
    if (!isInDiff || seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    anchored.push({ anchor: anchorOf(finding), finding });
  }

  return anchored;
}
