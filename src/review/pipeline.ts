import { collectDiffRightLines } from "../core/diff.js";
import { addUsage, type ReviewInput, type ScoredFinding, type TokenUsage } from "../core/types.js";
import type { LlmProvider } from "../llm/provider.js";
import { runCoordinator, type AgentFailure } from "./agents/coordinator.js";
import { selectReviewableFiles, type AgentPrompts, type RoutingRules } from "./agents/router.js";
import { filterAndCapFindings } from "./score/confidence.js";
import { createJudgeScorer } from "./score/judge.js";
import type { CandidateFinding } from "./score/scorer.js";
import type { StaticFinding, StaticToolReport } from "./security/exec.js";
import { createSecretRedactor, redactFindingText, redactReviewInput } from "./security/redact.js";
import { EMPTY_STATIC_SECURITY_OUTPUT, runStaticSecurityTools, type StaticSecurityInput } from "./security/runner.js";

export const DEFAULT_MIN_CONFIDENCE = 70;
export const DEFAULT_MAX_COMMENTS = 10;

type StaticAnalysisOptions = Omit<StaticSecurityInput, "files" | "signal">;

export interface ReviewPipelineInput {
  readonly provider: LlmProvider;
  readonly judgeProvider?: LlmProvider;
  readonly review: ReviewInput;
  readonly agentPrompts: AgentPrompts;
  readonly judgePrompt: string;
  readonly routing?: RoutingRules;
  readonly staticAnalysis?: StaticAnalysisOptions;
  readonly minConfidence?: number;
  readonly maxComments?: number;
  readonly signal?: AbortSignal | undefined;
}

export interface ReviewPipelineOutput {
  readonly findings: readonly ScoredFinding[];
  readonly scoredFindings: readonly ScoredFinding[];
  readonly usage: TokenUsage;
  readonly agentFailures: readonly AgentFailure[];
  readonly codebaseContextOmitted: boolean;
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

function isSecretScanMissing(input: ReviewPipelineInput, reports: readonly StaticToolReport[]): boolean {
  return (
    input.staticAnalysis !== undefined &&
    !reports.some((report) => report.tool === "gitleaks" && report.status === "ok")
  );
}

export async function reviewPullRequest(input: ReviewPipelineInput): Promise<ReviewPipelineOutput> {
  const staticOutput =
    input.staticAnalysis !== undefined
      ? await runStaticSecurityTools({ ...input.staticAnalysis, files: input.review.files, signal: input.signal })
      : EMPTY_STATIC_SECURITY_OUTPUT;

  const redact = createSecretRedactor(staticOutput.detectedSecrets);
  const hasCodebaseContext = (input.review.codebaseContext ?? []).length > 0;
  const codebaseContextOmitted = hasCodebaseContext && isSecretScanMissing(input, staticOutput.toolReports);
  const redactedReview = redactReviewInput(
    codebaseContextOmitted ? { ...input.review, codebaseContext: [] } : input.review,
    redact,
  );
  const reviewableFiles = selectReviewableFiles(redactedReview.files, input.routing);

  const coordinated = await runCoordinator({
    provider: input.provider,
    review: { ...redactedReview, files: reviewableFiles },
    agentPrompts: input.agentPrompts,
    routing: input.routing,
    signal: input.signal,
  });

  const validLinesByFile = collectDiffRightLines(reviewableFiles);
  const gitleaksLocations = new Set(
    staticOutput.gitleaksFindings.map((item) => locationKey(item.finding.file, item.finding.line)),
  );
  const agentCandidates = coordinated.candidates.filter(
    ({ finding }) => validLinesByFile.get(finding.file)?.has(finding.line) ?? false,
  );
  const candidates = mergeSemgrepCandidates(agentCandidates, staticOutput.semgrepFindings, gitleaksLocations).map(
    (candidate) => ({ ...candidate, finding: redactFindingText(candidate.finding, redact) }),
  );
  const candidatePaths = new Set(candidates.map(({ finding }) => finding.file));
  const judgeFiles = redactedReview.files.filter(
    (file) => reviewableFiles.includes(file) || candidatePaths.has(file.path),
  );

  const judged = await createJudgeScorer({
    provider: input.judgeProvider ?? input.provider,
    systemPrompt: input.judgePrompt,
  }).score({ review: { ...redactedReview, files: judgeFiles }, candidates, signal: input.signal });

  const gitleaksScored: ScoredFinding[] = staticOutput.gitleaksFindings.map((item) => ({
    ...item.finding,
    confidence: 100,
    judgeReason: "Confirmed by gitleaks",
  }));
  const scoredFindings = [...judged.findings, ...gitleaksScored].map((finding) => ({
    ...redactFindingText(finding, redact),
    judgeReason: redact(finding.judgeReason),
  }));

  return {
    findings: filterAndCapFindings(scoredFindings, {
      minConfidence: input.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
      maxComments: input.maxComments ?? DEFAULT_MAX_COMMENTS,
    }),
    scoredFindings,
    usage: addUsage(coordinated.usage, judged.usage),
    agentFailures: coordinated.failures,
    codebaseContextOmitted,
    staticToolReports: staticOutput.toolReports,
  };
}
