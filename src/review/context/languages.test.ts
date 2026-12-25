import { describe, expect, it } from "vitest";
import { shareLanguage } from "./languages.js";
import { loadSymbolExtractor, type SymbolDefinition, type SymbolReference } from "./symbols.js";

interface LanguageCase {
  readonly file: string;
  readonly source: readonly string[];
  readonly definitions: readonly string[];
  readonly references: readonly string[];
  readonly testCases: readonly string[];
}

const CASES: readonly LanguageCase[] = [
  {
    file: "retry.py",
    source: [
      "class Queue:",
      "    def push(self, job):",
      "        schedule(job, 5)",
      "        self.log.write(job)",
      "",
      "async def test_push():",
      "    Queue().push(1)",
    ],
    definitions: ["Queue:1-4", "push:2-4", "test_push:6-7"],
    references: ["call schedule:3", "member write:4", "member push:7", "call Queue:7"],
    testCases: ["6-7"],
  },
  {
    file: "retry.go",
    source: [
      "package retry",
      "type Queue struct { size int }",
      "func (q *Queue) Push(job string) {",
      "\tschedule(job)",
      "\tlog.Write(job)",
      "}",
      "func TestPush(t *testing.T) {",
      "\tq := Queue{size: 1}",
      "}",
    ],
    definitions: ["Queue:2-2", "Push:3-6", "TestPush:7-9"],
    references: ["call schedule:4", "member Write:5", "new Queue:8"],
    testCases: ["7-9"],
  },
  {
    file: "Retry.java",
    source: [
      "class Queue {",
      "  Queue() { reset(); }",
      "  void push(String job) { log.write(job); }",
      "  @Test",
      "  void pushes() { new Queue(); }",
      '  @ParameterizedTest(name = "x")',
      "  void pushesMany() { }",
      "}",
    ],
    definitions: ["Queue:1-8", "Queue:2-2", "push:3-3", "pushes:4-5", "pushesMany:6-7"],
    references: ["call reset:2", "member write:3", "new Queue:5"],
    testCases: ["4-5", "6-7"],
  },
  {
    file: "retry.rb",
    source: [
      "module Jobs",
      "  class Queue",
      "    def push(job)",
      "      schedule(job)",
      "      log.write(job)",
      "    end",
      "    def self.build = Queue.new(1)",
      "  end",
      "end",
      'it "pushes" do',
      "  build(1)",
      "end",
    ],
    definitions: ["Jobs:1-9", "Queue:2-8", "push:3-6", "build:7-7"],
    references: ["call schedule:4", "member write:5", "new Queue:7", "member new:7", "call it:10", "call build:11"],
    testCases: ["10-12"],
  },
  {
    file: "retry.rs",
    source: [
      "struct Queue { size: u32 }",
      "impl Queue {",
      "    fn push(&self) { schedule(5); self.log.write(1); time::sleep(1); }",
      "}",
      "#[test]",
      "fn pushes() { let q = Queue { size: 1 }; }",
      "#[tokio::test]",
      "async fn pushes_later() {}",
    ],
    definitions: ["Queue:1-1", "push:3-3", "pushes:6-6", "pushes_later:8-8"],
    references: ["call schedule:3", "member write:3", "member sleep:3", "new Queue:6"],
    testCases: ["6-6", "8-8"],
  },
  {
    file: "Retry.php",
    source: [
      "<?php",
      "function schedule($job) { return $job; }",
      "class Queue {",
      "  public function push($job) { schedule($job); $this->log->write($job); Clock::now(); }",
      "  public function testPush() { new Queue(); }",
      "}",
    ],
    definitions: ["schedule:2-2", "Queue:3-6", "push:4-4", "testPush:5-5"],
    references: ["call schedule:4", "member write:4", "member now:4", "new Queue:5"],
    testCases: ["5-5"],
  },
  {
    file: "Retry.cs",
    source: [
      "class Queue {",
      "  void Push(string job) { Schedule(job); log.Write(job); }",
      "  [Fact]",
      "  public void Pushes() { var q = new Queue(); }",
      "}",
    ],
    definitions: ["Queue:1-5", "Push:2-2", "Pushes:3-4"],
    references: ["call Schedule:2", "member Write:2", "new Queue:4"],
    testCases: ["3-4"],
  },
];

