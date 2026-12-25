import { z } from "zod";
import type { Severity } from "../../core/types.js";
import {
  executeStaticTool,
  normalizeToolPath,
  type StaticFinding,
  type StaticToolOutcome,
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
      endLine: null,
      category: "security",
      severity: mapSemgrepSeverity(item.extra.severity),
      title: `Semgrep: ${item.check_id}`,
      body: item.extra.message.trim(),
      suggestion: null,
    },
  }));
}

const SEMGREP_RULESET = "p/default";

interface SemgrepRunOptions extends ToolRunOptions {
  readonly files: readonly string[];
}

export async function runSemgrep(options: SemgrepRunOptions): Promise<StaticToolOutcome<readonly StaticFinding[]>> {
  if (options.files.length === 0) {
    return { tool: "semgrep", status: "ok", value: [] };
  }

  return executeStaticTool({
    tool: "semgrep",
    binary: options.binary ?? "semgrep",
    args: [
      "--json",
      "--quiet",
      "--metrics=off",
      "--disable-nosem",
      "--config",
      SEMGREP_RULESET,
      "--",
      ...options.files,
    ],
    options,
    isAcceptableResult: (result) => result.exitCode === 0,
    parse: (stdout) => parseSemgrepOutput(stdout, options.cwd),
    emptyValue: [],
  });
}
