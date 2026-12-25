import { describe, expect, it } from "vitest";
import type { DiffFile, DiffLine } from "../../core/types.js";
import type { SourceFile } from "./source-files.js";
import { findCalledNames, selectCalleeSnippets } from "./callees.js";
import type { FileSymbols, SymbolDefinition } from "./symbols.js";

function added(line: number): DiffLine {
  return { type: "add", content: "", oldLine: null, newLine: line };
}

function context(line: number): DiffLine {
  return { type: "context", content: "", oldLine: line, newLine: line };
}

const CHECKOUT_DIFF: DiffFile = {
  path: "src/checkout.ts",
  previousPath: null,
  status: "modified",
  hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 4, lines: [context(1), added(2), added(3), added(4)] }],
};

describe("findCalledNames", () => {
  it("returns plain and constructor calls on added lines, once each, in order", () => {
    const symbols: FileSymbols = {
      definitions: [],
      references: [
        { name: "loadCart", line: 1, kind: "call" },
        { name: "chargeCard", line: 2, kind: "call" },
        { name: "Receipt", line: 3, kind: "new" },
        { name: "push", line: 3, kind: "member" },
        { name: "chargeCard", line: 4, kind: "call" },
      ],
      imports: [],
      testCases: [],
    };

    expect(findCalledNames(CHECKOUT_DIFF, symbols, new Map())).toEqual([
      { name: "chargeCard", path: "src/checkout.ts", definedIn: undefined },
      { name: "Receipt", path: "src/checkout.ts", definedIn: undefined },
    ]);
  });

  it("records where each name is defined, using the original name of renamed imports", () => {
    const symbols: FileSymbols = {
      definitions: [{ name: "total", startLine: 6, endLine: 8 }],
      references: [
        { name: "charge", line: 2, kind: "call" },
        { name: "total", line: 3, kind: "call" },
        { name: "round", line: 4, kind: "call" },
      ],
      imports: [],
      testCases: [],
    };
    const imports = new Map([
      ["charge", { name: "chargeCard", path: "src/payments.ts" }],
      ["round", { name: "round", path: undefined }],
    ]);

    expect(findCalledNames(CHECKOUT_DIFF, symbols, imports)).toEqual([
      { name: "chargeCard", path: "src/checkout.ts", definedIn: "src/payments.ts" },
      { name: "total", path: "src/checkout.ts", definedIn: "src/checkout.ts" },
      { name: "round", path: "src/checkout.ts", definedIn: undefined },
    ]);
  });
});

function sourceFile(path: string, lineCount: number, definitions: readonly SymbolDefinition[]): SourceFile {
  const source = Array.from({ length: lineCount }, (_, index) => `line ${String(index + 1)}`).join("\n");
  return { path, source, symbols: { definitions, references: [], imports: [], testCases: [] }, imports: new Map() };
}

const CALLED = [{ name: "chargeCard", path: "src/checkout.ts", definedIn: undefined }];

