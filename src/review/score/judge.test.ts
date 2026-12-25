import { describe, expect, it } from "vitest";
import { FakeLlmProvider } from "../../../test/helpers/fake-llm-provider.js";
import type { Finding, ReviewInput } from "../../core/types.js";
import { loadPrompt } from "../prompt.js";
import { createJudgeScorer } from "./judge.js";

const SAMPLE_REVIEW: ReviewInput = {
  title: "Add user query",
  description: "Looks up user",
  files: [
    {
      path: "src/users.ts",
      previousPath: null,
      status: "modified",
      hunks: [
        {
          oldStart: 1,
          oldLines: 2,
          newStart: 1,
          newLines: 3,
          lines: [
            { type: "context", content: "export function find(id: string) {", oldLine: 1, newLine: 1 },
            {
              type: "add",
              content: "  return db.query(`SELECT * FROM users WHERE id = ${id}`);",
              oldLine: null,
              newLine: 2,
            },
            { type: "context", content: "}", oldLine: 2, newLine: 3 },
          ],
        },
      ],
    },
  ],
};

const FIRST_FINDING: Finding = {
  file: "src/users.ts",
  line: 2,
  severity: "critical",
  category: "logic",
  endLine: null,
  suggestion: null,
  title: "SQL injection",
  body: "Use parameterized query.",
};

const SECOND_FINDING: Finding = {
  file: "src/users.ts",
  line: 1,
  severity: "low",
  category: "logic",
  endLine: null,
  suggestion: null,
  title: "Context line nit",
  body: "Rename function.",
};

describe("createJudgeScorer", () => {
  it("scores findings in a fresh judge context and applies deterministic signals", async () => {
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            {
              index: 0,
              score: 85,
              reason: "Direct interpolation into SQL query.",
              suggestionIsCorrect: false,
              duplicateOf: null,
            },
            {
              index: 1,
              score: 40,
              reason: "Style nit on untouched signature.",
              suggestionIsCorrect: false,
              duplicateOf: null,
            },
          ],
        },
        inputTokens: 180,
        outputTokens: 45,
      },
    ]);

    const systemPrompt = await loadPrompt("judge");
    const scorer = createJudgeScorer({ provider, systemPrompt });
    const output = await scorer.score({
      review: SAMPLE_REVIEW,
      candidates: [
        { finding: FIRST_FINDING, signals: { corroboratedByStaticTool: true } },
        { finding: SECOND_FINDING },
      ],
    });

    expect(output.usage).toEqual({ inputTokens: 180, outputTokens: 45 });
    expect(output.findings).toEqual([
      {
        ...FIRST_FINDING,
        confidence: 100,
        judgeReason: "Direct interpolation into SQL query.",
      },
      {
        ...SECOND_FINDING,
        confidence: 25,
        judgeReason: "Style nit on untouched signature.",
      },
    ]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.system).toBe(systemPrompt);
    expect(provider.calls[0]?.prompt).toContain("<untrusted_pr_data>");
    expect(provider.calls[0]?.prompt).toContain("<candidate_findings>");
  });

  it("keeps a suggested fix only when the judge confirms it", async () => {
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            { index: 0, score: 90, reason: "Confirmed.", suggestionIsCorrect: true, duplicateOf: null },
            { index: 1, score: 90, reason: "Confirmed.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
      },
    ]);
    const scorer = createJudgeScorer({ provider, systemPrompt: "Judge prompt" });

    const output = await scorer.score({
      review: SAMPLE_REVIEW,
      candidates: [
        { finding: { ...FIRST_FINDING, suggestion: "good fix" } },
        { finding: { ...SECOND_FINDING, endLine: 3, suggestion: "bad fix" } },
      ],
    });

    expect(output.findings.map((finding) => finding.suggestion)).toEqual(["good fix", null]);
    expect(provider.calls[0]?.prompt).toContain("Suggested replacement:\ngood fix");
    expect(provider.calls[0]?.prompt).toContain("src/users.ts:L1-L3");
  });

  it("keeps one finding per defect when the judge marks duplicates in the same file", async () => {
    const verdict = (index: number, score: number, duplicateOf: number | null) => ({
      index,
      score,
      reason: `Verdict ${String(index)}.`,
      suggestionIsCorrect: false,
      duplicateOf,
    });
    const verdicts = [verdict(0, 60, 1), verdict(1, 90, 0), verdict(2, 80, 1), verdict(3, 85, 0), verdict(4, 75, 9)];
    const provider = new FakeLlmProvider([{ kind: "output", value: { verdicts } }]);
    const scorer = createJudgeScorer({ provider, systemPrompt: "Judge prompt" });
    const candidate = (title: string, overrides: Partial<Finding> = {}) => ({
      finding: { ...FIRST_FINDING, title, severity: "low" as const, ...overrides },
    });

    const output = await scorer.score({
      review: SAMPLE_REVIEW,
      candidates: [
        candidate("first report"),
        candidate("same defect"),
        candidate("same defect, most severe", { severity: "high" }),
        candidate("other file", { file: "src/other.ts" }),
        candidate("points at nothing"),
      ],
    });

    expect(output.findings.map(({ title, judgeReason }) => ({ title, judgeReason }))).toEqual([
      { title: "same defect, most severe", judgeReason: "Verdict 1." },
      { title: "other file", judgeReason: "Verdict 3." },
      { title: "points at nothing", judgeReason: "Verdict 4." },
    ]);
    expect(output.findings[0]?.confidence).toBe(90);
  });

  it("skips calling the provider when there are no candidate findings", async () => {
    const provider = new FakeLlmProvider([]);
    const scorer = createJudgeScorer({ provider, systemPrompt: "Judge prompt" });

    const output = await scorer.score({ review: SAMPLE_REVIEW, candidates: [] });

    expect(output).toEqual({
      findings: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    });
    expect(provider.calls).toHaveLength(0);
  });

  it("fails closed with confidence 0 when judge omits a finding and ignores out-of-range indices", async () => {
    const provider = new FakeLlmProvider([
      {
        kind: "output",
        value: {
          verdicts: [
            { index: 0, score: 90, reason: "Confirmed.", suggestionIsCorrect: false, duplicateOf: null },
            { index: 99, score: 100, reason: "Invalid index.", suggestionIsCorrect: false, duplicateOf: null },
          ],
        },
      },
    ]);

    const scorer = createJudgeScorer({ provider, systemPrompt: "Judge prompt" });
    const output = await scorer.score({
      review: SAMPLE_REVIEW,
      candidates: [{ finding: FIRST_FINDING }, { finding: SECOND_FINDING }],
    });

    expect(output.findings[0]?.confidence).toBe(90);
    expect(output.findings[1]?.confidence).toBe(0);
    expect(output.findings[1]?.judgeReason).toBe("Not corroborated by judge");
  });

  it("propagates AbortSignal cancellation to the judge provider", async () => {
    const controller = new AbortController();
    controller.abort();
    const provider = new FakeLlmProvider([]);
    const scorer = createJudgeScorer({ provider, systemPrompt: "Judge prompt" });

    await expect(
      scorer.score({
        review: SAMPLE_REVIEW,
        candidates: [{ finding: FIRST_FINDING }, { finding: SECOND_FINDING }],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(provider.calls[0]?.aborted).toBe(true);
  });
});
