import { describe, expect, it } from "vitest";
import { isTestFile } from "./source-files.js";

describe("isTestFile", () => {
  it.each([
    "src/retry.test.ts",
    "src/retry.spec.tsx",
    "test/retry.int.test.ts",
    "src/__tests__/retry.js",
    "tests/a.ts",
  ])("accepts %s", (path) => {
    expect(isTestFile(path)).toBe(true);
  });

  it.each(["src/retry.ts", "src/testing.ts", "src/latest/retry.ts", "src/contest.ts"])("rejects %s", (path) => {
    expect(isTestFile(path)).toBe(false);
  });
});
