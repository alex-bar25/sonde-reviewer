import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ReviewInput } from "../../core/types.js";
import { parseGitleaksOutput, runGitleaks } from "./gitleaks.js";

describe("parseGitleaksOutput", () => {
  it("parses gitleaks JSON findings as critical and never leaks raw secret values in title or body", () => {
    const rawSecret = "fake-pat-1";
    const raw = JSON.stringify([
      {
        RuleID: "github-pat",
        Description: "GitHub Personal Access Token",
        File: "/repo/src/config.ts",
        StartLine: 9,
        Secret: rawSecret,
        Match: `token = "${rawSecret}"`,
      },
    ]);

    const parsed = parseGitleaksOutput(raw, "/repo");

    expect(parsed.findings).toEqual([
      {
        tool: "gitleaks",
        ruleId: "github-pat",
        finding: {
          file: "src/config.ts",
          line: 9,
          severity: "critical",
          category: "security",
          endLine: null,
          suggestion: null,
          title: "Potential secret detected (github-pat)",
          body: "GitHub Personal Access Token. Remove this secret from the diff and rotate the exposed credential.",
        },
      },
    ]);
    expect(parsed.findings[0]?.finding.title).not.toContain(rawSecret);
    expect(parsed.findings[0]?.finding.body).not.toContain(rawSecret);
    expect(parsed.detectedSecrets).toEqual([rawSecret]);
  });

  it("does not double the period when the rule description already ends with one", () => {
    const raw = JSON.stringify([
      { RuleID: "github-pat", Description: "Uncovered a GitHub token.", File: "a.ts", StartLine: 1 },
    ]);

    expect(parseGitleaksOutput(raw).findings[0]?.finding.body).toBe(
      "Uncovered a GitHub token. Remove this secret from the diff and rotate the exposed credential.",
    );
  });

  it("returns empty findings for an empty or null report, but rejects missing output", () => {
    expect(() => parseGitleaksOutput("")).toThrow(SyntaxError);
    expect(parseGitleaksOutput("null")).toEqual({ findings: [], detectedSecrets: [] });
    expect(parseGitleaksOutput("[]")).toEqual({ findings: [], detectedSecrets: [] });
  });
});

const EMPTY_REVIEW: ReviewInput = { title: "", description: "", files: [] };

describe("runGitleaks", () => {
  it("degrades gracefully when the gitleaks binary is missing on PATH", async () => {
    const result = await runGitleaks({
      review: EMPTY_REVIEW,
      binary: "sonde-nonexistent-gitleaks-binary-xyz",
    });

    expect(result.tool).toBe("gitleaks");
    expect(result.status).toBe("unavailable");
    expect(result.value.findings).toEqual([]);
    expect(result.value.detectedSecrets).toEqual([]);
  });

  it("treats its leak exit code with valid JSON report as findings detected without --redact so secrets can be scrubbed in memory", async () => {
    let capturedArgs: readonly string[] = [];
    const result = await runGitleaks({
      review: EMPTY_REVIEW,
      exec: (_binary, args) => {
        capturedArgs = args;
        return Promise.resolve({
          exitCode: 2,
          stdout: JSON.stringify([
            {
              RuleID: "aws-access-token",
              Description: "AWS Access Key",
              File: ".env",
              StartLine: 2,
              Secret: "fake-key-2",
            },
          ]),
          stderr: "",
          timedOut: false,
          notFound: false,
        });
      },
    });

    expect(capturedArgs).toEqual(expect.arrayContaining(["--exit-code", "2"]));
    expect(capturedArgs).not.toContain("--redact");
    expect(result.status).toBe("ok");
    expect(result.value.findings).toHaveLength(1);
    expect(result.value.findings[0]?.finding.file).toBe(".env");
    expect(result.value.detectedSecrets).toEqual(["fake-key-2"]);
  });

  it("scans a private copy with trusted rules, ignores inline allow comments, and cleans up", async () => {
    let scanDir = "";
    let capturedArgs: readonly string[] = [];
    await runGitleaks({
      review: EMPTY_REVIEW,
      exec: (_binary, args, options) => {
        scanDir = options.cwd;
        capturedArgs = args;
        return Promise.resolve({ exitCode: 0, stdout: "[]", stderr: "", timedOut: false, notFound: false });
      },
    });

    const root = path.dirname(scanDir);
    expect(capturedArgs).toEqual(
      expect.arrayContaining(["--ignore-gitleaks-allow", "--config", path.join(root, "gitleaks.toml")]),
    );
    expect(existsSync(root)).toBe(false);
  });

  it("reports a secret under the real path when the file had to be scanned under another name", async () => {
    const realPath = `src/${"a".repeat(300)}.ts`;
    const line = { type: "add", content: "token", oldLine: null, newLine: 1 } as const;
    const result = await runGitleaks({
      review: {
        ...EMPTY_REVIEW,
        files: [
          {
            path: realPath,
            previousPath: null,
            status: "added",
            hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: [line] }],
          },
        ],
      },
      exec: (_binary, _args, options) => {
        const scanned = readdirSync(options.cwd, { recursive: true, encoding: "utf8" }).find((file) =>
          file.endsWith(".txt"),
        );
        const report = [{ RuleID: "api-key", Description: "API key", File: scanned, StartLine: 1, Secret: "fake-5" }];
        return Promise.resolve({
          exitCode: 2,
          stdout: JSON.stringify(report),
          stderr: "",
          timedOut: false,
          notFound: false,
        });
      },
    });

    expect(result.value.findings.map(({ finding }) => finding.file)).toEqual([realPath]);
  });

  it.each([
    { reason: "fails with exit code 1", exitCode: 1, stderr: "unable to load gitleaks config" },
    { reason: "succeeds without writing a report", exitCode: 0, stderr: "" },
  ])("reports an error, not a clean scan, when gitleaks $reason", async ({ exitCode, stderr }) => {
    const result = await runGitleaks({
      review: EMPTY_REVIEW,
      exec: () => Promise.resolve({ exitCode, stdout: "", stderr, timedOut: false, notFound: false }),
    });

    expect(result.status).toBe("error");
  });

  it("reports a partial scan as an error but keeps the secrets it found", async () => {
    const report = [{ RuleID: "api-key", Description: "API key", File: "a.ts", StartLine: 1, Secret: "fake-part-4" }];
    const result = await runGitleaks({
      review: EMPTY_REVIEW,
      exec: () =>
        Promise.resolve({
          exitCode: 1,
          stdout: JSON.stringify(report),
          stderr: "partial scan completed",
          timedOut: false,
          notFound: false,
        }),
    });

    expect(result.status).toBe("error");
    expect(result.value.detectedSecrets).toEqual(["fake-part-4"]);
    expect(result.value.findings).toHaveLength(1);
  });

  it("never leaks raw stdout content in error notes when gitleaks JSON parsing fails", async () => {
    const rawSecret = "fake-val-3";
    const result = await runGitleaks({
      review: EMPTY_REVIEW,
      exec: () =>
        Promise.resolve({
          exitCode: 2,
          stdout: `malformed ${rawSecret}`,
          stderr: "",
          timedOut: false,
          notFound: false,
        }),
    });

    expect(result.status).toBe("error");
    expect(result.note).toBe("Failed to parse gitleaks JSON output");
    expect(result.note).not.toContain(rawSecret);
  });
});
