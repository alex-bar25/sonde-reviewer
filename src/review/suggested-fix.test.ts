import { describe, expect, it } from "vitest";
import type { DiffFile, ScoredFinding } from "../core/types.js";
import { resolveSuggestedFix } from "./suggested-fix.js";

const FILES: readonly DiffFile[] = [
  {
    path: "src/a.ts",
    previousPath: null,
    status: "modified",
    hunks: [
      {
        oldStart: 1,
        oldLines: 2,
        newStart: 1,
        newLines: 3,
        lines: [
          { type: "context", content: "function f() {", oldLine: 1, newLine: 1 },
          { type: "del", content: "  return 0;", oldLine: 2, newLine: null },
          { type: "add", content: "  const x = 1;", oldLine: null, newLine: 2 },
          { type: "add", content: "  return x;", oldLine: null, newLine: 3 },
        ],
      },
      {
        oldStart: 20,
        oldLines: 1,
        newStart: 21,
        newLines: 1,
        lines: [{ type: "add", content: "f();", oldLine: null, newLine: 21 }],
      },
    ],
  },
];

function resolve(overrides: Partial<ScoredFinding>) {
  const { endLine, fix } = resolveSuggestedFix(
    {
      file: "src/a.ts",
      line: 2,
      endLine: null,
      severity: "high",
      category: "logic",
      title: "Wrong value",
      body: "Returns 1.",
      suggestion: null,
      confidence: 90,
      judgeReason: "Confirmed.",
      ...overrides,
    },
    FILES,
  );
  return { endLine, fix };
}

describe("resolveSuggestedFix", () => {
  it("pairs a suggestion with the exact new-side lines it replaces", () => {
    expect(resolve({ endLine: 3, suggestion: "  return 2;\n" })).toEqual({
      endLine: 3,
      fix: { original: "  const x = 1;\n  return x;", replacement: "  return 2;" },
    });
  });

  it("keeps an empty suggestion, which deletes the lines", () => {
    expect(resolve({ suggestion: "" }).fix).toEqual({ original: "  const x = 1;", replacement: "" });
  });

  it.each([
    { reason: "spans two hunks", endLine: 21 },
    { reason: "ends before it starts", endLine: 1 },
    { reason: "leaves the diff", endLine: 9 },
  ])("drops the range and the suggestion when the range $reason", ({ endLine }) => {
    expect(resolve({ endLine, suggestion: "x" })).toEqual({ endLine: null, fix: null });
  });

  it("drops suggestions that change nothing or contain a redacted secret", () => {
    expect(resolve({ suggestion: "  const x = 1;" }).fix).toBeNull();
    expect(resolve({ suggestion: '  const x = "[REDACTED]";' }).fix).toBeNull();
  });
});
