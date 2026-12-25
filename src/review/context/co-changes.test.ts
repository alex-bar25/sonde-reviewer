import { describe, expect, it } from "vitest";
import { findCoChangedFiles, selectCoChangeSnippets, type CoChangedFile } from "./co-changes.js";
import type { Commit } from "./history.js";

const REPO_PATHS = new Set(["src/status.ts", "src/labels.json", "src/other.ts", "README.md"]);

function commits(...pathLists: readonly (readonly string[])[]): Commit[] {
  return pathLists.map((paths, index) => ({ sha: `c${String(index)}`, paths }));
}

function find(history: readonly Commit[]): string[] {
  const search = { commits: history, changedPaths: new Set(["src/status.ts"]), repoPaths: REPO_PATHS };
  return findCoChangedFiles(search).map((file) => file.path);
}

const PAIR = ["src/status.ts", "src/labels.json"];

describe("findCoChangedFiles", () => {
  it("finds a file that changed with a changed file in at least three commits", () => {
    const search = {
      commits: commits(PAIR, PAIR, PAIR),
      changedPaths: new Set(["src/status.ts"]),
      repoPaths: REPO_PATHS,
    };

    expect(findCoChangedFiles(search)).toEqual([
      {
        path: "src/labels.json",
        changedPath: "src/status.ts",
        sharedCommits: ["c0", "c1", "c2"],
        changedPathCommits: 3,
      },
    ]);
    expect(find(commits(PAIR, PAIR))).toEqual([]);
  });

  it("needs the pair to change together in at least half of the changed file's commits", () => {
    const alone = ["src/status.ts"];

    expect(find(commits(PAIR, PAIR, PAIR, alone, alone, alone))).toEqual(["src/labels.json"]);
    expect(find(commits(PAIR, PAIR, PAIR, alone, alone, alone, alone))).toEqual([]);
  });

  it("ignores files that change with almost everything", () => {
    const unrelated = Array.from({ length: 8 }, () => ["src/labels.json"]);

    expect(find(commits(PAIR, PAIR, PAIR, ...unrelated))).toEqual([]);
  });

  it("ignores very large commits, docs, deleted files, and files the PR already changes", () => {
    const large = [...PAIR, ...Array.from({ length: 30 }, (_, index) => `gen/${String(index)}.ts`)];

    expect(find(commits(large, large, large))).toEqual([]);
    const noisy = ["src/status.ts", "README.md", "src/gone.ts"];
    expect(find(commits(noisy, noisy, noisy))).toEqual([]);
  });
});

describe("selectCoChangeSnippets", () => {
  const file: CoChangedFile = {
    path: "src/labels.json",
    changedPath: "src/status.ts",
    sharedCommits: ["new", "old"],
    changedPathCommits: 4,
  };

  it("shows the lines the most recent shared commit left behind", () => {
    const lines = Array.from({ length: 20 }, (_, index) => ({
      sha: index === 9 ? "old" : "other",
      text: `line ${String(index + 1)}`,
    }));

    expect(selectCoChangeSnippets([{ file, lines }], [])).toEqual([
      {
        path: "src/labels.json",
        startLine: 7,
        content: "line 7\nline 8\nline 9\nline 10\nline 11\nline 12\nline 13",
        reason:
          "Usually changes together with src/status.ts (2 of its last 4 commits), but this PR does not change it.",
      },
    ]);
  });

  it("caps long ranges and skips files with no surviving shared lines", () => {
    const long = Array.from({ length: 90 }, () => ({ sha: "new", text: "x" }));

    expect(selectCoChangeSnippets([{ file, lines: long }], [])[0]?.content.split("\n")).toHaveLength(30);
    expect(selectCoChangeSnippets([{ file, lines: [{ sha: "other", text: "x" }] }], [])).toEqual([]);
  });

  it("skips lines that another snippet already shows", () => {
    const lines = Array.from({ length: 20 }, (_, index) => ({ sha: index === 9 ? "new" : "other", text: "x" }));
    const shownAt = (startLine: number) => ({ path: file.path, startLine, content: "x\nx", reason: "Calls x." });

    expect(selectCoChangeSnippets([{ file, lines }], [shownAt(6)])).toEqual([]);
    expect(selectCoChangeSnippets([{ file, lines }], [shownAt(5), shownAt(14)])).toHaveLength(1);
  });
});
