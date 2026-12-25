import { describe, expect, it } from "vitest";
import { FakeLlmProvider } from "../../../test/helpers/fake-llm-provider.js";
import { ProviderError } from "../../core/errors.js";
import type { ReviewInput } from "../../core/types.js";
import type { LlmProvider } from "../../llm/provider.js";
import { runCoordinator } from "./coordinator.js";
import type { AgentPrompts } from "./router.js";

const AGENT_PROMPTS: AgentPrompts = {
  frontend: "Frontend prompt",
  backend: "Backend prompt",
  security: "Security prompt",
};

const MIXED_REVIEW: ReviewInput = {
  title: "Add user query and button",
  description: "Touches backend and frontend",
  files: [
    {
      path: "src/api/users.ts",
      previousPath: null,
      status: "modified",
      hunks: [
        {
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 2,
          lines: [
            { type: "context", content: "export function find(id: string) {", oldLine: 1, newLine: 1 },
            {
              type: "add",
              content: "  return db.query(`SELECT * FROM users WHERE id = ${id}`);",
              oldLine: null,
              newLine: 2,
            },
          ],
        },
      ],
    },
    {
      path: "src/components/Card.tsx",
      previousPath: null,
      status: "added",
      hunks: [
        {
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 1,
          lines: [{ type: "add", content: "export const Card = () => <div />;", oldLine: null, newLine: 1 }],
        },
      ],
    },
  ],
};

describe("runCoordinator", () => {
  it("passes repo conventions to every routed agent", async () => {
    const provider = new FakeLlmProvider([
      { kind: "output", value: { findings: [] } },
      { kind: "output", value: { findings: [] } },
      { kind: "output", value: { findings: [] } },
    ]);

    await runCoordinator({
      provider,
      review: { ...MIXED_REVIEW, conventions: [{ path: "AGENTS.md", content: "Always use db.sql tagged templates." }] },
      agentPrompts: AGENT_PROMPTS,
    });

    expect(provider.calls).toHaveLength(3);
    expect(provider.calls.every((call) => call.prompt.includes("Always use db.sql tagged templates."))).toBe(true);
  });

  it("runs routed agents in parallel, merges agreeing findings with agentAgreementCount, and sums usage", async () => {
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: { findings: [] },
        inputTokens: 80,
        outputTokens: 10,
      },
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/api/users.ts",
              line: 2,
              severity: "high",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Unsanitized SQL query",
              body: "Use parameterized query.",
            },
          ],
        },
        inputTokens: 100,
        outputTokens: 25,
      },
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/api/users.ts",
              line: 2,
              severity: "critical",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "SQL injection",
              body: "Interpolated id enables SQL injection; pass id as a query parameter.",
            },
          ],
        },
        inputTokens: 120,
        outputTokens: 35,
      },
    ]);

    const result = await runCoordinator({
      provider,
      review: MIXED_REVIEW,
      agentPrompts: AGENT_PROMPTS,
    });

    expect(result.failures).toEqual([]);
    expect(result.candidates).toEqual([
      {
        finding: {
          file: "src/api/users.ts",
          line: 2,
          severity: "critical",
          category: "logic",
          endLine: null,
          suggestion: null,
          title: "SQL injection",
          body: "Interpolated id enables SQL injection; pass id as a query parameter.",
        },
        signals: { agentAgreementCount: 2 },
      },
    ]);
    expect(result.usage).toEqual({ inputTokens: 300, outputTokens: 70 });
    expect(provider.calls.map((call) => call.system)).toEqual(["Frontend prompt", "Backend prompt", "Security prompt"]);
  });

  it("keeps successful agent findings when one specialized agent fails", async () => {
    const provider: LlmProvider = {
      name: "partial-fail",
      capabilities: () => ({ structuredOutput: true, promptCaching: false }),
      async generateObject(request) {
        if (request.system === "Backend prompt") {
          throw new ProviderError("Backend agent timeout");
        }
        if (request.system === "Security prompt") {
          const parsed = await request.schema.parseAsync({
            findings: [
              {
                file: "src/api/users.ts",
                line: 2,
                severity: "critical",
                category: "logic",
                endLine: null,
                suggestion: null,
                title: "SQL injection",
                body: "Use parameterized query.",
              },
            ],
          });
          return { value: parsed, usage: { inputTokens: 110, outputTokens: 30 } };
        }
        const parsed = await request.schema.parseAsync({ findings: [] });
        return { value: parsed, usage: { inputTokens: 50, outputTokens: 10 } };
      },
    };

    const result = await runCoordinator({
      provider,
      review: MIXED_REVIEW,
      agentPrompts: AGENT_PROMPTS,
    });

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.finding.title).toBe("SQL injection");
    expect(result.candidates[0]?.signals).toEqual({ agentAgreementCount: 1 });
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.role).toBe("backend");
    expect(result.failures[0]?.error).toBeInstanceOf(ProviderError);
  });

  it("throws AggregateError preserving all errors when every routed agent fails", async () => {
    const provider = new FakeLlmProvider([
      { kind: "error", error: new ProviderError("fail 1") },
      { kind: "error", error: new ProviderError("fail 2") },
      { kind: "error", error: new ProviderError("fail 3") },
    ]);

    await expect(
      runCoordinator({
        provider,
        review: MIXED_REVIEW,
        agentPrompts: AGENT_PROMPTS,
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof AggregateError &&
        error.errors.length === 3 &&
        error.message === "All 3 review agents failed. frontend: fail 1; backend: fail 2; security: fail 3",
    );
  });

  it("returns empty output without calling provider when no files route to any agent", async () => {
    const provider = new FakeLlmProvider([]);
    const result = await runCoordinator({
      provider,
      review: { title: "Empty", description: "", files: [] },
      agentPrompts: AGENT_PROMPTS,
    });

    expect(result).toEqual({
      candidates: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      failures: [],
    });
    expect(provider.calls).toHaveLength(0);
  });
});
