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

    expect((await readAll(contentDir)).get(path.join("src", "a.ts"))).toBe("\n\nthree\n\nfive\n");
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

  it("also stages every text under a neutral name and far from the start, so gitleaks cannot skip it", async () => {
    const { contentDir } = await stage({
      description: "BZh looks like a bzip2 archive",
      files: [diffFile("node_modules/x.ts", [added(1, "%PDF-1.7 looks like a PDF")])],
    });

    const neutral = [...(await readAll(contentDir))].filter(([file]) => /^sonde-[^/\\]+[/\\]text-\d+\.txt$/.test(file));
    expect(neutral.map(([, text]) => text.trim()).toSorted()).toEqual([
      "%PDF-1.7 looks like a PDF",
      "BZh looks like a bzip2 archive",
    ]);
    expect(neutral.every(([, text]) => text.startsWith("\n".repeat(8192)))).toBe(true);
  });

  it("never writes outside the workspace or lets the PR supply an ignore file, but still scans both", async () => {
    const { root, contentDir } = await stage({
      files: [
        diffFile("../../escape.ts", [added(1, "escaping content")]),
        diffFile(".gitleaksignore", [added(1, "src/a.ts:github-pat:1")]),
      ],
    });

    const staged = await readAll(contentDir);
    expect(staged.get(".gitleaksignore")).toBe("");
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
    expect([...staged.values()]).toContain("unwritable content\n");
    expect(staged.get(path.join("src", "b.ts"))).toBe("other\n");
  });

  it.each([
    '[extend]\npath = "shared.toml"\n',
    '[Extend]\nPath = "shared.toml"\n',
    'extend = { path = "shared.toml" }\n',
  ])("rejects a config that loads another file: %j", async (config) => {
    await expect(stage({}, { config })).rejects.toThrow("[extend] path is not supported");
  });

  it("keeps a changed file in place when the config only mentions its name", async () => {
    const { contentDir, originalPaths } = await stage(
      { files: [diffFile("src/a.ts", [added(1, "content")])] },
      { config: "[[allowlists]]\ndescription = 'not src/a.ts'\npaths = ['docs/']\n" },
    );

    expect((await readAll(contentDir)).get(path.join("src", "a.ts"))).toBe("content\n");
    expect(originalPaths.size).toBe(0);
  });

  it("uses the rules from the base branch, or the gitleaks defaults when there are none", async () => {
    const pullRequestIgnore = diffFile(".gitleaksignore", [added(1, "src/a.ts:github-pat:1")]);
    const trusted = await stage(
      { files: [pullRequestIgnore] },
      { config: "title = 'ours'", ignore: "docs/example.md:github-pat:3" },
    );
    const defaults = await stage({ files: [pullRequestIgnore] });

    expect(await readFile(trusted.configPath, "utf8")).toBe("title = 'ours'");
    expect(await readFile(path.join(trusted.contentDir, ".gitleaksignore"), "utf8")).toBe(
      "docs/example.md:github-pat:3",
    );
    expect(await readFile(defaults.configPath, "utf8")).toBe("[extend]\nuseDefault = true\n");
    expect(await readFile(path.join(defaults.contentDir, ".gitleaksignore"), "utf8")).toBe("");
  });
});
