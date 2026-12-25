import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { loadSymbolExtractor, type SymbolExtractor } from "./symbols.js";

let extract: SymbolExtractor;

beforeAll(async () => {
  extract = await loadSymbolExtractor(["a.ts", "a.tsx", "a.js"]);
});

const TYPESCRIPT_SOURCE = [
  'import { delay } from "./time";',
  "",
  "export function scheduleRetry(seconds: number): Promise<void> {",
  "  return delay(seconds * 1000);",
  "}",
  "",
  "export class RetryQueue {",
  "  push(job: string): void {",
  "    scheduleRetry(5);",
  "    this.log.write(job);",
  "  }",
  "}",
  "",
  "export const backoff = (attempt: number): number => attempt * 2;",
  "const queue = new RetryQueue();",
].join("\n");

describe("loadSymbolExtractor", () => {
  it("extracts functions, classes, methods, and arrow function constants with 1-based line ranges", () => {
    const symbols = extract("src/retry.ts", TYPESCRIPT_SOURCE);

    expect(symbols?.definitions).toEqual([
      { name: "scheduleRetry", startLine: 3, endLine: 5 },
      { name: "RetryQueue", startLine: 7, endLine: 12 },
      { name: "push", startLine: 8, endLine: 11 },
      { name: "backoff", startLine: 14, endLine: 14 },
    ]);
  });

  it("extracts plain calls, method calls, and constructor calls as references", () => {
    const symbols = extract("src/retry.ts", TYPESCRIPT_SOURCE);

    expect(symbols?.references).toEqual([
      { name: "delay", line: 4, kind: "call" },
      { name: "scheduleRetry", line: 9, kind: "call" },
      { name: "write", line: 10, kind: "member" },
      { name: "RetryQueue", line: 15, kind: "new" },
    ]);
  });

  it("extracts named, renamed, and default imports with their specifiers", () => {
    const source = [
      'import { delay, scheduleRetry as retry } from "./time.js";',
      'import createQueue, { type Queue } from "../queue";',
      'import { default as chalk } from "chalk";',
      'import * as metrics from "./metrics";',
      'import "./polyfill";',
    ].join("\n");

    expect(extract("src/retry.ts", source)?.imports).toEqual([
      { localName: "delay", importedName: "delay", specifier: "./time.js" },
      { localName: "retry", importedName: "scheduleRetry", specifier: "./time.js" },
      { localName: "createQueue", importedName: "createQueue", specifier: "../queue" },
      { localName: "Queue", importedName: "Queue", specifier: "../queue" },
      { localName: "chalk", importedName: "chalk", specifier: "chalk" },
    ]);
  });

  it("parses TSX components and the calls inside them", () => {
    const source = [
      "export function Banner({ name }: { name: string }) {",
      "  return <div>{formatName(name)}</div>;",
      "}",
    ].join("\n");

    expect(extract("src/ui/Banner.tsx", source)).toEqual({
      definitions: [{ name: "Banner", startLine: 1, endLine: 3 }],
      references: [{ name: "formatName", line: 2, kind: "call" }],
      imports: [],
      testCases: [],
    });
  });

  it.each(["src/ui/Page.tsx", "src/ui/Page.jsx"])("treats rendering a component as a call in %s", (filePath) => {
    const source = [
      "const page = (",
      "  <Layout>",
      '    <Banner name="Ada" />',
      "    <span>text</span>",
      "  </Layout>",
      ");",
    ].join("\n");

    expect(extract(filePath, source)?.references).toEqual([
      { name: "Layout", line: 2, kind: "call" },
      { name: "Banner", line: 3, kind: "call" },
    ]);
  });

  it("extracts the line range of each test case, including modifiers and tables", () => {
    const source = [
      'describe("delay", () => {',
      '  it("waits", () => {',
      "    expect(delay(1)).toBe(1000);",
      "  });",
      '  test.skip("skipped", () => {});',
      '  it.each([1, 2])("waits %d", (seconds) => {',
      "    delay(seconds);",
      "  });",
      "});",
      'pattern.test("text");',
    ].join("\n");

    const ranges = extract("src/delay.test.ts", source)?.testCases ?? [];
    expect(ranges).toContainEqual({ startLine: 2, endLine: 4 });
    expect(ranges).toContainEqual({ startLine: 5, endLine: 5 });
    expect(ranges).toContainEqual({ startLine: 6, endLine: 8 });
    expect(ranges.filter((range) => range.startLine === 1 || range.startLine === 10)).toEqual([]);
  });

  it("parses JavaScript, including function expressions assigned to constants", () => {
    const source = ["const total = function (items) {", "  return sum(items);", "};", "class Cart {}"].join("\n");

    expect(extract("lib/cart.mjs", source)).toEqual({
      definitions: [
        { name: "total", startLine: 1, endLine: 3 },
        { name: "Cart", startLine: 4, endLine: 4 },
      ],
      references: [{ name: "sum", line: 2, kind: "call" }],
      imports: [],
      testCases: [],
    });
  });

  it("returns undefined for unsupported file types", () => {
    expect(extract("README.md", "# Title")).toBeUndefined();
    expect(extract("main.py", "def run():\n    pass")).toBeUndefined();
  });

  it("keeps names and line numbers exact after arbitrary Unicode text", async () => {
    await fc.assert(
      fc.property(fc.array(fc.string({ unit: "grapheme" }), { maxLength: 5 }), (comments) => {
        const commentLines = comments.map((text) => `// ${text.replace(/[\n\r\u{2028}\u{2029}]/gu, " ")}`);
        const source = [...commentLines, "function target() {", "  return helper();", "}"].join("\n");
        const offset = commentLines.length;

        expect(extract("src/unicode.ts", source)).toEqual({
          definitions: [{ name: "target", startLine: offset + 1, endLine: offset + 3 }],
          references: [{ name: "helper", line: offset + 2, kind: "call" }],
          imports: [],
          testCases: [],
        });
      }),
    );
  });
});
