import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execa } from "execa";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const PULL_URL = "https://api.github.com/repos/acme/shop/pulls/7";
const RETRY_SOURCE = "export function scheduleRetry(seconds: number): number {\n  return seconds * 1000;\n}\n";
const RAW_DIFF = `diff --git a/src/retry.ts b/src/retry.ts
index 1111111..2222222 100644
--- a/src/retry.ts
+++ b/src/retry.ts
@@ -1,3 +1,3 @@
 export function scheduleRetry(seconds: number): number {
-  return seconds;
+  return seconds * 1000;
 }
`;

let workDir: string;
let isDraft = false;
let llmRequests: string[] = [];
let malformedAgentAnswers = 0;
interface PostedReview {
  readonly body: string;
  readonly comments: readonly { readonly path: string; readonly line: number; readonly body: string }[];
}

let postedReviews: PostedReview[] = [];
let runAction: () => Promise<void>;

function llmAnswer(requestBody: string): unknown {
  if (requestBody.includes("adversarial code review judge")) {
    return {
      verdicts: [
        {
          index: 0,
          score: 92,
          reason: "The caller passes milliseconds.",
          suggestionIsCorrect: true,
          duplicateOf: null,
        },
      ],
    };
  }
  if (malformedAgentAnswers > 0) {
    malformedAgentAnswers -= 1;
    return { findings: "not a list" };
  }
  const finding = {
    file: "src/retry.ts",
    line: 2,
    severity: "high",
    category: "logic",
    endLine: null,
    suggestion: "  return seconds;",
    title: "Unit change",
    body: "Callers pass ms.",
  };
  return { findings: [finding] };
}

