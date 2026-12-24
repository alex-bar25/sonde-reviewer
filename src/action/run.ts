import * as core from "@actions/core";
import * as github from "@actions/github";
import { z } from "zod";
import { ConfigError, errorMessage } from "../core/errors.js";
import { anchorFindings } from "../github/anchor.js";
import { createGitHubClient } from "../github/client.js";
import { createAiSdkProvider } from "../llm/ai-sdk-adapter.js";
import { DEFAULT_MAX_COMMENTS, DEFAULT_MIN_CONFIDENCE, reviewPullRequest } from "../review/pipeline.js";
import { collectCodebaseContext } from "../review/context/collect.js";
import { loadAgentPrompts, loadPrompt } from "../review/prompt.js";
import { CONVENTION_FILE_PATHS, selectConventions } from "../review/style/conventions.js";
import { selectReviewExamples } from "../review/style/review-examples.js";
import { installGitleaks } from "./gitleaks.js";

const pullRequestPayloadSchema = z.object({
  pull_request: z.object({
    number: z.number().int().positive(),
  }),
});

const thresholdInputsSchema = z.object({
  minConfidence: z.coerce.number().int().min(0).max(100),
  maxComments: z.coerce.number().int().min(0).max(100),
});

export async function runAction(signal?: AbortSignal): Promise<void> {
  const githubToken = core.getInput("github-token", { required: true });
  const providerName = core.getInput("provider", { required: true });
  const model = core.getInput("model", { required: true });
  const apiKey = core.getInput("api-key", { required: true });
  const baseUrlInput = core.getInput("base-url").trim();
  const minConfidenceInput = core.getInput("min-confidence").trim();
  const maxCommentsInput = core.getInput("max-comments").trim();

  core.setSecret(githubToken);
  core.setSecret(apiKey);

  const parsedThresholds = thresholdInputsSchema.safeParse({
    minConfidence: minConfidenceInput.length > 0 ? minConfidenceInput : DEFAULT_MIN_CONFIDENCE,
    maxComments: maxCommentsInput.length > 0 ? maxCommentsInput : DEFAULT_MAX_COMMENTS,
  });
  if (!parsedThresholds.success) {
    throw new ConfigError(
      `Invalid min-confidence or max-comments action input:\n${z.prettifyError(parsedThresholds.error)}`,
    );
  }

  const parsedPayload = pullRequestPayloadSchema.safeParse(github.context.payload);
  if (!parsedPayload.success) {
    throw new ConfigError("Sonde action must be triggered by a pull_request event.");
  }

  const { owner, repo } = github.context.repo;
  const pullNumber = parsedPayload.data.pull_request.number;

  const githubClient = createGitHubClient(githubToken);
  const { context, files } = await githubClient.fetchPullRequest(owner, repo, pullNumber, signal);

  if (context.isDraft) {
    core.info(`Skipping draft pull request #${String(pullNumber)}.`);
    return;
  }

  const [conventionFiles, pastComments, codebase, gitleaks] = await Promise.all([
    githubClient.fetchConventionFiles(context, CONVENTION_FILE_PATHS, signal),
    githubClient.fetchPastReviewComments(context, signal),
    collectCodebaseContext({ cwd: process.cwd(), files, signal }),
    installGitleaks(),
  ]);
  const conventions = selectConventions(conventionFiles);
  const reviewExamples = selectReviewExamples(pastComments);
  if (conventions.length > 0) {
    core.info(`Using repo conventions from: ${conventions.map((convention) => convention.path).join(", ")}`);
  }
  core.info(`Using ${String(reviewExamples.length)} past maintainer review comment(s) as examples.`);
  if (codebase.note !== undefined) {
    core.info(`Codebase context: ${codebase.note}`);
  }
  core.info(`Found ${String(codebase.snippets.length)} codebase snippet(s) outside the diff.`);
  if (gitleaks.note !== undefined) {
    core.warning(`${gitleaks.note}. Falling back to gitleaks on PATH.`);
  }

  const provider = createAiSdkProvider({
    provider: providerName,
    model,
    apiKey,
    ...(baseUrlInput.length > 0 ? { baseUrl: baseUrlInput } : {}),
  });

  const [agentPrompts, judgePrompt] = await Promise.all([loadAgentPrompts(), loadPrompt("judge")]);
  const reviewResult = await reviewPullRequest({
    provider,
    review: {
      title: context.title,
      description: context.description,
      files,
      conventions,
      reviewExamples,
      codebaseContext: codebase.snippets,
    },
    agentPrompts,
    judgePrompt,
    staticAnalysis: { cwd: process.cwd(), gitleaksBinary: gitleaks.binary },
    minConfidence: parsedThresholds.data.minConfidence,
    maxComments: parsedThresholds.data.maxComments,
    signal,
  });

  for (const report of reviewResult.staticToolReports) {
    if (report.status !== "ok" && report.note !== undefined) {
      core.info(`Static tool "${report.tool}" (${report.status}): ${report.note}`);
    }
  }

  if (reviewResult.codebaseContextOmitted) {
    core.warning("Left code outside the diff out of the prompts because gitleaks could not check it for secrets.");
  }

  for (const failure of reviewResult.agentFailures) {
    core.warning(`Specialized agent "${failure.role}" failed: ${errorMessage(failure.error)}`);
  }

  const comments = anchorFindings(files, reviewResult.findings);
  await githubClient.postInlineComments(context, comments, signal);

  core.info(
    `Posted ${String(comments.length)} inline comment(s) on #${String(pullNumber)} (${String(reviewResult.usage.inputTokens)} in / ${String(reviewResult.usage.outputTokens)} out tokens).`,
  );
}
