import { runGit } from "../review/git.js";

interface BaseHistoryRequest {
  readonly cwd: string;
  readonly baseSha: string;
  readonly depths?: readonly number[];
  readonly signal?: AbortSignal | undefined;
}

const FETCH_DEPTHS = [20, 200];

export async function fetchBaseHistory(request: BaseHistoryRequest): Promise<string | undefined> {
  const { baseSha, depths = FETCH_DEPTHS } = request;
  const shallow = await runGit(request, ["rev-parse", "--is-shallow-repository"]);
  if (shallow.stdout.trim() === "false") {
    return undefined;
  }
  for (const depth of depths) {
    const known = await runGit(request, ["rev-list", "--count", "--end-of-options", baseSha]);
    if (known.ok && Number(known.stdout) >= depth) {
      continue;
    }
    const limits = ["--quiet", "--no-tags", "--no-recurse-submodules", `--depth=${String(depth)}`];
    const fetched = await runGit(request, ["fetch", ...limits, "--end-of-options", "origin", baseSha]);
    if (!fetched.ok) {
      return `Could not fetch Git history: ${fetched.problem}`;
    }
  }
  return undefined;
}