const server = setupServer(
  http.get(PULL_URL, ({ request }) =>
    request.headers.get("accept")?.includes("diff") === true
      ? HttpResponse.text(RAW_DIFF)
      : HttpResponse.json({
          title: "Use seconds",
          body: null,
          draft: isDraft,
          head: { sha: "headsha" },
          base: { sha: "basesha" },
        }),
  ),
  http.get("https://api.github.com/repos/acme/shop/contents", () =>
    HttpResponse.json([
      { name: "AGENTS.md", type: "file" },
      { name: ".gitleaks.toml", type: "file" },
    ]),
  ),
  http.get("https://api.github.com/repos/acme/shop/contents/AGENTS.md", () =>
    HttpResponse.text("Delays are in milliseconds."),
  ),
  http.get("https://api.github.com/repos/acme/shop/contents/.gitleaks.toml", ({ request }) =>
    HttpResponse.text(`title = "rules at ${new URL(request.url).searchParams.get("ref") ?? "head"}"`),
  ),
  http.get("https://api.github.com/repos/acme/shop/pulls", () => HttpResponse.json([])),
  http.get("https://api.github.com/repos/acme/shop/pulls/comments", () => HttpResponse.json([])),
  http.post("https://api.github.com/graphql", () => {
    const threads = postedReviews.flatMap((review) =>
      review.comments.map(({ path: filePath, line, body }) => ({
        path: filePath,
        startLine: null,
        line,
        isOutdated: false,
        comments: { nodes: [{ viewerDidAuthor: true, body }] },
      })),
    );
    const pullRequest = {
      reviews: { nodes: postedReviews.map(({ body }) => ({ viewerDidAuthor: true, body })) },
      reviewThreads: { nodes: threads, pageInfo: { hasNextPage: false, endCursor: null } },
    };
    return HttpResponse.json({ data: { repository: { pullRequest } } });
  }),
  http.post(`${PULL_URL}/reviews`, async ({ request }) => {
    postedReviews.push((await request.json()) as PostedReview);
    return HttpResponse.json({ id: 1 });
  }),
  http.post("https://llm.test/v1/chat/completions", async ({ request }) => {
    const body = await request.text();
    llmRequests.push(body);
    return HttpResponse.json({
      id: "c1",
      object: "chat.completion",
      created: 0,
      model: "test-model",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: JSON.stringify(llmAnswer(body)) },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
  }),
);

async function writeWorkFile(relativePath: string, content: string): Promise<string> {
  const target = path.join(workDir, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
  return target;
}

async function writeFakeTool(relativePath: string, script: string): Promise<void> {
  await chmod(await writeWorkFile(relativePath, `#!/bin/sh\n${script}\n`), 0o755);
}

beforeAll(async () => {
  server.listen({ onUnhandledFrame: "error" });
  workDir = await mkdtemp(path.join(tmpdir(), "sonde-action-"));

  const repoDir = path.join(workDir, "repo");
  await writeWorkFile("repo/src/retry.ts", RETRY_SOURCE);
  await writeWorkFile("repo/src/jobs.ts", 'import { scheduleRetry } from "./retry";\nscheduleRetry(5000);\n');
  await execa("git", ["init", "--quiet"], { cwd: repoDir });
  vi.spyOn(process, "cwd").mockReturnValue(repoDir);

  await writeFakeTool(
    `cache/gitleaks/8.30.1/${process.arch}/gitleaks`,
    `cp ../gitleaks.toml '${workDir}/used-rules.toml'; echo '[]'`,
  );
  await writeWorkFile(`cache/gitleaks/8.30.1/${process.arch}.complete`, "");
  await writeFakeTool("bin/semgrep", `echo '{"results":[]}'`);

  vi.stubEnv("PATH", `${path.join(workDir, "bin")}${path.delimiter}${process.env["PATH"] ?? ""}`);
  vi.stubEnv("RUNNER_TOOL_CACHE", path.join(workDir, "cache"));
  vi.stubEnv("GITHUB_REPOSITORY", "acme/shop");
  vi.stubEnv("GITHUB_EVENT_PATH", await writeWorkFile("event.json", '{"pull_request":{"number":7}}'));
  vi.stubEnv("INPUT_GITHUB-TOKEN", "fake-token");
  vi.stubEnv("INPUT_PROVIDER", "openai-compatible");
  vi.stubEnv("INPUT_MODEL", "test-model");
  vi.stubEnv("INPUT_API-KEY", "fake-key");
  vi.stubEnv("INPUT_BASE-URL", "https://llm.test/v1");
  ({ runAction } = await import("../../src/action/run.js"));
});

afterEach(() => {
  isDraft = false;
  llmRequests = [];
  malformedAgentAnswers = 0;
  postedReviews = [];
});

afterAll(async () => {
  server.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(workDir, { recursive: true, force: true });
});

describe("runAction", () => {
  it("reviews the pull request with conventions and codebase context, then posts the finding", async () => {
    await runAction();

    expect(llmRequests).toHaveLength(3);
    expect(llmRequests.filter((body) => body.includes('"type":"json_schema"'))).toHaveLength(3);
    expect(llmRequests.filter((body) => /"(exclusiveMinimum|maximum|minLength)"/.test(body))).toEqual([]);
    expect(llmRequests.filter((body) => body.includes("Delays are in milliseconds."))).toHaveLength(3);
    expect(llmRequests.filter((body) => body.includes("scheduleRetry(5000)"))).toHaveLength(3);
    expect(postedReviews).toHaveLength(1);
    expect(postedReviews[0]).toMatchObject({
      commit_id: "headsha",
      event: "COMMENT",
      comments: [{ path: "src/retry.ts", line: 2, side: "RIGHT" }],
    });
    expect(postedReviews[0]?.body).toContain("**Actionable comments posted: 1**");
    expect(postedReviews[0]?.comments[0]?.body).toContain("```suggestion\n  return seconds;\n```");
  });

  it("stays quiet on the next run when it finds the same problem again", async () => {
    await runAction();
    await runAction();

    expect(llmRequests).toHaveLength(6);
    expect(postedReviews).toHaveLength(1);
  }, 20_000);

  it("says the review is incomplete when an agent fails on a later run with nothing new to post", async () => {
    await runAction();
    malformedAgentAnswers = 1;
    await runAction();

    expect(postedReviews).toHaveLength(2);
    expect(postedReviews[1]?.comments).toEqual([]);
    expect(postedReviews[1]?.body).toContain("This review is incomplete.");
  }, 20_000);

  it("posts a caution and fails without calling the model when the secret scan breaks", async () => {
    const gitleaks = `cache/gitleaks/8.30.1/${process.arch}/gitleaks`;
    const workingScript = await readFile(path.join(workDir, gitleaks), "utf8");
    await writeFakeTool(gitleaks, "echo broken >&2; exit 1");

    await expect(runAction()).rejects.toThrow("the secret scan did not finish");

    expect(llmRequests).toEqual([]);
    expect(postedReviews).toHaveLength(1);
    expect(postedReviews[0]?.body).toContain("**Review stopped.**");
    expect(postedReviews[0]?.body).not.toContain("broken");
    await writeWorkFile(gitleaks, workingScript);
  });

  it("keeps text from the PR from reaching the log as a GitHub command", async () => {
    const semgrep = path.join(workDir, "bin/semgrep");
    const workingScript = await readFile(semgrep, "utf8");
    await writeFakeTool(
      "bin/semgrep",
      "printf 'bad file a\\n::add-mask::evil-1\\r::add-mask::evil-2 ##[add-mask]evil-3' >&2; exit 2",
    );
    const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);

    await runAction();

    const logged = output.mock.calls.map(([chunk]) => String(chunk)).join("");
    output.mockRestore();
    await writeWorkFile("bin/semgrep", workingScript);
    expect(logged).toContain("bad file a ::add-mask::evil-1 ::add-mask::evil-2 ## [add-mask]evil-3");
    expect(logged).not.toMatch(/[\r\n]::add-mask::evil|##\[add-mask\]evil/);
  });

  it("scans for secrets with the gitleaks rules from the base commit", async () => {
    await runAction();

    expect(await readFile(path.join(workDir, "used-rules.toml"), "utf8")).toBe('title = "rules at basesha"');
  });

  it("skips draft pull requests without calling the model or posting", async () => {
    isDraft = true;

    await runAction();

    expect(llmRequests).toEqual([]);
    expect(postedReviews).toEqual([]);
  });

  it("rejects thresholds outside 0 to 100", async () => {
    vi.stubEnv("INPUT_MIN-CONFIDENCE", "101");

    await expect(runAction()).rejects.toThrow("Invalid min-confidence or max-comments action input");

    vi.stubEnv("INPUT_MIN-CONFIDENCE", "");
  });
});
