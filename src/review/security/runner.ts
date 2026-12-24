import { collectDiffRightLines } from "../../core/diff.js";
import type { DiffFile } from "../../core/types.js";
import { isSecretFile } from "../secret-files.js";
import {
  isSafeRepoRelativePath,
  type StaticFinding,
  type StaticToolOutcome,
  type StaticToolReport,
  type ToolCommandExecutor,
} from "./exec.js";
import { runGitleaks } from "./gitleaks.js";
import { runSemgrep } from "./semgrep.js";

export interface StaticSecurityInput {
  readonly cwd: string;
  readonly files: readonly DiffFile[];
  readonly gitleaksBinary?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly exec?: ToolCommandExecutor | undefined;
}

interface StaticSecurityOutput {
  readonly semgrepFindings: readonly StaticFinding[];
  readonly gitleaksFindings: readonly StaticFinding[];
  readonly toolReports: readonly StaticToolReport[];
  readonly detectedSecrets: readonly string[];
}

export const EMPTY_STATIC_SECURITY_OUTPUT: StaticSecurityOutput = {
  semgrepFindings: [],
  gitleaksFindings: [],
  toolReports: [],
  detectedSecrets: [],
};

function toToolReport(outcome: StaticToolOutcome<unknown>, findingCount: number): StaticToolReport {
  return {
    tool: outcome.tool,
    status: outcome.status,
    findingCount,
    note: outcome.note,
  };
}

export async function runStaticSecurityTools(input: StaticSecurityInput): Promise<StaticSecurityOutput> {
  input.signal?.throwIfAborted();

  const validLinesByFile = collectDiffRightLines(input.files);
  const targetFiles = [...validLinesByFile.keys()];
  if (targetFiles.length === 0) {
    return EMPTY_STATIC_SECURITY_OUTPUT;
  }

  const toolOptions = { cwd: input.cwd, signal: input.signal, exec: input.exec };
  const semgrepFiles = targetFiles.filter((file) => isSafeRepoRelativePath(file) && !isSecretFile(file));

  const [semgrep, gitleaks] = await Promise.all([
    runSemgrep({ ...toolOptions, files: semgrepFiles }),
    runGitleaks({ ...toolOptions, binary: input.gitleaksBinary }),
  ]);

  const isOnDiffLine = (item: StaticFinding) =>
    validLinesByFile.get(item.finding.file)?.has(item.finding.line) ?? false;
  const semgrepFindings = semgrep.value.filter(isOnDiffLine);
  const gitleaksFindings = gitleaks.value.findings.filter(isOnDiffLine);

  return {
    semgrepFindings,
    gitleaksFindings,
    toolReports: [toToolReport(semgrep, semgrepFindings.length), toToolReport(gitleaks, gitleaksFindings.length)],
    detectedSecrets: gitleaks.value.detectedSecrets,
  };
}
