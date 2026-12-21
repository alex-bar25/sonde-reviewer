import type { PastReviewComment, ReviewExample } from "../../core/types.js";
import { isSecretFile } from "../agents/router.js";
import { encodeText } from "../tokens.js";

const MAINTAINER_ASSOCIATIONS: ReadonlySet<string> = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

interface ReviewExampleBudget {
  readonly maxExamples: number;
  readonly maxTokens: number;
  readonly maxHunkLines: number;
}

const DEFAULT_REVIEW_EXAMPLE_BUDGET: ReviewExampleBudget = { maxExamples: 8, maxTokens: 2000, maxHunkLines: 6 };

function isMaintainerFeedback(comment: PastReviewComment): boolean {
  return (
    comment.pullMerged &&
    !comment.isReply &&
    comment.authorIsHuman &&
    MAINTAINER_ASSOCIATIONS.has(comment.authorAssociation) &&
    !isSecretFile(comment.path) &&
    comment.body.trim().length > 0
  );
}

function lastLines(text: string, count: number): string {
  return text.split("\n").slice(-count).join("\n");
}

export function selectReviewExamples(
  comments: readonly PastReviewComment[],
  budget: ReviewExampleBudget = DEFAULT_REVIEW_EXAMPLE_BUDGET,
): ReviewExample[] {
  const examples: ReviewExample[] = [];
  let remaining = budget.maxTokens;

  for (const comment of comments.filter(isMaintainerFeedback)) {
    if (examples.length >= budget.maxExamples) {
      break;
    }
    const example: ReviewExample = {
      path: comment.path,
      diffHunk: lastLines(comment.diffHunk, budget.maxHunkLines),
      comment: comment.body.trim(),
    };
    const tokens = encodeText(example.diffHunk).length + encodeText(example.comment).length;
    if (tokens > remaining) {
      continue;
    }
    examples.push(example);
    remaining -= tokens;
  }

  return examples;
}
