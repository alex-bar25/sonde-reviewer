import { describe, expect, it } from "vitest";
import { loadSymbolExtractor } from "./symbols.js";

describe("loadSymbolExtractor with files made to break the parser", () => {
  it("gives up on a file whose queries take too long, and still reads the next one", async () => {
    const problems: string[] = [];
    const extract = await loadSymbolExtractor(["a.py"], (problem) => problems.push(problem));

    expect(extract("slow.py", "(".repeat(200_000))).toBeUndefined();
    expect(extract("fine.py", "load()")?.references).toEqual([{ name: "load", line: 1, kind: "call" }]);
    expect(problems).toEqual([]);
  }, 20_000);

  it("stops reading files after five slow ones", async () => {
    const problems: string[] = [];
    const extract = await loadSymbolExtractor(["a.py"], (problem) => problems.push(problem));
    for (let index = 0; index < 5; index += 1) {
      extract("slow.py", "(".repeat(200_000));
    }

    expect(extract("fine.py", "load()")).toBeUndefined();
    expect(problems).toEqual(["Several files took too long to parse, so codebase context is incomplete."]);
  }, 60_000);

  it("reports a parser crash once and reads no more files, because the parser cannot recover", async () => {
    const problems: string[] = [];
    const extract = await loadSymbolExtractor(["a.cs"], (problem) => problems.push(problem));

    expect(extract("crash.cs", "%w(".repeat(2800))).toBeUndefined();
    expect(extract("fine.cs", "class A {}")).toBeUndefined();
    expect(problems).toEqual(["The code parser crashed on crash.cs, so codebase context is incomplete."]);

    const laterProblems: string[] = [];
    const later = await loadSymbolExtractor(["a.cs"], (problem) => laterProblems.push(problem));
    expect(later("fine.cs", "class A {}")).toBeUndefined();
    expect(laterProblems).toEqual(["The code parser crashed earlier, so codebase context is incomplete."]);
  });
});
