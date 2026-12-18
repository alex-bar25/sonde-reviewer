import { Octokit, RequestError } from "octokit";
import { z } from "zod";
import { GitHubError } from "../core/errors.js";
import type { DiffFile, RepoConvention } from "../core/types.js";
import type { AnchoredComment } from "./anchor.js";
import { parsePullRequestDiff } from "./diff.js";

const pullRequestMetadataSchema = z.object({
  title: z.string(),
  body: z.string().nullable(),
  draft: z.boolean().optional(),
  head: z.object({
    sha: z.string().min(1),
  }),
  base: z.object({
    sha: z.string().min(1),
  }),
});

const rootEntriesSchema = z.array(
  z.object({
    name: z.string(),
    type: z.string(),
  }),
);

export interface PullRequestContext {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly headSha: string;
  readonly baseSha: string;
  readonly title: string;
  readonly description: string;
  readonly isDraft: boolean;
}

export interface PullRequestData {
  readonly context: PullRequestContext;
  readonly files: readonly DiffFile[];
}

function wrapGitHubError(action: string, error: unknown): GitHubError {
  if (error instanceof RequestError) {
    return new GitHubError(`${action}: ${error.message}`, error.status, { cause: error });
  }
  const detail = error instanceof Error ? error.message : "Unknown GitHub API error";
  return new GitHubError(`${action}: ${detail}`, undefined, { cause: error });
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
      signal?: AbortSignal,
    ): Promise<PullRequestData> {
      signal?.throwIfAborted();
      const requestOptions = signal !== undefined ? { request: { signal } } : {};

      try {
        const [metaResponse, diffResponse] = await Promise.all([
          octokit.rest.pulls.get({
            owner,
            repo,
            pull_number: pullNumber,
            ...requestOptions,
          }),
          octokit.rest.pulls.get({
            owner,
            repo,
            pull_number: pullNumber,
            mediaType: { format: "diff" },
            ...requestOptions,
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
            baseSha: meta.base.sha,
            title: meta.title,
            description: meta.body ?? "",
            isDraft: meta.draft ?? false,
          },
          files: parsePullRequestDiff(rawDiff),
        };
      } catch (error) {
        signal?.throwIfAborted();
        throw wrapGitHubError(`Failed to fetch PR #${String(pullNumber)}`, error);
      }
    },

    async fetchConventionFiles(
      context: PullRequestContext,
      paths: readonly string[],
      signal?: AbortSignal,
    ): Promise<RepoConvention[]> {
      signal?.throwIfAborted();
      const requestOptions = signal !== undefined ? { request: { signal } } : {};
      const location = { owner: context.owner, repo: context.repo, ref: context.baseSha };

      try {
        const root = await octokit.rest.repos.getContent({ ...location, path: "", ...requestOptions });
        const rootFiles = new Set(
          rootEntriesSchema
            .parse(root.data)
            .filter((entry) => entry.type === "file")
            .map((entry) => entry.name),
        );

        return await Promise.all(
          paths
            .filter((path) => rootFiles.has(path))
            .map(async (path) => {
              const response = await octokit.rest.repos.getContent({
                ...location,
                path,
                mediaType: { format: "raw" },
                ...requestOptions,
              });
              return { path, content: z.string().parse(response.data) };
            }),
        );
      } catch (error) {
        signal?.throwIfAborted();
        throw wrapGitHubError(`Failed to fetch repo conventions at ${context.baseSha}`, error);
      }
    },

    async postInlineComments(
      context: PullRequestContext,
      comments: readonly AnchoredComment[],
      signal?: AbortSignal,
    ): Promise<void> {
      signal?.throwIfAborted();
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
          comments: [...comments],
          ...(signal !== undefined ? { request: { signal } } : {}),
        });
      } catch (error) {
        signal?.throwIfAborted();
        throw wrapGitHubError(`Failed to post review comments on PR #${String(context.number)}`, error);
      }
    },
  };
}
