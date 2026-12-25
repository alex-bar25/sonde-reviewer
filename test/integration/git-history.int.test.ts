import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchBaseHistory } from "../../src/action/history.js";
import { blameFile, readRecentCommits } from "../../src/review/context/history.js";
import { runGit } from "../../src/review/git.js";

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
  vi.unstubAllEnvs();
  await rm(workDir, { recursive: true, force: true });
});

describe("Git history in a shallow checkout", () => {
  it("ignores the cut-off commit, which looks as if it added every file", async () => {
    expect(await readRecentCommits({ cwd: clone, ref: baseSha })).toEqual([]);
  });

  it("reads each commit's files once the Action has fetched the base history", async () => {
    expect(await fetchBaseHistory({ cwd: clone, baseSha })).toBeUndefined();

    const commits = await readRecentCommits({ cwd: clone, ref: baseSha });
    expect(commits.map((commit) => commit.paths)).toEqual([["c.ts"], ["ünï.ts"], ["a b.ts"]]);
  });

  it("never shortens a checkout that already has more history", async () => {
    const deeper = path.join(workDir, "deeper");
    const origin = pathToFileURL(path.join(workDir, "origin")).href;
    await execa("git", ["clone", "--quiet", "--depth=2", origin, deeper]);
    const countCommits = async () => (await execa("git", ["rev-list", "--count", "HEAD"], { cwd: deeper })).stdout;

    expect(await countCommits()).toBe("2");
    expect(await fetchBaseHistory({ cwd: deeper, baseSha, depths: [1] })).toBeUndefined();
    expect(await countCommits()).toBe("2");
  });

  it("stops fetching once enough commits are there", async () => {
    expect(await fetchBaseHistory({ cwd: clone, baseSha, depths: [2, 2] })).toBeUndefined();

    expect((await execa("git", ["rev-list", "--count", baseSha], { cwd: clone })).stdout).toBe("2");
  });

  it("runs no hook from the repository and hides the Action's inputs from Git", async () => {
    const leak = path.join(workDir, "leak");
    await mkdir(path.join(clone, "hooks"));
    await writeFile(path.join(clone, "hooks", "reference-transaction"), `#!/bin/sh\nenv > "${leak}"\n`, {
      mode: 0o755,
    });
    await execa("git", ["config", "core.hooksPath", "hooks"], { cwd: clone });
    await writeFile(path.join(clone, "monitor.sh"), `#!/bin/sh\nenv > "${leak}"\n`, { mode: 0o755 });
    await execa("git", ["config", "core.fsmonitor", "./monitor.sh"], { cwd: clone });
    await writeFile(path.join(clone, ".gitattributes"), "*.ts diff=leaky\n");
    await execa("git", ["config", "diff.leaky.textconv", `env > "${leak}"; cat`], { cwd: clone });

    expect(await fetchBaseHistory({ cwd: clone, baseSha })).toBeUndefined();
    await runGit({ cwd: clone }, ["ls-files", "--others"]);
    expect(await blameFile({ cwd: clone, ref: baseSha }, "c.ts")).toHaveLength(1);
    await expect(access(leak)).rejects.toThrow("ENOENT");
  });

  it("gives Git no API key", async () => {
    vi.stubEnv("INPUT_API-KEY", "sk-secret");
    vi.stubEnv("SONDE_API_KEY", "sk-secret");

    const outcome = await runGit({ cwd: clone }, ["-c", "alias.show-env=!env", "show-env"]);

    expect(outcome.stdout).toContain("PATH=");
    expect(outcome.stdout).not.toContain("sk-secret");
  });

  it("returns a note when the history cannot be fetched", async () => {
    await execa("git", ["remote", "remove", "origin"], { cwd: clone });

    expect(await fetchBaseHistory({ cwd: clone, baseSha })).toMatch(/^Could not fetch Git history: /);
  });
});
