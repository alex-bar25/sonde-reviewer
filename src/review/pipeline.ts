import { collectDiffRightLines } from "../core/diff.js";
import type { Finding, ReviewInput, ScoredFinding, TokenUsage } from "../core/types.js";
import type { LlmProvider } from "../llm/provider.js";
import { runCoordinator, type AgentFailure } from "./agents/coordinator.js";
import type { AgentPrompts, RoutingRules } from "./agents/router.js";
import { filterAndCapFindings } from "./score/confidence.js";
import { createJudgeScorer } from "./score/judge.js";
import type { Scorer, ScoringSignals } from "./score/scorer.js";

export const DEFAULT_MIN_CONFIDENCE = 70;
export const DEFAULT_MAX_COMMENTS = 10;

export interface ReviewPipelineInput {
  readonly provider: LlmProvider;
  readonly judgeProvider?: LlmProvider;
  readonly scorer?: Scorer;
  readonly review: ReviewInput;
  readonly agentPrompts: AgentPrompts;
  readonly judgePrompt: string;
  readonly routing?: RoutingRules;
  readonly minConfidence?: number;
  readonly maxComments?: number;
  readonly signal?: AbortSignal;
}

export interface ReviewPipelineOutput {
  readonly findings: readonly ScoredFinding[];
  readonly scoredFindings: readonly ScoredFinding[];
  readonly usage: TokenUsage;
  readonly agentFailures: readonly AgentFailure[];
}

export async function reviewPullRequest(input: ReviewPipelineInput): Promise<ReviewPipelineOutput> {
  const coordinated = await runCoordinator({
    provider: input.provider,
    review: input.review,
    agentPrompts: input.agentPrompts,
    ...(input.routing !== undefined ? { routing: input.routing } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });

  const validLinesByFile = collectDiffRightLines(input.review.files);
  const inDiffFindings: Finding[] = [];
  const inDiffSignals: Partial<ScoringSignals>[] = [];

  for (let index = 0; index < coordinated.findings.length; index += 1) {
    const finding = coordinated.findings[index];
    if (finding === undefined || !(validLinesByFile.get(finding.file)?.has(finding.line) ?? false)) {
      continue;
    }
    inDiffFindings.push(finding);
    inDiffSignals.push(coordinated.signals[index] ?? {});
  }

  if (inDiffFindings.length === 0) {
    return {
      findings: [],
      scoredFindings: [],
      usage: coordinated.usage,
      agentFailures: coordinated.failures,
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
    signals: inDiffSignals,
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
      inputTokens: coordinated.usage.inputTokens + scoredResult.usage.inputTokens,
      outputTokens: coordinated.usage.outputTokens + scoredResult.usage.outputTokens,
    },
    agentFailures: coordinated.failures,
  };
}
