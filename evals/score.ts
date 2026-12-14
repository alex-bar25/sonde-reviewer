import type { Finding } from "../src/core/types.js";
import type { EvalMetrics, EvalReport, ExpectedFinding } from "./schema.js";

function safeRatio(numerator: number, denominator: number, emptyFallback: number): number {
  if (denominator === 0) {
    return emptyFallback;
  }
  return numerator / denominator;
}

function computeMetrics(truePositives: number, falsePositives: number, falseNegatives: number): EvalMetrics {
  const precision = safeRatio(truePositives, truePositives + falsePositives, falseNegatives === 0 ? 1 : 0);
  const recall = safeRatio(truePositives, truePositives + falseNegatives, falsePositives === 0 ? 1 : 0);
  const f1 = safeRatio(2 * precision * recall, precision + recall, 0);

  return {
    truePositives,
    falsePositives,
    falseNegatives,
    precision,
    recall,
    f1,
  };
}

type ScorableFinding = Pick<Finding, "file" | "line" | "body"> & { readonly title?: string };

function matchesExpected(expected: ExpectedFinding, actual: ScorableFinding): boolean {
  if (actual.file !== expected.file) {
    return false;
  }
  if (Math.abs(actual.line - expected.line) > expected.lineTolerance) {
    return false;
  }
  if (expected.keywords.length === 0) {
    return true;
  }
  const haystack = `${actual.title ?? ""} ${actual.body}`.toLowerCase();
  return expected.keywords.some((keyword) => haystack.includes(keyword.toLowerCase()));
}

function findMatchingExpectedIndex(
  expectedFindings: readonly ExpectedFinding[],
  matchedExpected: ReadonlySet<number>,
  actual: ScorableFinding,
): number {
  for (let index = 0; index < expectedFindings.length; index += 1) {
    if (matchedExpected.has(index)) {
      continue;
    }
    const candidate = expectedFindings[index];
    if (candidate !== undefined && matchesExpected(candidate, actual)) {
      return index;
    }
  }
  return -1;
}

export function scoreCase(
  expectedFindings: readonly ExpectedFinding[],
  actualFindings: readonly ScorableFinding[],
): EvalMetrics {
  const matchedExpected = new Set<number>();
  let truePositives = 0;
  let falsePositives = 0;

  for (const actual of actualFindings) {
    const matchIndex = findMatchingExpectedIndex(expectedFindings, matchedExpected, actual);
    if (matchIndex >= 0) {
      matchedExpected.add(matchIndex);
      truePositives += 1;
    } else {
      falsePositives += 1;
    }
  }

  const falseNegatives = expectedFindings.length - truePositives;
  return computeMetrics(truePositives, falsePositives, falseNegatives);
}

export function aggregateScores(scores: readonly EvalMetrics[]): EvalMetrics {
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;

  for (const score of scores) {
    truePositives += score.truePositives;
    falsePositives += score.falsePositives;
    falseNegatives += score.falseNegatives;
  }

  return computeMetrics(truePositives, falsePositives, falseNegatives);
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function formatEvalReport(report: EvalReport): string {
  const lines = report.cases.map(
    (entry) =>
      `${entry.id}: tp=${String(entry.score.truePositives)} fp=${String(entry.score.falsePositives)} fn=${String(entry.score.falseNegatives)} (expected=${String(entry.expectedCount)}, actual=${String(entry.actualCount)})`,
  );

  lines.push(
    "",
    `Precision: ${formatPercent(report.summary.precision)}`,
    `Recall: ${formatPercent(report.summary.recall)}`,
    `F1: ${formatPercent(report.summary.f1)}`,
    `Tokens: ${String(report.totalUsage.inputTokens)} in / ${String(report.totalUsage.outputTokens)} out`,
  );

  return lines.join("\n");
}
