import { Octokit, RequestError } from "octokit";
import { z } from "zod";
import { errorMessage, GitHubError } from "../core/errors.js";
import type { DiffFile, PastReviewComment, RepoConvention } from "../core/types.js";
import type { CommentAnchor } from "./anchor.js";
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

const closedPullsSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    merged_at: z.string().nullable(),
  }),
);

const reviewCommentsSchema = z.array(
  z.object({
    path: z.string().min(1),
    diff_hunk: z.string(),
    body: z.string(),
    in_reply_to_id: z.number().int().nullish(),
    author_association: z.string(),
    user: z.object({ type: z.string() }).nullable(),
    pull_request_url: z.string().regex(/\/pulls\/\d+$/),
  }),
);

const OWN_THREADS_QUERY = `
  query ownThreads($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        reviewThreads(first: 100, after: $cursor) {
          nodes {
            path
            startLine
            line
            isOutdated
            comments(first: 1) { nodes { viewerDidAuthor body } }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }
`;

const OWN_REVIEWS_QUERY = `
  query ownReviews($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        reviews(first: 100, after: $cursor) {
          nodes { viewerDidAuthor body }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }
`;

const ownCommentSchema = z.object({ viewerDidAuthor: z.boolean(), body: z.string() });

const threadsResponseSchema = z.object({
  repository: z.object({
    pullRequest: z.object({
      reviewThreads: z.object({
        nodes: z.array(
          z.object({
            path: z.string(),
            startLine: z.number().int().nullable(),
            line: z.number().int().nullable(),
            isOutdated: z.boolean(),
            comments: z.object({ nodes: z.array(ownCommentSchema) }),
          }),
        ),
      }),
    }),
  }),
});

const reviewsResponseSchema = z.object({
  repository: z.object({ pullRequest: z.object({ reviews: z.object({ nodes: z.array(ownCommentSchema) }) }) }),
});

export interface OwnReviewThread {
  readonly path: string;
  readonly startLine: number | null;
  readonly line: number | null;
  readonly isOutdated: boolean;
  readonly body: string;
}

interface OwnReviews {
  readonly reviewBodies: readonly string[];
  readonly threads: readonly OwnReviewThread[];
}

interface InlineComment extends CommentAnchor {
  readonly body: string;
}

interface ReviewPost {
  readonly body: string;
  readonly comments: readonly InlineComment[];
}

function pullNumberFromUrl(url: string): number {
  return Number(url.slice(url.lastIndexOf("/") + 1));
}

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

interface PullRequestData {
  readonly context: PullRequestContext;
  readonly files: readonly DiffFile[];
}

function wrapGitHubError(action: string, error: unknown): GitHubError {
  if (error instanceof RequestError) {
    return new GitHubError(`${action}: ${error.message}`, error.status, { cause: error });
  }
  return new GitHubError(`${action}: ${errorMessage(error)}`, undefined, { cause: error });
}

interface RequestOptions {
  readonly request?: { readonly signal: AbortSignal };
}

async function callGitHub<T>(
  action: string,
  signal: AbortSignal | undefined,
  run: (options: RequestOptions) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  try {
    return await run(signal !== undefined ? { request: { signal } } : {});
  } catch (error) {
    signal?.throwIfAborted();
    throw wrapGitHubError(action, error);
  }
}

