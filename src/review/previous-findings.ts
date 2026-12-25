import type { Category, Finding } from "../core/types.js";

export interface PreviousFinding {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly category: Category;
}

const LINE_TOLERANCE = 3;

export function isAlreadyReported(
  finding: Pick<Finding, "file" | "line" | "category">,
  previousFindings: readonly PreviousFinding[],
): boolean {
  return previousFindings.some(
    (previous) =>
      previous.path === finding.file &&
      previous.category === finding.category &&
      finding.line >= previous.startLine - LINE_TOLERANCE &&
      finding.line <= previous.endLine + LINE_TOLERANCE,
  );
}
