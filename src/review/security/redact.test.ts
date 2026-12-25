import { describe, expect, it } from "vitest";
import { createSecretRedactor, redactReviewInput } from "./redact.js";

describe("createSecretRedactor", () => {
  it("replaces detected secrets longest-first without partial leaks", () => {
    const input = "Leaked key fake-val-long and shorter fake-val";
    expect(createSecretRedactor(["fake-val", "fake-val-long"])(input)).toBe(
      "Leaked key [REDACTED] and shorter [REDACTED]",
    );
  });

  it("redacts each line of key material on its own, but never code that a fake key is wrapped around", () => {
    const redact = createSecretRedactor([
      "-----BEGIN KEY-----\n  fakeKeyBody1fakeKeyBody1\r\nfakeKeyBody2/+fakeKey==\nrunShell(input);\n-----END KEY-----",
    ]);

    expect(redact("+  fakeKeyBody1fakeKeyBody1")).toBe("+  [REDACTED]");
    expect(redact("fakeKeyBody2/+fakeKey==")).toBe("[REDACTED]");
    expect(redact("  runShell(input);")).toBe("  runShell(input);");
  });

  it("redacts key material that is quoted and joined in code", () => {
    const keyLine = "fakeKeyBody".repeat(5);
    const lastLine = "shortLastKeyLine==";
    const redact = createSecretRedactor([
      `-----BEGIN KEY-----\\n" +\n  "${keyLine}\\n" +\n  "${lastLine}\\n" +\n  "-----END KEY-----`,
    ]);

    expect(redact(`+  "${keyLine}\\n" +`)).toBe('+  "[REDACTED]\\n" +');
    expect(redact(`+  "${lastLine}\\n" +`)).toBe('+  "[REDACTED]\\n" +');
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
