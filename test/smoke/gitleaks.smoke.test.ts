import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installGitleaks } from "../../src/action/gitleaks.js";
import type { DiffFile, ReviewInput } from "../../src/core/types.js";
import { createSecretRedactor, REDACTED } from "../../src/review/security/redact.js";
import { runStaticSecurityTools } from "../../src/review/security/runner.js";

const TOKEN = ["ghp", "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5"].join("_");

const GENERIC_KEY = ["e6810a92387d56df936a", "d34e17772d0a891b6b1c"].join("");

let workDir: string;
let binary: string | undefined;

function addedFile(filePath: string, lines: readonly string[]): DiffFile {
  return {
    path: filePath,
    previousPath: null,
    status: "added",
    hunks: [
      {
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: lines.length,
        lines: lines.map((content, index) => ({ type: "add", content, oldLine: null, newLine: index + 1 })),
      },
    ],
  };
}

function scan(review: Partial<ReviewInput>) {
  return runStaticSecurityTools({
    cwd: workDir,
    gitleaksBinary: binary,
    review: { title: "", description: "", files: [], ...review },
  });
}

beforeAll(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "sonde-smoke-"));
  vi.stubEnv("RUNNER_TEMP", path.join(workDir, "temp"));
  vi.stubEnv("RUNNER_TOOL_CACHE", path.join(workDir, "cache"));
  binary = (await installGitleaks()).binary;
}, 60_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(workDir, { recursive: true, force: true });
});

describe("pinned gitleaks release", () => {
  it("downloads, matches its checksum, and passes a clean diff", async () => {
    const output = await scan({ files: [addedFile("src/a.ts", ["export const a = 1;"])] });

    expect(output.toolReports.find((report) => report.tool === "gitleaks")?.status).toBe("ok");
    expect(output.detectedSecrets).toEqual([]);
  });

  it.each([
    { trick: "an inline allow comment", files: [addedFile("src/a.ts", [`const t = "${TOKEN}"; // gitleaks:allow`])] },
    {
      trick: "its own ignore file and config",
      files: [
        addedFile(".gitleaksignore", ["src/a.ts:github-pat:1"]),
        addedFile(".gitleaks.toml", ["[allowlist]", "paths = ['.*']"]),
        addedFile("src/a.ts", [`const t = "${TOKEN}";`]),
      ],
    },
    { trick: "a file name that the default rules skip", files: [addedFile("go.mod", [`// ${TOKEN}`])] },
    {
      trick: "a first line that looks like an archive",
      files: [addedFile("src/a.ts", ["BZh", `const t = "${TOKEN}";`])],
    },
    { trick: "a path outside the repository", files: [addedFile("../../a.ts", [`const t = "${TOKEN}";`])] },
  ])("still finds a token hidden with $trick", async ({ files }) => {
    expect((await scan({ files })).detectedSecrets).toEqual([TOKEN]);
  });

  it.each([
    { signature: "a leading archive signature", description: `BZh ${TOKEN}` },
    { signature: "a tar signature further in", description: `${"x".repeat(257)}ustar ${TOKEN}` },
    { signature: "a shifted tar signature", description: `${"x".repeat(256)}ustar ${TOKEN}` },
  ])("still finds a token in a description with $signature", async ({ description }) => {
    const files = [addedFile("src/a.ts", ["export const a = 1;"])];

    expect((await scan({ files, description })).detectedSecrets).toEqual([TOKEN]);
  });

  it("finds a private key in a diff so that its lines can be redacted", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const lines = privateKey.export({ type: "pkcs8", format: "pem" }).trim().split("\n");

    const { detectedSecrets } = await scan({ files: [addedFile("src/key.ts", lines)] });
    const redact = createSecretRedactor(detectedSecrets);

    const keyLines = lines.slice(1, -1).filter((line) => line.length === 64);
    expect(keyLines.length).toBeGreaterThan(20);
    expect(keyLines.map(redact).filter((line) => line !== REDACTED)).toEqual([]);
  });

  it("finds a generic key on the last line of text that also has an import", async () => {
    const line = `export const apiKey = "${GENERIC_KEY}";`;
    const importLine = 'import { db } from "./db";';
    const added = addedFile("src/a.ts", [importLine, line]);
    const removed: DiffFile = {
      path: "src/b.ts",
      previousPath: null,
      status: "modified",
      hunks: [
        {
          oldStart: 1,
          oldLines: 2,
          newStart: 1,
          newLines: 0,
          lines: [importLine, line].map((content, index) => ({
            type: "del",
            content,
            oldLine: index + 1,
            newLine: null,
          })),
        },
      ],
    };

    expect((await scan({ files: [added] })).detectedSecrets).toEqual([GENERIC_KEY]);
    expect((await scan({ files: [removed] })).detectedSecrets).toEqual([GENERIC_KEY]);
    expect((await scan({ files: [added] })).gitleaksFindings.map(({ finding }) => finding.line)).toEqual([2]);
  });

  it("finds a token in the description and in code outside the diff", async () => {
    const files = [addedFile("src/a.ts", ["export const a = 1;"])];
    const codebaseContext = [{ path: "src/b.ts", startLine: 1, content: `const t = "${TOKEN}";`, reason: "Calls a." }];

    expect((await scan({ files, description: `Token: ${TOKEN}` })).detectedSecrets).toEqual([TOKEN]);
    expect((await scan({ files, codebaseContext })).detectedSecrets).toEqual([TOKEN]);
  });
});
