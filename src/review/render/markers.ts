import { categorySchema, type Category } from "../../core/types.js";
import type { PreviousFinding } from "../previous-findings.js";

interface ReviewThread {
  readonly path: string;
  readonly startLine: number | null;
  readonly line: number | null;
  readonly isOutdated: boolean;
  readonly body: string;
}

export const REVIEW_MARKER = "<!-- sonde:review -->";

export function findingMarker(category: Category): string {
  return `<!-- sonde:finding category=${category} -->`;
}

function readCategory(body: string): Category | undefined {
  const value = /<!-- sonde:finding category=([a-z-]+) -->\s*$/.exec(body)?.[1];
  return categorySchema.safeParse(value).data;
}

export function readPreviousFindings(threads: readonly ReviewThread[]): PreviousFinding[] {
  return threads.flatMap(({ path, startLine, line, isOutdated, body }) => {
    const category = readCategory(body);
    if (isOutdated || line === null || category === undefined) {
      return [];
    }
    return [{ path, startLine: startLine ?? line, endLine: line, category }];
  });
}