describe("selectCalleeSnippets", () => {
  it("returns the full definition of a called function with a reason", () => {
    const snippets = selectCalleeSnippets({
      calledNames: CALLED,
      candidates: [sourceFile("src/payments.ts", 10, [{ name: "chargeCard", startLine: 3, endLine: 6 }])],
      visibleLines: new Map(),
    });

    expect(snippets).toEqual([
      {
        path: "src/payments.ts",
        startLine: 3,
        content: "line 3\nline 4\nline 5\nline 6",
        reason: "Defines chargeCard, which changed code in src/checkout.ts calls.",
      },
    ]);
  });

  it("keeps only the first lines of a long definition and says so", () => {
    const snippets = selectCalleeSnippets({
      calledNames: CALLED,
      candidates: [sourceFile("src/payments.ts", 100, [{ name: "chargeCard", startLine: 1, endLine: 90 }])],
      visibleLines: new Map(),
      budget: { maxCallees: 5, maxLinesPerDefinition: 3, maxTotalTokens: 1500 },
    });

    expect(snippets.map((snippet) => [snippet.content, snippet.reason])).toEqual([
      ["line 1\nline 2\nline 3", "Defines chargeCard, which changed code in src/checkout.ts calls (first 3 lines)."],
    ]);
  });

  it("skips definitions whose first line is already visible in the diff", () => {
    const snippets = selectCalleeSnippets({
      calledNames: CALLED,
      candidates: [sourceFile("src/checkout.ts", 10, [{ name: "chargeCard", startLine: 6, endLine: 8 }])],
      visibleLines: new Map([["src/checkout.ts", new Set([6, 7, 8])]]),
    });

    expect(snippets).toEqual([]);
  });

  it("returns both definitions of a name defined twice, in path order", () => {
    const snippets = selectCalleeSnippets({
      calledNames: CALLED,
      candidates: [
        sourceFile("src/b.ts", 5, [{ name: "chargeCard", startLine: 1, endLine: 2 }]),
        sourceFile("src/a.ts", 5, [{ name: "chargeCard", startLine: 1, endLine: 2 }]),
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("shows a class once instead of repeating the constructors that share its name", () => {
    const snippets = selectCalleeSnippets({
      calledNames: [{ name: "Queue", path: "src/Checkout.java", definedIn: undefined }],
      candidates: [
        sourceFile("src/Queue.java", 10, [
          { name: "Queue", startLine: 1, endLine: 10 },
          { name: "Queue", startLine: 2, endLine: 4 },
          { name: "Queue", startLine: 5, endLine: 7 },
        ]),
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => [snippet.startLine, snippet.content.split("\n").length])).toEqual([[1, 10]]);
  });

  it("skips names that are defined more than twice or not at all", () => {
    const snippets = selectCalleeSnippets({
      calledNames: [...CALLED, { name: "setTimeout", path: "src/checkout.ts", definedIn: undefined }],
      candidates: ["src/a.ts", "src/b.ts", "src/c.ts"].map((path) =>
        sourceFile(path, 5, [{ name: "chargeCard", startLine: 1, endLine: 2 }]),
      ),
      visibleLines: new Map(),
    });

    expect(snippets).toEqual([]);
  });

  it("keeps definitions that mention tokenizer special tokens", () => {
    const source = 'const chargeCard = () => "<|endoftext|>";';
    const snippets = selectCalleeSnippets({
      calledNames: CALLED,
      candidates: [
        {
          path: "src/payments.ts",
          source,
          symbols: {
            definitions: [{ name: "chargeCard", startLine: 1, endLine: 1 }],
            references: [],
            imports: [],
            testCases: [],
          },
          imports: new Map(),
        },
      ],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.content)).toEqual([source]);
  });

  it("returns only the imported definition when several files define the name", () => {
    const candidates = ["src/a.ts", "src/b.ts", "src/c.ts"].map((path) =>
      sourceFile(path, 5, [{ name: "chargeCard", startLine: 1, endLine: 2 }]),
    );

    const snippets = selectCalleeSnippets({
      calledNames: [{ name: "chargeCard", path: "src/checkout.ts", definedIn: "src/b.ts" }],
      candidates,
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/b.ts"]);
  });

  it("falls back to matching by name when the imported file only re-exports it", () => {
    const snippets = selectCalleeSnippets({
      calledNames: [{ name: "chargeCard", path: "src/checkout.ts", definedIn: "src/index.ts" }],
      candidates: [sourceFile("src/payments.ts", 5, [{ name: "chargeCard", startLine: 1, endLine: 2 }])],
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/payments.ts"]);
  });

  it("returns same-named functions that two changed files import from different places, once each", () => {
    const candidates = ["src/a.ts", "src/b.ts"].map((path) =>
      sourceFile(path, 5, [{ name: "chargeCard", startLine: 1, endLine: 2 }]),
    );

    const snippets = selectCalleeSnippets({
      calledNames: [
        { name: "chargeCard", path: "src/one.ts", definedIn: "src/b.ts" },
        { name: "chargeCard", path: "src/two.ts", definedIn: "src/a.ts" },
        { name: "chargeCard", path: "src/three.ts", definedIn: undefined },
      ],
      candidates,
      visibleLines: new Map(),
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/b.ts", "src/a.ts"]);
  });

  it("stops at the maximum number of callees", () => {
    const names = ["one", "two", "three"];
    const snippets = selectCalleeSnippets({
      calledNames: names.map((name) => ({ name, path: "src/checkout.ts", definedIn: undefined })),
      candidates: names.map((name) => sourceFile(`src/${name}.ts`, 5, [{ name, startLine: 1, endLine: 2 }])),
      visibleLines: new Map(),
      budget: { maxCallees: 2, maxLinesPerDefinition: 40, maxTotalTokens: 1500 },
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/one.ts", "src/two.ts"]);
  });

  it("skips a definition that exceeds the token budget and keeps looking for smaller ones", () => {
    const snippets = selectCalleeSnippets({
      calledNames: ["large", "small"].map((name) => ({ name, path: "src/checkout.ts", definedIn: undefined })),
      candidates: [
        sourceFile("src/large.ts", 30, [{ name: "large", startLine: 1, endLine: 30 }]),
        sourceFile("src/small.ts", 5, [{ name: "small", startLine: 1, endLine: 2 }]),
      ],
      visibleLines: new Map(),
      budget: { maxCallees: 5, maxLinesPerDefinition: 40, maxTotalTokens: 40 },
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/small.ts"]);
  });

  it("stops adding definitions once the token budget is spent", () => {
    const snippets = selectCalleeSnippets({
      calledNames: [
        { name: "first", path: "src/checkout.ts", definedIn: undefined },
        { name: "second", path: "src/checkout.ts", definedIn: undefined },
      ],
      candidates: [
        sourceFile("src/first.ts", 10, [{ name: "first", startLine: 1, endLine: 7 }]),
        sourceFile("src/second.ts", 10, [{ name: "second", startLine: 1, endLine: 7 }]),
      ],
      visibleLines: new Map(),
      budget: { maxCallees: 5, maxLinesPerDefinition: 40, maxTotalTokens: 40 },
    });

    expect(snippets.map((snippet) => snippet.path)).toEqual(["src/first.ts"]);
  });
});
