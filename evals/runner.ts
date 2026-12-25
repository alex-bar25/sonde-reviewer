import { existsSync } from "node:fs";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execa } from "execa";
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
const GIT_SETTINGS = [
  "-c",
  "user.name=Sonde Eval",
  "-c",
  "user.email=eval@sonde.invalid",
  "-c",
  "commit.gpgsign=false",
];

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

async function listDirectories(parentDir: string): Promise<string[]> {
  const entries = await readdir(parentDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
    .map((name) => path.join(parentDir, name));
}

export async function loadEvalFixtures(fixturesDir = DEFAULT_FIXTURES_DIR): Promise<EvalFixture[]> {
  return Promise.all((await listDirectories(fixturesDir)).map(loadSingleFixture));
}

async function runGit(cwd: string, args: readonly string[], signal: AbortSignal | undefined): Promise<void> {
  const result = await execa("git", [...GIT_SETTINGS, ...args], {
    cwd,
    reject: false,
    ...(signal !== undefined ? { cancelSignal: signal } : {}),
  });
  signal?.throwIfAborted();
  if (result.exitCode !== 0) {
    throw new ConfigError(`git ${args.join(" ")} failed for an eval fixture: ${result.stdout}${result.stderr}`);
  }
}

async function createRepository(
  checkoutDir: string,
  snapshotDirs: readonly string[],
  signal: AbortSignal | undefined,
): Promise<void> {
  await runGit(checkoutDir, ["init", "--quiet"], signal);
  for (const snapshotDir of snapshotDirs) {
    await cp(snapshotDir, checkoutDir, { recursive: true });
    await runGit(checkoutDir, ["add", "--all", "--force"], signal);
    await runGit(checkoutDir, ["commit", "--quiet", "--no-verify", "--message", path.basename(snapshotDir)], signal);
  }
}

async function collectFixtureContext(
  fixture: EvalFixture,
  signal: AbortSignal | undefined,
): Promise<readonly CodeSnippet[]> {
  if (fixture.repoDir === undefined) {
    return [];
  }
  const historyDir = path.join(path.dirname(fixture.repoDir), "history");
  const historySnapshots = existsSync(historyDir) ? await listDirectories(historyDir) : [];
  const checkoutDir = await mkdtemp(path.join(tmpdir(), "sonde-eval-repo-"));
  try {
    await createRepository(checkoutDir, [...historySnapshots, fixture.repoDir], signal);
    const outcome = await collectCodebaseContext({
      cwd: checkoutDir,
      files: fixture.files,
      ...(historySnapshots.length > 0 ? { baseRef: "HEAD~1" } : {}),
      signal,
    });
    if (outcome.notes.length > 0) {
      throw new ConfigError(
        `Codebase context for eval fixture ${fixture.id} is incomplete: ${outcome.notes.join(" ")}`,
      );
    }
    return outcome.snippets;
  } finally {
    await rm(checkoutDir, { recursive: true, force: true });
  }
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
    const actualFindings = anchored.map(({ finding }) => finding);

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
