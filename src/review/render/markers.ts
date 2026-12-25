import { z } from "zod";
import { categorySchema, severitySchema, type Finding } from "../../core/types.js";
import type { PreviousFinding } from "../previous-findings.js";

interface ReviewThread {
  readonly path: string;
  readonly startLine: number | null;
  readonly line: number | null;
  readonly isOutdated: boolean;
  readonly body: string;
}

export const REVIEW_MARKER = "<!-- sonde:review -->";

const FINDING_MARKER = /<!-- sonde:finding category=([a-z-]+) severity=([a-z]+) -->\s*$/;

const markerSchema = z.object({ category: categorySchema, severity: severitySchema });

export function findingMarker({ category, severity }: Pick<Finding, "category" | "severity">): string {
  return `<!-- sonde:finding category=${category} severity=${severity} -->`;
}

function readMarker(body: string): z.infer<typeof markerSchema> | undefined {
  const [, category, severity] = FINDING_MARKER.exec(body) ?? [];
  return markerSchema.safeParse({ category, severity }).data;
}

export function readPreviousFindings(threads: readonly ReviewThread[]): PreviousFinding[] {
  return threads.flatMap(({ path, startLine, line, isOutdated, body }) => {
    const marker = readMarker(body);
    if (isOutdated || line === null || marker === undefined) {
      return [];
    }
    return [{ path, startLine: startLine ?? line, endLine: line, ...marker }];
  });
}
