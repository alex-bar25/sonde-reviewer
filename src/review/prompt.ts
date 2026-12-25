import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CodeSnippet, DiffFile, DiffLine, ReviewInput } from "../core/types.js";
import type { AgentPrompts, AgentRole } from "./agents/router.js";
import { comesFromSecretFile } from "./secret-files.js";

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
  /<(?=\s*\/?\s*(?:untrusted_pr_data|repo_conventions|candidate_findings|past_review_examples|codebase_context)\b)/gi;

export function wrapPromptTag(tag: string, content: string): string {
  const escaped = content.replace(RESERVED_PROMPT_TAG, "&lt;");
  return `<${tag}>\n${escaped}\n</${tag}>`;
}

function formatCodeSnippet(snippet: CodeSnippet): string {
  const numbered = snippet.content.split("\n").map((line, index) => `L${String(snippet.startLine + index)} ${line}`);
  return [`File: ${snippet.path} (outside the diff, untrusted). ${snippet.reason}`, ...numbered].join("\n");
}

export function buildReviewUserPrompt(review: ReviewInput): string {
  const sections = [
    `Title: ${review.title}`,
    review.description.length > 0 ? `Description:\n${review.description}` : "Description: (empty)",
    ...review.files
      .filter((file) => file.hunks.length > 0 && file.status !== "deleted" && !comesFromSecretFile(file))
      .map(formatDiffFile),
  ];

  const prData = wrapPromptTag("untrusted_pr_data", sections.join("\n\n"));
  const conventions = review.conventions ?? [];
  const examples = review.reviewExamples ?? [];
  const snippets = review.codebaseContext ?? [];
  const blocks: string[] = [];

  if (conventions.length > 0) {
    const conventionText = conventions.map((convention) => `File: ${convention.path}\n${convention.content}`);
    blocks.push(wrapPromptTag("repo_conventions", conventionText.join("\n\n")));
  }
  if (examples.length > 0) {
    const exampleText = examples.map(
      (example) =>
        `Maintainer comment on ${example.path}:\n${example.comment}\nContributor code it was left on (untrusted):\n${example.diffHunk}`,
    );
    blocks.push(wrapPromptTag("past_review_examples", exampleText.join("\n\n")));
  }
  if (snippets.length > 0) {
    blocks.push(wrapPromptTag("codebase_context", snippets.map(formatCodeSnippet).join("\n\n")));
  }
  blocks.push(prData);

  return blocks.join("\n\n");
}

const SHARED_AGENT_RULES_PLACEHOLDER = "{{shared_agent_rules}}";

export function loadPrompt(name: string): Promise<string> {
  const fileName = `${name}.md`;
  const sourcePath = path.resolve(import.meta.dirname, "../../prompts", fileName);
  const bundledPath = path.resolve(import.meta.dirname, "../prompts", fileName);
  return readFile(existsSync(sourcePath) ? sourcePath : bundledPath, "utf8");
}

async function loadAgentPrompt(role: AgentRole): Promise<string> {
  const [prompt, sharedRules] = await Promise.all([loadPrompt(role), loadPrompt("shared-agent-rules")]);
  if (!prompt.includes(SHARED_AGENT_RULES_PLACEHOLDER)) {
    throw new Error(`prompts/${role}.md must include ${SHARED_AGENT_RULES_PLACEHOLDER}`);
  }
  return prompt.replace(SHARED_AGENT_RULES_PLACEHOLDER, () => sharedRules.trimEnd());
}

export async function loadAgentPrompts(): Promise<AgentPrompts> {
  const [frontend, backend, security] = await Promise.all([
    loadAgentPrompt("frontend"),
    loadAgentPrompt("backend"),
    loadAgentPrompt("security"),
  ]);
  return { frontend, backend, security };
}
