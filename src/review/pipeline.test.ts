import { describe, expect, it } from "vitest";
import { FakeLlmProvider } from "../../test/helpers/fake-llm-provider.js";
import type { ReviewInput } from "../core/types.js";
import type { AgentPrompts } from "./agents/router.js";
import { reviewPullRequest } from "./pipeline.js";

const AGENT_PROMPTS: AgentPrompts = {
  frontend: "Frontend prompt",
  backend: "Backend prompt",
  security: "Security prompt",
};

const SAMPLE_REVIEW: ReviewInput = {
  title: "Update query and logging",
  description: "Adds lookup and debug log",
  files: [
    {
      path: "src/users.ts",
      previousPath: null,
      status: "modified",
      hunks: [
        {
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 3,
          lines: [
            { type: "context", content: "export function find(id: string) {", oldLine: 1, newLine: 1 },
            {
              type: "add",
              content: "  return db.query(`SELECT * FROM users WHERE id = ${id}`);",
              oldLine: null,
              newLine: 2,
            },
            { type: "add", content: "  console.log('lookup');", oldLine: null, newLine: 3 },
          ],
        },
      ],
    },
  ],
};

describe("reviewPullRequest", () => {
  it("runs routed agents, boosts agreeing findings in the judge pass, filters below threshold, and sums token usage", async () => {
    const reviewerProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/users.ts",
              line: 2,
              severity: "high",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Unsanitized SQL query",
              body: "Use parameterized queries.",
            },
            {
              file: "src/users.ts",
              line: 3,
              severity: "low",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Console log",
              body: "Consider removing console.log.",
            },
          ],
        },
        inputTokens: 200,
        outputTokens: 60,
      },
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/users.ts",
              line: 2,
              severity: "critical",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "SQL injection",
              body: "Interpolated id allows SQL injection.",
            },
          ],
        },
        inputTokens: 190,
        outputTokens: 45,
      },
    ]);

    const judgeProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            { index: 0, score: 85, reason: "Confirmed SQL injection.", suggestionIsCorrect: false, duplicateOf: null },
            { index: 1, score: 35, reason: "Low-signal style nit.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
        inputTokens: 180,
        outputTokens: 40,
      },
    ]);

    const result = await reviewPullRequest({
      provider: reviewerProvider,
      judgeProvider,
      review: SAMPLE_REVIEW,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge system prompt",
      minConfidence: 70,
      maxComments: 5,
    });

    expect(result.agentFailures).toEqual([]);
    expect(result.scoredFindings).toHaveLength(2);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.title).toBe("SQL injection");
    expect(result.findings[0]?.confidence).toBe(93);
    expect(result.usage).toEqual({ inputTokens: 570, outputTokens: 145 });
  });

  it("skips the judge pass when all routed agents return zero findings", async () => {
    const reviewerProvider = new FakeLlmProvider([
      { kind: "output", value: { findings: [] }, inputTokens: 100, outputTokens: 10 },
      { kind: "output", value: { findings: [] }, inputTokens: 90, outputTokens: 10 },
    ]);
    const judgeProvider = new FakeLlmProvider([]);

    const result = await reviewPullRequest({
      provider: reviewerProvider,
      judgeProvider,
      review: SAMPLE_REVIEW,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
    });

    expect(result).toEqual({
      findings: [],
      scoredFindings: [],
      usage: { inputTokens: 190, outputTokens: 20 },
      agentFailures: [],
      secretScanFailed: false,
      overLimit: [],
      repeatedCount: 0,
      staticToolReports: [],
    });
    expect(judgeProvider.calls).toHaveLength(0);
  });

  it("drops out-of-diff findings before judging so they never consume maxComments slots", async () => {
    const reviewerProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/hallucinated.ts",
              line: 99,
              severity: "critical",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Ghost file bug",
              body: "Does not exist in diff.",
            },
            {
              file: "src/users.ts",
              line: 2,
              severity: "high",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "SQL injection",
              body: "Use parameterized queries.",
            },
          ],
        },
        inputTokens: 120,
        outputTokens: 30,
      },
      {
        kind: "output",
        value: { findings: [] },
        inputTokens: 110,
        outputTokens: 10,
      },
    ]);

    const judgeProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            { index: 0, score: 85, reason: "Confirmed SQL injection.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
        inputTokens: 90,
        outputTokens: 20,
      },
    ]);

    const result = await reviewPullRequest({
      provider: reviewerProvider,
      judgeProvider,
      review: SAMPLE_REVIEW,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      minConfidence: 70,
      maxComments: 1,
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.title).toBe("SQL injection");
    expect(judgeProvider.calls[0]?.prompt).not.toContain("src/hallucinated.ts");
  });

  it("boosts Semgrep-corroborated findings, reports gitleaks secrets without sending .env to LLMs, and redacts leaked secrets", async () => {
    const secretValue = "fake-pipe-1";
    const reviewWithSecret: ReviewInput = {
      title: "Add query and env",
      description: "Adds database query",
      files: [
        ...SAMPLE_REVIEW.files,
        {
          path: ".env",
          previousPath: null,
          status: "added",
          hunks: [
            {
              oldStart: 0,
              oldLines: 0,
              newStart: 1,
              newLines: 1,
              lines: [{ type: "add", content: `API_KEY=${secretValue}`, oldLine: null, newLine: 1 }],
            },
          ],
        },
      ],
    };

    const reviewerProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/users.ts",
              line: 2,
              severity: "high",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: `SQL injection near ${secretValue}`,
              body: `Query uses raw id and exposes ${secretValue}.`,
            },
          ],
        },
        inputTokens: 100,
        outputTokens: 30,
      },
      { kind: "output", value: { findings: [] }, inputTokens: 90, outputTokens: 10 },
    ]);

    const judgeProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            {
              index: 0,
              score: 65,
              reason: "Moderate confidence before static corroboration.",
              suggestionIsCorrect: false,
              duplicateOf: null,
            },
          ],
        },
        inputTokens: 80,
        outputTokens: 20,
      },
    ]);

    const result = await reviewPullRequest({
      provider: reviewerProvider,
      judgeProvider,
      review: reviewWithSecret,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      minConfidence: 75,
      staticAnalysis: {
        cwd: "/repo",
        exec: (binary) => {
          if (binary === "semgrep") {
            return Promise.resolve({
              exitCode: 0,
              stdout: JSON.stringify({
                results: [
                  {
                    check_id: "sql-injection",
                    path: "src/users.ts",
                    start: { line: 2 },
                    extra: { message: "SQL injection.", severity: "ERROR" },
                  },
                ],
              }),
              stderr: "",
              timedOut: false,
              notFound: false,
            });
          }
          return Promise.resolve({
            exitCode: 2,
            stdout: JSON.stringify([
              {
                RuleID: "api-key",
                Description: "Hardcoded API key",
                File: ".env",
                StartLine: 1,
                Secret: secretValue,
              },
            ]),
            stderr: "",
            timedOut: false,
            notFound: false,
          });
        },
      },
    });

    expect(result.staticToolReports).toHaveLength(2);
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]?.file).toBe(".env");
    expect(result.findings[0]?.confidence).toBe(100);
    expect(result.findings[1]?.file).toBe("src/users.ts");
    expect(result.findings[1]?.confidence).toBe(80);
    expect(result.findings[1]?.title).not.toContain(secretValue);
    expect(result.findings[1]?.body).not.toContain(secretValue);
    expect(result.findings[1]?.body).toContain("[REDACTED]");

    for (const call of [...reviewerProvider.calls, ...judgeProvider.calls]) {
      expect(call.prompt).not.toContain(secretValue);
      expect(call.prompt).not.toContain("File: .env");
    }
  });

  it("redacts secrets quoted in Semgrep messages before the judge sees them", async () => {
    const secretValue = "fake-semgrep-3";
    const provider = new FakeLlmProvider([
      { kind: "output", value: { findings: [] } },
      { kind: "output", value: { findings: [] } },
      {
        kind: "output",
        value: {
          verdicts: [{ index: 0, score: 90, reason: "Confirmed.", suggestionIsCorrect: false, duplicateOf: null }],
        },
      },
    ]);

    const result = await reviewPullRequest({
      provider,
      review: SAMPLE_REVIEW,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      staticAnalysis: {
        cwd: "/repo",
        exec: (binary) =>
          Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify(
              binary === "semgrep"
                ? {
                    results: [
                      {
                        check_id: "hardcoded-credential",
                        path: "src/users.ts",
                        start: { line: 2 },
                        extra: { message: `Found credential ${secretValue}`, severity: "ERROR" },
                      },
                    ],
                  }
                : [
                    {
                      RuleID: "api-key",
                      Description: "Hardcoded API key",
                      File: "src/unchanged.ts",
                      StartLine: 1,
                      Secret: secretValue,
                    },
                  ],
            ),
            stderr: "",
            timedOut: false,
            notFound: false,
          }),
      },
    });

    expect(provider.calls[2]?.prompt).toContain("Found credential [REDACTED]");
    expect(provider.calls[2]?.prompt).not.toContain(secretValue);
    expect(result.findings.map((finding) => finding.body)).toEqual(["Found credential [REDACTED]"]);
  });

  it.each([
    { status: "is missing", notFound: true, timedOut: false },
    { status: "times out", notFound: false, timedOut: true },
  ])("sends nothing to the model when gitleaks $status", async ({ notFound, timedOut }) => {
    const provider = new FakeLlmProvider([]);

    const result = await reviewPullRequest({
      provider,
      review: SAMPLE_REVIEW,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      staticAnalysis: {
        cwd: "/repo",
        exec: (binary) =>
          Promise.resolve(
            binary === "semgrep"
              ? { exitCode: 0, stdout: '{"results":[]}', stderr: "", timedOut: false, notFound: false }
              : { exitCode: undefined, stdout: "", stderr: "", timedOut, notFound },
          ),
      },
    });

    expect(provider.calls).toEqual([]);
    expect(result.secretScanFailed).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it("sets aside findings that an earlier comment covers", async () => {
    const finding = {
      file: "src/users.ts",
      line: 2,
      endLine: null,
      severity: "critical",
      category: "security",
      title: "SQL injection",
      body: "Use parameters.",
      suggestion: "  return db.query(sql, [id]);",
    };
    const provider = new FakeLlmProvider([
      { kind: "output", value: { findings: [finding, { ...finding, line: 3, category: "logic", title: "Noise" }] } },
      { kind: "output", value: { findings: [] } },
      {
        kind: "output",
        value: {
          verdicts: [
            { index: 0, score: 95, reason: "Confirmed.", suggestionIsCorrect: true, duplicateOf: null },
            { index: 1, score: 90, reason: "Confirmed.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
      },
    ]);

    const result = await reviewPullRequest({
      provider,
      review: SAMPLE_REVIEW,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      previousFindings: [
        { path: "src/users.ts", startLine: 1, endLine: 1, category: "security", severity: "critical" },
      ],
    });

    expect(result.repeatedCount).toBe(1);
    expect(result.findings.map(({ title, fix }) => ({ title, fix }))).toEqual([{ title: "Noise", fix: null }]);
  });

  it("keeps codebase context when the gitleaks scan succeeds", async () => {
    const snippet = { path: "src/other.ts", startLine: 1, content: "outsideTheDiff();", reason: "Calls find." };
    const provider = new FakeLlmProvider([
      { kind: "output", value: { findings: [] } },
      { kind: "output", value: { findings: [] } },
    ]);
    const binaries: string[] = [];

    const result = await reviewPullRequest({
      provider,
      review: { ...SAMPLE_REVIEW, codebaseContext: [snippet] },
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      staticAnalysis: {
        cwd: "/repo",
        gitleaksBinary: "/tools/gitleaks",
        exec: (binary) => {
          binaries.push(binary);
          const stdout = binary === "semgrep" ? '{"results":[]}' : "[]";
          return Promise.resolve({ exitCode: 0, stdout, stderr: "", timedOut: false, notFound: false });
        },
      },
    });

    expect(binaries.toSorted()).toEqual(["/tools/gitleaks", "semgrep"]);
    expect(provider.calls.every((call) => call.prompt.includes("outsideTheDiff"))).toBe(true);
    expect(result.secretScanFailed).toBe(false);
  });

  it("leaves ignored files such as lockfiles out of the judge prompt", async () => {
    const [sourceFile] = SAMPLE_REVIEW.files;
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/users.ts",
              line: 2,
              severity: "high",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "SQL injection",
              body: "Use parameters.",
            },
          ],
        },
      },
      { kind: "output", value: { findings: [] } },
      {
        kind: "output",
        value: {
          verdicts: [{ index: 0, score: 90, reason: "Confirmed.", suggestionIsCorrect: false, duplicateOf: null }],
        },
      },
    ]);

    await reviewPullRequest({
      provider,
      review: {
        ...SAMPLE_REVIEW,
        files: [
          ...SAMPLE_REVIEW.files,
          { path: "pnpm-lock.yaml", previousPath: null, status: "modified", hunks: sourceFile?.hunks ?? [] },
          { path: "src/generated/api.ts", previousPath: null, status: "modified", hunks: sourceFile?.hunks ?? [] },
        ],
      },
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      routing: { ignore: ["**/generated/**"] },
    });

    const judgePrompt = provider.calls[2]?.prompt;
    expect(judgePrompt).toContain("File: src/users.ts");
    expect(judgePrompt).not.toContain("pnpm-lock.yaml");
    expect(judgePrompt).not.toContain("src/generated/api.ts");
  });

  it("judges Semgrep findings in ignored files with their diff, but drops agent findings there", async () => {
    const [sourceFile] = SAMPLE_REVIEW.files;
    const minifiedPath = "public/loader.min.js";
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: minifiedPath,
              line: 3,
              severity: "low",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Guess",
              body: "Never saw this file.",
            },
          ],
        },
      },
      { kind: "output", value: { findings: [] } },
      {
        kind: "output",
        value: {
          verdicts: [{ index: 0, score: 90, reason: "Confirmed.", suggestionIsCorrect: false, duplicateOf: null }],
        },
      },
    ]);

    const result = await reviewPullRequest({
      provider,
      review: {
        ...SAMPLE_REVIEW,
        files: [
          ...SAMPLE_REVIEW.files,
          { path: minifiedPath, previousPath: null, status: "modified", hunks: sourceFile?.hunks ?? [] },
        ],
      },
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      staticAnalysis: {
        cwd: "/repo",
        exec: (binary) =>
          Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify(
              binary === "semgrep"
                ? {
                    results: [
                      {
                        check_id: "eval-injection",
                        path: minifiedPath,
                        start: { line: 2 },
                        extra: { message: "Untrusted input reaches eval.", severity: "ERROR" },
                      },
                    ],
                  }
                : [],
            ),
            stderr: "",
            timedOut: false,
            notFound: false,
          }),
      },
    });

    expect(provider.calls[2]?.prompt).toContain(`File: ${minifiedPath}`);
    expect(result.scoredFindings.map((finding) => [finding.file, finding.line, finding.title])).toEqual([
      [minifiedPath, 2, "Semgrep: eval-injection"],
    ]);
  });

  it("suppresses duplicate LLM findings on a line already confirmed by gitleaks", async () => {
    const secretValue = "fake-dup-2";
    const review: ReviewInput = {
      title: "Add client config",
      description: "",
      files: [
        {
          path: "src/config.ts",
          previousPath: null,
          status: "added",
          hunks: [
            {
              oldStart: 0,
              oldLines: 0,
              newStart: 1,
              newLines: 1,
              lines: [{ type: "add", content: `export const token = "${secretValue}";`, oldLine: null, newLine: 1 }],
            },
          ],
        },
      ],
    };

    const reviewerProvider = new FakeLlmProvider([
      { kind: "output", value: { findings: [] } },
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/config.ts",
              line: 1,
              severity: "critical",
              category: "security",
              endLine: null,
              suggestion: null,
              title: "Hardcoded token",
              body: "Do not hardcode credentials.",
            },
          ],
        },
      },
    ]);
    const judgeProvider = new FakeLlmProvider([]);

    const result = await reviewPullRequest({
      provider: reviewerProvider,
      judgeProvider,
      review,
      agentPrompts: AGENT_PROMPTS,
      judgePrompt: "Judge",
      staticAnalysis: {
        cwd: "/repo",
        exec: (binary) => {
          if (binary === "semgrep") {
            return Promise.resolve({
              exitCode: 0,
              stdout: JSON.stringify({ results: [] }),
              stderr: "",
              timedOut: false,
              notFound: false,
            });
          }
          return Promise.resolve({
            exitCode: 2,
            stdout: JSON.stringify([
              {
                RuleID: "github-pat",
                Description: "GitHub Personal Access Token",
                File: "src/config.ts",
                StartLine: 1,
                Secret: secretValue,
              },
            ]),
            stderr: "",
            timedOut: false,
            notFound: false,
          });
        },
      },
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.title).toBe("Potential secret detected (github-pat)");
    expect(judgeProvider.calls).toHaveLength(0);
    expect(reviewerProvider.calls[0]?.prompt).not.toContain(secretValue);
  });
});
