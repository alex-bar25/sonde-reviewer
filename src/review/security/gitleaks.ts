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

const gitleaksOutputSchema = z.array(gitleaksEntrySchema).nullable();

interface ParsedGitleaksOutput {
  readonly findings: readonly StaticFinding[];
  readonly detectedSecrets: readonly string[];
}

const LEAKS_FOUND_EXIT_CODE = 2;
const EMPTY_GITLEAKS_OUTPUT: ParsedGitleaksOutput = { findings: [], detectedSecrets: [] };

export function parseGitleaksOutput(rawJson: string, cwd?: string): ParsedGitleaksOutput {
  const entries = gitleaksOutputSchema.parse(JSON.parse(rawJson)) ?? [];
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
        body: `${entry.Description.replace(/\.$/, "")}. Remove this secret from the diff and rotate the exposed credential.`,
      },
    };
  });

  return {
    findings,
    detectedSecrets: [...secrets],
  };
}

function recoverPartialReport(stdout: string, cwd: string): ParsedGitleaksOutput {
  try {
    return parseGitleaksOutput(stdout, cwd);
  } catch {
    return EMPTY_GITLEAKS_OUTPUT;
  }
}

export function runGitleaks(options: ToolRunOptions): Promise<StaticToolOutcome<ParsedGitleaksOutput>> {
  return executeStaticTool({
    tool: "gitleaks",
    binary: options.binary ?? "gitleaks",
    args: [
      "dir",
      ".",
      "--no-banner",
      "--exit-code",
      String(LEAKS_FOUND_EXIT_CODE),
      "--report-format",
      "json",
      "--report-path",
      "-",
    ],
    options,
    isAcceptableResult: (result) => result.exitCode === 0 || result.exitCode === LEAKS_FOUND_EXIT_CODE,
    parse: (stdout) => parseGitleaksOutput(stdout, options.cwd),
    recoverPartial: (stdout) => recoverPartialReport(stdout, options.cwd),
    emptyValue: EMPTY_GITLEAKS_OUTPUT,
    safeParseErrorNote: "Failed to parse gitleaks JSON output",
  });
}
