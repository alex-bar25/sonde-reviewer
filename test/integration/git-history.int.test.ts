import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchBaseHistory } from "../../src/action/history.js";
import { readRecentCommits } from "../../src/review/context/history.js";

let workDir: string;
let clone: string;
let baseSha: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "sonde-history-"));
  const origin = path.join(workDir, "origin");
  clone = path.join(workDir, "clone");
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
  await execa("git", ["init", "--quiet", origin]);
  for (const name of ["a b.ts", "ünï.ts", "c.ts"]) {
    await writeFile(path.join(origin, name), name);
    await execa("git", ["add", "--all"], { cwd: origin });
    await execa("git", [...identity, "commit", "--quiet", "--message", name], { cwd: origin });
  }
  baseSha = (await execa("git", ["rev-parse", "HEAD"], { cwd: origin })).stdout;
  await execa("git", ["clone", "--quiet", "--depth=1", pathToFileURL(origin).href, clone]);
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("Git history in a shallow checkout", () => {
  it("ignores the cut-off commit, which looks as if it added every file", async () => {
    expect(await readRecentCommits({ cwd: clone, ref: baseSha })).toEqual([]);
  });

  it("reads each commit's files once the Action has fetched the base history", async () => {
    expect(await fetchBaseHistory(clone, baseSha)).toBeUndefined();

    const commits = await readRecentCommits({ cwd: clone, ref: baseSha });
    expect(commits.map((commit) => commit.paths)).toEqual([["c.ts"], ["ünï.ts"], ["a b.ts"]]);
  });

  it("returns a note when the history cannot be fetched", async () => {
    await execa("git", ["remote", "remove", "origin"], { cwd: clone });

    expect(await fetchBaseHistory(clone, baseSha)).toMatch(/^Could not fetch Git history: /);
  });
});
