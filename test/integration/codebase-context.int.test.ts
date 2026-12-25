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

async function commitAll(message: string): Promise<void> {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
  await execa("git", ["add", "--all"], { cwd: repoDir });
  await execa("git", [...identity, "commit", "--quiet", "--message", message], { cwd: repoDir });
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

    expect(outcome.snippets).toEqual([
      {
        path: "src/jobs.ts",
        startLine: 1,
        content: JOBS_SOURCE,
        reason: "Calls scheduleRetry, which this PR changes in src/retry.ts.",
      },
    ]);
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

    expect(outcome.snippets).toEqual([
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
    ]);
  });

  it("follows imports to tell same-named functions apart", async () => {
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/mail/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/mail/send.ts", JOBS_SOURCE);
    const renamedCall = 'import { scheduleRetry as retry } from "./retry.js";\nretry(5000);';
    await writeRepoFile("src/jobs.ts", renamedCall);

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF] });

    expect(outcome.snippets).toEqual([
      {
        path: "src/jobs.ts",
        startLine: 1,
        content: renamedCall,
        reason: "Calls scheduleRetry (imported as retry), which this PR changes in src/retry.ts.",
      },
    ]);
  });

  it("returns the test case that covers a changed function", async () => {
    const testCase = ['it("converts seconds", () => {', "  expect(scheduleRetry(2)).toBe(2000);", "});"].join("\n");
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/retry.test.ts", `import { scheduleRetry } from "./retry.js";\n\n${testCase}\n`);

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF] });

    expect(outcome.snippets).toEqual([
      {
        path: "src/retry.test.ts",
        startLine: 3,
        content: testCase,
        reason: "Tests scheduleRetry, which this PR changes in src/retry.ts.",
      },
    ]);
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

    expect(outcome.snippets).toEqual([]);
  });

  it("never shows a secret file that the PR renames to a source file", async () => {
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/jobs.ts", JOBS_SOURCE);
    const renamed: DiffFile = { path: "src/jobs.ts", previousPath: "prod.env", status: "renamed", hunks: [] };

    const context = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF, renamed] });

    expect(context.snippets).toEqual([]);
  });

  it("never shows a file that holds a private key", async () => {
    const header = ["-----BEGIN", "PGP PRIVATE KEY", "BLOCK-----"].join(" ");
    await writeRepoFile("src/retry.ts", RETRY_SOURCE);
    await writeRepoFile("src/jobs.ts", `${JOBS_SOURCE}\nconst key = \`${header}\`;`);

    const context = await collectCodebaseContext({ cwd: repoDir, files: [RETRY_DIFF] });

    expect(context.snippets).toEqual([]);
  });

  it("returns no snippets when the diff touches no supported source file", async () => {
    const markdownDiff: DiffFile = { ...RETRY_DIFF, path: "README.md" };

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [markdownDiff] });

    expect(outcome.snippets).toEqual([]);
  });

  it("returns a note instead of throwing when the directory is not a git repository", async () => {
    await writeFile(path.join(outsideDir, "retry.ts"), RETRY_SOURCE);
    const diff: DiffFile = { ...RETRY_DIFF, path: "retry.ts" };

    const outcome = await collectCodebaseContext({ cwd: outsideDir, files: [diff] });

    expect(outcome.snippets).toEqual([]);
    expect(outcome.notes).toEqual([expect.stringMatching(/^git ls-files failed: .*not a git repository/i)]);
  });

  it("shows the file that usually changes with a changed file, using the lines they last shared", async () => {
    for (const status of ["pending", "paid", "refunded"]) {
      await writeRepoFile("src/status.ts", `export const LAST = "${status}";\n`);
      await writeRepoFile("config/labels.json", `{\n  "${status}": "Label"\n}\n`);
      await commitAll(`Add ${status}`);
    }

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [{ ...RETRY_DIFF, path: "src/status.ts" }] });

    expect(outcome).toEqual({
      snippets: [
        {
          path: "config/labels.json",
          startLine: 1,
          content: '{\n  "refunded": "Label"\n}',
          reason:
            "Usually changes together with src/status.ts (3 of its last 3 commits), but this PR does not change it.",
        },
      ],
      notes: [],
    });
  });

  it("shows recently merged code from the same folder", async () => {
    const handler = ["export function listOrders(user: User) {", "  requireAdmin(user);", "  return orders;", "}"];
    await writeRepoFile("src/api/orders.ts", handler.join("\n"));
    await writeRepoFile("src/api/orders.test.ts", handler.join("\n"));
    await commitAll("Add orders");
    await writeRepoFile("src/api/users.ts", "export const users = [];\n");

    const outcome = await collectCodebaseContext({
      cwd: repoDir,
      files: [{ ...RETRY_DIFF, path: "src/api/users.ts", status: "added" }],
    });

    expect(outcome.snippets).toEqual([
      {
        path: "src/api/orders.ts",
        startLine: 1,
        content: handler.join("\n"),
        reason: "Recently merged code next to src/api/users.ts, as an example of how this repository does things.",
      },
    ]);
  });

  it("takes merged samples from the base commit, never from the PR's version of a file", async () => {
    const merged = ["export function listOrders(user: User) {", "  requireAdmin(user);", "  return orders;", "}"];
    await writeRepoFile("src/api/orders.ts", merged.join("\n"));
    await commitAll("Add orders");
    await writeRepoFile("src/api/orders.ts", merged.join("\n").replace("  requireAdmin(user);", "  skipAllChecks();"));
    await writeRepoFile("src/api/users.ts", "export const users = [];\n");

    const outcome = await collectCodebaseContext({
      cwd: repoDir,
      files: [{ ...RETRY_DIFF, path: "src/api/users.ts", status: "added" }],
    });

    expect(outcome.snippets.map((snippet) => snippet.content)).toEqual([merged.join("\n")]);
  });

  it("reads history only up to the base commit, so commits in the PR cannot steer it", async () => {
    await writeRepoFile("src/status.ts", "export const LAST = 0;\n");
    await commitAll("Base");
    const { stdout: baseRef } = await execa("git", ["rev-parse", "HEAD"], { cwd: repoDir });
    for (const count of [1, 2, 3]) {
      await writeRepoFile("src/status.ts", `export const LAST = ${String(count)};\n`);
      await writeRepoFile("src/planted.ts", `export const PLANTED = ${String(count)};\n`);
      await commitAll("In the PR");
    }

    const files = [{ ...RETRY_DIFF, path: "src/status.ts" }];

    expect((await collectCodebaseContext({ cwd: repoDir, files, baseRef })).snippets).toEqual([]);
    expect((await collectCodebaseContext({ cwd: repoDir, files })).snippets).toHaveLength(1);
  });

  it("finds Python callers and tests of a changed function", async () => {
    await writeRepoFile("app/retry.py", "def schedule_retry(seconds):\n    return seconds * 1000\n");
    await writeRepoFile("app/jobs.py", "from app.retry import schedule_retry\n\nschedule_retry(5000)\n");
    await writeRepoFile("tests/test_retry.py", "def test_seconds():\n    assert schedule_retry(2) == 2000\n");

    const outcome = await collectCodebaseContext({ cwd: repoDir, files: [{ ...RETRY_DIFF, path: "app/retry.py" }] });

    expect(outcome.snippets.map(({ path: file, reason }) => [file, reason])).toEqual([
      ["app/jobs.py", "Calls schedule_retry, which this PR changes in app/retry.py."],
      ["tests/test_retry.py", "Tests schedule_retry, which this PR changes in app/retry.py."],
    ]);
  });
});
