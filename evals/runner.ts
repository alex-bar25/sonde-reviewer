import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ConfigError } from "../src/core/errors.js";
import { addUsage, EMPTY_USAGE, type CodeSnippet } from "../src/core/types.js";
import { anchorFindings } from "../src/github/anchor.js";
import { parsePullRequestDiff } from "../src/github/diff.js";
import { collectCodebaseContext } from "../src/review/context/collect.js";
import { reviewPullRequest, type ReviewPipelineInput } from "../src/review/pipeline.js";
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
    throw new ConfigError(`Invalid eval fixture in ${fixtureDir}:\n${z.prettifyError(parsed.error)}`);
  }

  const repoDir = path.join(fixtureDir, "repo");
  return {
    id: parsed.data.id,
    title: parsed.data.title,
    description: parsed.data.description,
    files: parsePullRequestDiff(rawDiff),
    expectedFindings: parsed.data.expectedFindings,
    ...(existsSync(repoDir) ? { repoDir } : {}),
  };
}

export async function loadEvalFixtures(fixturesDir = DEFAULT_FIXTURES_DIR): Promise<EvalFixture[]> {
  const entries = await readdir(fixturesDir, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();

  return Promise.all(directories.map((dirName) => loadSingleFixture(path.join(fixturesDir, dirName))));
}

async function collectFixtureContext(
  fixture: EvalFixture,
  signal: AbortSignal | undefined,
): Promise<readonly CodeSnippet[]> {
  if (fixture.repoDir === undefined) {
    return [];
  }
  const outcome = await collectCodebaseContext({
    cwd: fixture.repoDir,
    files: fixture.files,
    ...(signal !== undefined ? { signal } : {}),
  });
  if (outcome.note !== undefined) {
    throw new ConfigError(`Codebase context for eval fixture ${fixture.id} is incomplete: ${outcome.note}`);
  }
  return outcome.snippets;
}

interface RunEvalSuiteInput extends Omit<ReviewPipelineInput, "review"> {
  readonly fixtures: readonly EvalFixture[];
}

export async function runEvalSuite(input: RunEvalSuiteInput): Promise<EvalReport> {
  const { fixtures, ...pipelineOptions } = input;
  const cases: EvalCaseResult[] = [];
  let totalUsage = EMPTY_USAGE;

  for (const fixture of fixtures) {
    pipelineOptions.signal?.throwIfAborted();

    const codebaseContext = await collectFixtureContext(fixture, pipelineOptions.signal);
    const result = await reviewPullRequest({
      ...pipelineOptions,
      review: {
        title: fixture.title,
        description: fixture.description,
        files: fixture.files,
        codebaseContext,
      },
    });

    const anchored = anchorFindings(fixture.files, result.findings);
    const actualFindings = anchored.map((comment) => ({
      file: comment.path,
      line: comment.line,
      body: comment.body,
    }));

    cases.push({
      id: fixture.id,
      expectedCount: fixture.expectedFindings.length,
      actualCount: actualFindings.length,
      score: scoreCase(fixture.expectedFindings, actualFindings),
      usage: result.usage,
    });

    totalUsage = addUsage(totalUsage, result.usage);
  }

  return {
    cases,
    summary: aggregateScores(cases.map((entry) => entry.score)),
    totalUsage,
  };
}
