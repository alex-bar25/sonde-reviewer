import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigError } from "../src/core/errors.js";
import { anchorFindings } from "../src/github/anchor.js";
import type { AgentPrompts } from "../src/review/agents/router.js";
import { FakeLlmProvider } from "../test/helpers/fake-llm-provider.js";
import { loadEvalFixtures, runEvalSuite } from "./runner.js";
import type { EvalFixture } from "./schema.js";

const TEST_AGENT_PROMPTS: AgentPrompts = {
  frontend: "Test frontend prompt",
  backend: "Test backend prompt",
  security: "Test security prompt",
};

function requireFixture(fixtures: readonly EvalFixture[], id: string): EvalFixture {
  const fixture = fixtures.find((entry) => entry.id === id);
  if (fixture === undefined) {
    throw new Error(`Missing eval fixture ${id}`);
  }
  return fixture;
}

async function writeTree(root: string, tree: Readonly<Record<string, string>>): Promise<void> {
  for (const [filePath, content] of Object.entries(tree)) {
    const target = path.join(root, filePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }
}

describe("loadEvalFixtures", () => {
  it("loads all committed fixtures and verifies every expected finding anchors in its diff", async () => {
    const fixtures = await loadEvalFixtures();

    expect(fixtures.length).toBeGreaterThanOrEqual(6);
    expect(fixtures.some((fixture) => fixture.expectedFindings.length > 0)).toBe(true);
    expect(fixtures.some((fixture) => fixture.expectedFindings.length === 0)).toBe(true);

    for (const fixture of fixtures) {
      expect(fixture.files.length).toBeGreaterThan(0);

      for (const expected of fixture.expectedFindings) {
        const anchored = anchorFindings(fixture.files, [
          {
            file: expected.file,
            line: expected.line,
            severity: "high",
            category: "logic",
            endLine: null,
            suggestion: null,
            title: "Fixture check",
            body: "Verifies expected line exists in diff.",
          },
        ]);
        expect(
          anchored,
          `Expected finding in ${fixture.id} must anchor on ${expected.file}:${String(expected.line)}`,
        ).toHaveLength(1);
      }
    }
  });

  it("commits only diffs whose new lines match the fixture's repo snapshot", async () => {
    const fixtures = await loadEvalFixtures();

    for (const { id, repoDir, files } of fixtures) {
      if (repoDir === undefined) {
        continue;
      }
      for (const file of files) {
        const repoLines = (await readFile(path.join(repoDir, file.path), "utf8")).split("\n");
        const shown = file.hunks.flatMap((hunk) => hunk.lines).filter((line) => line.newLine !== null);
        expect(
          shown.map((line) => line.content),
          `${id}: ${file.path}`,
        ).toEqual(shown.map((line) => repoLines[(line.newLine ?? 0) - 1]));
      }
    }
  });

  it("throws ConfigError when a fixture case.json fails schema validation", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "sonde-eval-"));
    try {
      const brokenDir = path.join(tempDir, "broken-case");
      await mkdir(brokenDir);
      await writeFile(path.join(brokenDir, "case.json"), JSON.stringify({ id: "" }), "utf8");
      await writeFile(path.join(brokenDir, "pr.diff"), "", "utf8");

      await expect(loadEvalFixtures(tempDir)).rejects.toBeInstanceOf(ConfigError);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("runEvalSuite", () => {
  it("runs fixtures through specialized agents, judge, thresholding, and anchoring and aggregates metrics", async () => {
    const fixtures = await loadEvalFixtures();
    const firstBug = requireFixture(fixtures, "01-sql-injection");
    const cleanCase = requireFixture(fixtures, "05-clean-refactor");

    const reviewerProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/db/users.ts",
              line: 4,
              severity: "critical",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "SQL injection via template string",
              body: "Use parameterized queries instead of interpolating email.",
            },
            {
              file: "src/db/users.ts",
              line: 5,
              severity: "low",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Weak nit",
              body: "Refuted by judge.",
            },
            {
              file: "src/db/users.ts",
              line: 999,
              severity: "low",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Hallucinated out-of-diff line",
              body: "Dropped before judging.",
            },
          ],
        },
        inputTokens: 200,
        outputTokens: 50,
      },
      {
        kind: "output",
        value: { findings: [] },
        inputTokens: 100,
        outputTokens: 15,
      },
      {
        kind: "output",
        value: { findings: [] },
        inputTokens: 150,
        outputTokens: 10,
      },
      {
        kind: "output",
        value: { findings: [] },
        inputTokens: 140,
        outputTokens: 10,
      },
    ]);

    const judgeProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            { index: 0, score: 95, reason: "Confirmed SQL injection.", suggestionIsCorrect: false, duplicateOf: null },
            { index: 1, score: 30, reason: "False positive nit.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
        inputTokens: 120,
        outputTokens: 30,
      },
    ]);

    const report = await runEvalSuite({
      provider: reviewerProvider,
      judgeProvider,
      fixtures: [firstBug, cleanCase],
      agentPrompts: TEST_AGENT_PROMPTS,
      judgePrompt: "Test judge prompt",
      minConfidence: 70,
    });

    expect(report.cases).toHaveLength(2);
    expect(report.cases[0]?.actualCount).toBe(1);
    expect(report.summary).toEqual({
      truePositives: 1,
      falsePositives: 0,
      falseNegatives: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    expect(report.totalUsage).toEqual({ inputTokens: 710, outputTokens: 115 });
  });

  it("gives reviewers and the judge the call sites from a fixture's repo snapshot", async () => {
    const fixtures = await loadEvalFixtures();
    const unitsChange = requireFixture(fixtures, "07-retry-delay-units");
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/retry.ts",
              line: 2,
              severity: "high",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Callers still pass milliseconds",
              body: "retrySync passes 30000, now read as seconds.",
            },
          ],
        },
      },
    ]);
    const judgeProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            { index: 0, score: 90, reason: "Caller confirms it.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
      },
    ]);

    await runEvalSuite({
      provider,
      judgeProvider,
      fixtures: [unitsChange],
      agentPrompts: TEST_AGENT_PROMPTS,
      judgePrompt: "Judge",
    });

    const prompt = provider.calls[0]?.prompt ?? "";
    expect(prompt).toContain(
      'File: src/jobs/email.ts (outside the diff, untrusted). Calls scheduleRetry, which this PR changes in src/retry.ts.\nL1 import { scheduleRetry } from "../retry";',
    );
    expect(prompt).toContain("L6   scheduleRetry(run, SYNC_RETRY_DELAY_MS);");
    expect(judgeProvider.calls).toHaveLength(1);
    expect(judgeProvider.calls[0]?.prompt).toContain("L6   scheduleRetry(run, SYNC_RETRY_DELAY_MS);");
  });

  it("gives reviewers the definition of a function that a fixture's new code calls", async () => {
    const fixtures = await loadEvalFixtures();
    const calleeCase = requireFixture(fixtures, "09-callee-unit-mismatch");
    const provider = new FakeLlmProvider([{ kind: "output", value: { findings: [] } }]);

    await runEvalSuite({ provider, fixtures: [calleeCase], agentPrompts: TEST_AGENT_PROMPTS, judgePrompt: "Judge" });

    expect(provider.calls[0]?.prompt).toContain(
      "File: src/payments.ts (outside the diff, untrusted). Defines chargeCard, which changed code in src/checkout.ts calls.\nL3 export async function chargeCard(customerId: string, amountCents: number): Promise<string> {",
    );
  });

  it("stops immediately when AbortSignal is already aborted", async () => {
    const fixtures = await loadEvalFixtures();
    const first = requireFixture(fixtures, "01-sql-injection");

    const controller = new AbortController();
    controller.abort();
    const provider = new FakeLlmProvider([]);

    await expect(
      runEvalSuite({
        provider,
        fixtures: [first],
        agentPrompts: TEST_AGENT_PROMPTS,
        judgePrompt: "Judge",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(provider.calls).toHaveLength(0);
  });
});

describe("runEvalSuite with a fixture repository", () => {
  const STATUS_DIFF = `diff --git a/src/status.ts b/src/status.ts
--- a/src/status.ts
+++ b/src/status.ts
@@ -1,1 +1,1 @@
-export const STATUSES = ["new", "paid", "sent"];
+export const STATUSES = ["new", "paid", "sent", "refunded"];
`;
  let workDir: string;
  let fixturesDir: string;
  let checkoutsDir: string;

  beforeEach(async () => {
    workDir = await mkdtemp(path.join(os.tmpdir(), "sonde-eval-"));
    fixturesDir = path.join(workDir, "fixtures");
    checkoutsDir = path.join(workDir, "checkouts");
    await mkdir(checkoutsDir);
    await writeTree(path.join(fixturesDir, "status"), {
      "case.json": JSON.stringify({ id: "status", title: "Add refunds", expectedFindings: [] }),
      "pr.diff": STATUS_DIFF,
      "repo/src/status.ts": 'export const STATUSES = ["new", "paid", "sent", "refunded"];\n',
    });
    vi.stubEnv("TMPDIR", checkoutsDir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(workDir, { recursive: true, force: true });
  });

  async function reviewPrompt(): Promise<string> {
    const provider = new FakeLlmProvider([{ kind: "output", value: { findings: [] } }]);
    await runEvalSuite({
      provider,
      fixtures: await loadEvalFixtures(fixturesDir),
      agentPrompts: TEST_AGENT_PROMPTS,
      judgePrompt: "Judge",
    });
    return provider.calls[0]?.prompt ?? "";
  }

  it("commits the history folders in name order before the PR state", async () => {
    await writeTree(path.join(fixturesDir, "status", "history"), {
      "03-sent/src/status.ts": 'export const STATUSES = ["new", "paid", "sent"];\n',
      "03-sent/config/emails.json": '{\n  "new": "welcome",\n  "paid": "receipt",\n  "sent": "tracking"\n}\n',
      "01-new/src/status.ts": 'export const STATUSES = ["new"];\n',
      "01-new/config/emails.json": '{\n  "new": "welcome"\n}\n',
      "02-paid/src/status.ts": 'export const STATUSES = ["new", "paid"];\n',
      "02-paid/config/emails.json": '{\n  "new": "welcome",\n  "paid": "receipt"\n}\n',
    });

    expect(await reviewPrompt()).toContain(
      [
        "File: config/emails.json (outside the diff, untrusted). Usually changes together with src/status.ts (3 of its last 3 commits), but this PR does not change it.",
        "L1 {",
        'L2   "new": "welcome",',
        'L3   "paid": "receipt",',
        'L4   "sent": "tracking"',
        "L5 }",
      ].join("\n"),
    );
  });

  it("commits a fixture without history folders once", async () => {
    await writeTree(path.join(fixturesDir, "status", "repo"), {
      "src/label.ts":
        "export function labelOf(status: string): string {\n  const text = status.trim();\n  return text;\n}\n",
    });

    expect(await reviewPrompt()).toContain(
      "File: src/label.ts (outside the diff, untrusted). Recently merged code next to src/status.ts, as an example of how this repository does things.",
    );
  });

  it("removes the temporary repository after the review and after a failure", async () => {
    await reviewPrompt();
    expect(await readdir(checkoutsDir)).toEqual([]);

    await writeTree(path.join(fixturesDir, "status", "history"), {
      "01-same-as-pr/src/status.ts": 'export const STATUSES = ["new", "paid", "sent", "refunded"];\n',
    });
    await expect(reviewPrompt()).rejects.toBeInstanceOf(ConfigError);
    expect(await readdir(checkoutsDir)).toEqual([]);
  });
});
