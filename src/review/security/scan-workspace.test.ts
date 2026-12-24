import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DiffFile, DiffLine, ReviewInput } from "../../core/types.js";
import { createScanWorkspace, type GitleaksRules, type ScanWorkspace } from "./scan-workspace.js";

const workspaces: ScanWorkspace[] = [];

afterEach(async () => {
  await Promise.all(workspaces.splice(0).map(({ root }) => rm(root, { recursive: true, force: true })));
});

async function stage(review: Partial<ReviewInput>, rules: GitleaksRules = {}): Promise<ScanWorkspace> {
  const workspace = await createScanWorkspace({ title: "", description: "", files: [], ...review }, rules);
  workspaces.push(workspace);
  return workspace;
}

function diffFile(filePath: string, lines: readonly DiffLine[]): DiffFile {
  return {
    path: filePath,
    previousPath: null,
    status: "modified",
    hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }],
  };
}

function added(newLine: number, content: string): DiffLine {
  return { type: "add", content, oldLine: null, newLine };
}

async function readAll(directory: string): Promise<Map<string, string>> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  return new Map(
    await Promise.all(
      files.map(async (file): Promise<[string, string]> => [
        path.relative(directory, file),
        await readFile(file, "utf8"),
      ]),
    ),
  );
}

describe("createScanWorkspace", () => {
  it("writes changed files under their own path with their real line numbers", async () => {
    const { contentDir } = await stage({ files: [diffFile("src/a.ts", [added(3, "three"), added(5, "five")])] });

    expect((await readAll(contentDir)).get(path.join("src", "a.ts"))).toBe("\n\nthree\n\nfive");
  });

  it("includes every other text that reaches a prompt", async () => {
    const { contentDir } = await stage({
      title: "the title",
      description: "the description",
      files: [diffFile("src/a.ts", [{ type: "del", content: "removed line", oldLine: 1, newLine: null }])],
      conventions: [{ path: "AGENTS.md", content: "convention text" }],
      reviewExamples: [{ path: "b.ts", diffHunk: "example hunk", comment: "example comment" }],
      codebaseContext: [{ path: "c.ts", startLine: 9, content: "snippet text", reason: "Calls a." }],
    });

    const staged = [...(await readAll(contentDir)).values()].join("\n");
    for (const text of [
      "the title",
      "the description",
      "removed line",
      "convention text",
      "example hunk",
      "example comment",
      "snippet text",
    ]) {
      expect(staged).toContain(text);
    }
  });

  it("never writes outside the workspace or lets the PR supply an ignore file, but still scans both", async () => {
    const { root, contentDir } = await stage({
      files: [
        diffFile("../../escape.ts", [added(1, "escaping content")]),
        diffFile(".gitleaksignore", [added(1, "src/a.ts:github-pat:1")]),
      ],
    });

    const staged = await readAll(contentDir);
    expect([...staged.keys()]).not.toContain(".gitleaksignore");
    expect([...staged.values()].join("\n")).toContain("escaping content");
    expect([...staged.values()].join("\n")).toContain("src/a.ts:github-pat:1");
    expect([...(await readAll(root)).keys()].filter((file) => file.includes("escape"))).toEqual([]);
  });

  it("still scans a changed file whose path cannot be written", async () => {
    const unwritablePath = `src/${"a".repeat(300)}.ts`;
    const { contentDir } = await stage({
      files: [diffFile(unwritablePath, [added(1, "unwritable content")]), diffFile("src/b.ts", [added(1, "other")])],
    });

    const staged = await readAll(contentDir);
    expect([...staged.values()]).toContain("unwritable content");
    expect(staged.get(path.join("src", "b.ts"))).toBe("other");
  });

  it("never places a changed file where the trusted config would load it from", async () => {
    const { contentDir } = await stage(
      { files: [diffFile("config/shared.toml", [added(1, "[allowlist]")])] },
      { config: '[extend]\npath = "./config/shared.toml"\n' },
    );

    const staged = await readAll(contentDir);
    expect([...staged.keys()]).not.toContain(path.join("config", "shared.toml"));
    expect([...staged.values()]).toContain("[allowlist]");
  });

  it("uses the rules from the base branch, or the gitleaks defaults when there are none", async () => {
    const trusted = await stage({}, { config: "title = 'ours'", ignore: "docs/example.md:github-pat:3" });
    const defaults = await stage({});

    expect(await readFile(trusted.configPath, "utf8")).toBe("title = 'ours'");
    expect(await readFile(path.join(trusted.rulesDir, ".gitleaksignore"), "utf8")).toBe("docs/example.md:github-pat:3");
    expect(await readFile(defaults.configPath, "utf8")).toBe("[extend]\nuseDefault = true\n");
    expect(await readdir(defaults.rulesDir)).toEqual(["gitleaks.toml"]);
  });
});
