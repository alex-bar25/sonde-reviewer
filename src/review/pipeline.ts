import { collectDiffRightLines } from "../core/diff.js";
import type { ReviewInput, ScoredFinding, TokenUsage } from "../core/types.js";
import type { LlmProvider } from "../llm/provider.js";
import { runCoordinator, type AgentFailure } from "./agents/coordinator.js";
import type { AgentPrompts, RoutingRules } from "./agents/router.js";
import { filterAndCapFindings } from "./score/confidence.js";
import { createJudgeScorer } from "./score/judge.js";
import type { CandidateFinding, Scorer } from "./score/scorer.js";
import type { StaticFinding, StaticToolReport } from "./security/exec.js";
import {
  createSecretRedactor,
  redactFindingText,
  redactReviewInput,
  runStaticSecurityTools,
  type StaticSecurityInput,
} from "./security/runner.js";

export const DEFAULT_MIN_CONFIDENCE = 70;
export const DEFAULT_MAX_COMMENTS = 10;

export type StaticAnalysisOptions = Omit<StaticSecurityInput, "files" | "signal">;

export interface ReviewPipelineInput {
  readonly provider: LlmProvider;
  readonly judgeProvider?: LlmProvider;
  readonly scorer?: Scorer;
  readonly review: ReviewInput;
  readonly agentPrompts: AgentPrompts;
  readonly judgePrompt: string;
  readonly routing?: RoutingRules;
  readonly staticAnalysis?: StaticAnalysisOptions;
  readonly minConfidence?: number;
  readonly maxComments?: number;
  readonly signal?: AbortSignal;
}

export interface ReviewPipelineOutput {
  readonly findings: readonly ScoredFinding[];
  readonly scoredFindings: readonly ScoredFinding[];
  readonly usage: TokenUsage;
  readonly agentFailures: readonly AgentFailure[];
  readonly staticToolReports: readonly StaticToolReport[];
}

function locationKey(file: string, line: number): string {
  return `${file}:${String(line)}`;
}

function mergeSemgrepCandidates(
  agentCandidates: readonly CandidateFinding[],
  semgrepFindings: readonly StaticFinding[],
  gitleaksLocations: ReadonlySet<string>,
): CandidateFinding[] {
  const byLocation = new Map<string, CandidateFinding>();

  for (const candidate of agentCandidates) {
    const key = locationKey(candidate.finding.file, candidate.finding.line);
    if (!gitleaksLocations.has(key)) {
      byLocation.set(key, candidate);
    }
  }

  for (const item of semgrepFindings) {
    const key = locationKey(item.finding.file, item.finding.line);
    if (gitleaksLocations.has(key)) {
      continue;
    }
    const existing = byLocation.get(key);
    byLocation.set(key, {
      finding: existing?.finding ?? item.finding,
      signals: { ...existing?.signals, corroboratedByStaticTool: true },
    });
  }

  return [...byLocation.values()];
}

export async function reviewPullRequest(input: ReviewPipelineInput): Promise<ReviewPipelineOutput> {
  const staticOutput =
    input.staticAnalysis !== undefined
      ? await runStaticSecurityTools({
          ...input.staticAnalysis,
          files: input.review.files,
          ...(input.signal !== undefined ? { signal: input.signal } : {}),
        })
      : { semgrepFindings: [], gitleaksFindings: [], toolReports: [], detectedSecrets: [] };

  const hasSecrets = staticOutput.detectedSecrets.length > 0;
  const redact = createSecretRedactor(staticOutput.detectedSecrets);
  const redactedReview = hasSecrets ? redactReviewInput(input.review, redact) : input.review;

  const coordinated = await runCoordinator({
    provider: input.provider,
    review: redactedReview,
    agentPrompts: input.agentPrompts,
    ...(input.routing !== undefined ? { routing: input.routing } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });

  const validLinesByFile = collectDiffRightLines(input.review.files);
  const gitleaksLocations = new Set(
    staticOutput.gitleaksFindings.map((item) => locationKey(item.finding.file, item.finding.line)),
  );
  const inDiffAgentCandidates = coordinated.candidates
    .filter(({ finding }) => validLinesByFile.get(finding.file)?.has(finding.line) ?? false)
    .map((candidate) =>
      hasSecrets ? { ...candidate, finding: redactFindingText(candidate.finding, redact) } : candidate,
    );
  const candidatesForJudge = mergeSemgrepCandidates(
    inDiffAgentCandidates,
    staticOutput.semgrepFindings,
    gitleaksLocations,
  );

  let judgeScored: readonly ScoredFinding[] = [];
  let judgeUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };

  if (candidatesForJudge.length > 0) {
    const scorer =
      input.scorer ??
      createJudgeScorer({
        provider: input.judgeProvider ?? input.provider,
        systemPrompt: input.judgePrompt,
      });

    const scoredResult = await scorer.score({
      review: redactedReview,
      candidates: candidatesForJudge,
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    judgeScored = scoredResult.findings;
    judgeUsage = scoredResult.usage;
  }

  const gitleaksScored: ScoredFinding[] = staticOutput.gitleaksFindings.map((item) => ({
    ...item.finding,
    confidence: 100,
    judgeReason: "Confirmed by gitleaks",
  }));

  const combined = [...judgeScored, ...gitleaksScored];
  const allScored = hasSecrets
    ? combined.map((finding) => ({
        ...redactFindingText(finding, redact),
        judgeReason: redact(finding.judgeReason),
      }))
    : combined;

  const keptFindings = filterAndCapFindings(allScored, {
    minConfidence: input.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    maxComments: input.maxComments ?? DEFAULT_MAX_COMMENTS,
  });

  return {
    findings: keptFindings,
    scoredFindings: allScored,
    usage: {
      inputTokens: coordinated.usage.inputTokens + judgeUsage.inputTokens,
      outputTokens: coordinated.usage.outputTokens + judgeUsage.outputTokens,
    },
    agentFailures: coordinated.failures,
    staticToolReports: staticOutput.toolReports,
  };
}
