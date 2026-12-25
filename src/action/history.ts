import { execa } from "execa";
import { errorMessage } from "../core/errors.js";

const FETCH_DEPTH = 200;
const FETCH_TIMEOUT_MS = 60_000;

export async function fetchBaseHistory(cwd: string, baseSha: string): Promise<string | undefined> {
  const git = execa({ cwd, timeout: FETCH_TIMEOUT_MS });
  try {
    const { stdout: isShallow } = await git("git", ["rev-parse", "--is-shallow-repository"]);
    if (isShallow === "true") {
      await git("git", [
        "fetch",
        "--quiet",
        "--no-tags",
        `--depth=${String(FETCH_DEPTH)}`,
        "--end-of-options",
        "origin",
        baseSha,
      ]);
    }
    return undefined;
  } catch (error) {
    return `Could not fetch Git history: ${errorMessage(error)}`;
  }
}
