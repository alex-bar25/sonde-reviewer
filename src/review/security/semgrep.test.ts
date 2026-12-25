import { describe, expect, it } from "vitest";
import { parseSemgrepOutput, runSemgrep } from "./semgrep.js";

describe("parseSemgrepOutput", () => {
  it("parses valid Semgrep JSON output, maps severities, and normalizes paths relative to cwd", () => {
    const raw = JSON.stringify({
      results: [
        {
          check_id: "javascript.express.security.sql-injection",
          path: "/repo/src/db/users.ts",
          start: { line: 12 },
          extra: {
            message: "Detected string interpolation in SQL query.",
            severity: "ERROR",
          },
        },
        {
          check_id: "typescript.lang.best-practice.no-eval",
          path: "src/utils/eval.ts",
          start: { line: 4 },
          extra: {
            message: "Avoid eval on untrusted input.",
            severity: "WARNING",
          },
        },
      ],
    });

    const findings = parseSemgrepOutput(raw, "/repo");

    expect(findings).toEqual([
      {
        tool: "semgrep",
        ruleId: "javascript.express.security.sql-injection",
        finding: {
          file: "src/db/users.ts",
          line: 12,
          severity: "high",
          category: "security",
          endLine: null,
          suggestion: null,
          title: "Semgrep: javascript.express.security.sql-injection",
          body: "Detected string interpolation in SQL query.",
        },
      },
      {
        tool: "semgrep",
        ruleId: "typescript.lang.best-practice.no-eval",
        finding: {
          file: "src/utils/eval.ts",
          line: 4,
          severity: "medium",
          category: "security",
          endLine: null,
          suggestion: null,
          title: "Semgrep: typescript.lang.best-practice.no-eval",
          body: "Avoid eval on untrusted input.",
        },
      },
    ]);
  });

  it("returns empty array for empty results and throws on malformed JSON", () => {
    expect(parseSemgrepOutput(JSON.stringify({ results: [] }))).toEqual([]);
    expect(() => parseSemgrepOutput("not json")).toThrow();
  });
});

describe("runSemgrep", () => {
  it("degrades gracefully when the semgrep binary is missing on PATH", async () => {
    const result = await runSemgrep({
      cwd: process.cwd(),
      files: ["src/index.ts"],
      binary: "sonde-nonexistent-semgrep-binary-xyz",
    });

    expect(result.tool).toBe("semgrep");
    expect(result.status).toBe("unavailable");
    expect(result.value).toEqual([]);
    expect(result.note).toContain("not found");
  });

  it("passes -- before target file paths and returns parsed findings from scripted runner", async () => {
    let capturedArgs: readonly string[] = [];

    const result = await runSemgrep({
      cwd: "/repo",
      files: ["-weird-file.ts", "src/app.ts"],
      exec: (_bin, args) => {
        capturedArgs = args;
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({
            results: [
              {
                check_id: "rule.a",
                path: "src/app.ts",
                start: { line: 7 },
                extra: { message: "Unsafe call.", severity: "ERROR" },
              },
            ],
          }),
          stderr: "",
          timedOut: false,
          notFound: false,
        });
      },
    });

    expect(capturedArgs).toContain("--");
    expect(capturedArgs.slice(capturedArgs.indexOf("--") + 1)).toEqual(["-weird-file.ts", "src/app.ts"]);
    expect(result.status).toBe("ok");
    expect(result.value).toHaveLength(1);
    expect(result.value[0]?.finding.file).toBe("src/app.ts");
  });

  it("degrades to error status on timeout or malformed stdout without crashing", async () => {
    const timedOut = await runSemgrep({
      cwd: "/repo",
      files: ["src/app.ts"],
      exec: () => Promise.resolve({ exitCode: undefined, stdout: "", stderr: "", timedOut: true, notFound: false }),
    });
    expect(timedOut.status).toBe("error");
    expect(timedOut.note).toContain("timed out");

    const malformed = await runSemgrep({
      cwd: "/repo",
      files: ["src/app.ts"],
      exec: () => Promise.resolve({ exitCode: 0, stdout: "{broken", stderr: "", timedOut: false, notFound: false }),
    });
    expect(malformed.status).toBe("error");
    expect(malformed.value).toEqual([]);
  });

  it("uses an explicit registry ruleset by default because --config auto fails with metrics off", async () => {
    let capturedArgs: readonly string[] = [];

    await runSemgrep({
      cwd: "/repo",
      files: ["src/app.ts"],
      exec: (_bin, args) => {
        capturedArgs = args;
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({ results: [] }),
          stderr: "",
          timedOut: false,
          notFound: false,
        });
      },
    });

    const configIndex = capturedArgs.indexOf("--config");
    expect(capturedArgs.slice(configIndex, configIndex + 2)).toEqual(["--config", "p/default"]);
    expect(capturedArgs).toContain("--metrics=off");
    expect(capturedArgs).not.toContain("auto");
  });

  it("reports error status when semgrep exits non-zero even though it printed JSON", async () => {
    const result = await runSemgrep({
      cwd: "/repo",
      files: ["src/app.ts"],
      exec: () =>
        Promise.resolve({
          exitCode: 7,
          stdout: JSON.stringify({
            results: [],
            errors: [{ code: 7, level: "error", message: "invalid configuration file found" }],
          }),
          stderr: "",
          timedOut: false,
          notFound: false,
        }),
    });

    expect(result.status).toBe("error");
    expect(result.value).toEqual([]);
    expect(result.note).toBe("semgrep failed: exit code 7");
  });

  it("rethrows AbortError immediately when signal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      runSemgrep({
        cwd: "/repo",
        files: ["src/app.ts"],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
