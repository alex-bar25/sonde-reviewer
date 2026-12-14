import { z } from "zod";
import type { DiffFile, TokenUsage } from "../src/core/types.js";

export const expectedFindingSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  lineTolerance: z.number().int().min(0).default(2),
  keywords: z.array(z.string().min(1)).default([]),
});

export type ExpectedFinding = z.infer<typeof expectedFindingSchema>;

export const evalCaseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().default(""),
  expectedFindings: z.array(expectedFindingSchema),
});

export type EvalCaseMetadata = z.infer<typeof evalCaseSchema>;

export interface EvalFixture {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly files: readonly DiffFile[];
  readonly expectedFindings: readonly ExpectedFinding[];
}

export interface EvalMetrics {
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

export interface EvalCaseResult {
  readonly id: string;
  readonly expectedCount: number;
  readonly actualCount: number;
  readonly score: EvalMetrics;
  readonly usage: TokenUsage;
}

export interface EvalReport {
  readonly cases: readonly EvalCaseResult[];
  readonly summary: EvalMetrics;
  readonly totalUsage: TokenUsage;
}
