import { describe, expect, it } from "vitest";
import { execToolCommand, isSafeRepoRelativePath } from "./exec.js";

describe("isSafeRepoRelativePath", () => {
  it("accepts normal repo-relative paths and rejects absolute or traversal paths", () => {
    expect(isSafeRepoRelativePath("src/app.ts")).toBe(true);
    expect(isSafeRepoRelativePath(".github/workflows/ci.yml")).toBe(true);
    expect(isSafeRepoRelativePath("")).toBe(false);
    expect(isSafeRepoRelativePath("/etc/passwd")).toBe(false);
    expect(isSafeRepoRelativePath("../../etc/passwd")).toBe(false);
    expect(isSafeRepoRelativePath("src/../../secret.txt")).toBe(false);
    expect(isSafeRepoRelativePath("C:\\Windows\\system.ini")).toBe(false);
  });
});

describe("execToolCommand", () => {
  it("strips secret environment variables from child processes via extendEnv: false", async () => {
    const secretKey = "SONDE_TEST_SECRET_TOKEN";
    const previous = process.env[secretKey];
    process.env[secretKey] = "do-not-leak-me";

    try {
      const result = await execToolCommand(
        process.execPath,
        ["-e", `process.stdout.write(process.env.${secretKey} ?? "UNSET")`],
        { cwd: process.cwd(), timeoutMs: 5_000 },
      );

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("UNSET");
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, secretKey);
      } else {
        process.env[secretKey] = previous;
      }
    }
  });
});
