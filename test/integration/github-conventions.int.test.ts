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

const CONTENTS_URL = /^https:\/\/api\.github\.com\/repos\/acme\/sonde\/contents(\/.*)?$/;

interface ContentsRequest {
  readonly path: string;
  readonly ref: string | null;
  readonly raw: boolean;
}

function readContentsRequest(request: Request): ContentsRequest {
  const url = new URL(request.url);
  const path = decodeURIComponent(url.pathname.replace("/repos/acme/sonde/contents", "").replace(/^\//, ""));
  return {
    path,
    ref: url.searchParams.get("ref"),
    raw: (request.headers.get("accept") ?? "").includes("raw"),
  };
}

const ROOT_LISTING = [
  { name: "AGENTS.md", path: "AGENTS.md", type: "file" },
  { name: "eslint.config.mjs", path: "eslint.config.mjs", type: "file" },
  { name: "README.md", path: "README.md", type: "file" },
  { name: "src", path: "src", type: "dir" },
];

const RAW_FILES: Readonly<Record<string, string>> = {
  "AGENTS.md": "Use parameterized queries.",
  "eslint.config.mjs": "export default [];",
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

describe("fetchConventionFiles", () => {
  it("reads requested convention files from the base commit as raw text and skips files that do not exist", async () => {
    const requests: ContentsRequest[] = [];
    server.use(
      http.get(CONTENTS_URL, ({ request }) => {
        const contentsRequest = readContentsRequest(request);
        requests.push(contentsRequest);
        if (contentsRequest.path === "") {
          return HttpResponse.json(ROOT_LISTING);
        }
        const content = RAW_FILES[contentsRequest.path];
        if (content === undefined || !contentsRequest.raw) {
          return HttpResponse.json({ message: "Not Found" }, { status: 404 });
        }
        return new HttpResponse(content, { status: 200, headers: { "content-type": "text/plain" } });
      }),
    );

    const client = createGitHubClient("ghs_fake_token");
    const files = await client.fetchConventionFiles(CONTEXT, ["eslint.config.mjs", ".prettierrc", "AGENTS.md"]);

    expect(files).toEqual([
      { path: "eslint.config.mjs", content: "export default [];" },
      { path: "AGENTS.md", content: "Use parameterized queries." },
    ]);
    expect(requests.map((entry) => entry.path).toSorted()).toEqual(["", "AGENTS.md", "eslint.config.mjs"]);
    expect(requests.every((entry) => entry.ref === "base123")).toBe(true);
  });

  it("returns no files without downloading anything when none of the requested paths exist", async () => {
    const requests: ContentsRequest[] = [];
    server.use(
      http.get(CONTENTS_URL, ({ request }) => {
        requests.push(readContentsRequest(request));
        return HttpResponse.json([{ name: "src", path: "src", type: "dir" }]);
      }),
    );

    const client = createGitHubClient("ghs_fake_token");

    await expect(client.fetchConventionFiles(CONTEXT, ["AGENTS.md"])).resolves.toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it("throws GitHubError with the HTTP status when GitHub rejects the request", async () => {
    server.use(
      http.get(CONTENTS_URL, () => {
        return HttpResponse.json({ message: "Resource not accessible by integration" }, { status: 403 });
      }),
    );

    const client = createGitHubClient("ghs_bad_token");
    const result = client.fetchConventionFiles(CONTEXT, ["AGENTS.md"]);

    await expect(result).rejects.toBeInstanceOf(GitHubError);
    await expect(result).rejects.toMatchObject({ status: 403 });
  });
});
