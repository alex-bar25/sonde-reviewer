import { describe, expect, it } from "vitest";
import { FakeLlmProvider } from "../../test/helpers/fake-llm-provider.js";
import { ProviderError } from "../core/errors.js";
import type { ReviewInput } from "../core/types.js";
import { runReviewAgent } from "./agent.js";

const SAMPLE_REVIEW: ReviewInput = {
  title: "Add user lookup",
  description: "Looks up user by id",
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
          newLines: 2,
          lines: [
            {
              type: "context",
              content: "export function findUser(id: string) {",
              oldLine: 1,
              newLine: 1,
            },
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
  ],
};

describe("runReviewAgent", () => {
  it("returns validated findings and token usage from the provider", async () => {
    const provider = new FakeLlmProvider([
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
              body: "Use a parameterized query instead of string interpolation.",
            },
          ],
        },
        inputTokens: 250,
        outputTokens: 60,
      },
    ]);

    const result = await runReviewAgent({
      provider,
      review: SAMPLE_REVIEW,
      systemPrompt: "Review system prompt",
    });

    expect(result.findings).toEqual([
      {
        file: "src/users.ts",
        line: 2,
        severity: "critical",
        category: "logic",
        endLine: null,
        suggestion: null,
        title: "SQL injection",
        body: "Use a parameterized query instead of string interpolation.",
      },
    ]);
    expect(result.usage).toEqual({ inputTokens: 250, outputTokens: 60 });
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.system).toBe("Review system prompt");
    expect(provider.calls[0]?.prompt).toContain("src/users.ts");
  });

  it("skips calling the provider when there are no reviewable diff hunks", async () => {
    const provider = new FakeLlmProvider([]);
    const emptyReview: ReviewInput = {
      title: "Binary only",
      description: "",
      files: [
        {
          path: "logo.png",
          previousPath: null,
          status: "added",
          hunks: [],
        },
      ],
    };

    const result = await runReviewAgent({
      provider,
      review: emptyReview,
      systemPrompt: "Review system prompt",
    });

    expect(result).toEqual({
      findings: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    });
    expect(provider.calls).toHaveLength(0);
  });

  it("rejects malformed LLM responses that fail schema validation", async () => {
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/users.ts",
              line: -5,
              severity: "not-a-severity",
              title: "",
              body: "",
            },
          ],
        },
      },
    ]);

    await expect(
      runReviewAgent({
        provider,
        review: SAMPLE_REVIEW,
        systemPrompt: "Review system prompt",
      }),
    ).rejects.toThrow();
  });

  it("propagates provider errors and AbortSignal cancellation", async () => {
    const controller = new AbortController();
    controller.abort();

    const provider = new FakeLlmProvider([{ kind: "error", error: new ProviderError("rate limited") }]);

    await expect(
      runReviewAgent({
        provider,
        review: SAMPLE_REVIEW,
        systemPrompt: "Review system prompt",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(provider.calls[0]?.aborted).toBe(true);
  });
});
