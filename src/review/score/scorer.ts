import type { Finding, ReviewInput, ScoredFinding, TokenUsage } from "../../core/types.js";

export interface ScoringSignals {
  readonly anchoredToChangedLine: boolean;
  readonly corroboratedByStaticTool: boolean;
  readonly agentAgreementCount: number;
  readonly feedbackAdjustment: number;
}

export interface ScoreFindingsInput {
  readonly review: ReviewInput;
  readonly findings: readonly Finding[];
  readonly signals?: readonly Partial<ScoringSignals>[];
  readonly signal?: AbortSignal;
}

export interface ScoreFindingsOutput {
  readonly findings: readonly ScoredFinding[];
  readonly usage: TokenUsage;
}

export interface Scorer {
  score(input: ScoreFindingsInput): Promise<ScoreFindingsOutput>;
}
