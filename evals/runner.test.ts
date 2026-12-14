import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError } from "../src/core/errors.js";
import { anchorFindings } from "../src/github/anchor.js";
import { FakeLlmProvider } from "../test/helpers/fake-llm-provider.js";
import { loadEvalFixtures, runEvalSuite } from "./runner.js";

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
  it("runs all fixtures through the review agent, anchors findings, and aggregates metrics", async () => {
    const fixtures = await loadEvalFixtures();
    const firstBug = fixtures.find((fixture) => fixture.id === "01-sql-injection");
    const cleanCase = fixtures.find((fixture) => fixture.id === "05-clean-refactor");
    expect(firstBug).toBeDefined();
    expect(cleanCase).toBeDefined();

    if (firstBug === undefined || cleanCase === undefined) {
      return;
    }

    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/db/users.ts",
              line: 4,
              severity: "critical",
              title: "SQL injection via template string",
              body: "Use parameterized queries instead of interpolating email.",
            },
            {
              file: "src/db/users.ts",
              line: 999,
              severity: "low",
              title: "Hallucinated out-of-diff line",
              body: "Should be dropped by anchorFindings.",
            },
          ],
        },
        inputTokens: 200,
        outputTokens: 50,
      },
      {
        kind: "output",
        value: { findings: [] },
        inputTokens: 150,
        outputTokens: 10,
      },
    ]);

    const report = await runEvalSuite({
      provider,
      fixtures: [firstBug, cleanCase],
      systemPrompt: "Test prompt",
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
    expect(report.totalUsage).toEqual({ inputTokens: 350, outputTokens: 60 });
  });

  it("stops immediately when AbortSignal is already aborted", async () => {
    const fixtures = await loadEvalFixtures();
    const first = fixtures[0];
    expect(first).toBeDefined();
    if (first === undefined) {
      return;
    }

    const controller = new AbortController();
    controller.abort();
    const provider = new FakeLlmProvider([]);

    await expect(
      runEvalSuite({
        provider,
        fixtures: [first],
        systemPrompt: "Test prompt",
        signal: controller.signal,
      }),
    ).rejects.toThrow("Aborted");
    expect(provider.calls).toHaveLength(0);
  });
});
