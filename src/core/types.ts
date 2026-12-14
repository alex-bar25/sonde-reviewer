import { z } from "zod";

export const severitySchema = z.enum(["critical", "high", "medium", "low"]);
export type Severity = z.infer<typeof severitySchema>;

export const findingSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  severity: severitySchema,
  title: z.string().min(1),
  body: z.string().min(1),
});
export type Finding = z.infer<typeof findingSchema>;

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

export interface PullRequestContext {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly headSha: string;
  readonly title: string;
  readonly description: string;
  readonly isDraft: boolean;
}

export interface ReviewInput {
  readonly title: string;
  readonly description: string;
  readonly files: readonly DiffFile[];
}

export interface AnchoredComment {
  readonly path: string;
  readonly line: number;
  readonly side: "RIGHT";
  readonly body: string;
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ScoringSignals {
  readonly anchoredToChangedLine: boolean;
  readonly corroboratedByStaticTool: boolean;
  readonly agentAgreementCount: number;
  readonly feedbackAdjustment: number;
}

export interface ScoredFinding extends Finding {
  readonly confidence: number;
  readonly judgeReason: string;
}
