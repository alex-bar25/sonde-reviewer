import { z } from "zod";
import {
  executeStaticTool,
  normalizeToolPath,
  type StaticFinding,
  type StaticToolOutcome,
  type ToolRunOptions,
} from "./exec.js";

const gitleaksEntrySchema = z.object({
  RuleID: z.string().min(1),
  Description: z.string().min(1),
  File: z.string().min(1),
  StartLine: z.number().int().positive(),
  Secret: z.string().optional(),
});

const gitleaksOutputSchema = z.array(gitleaksEntrySchema);

interface ParsedGitleaksOutput {
  readonly findings: readonly StaticFinding[];
  readonly detectedSecrets: readonly string[];
}

const EMPTY_GITLEAKS_OUTPUT: ParsedGitleaksOutput = { findings: [], detectedSecrets: [] };

export function parseGitleaksOutput(rawJson: string, cwd?: string): ParsedGitleaksOutput {
  const trimmed = rawJson.trim();
  if (trimmed.length === 0 || trimmed === "null") {
    return EMPTY_GITLEAKS_OUTPUT;
  }

  const entries = gitleaksOutputSchema.parse(JSON.parse(trimmed));
  const secrets = new Set<string>();
  const findings: StaticFinding[] = entries.map((entry) => {
    if (entry.Secret !== undefined && entry.Secret.length > 0 && entry.Secret !== "REDACTED") {
      secrets.add(entry.Secret);
    }
    return {
      tool: "gitleaks",
      ruleId: entry.RuleID,
      finding: {
        file: normalizeToolPath(entry.File, cwd),
        line: entry.StartLine,
        severity: "critical",
        title: `Potential secret detected (${entry.RuleID})`,
        body: `${entry.Description}. Remove this secret from the diff and rotate the exposed credential.`,
      },
    };
  });

  return {
    findings,
    detectedSecrets: [...secrets],
  };
}

export function runGitleaks(options: ToolRunOptions): Promise<StaticToolOutcome<ParsedGitleaksOutput>> {
  return executeStaticTool({
    tool: "gitleaks",
    binary: options.binary ?? "gitleaks",
    args: ["dir", ".", "--no-banner", "--report-format", "json", "--report-path", "-"],
    options,
    isAcceptableResult: (result) => result.exitCode === 0 || result.exitCode === 1,
    parse: (stdout) => parseGitleaksOutput(stdout, options.cwd),
    emptyValue: EMPTY_GITLEAKS_OUTPUT,
    safeParseErrorNote: "Failed to parse gitleaks JSON output",
  });
}
