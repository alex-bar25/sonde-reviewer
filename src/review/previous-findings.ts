import { SEVERITY_RANK, type Category, type Finding, type Severity } from "../core/types.js";

export interface PreviousFinding {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly category: Category;
  readonly severity: Severity;
}

const LINE_TOLERANCE = 3;
const MAX_SEVERITY_DRIFT = 1;

export function isAlreadyReported(
  finding: Pick<Finding, "file" | "line" | "category" | "severity">,
  previousFindings: readonly PreviousFinding[],
): boolean {
  const tolerance = finding.category === "secret" ? 0 : LINE_TOLERANCE;
  return previousFindings.some(
    (previous) =>
      previous.path === finding.file &&
      previous.category === finding.category &&
      SEVERITY_RANK[finding.severity] - SEVERITY_RANK[previous.severity] <= MAX_SEVERITY_DRIFT &&
      finding.line >= previous.startLine - tolerance &&
      finding.line <= previous.endLine + tolerance,
  );
}
