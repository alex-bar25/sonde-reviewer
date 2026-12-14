import { Octokit } from "octokit";
import { z } from "zod";
import { GitHubError } from "../core/errors.js";
import type {
  AnchoredComment,
  DiffFile,
  PullRequestContext,
} from "../core/types.js";
import { parsePullRequestDiff } from "./diff.js";

const pullRequestMetadataSchema = z.object({
  title: z.string(),
  body: z.string().nullable(),
  draft: z.boolean().optional(),
  head: z.object({
    sha: z.string().min(1),
  }),
});

const httpErrorSchema = z.object({
  status: z.number().int().optional(),
  message: z.string().optional(),
});

export interface PullRequestData {
  readonly context: PullRequestContext;
  readonly files: readonly DiffFile[];
}

function wrapGitHubError(action: string, error: unknown): GitHubError {
  if (error instanceof GitHubError) {
    return error;
  }
  const parsed = httpErrorSchema.safeParse(error);
  const status = parsed.success ? parsed.data.status : undefined;
  const detail =
    parsed.success && parsed.data.message !== undefined
      ? parsed.data.message
      : error instanceof Error
        ? error.message
        : "Unknown GitHub API error";
  return new GitHubError(`${action}: ${detail}`, status, { cause: error });
}

export function createGitHubClient(token: string, baseUrl?: string) {
  const octokit = new Octokit({
    auth: token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });

  return {
    async fetchPullRequest(
      owner: string,
      repo: string,
      pullNumber: number,
    ): Promise<PullRequestData> {
      try {
        const [metaResponse, diffResponse] = await Promise.all([
          octokit.rest.pulls.get({
            owner,
            repo,
            pull_number: pullNumber,
          }),
          octokit.rest.pulls.get({
            owner,
            repo,
            pull_number: pullNumber,
            mediaType: { format: "diff" },
          }),
        ]);

        const meta = pullRequestMetadataSchema.parse(metaResponse.data);
        const rawDiff = z.string().parse(diffResponse.data);

        return {
          context: {
            owner,
            repo,
            number: pullNumber,
            headSha: meta.head.sha,
            title: meta.title,
            description: meta.body ?? "",
            isDraft: meta.draft ?? false,
          },
          files: parsePullRequestDiff(rawDiff),
        };
      } catch (error) {
        throw wrapGitHubError(
          `Failed to fetch PR #${String(pullNumber)}`,
          error,
        );
      }
    },

    async postInlineComments(
      context: PullRequestContext,
      comments: readonly AnchoredComment[],
    ): Promise<void> {
      if (comments.length === 0) {
        return;
      }

      try {
        await octokit.rest.pulls.createReview({
          owner: context.owner,
          repo: context.repo,
          pull_number: context.number,
          commit_id: context.headSha,
          event: "COMMENT",
          comments: comments.map((comment) => ({
            path: comment.path,
            line: comment.line,
            side: comment.side,
            body: comment.body,
          })),
        });
      } catch (error) {
        throw wrapGitHubError(
          `Failed to post review comments on PR #${String(context.number)}`,
          error,
        );
      }
    },
  };
}
