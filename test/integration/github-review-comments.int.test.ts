import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GitHubError } from "../../src/core/errors.js";
import { createGitHubClient, type PullRequestContext } from "../../src/github/client.js";

const CONTEXT: PullRequestContext = {
  owner: "acme",
  repo: "sonde",
  number: 42,
  headSha: "head123",
  baseSha: "base123",
  title: "Add query",
  description: "",
  isDraft: false,
};

const PULL_URL = "https://api.github.com/repos/acme/sonde/pulls";

const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

describe("fetchPastReviewComments", () => {
  it("returns recent review comments newest first with merged state joined from recently closed pull requests", async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      http.get(PULL_URL, ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return HttpResponse.json([
          { number: 10, merged_at: "2026-12-01T00:00:00Z" },
          { number: 11, merged_at: null },
        ]);
      }),
      http.get(`${PULL_URL}/comments`, ({ request }) => {
        queries.push(Object.fromEntries(new URL(request.url).searchParams));
        return HttpResponse.json([
          {
            path: "src/a.ts",
            diff_hunk: "@@ -1 +1 @@\n+const a = 1;",
            body: "Use the shared helper.",
            author_association: "MEMBER",
            user: { type: "User" },
            pull_request_url: `${PULL_URL}/10`,
          },
          {
            path: "src/b.ts",
            diff_hunk: "@@ -1 +1 @@\n+const b = 2;",
            body: "Automated note.",
            in_reply_to_id: 5,
            author_association: "NONE",
            user: { type: "Bot" },
            pull_request_url: `${PULL_URL}/11`,
          },
          {
            path: "src/c.ts",
            diff_hunk: "@@ -1 +1 @@\n+const c = 3;",
            body: "Ghost comment.",
            author_association: "COLLABORATOR",
            user: null,
            pull_request_url: `${PULL_URL}/99`,
          },
        ]);
      }),
    );

    const client = createGitHubClient("ghs_fake_token");
    const comments = await client.fetchPastReviewComments(CONTEXT);

    expect(comments).toEqual([
      {
        path: "src/a.ts",
        diffHunk: "@@ -1 +1 @@\n+const a = 1;",
        body: "Use the shared helper.",
        authorAssociation: "MEMBER",
        authorIsHuman: true,
        isReply: false,
        pullMerged: true,
      },
      {
        path: "src/b.ts",
        diffHunk: "@@ -1 +1 @@\n+const b = 2;",
        body: "Automated note.",
        authorAssociation: "NONE",
        authorIsHuman: false,
        isReply: true,
        pullMerged: false,
      },
      {
        path: "src/c.ts",
        diffHunk: "@@ -1 +1 @@\n+const c = 3;",
        body: "Ghost comment.",
        authorAssociation: "COLLABORATOR",
        authorIsHuman: false,
        isReply: false,
        pullMerged: false,
      },
    ]);
    expect(queries).toContainEqual(expect.objectContaining({ state: "closed", sort: "updated", direction: "desc" }));
    expect(queries).toContainEqual(expect.objectContaining({ sort: "created", direction: "desc" }));
  });

  it("throws GitHubError with the HTTP status when GitHub rejects the request", async () => {
    server.use(
      http.get(PULL_URL, () => HttpResponse.json([])),
      http.get(`${PULL_URL}/comments`, () =>
        HttpResponse.json({ message: "Resource not accessible by integration" }, { status: 403 }),
      ),
    );

    const client = createGitHubClient("ghs_bad_token");
    const result = client.fetchPastReviewComments(CONTEXT);

    await expect(result).rejects.toBeInstanceOf(GitHubError);
    await expect(result).rejects.toMatchObject({ status: 403 });
  });
});