export function createGitHubClient(token: string) {
  const octokit = new Octokit({ auth: token });

  return {
    fetchPullRequest(owner: string, repo: string, pullNumber: number, signal?: AbortSignal): Promise<PullRequestData> {
      return callGitHub(`Failed to fetch PR #${String(pullNumber)}`, signal, async (options) => {
        const [metaResponse, diffResponse] = await Promise.all([
          octokit.rest.pulls.get({ owner, repo, pull_number: pullNumber, ...options }),
          octokit.rest.pulls.get({ owner, repo, pull_number: pullNumber, mediaType: { format: "diff" }, ...options }),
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
      });
    },

    fetchBaseFiles(
      context: PullRequestContext,
      paths: readonly string[],
      signal?: AbortSignal,
    ): Promise<RepoConvention[]> {
      const location = { owner: context.owner, repo: context.repo, ref: context.baseSha };

      return callGitHub(`Failed to fetch base branch files at ${context.baseSha}`, signal, async (options) => {
        const root = await octokit.rest.repos.getContent({ ...location, path: "", ...options });
        const rootFiles = new Set(
          rootEntriesSchema
            .parse(root.data)
            .filter((entry) => entry.type === "file")
            .map((entry) => entry.name),
        );

        return Promise.all(
          paths
            .filter((path) => rootFiles.has(path))
            .map(async (path) => {
              const response = await octokit.rest.repos.getContent({
                ...location,
                path,
                mediaType: { format: "raw" },
                ...options,
              });
              return { path, content: z.string().parse(response.data) };
            }),
        );
      });
    },

    fetchPastReviewComments(context: PullRequestContext, signal?: AbortSignal): Promise<PastReviewComment[]> {
      const location = { owner: context.owner, repo: context.repo };

      return callGitHub("Failed to fetch past review comments", signal, async (options) => {
        const [closedResponse, commentsResponse] = await Promise.all([
          octokit.rest.pulls.list({
            ...location,
            state: "closed",
            sort: "updated",
            direction: "desc",
            per_page: 100,
            ...options,
          }),
          octokit.rest.pulls.listReviewCommentsForRepo({
            ...location,
            sort: "created",
            direction: "desc",
            per_page: 100,
            ...options,
          }),
        ]);

        const mergedPulls = new Set(
          closedPullsSchema
            .parse(closedResponse.data)
            .filter((pull) => pull.merged_at !== null)
            .map((pull) => pull.number),
        );

        return reviewCommentsSchema.parse(commentsResponse.data).map((comment) => ({
          path: comment.path,
          diffHunk: comment.diff_hunk,
          body: comment.body,
          authorAssociation: comment.author_association,
          authorIsHuman: comment.user?.type === "User",
          isReply: comment.in_reply_to_id !== undefined && comment.in_reply_to_id !== null,
          pullMerged: mergedPulls.has(pullNumberFromUrl(comment.pull_request_url)),
        }));
      });
    },

    fetchOwnReviews(context: PullRequestContext, signal?: AbortSignal): Promise<OwnReviews> {
      const variables = { owner: context.owner, repo: context.repo, number: context.number };

      return callGitHub("Failed to fetch earlier Sonde reviews", signal, async (options) => {
        const [threadsResponse, reviewsResponse] = await Promise.all([
          octokit.graphql.paginate<object>(OWN_THREADS_QUERY, { ...variables, ...options }),
          octokit.graphql.paginate<object>(OWN_REVIEWS_QUERY, { ...variables, ...options }),
        ]);
        const { reviewThreads } = threadsResponseSchema.parse(threadsResponse).repository.pullRequest;
        const { reviews } = reviewsResponseSchema.parse(reviewsResponse).repository.pullRequest;

        return {
          reviewBodies: reviews.nodes.filter((review) => review.viewerDidAuthor).map((review) => review.body),
          threads: reviewThreads.nodes.flatMap(({ comments, ...thread }) => {
            const [first] = comments.nodes;
            return first?.viewerDidAuthor === true ? [{ ...thread, body: first.body }] : [];
          }),
        };
      });
    },

    async postReview(context: PullRequestContext, review: ReviewPost, signal?: AbortSignal): Promise<void> {
      await callGitHub(`Failed to post the review on PR #${String(context.number)}`, signal, (options) =>
        octokit.rest.pulls.createReview({
          owner: context.owner,
          repo: context.repo,
          pull_number: context.number,
          commit_id: context.headSha,
          event: "COMMENT",
          body: review.body,
          comments: [...review.comments],
          ...options,
        }),
      );
    },
  };
}

export type GitHubClient = ReturnType<typeof createGitHubClient>;
