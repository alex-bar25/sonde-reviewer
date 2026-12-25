import { execa } from "execa";
import { pickChildEnv } from "./child-env.js";

interface GitOptions {
  readonly cwd: string;
  readonly signal?: AbortSignal | undefined;
}

export interface GitOutcome {
  readonly ok: boolean;
  readonly stdout: string;
  readonly problem: string;
}

const GIT_TIMEOUT_MS = 60_000;
const NETWORK_ENV_KEYS = ["HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy", "SSH_AUTH_SOCK", "GIT_SSL_CAINFO"];
const RUN_NO_REPOSITORY_CODE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

export async function runGit({ cwd, signal }: GitOptions, args: readonly string[]): Promise<GitOutcome> {
  const result = await execa("git", [...RUN_NO_REPOSITORY_CODE, ...args], {
    cwd,
    env: { ...pickChildEnv(NETWORK_ENV_KEYS), GIT_TERMINAL_PROMPT: "0" },
    extendEnv: false,
    timeout: GIT_TIMEOUT_MS,
    reject: false,
    stripFinalNewline: false,
    ...(signal !== undefined ? { cancelSignal: signal } : {}),
  });
  signal?.throwIfAborted();
  const problem = result.timedOut ? "Git timed out" : result.stderr.trim();
  const ok = result.exitCode === 0;
  return { ok, stdout: ok ? result.stdout : "", problem };
}
