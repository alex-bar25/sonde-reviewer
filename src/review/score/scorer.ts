import type { Finding, ReviewInput, ScoredFinding, ScoringSignals, TokenUsage } from "../../core/types.js";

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
