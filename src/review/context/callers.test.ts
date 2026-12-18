import { describe, expect, it } from "vitest";
import type { DiffFile, DiffLine } from "../../core/types.js";
import { findChangedDefinitions, selectCallerSnippets, type SourceFile } from "./callers.js";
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

function sourceFile(path: string, lineCount: number, references: FileSymbols["references"]): SourceFile {
  const source = Array.from({ length: lineCount }, (_, index) => `line ${String(index + 1)}`).join("\n");
  return { path, source, symbols: { definitions: [], references } };
}

describe("selectCallerSnippets", () => {
  const changedSymbols = [{ name: "scheduleRetry", path: "src/retry.ts" }];

  it("returns a window of three lines around each call site with a reason", () => {
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [sourceFile("src/jobs.ts", 20, [{ name: "scheduleRetry", line: 10, kind: "call" }])],
      visibleLines: new Map(),
    });

    expect(snippets).toEqual([
      {
        path: "src/jobs.ts",
        startLine: 7,
        content: ["line 7", "line 8", "line 9", "line 10", "line 11", "line 12", "line 13"].join("\n"),
        reason: "Calls scheduleRetry, which this PR changes in src/retry.ts.",
      },
    ]);
  });

  it("clips the window at the start and end of the file", () => {
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [sourceFile("src/a.ts", 3, [{ name: "scheduleRetry", line: 1, kind: "call" }])],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => [snippet.startLine, snippet.content])).toEqual([[1, "line 1\nline 2\nline 3"]]);
  });

  it("skips call sites already visible in the diff", () => {
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [
        sourceFile("src/retry.ts", 20, [{ name: "scheduleRetry", line: 4, kind: "call" }]),
        sourceFile("src/jobs.ts", 20, [{ name: "scheduleRetry", line: 4, kind: "call" }]),
      ],
      visibleLines: new Map([["src/retry.ts", new Set([3, 4, 5])]]),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/jobs.ts"]);
  });

  it("ignores references to symbols the PR did not change", () => {
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [sourceFile("src/jobs.ts", 20, [{ name: "unrelated", line: 4, kind: "call" }])],
      visibleLines: new Map(),
    });

    expect(snippets).toEqual([]);
  });

  it("keeps at most three call sites per changed symbol, in path order", () => {
    const candidates = ["src/e.ts", "src/d.ts", "src/c.ts", "src/b.ts", "src/a.ts"].map((path) =>
      sourceFile(path, 5, [{ name: "scheduleRetry", line: 2, kind: "call" }]),
    );

    const snippets = selectCallerSnippets({ changedSymbols, candidates, visibleLines: new Map() });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
  });

  it("skips a call site whose line is already inside an earlier snippet", () => {
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [
        sourceFile("src/jobs.ts", 20, [
          { name: "scheduleRetry", line: 5, kind: "call" },
          { name: "scheduleRetry", line: 7, kind: "call" },
          { name: "scheduleRetry", line: 15, kind: "call" },
        ]),
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.startLine)).toEqual([2, 12]);
  });

  it("stops adding snippets once the token budget is spent", () => {
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: ["src/a.ts", "src/b.ts"].map((path) =>
        sourceFile(path, 20, [{ name: "scheduleRetry", line: 10, kind: "call" }]),
      ),
      visibleLines: new Map(),
      budget: { maxCallersPerSymbol: 3, maxTotalTokens: 40 },
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/a.ts"]);
  });
});
