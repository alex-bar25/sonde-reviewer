import type { DiffFile, ScoredFinding, ScoringSignals, Severity } from "../../core/types.js";

const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function compareStrings(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

export function isInDiffHunk(files: readonly DiffFile[], filePath: string, line: number): boolean {
  const file = files.find((candidate) => candidate.status !== "deleted" && candidate.path === filePath);
  if (file === undefined) {
    return false;
  }
  return file.hunks.some((hunk) => hunk.lines.some((entry) => entry.newLine === line));
}

export function isAnchoredToChangedLine(files: readonly DiffFile[], filePath: string, line: number): boolean {
  const file = files.find((candidate) => candidate.status !== "deleted" && candidate.path === filePath);
  if (file === undefined) {
    return false;
  }
  return file.hunks.some((hunk) => hunk.lines.some((entry) => entry.type === "add" && entry.newLine === line));
}

export function computeConfidence(judgeScore: number, signals: Partial<ScoringSignals> = {}): number {
  let score = clamp(judgeScore, 0, 100);

  if (signals.anchoredToChangedLine === false) {
    score -= 15;
  }
  if (signals.corroboratedByStaticTool === true) {
    score += 15;
  }
  if (signals.agentAgreementCount !== undefined && signals.agentAgreementCount > 1) {
    score += Math.min(15, (signals.agentAgreementCount - 1) * 8);
  }
  if (signals.feedbackAdjustment !== undefined && !Number.isNaN(signals.feedbackAdjustment)) {
    score += clamp(signals.feedbackAdjustment, -30, 30);
  }

  return clamp(score, 0, 100);
}

function compareFindings(left: ScoredFinding, right: ScoredFinding): number {
  if (left.confidence !== right.confidence) {
    return right.confidence - left.confidence;
  }
  const severityDiff = SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity];
  if (severityDiff !== 0) {
    return severityDiff;
  }
  const fileDiff = compareStrings(left.file, right.file);
  if (fileDiff !== 0) {
    return fileDiff;
  }
  if (left.line !== right.line) {
    return left.line - right.line;
  }
  const titleDiff = compareStrings(left.title, right.title);
  if (titleDiff !== 0) {
    return titleDiff;
  }
  return compareStrings(left.body, right.body);
}

export interface FilterFindingsOptions {
  readonly minConfidence: number;
  readonly maxComments: number;
}

export function filterAndCapFindings(
  findings: readonly ScoredFinding[],
  options: FilterFindingsOptions,
): ScoredFinding[] {
  const limit = Math.max(0, Math.floor(options.maxComments));
  if (limit === 0) {
    return [];
  }

  return findings
    .filter((finding) => finding.confidence >= options.minConfidence)
    .toSorted(compareFindings)
    .slice(0, limit);
}
