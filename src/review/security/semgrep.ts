import { z } from "zod";
import type { Severity } from "../../core/types.js";
import {
  executeStaticTool,
  normalizeToolPath,
  type StaticFinding,
  type StaticToolStatus,
  type ToolRunOptions,
} from "./exec.js";

const semgrepResultSchema = z.object({
  check_id: z.string().min(1),
  path: z.string().min(1),
  start: z.object({
    line: z.number().int().positive(),
  }),
  extra: z.object({
    message: z.string().min(1),
    severity: z.string().optional(),
  }),
});

const semgrepOutputSchema = z.object({
  results: z.array(semgrepResultSchema),
});

function mapSemgrepSeverity(raw?: string): Severity {
  switch (raw?.toUpperCase()) {
    case "ERROR":
    case "CRITICAL":
      return "high";
    case "INFO":
    case "LOW":
      return "low";
    default:
      return "medium";
  }
}

export function parseSemgrepOutput(rawJson: string, cwd?: string): StaticFinding[] {
  const parsed = semgrepOutputSchema.parse(JSON.parse(rawJson));
  return parsed.results.map((item) => ({
    tool: "semgrep",
    ruleId: item.check_id,
    finding: {
      file: normalizeToolPath(item.path, cwd),
      line: item.start.line,
      severity: mapSemgrepSeverity(item.extra.severity),
      title: `Semgrep: ${item.check_id}`,
      body: item.extra.message.trim(),
    },
  }));
}

const DEFAULT_SEMGREP_RULESET = "p/default";

export interface SemgrepRunOptions extends ToolRunOptions {
  readonly files: readonly string[];
  readonly rules?: readonly string[];
}

export interface SemgrepRunResult {
  readonly tool: "semgrep";
  readonly status: StaticToolStatus;
  readonly findings: readonly StaticFinding[];
  readonly note?: string;
}

export async function runSemgrep(options: SemgrepRunOptions): Promise<SemgrepRunResult> {
  options.signal?.throwIfAborted();

  if (options.files.length === 0) {
    return { tool: "semgrep", status: "ok", findings: [] };
  }

  const rules = options.rules !== undefined && options.rules.length > 0 ? options.rules : [DEFAULT_SEMGREP_RULESET];
  const args = [
    "--json",
    "--quiet",
    "--metrics=off",
    ...rules.flatMap((rule) => ["--config", rule]),
    "--",
    ...options.files,
  ];

  const outcome = await executeStaticTool({
    tool: "semgrep",
    binary: options.binary ?? "semgrep",
    args,
    options,
    isAcceptableResult: (result) => result.exitCode === 0,
    parse: (stdout) => parseSemgrepOutput(stdout, options.cwd),
    emptyValue: [],
  });

  return {
    tool: "semgrep",
    status: outcome.status,
    findings: outcome.value,
    ...(outcome.note !== undefined ? { note: outcome.note } : {}),
  };
}
