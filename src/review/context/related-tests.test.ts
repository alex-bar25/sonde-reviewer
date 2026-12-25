import { describe, expect, it } from "vitest";
import { selectRelatedTestSnippets } from "./related-tests.js";
import type { SourceFile } from "./source-files.js";
import type { LineRange } from "./symbols.js";

const CHANGED_SYMBOLS = [{ name: "scheduleRetry", path: "src/retry.ts" }];
const IMPORTS_RETRY = new Map([["scheduleRetry", { name: "scheduleRetry", path: "src/retry.ts" }]]);

interface TestFileOptions {
  readonly callLines: readonly number[];
  readonly testCases?: readonly LineRange[];
  readonly imports?: SourceFile["imports"];
  readonly kind?: "call" | "member";
}

function testFile(path: string, options: TestFileOptions): SourceFile {
  const { callLines, testCases = [], imports = IMPORTS_RETRY, kind = "call" } = options;
  return {
    path,
    source: Array.from({ length: 80 }, (_, index) => `line ${String(index + 1)}`).join("\n"),
    symbols: {
      definitions: [],
      references: callLines.map((line) => ({ name: "scheduleRetry", line, kind })),
      imports: [],
      testCases,
    },
    imports,
  };
}

function select(candidates: readonly SourceFile[], visibleLines: ReadonlyMap<string, ReadonlySet<number>> = new Map()) {
  return selectRelatedTestSnippets({ changedSymbols: CHANGED_SYMBOLS, candidates, visibleLines });
}

describe("selectRelatedTestSnippets", () => {
  it("returns the whole test case that calls a changed function", () => {
    const snippets = select([
      testFile("src/retry.test.ts", { callLines: [12], testCases: [{ startLine: 11, endLine: 13 }] }),
    ]);

    expect(snippets).toEqual([
      {
        path: "src/retry.test.ts",
        startLine: 11,
        content: "line 11\nline 12\nline 13",
        reason: "Tests scheduleRetry, which this PR changes in src/retry.ts.",
      },
    ]);
  });

  it("shows only the lines around the call when the test case is too long or there is none", () => {
    const snippets = select([
      testFile("src/retry.test.ts", { callLines: [20, 70], testCases: [{ startLine: 1, endLine: 50 }] }),
    ]);

    expect(snippets.map((snippet) => [snippet.startLine, snippet.content.split("\n").length])).toEqual([
      [17, 7],
      [67, 7],
    ]);
  });

  it("matches methods and unresolved imports only in tests that import or are named after the changed file", () => {
    const unrelated = { callLines: [1], imports: new Map(), kind: "member" } as const;
    const snippets = select([
      testFile("src/cart.test.ts", unrelated),
      testFile("test/retry.int.test.ts", unrelated),
      testFile("test/jobs.test.ts", { callLines: [1], kind: "member" }),
      testFile("src/retryable.test.ts", unrelated),
    ]);

    expect(snippets.map((snippet) => snippet.path)).toEqual(["test/jobs.test.ts", "test/retry.int.test.ts"]);
  });

  it.each([
    ["shop/tests.py", "shop/orders.py", ["shop/tests.py"]],
    ["src/orders/tests.rs", "src/orders/mod.rs", ["src/orders/tests.rs"]],
    ["src/orders/tests.rs", "src/orders.rs", ["src/orders/tests.rs"]],
    ["src/it/java/shop/OrderIT.java", "src/main/java/shop/Order.java", ["src/it/java/shop/OrderIT.java"]],
    ["shop/tests.py", "billing/orders.py", []],
    ["src/orders/tests.rs", "src/billing.rs", []],
  ])("links %s to a change in %s: %j", (testPath, changedPath, expected) => {
    const snippets = selectRelatedTestSnippets({
      changedSymbols: [{ name: "scheduleRetry", path: changedPath }],
      candidates: [testFile(testPath, { callLines: [1], imports: new Map(), kind: "member" })],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(expected);
  });

  it("ignores production code and tests already visible in the diff", () => {
    const snippets = select(
      [testFile("src/jobs.ts", { callLines: [1] }), testFile("src/retry.test.ts", { callLines: [5] })],
      new Map([["src/retry.test.ts", new Set([5])]]),
    );

    expect(snippets).toEqual([]);
  });

  it("returns each test case once and at most two per changed function", () => {
    const testCases = [
      { startLine: 1, endLine: 4 },
      { startLine: 6, endLine: 8 },
      { startLine: 10, endLine: 12 },
    ];
    const snippets = select([testFile("src/retry.test.ts", { callLines: [2, 3, 7, 11], testCases })]);

    expect(snippets.map((snippet) => snippet.startLine)).toEqual([1, 6]);
  });
});
