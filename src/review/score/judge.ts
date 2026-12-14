import { z } from "zod";
import { collectDiffRightLines } from "../../core/diff.js";
import type { ScoredFinding } from "../../core/types.js";
import type { LlmProvider } from "../../llm/provider.js";
import { buildReviewUserPrompt, wrapPromptTag } from "../prompt.js";
import { computeConfidence } from "./confidence.js";
import type { CandidateFinding, ScoreFindingsInput, ScoreFindingsOutput, Scorer } from "./scorer.js";

const judgeVerdictSchema = z.object({
  index: z.number().int().min(0),
  score: z.number(),
  reason: z.string().trim().min(1),
});

const judgeResponseSchema = z.object({
  verdicts: z.array(judgeVerdictSchema),
});

function formatCandidateFindings(candidates: readonly CandidateFinding[]): string {
  const entries = candidates.map(
    ({ finding }, index) =>
      `[${String(index)}] ${finding.file}:L${String(finding.line)} (${finding.severity}) ${finding.title}\n${finding.body}`,
  );
  return wrapPromptTag("candidate_findings", entries.join("\n\n"));
}

export interface JudgeScorerOptions {
  readonly provider: LlmProvider;
  readonly systemPrompt: string;
}

export function createJudgeScorer(options: JudgeScorerOptions): Scorer {
  return {
    async score(input: ScoreFindingsInput): Promise<ScoreFindingsOutput> {
      if (input.candidates.length === 0) {
        return {
          findings: [],
          usage: { inputTokens: 0, outputTokens: 0 },
        };
      }

      const prompt = `${buildReviewUserPrompt(input.review)}\n\n${formatCandidateFindings(input.candidates)}`;
      const response = await options.provider.generateObject(
        {
          system: options.systemPrompt,
          prompt,
          schema: judgeResponseSchema,
          schemaName: "judge_verdicts",
        },
        input.signal,
      );

      const verdictsByIndex = new Map<number, { score: number; reason: string }>();
      for (const verdict of response.value.verdicts) {
        if (verdict.index < input.candidates.length && !verdictsByIndex.has(verdict.index)) {
          verdictsByIndex.set(verdict.index, { score: verdict.score, reason: verdict.reason });
        }
      }

      const addedLinesByFile = collectDiffRightLines(input.review.files, { addedOnly: true });
      const scored: ScoredFinding[] = input.candidates.map(({ finding, signals }, index) => {
        const verdict = verdictsByIndex.get(index);
        const rawScore = verdict?.score ?? 0;
        const judgeReason = verdict?.reason ?? "Not corroborated by judge";
        const extraSignals = signals ?? {};
        const anchoredToChangedLine =
          extraSignals.anchoredToChangedLine ?? addedLinesByFile.get(finding.file)?.has(finding.line) ?? false;

        return {
          ...finding,
          confidence: computeConfidence(rawScore, {
            ...extraSignals,
            anchoredToChangedLine,
          }),
          judgeReason,
        };
      });

      return {
        findings: scored,
        usage: response.usage,
      };
    },
  };
}
