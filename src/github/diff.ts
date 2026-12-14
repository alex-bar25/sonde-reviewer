import parseDiff from "parse-diff";
import type { DiffFile, DiffHunk, DiffLine } from "../core/types.js";

function resolveStatus(file: parseDiff.File): DiffFile["status"] {
  if (file.deleted === true || file.to === "/dev/null") {
    return "deleted";
  }
  if (file.new === true || file.from === "/dev/null") {
    return "added";
  }
  if (
    file.from !== undefined &&
    file.to !== undefined &&
    file.from !== file.to
  ) {
    return "renamed";
  }
  return "modified";
}

function resolvePath(file: parseDiff.File, status: DiffFile["status"]): string {
  if (status === "deleted") {
    return file.from ?? "";
  }
  return file.to ?? file.from ?? "";
}

function stripDiffPrefix(content: string): string {
  const first = content[0];
  if (first === "+" || first === "-" || first === " ") {
    return content.slice(1);
  }
  return content;
}

function mapChange(change: parseDiff.Change): DiffLine | null {
  if (change.content.startsWith("\\")) {
    return null;
  }
  if (change.type === "add") {
    return {
      type: "add",
      content: stripDiffPrefix(change.content),
      oldLine: null,
      newLine: change.ln,
    };
  }
  if (change.type === "del") {
    return {
      type: "del",
      content: stripDiffPrefix(change.content),
      oldLine: change.ln,
      newLine: null,
    };
  }
  return {
    type: "context",
    content: stripDiffPrefix(change.content),
    oldLine: change.ln1,
    newLine: change.ln2,
  };
}

function mapHunk(chunk: parseDiff.Chunk): DiffHunk {
  const lines: DiffLine[] = [];
  for (const change of chunk.changes) {
    const mapped = mapChange(change);
    if (mapped !== null) {
      lines.push(mapped);
    }
  }
  return {
    oldStart: chunk.oldStart,
    oldLines: chunk.oldLines,
    newStart: chunk.newStart,
    newLines: chunk.newLines,
    lines,
  };
}

export function parsePullRequestDiff(rawDiff: string): DiffFile[] {
  if (rawDiff.trim().length === 0) {
    return [];
  }

  const parsed = parseDiff(rawDiff);
  const files: DiffFile[] = [];

  for (const file of parsed) {
    const status = resolveStatus(file);
    const path = resolvePath(file, status);
    if (path.length === 0) {
      continue;
    }

    files.push({
      path,
      previousPath: status === "renamed" ? (file.from ?? null) : null,
      status,
      hunks: file.chunks.map(mapHunk),
    });
  }

  return files;
}
