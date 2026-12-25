import { describe, expect, it } from "vitest";
import { selectCallSiteSnippets } from "./call-sites.js";
import { selectCallerSnippets } from "./callers.js";
import type { SourceFile } from "./source-files.js";
import { loadSymbolExtractor, type FileSymbols } from "./symbols.js";

function sourceFile(
  path: string,
  lineCount: number,
  references: FileSymbols["references"],
  overrides: { readonly imports?: SourceFile["imports"]; readonly definitions?: FileSymbols["definitions"] } = {},
): SourceFile {
  const source = Array.from({ length: lineCount }, (_, index) => `line ${String(index + 1)}`).join("\n");
  return {
    path,
    source,
    symbols: { definitions: overrides.definitions ?? [], references, imports: [], testCases: [] },
    imports: overrides.imports ?? new Map(),
  };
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

  it("shows the whole function around the call, unless it is longer than 40 lines", () => {
    const definitions = [
      { name: "Worker", startLine: 1, endLine: 100 },
      { name: "short", startLine: 10, endLine: 30 },
      { name: "long", startLine: 40, endLine: 80 },
      { name: "oneLine", startLine: 90, endLine: 90 },
    ];
    const references = [29, 60, 90].map((line) => ({ name: "scheduleRetry", line, kind: "call" }) as const);
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [sourceFile("src/jobs.ts", 100, references, { definitions })],
      visibleLines: new Map(),
    });

    expect(snippets.map(({ startLine, content }) => [startLine, content.split("\n").at(-1)])).toEqual([
      [10, "line 32"],
      [57, "line 63"],
      [87, "line 93"],
    ]);
  });

  it("finds the callers of a changed Rust constructor and not those of other types", async () => {
    const extract = await loadSymbolExtractor(["src/orders.rs"]);
    const parse = (path: string, source: string): SourceFile => ({
      path,
      source,
      symbols: extract(path, source) ?? { definitions: [], references: [], imports: [], testCases: [] },
      imports: new Map(),
    });
    const orders = parse("src/orders.rs", "struct Orders;\nimpl Orders {\n  fn new() -> Self { Orders }\n}");
    const changed = orders.symbols.definitions.filter((definition) => definition.startLine === 3);

    const snippets = selectCallerSnippets({
      changedSymbols: changed.map(({ name }) => ({ name, path: orders.path })),
      candidates: [
        orders,
        parse("src/a.rs", "fn a() { Vec::new(); }"),
        parse("src/b.rs", "fn b() { Orders::new(); }"),
        parse("src/c.rs", "fn c() { HashMap::new(); }"),
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/b.rs"]);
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

  it("leaves test files to the related tests lookup", () => {
    const call = { name: "scheduleRetry", line: 1, kind: "call" } as const;
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: ["src/retry.test.ts", "test/jobs.ts", "src/worker.ts"].map((path) => sourceFile(path, 1, [call])),
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/worker.ts"]);
  });

  it("finds call sites that use a renamed import and says so", () => {
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [
        sourceFile("src/jobs.ts", 1, [{ name: "retry", line: 1, kind: "call" }], {
          imports: new Map([["retry", { name: "scheduleRetry", path: "src/retry.ts" }]]),
        }),
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.reason)).toEqual([
      "Calls scheduleRetry (imported as retry), which this PR changes in src/retry.ts.",
    ]);
  });

  it("skips calls to a different function that has the same name", () => {
    const definitions = [{ name: "scheduleRetry", startLine: 1, endLine: 1 }];
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [
        sourceFile("src/mail/retry.ts", 1, [], { definitions }),
        sourceFile("src/mail/send.ts", 1, [{ name: "scheduleRetry", line: 1, kind: "call" }], {
          imports: new Map([["scheduleRetry", { name: "scheduleRetry", path: "src/mail/retry.ts" }]]),
        }),
        sourceFile("src/local.ts", 5, [{ name: "scheduleRetry", line: 5, kind: "call" }], { definitions }),
        sourceFile("src/renamed.ts", 1, [{ name: "scheduleRetry", line: 1, kind: "call" }], {
          imports: new Map([["scheduleRetry", { name: "retryLater", path: "src/retry.ts" }]]),
        }),
      ],
      visibleLines: new Map(),
    });

    expect(snippets).toEqual([]);
  });

  it("keeps calls it cannot trace, such as re-exports, packages, and methods", () => {
    const call = { name: "scheduleRetry", line: 1, kind: "call" } as const;
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [
        sourceFile("src/a.ts", 1, [call], {
          imports: new Map([["scheduleRetry", { name: "scheduleRetry", path: "src/index.ts" }]]),
        }),
        sourceFile("src/b.ts", 1, [call], {
          imports: new Map([["scheduleRetry", { name: "scheduleRetry", path: undefined }]]),
        }),
        sourceFile("src/c.ts", 1, [{ ...call, kind: "member" }]),
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
  });

  it("spends the per-symbol limit on confirmed imports before name matches", () => {
    const call = { name: "scheduleRetry", line: 1, kind: "call" } as const;
    const imports = new Map([["scheduleRetry", { name: "scheduleRetry", path: "src/retry.ts" }]]);
    const snippets = selectCallerSnippets({
      changedSymbols,
      candidates: [
        sourceFile("src/a.ts", 1, [call]),
        sourceFile("src/b.ts", 1, [call]),
        sourceFile("src/y.ts", 1, [call], { imports }),
        sourceFile("src/z.ts", 1, [call], { imports }),
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/y.ts", "src/z.ts", "src/a.ts"]);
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

  it("skips a call site that exceeds the token budget and keeps looking for smaller ones", () => {
    const call = { name: "scheduleRetry", line: 1, kind: "call" } as const;
    const bundle = { ...sourceFile("src/bundle.ts", 1, [call]), source: "scheduleRetry();".repeat(50) };

    const snippets = selectCallerSnippets(
      { changedSymbols, candidates: [bundle, sourceFile("src/jobs.ts", 1, [call])], visibleLines: new Map() },
      { maxPerSymbol: 3, maxTotalTokens: 40 },
    );

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/jobs.ts"]);
  });

  it("tries a minified line with many calls only once when it exceeds the token budget", () => {
    const call = { name: "scheduleRetry", line: 1, kind: "call" } as const;
    const triedLines: number[] = [];

    const snippets = selectCallSiteSnippets({
      changedSymbols,
      candidates: [sourceFile("dist/bundle.js", 1, [call, call, call])],
      visibleLines: new Map(),
      budget: { maxPerSymbol: 3, maxTotalTokens: 0 },
      accepts: () => true,
      toSnippet: ({ file, reference }) => {
        triedLines.push(reference.line);
        return { path: file.path, startLine: reference.line, content: file.source, reason: "" };
      },
    });

    expect(snippets).toEqual([]);
    expect(triedLines).toEqual([1]);
  });

  it("stops adding snippets once the token budget is spent", () => {
    const snippets = selectCallerSnippets(
      {
        changedSymbols,
        candidates: ["src/a.ts", "src/b.ts"].map((path) =>
          sourceFile(path, 20, [{ name: "scheduleRetry", line: 10, kind: "call" }]),
        ),
        visibleLines: new Map(),
      },
      { maxPerSymbol: 3, maxTotalTokens: 40 },
    );

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/a.ts"]);
  });
});
