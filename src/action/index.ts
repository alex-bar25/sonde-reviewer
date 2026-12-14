import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as core from "@actions/core";
import * as github from "@actions/github";
import { z } from "zod";
import { ConfigError } from "../core/errors.js";
import { anchorFindings } from "../github/anchor.js";
import { createGitHubClient } from "../github/client.js";
import { createAiSdkProvider } from "../llm/ai-sdk-adapter.js";
import { runReviewAgent } from "../review/agent.js";
import { loadPrompt } from "../review/prompt.js";

const pullRequestPayloadSchema = z.object({
  pull_request: z.object({
    number: z.number().int().positive(),
  }),
});

export async function runAction(signal?: AbortSignal): Promise<void> {
  const githubToken = core.getInput("github-token", { required: true });
  const providerName = core.getInput("provider", { required: true });
  const model = core.getInput("model", { required: true });
  const apiKey = core.getInput("api-key", { required: true });
  const baseUrlInput = core.getInput("base-url").trim();

  core.setSecret(githubToken);
  core.setSecret(apiKey);

  const parsedPayload = pullRequestPayloadSchema.safeParse(
    github.context.payload,
  );
  if (!parsedPayload.success) {
    throw new ConfigError(
      "Sonde action must be triggered by a pull_request event.",
    );
  }

  const { owner, repo } = github.context.repo;
  const pullNumber = parsedPayload.data.pull_request.number;

  const githubClient = createGitHubClient(githubToken);
  const { context, files } = await githubClient.fetchPullRequest(
    owner,
    repo,
    pullNumber,
  );

  if (context.isDraft) {
    core.info(`Skipping draft pull request #${String(pullNumber)}.`);
    return;
  }

  const provider = createAiSdkProvider({
    provider: providerName,
    model,
    apiKey,
    ...(baseUrlInput.length > 0 ? { baseUrl: baseUrlInput } : {}),
  });

  const systemPrompt = await loadPrompt("reviewer");
  const reviewResult = await runReviewAgent({
    provider,
    review: {
      title: context.title,
      description: context.description,
      files,
    },
    systemPrompt,
    ...(signal !== undefined ? { signal } : {}),
  });

  const comments = anchorFindings(files, reviewResult.findings);
  await githubClient.postInlineComments(context, comments);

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
    const message =
      error instanceof Error ? error.message : "Unknown Sonde action error";
    core.setFailed(message);
  });
}
