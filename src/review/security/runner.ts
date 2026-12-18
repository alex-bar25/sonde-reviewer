import { collectDiffRightLines } from "../../core/diff.js";
import type { DiffFile, Finding, ReviewInput } from "../../core/types.js";
import { isSecretFile } from "../agents/router.js";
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
  readonly signal?: AbortSignal;
  readonly exec?: ToolCommandExecutor;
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
    ...(review.codebaseContext !== undefined
      ? {
          codebaseContext: review.codebaseContext.map((snippet) => ({
            ...snippet,
            content: redact(snippet.content),
          })),
        }
      : {}),
  };
}

function toToolReport(outcome: StaticToolOutcome<unknown>, findingCount: number): StaticToolReport {
  return {
    tool: outcome.tool,
    status: outcome.status,
    findingCount,
    ...(outcome.note !== undefined ? { note: outcome.note } : {}),
  };
}

export async function runStaticSecurityTools(input: StaticSecurityInput): Promise<StaticSecurityOutput> {
  input.signal?.throwIfAborted();

  const validLinesByFile = collectDiffRightLines(input.files);
  const targetFiles = [...validLinesByFile.keys()];
  if (targetFiles.length === 0) {
    return EMPTY_STATIC_SECURITY_OUTPUT;
  }

  const toolOptions = {
    cwd: input.cwd,
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
    ...(input.exec !== undefined ? { exec: input.exec } : {}),
  };
  const semgrepFiles = targetFiles.filter((file) => isSafeRepoRelativePath(file) && !isSecretFile(file));

  const [semgrep, gitleaks] = await Promise.all([
    runSemgrep({ ...toolOptions, files: semgrepFiles }),
    runGitleaks(toolOptions),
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
