import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GitHubError } from "../../src/core/errors.js";
import { anchorFindings } from "../../src/github/anchor.js";
import { createGitHubClient } from "../../src/github/client.js";
import { runReviewAgent } from "../../src/review/agent.js";
import { loadPrompt } from "../../src/review/prompt.js";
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

describe("minimal review pipeline integration", () => {
  it("fetches a PR diff, runs the agent, filters out-of-diff findings, and posts inline comments", async () => {
    let postedBody: unknown = null;

    server.use(
      http.get(
        "https://api.github.com/repos/acme/sonde/pulls/42",
        ({ request }) => {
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
          });
        },
      ),
      http.post(
        "https://api.github.com/repos/acme/sonde/pulls/42/reviews",
        async ({ request }) => {
          postedBody = await request.json();
          return HttpResponse.json({ id: 99 }, { status: 200 });
        },
      ),
    );

    const githubClient = createGitHubClient("ghs_fake_token");
    const { context, files } = await githubClient.fetchPullRequest(
      "acme",
      "sonde",
      42,
    );

    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          findings: [
            {
              file: "src/auth.ts",
              line: 2,
              severity: "critical",
              title: "Auth bypass via substring match",
              body: 'Use strict equality (`role === "admin"`) instead of `includes`.',
            },
            {
              file: "src/nonexistent.ts",
              line: 1,
              severity: "low",
              title: "Hallucinated file",
              body: "Should be dropped by anchoring.",
            },
            {
              file: "src/auth.ts",
              line: 99,
              severity: "medium",
              title: "Out of hunk line",
              body: "Should also be dropped.",
            },
          ],
        },
        inputTokens: 320,
        outputTokens: 85,
      },
    ]);

    const systemPrompt = await loadPrompt("reviewer");
    const result = await runReviewAgent({
      provider,
      review: {
        title: context.title,
        description: context.description,
        files,
      },
      systemPrompt,
    });

    const comments = anchorFindings(files, result.findings);
    await githubClient.postInlineComments(context, comments);

    expect(postedBody).toEqual({
      commit_id: "abc123def456",
      event: "COMMENT",
      comments: [
        {
          path: "src/auth.ts",
          line: 2,
          side: "RIGHT",
          body: '**[CRITICAL] Auth bypass via substring match**\n\nUse strict equality (`role === "admin"`) instead of `includes`.',
        },
      ],
    });
  });

  it("does not call GitHub createReview when no comments survive anchoring", async () => {
    let reviewPosted = false;

    server.use(
      http.get(
        "https://api.github.com/repos/acme/sonde/pulls/7",
        ({ request }) => {
          const accept = request.headers.get("accept") ?? "";
          if (accept.includes("diff")) {
            return new HttpResponse("", { status: 200 });
          }
          return HttpResponse.json({
            title: "Empty diff",
            body: null,
            draft: false,
            head: { sha: "000111" },
          });
        },
      ),
      http.post(
        "https://api.github.com/repos/acme/sonde/pulls/7/reviews",
        () => {
          reviewPosted = true;
          return HttpResponse.json({ id: 1 }, { status: 200 });
        },
      ),
    );

    const githubClient = createGitHubClient("ghs_fake_token");
    const { context, files } = await githubClient.fetchPullRequest(
      "acme",
      "sonde",
      7,
    );

    const provider = new FakeLlmProvider([]);
    const systemPrompt = await loadPrompt("reviewer");
    const result = await runReviewAgent({
      provider,
      review: {
        title: context.title,
        description: context.description,
        files,
      },
      systemPrompt,
    });

    const comments = anchorFindings(files, result.findings);
    await githubClient.postInlineComments(context, comments);

    expect(reviewPosted).toBe(false);
    expect(provider.calls).toHaveLength(0);
  });

  it("throws GitHubError with HTTP status when GitHub rejects the request", async () => {
    server.use(
      http.get("https://api.github.com/repos/acme/sonde/pulls/99", () => {
        return HttpResponse.json(
          { message: "Resource not accessible by integration" },
          { status: 403 },
        );
      }),
    );

    const githubClient = createGitHubClient("ghs_bad_token");

    await expect(
      githubClient.fetchPullRequest("acme", "sonde", 99),
    ).rejects.toMatchObject({
      name: "GitHubError",
      code: "GITHUB_ERROR",
      status: 403,
    });

    await expect(
      githubClient.fetchPullRequest("acme", "sonde", 99),
    ).rejects.toBeInstanceOf(GitHubError);
  });
});
