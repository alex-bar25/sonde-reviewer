import { rm } from "node:fs/promises";
import { z } from "zod";
import { errorMessage } from "../../core/errors.js";
import type { ReviewInput } from "../../core/types.js";
import {
  executeStaticTool,
  normalizeToolPath,
  type StaticFinding,
  type StaticToolOutcome,
  type ToolRunOptions,
} from "./exec.js";
import { createScanWorkspace, type GitleaksRules, type ScanWorkspace } from "./scan-workspace.js";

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
        endLine: null,
        severity: "critical",
        category: "security",
        title: `Potential secret detected (${entry.RuleID})`,
        body: `${entry.Description.replace(/\.$/, "")}. Remove this secret from the diff and rotate the exposed credential.`,
        suggestion: null,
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

function restorePaths(output: ParsedGitleaksOutput, originalPaths: ReadonlyMap<string, string>): ParsedGitleaksOutput {
  const findings = output.findings.map((item) => {
    const file = originalPaths.get(item.finding.file) ?? item.finding.file;
    return { ...item, finding: { ...item.finding, file } };
  });
  return { ...output, findings };
}

interface GitleaksRunOptions extends Omit<ToolRunOptions, "cwd"> {
  readonly review: ReviewInput;
  readonly rules?: GitleaksRules | undefined;
}

function scanWorkspace(
  workspace: ScanWorkspace,
  options: GitleaksRunOptions,
): Promise<StaticToolOutcome<ParsedGitleaksOutput>> {
  const cwd = workspace.contentDir;
  return executeStaticTool({
    tool: "gitleaks",
    binary: options.binary ?? "gitleaks",
    args: [
      "dir",
      ".",
      "--no-banner",
      "--ignore-gitleaks-allow",
      "--config",
      workspace.configPath,
      "--exit-code",
      String(LEAKS_FOUND_EXIT_CODE),
      "--report-format",
      "json",
      "--report-path",
      "-",
    ],
    options: { cwd, signal: options.signal, exec: options.exec },
    isAcceptableResult: (result) => result.exitCode === 0 || result.exitCode === LEAKS_FOUND_EXIT_CODE,
    parse: (stdout) => restorePaths(parseGitleaksOutput(stdout, cwd), workspace.originalPaths),
    recoverPartial: (stdout) => restorePaths(recoverPartialReport(stdout, cwd), workspace.originalPaths),
    emptyValue: EMPTY_GITLEAKS_OUTPUT,
    safeParseErrorNote: "Failed to parse gitleaks JSON output",
  });
}

export async function runGitleaks(options: GitleaksRunOptions): Promise<StaticToolOutcome<ParsedGitleaksOutput>> {
  let workspace: ScanWorkspace;
  try {
    workspace = await createScanWorkspace(options.review, options.rules ?? {});
  } catch (error) {
    const note = `Could not prepare the gitleaks scan: ${errorMessage(error)}`;
    return { tool: "gitleaks", status: "error", value: EMPTY_GITLEAKS_OUTPUT, note };
  }
  try {
    return await scanWorkspace(workspace, options);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
}
