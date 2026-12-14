import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { ConfigError } from "../src/core/errors.js";
import { anchorFindings } from "../src/github/anchor.js";
import { parsePullRequestDiff } from "../src/github/diff.js";
import type { LlmProvider } from "../src/llm/provider.js";
import { reviewPullRequest } from "../src/review/pipeline.js";
import type { Scorer } from "../src/review/score/scorer.js";
import { evalCaseSchema, type EvalCaseResult, type EvalFixture, type EvalReport } from "./schema.js";
import { aggregateScores, scoreCase } from "./score.js";

const DEFAULT_FIXTURES_DIR = path.resolve(import.meta.dirname, "fixtures");

async function loadSingleFixture(fixtureDir: string): Promise<EvalFixture> {
  const [rawMetadata, rawDiff] = await Promise.all([
    readFile(path.join(fixtureDir, "case.json"), "utf8"),
    readFile(path.join(fixtureDir, "pr.diff"), "utf8"),
  ]);

  let json: unknown;
  try {
    json = JSON.parse(rawMetadata);
  } catch (error) {
    throw new ConfigError(`Invalid JSON in ${path.join(fixtureDir, "case.json")}`, { cause: error });
  }

  const parsed = evalCaseSchema.safeParse(json);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "case"}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid eval fixture in ${fixtureDir}: ${summary}`);
  }

  return {
    id: parsed.data.id,
    title: parsed.data.title,
    description: parsed.data.description,
    files: parsePullRequestDiff(rawDiff),
    expectedFindings: parsed.data.expectedFindings,
  };
}

export async function loadEvalFixtures(fixturesDir = DEFAULT_FIXTURES_DIR): Promise<EvalFixture[]> {
  const entries = await readdir(fixturesDir, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  return Promise.all(directories.map((dirName) => loadSingleFixture(path.join(fixturesDir, dirName))));
}

export interface RunEvalSuiteInput {
  readonly provider: LlmProvider;
  readonly judgeProvider?: LlmProvider;
  readonly scorer?: Scorer;
  readonly fixtures: readonly EvalFixture[];
  readonly reviewerPrompt: string;
  readonly judgePrompt: string;
  readonly minConfidence?: number;
  readonly maxComments?: number;
  readonly signal?: AbortSignal;
}

export async function runEvalSuite(input: RunEvalSuiteInput): Promise<EvalReport> {
  const cases: EvalCaseResult[] = [];
  let inputTokens = 0;
  let outputTokens = 0;

  for (const fixture of input.fixtures) {
    if (input.signal?.aborted === true) {
      throw new Error("Aborted");
    }

    const result = await reviewPullRequest({
      provider: input.provider,
      ...(input.judgeProvider !== undefined ? { judgeProvider: input.judgeProvider } : {}),
      ...(input.scorer !== undefined ? { scorer: input.scorer } : {}),
      review: {
        title: fixture.title,
        description: fixture.description,
        files: fixture.files,
      },
      reviewerPrompt: input.reviewerPrompt,
      judgePrompt: input.judgePrompt,
      ...(input.minConfidence !== undefined ? { minConfidence: input.minConfidence } : {}),
      ...(input.maxComments !== undefined ? { maxComments: input.maxComments } : {}),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });

    const anchored = anchorFindings(fixture.files, result.findings);
    const actualFindings = anchored.map((comment) => ({
      file: comment.path,
      line: comment.line,
      title: "",
      body: comment.body,
    }));

    cases.push({
      id: fixture.id,
      expectedCount: fixture.expectedFindings.length,
      actualCount: actualFindings.length,
      score: scoreCase(fixture.expectedFindings, actualFindings),
      usage: result.usage,
    });

    inputTokens += result.usage.inputTokens;
    outputTokens += result.usage.outputTokens;
  }

  return {
    cases,
    summary: aggregateScores(cases.map((entry) => entry.score)),
    totalUsage: { inputTokens, outputTokens },
  };
}
