import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ScoredFinding } from "../../core/types.js";
import { computeConfidence, selectFindings } from "./confidence.js";

function makeFinding(overrides: Partial<ScoredFinding> = {}): ScoredFinding {
  return {
    file: "src/app.ts",
    line: 2,
    severity: "medium",
    category: "logic",
    endLine: null,
    suggestion: null,
    title: "Issue",
    body: "Details",
    confidence: 80,
    judgeReason: "Confirmed",
    ...overrides,
  };
}

describe("computeConfidence", () => {
  it("applies deterministic signal boosts and penalties", () => {
    expect(computeConfidence(70, { anchoredToChangedLine: true })).toBe(70);
    expect(computeConfidence(70, { anchoredToChangedLine: false })).toBe(55);
    expect(computeConfidence(70, { anchoredToChangedLine: true, corroboratedByStaticTool: true })).toBe(85);
    expect(computeConfidence(70, { anchoredToChangedLine: true, agentAgreementCount: 2 })).toBe(78);
    expect(computeConfidence(70, { anchoredToChangedLine: true, agentAgreementCount: 5 })).toBe(85);
  });

  it("clamps NaN, Infinity, and out-of-range scores into [0, 100]", () => {
    expect(computeConfidence(Number.NaN)).toBe(0);
    expect(computeConfidence(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(computeConfidence(Number.POSITIVE_INFINITY)).toBe(100);
    expect(computeConfidence(-25)).toBe(0);
    expect(computeConfidence(150)).toBe(100);
  });

  it("always returns an integer in [0, 100] (property)", async () => {
    await fc.assert(
      fc.property(
        fc.double({ noDefaultInfinity: false, noNaN: false }),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: -5, max: 10 }),
        (judgeScore, anchoredToChangedLine, corroboratedByStaticTool, agentAgreementCount) => {
          const score = computeConfidence(judgeScore, {
            anchoredToChangedLine,
            corroboratedByStaticTool,
            agentAgreementCount,
          });
          expect(Number.isInteger(score)).toBe(true);
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        },
      ),
    );
  });
});

describe("selectFindings", () => {
  it("enforces exact threshold boundaries (N - 1, N, N + 1)", () => {
    const findings = [
      makeFinding({ title: "below", confidence: 69 }),
      makeFinding({ title: "exact", confidence: 70 }),
      makeFinding({ title: "above", confidence: 71 }),
    ];

    const kept = selectFindings(findings, { minConfidence: 70, maxComments: 10 }).selected;
    expect(kept.map((finding) => finding.title)).toEqual(["above", "exact"]);
  });

  it("breaks ties deterministically by severity, file, line, and title and respects maxComments", () => {
    const findings = [
      makeFinding({
        file: "b.ts",
        line: 10,
        severity: "high",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "B",
        confidence: 80,
      }),
      makeFinding({
        file: "a.ts",
        line: 20,
        severity: "high",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "A2",
        confidence: 80,
      }),
      makeFinding({
        file: "a.ts",
        line: 5,
        severity: "critical",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "Crit",
        confidence: 80,
      }),
      makeFinding({
        file: "a.ts",
        line: 5,
        severity: "high",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "A1",
        confidence: 80,
      }),
    ];

    const kept = selectFindings(findings, { minConfidence: 70, maxComments: 3 }).selected;
    expect(kept.map((finding) => finding.title)).toEqual(["Crit", "A1", "A2"]);
    expect(selectFindings(findings, { minConfidence: 70, maxComments: 0 }).selected).toEqual([]);
  });

  it("never exceeds maxComments or keeps below-threshold items (property)", async () => {
    const findingArb = fc.record({
      file: fc.constantFrom("a.ts", "b.ts"),
      line: fc.integer({ min: 1, max: 50 }),
      severity: fc.constantFrom("critical" as const, "high" as const, "medium" as const, "low" as const),
      category: fc.constantFrom("security" as const, "logic" as const),
      endLine: fc.constant(null),
      suggestion: fc.constant(null),
      title: fc.string({ minLength: 1, maxLength: 12 }),
      body: fc.string({ minLength: 1, maxLength: 20 }),
      confidence: fc.integer({ min: 0, max: 100 }),
      judgeReason: fc.constant("reason"),
    });

    await fc.assert(
      fc.property(
        fc.array(findingArb, { maxLength: 20 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 15 }),
        (findings, minConfidence, maxComments) => {
          const kept = selectFindings(findings, { minConfidence, maxComments }).selected;
          expect(kept.length).toBeLessThanOrEqual(maxComments);
          for (const item of kept) {
            expect(item.confidence).toBeGreaterThanOrEqual(minConfidence);
          }
          const reversed = selectFindings([...findings].reverse(), { minConfidence, maxComments }).selected;
          expect(kept).toEqual(reversed);
        },
      ),
    );
  });

  it("sets aside findings that an earlier comment already covers, before counting towards the limit", () => {
    const previousFindings = [
      { path: "a.ts", startLine: 10, endLine: 12, category: "logic" as const, severity: "medium" as const },
    ];
    const findings = [
      makeFinding({ file: "a.ts", line: 15, title: "moved a little", confidence: 99 }),
      makeFinding({ file: "a.ts", line: 16, title: "too far away", confidence: 90 }),
      makeFinding({ file: "a.ts", line: 11, title: "other category", category: "security", confidence: 80 }),
      makeFinding({ file: "b.ts", line: 11, title: "other file", confidence: 75 }),
    ];

    const result = selectFindings(findings, { minConfidence: 70, maxComments: 2, previousFindings });

    expect(result.repeated.map((finding) => finding.title)).toEqual(["moved a little"]);
    expect(result.selected.map((finding) => finding.title)).toEqual(["too far away", "other category"]);
    expect(result.overLimit.map((finding) => finding.title)).toEqual(["other file"]);
  });

  it("still reports a worse problem or another leaked secret next to an earlier comment", () => {
    const previousFindings = [
      { path: "a.ts", startLine: 10, endLine: 10, category: "security" as const, severity: "low" as const },
      { path: "a.ts", startLine: 20, endLine: 20, category: "secret" as const, severity: "critical" as const },
    ];
    const findings = [
      makeFinding({ file: "a.ts", line: 10, category: "security", severity: "critical", title: "worse" }),
      makeFinding({ file: "a.ts", line: 21, category: "secret", severity: "critical", title: "second key" }),
      makeFinding({ file: "a.ts", line: 20, category: "secret", severity: "critical", title: "first key" }),
    ];

    const result = selectFindings(findings, { minConfidence: 70, maxComments: 5, previousFindings });

    expect(result.selected.map((finding) => finding.title)).toEqual(["worse", "second key"]);
    expect(result.repeated.map((finding) => finding.title)).toEqual(["first key"]);
  });
});
