import { z } from "zod";
import {
  findingSchema,
  type Finding,
  type ReviewInput,
  type TokenUsage,
} from "../core/types.js";
import type { LlmProvider } from "../llm/provider.js";
import { buildReviewUserPrompt } from "./prompt.js";

const reviewResponseSchema = z.object({
  findings: z.array(findingSchema),
});

export interface ReviewAgentInput {
  readonly provider: LlmProvider;
  readonly review: ReviewInput;
  readonly systemPrompt: string;
  readonly signal?: AbortSignal;
}

export interface ReviewAgentOutput {
  readonly findings: readonly Finding[];
  readonly usage: TokenUsage;
}

function hasReviewableHunks(review: ReviewInput): boolean {
  return review.files.some(
    (file) => file.status !== "deleted" && file.hunks.length > 0,
  );
}

export async function runReviewAgent(
  input: ReviewAgentInput,
): Promise<ReviewAgentOutput> {
  if (!hasReviewableHunks(input.review)) {
    return {
      findings: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    };
  }

  const prompt = buildReviewUserPrompt(input.review);
  const result = await input.provider.generateObject(
    {
      system: input.systemPrompt,
      prompt,
      schema: reviewResponseSchema,
      schemaName: "review_findings",
    },
    input.signal,
  );

  return {
    findings: result.value.findings,
    usage: result.usage,
  };
}
