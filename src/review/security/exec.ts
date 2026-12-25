import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { execa } from "execa";
import { errorMessage } from "../../core/errors.js";
import type { Finding } from "../../core/types.js";

const TOOL_TIMEOUT_MS = 60_000;
const MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const SAFE_ENV_KEYS = ["PATH", "HOME", "USER", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "SYSTEMROOT"] as const;

type StaticToolName = "semgrep" | "gitleaks";
type StaticToolStatus = "ok" | "unavailable" | "error";

interface ToolCommandResult {
  readonly exitCode: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly notFound: boolean;
}

export type ToolCommandExecutor = (
  binary: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly timeoutMs: number; readonly signal?: AbortSignal | undefined },
) => Promise<ToolCommandResult>;

export interface ToolRunOptions {
  readonly cwd: string;
  readonly binary?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly exec?: ToolCommandExecutor | undefined;
}

export interface StaticFinding {
  readonly tool: StaticToolName;
  readonly ruleId: string;
  readonly finding: Finding;
}

export interface StaticToolReport {
  readonly tool: StaticToolName;
  readonly status: StaticToolStatus;
  readonly findingCount: number;
  readonly note?: string | undefined;
}

export function normalizeToolPath(filePath: string, cwd?: string): string {
  const relative = cwd !== undefined && path.isAbsolute(filePath) ? path.relative(cwd, filePath) : filePath;
  return relative.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function isSafeRepoRelativePath(filePath: string): boolean {
  if (filePath.length === 0 || path.isAbsolute(filePath) || /^[a-zA-Z]:/.test(filePath)) {
    return false;
  }
  const normalized = filePath.replaceAll("\\", "/");
  return !normalized.split("/").includes("..");
}

function buildMinimalEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of SAFE_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return env;
}

export const execToolCommand: ToolCommandExecutor = async (binary, args, options) => {
  options.signal?.throwIfAborted();

  const result = await execa(binary, [...args], {
    cwd: options.cwd,
    env: buildMinimalEnv(),
    extendEnv: false,
    timeout: options.timeoutMs,
    maxBuffer: MAX_BUFFER_BYTES,
    reject: false,
    ...(options.signal !== undefined ? { cancelSignal: options.signal } : {}),
  });

  options.signal?.throwIfAborted();

  return {
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    timedOut: result.timedOut,
    notFound: result.code === "ENOENT",
  };
};

interface ExecuteStaticToolConfig<T> {
  readonly tool: StaticToolName;
  readonly binary: string;
  readonly args: readonly string[];
  readonly options: ToolRunOptions;
  readonly isAcceptableResult: (result: ToolCommandResult) => boolean;
  readonly parse: (stdout: string) => T;
  readonly recoverPartial?: (stdout: string) => T;
  readonly emptyValue: T;
  readonly safeParseErrorNote?: string;
}

export interface StaticToolOutcome<T> {
  readonly tool: StaticToolName;
  readonly status: StaticToolStatus;
  readonly value: T;
  readonly note?: string;
}

export async function executeStaticTool<T>(config: ExecuteStaticToolConfig<T>): Promise<StaticToolOutcome<T>> {
  config.options.signal?.throwIfAborted();

  const executor = config.options.exec ?? execToolCommand;
  const result = await executor(config.binary, config.args, {
    cwd: config.options.cwd,
    timeoutMs: TOOL_TIMEOUT_MS,
    signal: config.options.signal,
  });

  if (result.notFound) {
    return {
      tool: config.tool,
      status: "unavailable",
      value: config.emptyValue,
      note: `${config.binary} binary not found on PATH`,
    };
  }
  if (result.timedOut) {
    return { tool: config.tool, status: "error", value: config.emptyValue, note: `${config.tool} timed out` };
  }
  if (!config.isAcceptableResult(result)) {
    const detail =
      stripVTControlCharacters(result.stderr).trim() || `exit code ${String(result.exitCode ?? "unknown")}`;
    const value = config.recoverPartial?.(result.stdout) ?? config.emptyValue;
    return { tool: config.tool, status: "error", value, note: `${config.tool} failed: ${detail}` };
  }

  try {
    return { tool: config.tool, status: "ok", value: config.parse(result.stdout) };
  } catch (error) {
    const note = config.safeParseErrorNote ?? `Failed to parse ${config.tool} output: ${errorMessage(error)}`;
    return { tool: config.tool, status: "error", value: config.emptyValue, note };
  }
}
