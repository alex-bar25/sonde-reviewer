import { SEVERITY_RANK, type ScoredFinding } from "../../core/types.js";
import { isAlreadyReported, type PreviousFinding } from "../previous-findings.js";
import type { ScoringSignals } from "./scorer.js";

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

export function computeConfidence(judgeScore: number, signals: ScoringSignals = {}): number {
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

interface SelectionOptions {
  readonly minConfidence: number;
  readonly maxComments: number;
  readonly previousFindings?: readonly PreviousFinding[] | undefined;
}

interface FindingSelection<T extends ScoredFinding> {
  readonly selected: readonly T[];
  readonly overLimit: readonly T[];
  readonly repeated: readonly T[];
}

export function selectFindings<T extends ScoredFinding>(
  findings: readonly T[],
  options: SelectionOptions,
): FindingSelection<T> {
  const confident = findings.filter((finding) => finding.confidence >= options.minConfidence).toSorted(compareFindings);
  const previousFindings = options.previousFindings ?? [];
  const fresh = confident.filter((finding) => !isAlreadyReported(finding, previousFindings));
  return {
    selected: fresh.slice(0, options.maxComments),
    overLimit: fresh.slice(options.maxComments),
    repeated: confident.filter((finding) => isAlreadyReported(finding, previousFindings)),
  };
}
