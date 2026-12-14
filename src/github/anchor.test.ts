import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { DiffFile, Finding } from "../core/types.js";
import { anchorFindings } from "./anchor.js";

const SAMPLE_FILES: readonly DiffFile[] = [
  {
    path: "src/app.ts",
    previousPath: null,
    status: "modified",
    hunks: [
      {
        oldStart: 10,
        oldLines: 3,
        newStart: 10,
        newLines: 4,
        lines: [
          {
            type: "context",
            content: "const x = 1;",
            oldLine: 10,
            newLine: 10,
          },
          { type: "del", content: "const y = 2;", oldLine: 11, newLine: null },
          { type: "add", content: "const y = 3;", oldLine: null, newLine: 11 },
          { type: "add", content: "const z = 4;", oldLine: null, newLine: 12 },
          { type: "context", content: "return x;", oldLine: 12, newLine: 13 },
        ],
      },
    ],
  },
  {
    path: "src/removed.ts",
    previousPath: null,
    status: "deleted",
    hunks: [
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 0,
        newLines: 0,
        lines: [{ type: "del", content: "old()", oldLine: 1, newLine: null }],
      },
    ],
  },
];

describe("anchorFindings", () => {
  it("anchors findings on valid RIGHT-side lines and formats the comment body", () => {
    const findings: Finding[] = [
      {
        file: "src/app.ts",
        line: 11,
        severity: "high",
        title: "Off-by-one value",
        body: "Expected y to stay 2.",
      },
    ];

    expect(anchorFindings(SAMPLE_FILES, findings)).toEqual([
      {
        path: "src/app.ts",
        line: 11,
        side: "RIGHT",
        body: "**[HIGH] Off-by-one value**\n\nExpected y to stay 2.",
      },
    ]);
  });

  it("drops findings for unknown files, deleted files, and out-of-hunk lines", () => {
    const findings: Finding[] = [
      {
        file: "src/hallucinated.ts",
        line: 11,
        severity: "low",
        title: "Ghost file",
        body: "Does not exist.",
      },
      {
        file: "src/removed.ts",
        line: 1,
        severity: "medium",
        title: "Deleted file",
        body: "File was deleted.",
      },
      {
        file: "src/app.ts",
        line: 99,
        severity: "critical",
        title: "Outside hunk",
        body: "Line 99 is not in diff.",
      },
    ];

    expect(anchorFindings(SAMPLE_FILES, findings)).toEqual([]);
  });

  it("deduplicates findings with the same file, line, and title regardless of case", () => {
    const findings: Finding[] = [
      {
        file: "src/app.ts",
        line: 12,
        severity: "medium",
        title: "Unused Variable",
        body: "First report.",
      },
      {
        file: "src/app.ts",
        line: 12,
        severity: "medium",
        title: "unused variable",
        body: "Duplicate report.",
      },
    ];

    const anchored = anchorFindings(SAMPLE_FILES, findings);
    expect(anchored).toHaveLength(1);
    expect(anchored[0]?.body).toContain("First report.");
  });

  it("never anchors a comment outside the diff hunks (property)", () => {
    const validLines = new Set([10, 11, 12, 13]);
    const findingArb = fc.record({
      file: fc.constantFrom("src/app.ts", "src/removed.ts", "src/other.ts"),
      line: fc.integer({ min: 1, max: 30 }),
      severity: fc.constantFrom(
        "critical" as const,
        "high" as const,
        "medium" as const,
        "low" as const,
      ),
      title: fc.string({ minLength: 1, maxLength: 30 }),
      body: fc.string({ minLength: 1, maxLength: 60 }),
    });

    fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 20 }), (findings) => {
        const anchored = anchorFindings(SAMPLE_FILES, findings);
        for (const comment of anchored) {
          expect(comment.path).toBe("src/app.ts");
          expect(comment.side).toBe("RIGHT");
          expect(validLines.has(comment.line)).toBe(true);
        }
      }),
    );
  });
});
