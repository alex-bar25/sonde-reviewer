import { runGit } from "../git.js";

export interface Commit {
  readonly sha: string;
  readonly paths: readonly string[];
}

export interface BlamedLine {
  readonly sha: string;
  readonly text: string;
}

interface GitQuery {
  readonly cwd: string;
  readonly ref: string;
  readonly signal?: AbortSignal | undefined;
}

const MAX_COMMITS = 500;
const COMMIT_START = "\x01";

function parseCommit(record: string): Commit & { readonly hasParent: boolean } {
  const [header = "", ...paths] = record.split("\0");
  const [sha = "", ...parents] = header.trim().split(" ");
  return {
    sha,
    hasParent: parents.length > 0,
    paths: paths.map((filePath) => filePath.replace(/^\n/, "")).filter((filePath) => filePath.length > 0),
  };
}

export async function readRecentCommits(query: GitQuery): Promise<Commit[]> {
  const [log, shallow] = await Promise.all([
    runGit(query, [
      "log",
      "-z",
      "--no-merges",
      "--no-renames",
      "--name-only",
      "--relative",
      "--format=%x01%H %P",
      `--max-count=${String(MAX_COMMITS)}`,
      "--end-of-options",
      query.ref,
    ]),
    runGit(query, ["rev-parse", "--is-shallow-repository"]),
  ]);
  const isShallow = shallow.stdout.trim() === "true";
  return log.stdout
    .split(COMMIT_START)
    .slice(1)
    .map(parseCommit)
    .filter((commit) => commit.hasParent || !isShallow)
    .map(({ sha, paths }) => ({ sha, paths }));
}

export async function readMergedFile(query: GitQuery, filePath: string): Promise<string | undefined> {
  const file = await runGit(query, ["show", "--no-textconv", "--end-of-options", `${query.ref}:./${filePath}`]);
  return file.ok ? file.stdout : undefined;
}

export async function blameFile(query: GitQuery, filePath: string): Promise<BlamedLine[]> {
  const output = await runGit(query, ["blame", "--no-textconv", "--line-porcelain", query.ref, "--", filePath]);
  const lines: BlamedLine[] = [];
  let sha = "";
  for (const line of output.stdout.split("\n")) {
    if (line.startsWith("\t")) {
      lines.push({ sha, text: line.slice(1) });
      continue;
    }
    sha = /^([0-9a-f]{40,64}) \d+ \d+/.exec(line)?.[1] ?? sha;
  }
  return lines;
}
