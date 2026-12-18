import { collectDiffRightLines } from "../../core/diff.js";
import type { DiffFile, Finding, ReviewInput } from "../../core/types.js";
import { isSecretFile } from "../agents/router.js";
import { isSafeRepoRelativePath, type StaticFinding, type StaticToolReport, type ToolCommandExecutor } from "./exec.js";
import { runGitleaks } from "./gitleaks.js";
import { runSemgrep } from "./semgrep.js";

export interface StaticSecurityInput {
  readonly cwd: string;
  readonly files: readonly DiffFile[];
  readonly semgrepRules?: readonly string[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly exec?: ToolCommandExecutor;
}

export interface StaticSecurityOutput {
  readonly semgrepFindings: readonly StaticFinding[];
  readonly gitleaksFindings: readonly StaticFinding[];
  readonly toolReports: readonly StaticToolReport[];
  readonly detectedSecrets: readonly string[];
}

export function createSecretRedactor(secrets: readonly string[]): (text: string) => string {
  const uniqueSecrets = [...new Set(secrets.filter((secret) => secret.length > 0))].toSorted(
    (left, right) => right.length - left.length,
  );
  if (uniqueSecrets.length === 0) {
    return (text) => text;
  }
  return (text) => {
    let output = text;
    for (const secret of uniqueSecrets) {
      output = output.replaceAll(secret, "[REDACTED]");
    }
    return output;
  };
}

export function redactSecrets(text: string, secrets: readonly string[]): string {
  return createSecretRedactor(secrets)(text);
}

export function redactFindingText<T extends Finding>(finding: T, redact: (text: string) => string): T {
  return {
    ...finding,
    title: redact(finding.title),
    body: redact(finding.body),
  };
}

export function redactReviewInput(review: ReviewInput, redact: (text: string) => string): ReviewInput {
  return {
    title: redact(review.title),
    description: redact(review.description),
    files: review.files.map((file) => ({
      ...file,
      hunks: file.hunks.map((hunk) => ({
        ...hunk,
        lines: hunk.lines.map((line) => ({
          ...line,
          content: redact(line.content),
        })),
      })),
    })),
    ...(review.conventions !== undefined
      ? {
          conventions: review.conventions.map((convention) => ({
            path: convention.path,
            content: redact(convention.content),
          })),
        }
      : {}),
    ...(review.reviewExamples !== undefined
      ? {
          reviewExamples: review.reviewExamples.map((example) => ({
            path: example.path,
            diffHunk: redact(example.diffHunk),
            comment: redact(example.comment),
          })),
        }
      : {}),
  };
}

export async function runStaticSecurityTools(input: StaticSecurityInput): Promise<StaticSecurityOutput> {
  input.signal?.throwIfAborted();

  const validLinesByFile = collectDiffRightLines(input.files);
  const targetFiles = [...validLinesByFile.keys()];
  if (targetFiles.length === 0) {
    return {
      semgrepFindings: [],
      gitleaksFindings: [],
      toolReports: [],
      detectedSecrets: [],
    };
  }

  const semgrepFiles = targetFiles.filter((file) => isSafeRepoRelativePath(file) && !isSecretFile(file));
  const sharedToolOptions = {
    cwd: input.cwd,
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
    ...(input.exec !== undefined ? { exec: input.exec } : {}),
  };

  const [semgrepResult, gitleaksResult] = await Promise.all([
    runSemgrep({
      ...sharedToolOptions,
      files: semgrepFiles,
      ...(input.semgrepRules !== undefined ? { rules: input.semgrepRules } : {}),
    }),
    runGitleaks(sharedToolOptions),
  ]);

  const isOnDiffLine = (item: StaticFinding) =>
    validLinesByFile.get(item.finding.file)?.has(item.finding.line) ?? false;
  const semgrepFindings = semgrepResult.findings.filter(isOnDiffLine);
  const gitleaksFindings = gitleaksResult.findings.filter(isOnDiffLine);

  const toolReports: StaticToolReport[] = [
    {
      tool: "semgrep",
      status: semgrepResult.status,
      findingCount: semgrepFindings.length,
      ...(semgrepResult.note !== undefined ? { note: semgrepResult.note } : {}),
    },
    {
      tool: "gitleaks",
      status: gitleaksResult.status,
      findingCount: gitleaksFindings.length,
      ...(gitleaksResult.note !== undefined ? { note: gitleaksResult.note } : {}),
    },
  ];

  return {
    semgrepFindings,
    gitleaksFindings,
    toolReports,
    detectedSecrets: gitleaksResult.detectedSecrets,
  };
}
