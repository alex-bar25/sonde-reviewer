import { access } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { resolve } from "node:path";
import { execa } from "execa";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT_DIR = process.cwd();
const CLI_PATH = resolve(ROOT_DIR, "dist/cli.js");
const ACTION_PATH = resolve(ROOT_DIR, "dist/action.js");
const APP_PATH = resolve(ROOT_DIR, "dist/app.js");

async function ensureBuiltBundles(): Promise<void> {
  try {
    await Promise.all([access(CLI_PATH), access(ACTION_PATH), access(APP_PATH)]);
  } catch {
    await execa(process.execPath, [resolve(ROOT_DIR, "scripts/build.mjs")], { cwd: ROOT_DIR });
  }
}

describe("built bundle e2e", () => {
  beforeAll(async () => {
    await ensureBuiltBundles();
  });

  it("lists the eval command in the built CLI help", async () => {
    const result = await execa(CLI_PATH, ["--help"], { cwd: ROOT_DIR });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("eval");
  });

  it("loads the bundled GitHub Action ESM module without running on import", async () => {
    const result = await execa(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { runAction } from ${JSON.stringify(ACTION_PATH)}; process.stdout.write(typeof runAction);`,
      ],
      { cwd: ROOT_DIR },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("function");
  });

  it("runs the built app entry point cleanly", async () => {
    const result = await execa(process.execPath, [APP_PATH], { cwd: ROOT_DIR });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("sonde-app");
  });
});

interface RecordedRequest {
  readonly authorization: string | undefined;
  readonly model: unknown;
  readonly hasCodebaseContext: boolean;
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  request.setEncoding("utf8");
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
  }
  return JSON.parse(body);
}

function chatCompletion(content: string) {
  return {
    id: "chatcmpl-fake",
    object: "chat.completion",
    created: 0,
    model: "fake-model",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

describe("sonde eval e2e", () => {
  const requests: RecordedRequest[] = [];
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    await ensureBuiltBundles();
    server = createServer((request, response) => {
      void readJsonBody(request).then((body) => {
        const model = typeof body === "object" && body !== null && "model" in body ? body.model : undefined;
        requests.push({
          authorization: request.headers.authorization,
          model,
          hasCodebaseContext: JSON.stringify(body).includes("</codebase_context>"),
        });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(chatCompletion(JSON.stringify({ findings: [] }))));
      });
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Fake LLM server did not bind to a TCP port");
    }
    const { port } = address;
    baseUrl = `http://127.0.0.1:${String(port)}/v1`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) =>
      server.close(() => {
        resolveClose();
      }),
    );
  });

  it("fails with a clear error when SONDE_API_KEY is not set", async () => {
    const result = await execa(
      CLI_PATH,
      ["eval", "--provider", "openai-compatible", "--model", "fake-model", "--base-url", baseUrl],
      { cwd: ROOT_DIR, extendEnv: false, env: { PATH: process.env["PATH"] ?? "" }, reject: false },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("SONDE_API_KEY");
  });

  it("runs every committed fixture against the configured provider and prints the report", async () => {
    const result = await execa(
      CLI_PATH,
      ["eval", "--provider", "openai-compatible", "--model", "fake-model", "--base-url", baseUrl],
      { cwd: ROOT_DIR, extendEnv: false, env: { PATH: process.env["PATH"] ?? "", SONDE_API_KEY: "test-key" } },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("01-sql-injection: tp=0 fp=0 fn=1 (expected=1, actual=0)");
    expect(result.stdout).toContain("05-clean-refactor: tp=0 fp=0 fn=0 (expected=0, actual=0)");
    expect(result.stdout).toContain("Recall: 0.0%");
    expect(requests).toHaveLength(20);
    expect(requests.filter((entry) => entry.hasCodebaseContext)).toHaveLength(8);
    expect(requests.every((entry) => entry.authorization === "Bearer test-key" && entry.model === "fake-model")).toBe(
      true,
    );
  });
});
