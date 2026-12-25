import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Finding } from "../src/core/types.js";
import type { ExpectedFinding } from "./schema.js";
import { aggregateScores, formatEvalReport, scoreCase } from "./score.js";

describe("scoreCase", () => {
  it("scores an exact match within line tolerance and keyword match as true positive", () => {
    const expected: ExpectedFinding[] = [
      {
        file: "src/users.ts",
        line: 10,
        lineTolerance: 2,
        keywords: ["sql", "injection"],
      },
    ];
    const actual: Finding[] = [
      {
        file: "src/users.ts",
        line: 12,
        severity: "critical",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "SQL injection risk",
        body: "Use parameterized queries.",
      },
    ];

    expect(scoreCase(expected, actual)).toEqual({
      truePositives: 1,
      falsePositives: 0,
      falseNegatives: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
  });

  it("counts findings outside line tolerance or missing keywords as false positive and false negative", () => {
    const expected: ExpectedFinding[] = [
      {
        file: "src/users.ts",
        line: 10,
        lineTolerance: 1,
        keywords: ["sql", "injection"],
      },
    ];

    const wrongLine: Finding[] = [
      {
        file: "src/users.ts",
        line: 13,
        severity: "high",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "SQL injection",
        body: "Interpolated query.",
      },
    ];
    expect(scoreCase(expected, wrongLine)).toEqual({
      truePositives: 0,
      falsePositives: 1,
      falseNegatives: 1,
      precision: 0,
      recall: 0,
      f1: 0,
    });

    const wrongReason: Finding[] = [
      {
        file: "src/users.ts",
        line: 10,
        severity: "low",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "Naming nit",
        body: "Rename variable id.",
      },
    ];
    expect(scoreCase(expected, wrongReason)).toEqual({
      truePositives: 0,
      falsePositives: 1,
      falseNegatives: 1,
      precision: 0,
      recall: 0,
      f1: 0,
    });
  });

  it("matches each expected finding at most once even if duplicate actual findings match", () => {
    const expected: ExpectedFinding[] = [
      {
        file: "src/auth.ts",
        line: 5,
        lineTolerance: 2,
        keywords: ["equality", "includes"],
      },
    ];
    const actual: Finding[] = [
      {
        file: "src/auth.ts",
        line: 5,
        severity: "critical",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "Substring match",
        body: "Avoid includes for role check.",
      },
      {
        file: "src/auth.ts",
        line: 6,
        severity: "high",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "Role equality",
        body: "Use strict equality.",
      },
    ];

    expect(scoreCase(expected, actual)).toEqual({
      truePositives: 1,
      falsePositives: 1,
      falseNegatives: 0,
      precision: 0.5,
      recall: 1,
      f1: 2 / 3,
    });
  });

  it("handles clean PRs with zero expected findings cleanly", () => {
    expect(scoreCase([], [])).toEqual({
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });

    const falseAlarm: Finding[] = [
      {
        file: "src/clean.ts",
        line: 4,
        severity: "low",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "Bogus warning",
        body: "Not an actual bug.",
      },
    ];
    expect(scoreCase([], falseAlarm)).toEqual({
      truePositives: 0,
      falsePositives: 1,
      falseNegatives: 0,
      precision: 0,
      recall: 0,
      f1: 0,
    });
  });

  it("always produces precision, recall, and f1 within [0, 1] and conserves counts (property)", async () => {
    const expectedArb = fc.record({
      file: fc.constantFrom("a.ts", "b.ts"),
      line: fc.integer({ min: 1, max: 20 }),
      lineTolerance: fc.integer({ min: 0, max: 3 }),
      keywords: fc.array(fc.constantFrom("sql", "null", "race"), { minLength: 1, maxLength: 2 }),
    });
    const actualArb = fc.record({
      file: fc.constantFrom("a.ts", "b.ts", "c.ts"),
      line: fc.integer({ min: 1, max: 20 }),
      severity: fc.constantFrom("critical" as const, "high" as const, "medium" as const, "low" as const),
      title: fc.constantFrom("sql bug", "null deref", "unrelated"),
      body: fc.constantFrom("race condition", "details"),
    });

    await fc.assert(
      fc.property(
        fc.array(expectedArb, { maxLength: 6 }),
        fc.array(actualArb, { maxLength: 6 }),
        (expected, actual) => {
          const score = scoreCase(expected, actual);
          expect(score.truePositives + score.falsePositives).toBe(actual.length);
          expect(score.truePositives + score.falseNegatives).toBe(expected.length);
          expect(score.precision).toBeGreaterThanOrEqual(0);
          expect(score.precision).toBeLessThanOrEqual(1);
          expect(score.recall).toBeGreaterThanOrEqual(0);
          expect(score.recall).toBeLessThanOrEqual(1);
          expect(score.f1).toBeGreaterThanOrEqual(0);
          expect(score.f1).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});

describe("aggregateScores and formatEvalReport", () => {
  it("micro-averages precision, recall, and f1 across cases", () => {
    const summary = aggregateScores([
      { truePositives: 2, falsePositives: 0, falseNegatives: 1, precision: 1, recall: 2 / 3, f1: 0.8 },
      { truePositives: 0, falsePositives: 1, falseNegatives: 0, precision: 0, recall: 0, f1: 0 },
    ]);

    expect(summary).toEqual({
      truePositives: 2,
      falsePositives: 1,
      falseNegatives: 1,
      precision: 2 / 3,
      recall: 2 / 3,
      f1: 2 / 3,
    });
  });

  it("formats a readable summary report", () => {
    const text = formatEvalReport({
      cases: [
        {
          id: "sql-injection",
          expectedCount: 1,
          actualCount: 1,
          score: { truePositives: 1, falsePositives: 0, falseNegatives: 0, precision: 1, recall: 1, f1: 1 },
          usage: { inputTokens: 120, outputTokens: 30 },
        },
      ],
      summary: { truePositives: 1, falsePositives: 0, falseNegatives: 0, precision: 1, recall: 1, f1: 1 },
      totalUsage: { inputTokens: 120, outputTokens: 30 },
    });

    expect(text).toContain("sql-injection");
    expect(text).toContain("Precision: 100.0%");
    expect(text).toContain("Recall: 100.0%");
    expect(text).toContain("F1: 100.0%");
    expect(text).toContain("Tokens: 120 in / 30 out");
  });
});
