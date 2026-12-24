import { describe, expect, it } from "vitest";
import type { DiffFile, DiffLine } from "../../core/types.js";
import { findChangedDefinitions } from "./changed-symbols.js";
import type { FileSymbols } from "./symbols.js";

function context(line: number, content = ""): DiffLine {
  return { type: "context", content, oldLine: line, newLine: line };
}

function added(line: number, content = ""): DiffLine {
  return { type: "add", content, oldLine: null, newLine: line };
}

function deleted(oldLine: number, content = ""): DiffLine {
  return { type: "del", content, oldLine, newLine: null };
}

function diffFile(path: string, lines: readonly DiffLine[]): DiffFile {
  return {
    path,
    previousPath: null,
    status: "modified",
    hunks: [{ oldStart: 1, oldLines: lines.length, newStart: 1, newLines: lines.length, lines }],
  };
}

const RETRY_SYMBOLS: FileSymbols = {
  definitions: [
    { name: "RetryQueue", startLine: 1, endLine: 10 },
    { name: "push", startLine: 2, endLine: 5 },
    { name: "drain", startLine: 6, endLine: 9 },
  ],
  references: [],
  imports: [],
  testCases: [],
};

describe("findChangedDefinitions", () => {
  it("returns the innermost definition around each added line", () => {
    const file = diffFile("src/retry.ts", [context(2), added(3), context(4)]);

    expect(findChangedDefinitions(file, RETRY_SYMBOLS)).toEqual([{ name: "push", startLine: 2, endLine: 5 }]);
  });

  it("anchors a deletion to the new-side line before it", () => {
    const file = diffFile("src/retry.ts", [context(6), deleted(7), context(7)]);

    expect(findChangedDefinitions(file, RETRY_SYMBOLS)).toEqual([{ name: "drain", startLine: 6, endLine: 9 }]);
  });

  it("returns definitions in source order without duplicates", () => {
    const file = diffFile("src/retry.ts", [added(7), added(8), added(3)]);

    expect(findChangedDefinitions(file, RETRY_SYMBOLS).map((definition) => definition.name)).toEqual(["push", "drain"]);
  });

  it("ignores changes outside any definition", () => {
    const file = diffFile("src/retry.ts", [added(12)]);

    expect(findChangedDefinitions(file, RETRY_SYMBOLS)).toEqual([]);
  });
});
