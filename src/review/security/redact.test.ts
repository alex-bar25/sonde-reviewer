import { describe, expect, it } from "vitest";
import { createSecretRedactor, redactReviewInput } from "./redact.js";

describe("createSecretRedactor", () => {
  it("replaces detected secrets longest-first without partial leaks", () => {
    const input = "Leaked key fake-val-long and shorter fake-val";
    expect(createSecretRedactor(["fake-val", "fake-val-long"])(input)).toBe(
      "Leaked key [REDACTED] and shorter [REDACTED]",
    );
  });

  it("redacts every line of a multi-line secret, because diffs are redacted line by line", () => {
    const redact = createSecretRedactor(["-----BEGIN KEY-----\n  fakeKeyBody1\r\nfakeKeyBody2\n}\n-----END KEY-----"]);

    expect(redact("+  fakeKeyBody1")).toBe("+  [REDACTED]");
    expect(redact("fakeKeyBody2")).toBe("[REDACTED]");
    expect(redact("function a() {}")).toBe("function a() {}");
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
