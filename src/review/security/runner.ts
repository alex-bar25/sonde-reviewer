import { collectDiffRightLines } from "../../core/diff.js";
import type { ReviewInput } from "../../core/types.js";
import { comesFromSecretFile } from "../secret-files.js";
import {
  isSafeRepoRelativePath,
  type StaticFinding,
  type StaticToolOutcome,
  type StaticToolReport,
  type ToolCommandExecutor,
} from "./exec.js";
import { runGitleaks } from "./gitleaks.js";
import type { GitleaksRules } from "./scan-workspace.js";
import { runSemgrep } from "./semgrep.js";

export interface StaticSecurityInput {
  readonly cwd: string;
  readonly review: ReviewInput;
  readonly gitleaksBinary?: string | undefined;
  readonly gitleaksRules?: GitleaksRules | undefined;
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

  if (!input.review.files.some((file) => file.hunks.length > 0)) {
    return EMPTY_STATIC_SECURITY_OUTPUT;
  }

  const validLinesByFile = collectDiffRightLines(input.review.files);
  const toolOptions = { signal: input.signal, exec: input.exec };
  const semgrepFiles = input.review.files
    .filter(
      (file) => validLinesByFile.has(file.path) && isSafeRepoRelativePath(file.path) && !comesFromSecretFile(file),
    )
    .map((file) => file.path);

  const [semgrep, gitleaks] = await Promise.all([
    runSemgrep({ ...toolOptions, cwd: input.cwd, files: semgrepFiles }),
    runGitleaks({
      ...toolOptions,
      review: input.review,
      binary: input.gitleaksBinary,
      rules: input.gitleaksRules,
    }),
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
