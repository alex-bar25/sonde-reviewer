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
              title: "Unsanitized SQL query",
              body: "Use parameterized queries.",
            },
            {
              file: "src/users.ts",
              line: 3,
              severity: "low",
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
            { index: 0, score: 85, reason: "Confirmed SQL injection." },
            { index: 1, score: 35, reason: "Low-signal style nit." },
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
              title: "Ghost file bug",
              body: "Does not exist in diff.",
            },
            {
              file: "src/users.ts",
              line: 2,
              severity: "high",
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
          verdicts: [{ index: 0, score: 85, reason: "Confirmed SQL injection." }],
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
});
