import { z } from "zod";
import { findingSchema, type Finding, type ReviewInput, type TokenUsage } from "../core/types.js";
import type { LlmProvider } from "../llm/provider.js";
import { buildReviewUserPrompt } from "./prompt.js";

const reviewResponseSchema = z.object({
  findings: z.array(findingSchema),
});

interface ReviewAgentInput {
  readonly provider: LlmProvider;
  readonly review: ReviewInput;
  readonly systemPrompt: string;
  readonly signal?: AbortSignal | undefined;
}

export interface ReviewAgentOutput {
  readonly findings: readonly Finding[];
  readonly usage: TokenUsage;
}

export async function runReviewAgent(input: ReviewAgentInput): Promise<ReviewAgentOutput> {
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
