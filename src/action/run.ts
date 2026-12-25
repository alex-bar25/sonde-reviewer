import * as core from "@actions/core";
import * as github from "@actions/github";
import { z } from "zod";
import { ConfigError, errorMessage, SecretScanError } from "../core/errors.js";
import type { DiffFile, ReviewInput } from "../core/types.js";
import { anchorFindings } from "../github/anchor.js";
import { createGitHubClient, type GitHubClient, type PullRequestContext } from "../github/client.js";
import { createAiSdkProvider } from "../llm/ai-sdk-adapter.js";
import { collectCodebaseContext } from "../review/context/collect.js";
import { reviewPullRequest, type ReviewPipelineOutput } from "../review/pipeline.js";
import { loadAgentPrompts, loadPrompt } from "../review/prompt.js";
import { renderInlineComment } from "../review/render/inline-comment.js";
import { readPreviousFindings, REVIEW_MARKER } from "../review/render/markers.js";
import { renderReviewBody } from "../review/render/review-body.js";
import type { GitleaksRules } from "../review/security/scan-workspace.js";
import { CONVENTION_FILE_PATHS, selectConventions } from "../review/style/conventions.js";
import { selectReviewExamples } from "../review/style/review-examples.js";
import { installGitleaks } from "./gitleaks.js";
import { fetchBaseHistory } from "./history.js";
import { readActionInputs } from "./inputs.js";

const pullRequestPayloadSchema = z.object({
  pull_request: z.object({
    number: z.number().int().positive(),
  }),
});

function readPullNumber(): number {
  const payload = pullRequestPayloadSchema.safeParse(github.context.payload);
  if (!payload.success) {
    throw new ConfigError("Sonde action must be triggered by a pull_request event.");
  }
  return payload.data.pull_request.number;
}

async function buildReviewInput(
  githubClient: GitHubClient,
  context: PullRequestContext,
  files: readonly DiffFile[],
  signal: AbortSignal | undefined,
): Promise<ReviewInput> {
  const cwd = process.cwd();
  const historyNote = await fetchBaseHistory({ cwd, baseSha: context.baseSha, signal });
  const [conventionFiles, pastComments, codebase] = await Promise.all([
    githubClient.fetchBaseFiles(context, CONVENTION_FILE_PATHS, signal),
    githubClient.fetchPastReviewComments(context, signal),
    collectCodebaseContext({ cwd, files, baseRef: context.baseSha, signal }),
  ]);
  const conventions = selectConventions(conventionFiles);
  const reviewExamples = selectReviewExamples(pastComments);

  if (conventions.length > 0) {
    core.info(`Using repo conventions from: ${conventions.map((convention) => convention.path).join(", ")}`);
  }
  core.info(`Using ${String(reviewExamples.length)} past maintainer review comment(s) as examples.`);
  for (const note of [historyNote, ...codebase.notes]) {
    if (note !== undefined) {
      logPlainText(`Codebase context: ${note}`);
    }
  }
  core.info(`Found ${String(codebase.snippets.length)} codebase snippet(s) outside the diff.`);

  return {
    title: context.title,
    description: context.description,
    files,
    conventions,
    reviewExamples,
    codebaseContext: codebase.snippets,
  };
}

async function fetchGitleaksRules(
  githubClient: GitHubClient,
  context: PullRequestContext,
  signal: AbortSignal | undefined,
): Promise<GitleaksRules> {
  const files = await githubClient.fetchBaseFiles(context, [".gitleaks.toml", ".gitleaksignore"], signal);
  const contentOf = (name: string) => files.find((file) => file.path === name)?.content;
  return { config: contentOf(".gitleaks.toml"), ignore: contentOf(".gitleaksignore") };
}

function logPlainText(message: string): void {
  core.info(message.replace(/[\r\n]+/g, " ").replaceAll("##[", "## ["));
}

function logReviewProblems(result: ReviewPipelineOutput): void {
  for (const report of result.staticToolReports) {
    if (report.status === "ok" || report.note === undefined) {
      continue;
    }
    const message = `Static tool "${report.tool}" (${report.status}): ${report.note}`;
    if (report.tool === "gitleaks") {
      core.error(message);
    } else {
      logPlainText(message);
    }
  }
  for (const failure of result.agentFailures) {
    core.warning(`Specialized agent "${failure.role}" failed: ${errorMessage(failure.error)}`);
  }
}

export async function runAction(signal?: AbortSignal): Promise<void> {
  const inputs = readActionInputs();
  const pullNumber = readPullNumber();
  const { owner, repo } = github.context.repo;

  const githubClient = createGitHubClient(inputs.githubToken);
  const { context, files } = await githubClient.fetchPullRequest(owner, repo, pullNumber, signal);
  if (context.isDraft) {
    core.info(`Skipping draft pull request #${String(pullNumber)}.`);
    return;
  }

  const provider = createAiSdkProvider(inputs.provider);
  const [review, ownReviews, gitleaks, gitleaksRules, agentPrompts, judgePrompt] = await Promise.all([
    buildReviewInput(githubClient, context, files, signal),
    githubClient.fetchOwnReviews(context, signal),
    installGitleaks(),
    fetchGitleaksRules(githubClient, context, signal),
    loadAgentPrompts(),
    loadPrompt("judge"),
  ]);
  if (gitleaks.note !== undefined) {
    core.warning(`${gitleaks.note}. Falling back to gitleaks on PATH.`);
  }

  const result = await reviewPullRequest({
    provider,
    review,
    agentPrompts,
    judgePrompt,
    staticAnalysis: { cwd: process.cwd(), gitleaksBinary: gitleaks.binary, gitleaksRules },
    previousFindings: readPreviousFindings(ownReviews.threads),
    minConfidence: inputs.minConfidence,
    maxComments: inputs.maxComments,
    signal,
  });
  logReviewProblems(result);

  const anchored = anchorFindings(files, result.findings);
  const comments = anchored.map(({ anchor, finding }) => ({
    ...anchor,
    body: renderInlineComment(finding),
  }));
  const isFirstReview = !ownReviews.reviewBodies.some((body) => body.includes(REVIEW_MARKER));
  const isIncomplete = result.secretScanFailed || result.agentFailures.length > 0;
  if (comments.length > 0 || isFirstReview || isIncomplete) {
    const body = renderReviewBody({
      ...result,
      findings: anchored.map(({ finding }) => finding),
      headSha: context.headSha,
      files,
      failedAgents: result.agentFailures.map((failure) => failure.role),
    });
    await githubClient.postReview(context, { body, comments }, signal);
  }
  if (result.secretScanFailed) {
    throw new SecretScanError("Review stopped: the secret scan did not finish, so no code was sent to the model.");
  }

  core.info(
    `Posted ${String(comments.length)} new comment(s) on #${String(pullNumber)}, skipped ${String(result.repeatedCount)} already reported (${String(result.usage.inputTokens)} in / ${String(result.usage.outputTokens)} out tokens).`,
  );
}
