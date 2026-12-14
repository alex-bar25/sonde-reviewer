import { describe, expect, it } from "vitest";
import { collectDiffRightLines } from "./diff.js";
import type { DiffFile } from "./types.js";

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
  {
    path: "src/deleted.ts",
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

describe("collectDiffRightLines", () => {
  it("collects all RIGHT-side lines or added-only lines and ignores deleted files", () => {
    const allLines = collectDiffRightLines(SAMPLE_FILES);
    expect([...(allLines.get("src/app.ts") ?? [])]).toEqual([1, 2]);
    expect(allLines.has("src/deleted.ts")).toBe(false);

    const addedLines = collectDiffRightLines(SAMPLE_FILES, { addedOnly: true });
    expect([...(addedLines.get("src/app.ts") ?? [])]).toEqual([2]);
    expect(addedLines.has("src/deleted.ts")).toBe(false);
  });
});
