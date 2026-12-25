import { readRightLines } from "../core/diff.js";
import type { DiffFile, ReviewedFinding, ScoredFinding } from "../core/types.js";
import { REDACTED } from "./security/redact.js";

export function resolveSuggestedFix(finding: ScoredFinding, files: readonly DiffFile[]): ReviewedFinding {
  const { suggestion, ...reviewed } = finding;
  const lines = readRightLines(files, finding.file, finding.line, finding.endLine ?? finding.line);
  if (lines === undefined) {
    return { ...reviewed, endLine: null, fix: null };
  }

  const endLine = lines.length > 1 ? finding.endLine : null;
  const original = lines.join("\n");
  const replacement = suggestion?.replace(/\n$/, "");
  if (replacement === undefined || replacement === original || replacement.includes(REDACTED)) {
    return { ...reviewed, endLine, fix: null };
  }
  return { ...reviewed, endLine, fix: { original, replacement } };
}
