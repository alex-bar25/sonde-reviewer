import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { DiffFile } from "../core/types.js";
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
  it("anchors findings on valid RIGHT-side lines", () => {
    const findings = [
      {
        file: "src/app.ts",
        line: 11,
        endLine: null,
        title: "Off-by-one value",
      },
    ];

    expect(anchorFindings(SAMPLE_FILES, findings)).toEqual([
      { anchor: { path: "src/app.ts", line: 11, side: "RIGHT" }, finding: findings[0] },
    ]);
  });

  it("anchors a finding that spans several lines from its first to its last line", () => {
    const finding = { file: "src/app.ts", line: 11, endLine: 12, title: "Both values" };

    expect(anchorFindings(SAMPLE_FILES, [finding])[0]?.anchor).toEqual({
      path: "src/app.ts",
      start_line: 11,
      start_side: "RIGHT",
      line: 12,
      side: "RIGHT",
    });
    expect(anchorFindings(SAMPLE_FILES, [{ ...finding, endLine: 40 }])).toEqual([]);
  });

  it("drops findings for unknown files, deleted files, and out-of-hunk lines", () => {
    const findings = [
      {
        file: "src/hallucinated.ts",
        line: 11,
        endLine: null,
        title: "Ghost file",
      },
      {
        file: "src/removed.ts",
        line: 1,
        endLine: null,
        title: "Deleted file",
      },
      {
        file: "src/app.ts",
        line: 99,
        endLine: null,
        title: "Outside hunk",
      },
    ];

    expect(anchorFindings(SAMPLE_FILES, findings)).toEqual([]);
  });

  it("deduplicates findings with the same file, line, and title regardless of case", () => {
    const findings = [
      {
        file: "src/app.ts",
        line: 12,
        endLine: null,
        title: "Unused Variable",
      },
      {
        file: "src/app.ts",
        line: 12,
        endLine: null,
        title: "unused variable",
      },
    ];

    const anchored = anchorFindings(SAMPLE_FILES, findings);
    expect(anchored).toHaveLength(1);
    expect(anchored[0]?.finding).toBe(findings[0]);
  });

  it("never anchors a comment outside the diff hunks (property)", async () => {
    const validLines = new Set([10, 11, 12, 13]);
    const findingArb = fc.record({
      file: fc.constantFrom("src/app.ts", "src/removed.ts", "src/other.ts"),
      line: fc.integer({ min: 1, max: 30 }),
      endLine: fc.option(fc.integer({ min: 1, max: 30 })),
      title: fc.string({ minLength: 1, maxLength: 30 }),
    });

    await fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 20 }), (findings) => {
        const anchored = anchorFindings(SAMPLE_FILES, findings);
        for (const { anchor } of anchored) {
          expect(anchor.path).toBe("src/app.ts");
          expect(anchor.side).toBe("RIGHT");
          expect(validLines.has(anchor.line)).toBe(true);
          expect(validLines.has(anchor.start_line ?? anchor.line)).toBe(true);
        }
      }),
    );
  });
});
