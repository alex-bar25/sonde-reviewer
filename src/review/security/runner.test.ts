import { describe, expect, it } from "vitest";
import type { DiffFile } from "../../core/types.js";
import { createSecretRedactor, redactReviewInput, runStaticSecurityTools } from "./runner.js";

const SAMPLE_FILES: readonly DiffFile[] = [
  {
    path: "src/db.ts",
    previousPath: null,
    status: "modified",
    hunks: [
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 2,
        lines: [
          { type: "context", content: "export function query(id: string) {", oldLine: 1, newLine: 1 },
          { type: "add", content: "  return db.run(`SELECT * FROM t WHERE id = ${id}`);", oldLine: null, newLine: 2 },
        ],
      },
    ],
  },
  {
    path: ".env",
    previousPath: null,
    status: "added",
    hunks: [
      {
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: 1,
        lines: [{ type: "add", content: "API_KEY=fake-val-1", oldLine: null, newLine: 1 }],
      },
    ],
  },
  {
    path: "../../etc/passwd",
    previousPath: null,
    status: "modified",
    hunks: [
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: [{ type: "add", content: "root:x:0:0", oldLine: null, newLine: 1 }],
      },
    ],
  },
];

describe("createSecretRedactor", () => {
  it("replaces detected secrets longest-first without partial leaks", () => {
    const input = "Leaked key fake-val-long and shorter fake-val";
    expect(createSecretRedactor(["fake-val", "fake-val-long"])(input)).toBe(
      "Leaked key [REDACTED] and shorter [REDACTED]",
    );
  });

  it("ignores empty strings and leaves clean text untouched", () => {
    expect(createSecretRedactor(["", "missing"])("clean text")).toBe("clean text");
  });
});

describe("redactReviewInput", () => {
  it("redacts detected secrets inside repo convention files", () => {
    const redacted = redactReviewInput(
      {
        title: "Add config",
        description: "",
        files: [],
        conventions: [{ path: "AGENTS.md", content: "Deploy token ghp_fakeconventionsecret1 is shared" }],
      },
      createSecretRedactor(["ghp_fakeconventionsecret1"]),
    );

    expect(redacted.conventions).toEqual([{ path: "AGENTS.md", content: "Deploy token [REDACTED] is shared" }]);
  });

  it("redacts detected secrets inside past review comment examples", () => {
    const redacted = redactReviewInput(
      {
        title: "Add config",
        description: "",
        files: [],
        reviewExamples: [
          {
            path: "src/client.ts",
            diffHunk: "+const token = 'ghp_fakeexamplesecret1';",
            comment: "Never inline ghp_fakeexamplesecret1 here.",
          },
        ],
      },
      createSecretRedactor(["ghp_fakeexamplesecret1"]),
    );

    expect(redacted.reviewExamples).toEqual([
      { path: "src/client.ts", diffHunk: "+const token = '[REDACTED]';", comment: "Never inline [REDACTED] here." },
    ]);
  });

  it("redacts detected secrets inside codebase context snippets", () => {
    const redacted = redactReviewInput(
      {
        title: "T",
        description: "",
        files: [],
        codebaseContext: [
          {
            path: "src/client.ts",
            startLine: 4,
            content: "connect('ghp_fakeexamplesecret1');",
            reason: "Calls connect.",
          },
        ],
      },
      createSecretRedactor(["ghp_fakeexamplesecret1"]),
    );

    expect(redacted.codebaseContext).toEqual([
      { path: "src/client.ts", startLine: 4, content: "connect('[REDACTED]');", reason: "Calls connect." },
    ]);
  });
});

describe("runStaticSecurityTools", () => {
  it("runs semgrep and gitleaks in parallel, excludes secret files from semgrep, and filters results to diff lines only", async () => {
    let semgrepArgs: readonly string[] = [];
    const output = await runStaticSecurityTools({
      cwd: "/repo",
      files: SAMPLE_FILES,
      exec: (binary, args) => {
        if (binary === "semgrep") {
          semgrepArgs = args;
          return Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify({
              results: [
                {
                  check_id: "sql-injection",
                  path: "src/db.ts",
                  start: { line: 2 },
                  extra: { message: "SQL injection.", severity: "ERROR" },
                },
                {
                  check_id: "untouched-line",
                  path: "src/db.ts",
                  start: { line: 99 },
                  extra: { message: "Pre-existing issue outside diff.", severity: "WARNING" },
                },
              ],
            }),
            stderr: "",
            timedOut: false,
            notFound: false,
          });
        }
        return Promise.resolve({
          exitCode: 2,
          stdout: JSON.stringify([
            {
              RuleID: "generic-api-key",
              Description: "Generic API Key",
              File: ".env",
              StartLine: 1,
              Secret: "fake-val-1",
            },
          ]),
          stderr: "",
          timedOut: false,
          notFound: false,
        });
      },
    });

    expect(semgrepArgs).not.toContain(".env");
    expect(semgrepArgs).not.toContain("../../etc/passwd");
    expect(output.toolReports).toHaveLength(2);
    expect(output.semgrepFindings).toHaveLength(1);
    expect(output.semgrepFindings[0]?.finding.line).toBe(2);
    expect(output.gitleaksFindings).toHaveLength(1);
    expect(output.gitleaksFindings[0]?.finding.file).toBe(".env");
    expect(output.detectedSecrets).toEqual(["fake-val-1"]);
  });
});
