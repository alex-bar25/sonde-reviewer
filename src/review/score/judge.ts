import { z } from "zod";
import { collectDiffRightLines } from "../../core/diff.js";
import type { Finding, ScoredFinding } from "../../core/types.js";
import type { LlmProvider } from "../../llm/provider.js";
import { buildReviewUserPrompt, wrapPromptTag } from "../prompt.js";
import { computeConfidence } from "./confidence.js";
import type { ScoreFindingsInput, ScoreFindingsOutput, Scorer } from "./scorer.js";

const judgeVerdictSchema = z.object({
  index: z.number().int().min(0),
  score: z.number(),
  reason: z.string().trim().min(1),
});

const judgeResponseSchema = z.object({
  verdicts: z.array(judgeVerdictSchema),
});

function formatCandidateFindings(findings: readonly Finding[]): string {
  const entries = findings.map(
    (finding, index) =>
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
      if (input.findings.length === 0) {
        return {
          findings: [],
          usage: { inputTokens: 0, outputTokens: 0 },
        };
      }

      const prompt = `${buildReviewUserPrompt(input.review)}\n\n${formatCandidateFindings(input.findings)}`;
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
        if (verdict.index < input.findings.length && !verdictsByIndex.has(verdict.index)) {
          verdictsByIndex.set(verdict.index, { score: verdict.score, reason: verdict.reason });
        }
      }

      const addedLinesByFile = collectDiffRightLines(input.review.files, { addedOnly: true });
      const scored: ScoredFinding[] = input.findings.map((finding, index) => {
        const verdict = verdictsByIndex.get(index);
        const rawScore = verdict?.score ?? 0;
        const judgeReason = verdict?.reason ?? "Not corroborated by judge";
        const extraSignals = input.signals?.[index] ?? {};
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
