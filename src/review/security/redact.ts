import type { Finding, ReviewInput } from "../../core/types.js";

export const REDACTED = "[REDACTED]";

const MIN_SECRET_LINE_LENGTH = 8;

function secretParts(secret: string): string[] {
  const lines = secret.split(/\r?\n/).map((line) => line.trim());
  return lines.length === 1 ? [secret] : [secret, ...lines.filter((line) => line.length >= MIN_SECRET_LINE_LENGTH)];
}

export function createSecretRedactor(secrets: readonly string[]): (text: string) => string {
  const uniqueSecrets = [...new Set(secrets.filter((secret) => secret.length > 0).flatMap(secretParts))].toSorted(
    (left, right) => right.length - left.length,
  );
  if (uniqueSecrets.length === 0) {
    return (text) => text;
  }
  return (text) => {
    let output = text;
    for (const secret of uniqueSecrets) {
      output = output.replaceAll(secret, REDACTED);
    }
    return output;
  };
}

export function redactFindingText<T extends Finding>(finding: T, redact: (text: string) => string): T {
  return {
    ...finding,
    title: redact(finding.title),
    body: redact(finding.body),
    suggestion: finding.suggestion !== null ? redact(finding.suggestion) : null,
  };
}

export function redactReviewInput(review: ReviewInput, redact: (text: string) => string): ReviewInput {
  return {
    title: redact(review.title),
    description: redact(review.description),
    files: review.files.map((file) => ({
      ...file,
      hunks: file.hunks.map((hunk) => ({
        ...hunk,
        lines: hunk.lines.map((line) => ({
          ...line,
          content: redact(line.content),
        })),
      })),
    })),
    conventions: (review.conventions ?? []).map((convention) => ({
      path: convention.path,
      content: redact(convention.content),
    })),
    reviewExamples: (review.reviewExamples ?? []).map((example) => ({
      path: example.path,
      diffHunk: redact(example.diffHunk),
      comment: redact(example.comment),
    })),
    codebaseContext: (review.codebaseContext ?? []).map((snippet) => ({
      ...snippet,
      content: redact(snippet.content),
    })),
  };
}
