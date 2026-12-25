import { z } from "zod";

export const severitySchema = z.enum(["critical", "high", "medium", "low"]);
export type Severity = z.infer<typeof severitySchema>;

export const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export const categorySchema = z.enum([
  "secret",
  "security",
  "logic",
  "concurrency",
  "error-handling",
  "performance",
  "accessibility",
]);
export type Category = z.infer<typeof categorySchema>;

export const findingSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  endLine: z.number().int().positive().nullable(),
  severity: severitySchema,
  category: categorySchema,
  title: z.string().min(1),
  body: z.string().min(1),
  suggestion: z.string().nullable(),
});
export type Finding = z.infer<typeof findingSchema>;

export interface ScoredFinding extends Finding {
  readonly confidence: number;
  readonly judgeReason: string;
}

export interface SuggestedFix {
  readonly original: string;
  readonly replacement: string;
}

export interface ReviewedFinding extends Omit<ScoredFinding, "suggestion"> {
  readonly fix: SuggestedFix | null;
}

export interface DiffLine {
  readonly type: "add" | "del" | "context";
  readonly content: string;
  readonly oldLine: number | null;
  readonly newLine: number | null;
}

export interface DiffHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly lines: readonly DiffLine[];
}

export interface DiffFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: "added" | "modified" | "deleted" | "renamed";
  readonly hunks: readonly DiffHunk[];
}

export interface RepoConvention {
  readonly path: string;
  readonly content: string;
}

export interface PastReviewComment {
  readonly path: string;
  readonly diffHunk: string;
  readonly body: string;
  readonly authorAssociation: string;
  readonly authorIsHuman: boolean;
  readonly isReply: boolean;
  readonly pullMerged: boolean;
}

export interface ReviewExample {
  readonly path: string;
  readonly diffHunk: string;
  readonly comment: string;
}

export interface CodeSnippet {
  readonly path: string;
  readonly startLine: number;
  readonly content: string;
  readonly reason: string;
}

export interface ReviewInput {
  readonly title: string;
  readonly description: string;
  readonly files: readonly DiffFile[];
  readonly conventions?: readonly RepoConvention[];
  readonly reviewExamples?: readonly ReviewExample[];
  readonly codebaseContext?: readonly CodeSnippet[];
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export const EMPTY_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0 };

export function addUsage(left: TokenUsage, right: TokenUsage): TokenUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
  };
}
