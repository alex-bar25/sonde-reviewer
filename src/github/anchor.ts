import { collectDiffRightLines } from "../core/diff.js";
import type { DiffFile, Finding } from "../core/types.js";

export interface AnchoredComment {
  readonly path: string;
  readonly line: number;
  readonly side: "RIGHT";
  readonly body: string;
}

function formatCommentBody(finding: Finding): string {
  const badge = finding.severity.toUpperCase();
  return `**[${badge}] ${finding.title}**\n\n${finding.body}`;
}

export function anchorFindings(files: readonly DiffFile[], findings: readonly Finding[]): AnchoredComment[] {
  const validByFile = collectDiffRightLines(files);
  const seen = new Set<string>();
  const comments: AnchoredComment[] = [];

  for (const finding of findings) {
    const validLines = validByFile.get(finding.file);
    if (validLines === undefined || !validLines.has(finding.line)) {
      continue;
    }

    const dedupeKey = `${finding.file}:${String(finding.line)}:${finding.title.toLowerCase()}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    comments.push({
      path: finding.file,
      line: finding.line,
      side: "RIGHT",
      body: formatCommentBody(finding),
    });
  }

  return comments;
}
