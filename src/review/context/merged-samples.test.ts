import { beforeAll, describe, expect, it } from "vitest";
import { findMergedSamples, selectMergedSampleSnippets } from "./merged-samples.js";
import { parseSourceFile, type SourceFile } from "./source-files.js";
import { loadSymbolExtractor, type SymbolExtractor } from "./symbols.js";

let extract: SymbolExtractor;

beforeAll(async () => {
  extract = await loadSymbolExtractor(["a.ts"]);
});

function parse(filePath: string, source: string): SourceFile {
  const parsed = parseSourceFile(filePath, source, { repoPaths: new Set(), extract });
  if (parsed === undefined) {
    throw new Error(`could not parse ${filePath}`);
  }
  return parsed;
}

function functionOf(name: string, lineCount: number): string {
  return [`function ${name}() {`, ...Array.from({ length: lineCount - 2 }, () => "  step();"), "}"].join("\n");
}

describe("findMergedSamples", () => {
  it("finds merged neighbors in the same language, most recent first", () => {
    const commits = [
      { sha: "c3", paths: ["src/api/new.ts", "src/api/orders.ts", "src/api/orders.test.ts", "src/api/notes.py"] },
      { sha: "c2", paths: ["src/web/page.ts", "src/api/users.ts"] },
      { sha: "c1", paths: ["src/api/legacy.ts", "src/api/deleted.ts"] },
    ];
    const repoPaths = new Set(commits.flatMap((commit) => commit.paths).filter((path) => !path.includes("deleted")));

    expect(findMergedSamples({ commits, changedPaths: new Set(["src/api/new.ts"]), repoPaths })).toEqual([
      { path: "src/api/orders.ts", changedPath: "src/api/new.ts" },
      { path: "src/api/users.ts", changedPath: "src/api/new.ts" },
      { path: "src/api/legacy.ts", changedPath: "src/api/new.ts" },
    ]);
  });
});

describe("selectMergedSampleSnippets", () => {
  const sample = { path: "src/api/orders.ts", changedPath: "src/api/new.ts" };

  it("shows the longest definition that still fits", () => {
    const source = [functionOf("tiny", 3), functionOf("typical", 10), functionOf("huge", 60)].join("\n");

    expect(selectMergedSampleSnippets([{ sample, file: parse(sample.path, source) }], [])).toEqual([
      {
        path: "src/api/orders.ts",
        startLine: 4,
        content: functionOf("typical", 10),
        reason: "Recently merged code next to src/api/new.ts, as an example of how this repository does things.",
      },
    ]);
  });

  it("skips files that another snippet already shows", () => {
    const file = parse(sample.path, functionOf("typical", 10));
    const shown = [{ path: sample.path, startLine: 1, content: "x", reason: "Calls x." }];

    expect(selectMergedSampleSnippets([{ sample, file }], shown)).toEqual([]);
  });

  it("shows at most two files, and lets a file without a usable definition cost no slot", () => {
    const sources = [functionOf("tiny", 2), ...["a", "b", "c"].map((name) => functionOf(name, 10))];
    const samples = sources.map((source, index) => {
      const filePath = `src/api/${String(index)}.ts`;
      return { sample: { ...sample, path: filePath }, file: parse(filePath, source) };
    });

    expect(selectMergedSampleSnippets(samples, []).map((snippet) => snippet.path)).toEqual([
      "src/api/1.ts",
      "src/api/2.ts",
    ]);
  });
});
