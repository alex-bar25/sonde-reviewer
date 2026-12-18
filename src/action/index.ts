import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as core from "@actions/core";
import * as github from "@actions/github";
import { z } from "zod";
import { ConfigError } from "../core/errors.js";
import { anchorFindings } from "../github/anchor.js";
import { createGitHubClient } from "../github/client.js";
import { createAiSdkProvider } from "../llm/ai-sdk-adapter.js";
import { DEFAULT_MAX_COMMENTS, DEFAULT_MIN_CONFIDENCE, reviewPullRequest } from "../review/pipeline.js";
import { collectCodebaseContext } from "../review/context/collect.js";
import { loadAgentPrompts, loadPrompt } from "../review/prompt.js";
import { CONVENTION_FILE_PATHS, selectConventions } from "../review/style/conventions.js";
import { selectReviewExamples } from "../review/style/review-examples.js";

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

  const [conventionFiles, pastComments, codebase] = await Promise.all([
    githubClient.fetchConventionFiles(context, CONVENTION_FILE_PATHS, signal),
    githubClient.fetchPastReviewComments(context, signal),
    collectCodebaseContext({ cwd: process.cwd(), files, ...(signal !== undefined ? { signal } : {}) }),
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
  core.info(`Using ${String(codebase.snippets.length)} caller snippet(s) from outside the diff.`);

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
    staticAnalysis: { cwd: process.cwd() },
    minConfidence: parsedThresholds.data.minConfidence,
    maxComments: parsedThresholds.data.maxComments,
    ...(signal !== undefined ? { signal } : {}),
  });

  for (const report of reviewResult.staticToolReports) {
    if (report.status !== "ok" && report.note !== undefined) {
      core.info(`Static tool "${report.tool}" (${report.status}): ${report.note}`);
    }
  }

  for (const failure of reviewResult.agentFailures) {
    const detail = failure.error instanceof Error ? failure.error.message : "Unknown agent error";
    core.warning(`Specialized agent "${failure.role}" failed: ${detail}`);
  }

  const comments = anchorFindings(files, reviewResult.findings);
  await githubClient.postInlineComments(context, comments, signal);

  core.info(
    `Posted ${String(comments.length)} inline comment(s) on #${String(pullNumber)} (${String(reviewResult.usage.inputTokens)} in / ${String(reviewResult.usage.outputTokens)} out tokens).`,
  );
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
}

if (isExecutedDirectly()) {
  runAction().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown Sonde action error";
    core.setFailed(message);
  });
}
