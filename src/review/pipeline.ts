import { collectDiffRightLines } from "../core/diff.js";
import type { ReviewInput, ScoredFinding, TokenUsage } from "../core/types.js";
import type { LlmProvider } from "../llm/provider.js";
import { runReviewAgent } from "./agent.js";
import { filterAndCapFindings } from "./score/confidence.js";
import { createJudgeScorer } from "./score/judge.js";
import type { Scorer } from "./score/scorer.js";

export const DEFAULT_MIN_CONFIDENCE = 70;
export const DEFAULT_MAX_COMMENTS = 10;

export interface ReviewPipelineInput {
  readonly provider: LlmProvider;
  readonly judgeProvider?: LlmProvider;
  readonly scorer?: Scorer;
  readonly review: ReviewInput;
  readonly reviewerPrompt: string;
  readonly judgePrompt: string;
  readonly minConfidence?: number;
  readonly maxComments?: number;
  readonly signal?: AbortSignal;
}

export interface ReviewPipelineOutput {
  readonly findings: readonly ScoredFinding[];
  readonly scoredFindings: readonly ScoredFinding[];
  readonly usage: TokenUsage;
}

export async function reviewPullRequest(input: ReviewPipelineInput): Promise<ReviewPipelineOutput> {
  const agentResult = await runReviewAgent({
    provider: input.provider,
    review: input.review,
    systemPrompt: input.reviewerPrompt,
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });

  const validLinesByFile = collectDiffRightLines(input.review.files);
  const inDiffFindings = agentResult.findings.filter(
    (finding) => validLinesByFile.get(finding.file)?.has(finding.line) ?? false,
  );

  if (inDiffFindings.length === 0) {
    return {
      findings: [],
      scoredFindings: [],
      usage: agentResult.usage,
    };
  }

  const scorer =
    input.scorer ??
    createJudgeScorer({
      provider: input.judgeProvider ?? input.provider,
      systemPrompt: input.judgePrompt,
    });

  const scoredResult = await scorer.score({
    review: input.review,
    findings: inDiffFindings,
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });

  const keptFindings = filterAndCapFindings(scoredResult.findings, {
    minConfidence: input.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    maxComments: input.maxComments ?? DEFAULT_MAX_COMMENTS,
  });

  return {
    findings: keptFindings,
    scoredFindings: scoredResult.findings,
    usage: {
      inputTokens: agentResult.usage.inputTokens + scoredResult.usage.inputTokens,
      outputTokens: agentResult.usage.outputTokens + scoredResult.usage.outputTokens,
    },
  };
}
