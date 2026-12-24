import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DiffFile } from "../../src/core/types.js";
import { collectCodebaseContext } from "../../src/review/context/collect.js";

const RETRY_SOURCE = ["export function scheduleRetry(seconds: number): number {", "  return seconds * 1000;", "}"].join(
  "\n",
);

const JOBS_SOURCE = [
  'import { scheduleRetry } from "./retry";',
  "",
  "export function enqueue(): number {",
  "  return scheduleRetry(5000);",
  "}",
].join("\n");

const RETRY_DIFF: DiffFile = {
  path: "src/retry.ts",
  previousPath: null,
  status: "modified",
  hunks: [
    {
      oldStart: 1,
      oldLines: 3,
      newStart: 1,
      newLines: 3,
      lines: [
        {
          type: "context",
          content: "export function scheduleRetry(seconds: number): number {",
          oldLine: 1,
          newLine: 1,
        },
        { type: "del", content: "  return seconds;", oldLine: 2, newLine: null },
        { type: "add", content: "  return seconds * 1000;", oldLine: null, newLine: 2 },
        { type: "context", content: "}", oldLine: 3, newLine: 3 },
      ],
    },
  ],
};

let repoDir: string;
let outsideDir: string;

async function writeRepoFile(relativePath: string, content: string): Promise<void> {
  const target = path.join(repoDir, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

beforeEach(async () => {
  repoDir = await mkdtemp(path.join(tmpdir(), "sonde-context-"));
  outsideDir = await mkdtemp(path.join(tmpdir(), "sonde-outside-"));
  await execa("git", ["init", "--quiet"], { cwd: repoDir });
});

afterEach(async () => {
  await rm(repoDir, { recursive: true, force: true });
  await rm(outsideDir, { recursive: true, force: true });
});

describe("collectCodebaseContext", () => {
  it("returns call sites of changed functions from other repository files", async () => {
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/jobs.ts", JOBS_SOURCE);

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF] });

    expect(outcome).toEqual({
      snippets: [
        {
          path: "src/jobs.ts",
          startLine: 1,
          content: JOBS_SOURCE,
          reason: "Calls scheduleRetry, which this PR changes in src/retry.ts.",
        },
      ],
    });
  });

  it("returns definitions of functions that added lines call", async () => {
    await writeRepoFile(
      "src/payments.ts",
      [
        "export function chargeCard(customerId: string, amountCents: number): string {",
        "  return customerId + amountCents;",
        "}",
      ].join("\n"),
    );
    await writeRepoFile("src/checkout.ts", "export const pay = (id: string) => chargeCard(id, 12.5);");
    const checkoutDiff: DiffFile = {
      path: "src/checkout.ts",
      previousPath: null,
      status: "added",
      hunks: [
        {
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 1,
          lines: [
            {
              type: "add",
              content: "export const pay = (id: string) => chargeCard(id, 12.5);",
              oldLine: null,
              newLine: 1,
            },
          ],
        },
      ],
    };

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [checkoutDiff] });

    expect(outcome).toEqual({
      snippets: [
        {
          path: "src/payments.ts",
          startLine: 1,
          content: [
            "export function chargeCard(customerId: string, amountCents: number): string {",
            "  return customerId + amountCents;",
            "}",
          ].join("\n"),
          reason: "Defines chargeCard, which changed code in src/checkout.ts calls.",
        },
      ],
    });
  });

  it("follows imports to tell same-named functions apart", async () => {
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/mail/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/mail/send.ts", JOBS_SOURCE);
    const renamedCall = 'import { scheduleRetry as retry } from "./retry.js";\nretry(5000);';
    await writeRepoFile("src/jobs.ts", renamedCall);

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF] });

    expect(outcome).toEqual({
      snippets: [
        {
          path: "src/jobs.ts",
          startLine: 1,
          content: renamedCall,
          reason: "Calls scheduleRetry (imported as retry), which this PR changes in src/retry.ts.",
        },
      ],
    });
  });

  it("returns the test case that covers a changed function", async () => {
    const testCase = ['it("converts seconds", () => {', "  expect(scheduleRetry(2)).toBe(2000);", "});"].join("\n");
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/retry.test.ts", `import { scheduleRetry } from "./retry.js";\n\n${testCase}\n`);

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF] });

    expect(outcome).toEqual({
      snippets: [
        {
          path: "src/retry.test.ts",
          startLine: 3,
          content: testCase,
          reason: "Tests scheduleRetry, which this PR changes in src/retry.ts.",
        },
      ],
    });
  });

  it("never reads git-ignored files, secret files, or symlinks", async () => {
    const outsideFile = path.join(outsideDir, "stolen.ts");
    await writeFile(outsideFile, "scheduleRetry(1); // outside the repository");
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile(".gitignore", "build/\n");
    await writeRepoFile("build/out.js", "scheduleRetry(2);");
    await writeRepoFile("keys/.env.js", "scheduleRetry(3);");
    await symlink(outsideFile, path.join(repoDir, "src/linked.ts"));

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF] });

    expect(outcome).toEqual({ snippets: [] });
  });

  it("returns no snippets when the diff touches no supported source file", async () => {
    const markdownDiff: DiffFile = { ...RETRY_DIFF, path: "README.md" };

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [markdownDiff] });

    expect(outcome).toEqual({ snippets: [] });
  });

  it("returns a note instead of throwing when the directory is not a git repository", async () => {
    await writeFile(path.join(outsideDir, "retry.ts"), RETRY_SOURCE);
    const diff: DiffFile = { ...RETRY_DIFF, path: "retry.ts" };

    const outcome = await collectCodebaseContext({ cwd: outsideDir, files: [diff] });

    expect(outcome.snippets).toEqual([]);
    expect(outcome.note).toMatch(/^git ls-files failed: .*not a git repository/i);
  });
});
