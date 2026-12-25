import { z } from "zod";
import { collectDiffRightLines } from "../../core/diff.js";
import { EMPTY_USAGE, SEVERITY_RANK, type ScoredFinding } from "../../core/types.js";
import type { LlmProvider } from "../../llm/provider.js";
import { buildReviewUserPrompt, wrapPromptTag } from "../prompt.js";
import { computeConfidence } from "./confidence.js";
import type { CandidateFinding, ScoreFindingsInput, ScoreFindingsOutput, Scorer } from "./scorer.js";

const judgeVerdictSchema = z.object({
  index: z.number().int().min(0),
  score: z.number(),
  reason: z.string().trim().min(1),
  suggestionIsCorrect: z.boolean(),
  duplicateOf: z.number().int().nullable(),
});

type JudgeVerdict = z.infer<typeof judgeVerdictSchema>;

const judgeResponseSchema = z.object({
  verdicts: z.array(judgeVerdictSchema),
});

function formatCandidateFindings(candidates: readonly CandidateFinding[]): string {
  const entries = candidates.map(({ finding }, index) => {
    const lastLine = finding.endLine !== null ? `-L${String(finding.endLine)}` : "";
    const location = `${finding.file}:L${String(finding.line)}${lastLine}`;
    const suggestion = finding.suggestion !== null ? `\nSuggested replacement:\n${finding.suggestion}` : "";
    return `[${String(index)}] ${location} (${finding.severity}) ${finding.title}\n${finding.body}${suggestion}`;
  });
  return wrapPromptTag("candidate_findings", entries.join("\n\n"));
}

interface JudgedCandidate extends CandidateFinding {
  readonly verdict: JudgeVerdict | undefined;
}

function groupByDefect(judged: readonly JudgedCandidate[]): JudgedCandidate[][] {
  const firstReportOf = (index: number): number => {
    const target = judged[index]?.verdict?.duplicateOf ?? index;
    const isEarlierInSameFile = target < index && judged[target]?.finding.file === judged[index]?.finding.file;
    return isEarlierInSameFile ? firstReportOf(target) : index;
  };
  return [...Map.groupBy(judged, (_, index) => firstReportOf(index)).values()];
}

function pickMostSevere(group: readonly JudgedCandidate[]): JudgedCandidate[] {
  return group
    .toSorted((left, right) => SEVERITY_RANK[right.finding.severity] - SEVERITY_RANK[left.finding.severity])
    .slice(0, 1);
}

function pickBestVerdict(group: readonly JudgedCandidate[]): JudgeVerdict | undefined {
  const verdicts = group.flatMap(({ verdict }) => (verdict !== undefined ? [verdict] : []));
  return verdicts.toSorted((left, right) => right.score - left.score)[0];
}

interface JudgeScorerOptions {
  readonly provider: LlmProvider;
  readonly systemPrompt: string;
}

export function createJudgeScorer(options: JudgeScorerOptions): Scorer {
  return {
    async score(input: ScoreFindingsInput): Promise<ScoreFindingsOutput> {
      if (input.candidates.length === 0) {
        return { findings: [], usage: EMPTY_USAGE };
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

      const verdictsByIndex = new Map<number, JudgeVerdict>();
      for (const verdict of response.value.verdicts) {
        if (verdict.index < input.candidates.length && !verdictsByIndex.has(verdict.index)) {
          verdictsByIndex.set(verdict.index, verdict);
        }
      }

      const addedLinesByFile = collectDiffRightLines(input.review.files, { addedOnly: true });
      const judged = input.candidates.map((candidate, index) => ({
        ...candidate,
        verdict: verdictsByIndex.get(index),
      }));
      const scored: ScoredFinding[] = groupByDefect(judged).flatMap((group) => {
        const best = pickBestVerdict(group);
        return pickMostSevere(group).map(({ finding, signals, verdict }) => ({
          ...finding,
          suggestion: verdict?.suggestionIsCorrect === true ? finding.suggestion : null,
          confidence: computeConfidence(best?.score ?? 0, {
            ...signals,
            anchoredToChangedLine: addedLinesByFile.get(finding.file)?.has(finding.line) ?? false,
          }),
          judgeReason: best?.reason ?? "Not corroborated by judge",
        }));
      });

      return {
        findings: scored,
        usage: response.usage,
      };
    },
  };
}
