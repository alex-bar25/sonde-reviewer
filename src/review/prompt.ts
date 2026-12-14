import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { DiffFile, DiffLine, ReviewInput } from "../core/types.js";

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

export function buildReviewUserPrompt(review: ReviewInput): string {
  const sections = [
    `Title: ${review.title}`,
    review.description.length > 0 ? `Description:\n${review.description}` : "Description: (empty)",
    ...review.files.filter((file) => file.hunks.length > 0 && file.status !== "deleted").map(formatDiffFile),
  ];

  const payload = sections.join("\n\n").replaceAll("</untrusted_pr_data>", "&lt;/untrusted_pr_data>");
  return `<untrusted_pr_data>\n${payload}\n</untrusted_pr_data>`;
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