interface ConstructorCase {
  readonly file: string;
  readonly source: readonly string[];
  readonly definitions: readonly string[];
  readonly calls: string;
  readonly references: readonly string[];
}

const CONSTRUCTOR_CASES: readonly ConstructorCase[] = [
  {
    file: "orders.py",
    source: ["class Orders:", "    def __init__(self, repo):", "        self.repo = repo"],
    definitions: ["Orders:1-3", "Orders:2-3"],
    calls: "Orders(repo)",
    references: ["call Orders:1"],
  },
  {
    file: "orders.ts",
    source: ["class Orders<T> {", "  constructor(private repo: Repo) {}", "}"],
    definitions: ["Orders:1-3", "Orders:2-2"],
    calls: "new Orders(repo)",
    references: ["new Orders:1"],
  },
  {
    file: "orders.js",
    source: ["class Orders {", "  constructor(repo) {}", "}"],
    definitions: ["Orders:1-3", "Orders:2-2"],
    calls: "new Orders(repo)",
    references: ["new Orders:1"],
  },
  {
    file: "orders.rb",
    source: ["class Orders", "  def initialize(repo)", "  end", "end"],
    definitions: ["Orders:1-4", "Orders:2-3"],
    calls: "Orders.new(repo)",
    references: ["member new:1", "new Orders:1"],
  },
  {
    file: "Orders.php",
    source: ["<?php", "class Orders {", "  public function __construct($repo) {}", "}"],
    definitions: ["Orders:2-4", "Orders:3-3"],
    calls: "<?php new Orders($repo);",
    references: ["new Orders:1"],
  },
  {
    file: "orders.rs",
    source: ["impl Orders {", "  fn new() {}", "}", "impl<T> Queue<T> {", "  fn new() {}", "}"],
    definitions: ["Orders:2-2", "Queue:5-5"],
    calls: "fn f() { Orders::new(); shop::Orders::new(); Queue::<u8>::new(); Vec::new(); }",
    references: [
      "member new:1",
      "member new:1",
      "member new:1",
      "member new:1",
      "new Orders:1",
      "new Orders:1",
      "new Queue:1",
      "new Vec:1",
    ],
  },
];

function describeDefinition({ name, startLine, endLine }: SymbolDefinition): string {
  return `${name}:${String(startLine)}-${String(endLine)}`;
}

function describeReference({ kind, name, line }: SymbolReference): string {
  return `${kind} ${name}:${String(line)}`;
}

describe("language support", () => {
  it.each(CASES)("extracts definitions, calls, and test cases from $file", async (example) => {
    const extract = await loadSymbolExtractor([example.file]);
    const symbols = extract(example.file, example.source.join("\n"));

    expect(symbols?.definitions.map(describeDefinition)).toEqual(example.definitions);
    expect(symbols?.references.map(describeReference).toSorted()).toEqual(example.references.toSorted());
    expect(symbols?.testCases.map(({ startLine, endLine }) => `${String(startLine)}-${String(endLine)}`)).toEqual(
      example.testCases,
    );
  });

  it.each(CONSTRUCTOR_CASES)("names a constructor in $file after the type its callers name", async (example) => {
    const extract = await loadSymbolExtractor([example.file]);
    const definitions = extract(example.file, example.source.join("\n"))?.definitions ?? [];
    const references = extract(example.file, example.calls)?.references ?? [];

    expect(definitions.map(describeDefinition)).toEqual(example.definitions);
    expect(references.map(describeReference).toSorted()).toEqual(example.references);
  });

  it("reads only the languages it was loaded for", async () => {
    const extract = await loadSymbolExtractor(["a.py"]);

    expect(extract("a.go", "package a")).toBeUndefined();
    expect(extract("README.md", "# a")).toBeUndefined();
  });

  it("treats TypeScript and JavaScript as one language and keeps the others apart", () => {
    expect(shareLanguage("a.ts", "b.jsx")).toBe(true);
    expect(shareLanguage("a.py", "b.py")).toBe(true);
    expect(shareLanguage("a.py", "b.go")).toBe(false);
    expect(shareLanguage("a.md", "b.md")).toBe(false);
  });
});
