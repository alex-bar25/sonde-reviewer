import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { DiffFile, DiffLine, ReviewInput } from "../core/types.js";
import { isSecretFile, type AgentPrompts } from "./agents/router.js";

function formatDiffLine(line: DiffLine): string {
  if (line.type === "del") {
    return `   - ${line.content}`;
  }
  const marker = line.type === "add" ? "+" : " ";
  const label = line.newLine !== null ? `L${String(line.newLine)}` : "   ";
  return `${label} ${marker} ${line.content}`;
}

function formatDiffFile(file: DiffFile): string {
  const header =
    file.previousPath !== null
      ? `File: ${file.path} (${file.status} from ${file.previousPath})`
      : `File: ${file.path} (${file.status})`;

  const hunks = file.hunks.map((hunk) => {
    const range = `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@`;
    const body = hunk.lines.map(formatDiffLine).join("\n");
    return `${range}\n${body}`;
  });

  return [header, ...hunks].join("\n");
}

const RESERVED_PROMPT_TAG =
  /<(?=\s*\/?\s*(?:untrusted_pr_data|repo_conventions|candidate_findings|past_review_examples)\b)/gi;

export function wrapPromptTag(tag: string, content: string): string {
  const escaped = content.replace(RESERVED_PROMPT_TAG, "&lt;");
  return `<${tag}>\n${escaped}\n</${tag}>`;
}

export function buildReviewUserPrompt(review: ReviewInput): string {
  const sections = [
    `Title: ${review.title}`,
    review.description.length > 0 ? `Description:\n${review.description}` : "Description: (empty)",
    ...review.files
      .filter((file) => file.hunks.length > 0 && file.status !== "deleted" && !isSecretFile(file.path))
      .map(formatDiffFile),
  ];

  const prData = wrapPromptTag("untrusted_pr_data", sections.join("\n\n"));
  const conventions = review.conventions ?? [];
  const examples = review.reviewExamples ?? [];
  const blocks = [
    ...(conventions.length > 0
      ? [
          wrapPromptTag(
            "repo_conventions",
            conventions.map((convention) => `File: ${convention.path}\n${convention.content}`).join("\n\n"),
          ),
        ]
      : []),
    ...(examples.length > 0
      ? [
          wrapPromptTag(
            "past_review_examples",
            examples
              .map(
                (example) =>
                  `Maintainer comment on ${example.path}:\n${example.comment}\nContributor code it was left on (untrusted):\n${example.diffHunk}`,
              )
              .join("\n\n"),
          ),
        ]
      : []),
    prData,
  ];

  return blocks.join("\n\n");
}

export function loadPrompt(name: string, promptsDir?: string): Promise<string> {
  if (promptsDir !== undefined) {
    return readFile(path.join(promptsDir, `${name}.md`), "utf8");
  }

  const candidates = [
    path.resolve(import.meta.dirname, "../../prompts", `${name}.md`),
    path.resolve(import.meta.dirname, "../prompts", `${name}.md`),
  ];
  const filePath = candidates.find(existsSync) ?? candidates[0] ?? path.resolve("prompts", `${name}.md`);
  return readFile(filePath, "utf8");
}

export async function loadAgentPrompts(promptsDir?: string): Promise<AgentPrompts> {
  const [frontend, backend, security] = await Promise.all([
    loadPrompt("frontend", promptsDir),
    loadPrompt("backend", promptsDir),
    loadPrompt("security", promptsDir),
  ]);
  return { frontend, backend, security };
}
