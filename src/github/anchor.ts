import type { AnchoredComment, DiffFile, Finding } from "../core/types.js";

function collectFileRightLines(file: DiffFile): Set<number> {
  const lines = new Set<number>();
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.newLine !== null) {
        lines.add(line.newLine);
      }
    }
  }
  return lines;
}

function collectValidRightLines(
  files: readonly DiffFile[],
): Map<string, Set<number>> {
  const validByFile = new Map<string, Set<number>>();

  for (const file of files) {
    if (file.status === "deleted") {
      continue;
    }

    const lines = collectFileRightLines(file);
    if (lines.size > 0) {
      validByFile.set(file.path, lines);
    }
  }

  return validByFile;
}

function formatCommentBody(finding: Finding): string {
  const badge = finding.severity.toUpperCase();
  return `**[${badge}] ${finding.title}**\n\n${finding.body}`;
}

export function anchorFindings(
  files: readonly DiffFile[],
  findings: readonly Finding[],
): AnchoredComment[] {
  const validByFile = collectValidRightLines(files);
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
