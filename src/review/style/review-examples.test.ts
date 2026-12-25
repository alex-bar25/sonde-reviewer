import * as fc from "fast-check";
import { encode } from "gpt-tokenizer";
import { describe, expect, it } from "vitest";
import type { PastReviewComment } from "../../core/types.js";
import { selectReviewExamples } from "./review-examples.js";

function comment(overrides: Partial<PastReviewComment> = {}): PastReviewComment {
  return {
    path: "src/db/users.ts",
    diffHunk: "@@ -1,2 +1,3 @@\n export function find(id: string) {\n+  return db.query(`SELECT ${id}`);",
    body: "Always go through the db.sql tagged template here.",
    authorAssociation: "MEMBER",
    authorIsHuman: true,
    isReply: false,
    pullMerged: true,
    ...overrides,
  };
}

function exampleTokens(example: { readonly diffHunk: string; readonly comment: string }): number {
  return encode(example.diffHunk).length + encode(example.comment).length;
}

describe("selectReviewExamples", () => {
  it("keeps only top-level human comments by maintainers on merged pull requests", () => {
    const kept = comment({ body: "Kept maintainer comment." });
    const examples = selectReviewExamples([
      kept,
      comment({ body: "Bot comment.", authorIsHuman: false }),
      comment({ body: "Reply comment.", isReply: true }),
      comment({ body: "Unmerged PR comment.", pullMerged: false }),
      comment({ body: "Outside contributor comment.", authorAssociation: "CONTRIBUTOR" }),
      comment({ body: "Anonymous comment.", authorAssociation: "NONE" }),
      comment({ body: "Secret file comment.", path: "config/.env" }),
      comment({ body: "   " }),
      comment({ body: "Owner comment.", authorAssociation: "OWNER" }),
      comment({ body: "Collaborator comment.", authorAssociation: "COLLABORATOR" }),
    ]);

    expect(examples.map((example) => example.comment)).toEqual([
      "Kept maintainer comment.",
      "Owner comment.",
      "Collaborator comment.",
    ]);
  });

  it("trims each diff hunk to its last lines, where the commented line sits", () => {
    const diffHunk = ["@@ -1,6 +1,6 @@", " one", " two", " three", "+four", "+five"].join("\n");
    const [example] = selectReviewExamples([comment({ diffHunk })], {
      maxExamples: 5,
      maxTokens: 1000,
      maxHunkLines: 2,
    });

    expect(example).toEqual({
      path: "src/db/users.ts",
      diffHunk: "+four\n+five",
      comment: "Always go through the db.sql tagged template here.",
    });
  });

  it("keeps comments that mention tokenizer special tokens", () => {
    const examples = selectReviewExamples([comment({ body: "Strip <|endoftext|> here." })]);

    expect(examples.map((example) => example.comment)).toEqual(["Strip <|endoftext|> here."]);
  });

  it("stops at the maximum number of examples, keeping the most recent first", () => {
    const examples = selectReviewExamples(
      [comment({ body: "First." }), comment({ body: "Second." }), comment({ body: "Third." })],
      { maxExamples: 2, maxTokens: 1000, maxHunkLines: 4 },
    );

    expect(examples.map((example) => example.comment)).toEqual(["First.", "Second."]);
  });

  it("never selects more tokens than the budget", async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            diffHunk: fc.string({ unit: "binary", maxLength: 200 }),
            body: fc.string({ unit: "binary", minLength: 1, maxLength: 200 }),
          }),
          { maxLength: 10 },
        ),
        fc.integer({ min: 1, max: 120 }),
        (entries, maxTokens) => {
          const examples = selectReviewExamples(
            entries.map((entry) => comment(entry)),
            { maxExamples: 10, maxTokens, maxHunkLines: 4 },
          );
          const total = examples.reduce((sum, example) => sum + exampleTokens(example), 0);
          expect(total).toBeLessThanOrEqual(maxTokens);
        },
      ),
      { seed: 11 },
    );
  });
});
