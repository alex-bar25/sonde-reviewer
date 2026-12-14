import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { DiffFile, ScoredFinding } from "../../core/types.js";
import { computeConfidence, filterAndCapFindings, isAnchoredToChangedLine, isInDiffHunk } from "./confidence.js";

const SAMPLE_FILES: readonly DiffFile[] = [
  {
    path: "src/app.ts",
    previousPath: null,
    status: "modified",
    hunks: [
      {
        oldStart: 1,
        oldLines: 2,
        newStart: 1,
        newLines: 3,
        lines: [
          { type: "context", content: "const a = 1;", oldLine: 1, newLine: 1 },
          { type: "add", content: "const b = 2;", oldLine: null, newLine: 2 },
          { type: "del", content: "const old = 0;", oldLine: 2, newLine: null },
        ],
      },
    ],
  },
];

function makeFinding(overrides: Partial<ScoredFinding> = {}): ScoredFinding {
  return {
    file: "src/app.ts",
    line: 2,
    severity: "medium",
    title: "Issue",
    body: "Details",
    confidence: 80,
    judgeReason: "Confirmed",
    ...overrides,
  };
}

describe("isInDiffHunk", () => {
  it("returns true for added and context lines and false for out-of-hunk or unknown files", () => {
    expect(isInDiffHunk(SAMPLE_FILES, "src/app.ts", 1)).toBe(true);
    expect(isInDiffHunk(SAMPLE_FILES, "src/app.ts", 2)).toBe(true);
    expect(isInDiffHunk(SAMPLE_FILES, "src/app.ts", 99)).toBe(false);
    expect(isInDiffHunk(SAMPLE_FILES, "src/missing.ts", 2)).toBe(false);
  });
});

describe("isAnchoredToChangedLine", () => {
  it("returns true only for added lines, not context or unknown lines", () => {
    expect(isAnchoredToChangedLine(SAMPLE_FILES, "src/app.ts", 2)).toBe(true);
    expect(isAnchoredToChangedLine(SAMPLE_FILES, "src/app.ts", 1)).toBe(false);
    expect(isAnchoredToChangedLine(SAMPLE_FILES, "src/app.ts", 99)).toBe(false);
    expect(isAnchoredToChangedLine(SAMPLE_FILES, "src/missing.ts", 2)).toBe(false);
  });
});

describe("computeConfidence", () => {
  it("applies deterministic signal boosts and penalties", () => {
    expect(computeConfidence(70, { anchoredToChangedLine: true })).toBe(70);
    expect(computeConfidence(70, { anchoredToChangedLine: false })).toBe(55);
    expect(computeConfidence(70, { anchoredToChangedLine: true, corroboratedByStaticTool: true })).toBe(85);
    expect(computeConfidence(70, { anchoredToChangedLine: true, agentAgreementCount: 2 })).toBe(78);
    expect(computeConfidence(70, { anchoredToChangedLine: true, agentAgreementCount: 5 })).toBe(85);
    expect(computeConfidence(70, { anchoredToChangedLine: true, feedbackAdjustment: -20 })).toBe(50);
    expect(computeConfidence(70, { anchoredToChangedLine: true, feedbackAdjustment: -999 })).toBe(40);
  });

  it("clamps NaN, Infinity, and out-of-range scores into [0, 100]", () => {
    expect(computeConfidence(Number.NaN)).toBe(0);
    expect(computeConfidence(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(computeConfidence(Number.POSITIVE_INFINITY)).toBe(100);
    expect(computeConfidence(-25)).toBe(0);
    expect(computeConfidence(150)).toBe(100);
  });

  it("always returns an integer in [0, 100] (property)", () => {
    fc.assert(
      fc.property(
        fc.double({ noDefaultInfinity: false, noNaN: false }),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: -5, max: 10 }),
        fc.double({ noDefaultInfinity: false, noNaN: false }),
        (judgeScore, anchoredToChangedLine, corroboratedByStaticTool, agentAgreementCount, feedbackAdjustment) => {
          const score = computeConfidence(judgeScore, {
            anchoredToChangedLine,
            corroboratedByStaticTool,
            agentAgreementCount,
            feedbackAdjustment,
          });
          expect(Number.isInteger(score)).toBe(true);
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        },
      ),
    );
  });
});

describe("filterAndCapFindings", () => {
  it("enforces exact threshold boundaries (N - 1, N, N + 1)", () => {
    const findings = [
      makeFinding({ title: "below", confidence: 69 }),
      makeFinding({ title: "exact", confidence: 70 }),
      makeFinding({ title: "above", confidence: 71 }),
    ];

    const kept = filterAndCapFindings(findings, { minConfidence: 70, maxComments: 10 });
    expect(kept.map((finding) => finding.title)).toEqual(["above", "exact"]);
  });

  it("breaks ties deterministically by severity, file, line, and title and respects maxComments", () => {
    const findings = [
      makeFinding({ file: "b.ts", line: 10, severity: "high", title: "B", confidence: 80 }),
      makeFinding({ file: "a.ts", line: 20, severity: "high", title: "A2", confidence: 80 }),
      makeFinding({ file: "a.ts", line: 5, severity: "critical", title: "Crit", confidence: 80 }),
      makeFinding({ file: "a.ts", line: 5, severity: "high", title: "A1", confidence: 80 }),
    ];

    const kept = filterAndCapFindings(findings, { minConfidence: 70, maxComments: 3 });
    expect(kept.map((finding) => finding.title)).toEqual(["Crit", "A1", "A2"]);
    expect(filterAndCapFindings(findings, { minConfidence: 70, maxComments: 0 })).toEqual([]);
  });

  it("never exceeds maxComments or keeps below-threshold items (property)", () => {
    const findingArb = fc.record({
      file: fc.constantFrom("a.ts", "b.ts"),
      line: fc.integer({ min: 1, max: 50 }),
      severity: fc.constantFrom("critical" as const, "high" as const, "medium" as const, "low" as const),
      title: fc.string({ minLength: 1, maxLength: 12 }),
      body: fc.string({ minLength: 1, maxLength: 20 }),
      confidence: fc.integer({ min: 0, max: 100 }),
      judgeReason: fc.constant("reason"),
    });

    fc.assert(
      fc.property(
        fc.array(findingArb, { maxLength: 20 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 15 }),
        (findings, minConfidence, maxComments) => {
          const kept = filterAndCapFindings(findings, { minConfidence, maxComments });
          expect(kept.length).toBeLessThanOrEqual(maxComments);
          for (const item of kept) {
            expect(item.confidence).toBeGreaterThanOrEqual(minConfidence);
          }
          const reversed = filterAndCapFindings([...findings].reverse(), { minConfidence, maxComments });
          expect(kept).toEqual(reversed);
        },
      ),
    );
  });
});
