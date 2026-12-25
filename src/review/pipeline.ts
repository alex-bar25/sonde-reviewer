import { collectDiffRightLines } from "../core/diff.js";
import {
  addUsage,
  EMPTY_USAGE,
  type ReviewedFinding,
  type ReviewInput,
  type ScoredFinding,
  type TokenUsage,
} from "../core/types.js";
import type { LlmProvider } from "../llm/provider.js";
import { runCoordinator, type AgentFailure } from "./agents/coordinator.js";
import { selectReviewableFiles, type AgentPrompts, type RoutingRules } from "./agents/router.js";
import type { PreviousFinding } from "./previous-findings.js";
import { selectFindings } from "./score/confidence.js";
import { createJudgeScorer } from "./score/judge.js";
import type { CandidateFinding } from "./score/scorer.js";
import type { StaticFinding, StaticToolReport } from "./security/exec.js";
import { createSecretRedactor, redactFindingText, redactReviewInput } from "./security/redact.js";
import { EMPTY_STATIC_SECURITY_OUTPUT, runStaticSecurityTools, type StaticSecurityInput } from "./security/runner.js";
import { resolveSuggestedFix } from "./suggested-fix.js";

export const DEFAULT_MIN_CONFIDENCE = 70;
export const DEFAULT_MAX_COMMENTS = 10;

type StaticAnalysisOptions = Omit<StaticSecurityInput, "review" | "signal">;

export interface ReviewPipelineInput {
  readonly provider: LlmProvider;
  readonly judgeProvider?: LlmProvider;
  readonly review: ReviewInput;
  readonly agentPrompts: AgentPrompts;
  readonly judgePrompt: string;
  readonly routing?: RoutingRules;
  readonly staticAnalysis?: StaticAnalysisOptions;
  readonly previousFindings?: readonly PreviousFinding[];
  readonly minConfidence?: number;
  readonly maxComments?: number;
  readonly signal?: AbortSignal | undefined;
}

export interface ReviewPipelineOutput {
  readonly findings: readonly ReviewedFinding[];
  readonly overLimit: readonly ReviewedFinding[];
  readonly repeatedCount: number;
  readonly scoredFindings: readonly ScoredFinding[];
  readonly usage: TokenUsage;
  readonly agentFailures: readonly AgentFailure[];
  readonly secretScanFailed: boolean;
  readonly staticToolReports: readonly StaticToolReport[];
}

function locationKey(file: string, line: number): string {
  return `${file}:${String(line)}`;
}

function mergeStaticFindings(
  agentCandidates: readonly CandidateFinding[],
  semgrepFindings: readonly StaticFinding[],
  gitleaksLocations: ReadonlySet<string>,
): CandidateFinding[] {
  const isLeak = ({ file, line }: { readonly file: string; readonly line: number }) =>
    gitleaksLocations.has(locationKey(file, line));
  const merged = agentCandidates.filter(
    ({ finding }) => !isLeak(finding) || (finding.category !== "security" && finding.category !== "secret"),
  );

  for (const { finding } of semgrepFindings.filter((item) => !isLeak(item.finding))) {
    const onSameLine = merged.filter(
      (candidate) => candidate.finding.file === finding.file && candidate.finding.line === finding.line,
    );
    const match = onSameLine.find((candidate) => candidate.finding.category === "security") ?? onSameLine[0];
    const corroborated = {
      finding: match?.finding ?? finding,
      signals: { ...match?.signals, corroboratedByStaticTool: true },
    };
    if (match !== undefined) {
      merged.splice(merged.indexOf(match), 1, corroborated);
    } else {
      merged.push(corroborated);
    }
  }
  return merged;
}

export async function reviewPullRequest(input: ReviewPipelineInput): Promise<ReviewPipelineOutput> {
  const staticOutput =
    input.staticAnalysis !== undefined
      ? await runStaticSecurityTools({ ...input.staticAnalysis, review: input.review, signal: input.signal })
      : EMPTY_STATIC_SECURITY_OUTPUT;

  const redact = createSecretRedactor(staticOutput.detectedSecrets);
  const redactedReview = redactReviewInput(input.review, redact);
  const selection = {
    minConfidence: input.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
    maxComments: input.maxComments ?? DEFAULT_MAX_COMMENTS,
    previousFindings: input.previousFindings,
  };
  const gitleaksScored: ScoredFinding[] = staticOutput.gitleaksFindings.map((item) => ({
    ...item.finding,
    confidence: 100,
    judgeReason: "Confirmed by gitleaks",
  }));
  const finish = (scored: readonly ScoredFinding[]) => {
    const scoredFindings = [...scored, ...gitleaksScored].map((finding) => ({
      ...redactFindingText(finding, redact),
      judgeReason: redact(finding.judgeReason),
    }));
    const { selected, overLimit, repeated } = selectFindings(scoredFindings, selection);
    return {
      findings: selected.map((finding) => resolveSuggestedFix(finding, redactedReview.files)),
      overLimit: overLimit.map((finding) => resolveSuggestedFix(finding, redactedReview.files)),
      repeatedCount: repeated.length,
      scoredFindings,
      staticToolReports: staticOutput.toolReports,
    };
  };

  if (staticOutput.toolReports.some((report) => report.tool === "gitleaks" && report.status !== "ok")) {
    return { ...finish([]), usage: EMPTY_USAGE, agentFailures: [], secretScanFailed: true };
  }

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
  const candidates = mergeStaticFindings(agentCandidates, staticOutput.semgrepFindings, gitleaksLocations).map(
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

  return {
    ...finish(judged.findings),
    usage: addUsage(coordinated.usage, judged.usage),
    agentFailures: coordinated.failures,
    secretScanFailed: false,
  };
}
