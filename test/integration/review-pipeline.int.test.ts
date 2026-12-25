import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GitHubError, ProviderError } from "../../src/core/errors.js";
import { anchorFindings } from "../../src/github/anchor.js";
import { createGitHubClient } from "../../src/github/client.js";
import { reviewPullRequest } from "../../src/review/pipeline.js";
import { loadAgentPrompts, loadPrompt } from "../../src/review/prompt.js";
import { FakeLlmProvider } from "../helpers/fake-llm-provider.js";

const SAMPLE_DIFF = `diff --git a/src/auth.ts b/src/auth.ts
index 1111111..2222222 100644
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,3 +1,4 @@
 export function isAdmin(role: string): boolean {
-  return role === "admin";
+  return role.includes("admin");
+  return false;
 }
`;

const PULL_CONTEXT = {
  owner: "acme",
  repo: "sonde",
  number: 42,
  title: "Loosen admin check",
  description: "",
  isDraft: false,
  headSha: "abc123def456",
  baseSha: "base000",
};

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

describe("review pipeline integration", () => {
  it("fetches a PR diff, runs routed specialized agents + judge, drops low-confidence and out-of-diff findings, and posts inline comments", async () => {
    let postedBody: unknown = null;

    server.use(
      http.get("https://api.github.com/repos/acme/sonde/pulls/42", ({ request }) => {
        const accept = request.headers.get("accept") ?? "";
        if (accept.includes("diff")) {
          return new HttpResponse(SAMPLE_DIFF, {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        return HttpResponse.json({
          title: "Loosen admin check",
          body: "Checks role substring",
          draft: false,
          head: { sha: "abc123def456" },
          base: { sha: "base000" },
        });
      }),
      http.post("https://api.github.com/repos/acme/sonde/pulls/42/reviews", async ({ request }) => {
        postedBody = await request.json();
        return HttpResponse.json({ id: 99 }, { status: 200 });
      }),
    );

    const githubClient = createGitHubClient("ghs_fake_token");
    const { context, files } = await githubClient.fetchPullRequest("acme", "sonde", 42);
    expect(context.baseSha).toBe("base000");

    const reviewerProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/auth.ts",
              line: 2,
              severity: "high",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Loose role check",
              body: "Substring check matches unintended roles.",
            },
            {
              file: "src/auth.ts",
              line: 3,
              severity: "low",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Refuted low-confidence nit",
              body: "Judge will score below threshold.",
            },
            {
              file: "src/nonexistent.ts",
              line: 1,
              severity: "low",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Hallucinated file",
              body: "Dropped before judging.",
            },
          ],
        },
        inputTokens: 200,
        outputTokens: 60,
      },
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/auth.ts",
              line: 2,
              severity: "critical",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Auth bypass via substring match",
              body: 'Use strict equality (`role === "admin"`) instead of `includes`.',
            },
          ],
        },
        inputTokens: 120,
        outputTokens: 25,
      },
    ]);

    const judgeProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            {
              index: 0,
              score: 90,
              reason: "Clear authorization bypass.",
              suggestionIsCorrect: false,
              duplicateOf: null,
            },
            { index: 1, score: 40, reason: "False positive.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
        inputTokens: 210,
        outputTokens: 55,
      },
    ]);

    const [agentPrompts, judgePrompt] = await Promise.all([loadAgentPrompts(), loadPrompt("judge")]);
    const result = await reviewPullRequest({
      provider: reviewerProvider,
      judgeProvider,
      review: {
        title: context.title,
        description: context.description,
        files,
      },
      agentPrompts,
      judgePrompt,
      minConfidence: 70,
      maxComments: 10,
    });

    const comments = anchorFindings(files, result.findings).map(({ anchor, finding }) => ({
      ...anchor,
      body: finding.title,
    }));
    await githubClient.postReview(context, { body: "Summary", comments });

    expect(result.findings[0]?.confidence).toBe(98);
    expect(result.usage).toEqual({ inputTokens: 530, outputTokens: 140 });
    expect(postedBody).toEqual({
      commit_id: "abc123def456",
      event: "COMMENT",
      body: "Summary",
      comments: [
        {
          path: "src/auth.ts",
          line: 2,
          side: "RIGHT",
          body: "Auth bypass via substring match",
        },
      ],
    });
  });

  it("still posts findings when one specialized agent fails while another succeeds", async () => {
    let postedBody: unknown = null;

    server.use(
      http.get("https://api.github.com/repos/acme/sonde/pulls/43", ({ request }) => {
        const accept = request.headers.get("accept") ?? "";
        if (accept.includes("diff")) {
          return new HttpResponse(SAMPLE_DIFF, { status: 200 });
        }
        return HttpResponse.json({
          title: "Loosen admin check",
          body: "",
          draft: false,
          head: { sha: "def789" },
          base: { sha: "base789" },
        });
      }),
      http.post("https://api.github.com/repos/acme/sonde/pulls/43/reviews", async ({ request }) => {
        postedBody = await request.json();
        return HttpResponse.json({ id: 100 }, { status: 200 });
      }),
    );

    const githubClient = createGitHubClient("ghs_fake_token");
    const { context, files } = await githubClient.fetchPullRequest("acme", "sonde", 43);

    const reviewerProvider = new FakeLlmProvider([
      { kind: "error", error: new ProviderError("Backend agent 503") },
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/auth.ts",
              line: 2,
              severity: "critical",
              category: "logic",
              endLine: null,
              suggestion: null,
              title: "Auth bypass",
              body: "Use strict equality.",
            },
          ],
        },
        inputTokens: 100,
        outputTokens: 30,
      },
    ]);

    const judgeProvider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [{ index: 0, score: 92, reason: "Confirmed.", suggestionIsCorrect: false, duplicateOf: null }],
        },
        inputTokens: 90,
        outputTokens: 20,
      },
    ]);

    const [agentPrompts, judgePrompt] = await Promise.all([loadAgentPrompts(), loadPrompt("judge")]);
    const result = await reviewPullRequest({
      provider: reviewerProvider,
      judgeProvider,
      review: { title: context.title, description: context.description, files },
      agentPrompts,
      judgePrompt,
    });

    const comments = anchorFindings(files, result.findings).map(({ anchor, finding }) => ({
      ...anchor,
      body: finding.title,
    }));
    await githubClient.postReview(context, { body: "Summary", comments });

    expect(result.agentFailures).toHaveLength(1);
    expect(result.agentFailures[0]?.role).toBe("backend");
    expect(postedBody).toEqual({
      commit_id: "def789",
      event: "COMMENT",
      body: "Summary",
      comments: [
        {
          path: "src/auth.ts",
          line: 2,
          side: "RIGHT",
          body: "Auth bypass",
        },
      ],
    });
  });

  it("reads only Sonde's own review threads and reviews, across pages", async () => {
    const thread = (path: string, viewerDidAuthor: boolean) => ({
      path,
      startLine: null,
      line: 4,
      isOutdated: false,
      comments: { nodes: [{ viewerDidAuthor, body: `About ${path}` }] },
    });
    const pages = [[thread("src/a.ts", true), thread("src/spoofed.ts", false)], [thread("src/b.ts", true)]];
    server.use(
      http.post("https://api.github.com/graphql", async ({ request }) => {
        const isLastPage = (await request.text()).includes('"cursor":"next"');
        const pullRequest = {
          reviews: {
            nodes: [
              { viewerDidAuthor: true, body: "Mine" },
              { viewerDidAuthor: false, body: "Theirs" },
            ],
          },
          reviewThreads: {
            nodes: pages[isLastPage ? 1 : 0],
            pageInfo: { hasNextPage: !isLastPage, endCursor: isLastPage ? null : "next" },
          },
        };
        return HttpResponse.json({ data: { repository: { pullRequest } } });
      }),
    );

    const ownReviews = await createGitHubClient("ghs_fake_token").fetchOwnReviews(PULL_CONTEXT);

    expect(ownReviews.reviewBodies).toEqual(["Mine"]);
    expect(ownReviews.threads).toEqual([
      { path: "src/a.ts", startLine: null, line: 4, isOutdated: false, body: "About src/a.ts" },
      { path: "src/b.ts", startLine: null, line: 4, isOutdated: false, body: "About src/b.ts" },
    ]);
  });

  it("throws GitHubError with HTTP status when GitHub rejects the request", async () => {
    server.use(
      http.get("https://api.github.com/repos/acme/sonde/pulls/99", () => {
        return HttpResponse.json({ message: "Resource not accessible by integration" }, { status: 403 });
      }),
    );

    const githubClient = createGitHubClient("ghs_bad_token");

    await expect(githubClient.fetchPullRequest("acme", "sonde", 99)).rejects.toMatchObject({
      name: "GitHubError",
      code: "GITHUB_ERROR",
      status: 403,
    });

    await expect(githubClient.fetchPullRequest("acme", "sonde", 99)).rejects.toBeInstanceOf(GitHubError);
  });

  it("aborts GitHub fetchPullRequest immediately when AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    const githubClient = createGitHubClient("ghs_fake_token");

    await expect(githubClient.fetchPullRequest("acme", "sonde", 42, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
